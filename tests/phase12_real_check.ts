import assert from 'node:assert/strict';
import {
  cancelRealOrderWithClient,
  computeBaseQuantity,
  createRealExchangeClient,
  evaluateRealOrderGuardrails,
  executeRealOrder,
  getRealTradingConfig,
  mapCcxtOrderStatus,
  normalizeRealSymbol,
  REAL_PHRASES,
  sanitizeRealError,
  validateRealOrderInput,
  type CcxtRealClient,
  type RealTradingConfig,
} from '../server/realTrading.ts';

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

const enabledConfig: RealTradingConfig = {
  enabled: true,
  maxOrderUsdt: 50,
  maxDailyUsdt: 200,
  maxOrdersPerDay: 5,
  mandateHours: 8,
  configured: true,
};

const activeMandate = {
  active: true,
  expiresAtUtc: new Date(Date.now() + 3600_000).toISOString(),
  maxOrderUsdt: 30,
  maxDailyUsdt: 100,
  maxOrdersPerDay: 3,
};

console.log('--- 1. Configuration et défauts sûrs ---');
const off = getRealTradingConfig({});
check('trading réel désactivé par défaut', off.enabled === false && off.configured === false);
const on = getRealTradingConfig({ REAL_TRADING_ENABLED: 'true', REAL_MAX_ORDER_USDT: '75', REAL_MAX_DAILY_USDT: '300', REAL_MAX_ORDERS_PER_DAY: '4', REAL_MANDATE_HOURS: '6' });
check('configuration lue depuis l’environnement', on.enabled && on.maxOrderUsdt === 75 && on.maxDailyUsdt === 300 && on.maxOrdersPerDay === 4 && on.mandateHours === 6);
const clamped = getRealTradingConfig({ REAL_TRADING_ENABLED: 'true', REAL_MAX_ORDER_USDT: '999999', REAL_MANDATE_HOURS: '999', REAL_MAX_ORDERS_PER_DAY: '999' });
check('plafonds bornés', clamped.maxOrderUsdt === 100_000 && clamped.mandateHours === 24 && clamped.maxOrdersPerDay === 100);
const dailyBumped = getRealTradingConfig({ REAL_TRADING_ENABLED: 'true', REAL_MAX_ORDER_USDT: '80', REAL_MAX_DAILY_USDT: '10' });
check('plafond journalier au moins égal au plafond par ordre', dailyBumped.maxDailyUsdt >= 80);
check('valeur non booléenne ne suffit pas', getRealTradingConfig({ REAL_TRADING_ENABLED: '1' }).enabled === false && getRealTradingConfig({ REAL_TRADING_ENABLED: 'yes' }).enabled === false);

console.log('--- 2. Validation des entrées ---');
check('symbole normalisé', normalizeRealSymbol(' btc/usdt ') === 'BTC/USDT');
check('symbole invalide refusé', normalizeRealSymbol('BTCUSDT') === null && normalizeRealSymbol('BTC/USDT/1') === null);
const validOrder = validateRealOrderInput({
  symbol: 'eth/usdt',
  side: 'BUY',
  type: 'LIMIT',
  amountUsdt: 25,
  limitPrice: 3000,
  confirmText: REAL_PHRASES.order,
});
check('ordre limite valide', validOrder.ok && validOrder.value.symbol === 'ETH/USDT' && validOrder.value.limitPrice === 3000);
const noPhrase = validateRealOrderInput({ symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 10, confirmText: 'ok' });
check('phrase incorrecte refusée', !noPhrase.ok);
const noLimitPrice = validateRealOrderInput({ symbol: 'BTC/USDT', side: 'BUY', type: 'LIMIT', amountUsdt: 10, confirmText: REAL_PHRASES.order });
check('prix limite manquant refusé', !noLimitPrice.ok);
const badSide = validateRealOrderInput({ symbol: 'BTC/USDT', side: 'HOLD', type: 'MARKET', amountUsdt: 10, confirmText: REAL_PHRASES.order });
check('sens invalide refusé', !badSide.ok);
const badAmount = validateRealOrderInput({ symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: -5, confirmText: REAL_PHRASES.order });
check('montant négatif refusé', !badAmount.ok);
check('quantité de base calculée', computeBaseQuantity(20, 200) === 0.1);
check('quantité arrondie à 8 décimales', computeBaseQuantity(10, 3) === 3.33333333);
check('quantité invalide sur prix nul', computeBaseQuantity(10, 0) === null);

