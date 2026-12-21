import { tickBotWithRealOrders, type AutoRealContext } from '../server/autoBot.ts';
import {
  BOT_MODEL_LIST,
  BOT_MODELS,
  botModelById,
  computeBotSignal,
  evaluateBotBacktestGate,
  runBotBacktest,
  tickBotRun,
} from '../server/botEngine.ts';
import type { CcxtRealClient } from '../server/realTrading.ts';
import type { BotModelSpec, BotRun, MarketCandle } from '../src/types/domain.ts';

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

const H4 = 4 * 3600_000;
const T0 = new Date('2025-01-01T00:00:00.000Z').getTime();

function candlesFromPrices(prices: number[], spread = 0.003): MarketCandle[] {
  return prices.map((price, i) => {
    const open = i === 0 ? price : prices[i - 1];
    return {
      timestampUtc: new Date(T0 + i * H4).toISOString(),
      open,
      high: Math.max(open, price) * (1 + spread),
      low: Math.min(open, price) * (1 - spread),
      close: price,
      volume: 1000,
    };
  });
}

function rising(count: number, start: number, step: number): number[] {
  return Array.from({ length: count }, (_, i) => Number((start + i * step).toFixed(4)));
}

function falling(count: number, start: number, step: number): number[] {
  return Array.from({ length: count }, (_, i) => Number((start - i * step).toFixed(4)));
}

// --- Séries de test ---
// Tendance lente haussière, 19 bougies latérales, puis cassure au-dessus du canal.
const turtlePrices = [
  ...rising(200, 80, 0.15),
  ...Array.from({ length: 19 }, (_, i) => (i % 2 === 0 ? 110 : 109.6)),
  112,
  ...rising(16, 112, 0.8),
  125,
  115.5,
];

// Tendance lente haussière puis repli marqué (sous la bande basse de Bollinger).
const pullbackPrices = [
  ...rising(200, 80, 0.3),
  137,
  134,
  131,
  128,
  126,
];

// Tendance haussière puis grille DCA : trois paliers de baisse puis rebond.
const gridPrices = [
  ...rising(200, 50, 0.25),
  100,
  97.5,
  95,
  92.75,
  104,
];

const risingPrices = rising(220, 80, 0.2);
const fallingPrices = falling(220, 140, 0.3);

const turtleBuy = computeBotSignal(BOT_MODELS.TURTLE, candlesFromPrices(turtlePrices.slice(0, 220)));
const turtleSell = computeBotSignal(BOT_MODELS.TURTLE, candlesFromPrices(fallingPrices));
const gridBuy = computeBotSignal(BOT_MODELS.GRID_DCA, candlesFromPrices(pullbackPrices));
const gridSell = computeBotSignal(BOT_MODELS.GRID_DCA, candlesFromPrices(risingPrices));
const sentinelBuy = computeBotSignal(BOT_MODELS.SENTINEL, candlesFromPrices(pullbackPrices));
const sentinelSell = computeBotSignal(BOT_MODELS.SENTINEL, candlesFromPrices(risingPrices));
const tooFewTurtle = computeBotSignal(BOT_MODELS.TURTLE, candlesFromPrices(rising(100, 80, 0.5)));
const tooFewGrid = computeBotSignal(BOT_MODELS.GRID_DCA, candlesFromPrices(pullbackPrices.slice(0, 150)));

function baseRun(model: BotModelSpec, overrides: Partial<BotRun> = {}): BotRun {
  return {
    id: 'bot-p15',
    userId: 'user-p15',
    modelId: model.id,
    modelName: model.name,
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
      positionPct: model.positionPct,
      stopLossPct: model.stopLossPct,
      takeProfitPct: model.takeProfitPct,
      dailyLossLimitPct: model.dailyLossLimitPct,
      maxTradesPerDay: model.maxTradesPerDay,
    },
    isSimulationOnly: true,
    ...overrides,
  };
}

const tickTime = new Date(T0 + 300 * H4);

console.log('--- 1. Modèles de la phase 15 ---');
check('six modèles disponibles', Object.keys(BOT_MODELS).length === 6 && BOT_MODEL_LIST.length === 6);
check('Tortue retrouvée', botModelById('TURTLE')?.id === 'TURTLE');
check('Grille retrouvée', botModelById('GRID_DCA')?.id === 'GRID_DCA');
check('Sentinelle retrouvée', botModelById('SENTINEL')?.id === 'SENTINEL');
check('Tortue : stop suiveur défini', (BOT_MODELS.TURTLE.trailingStopPct ?? 0) > 0);
check(
  'Grille : jusqu’à 3 niveaux espacés de 2,5 %',
  BOT_MODELS.GRID_DCA.dcaLevels === 3 && BOT_MODELS.GRID_DCA.dcaStepPct === 2.5
);
check(
  'Sentinelle : stop 5 %, objectif 10 %',
  BOT_MODELS.SENTINEL.stopLossPct === 5 && BOT_MODELS.SENTINEL.takeProfitPct === 10
);
check(
  'les nouveaux modèles exigent la tendance longue (200 bougies minimum)',
  tooFewTurtle.action === 'HOLD' && tooFewTurtle.reason.includes('200') && tooFewGrid.action === 'HOLD'
);

