import { closeRealBotPosition, tickBotWithRealOrders, type AutoRealContext } from '../server/autoBot.ts';
import { BOT_MODELS } from '../server/botEngine.ts';
import {
  evaluateRealOrderGuardrails,
  REAL_PHRASES,
  sanitizeRealError,
  validateMandateLimits,
  type CcxtRealClient,
  type RealTradingConfig,
} from '../server/realTrading.ts';
import type { BotRun, MarketCandle } from '../src/types/domain.ts';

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

const config: RealTradingConfig = {
  enabled: true,
  maxOrderUsdt: 50,
  maxDailyUsdt: 200,
  maxOrdersPerDay: 5,
  mandateHours: 8,
  configured: true,
};

const autoMandate = {
  active: true,
  expiresAtUtc: new Date(Date.now() + 3600_000).toISOString(),
  maxOrderUsdt: 50,
  maxDailyUsdt: 200,
  maxOrdersPerDay: 5,
  autoAllowed: true,
};

const balance = { free: { USDT: 500, BTC: 2 }, total: { USDT: 500, BTC: 2 } };

function candlesAscending(): MarketCandle[] {
  const out: MarketCandle[] = [];
  const start = Date.now() - 100 * 3600_000;
  for (let i = 0; i < 100; i += 1) {
    const close = 100 + i;
    out.push({
      timestampUtc: new Date(start + i * 3600_000).toISOString(),
      open: close - 0.5,
      high: close + 0.5,
      low: close - 1,
      close,
      volume: 10,
    });
  }
  return out;
}

function candlesFalling(): MarketCandle[] {
  const out: MarketCandle[] = [];
  const start = Date.now() - 100 * 3600_000;
  for (let i = 0; i < 100; i += 1) {
    const close = 300 - i;
    out.push({
      timestampUtc: new Date(start + i * 3600_000).toISOString(),
      open: close + 0.5,
      high: close + 1,
      low: close - 0.5,
      close,
      volume: 10,
    });
  }
  return out;
}

function makeClient(options: { failWith?: string; ticker?: number } = {}) {
  const calls: Array<{ symbol: string; type: string; side: string; amount: number; price?: number }> = [];
  const client: CcxtRealClient = {
    loadMarkets: async () => ({}),
    market: () => ({ active: true, limits: { amount: { min: 0.0001 }, cost: { min: 1 } } }),
    fetchBalance: async () => balance,
    fetchTicker: async () => ({ last: options.ticker ?? 199 }),
    amountToPrecision: (_symbol, amount) => Number(amount.toFixed(6)),
    priceToPrecision: (_symbol, price) => Number(price.toFixed(2)),
    createOrder: async (symbol, type, side, amount, price) => {
      calls.push({ symbol, type, side, amount, price });
      if (options.failWith) throw new Error(options.failWith);
      const fill = options.ticker ?? 199;
      return {
        id: `ex-${calls.length}`,
        status: 'closed',
        filled: amount,
        remaining: 0,
        average: fill,
        fee: { cost: amount * fill * 0.001 },
      };
    },
    close: () => undefined,
  };
  return { client, calls };
}

function makeRun(overrides: Partial<BotRun> = {}): BotRun {
  const nowIso = new Date().toISOString();
  return {
    id: 'bot-test-1',
    userId: 'usr-1',
    modelId: 'BALANCED',
    modelName: 'Équilibré',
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
    startedAtUtc: nowIso,
    lastTickAtUtc: null,
    dayKey: nowIso.slice(0, 10),
    tradesToday: 0,
    dayRealizedPnlUsdt: 0,
    dailyLossHaltedDay: null,
    realizedPnlUsdt: 0,
    feesPaidUsdt: 0,
    peakEquityUsdt: 100,
    backtestId: 'bbt-1',
    guardrails: {
      positionPct: 35,
      stopLossPct: 5,
      takeProfitPct: 10,
      dailyLossLimitPct: 4,
      maxTradesPerDay: 3,
    },
    executionMode: 'REAL',
    connectionId: 'rconn-1',
    isSimulationOnly: false,
    ...overrides,
  };
}

function ctx(overrides: Partial<AutoRealContext> = {}): AutoRealContext {
  return {
    config,
    mandate: autoMandate,
    dayOrdersCount: 0,
    dayNotionalUsdt: 0,
    ...overrides,
  };
}

const model = BOT_MODELS.BALANCED;