console.log('--- 3. Garde-fous d’ordre ---');
const base = { config: enabledConfig, amountUsdt: 20, dayOrdersCount: 0, dayNotionalUsdt: 0 };
check('fonction désactivée bloquée', !evaluateRealOrderGuardrails({ ...base, config: { ...enabledConfig, enabled: false }, mandate: activeMandate }).ok);
check('sans mandat bloqué', !evaluateRealOrderGuardrails({ ...base, mandate: null }).ok);
check('mandat inactif bloqué', !evaluateRealOrderGuardrails({ ...base, mandate: { ...activeMandate, active: false } }).ok);
check('mandat expiré bloqué', !evaluateRealOrderGuardrails({ ...base, mandate: { ...activeMandate, expiresAtUtc: new Date(Date.now() - 1000).toISOString() } }).ok);
const orderCap = evaluateRealOrderGuardrails({ ...base, mandate: activeMandate, amountUsdt: 35 });
check('plafond par ordre le plus bas appliqué (30 < 50)', !orderCap.ok && orderCap.error.includes('30'));
const overServer = evaluateRealOrderGuardrails({ ...base, mandate: { ...activeMandate, maxOrderUsdt: 100 }, amountUsdt: 60 });
check('plafond serveur appliqué (50 < 100)', !overServer.ok && overServer.error.includes('50'));
const daily = evaluateRealOrderGuardrails({ ...base, mandate: activeMandate, amountUsdt: 20, dayNotionalUsdt: 90 });
check('plafond journalier bloqué (90 + 20 > 100)', !daily.ok);
const count = evaluateRealOrderGuardrails({ ...base, mandate: activeMandate, amountUsdt: 20, dayOrdersCount: 3 });
check('nombre d’ordres du jour bloqué', !count.ok);
const okGuard = evaluateRealOrderGuardrails({ ...base, mandate: activeMandate, amountUsdt: 20, dayNotionalUsdt: 40, dayOrdersCount: 1 });
check('ordre dans les limites accepté', okGuard.ok);

console.log('--- 4. Nettoyage des erreurs ---');
const clean = sanitizeRealError('Error ?api_key=ABC123secret&signature=XYZ invalid key SECRETVALUE', ['SECRETVALUE']);
check('secret retiré du message', !clean.includes('SECRETVALUE'));
check('paramètres sensibles masqués', !clean.includes('ABC123secret') && clean.includes('api_key=***'));
check('message borné', sanitizeRealError('x'.repeat(1000)).length <= 300);

console.log('--- 5. Statuts CCXT ---');
check('closed -> FILLED', mapCcxtOrderStatus('closed', 1, 0) === 'FILLED');
check('open -> SUBMITTED', mapCcxtOrderStatus('open', 0, 1) === 'SUBMITTED');
check('partiellement rempli', mapCcxtOrderStatus('open', 0.5, 0.5) === 'PARTIALLY_FILLED');
check('canceled/cancelled/expired -> CANCELED', mapCcxtOrderStatus('canceled', 0, 1) === 'CANCELED' && mapCcxtOrderStatus('cancelled', 0, 0) === 'CANCELED' && mapCcxtOrderStatus('expired', 0, 0) === 'CANCELED');
check('rejected -> REJECTED', mapCcxtOrderStatus('rejected', 0, 0) === 'REJECTED');

console.log('--- 6. Exécution d’ordre avec client simulé (aucun ordre réel) ---');
function fakeClient(overrides: Partial<CcxtRealClient> = {}): CcxtRealClient & { calls: Array<unknown[]> } {
  const calls: Array<unknown[]> = [];
  return {
    calls,
    loadMarkets: async () => ({}),
    market: () => ({ active: true, limits: { amount: { min: 0.0001 }, cost: { min: 5 } } }),
    fetchBalance: async () => ({ free: { USDT: 100, BTC: 1 }, total: { USDT: 100, BTC: 1 } }),
    fetchTicker: async () => ({ last: 200 }),
    createOrder: async (...args: unknown[]) => {
      calls.push(args);
      return { id: 'ex-ord-1', status: 'closed', filled: args[3], average: 200, fee: { cost: 0.02 } };
    },
    amountToPrecision: (_s, amount) => Number(amount.toFixed(6)),
    priceToPrecision: (_s, price) => Number(price.toFixed(2)),
    cancelOrder: async () => ({ id: 'ex-ord-1', status: 'canceled' }),
    ...overrides,
  };
}

const buyClient = fakeClient();
const buy = await executeRealOrder(buyClient, { symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 20, limitPrice: null });
check('achat au marché exécuté', buy.ok && buy.status === 'FILLED' && buy.exchangeOrderId === 'ex-ord-1');
check('quantité = montant / prix', buy.baseQuantity === 0.1 && buy.referencePrice === 200);
check('createOrder appelé avec les bons paramètres', buyClient.calls.length === 1 && buyClient.calls[0][0] === 'BTC/USDT' && buyClient.calls[0][1] === 'market' && buyClient.calls[0][2] === 'buy' && buyClient.calls[0][3] === 0.1 && buyClient.calls[0][4] === undefined);
check('frais et prix moyen remontés', buy.feeUsdt === 0.02 && buy.averagePrice === 200 && buy.filledQuantity === 0.1);

