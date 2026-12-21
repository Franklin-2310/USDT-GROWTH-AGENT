import assert from 'node:assert/strict';
import type { BotModelSpec, BotRun, MarketCandle } from '../src/types/domain.ts';
import {
  BOT_MODELS,
  botModelById,
  botRunEquity,
  computeBotSignal,
  evaluateBotBacktestGate,
  runBotBacktest,
  stopBotRun,
  tickBotRun,
} from '../server/botEngine.ts';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const T0 = new Date('2026-11-01T00:00:00.000Z').getTime();
const H4 = 4 * 3600_000;

function candlesFromPrices(prices: number[], stepMs = H4, spread = 0.002): MarketCandle[] {
  return prices.map((price, i) => {
    const open = i === 0 ? price : prices[i - 1];
    return {
      timestampUtc: new Date(T0 + i * stepMs).toISOString(),
      open,
      high: Math.max(open, price) * (1 + spread),
      low: Math.min(open, price) * (1 - spread),
      close: price,
      volume: 1000,
    };
  });
}

function decliningSeries(count = 80, start = 100, step = 0.3): number[] {
  return Array.from({ length: count }, (_, i) => Number((start - i * step).toFixed(4)));
}

function risingSeries(count = 80, start = 100, step = 0.4): number[] {
  return Array.from({ length: count }, (_, i) => Number((start + i * step).toFixed(4)));
}

function baseRun(overrides: Partial<BotRun> = {}): BotRun {
  return {
    id: 'bot-test-1',
    userId: 'user-test',
    modelId: 'PRUDENT',
    modelName: 'Prudent',
    symbol: 'BTC/USDT',
    timeframe: '4h',
    virtualCapitalUsdt: 100,
    cashUsdt: 100,
    quantity: 0,
    entryPrice: null,
    entryFeeUsdt: 0,
    lastPriceUsdt: null,
    status: 'RUNNING',
    stopReason: null,
    startedAtUtc: new Date(T0).toISOString(),
    lastTickAtUtc: null,
    dayKey: new Date(T0).toISOString().slice(0, 10),
    tradesToday: 0,
    dayRealizedPnlUsdt: 0,
    dailyLossHaltedDay: null,
    realizedPnlUsdt: 0,
    feesPaidUsdt: 0,
    peakEquityUsdt: 100,
    backtestId: null,
    guardrails: {
      positionPct: 20,
      stopLossPct: 3,
      takeProfitPct: 5,
      dailyLossLimitPct: 2,
      maxTradesPerDay: 2,
    },
    isSimulationOnly: true,
    ...overrides,
  };
}

const DAY1 = new Date('2026-12-18T10:00:00.000Z');

console.log('--- 1. Modèles ---');
check('six modèles disponibles (3 phase 11 + 3 phase 15)', Object.keys(BOT_MODELS).length === 6);
check('modèle PRUDENT retrouvé', botModelById('PRUDENT')?.id === 'PRUDENT');
check('modèle inconnu refusé', botModelById('TURBO') === null);
check(
  'taille de position croissante du prudent à l’agressif',
  BOT_MODELS.PRUDENT.positionPct < BOT_MODELS.BALANCED.positionPct && BOT_MODELS.BALANCED.positionPct < BOT_MODELS.AGGRESSIVE.positionPct
);
check(
  'plafond de perte journalière croissant',
  BOT_MODELS.PRUDENT.dailyLossLimitPct < BOT_MODELS.BALANCED.dailyLossLimitPct &&
    BOT_MODELS.BALANCED.dailyLossLimitPct < BOT_MODELS.AGGRESSIVE.dailyLossLimitPct
);

console.log('--- 2. Signaux ---');
const down = candlesFromPrices(decliningSeries(80));
const up = candlesFromPrices(risingSeries(80));
const prudentBuy = computeBotSignal(BOT_MODELS.PRUDENT, down);
check('prudent : achat en survente', prudentBuy.action === 'BUY', `${prudentBuy.action} — ${prudentBuy.reason}`);
const prudentSell = computeBotSignal(BOT_MODELS.PRUDENT, up);
check('prudent : vente en surachat', prudentSell.action === 'SELL', `${prudentSell.action} — ${prudentSell.reason}`);
const balancedBuy = computeBotSignal(BOT_MODELS.BALANCED, up);
check('équilibré : achat en tendance haussière', balancedBuy.action === 'BUY', `${balancedBuy.action} — ${balancedBuy.reason}`);
const balancedSell = computeBotSignal(BOT_MODELS.BALANCED, down);
check('équilibré : vente en tendance baissière', balancedSell.action === 'SELL', `${balancedSell.action} — ${balancedSell.reason}`);
const aggressiveBuy = computeBotSignal(BOT_MODELS.AGGRESSIVE, up);
check('agressif : achat en momentum haussier', aggressiveBuy.action === 'BUY', `${aggressiveBuy.action} — ${aggressiveBuy.reason}`);
const tooFew = computeBotSignal(BOT_MODELS.PRUDENT, candlesFromPrices(decliningSeries(20)));
check('pas assez de bougies : attente', tooFew.action === 'HOLD');

