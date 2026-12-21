/**
 * Phase 14 — Robots réels automatiques (exchange).
 *
 * Un robot en mode REAL passe ses ordres au marché sur la connexion exchange
 * de l'utilisateur (clé sans droit de retrait). Chaque ordre est contrôlé par
 * les garde-fous du trading réel : mandat armé « auto », plafond par ordre,
 * plafond journalier et nombre d'ordres par jour. Aucun ordre n'est envoyé si
 * le mode réel n'est pas explicitement armé.
 *
 * Le client CCXT est fourni par l'appelant (ou un faux client en test).
 */
import crypto from 'node:crypto';
import { tickBotRun } from './botEngine.ts';
import {
  evaluateRealOrderGuardrails,
  executeRealOrder,
  sanitizeRealError,
  type CcxtRealClient,
  type MandateLimits,
  type RealTradingConfig,
} from './realTrading.ts';
import type {
  BotModelSpec,
  BotRun,
  BotTrade,
  MarketCandle,
  RealOrder,
} from '../src/types/domain.ts';

const r2 = (n: number) => Number(n.toFixed(2));
const r4 = (n: number) => Number(n.toFixed(4));

export interface AutoRealContext {
  config: RealTradingConfig;
  mandate: MandateLimits | null;
  dayOrdersCount: number;
  dayNotionalUsdt: number;
  now?: Date;
}

export interface AutoOrderDraft {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'MARKET';
  amountUsdt: number;
  baseQuantity: number;
  limitPrice: null;
  status: RealOrder['status'];
  exchangeOrderId: string | null;
  filledQuantity: number;
  averagePrice: number | null;
  feeUsdt: number | null;
  idempotencyKey: string;
  errorMessage: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
  source: 'BOT_AUTO';
  runId: string;
}

export interface AutoTickOutcome {
  run: BotRun;
  trades: BotTrade[];
  orders: AutoOrderDraft[];
  errors: string[];
  credentialsRejected: boolean;
  signal: ReturnType<typeof tickBotRun>['signal'];
  price: number;
  equityUsdt: number;
  desiredTrades: number;
  executedCount: number;
}

function makeRealTrade(
  run: BotRun,
  side: 'BUY' | 'SELL',
  quantity: number,
  price: number,
  feeUsdt: number,
  pnlUsdt: number | null,
  reason: string,
  nowIso: string,
  realOrderId: string,
  exchangeOrderId: string | null
): BotTrade {
  return {
    id: `btr-${crypto.randomUUID()}`,
    userId: run.userId,
    runId: run.id,
    symbol: run.symbol,
    side,
    quantity: r4(quantity),
    price: r4(price),
    feeUsdt: r2(feeUsdt),
    pnlUsdt: pnlUsdt === null ? null : r2(pnlUsdt),
    reason,
    executedAtUtc: nowIso,
    executionMode: 'REAL',
    realOrderId,
    exchangeOrderId,
    isSimulationOnly: false,
  };
}

/**
 * Avance un robot d'un tick. En mode PAPER : comportement phase 11 inchangé.
 * En mode REAL : les ordres voulus par le moteur sont envoyés à l'exchange
 * (ordre au marché) ; l'état du robot n'avance que pour les ordres exécutés.
 */
