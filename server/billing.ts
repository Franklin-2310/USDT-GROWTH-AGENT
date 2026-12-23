/**
 * Abonnement mensuel et paiement NOWPayments.
 *
 * - Le prix et la durée viennent de l'environnement (`SUBSCRIPTION_PRICE_USD`,
 *   `SUBSCRIPTION_DAYS`). Défaut : 19 USD pour 30 jours.
 * - Une facture NOWPayments est créée par compte. Le client paie en crypto sur
 *   la page hébergée NOWPayments. Aucun secret de paiement ne transite côté client.
 * - L'activation n'a lieu que sur une notification IPN signée (HMAC-SHA512) et
 *   après réception réelle (`payment_status = finished`), avec contrôle du
 *   montant et de la devise. Chaque paiement active une seule fois.
 * - Les notifications sont idempotentes : un doublon ne prolonge pas deux fois.
 */
import crypto from 'node:crypto';
import { store } from './store.ts';
import type { StoredUser } from './store.ts';
import { saveStore } from './store.ts';
import type {
  SubscriptionPayment,
  SubscriptionPaymentStatus,
  SubscriptionRecord,
  SubscriptionStatus,
  SubscriptionView,
} from '../src/types/domain.ts';

export interface BillingConfig {
  configured: boolean;
  priceUsd: number;
  periodDays: number;
  apiUrl: string;
  payCurrency: string | null;
}

export class BillingError extends Error {
  code: string;
  httpStatus: number;

  constructor(httpStatus: number, code: string, message: string) {
    super(message);
    this.name = 'BillingError';
    this.httpStatus = httpStatus;
    this.code = code;
  }
}

function positiveNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function getBillingConfig(env: NodeJS.ProcessEnv = process.env): BillingConfig {
  const priceRaw = positiveNumber(env.SUBSCRIPTION_PRICE_USD, 19, 1, 100_000);
  const priceUsd = Math.round(priceRaw * 100) / 100;
  const periodDays = Math.round(positiveNumber(env.SUBSCRIPTION_DAYS, 30, 1, 3650));
  const apiUrl = (env.NOWPAYMENTS_API_URL?.trim() || 'https://api.nowpayments.io/v1').replace(/\/$/, '');
  const payCurrency = env.NOWPAYMENTS_PAY_CURRENCY?.trim().toLowerCase() || null;
  const apiKey = env.NOWPAYMENTS_API_KEY?.trim() || '';
  const ipnSecret = env.NOWPAYMENTS_IPN_SECRET?.trim() || '';
  return {
    configured: apiKey.length >= 8 && ipnSecret.length >= 8,
    priceUsd,
    periodDays,
    apiUrl,
    payCurrency,
  };
}

export function getSubscriptionRecord(userId: string): SubscriptionRecord | null {
  return store.subscriptions.find((s) => s.userId === userId) ?? null;
}

export function isSubscriptionActive(userId: string, now = new Date()): boolean {
  const record = getSubscriptionRecord(userId);
  if (!record) return false;
  const endMs = Date.parse(record.currentPeriodEndUtc);
  return Number.isFinite(endMs) && endMs > now.getTime();
}

export function getSubscriptionView(user: StoredUser, now = new Date(), env: NodeJS.ProcessEnv = process.env): SubscriptionView {
  const config = getBillingConfig(env);
  const record = getSubscriptionRecord(user.id);
  const endMs = record ? Date.parse(record.currentPeriodEndUtc) : 0;
  const active = Boolean(record && Number.isFinite(endMs) && endMs > now.getTime());
  const status: SubscriptionStatus = active ? 'ACTIVE' : record ? 'EXPIRED' : 'NONE';
  const daysRemaining = active ? Math.ceil((endMs - now.getTime()) / 86400_000) : 0;
  const payments = store.payments
    .filter((p) => p.userId === user.id)
    .slice()
    .sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc))
    .slice(0, 12);
  return {
    plan: 'MONTHLY',
    priceUsd: config.priceUsd,
    periodDays: config.periodDays,
    status,
    active,
    currentPeriodStartUtc: record?.currentPeriodStartUtc ?? null,
    currentPeriodEndUtc: record?.currentPeriodEndUtc ?? null,
    daysRemaining,
    billingConfigured: config.configured,
    payments,
  };
}