console.log('--- 3. Porte de validation du backtest ---');
const goodMetrics = {
  finalEquityUsdt: 112,
  netPnlUsdt: 12,
  netPnlPct: 12,
  maxDrawdownPct: 6,
  profitFactor: 1.8,
  winRatePct: 60,
  tradesCount: 8,
};
const goodGate = evaluateBotBacktestGate(BOT_MODELS.PRUDENT, goodMetrics);
check('backtest sain validé', goodGate.passed && goodGate.reasons.length === 0);
const badGate = evaluateBotBacktestGate(BOT_MODELS.PRUDENT, {
  finalEquityUsdt: 90,
  netPnlUsdt: -10,
  netPnlPct: -10,
  maxDrawdownPct: 25,
  profitFactor: 0.8,
  winRatePct: 30,
  tradesCount: 1,
});
check('backtest faible refusé', !badGate.passed);
check(
  'motifs de refus détaillés',
  badGate.reasons.some((r) => r.includes('Pas assez de trades')) &&
    badGate.reasons.some((r) => r.includes('Rendement net')) &&
    badGate.reasons.some((r) => r.includes('Facteur de profit')) &&
    badGate.reasons.some((r) => r.includes('Baisse maximale'))
);

console.log('--- 4. Backtest sur bougies ---');
// V-shape : baisse puis forte hausse.
const vPrices = [...decliningSeries(70, 100, 0.35), ...risingSeries(50, 76, 0.8)];
const vCandles = candlesFromPrices(vPrices);
const cheapModel: BotModelSpec = { ...BOT_MODELS.PRUDENT, feePct: 0, slippagePct: 0 };
const normal = runBotBacktest({ userId: 'u1', model: cheapModel, symbol: 'BTC/USDT', timeframe: '4h', periodDays: 30, virtualCapitalUsdt: 100, candles: vCandles, now: DAY1 });
const costly = runBotBacktest({ userId: 'u1', model: { ...cheapModel, feePct: 1, slippagePct: 0.5 }, symbol: 'BTC/USDT', timeframe: '4h', periodDays: 30, virtualCapitalUsdt: 100, candles: vCandles, now: DAY1 });
check('backtest produit une courbe', normal.backtest.equityCurve.length > 10);
check('backtest produit des trades', normal.backtest.tradesCount >= 1, `trades=${normal.backtest.tradesCount}`);
check('trades fermés avec motif', normal.trades.every((t) => Boolean(t.exitReason)));
check('métriques finies', [normal.backtest.netPnlPct, normal.backtest.maxDrawdownPct, normal.backtest.profitFactor, normal.backtest.winRatePct].every(Number.isFinite));
check('frais plus élevés => résultat au plus égal', costly.backtest.finalEquityUsdt <= normal.backtest.finalEquityUsdt, `${costly.backtest.finalEquityUsdt} vs ${normal.backtest.finalEquityUsdt}`);
check('aucune trésorerie négative dans le backtest', normal.backtest.equityCurve.every((p) => p.equity >= 0));
check('backtest marqué simulation', normal.backtest.isSimulationOnly === true);
check('identifiant de backtest unique', normal.backtest.id !== costly.backtest.id);
check('bougies insuffisantes : erreur claire', (() => {
  try {
    runBotBacktest({ userId: 'u1', model: cheapModel, symbol: 'BTC/USDT', timeframe: '4h', periodDays: 10, virtualCapitalUsdt: 100, candles: candlesFromPrices(risingSeries(20)), now: DAY1 });
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes('60');
  }
})());

console.log('--- 5. Tick papier : achat puis take-profit ---');
const buyTick = tickBotRun({ run: baseRun(), model: BOT_MODELS.PRUDENT, candles: down, now: DAY1 });
check('achat simulé', buyTick.trades.length === 1 && buyTick.trades[0].side === 'BUY');
check('position ouverte (20 % de 100 = 20 USDT engagés)', buyTick.run.quantity > 0 && buyTick.run.cashUsdt < 80.01 && buyTick.run.cashUsdt > 79.9, `cash=${buyTick.run.cashUsdt}`);
check('prix d’entrée avec glissement', buyTick.run.entryPrice !== null && buyTick.run.entryPrice > down[down.length - 1].close);
check('compteur d’entrées du jour = 1', buyTick.run.tradesToday === 1);
check('frais enregistrés', buyTick.run.feesPaidUsdt > 0);
const tpPrice = (buyTick.run.entryPrice ?? 0) * 1.06;
const tpCandles = candlesFromPrices([...decliningSeries(79), Number(tpPrice.toFixed(4))]);
const tpTick = tickBotRun({ run: buyTick.run, model: BOT_MODELS.PRUDENT, candles: tpCandles, now: new Date(DAY1.getTime() + 3600_000) });
check('take-profit déclenché', tpTick.trades.length === 1 && tpTick.trades[0].side === 'SELL' && tpTick.run.quantity === 0);
check('gain réalisé positif', tpTick.run.realizedPnlUsdt > 0, `pnl=${tpTick.run.realizedPnlUsdt}`);
check('raison take-profit', (tpTick.trades[0]?.reason ?? '').includes('TAKE_PROFIT'));
check('valeur finale > capital', tpTick.equityUsdt > 100, `equity=${tpTick.equityUsdt}`);