const poorClient = fakeClient({ fetchBalance: async () => ({ free: { USDT: 5, BTC: 0 }, total: {} }) });
const poor = await executeRealOrder(poorClient, { symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 20, limitPrice: null });
check('solde USDT insuffisant bloqué avant envoi', !poor.ok && (poor.error ?? '').includes('insuffisant') && poorClient.calls.length === 0);

const noBtcClient = fakeClient({ fetchBalance: async () => ({ free: { USDT: 100, BTC: 0.01 }, total: {} }) });
const sellFail = await executeRealOrder(noBtcClient, { symbol: 'BTC/USDT', side: 'SELL', type: 'MARKET', amountUsdt: 20, limitPrice: null });
check('solde BTC insuffisant bloqué avant envoi', !sellFail.ok && (sellFail.error ?? '').includes('insuffisant') && noBtcClient.calls.length === 0);

const sellClient = fakeClient();
const sell = await executeRealOrder(sellClient, { symbol: 'BTC/USDT', side: 'SELL', type: 'MARKET', amountUsdt: 20, limitPrice: null });
check('vente avec solde suffisant exécutée', sell.ok && sellClient.calls[0][2] === 'sell');

const limitClient = fakeClient({ fetchTicker: async () => { throw new Error('fetchTicker ne doit pas être appelé'); } });
const limit = await executeRealOrder(limitClient, { symbol: 'BTC/USDT', side: 'BUY', type: 'LIMIT', amountUsdt: 20, limitPrice: 180 });
check('ordre limite utilise le prix limite sans ticker', limit.ok && limit.referencePrice === 180 && limitClient.calls[0][1] === 'limit' && limitClient.calls[0][4] === 180);

const noBalanceClient = fakeClient({ fetchBalance: async () => { throw new Error('authentication failed apiKey=SECRET'); } });
const authFail = await executeRealOrder(noBalanceClient, { symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 20, limitPrice: null });
check('erreur d’authentification signalée', !authFail.ok && authFail.credentialsRejected === true);

const rejectedClient = fakeClient({ createOrder: async () => ({ id: 'ex-rej', status: 'rejected' }) });
const rejected = await executeRealOrder(rejectedClient, { symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 20, limitPrice: null });
check('ordre rejeté par l’exchange', rejected.ok && rejected.status === 'REJECTED');

const tinyClient = fakeClient({ market: () => ({ active: true, limits: { amount: { min: 1 }, cost: { min: 5 } } }) });
const tiny = await executeRealOrder(tinyClient, { symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 20, limitPrice: null });
check('minimum de quantité de l’exchange respecté', !tiny.ok && (tiny.error ?? '').includes('minimum'));

const tinyCostClient = fakeClient({ market: () => ({ active: true, limits: { amount: { min: 0.0001 }, cost: { min: 10 } } }) });
const tinyCost = await executeRealOrder(tinyCostClient, { symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 5, limitPrice: null });
check('minimum de montant de l’exchange respecté', !tinyCost.ok && (tinyCost.error ?? '').includes('minimum'));

const inactiveClient = fakeClient({ market: () => ({ active: false }) });
const inactive = await executeRealOrder(inactiveClient, { symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 20, limitPrice: null });
check('marché inactif refusé', !inactive.ok && (inactive.error ?? '').includes('inactif'));

const unknownMarketClient = fakeClient({ market: () => undefined });
const unknownMarket = await executeRealOrder(unknownMarketClient, { symbol: 'ZZZ/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 20, limitPrice: null });
check('marché inconnu refusé', !unknownMarket.ok && (unknownMarket.error ?? '').includes('introuvable'));

const tickerFailClient = fakeClient({ fetchTicker: async () => ({}) });
const tickerFail = await executeRealOrder(tickerFailClient, { symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 20, limitPrice: null });
check('prix de marché indisponible refusé', !tickerFail.ok && (tickerFail.error ?? '').includes('Prix'));

console.log('--- 7. Annulation et création de client ---');
const cancelOk = await cancelRealOrderWithClient(fakeClient(), 'ex-ord-1', 'BTC/USDT');
check('annulation réussie', cancelOk.ok);
const cancelFail = await cancelRealOrderWithClient(fakeClient({ cancelOrder: async () => { throw new Error('order not found'); } }), 'ex-ord-1', 'BTC/USDT');
check('annulation impossible signalée', !cancelFail.ok && (cancelFail.error ?? '').includes('not found'));
await assert.rejects(() => createRealExchangeClient('inconnu', { apiKey: 'a', apiSecret: 'b' }), /non pris en charge/);
check('fournisseur inconnu refusé', true);

console.log(`\nPhase 12 réel: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('Échecs :', failures.join(' | '));
  process.exit(1);
}