console.log('--- 1. Mandat auto et garde-fous ---');
check('phrase auto définie', REAL_PHRASES.auto === 'AUTORISER LES ROBOTS REELS');
check(
  'mandat auto exigé quand requireAuto est vrai',
  !evaluateRealOrderGuardrails({
    config,
    mandate: { ...autoMandate, autoAllowed: false },
    amountUsdt: 10,
    dayOrdersCount: 0,
    dayNotionalUsdt: 0,
    requireAuto: true,
  }).ok
);
check(
  'mandat manuel accepté pour un ordre manuel',
  evaluateRealOrderGuardrails({
    config,
    mandate: { ...autoMandate, autoAllowed: false },
    amountUsdt: 10,
    dayOrdersCount: 0,
    dayNotionalUsdt: 0,
  }).ok
);
check(
  'mandat auto accepté pour un robot',
  evaluateRealOrderGuardrails({
    config,
    mandate: autoMandate,
    amountUsdt: 10,
    dayOrdersCount: 0,
    dayNotionalUsdt: 0,
    requireAuto: true,
  }).ok
);
check(
  'mandat expiré refusé',
  !evaluateRealOrderGuardrails({
    config,
    mandate: { ...autoMandate, expiresAtUtc: new Date(Date.now() - 1000).toISOString() },
    amountUsdt: 10,
    dayOrdersCount: 0,
    dayNotionalUsdt: 0,
    requireAuto: true,
  }).ok
);
const limits = validateMandateLimits({ maxOrderUsdt: '20', maxDailyUsdt: '80', maxOrdersPerDay: '2' }, config);
check('plafonds valides acceptés', limits.ok && limits.value.maxOrderUsdt === 20 && limits.value.maxOrdersPerDay === 2);
check('plafond par ordre au-dessus du serveur refusé', !validateMandateLimits({ maxOrderUsdt: '999', maxDailyUsdt: '999', maxOrdersPerDay: '2' }, config).ok);
check('plafond journalier sous le plafond par ordre refusé', !validateMandateLimits({ maxOrderUsdt: '30', maxDailyUsdt: '10', maxOrdersPerDay: '2' }, config).ok);
check('secret nettoyé dans un message d’erreur', !sanitizeRealError('Invalid API key mysecretkey123', ['mysecretkey123']).includes('mysecretkey123'));

console.log('--- 2. Robot papier inchangé ---');
{
  const fake = makeClient();
  const out = await tickBotWithRealOrders({
    run: makeRun({ executionMode: 'PAPER', connectionId: null, isSimulationOnly: true }),
    model,
    candles: candlesAscending(),
    client: null,
    ctx: ctx(),
  });
  check('papier : ordre simulé créé', out.trades.length === 1 && out.trades[0].isSimulationOnly === true);
  check('papier : aucun appel exchange', fake.calls.length === 0 && out.orders.length === 0);
  check('papier : position ouverte', out.run.quantity > 0);
}

console.log('--- 3. Robot réel : achat automatique ---');
{
  const fake = makeClient();
  const out = await tickBotWithRealOrders({
    run: makeRun(),
    model,
    candles: candlesAscending(),
    client: fake.client,
    ctx: ctx(),
  });
  check('réel : un ordre BUY au marché envoyé', fake.calls.length === 1 && fake.calls[0].side === 'buy' && fake.calls[0].type === 'market');
  check('réel : montant conforme à la position (35 % de 100)', Math.abs(fake.calls[0].amount * 199 - 35) < 1);
  check('réel : ordre enregistré source BOT_AUTO', out.orders.length === 1 && out.orders[0].source === 'BOT_AUTO' && out.orders[0].status === 'FILLED');
  check('réel : trade réel marqué', out.trades.length === 1 && out.trades[0].executionMode === 'REAL' && out.trades[0].isSimulationOnly === false && Boolean(out.trades[0].realOrderId));
  check('réel : position ouverte avec quantité exécutée', out.run.quantity > 0 && out.run.entryPrice !== null && out.run.isSimulationOnly === false);
  check('réel : liquidités diminuées', out.run.cashUsdt < 100);
}

console.log('--- 4. Robot réel : refus sans mandat auto ---');
{
  const fake = makeClient();
  const out = await tickBotWithRealOrders({
    run: makeRun(),
    model,
    candles: candlesAscending(),
    client: fake.client,
    ctx: ctx({ mandate: null }),
  });
  check('sans mandat : aucun ordre envoyé', fake.calls.length === 0 && out.orders.length === 0);
  check('sans mandat : erreur expliquée', out.errors.length > 0 && /mandat/i.test(out.errors[0]));
  check('sans mandat : position non ouverte', out.run.quantity === 0);
}
{
  const fake = makeClient();
  const out = await tickBotWithRealOrders({
    run: makeRun(),
    model,
    candles: candlesAscending(),
    client: fake.client,
    ctx: ctx({ mandate: { ...autoMandate, autoAllowed: false } }),
  });
  check('mandat manuel : robot refusé', fake.calls.length === 0 && out.errors.length > 0);
}
{
  const fake = makeClient();
  const out = await tickBotWithRealOrders({
    run: makeRun(),
    model,
    candles: candlesAscending(),
    client: fake.client,
    ctx: ctx({ dayNotionalUsdt: 200 }),
  });
  check('plafond journalier atteint : aucun ordre', fake.calls.length === 0 && out.errors.length > 0 && /journalier/i.test(out.errors[0]));
}
{
  const fake = makeClient();
  const out = await tickBotWithRealOrders({
    run: makeRun(),
    model,
    candles: candlesAscending(),
    client: fake.client,
    ctx: ctx({ dayOrdersCount: 5 }),
  });
  check('nombre d’ordres du jour atteint : refus', fake.calls.length === 0 && out.errors.length > 0);
}