console.log('--- 2. Signaux ---');
check('Tortue : achat sur cassure du canal Donchian', turtleBuy.action === 'BUY', `${turtleBuy.action} — ${turtleBuy.reason}`);
check('Tortue : vente sous le canal / EMA 200', turtleSell.action === 'SELL', `${turtleSell.action} — ${turtleSell.reason}`);
check('Grille : achat de repli en tendance longue', gridBuy.action === 'BUY', `${gridBuy.action} — ${gridBuy.reason}`);
check('Grille : vente en zone de revente (RSI > 68)', gridSell.action === 'SELL', `${gridSell.action} — ${gridSell.reason}`);
check('Sentinelle : achat sous la bande basse de Bollinger', sentinelBuy.action === 'BUY', `${sentinelBuy.action} — ${sentinelBuy.reason}`);
check('Sentinelle : vente au retour vers la moyenne', sentinelSell.action === 'SELL', `${sentinelSell.action} — ${sentinelSell.reason}`);

console.log('--- 3. Porte de validation ---');
for (const model of [BOT_MODELS.TURTLE, BOT_MODELS.GRID_DCA, BOT_MODELS.SENTINEL]) {
  const good = evaluateBotBacktestGate(model, {
    finalEquityUsdt: 112,
    netPnlUsdt: 12,
    netPnlPct: 12,
    maxDrawdownPct: 4,
    profitFactor: 1.8,
    winRatePct: 60,
    tradesCount: model.minTrades + 2,
  });
  const bad = evaluateBotBacktestGate(model, {
    finalEquityUsdt: 90,
    netPnlUsdt: -10,
    netPnlPct: -10,
    maxDrawdownPct: 30,
    profitFactor: 0.5,
    winRatePct: 20,
    tradesCount: 1,
  });
  check(`${model.name} : bon backtest validé`, good.passed && good.reasons.length === 0);
  check(`${model.name} : mauvais backtest refusé`, !bad.passed && bad.reasons.length >= 3);
}

console.log('--- 4. Backtests sur séries construites ---');
const turtleBt = runBotBacktest({
  userId: 'u1',
  model: BOT_MODELS.TURTLE,
  symbol: 'BTC/USDT',
  timeframe: '4h',
  periodDays: 30,
  virtualCapitalUsdt: 100,
  candles: candlesFromPrices(turtlePrices),
  now: tickTime,
});
check('Tortue : backtest produit des trades', turtleBt.backtest.tradesCount >= 1, `trades=${turtleBt.backtest.tradesCount}`);
check(
  'Tortue : sortie par stop suiveur enregistrée',
  turtleBt.trades.some((t) => t.exitReason === 'TRAILING_STOP'),
  turtleBt.trades.map((t) => t.exitReason).join(',')
);
check('Tortue : aucune trésorerie négative', turtleBt.backtest.equityCurve.every((p) => p.equity >= 0));

const gridBt = runBotBacktest({
  userId: 'u1',
  model: BOT_MODELS.GRID_DCA,
  symbol: 'BTC/USDT',
  timeframe: '4h',
  periodDays: 40,
  virtualCapitalUsdt: 100,
  candles: candlesFromPrices(gridPrices),
  now: tickTime,
});
check('Grille : backtest produit des trades', gridBt.backtest.tradesCount >= 1, `trades=${gridBt.backtest.tradesCount}`);
check('Grille : métriques finies', [gridBt.backtest.netPnlPct, gridBt.backtest.maxDrawdownPct, gridBt.backtest.profitFactor].every(Number.isFinite));

const sentinelBt = runBotBacktest({
  userId: 'u1',
  model: BOT_MODELS.SENTINEL,
  symbol: 'BTC/USDT',
  timeframe: '4h',
  periodDays: 30,
  virtualCapitalUsdt: 100,
  candles: candlesFromPrices([...pullbackPrices, ...rising(20, 128, 0.5)]),
  now: tickTime,
});
check('Sentinelle : backtest produit des trades', sentinelBt.backtest.tradesCount >= 1, `trades=${sentinelBt.backtest.tradesCount}`);
check('Sentinelle : aucune trésorerie négative', sentinelBt.backtest.equityCurve.every((p) => p.equity >= 0));

