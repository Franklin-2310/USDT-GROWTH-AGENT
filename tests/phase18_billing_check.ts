/**
 * Phase 18 — contrôles unitaires abonnement et IPN NOWPayments.
 * Aucun serveur ni base requis ; fetch est simulé.
 */
import crypto from 'node:crypto';
import { store, type StoredUser } from '../server/store.ts';
import {
  applyNowpaymentsIpn,
  BillingError,
  createNowpaymentsInvoice,
  getBillingConfig,
  getSubscriptionView,
  isSubscriptionActive,
  verifyNowpaymentsSignature,
} from '../server/billing.ts';
import type { SubscriptionPayment } from '../src/types/domain.ts';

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

function sign(body: unknown, secret: string): string {
  const sorted = Object.keys(body as Record<string, unknown>)
    .sort()
    .reduce<Record<string, unknown>>((acc, key) => {
      acc[key] = (body as Record<string, unknown>)[key];
      return acc;
    }, {});
  return crypto.createHmac('sha512', secret).update(JSON.stringify(sorted), 'utf8').digest('hex');
}

function makeUser(id: string, isDemo = false): StoredUser {
  return {
    id,
    email: `${id}@example.test`,
    displayName: id,
    isDemo,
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
store.users = [];

const secret = 'ipn-secret-de-test-123456';
const apiKey = 'api-key-de-test-123456';

// 1. Configuration par défaut.
const defaults = getBillingConfig({});
check('config par défaut : 19 USD / 30 jours', defaults.priceUsd === 19 && defaults.periodDays === 30);
check('config par défaut : paiement non configuré', defaults.configured === false);
const configured = getBillingConfig({
  NOWPAYMENTS_API_KEY: apiKey,
  NOWPAYMENTS_IPN_SECRET: secret,
  SUBSCRIPTION_PRICE_USD: '25.5',
  SUBSCRIPTION_DAYS: '30',
});
check('config personnalisée lue', configured.configured && configured.priceUsd === 25.5 && configured.periodDays === 30);

// 2. Vérification de signature.
const payloadWaiting = {
  payment_status: 'waiting',
  payment_id: 111,
  invoice_id: 222,
  order_id: 'pay-x',
  price_amount: 19,
  price_currency: 'usd',
  pay_currency: 'usdt',
};
const goodSig = sign(payloadWaiting, secret);
check('signature HMAC valide acceptée', verifyNowpaymentsSignature({ body: payloadWaiting, signature: goodSig, secret }));
check(
  'corps brut signé accepté',
  verifyNowpaymentsSignature({ rawBody: JSON.stringify(payloadWaiting), body: payloadWaiting, signature: crypto.createHmac('sha512', secret).update(JSON.stringify(payloadWaiting)).digest('hex'), secret })
);
check('signature invalide refusée', !verifyNowpaymentsSignature({ body: payloadWaiting, signature: 'a'.repeat(128), secret }));
check('mauvais secret refusé', !verifyNowpaymentsSignature({ body: payloadWaiting, signature: goodSig, secret: 'autre-secret-123456' }));

// 3. Facture : DEMO refusé, non configuré refusé.
const demo = makeUser('usr-demo', true);
const real = makeUser('usr-real');
store.users.push(demo, real);
let errorCode = '';
try {
  await createNowpaymentsInvoice({ user: demo, baseUrl: 'https://app.test', env: { NOWPAYMENTS_API_KEY: apiKey, NOWPAYMENTS_IPN_SECRET: secret } });
} catch (error) {
  errorCode = error instanceof BillingError ? error.code : 'WRONG';
}
check('compte DEMO : abonnement refusé', errorCode === 'DEMO_SUBSCRIPTION_NOT_ALLOWED');

errorCode = '';
try {
  await createNowpaymentsInvoice({ user: real, baseUrl: 'https://app.test', env: {} });
} catch (error) {
  errorCode = error instanceof BillingError ? error.code : 'WRONG';
}
check('sans clés NOWPayments : 503 BILLING_NOT_CONFIGURED', errorCode === 'BILLING_NOT_CONFIGURED');

// 4. Facture avec fetch simulé.
const originalFetch = globalThis.fetch;
const sentBody: Record<string, unknown> = {};
globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
  Object.assign(sentBody, JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
  return new Response(JSON.stringify({ id: 'inv-1', invoice_url: 'https://nowpayments.io/invoice/abc' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}) as typeof fetch;

const created = await createNowpaymentsInvoice({
  user: real,
  baseUrl: 'https://app.test/',
  env: { NOWPAYMENTS_API_KEY: apiKey, NOWPAYMENTS_IPN_SECRET: secret },
});
globalThis.fetch = originalFetch;
check('facture créée avec lien HTTPS', created.payment.invoiceUrl === 'https://nowpayments.io/invoice/abc');
check('facture non DEMO, statut PENDING', created.payment.status === 'PENDING' && created.payment.userId === real.id);
check(
  'corps envoyé à NOWPayments correct',
  sentBody?.price_amount === 19 &&
    sentBody?.price_currency === 'usd' &&
    sentBody?.order_id === created.payment.id &&
    sentBody?.ipn_callback_url === 'https://app.test/api/v1/billing/nowpayments/ipn'
);
check('aucune clé API dans le paiement stocké', !JSON.stringify(created.payment).includes(apiKey));

// 5. IPN : waiting n'active pas.
const waiting = applyNowpaymentsIpn({ ...payloadWaiting, order_id: created.payment.id });
check('IPN waiting : statut mis à jour, pas activé', waiting.outcome === 'STATUS_UPDATED' && !isSubscriptionActive(real.id));
check('IPN waiting : providerPaymentId conservé', store.payments.find((p) => p.id === created.payment.id)?.providerPaymentId === '111');

// 6. IPN : mauvais montant = MISMATCH.
const mismatch = applyNowpaymentsIpn({
  ...payloadWaiting,
  payment_status: 'finished',
  order_id: created.payment.id,
  price_amount: 5,
});
check('IPN finished avec mauvais montant : MISMATCH', mismatch.outcome === 'MISMATCH' && !isSubscriptionActive(real.id));
check('paiement marqué MISMATCH', store.payments.find((p) => p.id === created.payment.id)?.status === 'MISMATCH');

// 7. Paiement correct : activation 30 jours.
const nowBefore = Date.now();
const finished = applyNowpaymentsIpn({
  ...payloadWaiting,
  payment_status: 'finished',
  order_id: created.payment.id,
  price_amount: 19,
  price_currency: 'usd',
});
const sub = store.subscriptions.find((s) => s.userId === real.id);
const endMs = sub ? Date.parse(sub.currentPeriodEndUtc) : 0;
check('IPN finished : abonné activé', finished.outcome === 'ACTIVATED' && isSubscriptionActive(real.id));
check(
  'période de 30 jours ajoutée',
  endMs >= nowBefore + 30 * 86400_000 - 5_000 && endMs <= Date.now() + 30 * 86400_000 + 5_000
);
check('paiement activé une seule fois (activatedAtUtc posé)', Boolean(store.payments.find((p) => p.id === created.payment.id)?.activatedAtUtc));

// 8. Doublon : aucun jour ajouté.
const duplicate = applyNowpaymentsIpn({
  ...payloadWaiting,
  payment_status: 'finished',
  order_id: created.payment.id,
  price_amount: 19,
  price_currency: 'usd',
});
check('IPN doublon : ALREADY_ACTIVATED', duplicate.outcome === 'ALREADY_ACTIVATED');
check('IPN doublon : date de fin inchangée', Date.parse(store.subscriptions.find((s) => s.userId === real.id)!.currentPeriodEndUtc) === endMs);

// 9. Renouvellement anticipé : +30 jours depuis la fin existante.
const second: SubscriptionPayment = {
  ...created.payment,
  id: 'pay-second',
  status: 'PENDING',
  providerInvoiceId: 'inv-2',
  providerPaymentId: null,
  invoiceUrl: null,
  paidAtUtc: null,
  activatedAtUtc: null,
  creditedUntilUtc: null,
  createdAtUtc: new Date().toISOString(),
  updatedAtUtc: new Date().toISOString(),
};
store.payments.unshift(second);
const extended = applyNowpaymentsIpn({
  payment_status: 'finished',
  payment_id: 333,
  invoice_id: 444,
  order_id: 'pay-second',
  price_amount: 19,
  price_currency: 'usd',
});
const newEndMs = Date.parse(store.subscriptions.find((s) => s.userId === real.id)!.currentPeriodEndUtc);
check('renouvellement anticipé : ACTIVATED', extended.outcome === 'ACTIVATED');
check('renouvellement anticipé : +30 jours depuis l’ancienne fin', newEndMs === endMs + 30 * 86400_000);

// 10. Statuts non payants.
const third: SubscriptionPayment = { ...second, id: 'pay-third', providerInvoiceId: 'inv-3', providerPaymentId: null, status: 'PENDING', activatedAtUtc: null, paidAtUtc: null, creditedUntilUtc: null };
store.payments.unshift(third);
const partial = applyNowpaymentsIpn({ payment_status: 'partially_paid', order_id: 'pay-third', price_amount: 19, price_currency: 'usd' });
check('partially_paid : aucun jour ajouté', partial.outcome === 'STATUS_UPDATED' && store.payments.find((p) => p.id === 'pay-third')?.status === 'PARTIALLY_PAID');
const expiredIpn = applyNowpaymentsIpn({ payment_status: 'expired', order_id: 'pay-third' });
check('expired : paiement EXPIRED', expiredIpn.outcome === 'STATUS_UPDATED' && store.payments.find((p) => p.id === 'pay-third')?.status === 'EXPIRED');

// 11. Paiement inconnu.
const unknown = applyNowpaymentsIpn({ payment_status: 'finished', order_id: 'pay-inconnu', price_amount: 19, price_currency: 'usd' });
check('paiement inconnu : NOT_FOUND', unknown.outcome === 'NOT_FOUND');

// 12. Vue abonnement.
const view = getSubscriptionView(real, new Date(), { NOWPAYMENTS_API_KEY: apiKey, NOWPAYMENTS_IPN_SECRET: secret });
check('vue : statut ACTIVE et jours restants > 0', view.status === 'ACTIVE' && view.active && view.daysRemaining > 0);
check('vue : paiement configuré et 3 paiements listés', view.billingConfigured && view.payments.length === 3);
const demoView = getSubscriptionView(demo, new Date(), {});
check('vue DEMO : statut NONE et paiement non configuré', demoView.status === 'NONE' && !demoView.billingConfigured);
check('compte sans abonnement : inactif', !isSubscriptionActive('usr-inconnu'));

store.subscriptions = [];
store.payments = [];
store.users = [];

console.log(`\nPhase 18 abonnement: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('Échecs :', failures.join(' | '));
  process.exit(1);
}