console.log('--- 5. Robot réel : vente sur stop-loss ---');
{
  const fake = makeClient({ ticker: 150 });
  const run = makeRun({ quantity: 0.2, entryPrice: 220, cashUsdt: 60, lastPriceUsdt: 200 });
  const out = await tickBotWithRealOrders({
    run,
    model,
    candles: candlesFalling(),
    client: fake.client,
    ctx: ctx(),
  });
  check('stop-loss : ordre SELL au marché envoyé', fake.calls.length === 1 && fake.calls[0].side === 'sell');
  check('stop-loss : position clôturée', out.run.quantity === 0 && out.run.entryPrice === null);
  check('stop-loss : trade réel SELL enregistré', out.trades.length === 1 && out.trades[0].side === 'SELL' && out.trades[0].pnlUsdt !== null && out.trades[0].pnlUsdt < 0);
  check('stop-loss : perte réalisée comptabilisée', out.run.realizedPnlUsdt < 0 && out.run.cashUsdt > 0);
}

console.log('--- 6. Robot réel : clé refusée et secret protégé ---');
{
  const fake = makeClient({ failWith: 'Invalid API key mysecretkey123' });
  const out = await tickBotWithRealOrders({
    run: makeRun(),
    model,
    candles: candlesAscending(),
    client: fake.client,
    ctx: ctx(),
    secrets: ['mysecretkey123'],
  });
  check('clé refusée : marquée REJECTED', out.orders.length === 1 && out.orders[0].status === 'REJECTED' && out.credentialsRejected === true);
  check('clé refusée : secret absent du message', !out.orders[0].errorMessage?.includes('mysecretkey123'));
  check('clé refusée : position non ouverte', out.run.quantity === 0 && out.run.cashUsdt === 100);
}

console.log('--- 7. Clôture réelle d’une position ---');
{
  const fake = makeClient({ ticker: 180 });
  const run = makeRun({ quantity: 0.5, entryPrice: 200, cashUsdt: 0, lastPriceUsdt: 185 });
  const out = await closeRealBotPosition({
    run,
    model,
    price: 185,
    reason: 'Arrêt manuel',
    client: fake.client,
    ctx: ctx({ mandate: null }),
  });
  check('clôture : vendu même sans mandat actif', out.ok && fake.calls.length === 1 && fake.calls[0].side === 'sell');
  check('clôture : position soldée et P&L calculé', out.run.quantity === 0 && out.trade?.side === 'SELL' && out.trade.pnlUsdt !== null);
  check('clôture : ordre BOT_AUTO enregistré', out.order?.source === 'BOT_AUTO' && out.order.status === 'FILLED');
}
{
  const fake = makeClient({ failWith: 'Insufficient funds' });
  const run = makeRun({ quantity: 0.5, entryPrice: 200, cashUsdt: 0 });
  const out = await closeRealBotPosition({
    run,
    model,
    price: 185,
    reason: 'Arrêt manuel',
    client: fake.client,
    ctx: ctx(),
  });
  check('clôture échouée : robot non modifié', out.ok === false && out.run.quantity === 0.5 && Boolean(out.error));
}
{
  const out = await closeRealBotPosition({
    run: makeRun({ executionMode: 'PAPER', connectionId: null, isSimulationOnly: true }),
    model,
    price: 185,
    reason: 'Arrêt manuel',
    client: null,
    ctx: ctx(),
  });
  check('clôture papier : aucun appel exchange', out.ok && out.order === null);
}
{
  const fake = makeClient();
  const run = makeRun({ quantity: 0.5, entryPrice: 200, cashUsdt: 0 });
  const out = await closeRealBotPosition({
    run,
    model,
    price: 185,
    reason: 'Arrêt manuel',
    client: fake.client,
    ctx: ctx({ config: { ...config, enabled: false } }),
  });
  check('trading réel désactivé : clôture refusée', out.ok === false && fake.calls.length === 0);
}

console.log('');
console.log(`${passed}/${passed + failed} contrôles réussis`);
if (failed > 0) {
  console.log('Échecs :', failures.join(' | '));
  process.exit(1);
}