console.log('--- 6. Limites journalières ---');
const capped = tickBotRun({ run: baseRun({ tradesToday: 2, dayKey: DAY1.toISOString().slice(0, 10) }), model: BOT_MODELS.PRUDENT, candles: down, now: DAY1 });
check('plafond d’entrées par jour respecté', capped.trades.length === 0 && capped.run.quantity === 0);
const nextDay = new Date('2026-12-19T10:00:00.000Z');
const nextDayTick = tickBotRun({ run: baseRun({ tradesToday: 2 }), model: BOT_MODELS.PRUDENT, candles: down, now: nextDay });
check('nouveau jour : compteur remis à zéro', nextDayTick.run.tradesToday === 1 && nextDayTick.trades.length === 1);

// Perte journalière : position 100 %, stop 8 %, limite 2 % => le stop déclenche l'arrêt des entrées.
const risky: BotModelSpec = { ...BOT_MODELS.PRUDENT, positionPct: 100, stopLossPct: 8, takeProfitPct: 50, dailyLossLimitPct: 2, feePct: 0, slippagePct: 0 };
const entry = tickBotRun({ run: baseRun({ virtualCapitalUsdt: 100, cashUsdt: 100 }), model: risky, candles: down, now: DAY1 });
check('entrée à 100 % du capital', entry.run.quantity > 0 && entry.run.cashUsdt === 0, `cash=${entry.run.cashUsdt}`);
const crashPrice = (entry.run.entryPrice ?? 0) * 0.9;
const crashTick = tickBotRun({
  run: entry.run,
  model: risky,
  candles: candlesFromPrices([...decliningSeries(79), Number(crashPrice.toFixed(4))]),
  now: new Date(DAY1.getTime() + 3600_000),
});
check('stop-loss déclenché', crashTick.trades.some((t) => t.side === 'SELL' && t.reason.includes('STOP_LOSS')));
check('perte journalière négative', crashTick.run.dayRealizedPnlUsdt < -2, `jour=${crashTick.run.dayRealizedPnlUsdt}`);
check('entrées bloquées pour la journée', crashTick.run.dailyLossHaltedDay === DAY1.toISOString().slice(0, 10));
const retry = tickBotRun({
  run: crashTick.run,
  model: risky,
  candles: down,
  now: new Date(DAY1.getTime() + 7200_000),
});
check('aucune nouvelle entrée après la limite', retry.trades.length === 0 && retry.run.quantity === 0);

console.log('--- 7. Arrêt manuel / urgence ---');
const openRun = tickBotRun({ run: baseRun(), model: BOT_MODELS.PRUDENT, candles: down, now: DAY1 }).run;
const stopped = stopBotRun({ run: openRun, model: BOT_MODELS.PRUDENT, price: (openRun.entryPrice ?? 0) * 1.02, reason: 'Arrêt manuel', status: 'STOPPED', now: DAY1 });
check('arrêt clôture la position', stopped.run.quantity === 0 && stopped.run.status === 'STOPPED' && stopped.trades.length === 1);
check('vente de clôture enregistrée', stopped.trades[0].side === 'SELL');
const killed = stopBotRun({ run: openRun, model: BOT_MODELS.PRUDENT, price: (openRun.entryPrice ?? 0) * 0.99, reason: 'Arrêt d’urgence', status: 'KILLED', now: DAY1 });
check('arrêt d’urgence : statut KILLED', killed.run.status === 'KILLED' && killed.run.stopReason === 'Arrêt d’urgence');
const secondStop = stopBotRun({ run: stopped.run, model: BOT_MODELS.PRUDENT, price: 100, reason: 'Encore', status: 'STOPPED', now: DAY1 });
check('double arrêt sans effet', secondStop.trades.length === 0 && secondStop.run.status === 'STOPPED');
const tickStopped = tickBotRun({ run: stopped.run, model: BOT_MODELS.PRUDENT, candles: down, now: DAY1 });
check('robot arrêté : tick sans effet', tickStopped.trades.length === 0);

console.log('--- 8. Valeur du portefeuille ---');
check('valeur = liquidités + quantité × dernier prix', botRunEquity(baseRun({ cashUsdt: 50, quantity: 2, entryPrice: 25, lastPriceUsdt: 30 })) === 110);
check('valeur sans prix : prix d’entrée utilisé', botRunEquity(baseRun({ cashUsdt: 50, quantity: 2, entryPrice: 25, lastPriceUsdt: null })) === 100);

console.log(`\nPhase 11 bots: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('Échecs :', failures.join(' | '));
  process.exit(1);
}