console.log('--- 5. Tick : stop suiveur de la Tortue ---');
const openTurtle = baseRun(BOT_MODELS.TURTLE, {
  quantity: 1,
  entryPrice: 100,
  entryFeeUsdt: 0.1,
  cashUsdt: 70,
  trailingHighPrice: 110,
});
const trailExit = tickBotRun({
  run: openTurtle,
  model: BOT_MODELS.TURTLE,
  candles: candlesFromPrices([...rising(219, 80, 0.1), 103]),
  now: tickTime,
});
check('stop suiveur : vente déclenchée sous 110 × (1 - 6 %)', trailExit.trades.length === 1 && trailExit.trades[0].side === 'SELL');
check('stop suiveur : motif TRAILING_STOP', (trailExit.trades[0]?.reason ?? '').includes('TRAILING_STOP'));
check('stop suiveur : position soldée et gain positif', trailExit.run.quantity === 0 && trailExit.run.realizedPnlUsdt > 0 && trailExit.run.trailingHighPrice === null);

const highUpdate = tickBotRun({
  run: openTurtle,
  model: BOT_MODELS.TURTLE,
  candles: candlesFromPrices([...rising(219, 80, 0.1), 108]),
  now: tickTime,
});
check('stop suiveur : le plus haut reste à 110 (pas de baisse)', highUpdate.run.trailingHighPrice === 110 && highUpdate.trades.length === 0);

const freshTurtle = baseRun(BOT_MODELS.TURTLE, {
  quantity: 1,
  entryPrice: 100,
  entryFeeUsdt: 0.1,
  cashUsdt: 70,
  trailingHighPrice: 100,
});
const raiseHigh = tickBotRun({
  run: freshTurtle,
  model: BOT_MODELS.TURTLE,
  candles: candlesFromPrices([...rising(219, 80, 0.1), 112]),
  now: tickTime,
});
check('stop suiveur : nouveau plus haut enregistré', raiseHigh.run.trailingHighPrice === 112, `high=${raiseHigh.run.trailingHighPrice}`);
const dropAfterHigh = tickBotRun({
  run: raiseHigh.run,
  model: BOT_MODELS.TURTLE,
  candles: candlesFromPrices([...rising(219, 80, 0.1), 105]),
  now: tickTime,
});
check('stop suiveur : sortie après repli de 6 % depuis 112', dropAfterHigh.trades.length === 1 && (dropAfterHigh.trades[0]?.reason ?? '').includes('TRAILING_STOP'));

console.log('--- 6. Tick : grille DCA (achats étagés et vente du lot moyen) ---');
let gridRun = baseRun(BOT_MODELS.GRID_DCA, {
  quantity: 0.15,
  entryPrice: 100,
  entryFeeUsdt: 0.015,
  cashUsdt: 85,
  gridEntries: 1,
  lastEntryPrice: 100,
  tradesToday: 1,
});
const gridStep1 = tickBotRun({
  run: gridRun,
  model: BOT_MODELS.GRID_DCA,
  candles: candlesFromPrices([...rising(219, 50, 0.25), 97]),
  now: tickTime,
});
check('grille : deuxième achat sous 97,5', gridStep1.trades.length === 1 && gridStep1.trades[0].side === 'BUY' && gridStep1.trades[0].reason.includes('niveau 2/3'));
check('grille : entrée moyenne abaissée', gridStep1.run.entryPrice !== null && gridStep1.run.entryPrice < 100 && gridStep1.run.quantity > 0.15);
const lastEntryAfterStep1 = gridStep1.run.lastEntryPrice ?? 0;
check(
  'grille : compteur de niveaux = 2',
  gridStep1.run.gridEntries === 2 && Math.abs(lastEntryAfterStep1 - 97 * 1.001) < 0.01,
  `niveaux=${gridStep1.run.gridEntries} dernier=${lastEntryAfterStep1}`
);
check('grille : liquidités diminuées de 15 USDT', Math.abs(gridStep1.run.cashUsdt - 70) < 0.05, `cash=${gridStep1.run.cashUsdt}`);
const avgAfter2 = gridStep1.run.entryPrice ?? 0;

const gridStep2 = tickBotRun({
  run: gridStep1.run,
  model: BOT_MODELS.GRID_DCA,
  candles: candlesFromPrices([...rising(219, 50, 0.25), 94.5]),
  now: tickTime,
});
check('grille : troisième achat sous 97 × (1 - 2,5 %)', gridStep2.trades.length === 1 && gridStep2.trades[0].reason.includes('niveau 3/3'));
check('grille : troisième niveau enregistré', gridStep2.run.gridEntries === 3 && gridStep2.run.entryPrice !== null && gridStep2.run.entryPrice < avgAfter2);

