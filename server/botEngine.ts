import crypto from 'node:crypto';
import type {
  BotBacktest,
  BotModelId,
  BotModelSpec,
  BotRun,
  BotTrade,
  MarketCandle,
} from '../src/types/domain.ts';

/**
 * Robots de trading en simulation (phase 11).
 *
 * Trois modèles construits en TypeScript sur les bougies réelles :
 * - PRUDENT : retour à la moyenne (RSI), petite position, stop serré ;
 * - ÉQUILIBRÉ : suivi de tendance (EMA 20/50), position moyenne ;
 * - AGRESSIF : momentum (EMA + clôture montante), position forte.
 *
 * Aucun ordre réel : le backtest et le paper trading n'utilisent que des bougies
 * publiques. Un modèle ne démarre en paper que si son backtest passe le seuil.
 */

export const BOT_DISCLAIMER =
  'Simulation uniquement : backtests et robots papier n’exécutent aucun ordre réel et n’utilisent aucune clé d’exchange. Les performances passées ne garantissent pas les résultats futurs.';

export const BOT_MODELS: Record<BotModelId, BotModelSpec> = {
  PRUDENT: {
    id: 'PRUDENT',
    name: 'Prudent',
    subtitle: 'Retour à la moyenne (RSI)',
    description: 'Une position à la fois, 20 % du capital virtuel, stop de 3 % et objectif de 5 %. Deux entrées par jour au maximum.',
    strategyName: 'RSI_MEAN_REVERSION',
    positionPct: 20,
    stopLossPct: 3,
    takeProfitPct: 5,
    dailyLossLimitPct: 2,
    maxTradesPerDay: 2,
    feePct: 0.1,
    slippagePct: 0.05,
    timeframe: '4h',
    minTrades: 2,
    minProfitFactor: 1.1,
    maxBacktestDrawdownPct: 12,
  },
  BALANCED: {
    id: 'BALANCED',
    name: 'Équilibré',
    subtitle: 'Suivi de tendance (EMA 20/50)',
    description: 'Sortie sur croisement défavorable, 35 % du capital virtuel, stop de 5 % et objectif de 10 %. Trois entrées par jour au maximum.',
    strategyName: 'EMA_CROSS_20_50',
    positionPct: 35,
    stopLossPct: 5,
    takeProfitPct: 10,
    dailyLossLimitPct: 4,
    maxTradesPerDay: 3,
    feePct: 0.1,
    slippagePct: 0.1,
    timeframe: '4h',
    minTrades: 2,
    minProfitFactor: 1.0,
    maxBacktestDrawdownPct: 20,
  },
  AGGRESSIVE: {
    id: 'AGGRESSIVE',
    name: 'Agressif',
    subtitle: 'Momentum (EMA + prix montant)',
    description: 'Position de 50 % du capital virtuel, stop de 8 % et objectif de 18 %. Cinq entrées par jour au maximum.',
    strategyName: 'MACD_MOMENTUM',
    positionPct: 50,
    stopLossPct: 8,
    takeProfitPct: 18,
    dailyLossLimitPct: 7,
    maxTradesPerDay: 5,
    feePct: 0.1,
    slippagePct: 0.15,
    timeframe: '1h',
    minTrades: 3,
    minProfitFactor: 1.0,
    maxBacktestDrawdownPct: 30,
  },
};

export const BOT_MODEL_LIST: BotModelSpec[] = [BOT_MODELS.PRUDENT, BOT_MODELS.BALANCED, BOT_MODELS.AGGRESSIVE];

export function botModelById(id: unknown): BotModelSpec | null {
  if (id === 'PRUDENT' || id === 'BALANCED' || id === 'AGGRESSIVE') return BOT_MODELS[id];
  return null;
}

function r2(v: number): number {
  return Math.round(v * 100) / 100;
}
function r4(v: number): number {
  return Math.round(v * 10000) / 10000;
}
function utcDay(iso: string): string {
  return iso.slice(0, 10);
}

// --- Indicateurs purs ---