export async function tickBotWithRealOrders(params: {
  run: BotRun;
  model: BotModelSpec;
  candles: MarketCandle[];
  client: CcxtRealClient | null;
  ctx: AutoRealContext;
  secrets?: string[];
}): Promise<AutoTickOutcome> {
  const { run, model, candles, client, ctx } = params;
  const now = ctx.now ?? new Date();
  const nowIso = now.toISOString();
  const desired = tickBotRun({ run, model, candles, now });

  if ((run.executionMode ?? 'PAPER') !== 'REAL') {
    return {
      run: desired.run,
      trades: desired.trades,
      orders: [],
      errors: [],
      credentialsRejected: false,
      signal: desired.signal,
      price: desired.price,
      equityUsdt: desired.equityUsdt,
      desiredTrades: desired.trades.length,
      executedCount: desired.trades.length,
    };
  }

  const errors: string[] = [];
  const orders: AutoOrderDraft[] = [];
  const trades: BotTrade[] = [];

  if (desired.trades.length === 0) {
    return {
      run: desired.run,
      trades: [],
      orders: [],
      errors: [],
      credentialsRejected: false,
      signal: desired.signal,
      price: desired.price,
      equityUsdt: desired.equityUsdt,
      desiredTrades: 0,
      executedCount: 0,
    };
  }

  if (!client) {
    errors.push('Aucune connexion exchange disponible pour exécuter les ordres réels.');
    return {
      run: { ...run, lastPriceUsdt: desired.run.lastPriceUsdt, lastTickAtUtc: nowIso },
      trades: [],
      orders: [],
      errors,
      credentialsRejected: false,
      signal: desired.signal,
      price: desired.price,
      equityUsdt: desired.equityUsdt,
      desiredTrades: desired.trades.length,
      executedCount: 0,
    };
  }

  const dayKey = nowIso.slice(0, 10);
  const working: BotRun = { ...run };
  if (working.dayKey !== dayKey) {
    working.dayKey = dayKey;
    working.tradesToday = 0;
    working.dayRealizedPnlUsdt = 0;
  }
  working.lastPriceUsdt = desired.price > 0 ? desired.price : working.lastPriceUsdt;
  working.lastTickAtUtc = nowIso;

  let dayOrders = ctx.dayOrdersCount;
  let dayNotional = ctx.dayNotionalUsdt;
  let credentialsRejected = false;
  let executed = 0;

  for (const wanted of desired.trades) {
    const amountUsdt = r2(wanted.quantity * wanted.price);
    const guard = evaluateRealOrderGuardrails({
      config: ctx.config,
      mandate: ctx.mandate,
      amountUsdt,
      dayOrdersCount: dayOrders,
      dayNotionalUsdt: dayNotional,
      now,
      requireAuto: true,
    });
    if (!guard.ok) {
      errors.push(guard.error);
      break;
    }

    const orderId = `rord-${crypto.randomUUID()}`;
    const idempotencyKey = `auto-bot:${run.id}:${wanted.id}`;
    const execution = await executeRealOrder(client, {
      symbol: run.symbol,
      side: wanted.side,
      type: 'MARKET',
      amountUsdt,
      limitPrice: null,
    });
    const updatedIso = new Date().toISOString();

    if (!execution.ok) {
      const message =
        sanitizeRealError(execution.error ?? 'Échec de l’ordre réel.', params.secrets ?? []) ||
        'Échec de l’ordre réel.';
      orders.push({
        id: orderId,
        symbol: run.symbol,
        side: wanted.side,
        type: 'MARKET',
        amountUsdt,
        baseQuantity: execution.baseQuantity,
        limitPrice: null,
        status: execution.credentialsRejected ? 'REJECTED' : 'FAILED',
        exchangeOrderId: null,
        filledQuantity: 0,
        averagePrice: null,
        feeUsdt: null,
        idempotencyKey,
        errorMessage: message,
        createdAtUtc: nowIso,
        updatedAtUtc: updatedIso,
        source: 'BOT_AUTO',
        runId: run.id,
      });
      errors.push(message);
      credentialsRejected = execution.credentialsRejected === true;
      break;
    }

    const status = execution.status ?? 'SUBMITTED';
    const filledQty =
      execution.filledQuantity && execution.filledQuantity > 0
        ? execution.filledQuantity
        : status === 'FILLED' && execution.baseQuantity > 0
          ? execution.baseQuantity
          : 0;
    const fillPrice = execution.averagePrice ?? execution.referencePrice ?? wanted.price;
    const feeUsdt = execution.feeUsdt ?? 0;

    orders.push({
      id: orderId,
      symbol: run.symbol,
      side: wanted.side,
      type: 'MARKET',
      amountUsdt,
      baseQuantity: execution.baseQuantity,
      limitPrice: null,
      status,
      exchangeOrderId: execution.exchangeOrderId ?? null,
      filledQuantity: filledQty,
      averagePrice: execution.averagePrice ?? null,
      feeUsdt: execution.feeUsdt ?? null,
      idempotencyKey,
      errorMessage: null,
      createdAtUtc: nowIso,
      updatedAtUtc: updatedIso,
      source: 'BOT_AUTO',
      runId: run.id,
    });
    dayOrders += 1;
    dayNotional = r2(dayNotional + amountUsdt);

    if (filledQty <= 0) {
      errors.push(`Ordre ${wanted.side} ${run.symbol} envoyé mais non exécuté (${status}).`);
      break;
    }
    executed += 1;

    if (wanted.side === 'SELL') {
      const held = working.quantity;
      const sold = Math.min(filledQty, held);
      const proceeds = sold * fillPrice - feeUsdt;
      const entryCost = held * (working.entryPrice ?? 0) + working.entryFeeUsdt;
      const costPart = held > 0 ? entryCost * (sold / held) : 0;
      const pnl = proceeds - costPart;
      working.cashUsdt = r2(working.cashUsdt + proceeds);
      working.feesPaidUsdt = r2(working.feesPaidUsdt + feeUsdt);
      working.realizedPnlUsdt = r2(working.realizedPnlUsdt + pnl);
      working.dayRealizedPnlUsdt = r2(working.dayRealizedPnlUsdt + pnl);
      const remaining = r4(Math.max(0, held - sold));
      if (remaining <= 0.00000001) {
        working.quantity = 0;
        working.entryPrice = null;
        working.entryFeeUsdt = 0;
        working.trailingHighPrice = null;
        working.gridEntries = 0;
        working.lastEntryPrice = null;
      } else {
        working.quantity = remaining;
        working.entryFeeUsdt = r2(working.entryFeeUsdt * (remaining / held));
      }
      trades.push(
        makeRealTrade(
          run,
          'SELL',
          sold,
          fillPrice,
          feeUsdt,
          pnl,
          wanted.reason,
          nowIso,
          orderId,
          execution.exchangeOrderId ?? null
        )
      );
    } else {
      const filled = filledQty;
      const cost = filled * fillPrice + feeUsdt;
      const priorQty = working.quantity;
      const priorCost = priorQty * (working.entryPrice ?? 0);
      const nextQty = priorQty + filled;
      working.entryPrice = nextQty > 0 ? r4((priorCost + filled * fillPrice) / nextQty) : null;
      working.quantity = r4(nextQty);
      working.entryFeeUsdt = r2(working.entryFeeUsdt + feeUsdt);
      working.cashUsdt = r2(Math.max(0, working.cashUsdt - cost));
      working.feesPaidUsdt = r2(working.feesPaidUsdt + feeUsdt);
      working.tradesToday += 1;
      working.gridEntries = (working.gridEntries ?? 0) + 1;
      working.lastEntryPrice = r4(fillPrice);
      if (working.trailingHighPrice !== null && working.trailingHighPrice !== undefined) {
        working.trailingHighPrice = r4(Math.max(working.trailingHighPrice, fillPrice));
      } else if (model.trailingStopPct) {
        working.trailingHighPrice = r4(fillPrice);
      }
      trades.push(
        makeRealTrade(
          run,
          'BUY',
          filled,
          fillPrice,
          feeUsdt,
          null,
          wanted.reason,
          nowIso,
          orderId,
          execution.exchangeOrderId ?? null
        )
      );
    }
  }

  if (working.quantity === 0) {
    const lossLimit = -(working.virtualCapitalUsdt * model.dailyLossLimitPct) / 100;
    if (working.dayRealizedPnlUsdt <= lossLimit && working.dayRealizedPnlUsdt < 0) {
      working.dailyLossHaltedDay = working.dayKey;
    }
  } else if (desired.run.trailingHighPrice != null) {
    // Le plus haut depuis l'entrée avance même sans ordre exécuté.
    working.trailingHighPrice = r4(
      Math.max(working.trailingHighPrice ?? desired.run.trailingHighPrice, desired.run.trailingHighPrice)
    );
  }
  const price = desired.price;
  const equity = r2(working.cashUsdt + working.quantity * price);
  if (equity > working.peakEquityUsdt) working.peakEquityUsdt = equity;

  return {
    run: working,
    trades,
    orders,
    errors,
    credentialsRejected,
    signal: desired.signal,
    price,
    equityUsdt: equity,
    desiredTrades: desired.trades.length,
    executedCount: executed,
  };
}