/**
 * Crée (ou réutilise pendant 15 minutes) une facture NOWPayments pour le compte.
 * Ne fait jamais confiance au client : montant, durée et statut viennent du serveur.
 */
export async function createNowpaymentsInvoice(params: {
  user: StoredUser;
  baseUrl: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{ payment: SubscriptionPayment; reused: boolean }> {
  const env = params.env ?? process.env;
  const config = getBillingConfig(env);
  const user = params.user;
  if (user.isDemo) {
    throw new BillingError(403, 'DEMO_SUBSCRIPTION_NOT_ALLOWED', 'Un compte DEMO ne peut pas s’abonner. Créez un compte réel vérifié.');
  }
  if (!config.configured) {
    throw new BillingError(
      503,
      'BILLING_NOT_CONFIGURED',
      'Le paiement NOWPayments n’est pas encore configuré. Ajoutez NOWPAYMENTS_API_KEY et NOWPAYMENTS_IPN_SECRET sur le serveur.'
    );
  }

  const nowMs = Date.now();
  const userPayments = store.payments.filter((p) => p.userId === user.id);

  const reusable = userPayments.find(
    (p) =>
      p.status === 'PENDING' &&
      Boolean(p.invoiceUrl) &&
      p.amountUsd === config.priceUsd &&
      p.periodDays === config.periodDays &&
      nowMs - Date.parse(p.createdAtUtc) < 15 * 60_000
  );
  if (reusable) {
    return { payment: reusable, reused: true };
  }

  const pendingCount = userPayments.filter(
    (p) => p.status === 'PENDING' && nowMs - Date.parse(p.createdAtUtc) < 24 * 3600_000
  ).length;
  if (pendingCount >= 10) {
    throw new BillingError(429, 'TOO_MANY_PENDING_PAYMENTS', 'Trop de factures en attente. Attendez l’expiration des factures précédentes.');
  }

  const nowIso = new Date(nowMs).toISOString();
  const payment: SubscriptionPayment = {
    id: `pay-${crypto.randomUUID()}`,
    userId: user.id,
    provider: 'NOWPAYMENTS',
    plan: 'MONTHLY',
    amountUsd: config.priceUsd,
    periodDays: config.periodDays,
    status: 'PENDING',
    providerStatus: null,
    providerInvoiceId: null,
    providerPaymentId: null,
    invoiceUrl: null,
    payCurrency: config.payCurrency,
    createdAtUtc: nowIso,
    updatedAtUtc: nowIso,
    paidAtUtc: null,
    activatedAtUtc: null,
    creditedUntilUtc: null,
  };
  store.payments.unshift(payment);

  const baseUrl = params.baseUrl.replace(/\/$/, '');
  const requestBody: Record<string, unknown> = {
    price_amount: config.priceUsd,
    price_currency: 'usd',
    order_id: payment.id,
    order_description: `USDT Growth Agent - abonnement mensuel (${config.periodDays} jours)`,
    ipn_callback_url: `${baseUrl}/api/v1/billing/nowpayments/ipn`,
    success_url: `${baseUrl}/?billing=success`,
    cancel_url: `${baseUrl}/?billing=cancel`,
  };
  if (config.payCurrency) {
    requestBody.pay_currency = config.payCurrency;
  }

  const apiKey = env.NOWPAYMENTS_API_KEY!.trim();
  let response: Response;
  try {
    response = await fetch(`${config.apiUrl}/invoice`, {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    payment.status = 'INVOICE_FAILED';
    payment.updatedAtUtc = new Date().toISOString();
    saveStore();
    throw new BillingError(502, 'PAYMENT_PROVIDER_UNREACHABLE', 'NOWPayments est injoignable pour le moment. Réessayez dans quelques minutes.');
  }

  const rawText = await response.text().catch(() => '');
  if (!response.ok) {
    payment.status = 'INVOICE_FAILED';
    payment.updatedAtUtc = new Date().toISOString();
    saveStore();
    throw new BillingError(
      502,
      'PAYMENT_PROVIDER_ERROR',
      `NOWPayments a refusé la création de la facture (HTTP ${response.status}). Vérifiez la clé API et les réglages du compte.`
    );
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    parsed = null;
  }
  const invoiceUrl = typeof parsed?.invoice_url === 'string' ? parsed.invoice_url : null;
  if (!invoiceUrl || !/^https:\/\//i.test(invoiceUrl)) {
    payment.status = 'INVOICE_FAILED';
    payment.updatedAtUtc = new Date().toISOString();
    saveStore();
    throw new BillingError(502, 'PAYMENT_PROVIDER_ERROR', 'Réponse NOWPayments incomplète : lien de paiement absent.');
  }

  payment.invoiceUrl = invoiceUrl;
  payment.providerInvoiceId = parsed?.id != null ? String(parsed.id) : null;
  payment.updatedAtUtc = new Date().toISOString();
  saveStore();
  return { payment, reused: false };
}

function sortTopLevel(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const source = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    sorted[key] = source[key];
  }
  return sorted;
}

/**
 * Vérifie la signature IPN NOWPayments : HMAC-SHA512 du corps JSON avec les
 * clés triées alphabétiquement. Le corps brut est aussi accepté (signature
 * calculée sur les octets reçus). Comparaison en temps constant.
 */
export function verifyNowpaymentsSignature(params: {
  rawBody?: string | null;
  body: unknown;
  signature: string;
  secret: string;
}): boolean {
  const signature = params.signature.trim().toLowerCase();
  if (!/^[0-9a-f]{128}$/.test(signature) || !params.secret) return false;
  const candidates: string[] = [];
  if (params.rawBody && params.rawBody.length > 0) candidates.push(params.rawBody);
  if (params.body && typeof params.body === 'object') {
    candidates.push(JSON.stringify(sortTopLevel(params.body)));
  }
  const given = Buffer.from(signature, 'utf8');
  for (const candidate of candidates) {
    const expected = crypto.createHmac('sha512', params.secret).update(candidate, 'utf8').digest('hex');
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (given.length === expectedBuf.length && crypto.timingSafeEqual(given, expectedBuf)) {
      return true;
    }
  }
  return false;
}

export type IpnOutcome = 'ACTIVATED' | 'ALREADY_ACTIVATED' | 'STATUS_UPDATED' | 'MISMATCH' | 'IGNORED' | 'NOT_FOUND';

function mapProviderStatus(providerStatus: string): SubscriptionPaymentStatus | null {
  switch (providerStatus) {
    case 'finished':
      return 'FINISHED';
    case 'partially_paid':
      return 'PARTIALLY_PAID';
    case 'failed':
      return 'FAILED';
    case 'refunded':
      return 'REFUNDED';
    case 'expired':
      return 'EXPIRED';
    default:
      return null;
  }
}

/**
 * Applique une notification NOWPayments déjà vérifiée. Retourne le résultat
 * pour journalisation ; ne lève jamais sur un statut inconnu.
 */
export function applyNowpaymentsIpn(payload: Record<string, unknown>): {
  outcome: IpnOutcome;
  payment: SubscriptionPayment | null;
  userId: string | null;
  detail: string;
} {
  const orderId =
    typeof payload.order_id === 'string'
      ? payload.order_id
      : typeof payload.order_id === 'number'
        ? String(payload.order_id)
        : null;
  const providerPaymentId = payload.payment_id != null ? String(payload.payment_id) : null;
  const providerInvoiceId = payload.invoice_id != null ? String(payload.invoice_id) : null;
  const providerStatus = typeof payload.payment_status === 'string' ? payload.payment_status.trim().toLowerCase() : '';

  const payment =
    (orderId ? store.payments.find((p) => p.id === orderId) : undefined) ??
    (providerInvoiceId ? store.payments.find((p) => p.providerInvoiceId === providerInvoiceId) : undefined) ??
    (providerPaymentId ? store.payments.find((p) => p.providerPaymentId === providerPaymentId) : undefined) ??
    null;

  if (!payment) {
    return { outcome: 'NOT_FOUND', payment: null, userId: null, detail: `IPN sans paiement correspondant (order_id=${orderId ?? 'absent'}, status=${providerStatus || 'absent'})` };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  if (providerPaymentId) payment.providerPaymentId = providerPaymentId;
  if (providerInvoiceId && !payment.providerInvoiceId) payment.providerInvoiceId = providerInvoiceId;
  if (typeof payload.pay_currency === 'string' && payload.pay_currency.trim()) {
    payment.payCurrency = payload.pay_currency.trim().toLowerCase();
  }
  if (providerStatus) payment.providerStatus = providerStatus;
  payment.updatedAtUtc = nowIso;

  if (payment.activatedAtUtc) {
    saveStore();
    return { outcome: 'ALREADY_ACTIVATED', payment, userId: payment.userId, detail: `IPN « ${providerStatus} » ignoré : paiement déjà activé le ${payment.activatedAtUtc}` };
  }

  const mapped = mapProviderStatus(providerStatus);
  if (mapped) payment.status = mapped;

  if (providerStatus !== 'finished') {
    saveStore();
    return { outcome: providerStatus ? 'STATUS_UPDATED' : 'IGNORED', payment, userId: payment.userId, detail: `IPN NOWPayments : statut ${providerStatus || 'inconnu'}` };
  }

  const priceCurrency = typeof payload.price_currency === 'string' ? payload.price_currency.trim().toLowerCase() : '';
  const priceAmount = Number(payload.price_amount);
  if (priceCurrency !== 'usd' || !Number.isFinite(priceAmount) || Math.abs(priceAmount - payment.amountUsd) > 0.01) {
    payment.status = 'MISMATCH';
    saveStore();
    return {
      outcome: 'MISMATCH',
      payment,
      userId: payment.userId,
      detail: `Montant ou devise différents : ${String(payload.price_amount)} ${priceCurrency || '?'} au lieu de ${payment.amountUsd} USD`,
    };
  }

  const user = store.users.find((u) => u.id === payment.userId);
  if (!user || user.isDemo) {
    payment.status = 'MISMATCH';
    saveStore();
    return { outcome: 'MISMATCH', payment, userId: payment.userId, detail: 'Paiement pour un compte absent ou DEMO' };
  }

  const existing = getSubscriptionRecord(payment.userId);
  const existingEndMs = existing ? Date.parse(existing.currentPeriodEndUtc) : 0;
  const baseMs = Number.isFinite(existingEndMs) && existingEndMs > now.getTime() ? existingEndMs : now.getTime();
  const endIso = new Date(baseMs + payment.periodDays * 86400_000).toISOString();

  if (existing) {
    existing.currentPeriodStartUtc =
      Number.isFinite(existingEndMs) && existingEndMs > now.getTime() ? existing.currentPeriodStartUtc : nowIso;
    existing.currentPeriodEndUtc = endIso;
    existing.lastPaymentId = payment.id;
    existing.updatedAtUtc = nowIso;
  } else {
    store.subscriptions.push({
      id: `sub-${payment.userId}`,
      userId: payment.userId,
      plan: 'MONTHLY',
      startedAtUtc: nowIso,
      currentPeriodStartUtc: nowIso,
      currentPeriodEndUtc: endIso,
      lastPaymentId: payment.id,
      updatedAtUtc: nowIso,
    });
  }

  payment.status = 'FINISHED';
  payment.paidAtUtc = nowIso;
  payment.activatedAtUtc = nowIso;
  payment.creditedUntilUtc = endIso;
  saveStore();
  return {
    outcome: 'ACTIVATED',
    payment,
    userId: payment.userId,
    detail: `Abonnement actif jusqu’au ${endIso.slice(0, 10)} (${payment.periodDays} jours ajoutés)`,
  };
}