const gridCapped = tickBotRun({
  run: gridStep2.run,
  model: BOT_MODELS.GRID_DCA,
  candles: candlesFromPrices([...rising(219, 50, 0.25), 92]),
  now: tickTime,
});
check('grille : plafond de 3 niveaux respecté', gridCapped.trades.length === 0 && gridCapped.run.gridEntries === 3);

const avgAfter3 = gridCapped.run.entryPrice ?? 0;
const tpTarget = Number((avgAfter3 * 1.041).toFixed(2));
const gridTakeProfit = tickBotRun({
  run: gridCapped.run,
  model: BOT_MODELS.GRID_DCA,
  candles: candlesFromPrices([...rising(219, 50, 0.25), tpTarget]),
  now: tickTime,
});
check('grille : vente de tout le lot moyen au take-profit', gridTakeProfit.trades.length === 1 && gridTakeProfit.trades[0].side === 'SELL');
check('grille : position soldée, niveaux remis à zéro', gridTakeProfit.run.quantity === 0 && gridTakeProfit.run.gridEntries === 0);
check('grille : gain réalisé positif', gridTakeProfit.run.realizedPnlUsdt > 0, `pnl=${gridTakeProfit.run.realizedPnlUsdt}`);

console.log('--- 7. Auto-réel : les nouveaux états suivent les ordres exécutés ---');
const config: AutoRealContext = {
  config: {
    enabled: true,
    maxOrderUsdt: 50,
    maxDailyUsdt: 200,
    maxOrdersPerDay: 5,
    mandateHours: 8,
    configured: true,
  },
  mandate: {
    active: true,
    expiresAtUtc: new Date(Date.now() + 3600_000).toISOString(),
    maxOrderUsdt: 50,
    maxDailyUsdt: 200,
    maxOrdersPerDay: 5,
    autoAllowed: true,
  },
  dayOrdersCount: 0,
  dayNotionalUsdt: 0,
};
const calls: string[] = [];
const fakeClient: CcxtRealClient = {
  loadMarkets: async () => ({}),
  market: () => ({ active: true, limits: { amount: { min: 0.0001 }, cost: { min: 1 } } }),
  fetchBalance: async () => ({ free: { USDT: 500, BTC: 2 }, total: { USDT: 500, BTC: 2 } }),
  fetchTicker: async () => ({ last: 97 }),
  amountToPrecision: (_symbol, amount) => Number(amount.toFixed(6)),
  priceToPrecision: (_symbol, price) => Number(price.toFixed(2)),
  createOrder: async (_symbol, _type, side, amount) => {
    calls.push(side);
    return {
      id: 'ex-1',
      status: 'closed',
      filled: amount,
      remaining: 0,
      average: 97,
      fee: { cost: amount * 97 * 0.001 },
    };
  },
  close: () => undefined,
};
const realGridRun = baseRun(BOT_MODELS.GRID_DCA, {
  quantity: 0.15,
  entryPrice: 100,
  entryFeeUsdt: 0.015,
  cashUsdt: 85,
  gridEntries: 1,
  lastEntryPrice: 100,
  tradesToday: 1,
  executionMode: 'REAL',
  isSimulationOnly: false,
});
const realOutcome = await tickBotWithRealOrders({
  run: realGridRun,
  model: BOT_MODELS.GRID_DCA,
  candles: candlesFromPrices([...rising(219, 50, 0.25), 97]),
  client: fakeClient,
  ctx: config,
});
check('auto-réel : ordre d’achat de grille exécuté', realOutcome.executedCount === 1 && calls[0] === 'buy');
check(
  'auto-réel : niveau de grille mis à jour après exécution',
  realOutcome.run.gridEntries === 2 && realOutcome.run.lastEntryPrice === 97
);
check('auto-réel : entrée moyenne mise à jour', (realOutcome.run.entryPrice ?? 100) < 100);
const realTrailRun = baseRun(BOT_MODELS.TURTLE, {
  quantity: 1,
  entryPrice: 100,
  entryFeeUsdt: 0.1,
  cashUsdt: 70,
  trailingHighPrice: 100,
  executionMode: 'REAL',
  isSimulationOnly: false,
});
const realTrailOutcome = await tickBotWithRealOrders({
  run: realTrailRun,
  model: BOT_MODELS.TURTLE,
  candles: candlesFromPrices([...rising(219, 80, 0.1), 112]),
  client: fakeClient,
  ctx: config,
});
check('auto-réel : plus haut du stop suiveur avance sans ordre', realTrailOutcome.run.trailingHighPrice === 112);

console.log(`\nPhase 15 modèles: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('Échecs :', failures.join(' | '));
  process.exit(1);
}
