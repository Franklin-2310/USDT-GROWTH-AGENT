/**
 * Phase 22 — plans Free / Pro / VIP (proposition 2 « Progression »).
 * Contrôle des limites, du plan effectif, des compteurs et des prix.
 */
import { store, type StoredUser } from '../server/store.ts';
import {
  consumeDailyCounter,
  getEffectivePlan,
  getPlanLimits,
  getPlanRealTradingConfig,
  PLAN_LIMITS,
} from '../server/plans.ts';
import { getBillingConfig, getSubscriptionView } from '../server/billing.ts';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function makeUser(id: string): StoredUser {
  return {
    id,
    email: `${id}@example.test`,
    displayName: id,
    isDemo: false,
    emailVerified: true,
    onboardingCompleted: true,
    referenceCurrency: 'USDT',
    initialCapital: 100,
    initialCapitalProvenance: 'MANUAL',
    targetCapital: 200,
    country: 'BJ',
    kycVerified: true,
    walletMode: 'MANUAL',
    timezone: 'Africa/Porto-Novo',
    scanFrequency: 'DAILY',
    riskTolerance: 'MODERATE',
    language: 'fr',
    telegramHandle: '',
    telegramEnabled: false,
    mfaEnabled: false,
    createdAtUtc: new Date().toISOString(),
    updatedAtUtc: new Date().toISOString(),
    passwordHash: 'x',
    mfaSecret: null,
  };
}

store.subscriptions = [];
store.payments = [];
store.usageCounters = [];
store.reports = [];
store.botBacktests = [];
store.users = [];

const now = new Date();
const future = new Date(now.getTime() + 10 * 86400_000).toISOString();

// 1. Limites des plans.
check('Free : 2 exchanges, 5 scans, 10 backtests, 0 IA, 0 news', PLAN_LIMITS.FREE.exchanges === 2 && PLAN_LIMITS.FREE.scansPerDay === 5 && PLAN_LIMITS.FREE.backtestsPerDay === 10 && PLAN_LIMITS.FREE.aiQuestionsPerDay === 0 && PLAN_LIMITS.FREE.newsSearchesPerDay === 0);
check('Pro : 5 exchanges, 20 scans, 20 backtests, 4 IA, 3 news', PLAN_LIMITS.PRO.exchanges === 5 && PLAN_LIMITS.PRO.scansPerDay === 20 && PLAN_LIMITS.PRO.backtestsPerDay === 20 && PLAN_LIMITS.PRO.aiQuestionsPerDay === 4 && PLAN_LIMITS.PRO.newsSearchesPerDay === 3);
check('VIP : 10 exchanges, 50 scans, 100 backtests, 12 IA, 12 news', PLAN_LIMITS.VIP.exchanges === 10 && PLAN_LIMITS.VIP.scansPerDay === 50 && PLAN_LIMITS.VIP.backtestsPerDay === 100 && PLAN_LIMITS.VIP.aiQuestionsPerDay === 12 && PLAN_LIMITS.VIP.newsSearchesPerDay === 12);
check('wallets en garde : 0 / 1 / 3, EVM VIP seulement', PLAN_LIMITS.FREE.custodyWallets === 0 && PLAN_LIMITS.PRO.custodyWallets === 1 && PLAN_LIMITS.VIP.custodyWallets === 3 && !PLAN_LIMITS.PRO.evmWallet && PLAN_LIMITS.VIP.evmWallet);

// 2. Plan effectif.
const freeUser = makeUser('u-free');
const proUser = makeUser('u-pro');
const vipUser = makeUser('u-vip');
const legacyUser = makeUser('u-legacy');
store.users.push(freeUser, proUser, vipUser, legacyUser);
store.subscriptions.push(
  { id: 's-pro', userId: proUser.id, plan: 'PRO', startedAtUtc: now.toISOString(), currentPeriodStartUtc: now.toISOString(), currentPeriodEndUtc: future, lastPaymentId: null, updatedAtUtc: now.toISOString() },
  { id: 's-vip', userId: vipUser.id, plan: 'VIP', startedAtUtc: now.toISOString(), currentPeriodStartUtc: now.toISOString(), currentPeriodEndUtc: future, lastPaymentId: null, updatedAtUtc: now.toISOString() },
  { id: 's-legacy', userId: legacyUser.id, plan: 'MONTHLY' as never, startedAtUtc: now.toISOString(), currentPeriodStartUtc: now.toISOString(), currentPeriodEndUtc: future, lastPaymentId: null, updatedAtUtc: now.toISOString() }
);
check('sans abonnement : plan FREE', getEffectivePlan(freeUser.id, now) === 'FREE');
check('abonnement PRO : plan PRO', getEffectivePlan(proUser.id, now) === 'PRO');
check('abonnement VIP : plan VIP', getEffectivePlan(vipUser.id, now) === 'VIP');
check('ancien MONTHLY lu comme PRO', getEffectivePlan(legacyUser.id, now) === 'PRO');
check('abonnement expiré : plan FREE', getEffectivePlan(proUser.id, new Date(now.getTime() + 30 * 86400_000)) === 'FREE');

// 3. Plafonds réels bornés par le plan.
const env = { REAL_TRADING_ENABLED: 'true', REAL_MAX_ORDER_USDT: '100', REAL_MAX_DAILY_USDT: '500', REAL_MAX_ORDERS_PER_DAY: '10' };
const proReal = getPlanRealTradingConfig('PRO', env);
const vipReal = getPlanRealTradingConfig('VIP', env);
check('Pro : plafonds réels 50 / 200 / 5', proReal.maxOrderUsdt === 50 && proReal.maxDailyUsdt === 200 && proReal.maxOrdersPerDay === 5);
check('VIP : plafonds réels 100 / 500 / 10', vipReal.maxOrderUsdt === 100 && vipReal.maxDailyUsdt === 500 && vipReal.maxOrdersPerDay === 10);

// 4. Compteurs journaliers IA / news.
const limit = getPlanLimits('PRO').aiQuestionsPerDay;
let last = consumeDailyCounter(proUser.id, 'AI', limit, now);
for (let i = 1; i < limit; i += 1) last = consumeDailyCounter(proUser.id, 'AI', limit, now);
check('Pro : 4 questions IA acceptées', last.allowed && last.used === limit - 1);
const over = consumeDailyCounter(proUser.id, 'AI', limit, now);
check('Pro : 5e question IA refusée', !over.allowed && over.used === limit);
check('compteur IA séparé par compte', consumeDailyCounter(freeUser.id, 'AI', 4, now).allowed);

// 5. Prix et vue abonnement.
const defaults = getBillingConfig({});
check('prix par défaut : Pro 19, VIP 59', defaults.priceUsd === 19 && defaults.priceVipUsd === 59);
const view = getSubscriptionView(vipUser, now, {});
check('vue VIP : plan VIP, 2 offres, limites VIP', view.plan === 'VIP' && view.plans.length === 2 && view.limits.aiQuestionsPerDay === 12);
check('vue VIP : prix 59 USD', view.priceUsd === 59);
const freeView = getSubscriptionView(freeUser, now, {});
check('vue Free : plan FREE, prix 0', freeView.plan === 'FREE' && freeView.priceUsd === 0);

store.subscriptions = [];
store.payments = [];
store.usageCounters = [];
store.users = [];

console.log(`\nPhase 22 plans: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('Échecs :', failures.join(' | '));
  process.exit(1);
}