function emaSeries(values: number[], period: number): number[] {
  const out: number[] = new Array(values.length).fill(Number.NaN);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i += 1) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i += 1) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function rsiSeries(values: number[], period = 14): number[] {
  const out: number[] = new Array(values.length).fill(Number.NaN);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i += 1) {
    const diff = values[i] - values[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export interface BotSignal {
  action: 'BUY' | 'SELL' | 'HOLD';
  reason: string;
}

/** Signal du modèle sur la dernière bougie (aucun ordre n'est passé ici). */
export function computeBotSignal(model: BotModelSpec, candles: MarketCandle[]): BotSignal {
  if (candles.length < 60) {
    return { action: 'HOLD', reason: 'Pas assez de bougies pour calculer les indicateurs (60 minimum).' };
  }
  const closes = candles.map((c) => c.close);
  const last = closes.length - 1;
  const ema20 = emaSeries(closes, 20);
  const ema50 = emaSeries(closes, 50);
  const rsi = rsiSeries(closes, 14);
  if (model.strategyName === 'RSI_MEAN_REVERSION') {
    const value = rsi[last];
    if (value < 42) return { action: 'BUY', reason: `RSI ${value.toFixed(1)} sous 42 : zone de survente.` };
    if (value > 62) return { action: 'SELL', reason: `RSI ${value.toFixed(1)} au-dessus de 62 : zone de surachat.` };
    return { action: 'HOLD', reason: `RSI ${value.toFixed(1)} en zone neutre (42 à 62).` };
  }
  if (model.strategyName === 'EMA_CROSS_20_50') {
    if (ema20[last] > ema50[last]) {
      return { action: 'BUY', reason: `EMA 20 (${ema20[last].toFixed(2)}) au-dessus de l’EMA 50 (${ema50[last].toFixed(2)}) : tendance haussière.` };
    }
    return { action: 'SELL', reason: `EMA 20 (${ema20[last].toFixed(2)}) sous l’EMA 50 (${ema50[last].toFixed(2)}) : tendance baissière.` };
  }
  const momentumUp = closes[last] > closes[last - 1];
  if (ema20[last] > ema50[last] && momentumUp) {
    return { action: 'BUY', reason: 'EMA 20 > EMA 50 et dernière clôture en hausse : momentum haussier.' };
  }
  if (ema20[last] < ema50[last]) {
    return { action: 'SELL', reason: 'EMA 20 sous EMA 50 : momentum rompu.' };
  }
  return { action: 'HOLD', reason: 'Tendance haussière sans nouvelle accélération : attente.' };
}

// --- Backtest du modèle ---

export interface BotBacktestMetrics {
  finalEquityUsdt: number;
  netPnlUsdt: number;
  netPnlPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  winRatePct: number;
  tradesCount: number;
}

export function evaluateBotBacktestGate(model: BotModelSpec, metrics: BotBacktestMetrics): { passed: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (metrics.tradesCount < model.minTrades) {
    reasons.push(`Pas assez de trades (${metrics.tradesCount} < ${model.minTrades}).`);
  }
  if (metrics.netPnlPct <= 0) {
    reasons.push(`Rendement net négatif ou nul (${metrics.netPnlPct} %).`);
  }
  if (metrics.profitFactor < model.minProfitFactor) {
    reasons.push(`Facteur de profit insuffisant (${metrics.profitFactor} < ${model.minProfitFactor}).`);
  }
  if (metrics.maxDrawdownPct > model.maxBacktestDrawdownPct) {
    reasons.push(`Baisse maximale trop forte (${metrics.maxDrawdownPct} % > ${model.maxBacktestDrawdownPct} %).`);
  }
  return { passed: reasons.length === 0, reasons };
}

export interface BotBacktestTrade {
  entryAtUtc: string;
  exitAtUtc: string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  pnlUsdt: number;
  pnlPct: number; // sur le capital engagé
  exitReason: string;
}

export function runBotBacktest(params: {
  userId: string;
  model: BotModelSpec;
  symbol: string;
  timeframe: '1h' | '4h' | '1d';
  periodDays: number;
  virtualCapitalUsdt: number;
  candles: MarketCandle[];
  now?: Date;
}): { backtest: BotBacktest; trades: BotBacktestTrade[] } {
  const { model, candles } = params;
  const capital = params.virtualCapitalUsdt;
  const feeRate = model.feePct / 100;
  const slipRate = model.slippagePct / 100;
  const now = params.now ?? new Date();

  let cash = capital;
  let quantity = 0;
  let entryPrice = 0;
  let entryAtUtc = '';
  let entryFee = 0;
  let peakEquity = capital;
  let maxDd = 0;
  let grossWins = 0;
  let grossLosses = 0;
  let wins = 0;
  let losses = 0;
  let dayKey = '';
  let tradesToday = 0;
  let dayRealized = 0;
  let dailyHalted = false;
  let feesPaid = 0;

  const trades: BotBacktestTrade[] = [];
  const equityCurve: BotBacktest['equityCurve'] = [];
  const lastIndex = candles.length - 1;
  if (lastIndex < 60) {
    throw new Error('Pas assez de bougies pour le backtest (60 minimum).');
  }

  const closeTrade = (exitPrice: number, reason: string, when: string) => {
    const exec = exitPrice * (1 - slipRate);
    const notional = quantity * exec;
    const fee = notional * feeRate;
    const proceeds = notional - fee;
    const pnl = proceeds - (quantity * entryPrice + entryFee);
    if (pnl >= 0) {
      grossWins += pnl;
      wins += 1;
    } else {
      grossLosses += Math.abs(pnl);
      losses += 1;
    }
    cash += proceeds;
    feesPaid += fee;
    dayRealized += pnl;
    trades.push({
      entryAtUtc,
      exitAtUtc: when,
      entryPrice: r4(entryPrice),
      exitPrice: r4(exec),
      quantity: r4(quantity),
      pnlUsdt: r2(pnl),
      pnlPct: r2((pnl / Math.max(1, quantity * entryPrice + entryFee)) * 100),
      exitReason: reason,
    });
    quantity = 0;
    entryPrice = 0;
    entryFee = 0;
    entryAtUtc = '';
  };

  for (let i = 60; i <= lastIndex; i += 1) {
    const candle = candles[i];
    const day = utcDay(candle.timestampUtc);
    if (day !== dayKey) {
      dayKey = day;
      tradesToday = 0;
      dayRealized = 0;
      dailyHalted = false;
    }
    const slice = candles.slice(0, i + 1);
    const signal = computeBotSignal(model, slice);

    if (quantity > 0) {
      const stopPrice = entryPrice * (1 - model.stopLossPct / 100);
      const tpPrice = entryPrice * (1 + model.takeProfitPct / 100);
      let exitPrice: number | null = null;
      let reason = '';
      if (candle.low <= stopPrice) {
        exitPrice = stopPrice;
        reason = 'STOP_LOSS';
      } else if (candle.high >= tpPrice) {
        exitPrice = tpPrice;
        reason = 'TAKE_PROFIT';
      } else if (signal.action === 'SELL') {
        exitPrice = candle.close;
        reason = 'SIGNAL';
      } else if (i === lastIndex) {
        exitPrice = candle.close;
        reason = 'FIN_BACKTEST';
      }
      if (exitPrice !== null) closeTrade(exitPrice, reason, candle.timestampUtc);
    }

    if (quantity === 0 && i < lastIndex) {
      if (dayRealized <= -(capital * model.dailyLossLimitPct) / 100 && dayRealized < 0) dailyHalted = true;
      if (signal.action === 'BUY' && !dailyHalted && tradesToday < model.maxTradesPerDay) {
        const spend = Math.min(cash, capital * (model.positionPct / 100));
        if (spend > 1) {
          const fee = spend * feeRate;
          const exec = candle.close * (1 + slipRate);
          const qty = (spend - fee) / exec;
          cash -= spend;
          feesPaid += fee;
          quantity = qty;
          entryPrice = exec;
          entryFee = fee;
          entryAtUtc = candle.timestampUtc;
          tradesToday += 1;
        }
      }
    }

    const equity = cash + quantity * candle.close;
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
    equityCurve.push({ index: i, timestampUtc: candle.timestampUtc, equity: r2(equity) });
  }

  const finalEquityUsdt = r2(equityCurve[equityCurve.length - 1]?.equity ?? capital);
  const netPnlUsdt = r2(finalEquityUsdt - capital);
  const netPnlPct = r2((netPnlUsdt / capital) * 100);
  const tradesCount = wins + losses;
  const profitFactor = grossLosses > 0 ? r2(grossWins / grossLosses) : grossWins > 0 ? 9.99 : 1;
  const winRatePct = tradesCount > 0 ? Math.round((wins / tradesCount) * 1000) / 10 : 0;
  const metrics: BotBacktestMetrics = {
    finalEquityUsdt,
    netPnlUsdt,
    netPnlPct,
    maxDrawdownPct: r2(maxDd),
    profitFactor,
    winRatePct,
    tradesCount,
  };
  const gate = evaluateBotBacktestGate(model, metrics);

  const downsample = (curve: BotBacktest['equityCurve']): BotBacktest['equityCurve'] => {
    if (curve.length <= 200) return curve;
    const step = Math.ceil(curve.length / 200);
    return curve.filter((_, index) => index % step === 0 || index === curve.length - 1);
  };

  const backtest: BotBacktest = {
    id: `bbt-${crypto.randomUUID()}`,
    userId: params.userId,
    modelId: model.id,
    modelName: model.name,
    symbol: params.symbol,
    timeframe: params.timeframe,
    periodDays: params.periodDays,
    virtualCapitalUsdt: capital,
    feePct: model.feePct,
    slippagePct: model.slippagePct,
    ...metrics,
    equityCurve: downsample(equityCurve),
    passed: gate.passed,
    gateReasons: gate.reasons,
    createdAtUtc: now.toISOString(),
    isSimulationOnly: true,
  };

  return { backtest, trades };
}

// --- Paper trading (tick sur les bougies réelles) ---

function makeTrade(
  run: BotRun,
  side: 'BUY' | 'SELL',
  quantity: number,
  price: number,
  feeUsdt: number,
  pnlUsdt: number | null,
  reason: string,
  nowIso: string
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
    isSimulationOnly: true,
  };
}

/** Valeur du portefeuille simulé au dernier prix connu. */
export function botRunEquity(run: BotRun): number {
  const price = run.lastPriceUsdt ?? run.entryPrice ?? 0;
  return r2(run.cashUsdt + run.quantity * price);
}

/**
 * Un tick de paper trading : lit les bougies réelles, calcule le signal,
 * applique stop-loss / take-profit / limites journalières et simule l'ordre.
 * Fonction pure à l'exception de la génération d'identifiants.
 */
export function tickBotRun(params: {
  run: BotRun;
  model: BotModelSpec;
  candles: MarketCandle[];
  now?: Date;
}): { run: BotRun; trades: BotTrade[]; equityUsdt: number; price: number; signal: BotSignal } {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const dayKey = nowIso.slice(0, 10);
  const model = params.model;
  const price = params.candles[params.candles.length - 1]?.close ?? 0;
  const signal = computeBotSignal(model, params.candles);
  const run: BotRun = { ...params.run };
  const trades: BotTrade[] = [];

  if (run.status !== 'RUNNING') {
    return { run, trades, equityUsdt: botRunEquity(run), price, signal };
  }
  if (!(price > 0)) {
    return { run, trades, equityUsdt: botRunEquity(run), price, signal };
  }

  if (run.dayKey !== dayKey) {
    run.dayKey = dayKey;
    run.tradesToday = 0;
    run.dayRealizedPnlUsdt = 0;
  }
  run.lastPriceUsdt = price;
  run.lastTickAtUtc = nowIso;

  const feeRate = model.feePct / 100;
  const slipRate = model.slippagePct / 100;

  if (run.quantity > 0 && run.entryPrice !== null) {
    const stopPrice = run.entryPrice * (1 - model.stopLossPct / 100);
    const tpPrice = run.entryPrice * (1 + model.takeProfitPct / 100);
    let exitReason: string | null = null;
    if (price <= stopPrice) exitReason = 'STOP_LOSS';
    else if (price >= tpPrice) exitReason = 'TAKE_PROFIT';
    else if (signal.action === 'SELL') exitReason = `SIGNAL : ${signal.reason}`;

    if (exitReason) {
      const exec = price * (1 - slipRate);
      const notional = run.quantity * exec;
      const fee = notional * feeRate;
      const proceeds = notional - fee;
      const pnl = proceeds - (run.quantity * run.entryPrice + run.entryFeeUsdt);
      trades.push(makeTrade(run, 'SELL', run.quantity, exec, fee, pnl, exitReason, nowIso));
      run.cashUsdt = r2(run.cashUsdt + proceeds);
      run.feesPaidUsdt = r2(run.feesPaidUsdt + fee);
      run.realizedPnlUsdt = r2(run.realizedPnlUsdt + pnl);
      run.dayRealizedPnlUsdt = r2(run.dayRealizedPnlUsdt + pnl);
      run.quantity = 0;
      run.entryPrice = null;
      run.entryFeeUsdt = 0;
    }
  }

  if (run.quantity === 0) {
    const lossLimit = -(run.virtualCapitalUsdt * model.dailyLossLimitPct) / 100;
    if (run.dayRealizedPnlUsdt <= lossLimit && run.dayRealizedPnlUsdt < 0) {
      run.dailyLossHaltedDay = dayKey;
    }
    const halted = run.dailyLossHaltedDay === dayKey;
    if (!halted && signal.action === 'BUY' && run.tradesToday < model.maxTradesPerDay) {
      const spend = Math.min(run.cashUsdt, run.virtualCapitalUsdt * (model.positionPct / 100));
      if (spend > 1) {
        const fee = spend * feeRate;
        const exec = price * (1 + slipRate);
        const qty = (spend - fee) / exec;
        trades.push(makeTrade(run, 'BUY', qty, exec, fee, null, `SIGNAL : ${signal.reason}`, nowIso));
        run.cashUsdt = r2(run.cashUsdt - spend);
        run.feesPaidUsdt = r2(run.feesPaidUsdt + fee);
        run.quantity = r4(qty);
        run.entryPrice = r4(exec);
        run.entryFeeUsdt = r2(fee);
        run.tradesToday += 1;
      }
    }
  }

  const equity = r2(run.cashUsdt + run.quantity * price);
  if (equity > run.peakEquityUsdt) run.peakEquityUsdt = equity;

  return { run, trades, equityUsdt: equity, price, signal };
}

/** Arrêt (manuel ou urgence) : clôture la position au prix fourni. */
export function stopBotRun(params: {
  run: BotRun;
  model: BotModelSpec;
  price: number | null;
  reason: string;
  status: 'STOPPED' | 'KILLED';
  now?: Date;
}): { run: BotRun; trades: BotTrade[] } {
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const model = params.model;
  const run: BotRun = { ...params.run };
  const trades: BotTrade[] = [];
  if (run.status !== 'RUNNING') return { run, trades };

  const price = params.price ?? run.lastPriceUsdt ?? run.entryPrice ?? 0;
  if (run.quantity > 0 && run.entryPrice !== null && price > 0) {
    const exec = price * (1 - model.slippagePct / 100);
    const notional = run.quantity * exec;
    const fee = notional * (model.feePct / 100);
    const proceeds = notional - fee;
    const pnl = proceeds - (run.quantity * run.entryPrice + run.entryFeeUsdt);
    trades.push(makeTrade(run, 'SELL', run.quantity, exec, fee, pnl, params.reason, nowIso));
    run.cashUsdt = r2(run.cashUsdt + proceeds);
    run.feesPaidUsdt = r2(run.feesPaidUsdt + fee);
    run.realizedPnlUsdt = r2(run.realizedPnlUsdt + pnl);
    run.dayRealizedPnlUsdt = r2(run.dayRealizedPnlUsdt + pnl);
    run.quantity = 0;
    run.entryPrice = null;
    run.entryFeeUsdt = 0;
  }
  run.status = params.status;
  run.stopReason = params.reason;
  if (price > 0) run.lastPriceUsdt = price;
  run.lastTickAtUtc = nowIso;
  return { run, trades };
}