export interface ClosePositionOutcome {
  ok: boolean;
  run: BotRun;
  trade: BotTrade | null;
  order: AutoOrderDraft | null;
  error?: string;
  credentialsRejected?: boolean;
}

/**
 * Clôture la position d'un robot réel par un ordre au marché (SELL).
 * Action de réduction du risque : autorisée dès que le trading réel est actif
 * sur le serveur, même si le mandat a expiré ou a été désarmé.
 */
export async function closeRealBotPosition(params: {
  run: BotRun;
  model: BotModelSpec;
  price: number | null;
  reason: string;
  client: CcxtRealClient | null;
  ctx: AutoRealContext;
  secrets?: string[];
}): Promise<ClosePositionOutcome> {
  const { run, model, client, ctx } = params;
  const now = new Date();
  const nowIso = now.toISOString();
  const price = params.price ?? run.lastPriceUsdt ?? run.entryPrice ?? 0;

  if ((run.executionMode ?? 'PAPER') !== 'REAL') {
    return { ok: true, run, trade: null, order: null };
  }

  const sellAll = (): ClosePositionOutcome => {
    const closed: BotRun = {
      ...run,
      quantity: 0,
      entryPrice: null,
      entryFeeUsdt: 0,
      trailingHighPrice: null,
      gridEntries: 0,
      lastEntryPrice: null,
    };
    if (price > 0) {
      closed.lastPriceUsdt = price;
      closed.lastTickAtUtc = nowIso;
      const proceeds = run.quantity * price;
      const entryCost = run.quantity * (run.entryPrice ?? 0) + run.entryFeeUsdt;
      const pnl = proceeds - entryCost;
      closed.cashUsdt = r2(run.cashUsdt + proceeds);
      closed.realizedPnlUsdt = r2(run.realizedPnlUsdt + pnl);
      closed.dayRealizedPnlUsdt = r2(run.dayRealizedPnlUsdt + pnl);
    }
    return { ok: true, run: closed, trade: null, order: null };
  };

  if (run.quantity <= 0 || !(price > 0)) return sellAll();
  if (!ctx.config.enabled) {
    return { ok: false, run, trade: null, order: null, error: 'Trading réel désactivé sur le serveur.' };
  }
  if (!client) {
    return { ok: false, run, trade: null, order: null, error: 'Aucune connexion exchange disponible.' };
  }

  const amountUsdt = r2(run.quantity * price);
  const orderId = `rord-${crypto.randomUUID()}`;
  const idempotencyKey = `auto-bot-close:${run.id}:${nowIso}`;
  const execution = await executeRealOrder(client, {
    symbol: run.symbol,
    side: 'SELL',
    type: 'MARKET',
    amountUsdt,
    limitPrice: null,
  });
  if (!execution.ok) {
    const message =
      sanitizeRealError(execution.error ?? 'Échec de l’ordre réel.', params.secrets ?? []) ||
      'Échec de l’ordre réel.';
    const order: AutoOrderDraft = {
      id: orderId,
      symbol: run.symbol,
      side: 'SELL',
      type: 'MARKET',
      amountUsdt,
      baseQuantity: execution.baseQuantity,
      limitPrice: null,
      status: execution.credentialsRejected ? 'REJECTED' : 'FAILED',
      exchangeOrderId: null,
      filledQuantity: 0,
      averagePrice: null,
      feeUsdt: null,
      idempotencyKey,
      errorMessage: message,
      createdAtUtc: nowIso,
      updatedAtUtc: new Date().toISOString(),
      source: 'BOT_AUTO',
      runId: run.id,
    };
    return {
      ok: false,
      run,
      trade: null,
      order,
      error: message,
      credentialsRejected: execution.credentialsRejected === true,
    };
  }

  const status = execution.status ?? 'SUBMITTED';
  const filledQty =
    execution.filledQuantity && execution.filledQuantity > 0
      ? execution.filledQuantity
      : status === 'FILLED' && execution.baseQuantity > 0
        ? execution.baseQuantity
        : 0;
  const fillPrice = execution.averagePrice ?? execution.referencePrice ?? price;
  const feeUsdt = execution.feeUsdt ?? 0;
  const order: AutoOrderDraft = {
    id: orderId,
    symbol: run.symbol,
    side: 'SELL',
    type: 'MARKET',
    amountUsdt,
    baseQuantity: execution.baseQuantity,
    limitPrice: null,
    status,
    exchangeOrderId: execution.exchangeOrderId ?? null,
    filledQuantity: filledQty,
    averagePrice: execution.averagePrice ?? null,
    feeUsdt: execution.feeUsdt ?? null,
    idempotencyKey,
    errorMessage: null,
    createdAtUtc: nowIso,
    updatedAtUtc: new Date().toISOString(),
    source: 'BOT_AUTO',
    runId: run.id,
  };
  if (filledQty <= 0) {
    return { ok: false, run, trade: null, order, error: `Ordre SELL envoyé mais non exécuté (${status}).` };
  }

  const sold = Math.min(filledQty, run.quantity);
  const proceeds = sold * fillPrice - feeUsdt;
  const held = run.quantity;
  const entryCost = held * (run.entryPrice ?? 0) + run.entryFeeUsdt;
  const costPart = held > 0 ? entryCost * (sold / held) : 0;
  const pnl = proceeds - costPart;
  const remaining = r4(Math.max(0, held - sold));
  const closed: BotRun = {
    ...run,
    cashUsdt: r2(run.cashUsdt + proceeds),
    feesPaidUsdt: r2(run.feesPaidUsdt + feeUsdt),
    realizedPnlUsdt: r2(run.realizedPnlUsdt + pnl),
    dayRealizedPnlUsdt: r2(run.dayRealizedPnlUsdt + pnl),
    quantity: remaining <= 0.00000001 ? 0 : remaining,
    entryPrice: remaining <= 0.00000001 ? null : run.entryPrice,
    entryFeeUsdt: remaining <= 0.00000001 ? 0 : r2(run.entryFeeUsdt * (remaining / held)),
    trailingHighPrice: remaining <= 0.00000001 ? null : run.trailingHighPrice ?? null,
    gridEntries: remaining <= 0.00000001 ? 0 : run.gridEntries ?? 0,
    lastEntryPrice: remaining <= 0.00000001 ? null : run.lastEntryPrice ?? null,
    lastPriceUsdt: price,
    lastTickAtUtc: nowIso,
  };
  const trade = makeRealTrade(
    run,
    'SELL',
    sold,
    fillPrice,
    feeUsdt,
    pnl,
    params.reason,
    nowIso,
    orderId,
    execution.exchangeOrderId ?? null
  );
  void model;
  return { ok: true, run: closed, trade, order };
}
