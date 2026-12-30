import crypto from 'node:crypto';
import type {
  AdminAuditEvent,
  AdminDashboardData,
  AdminMrrPoint,
  AdminPaymentRow,
  AdminPaymentsData,
  AdminPaymentsReport,
  AdminPermission,
  AdminPlanCatalogItem,
  AdminRole,
  AdminSubscriptionsData,
  AdminUserRow,
  PaidPlanId,
  PlanGrantRecord,
  PlanId,
  SubscriptionPayment,
  SubscriptionRecord,
  SubscriptionStatus,
} from '../src/types/domain.ts';
import { getPlanLabel, getPlanLimits, PLAN_PRICES_DEFAULT } from './plans.ts';
import type { StoredUser } from './store.ts';
import { getBillingConfig } from './billing.ts';

/**
 * Phase 24 — Back-office administrateur (V1).
 *
 * Moteur pur : rôles et permissions, indicateurs commerciaux reproductibles,
 * listes filtrées, rapports de paiement. Aucune opération financière : la
 * console ne déplace pas de fonds et n'accède à aucune clé privée.
 */

export const ADMIN_ROLES: AdminRole[] = ['SUPER_ADMIN', 'BUSINESS', 'SUPPORT', 'TECHNICAL', 'AUDITOR'];

export const ADMIN_PERMISSIONS: AdminPermission[] = [
  'dashboard.view',
  'users.view',
  'users.act',
  'subscriptions.view',
  'subscriptions.grant',
  'payments.view',
  'services.view',
  'audit.view',
  'admins.manage',
];

export const ADMIN_ROLE_LABELS: Record<AdminRole, string> = {
  SUPER_ADMIN: 'Super administrateur',
  BUSINESS: 'Business',
  SUPPORT: 'Support',
  TECHNICAL: 'Technique',
  AUDITOR: 'Auditeur',
};

/** Matrice des permissions par rôle. Appliquée côté serveur pour chaque route. */
export const ROLE_PERMISSIONS: Record<AdminRole, AdminPermission[]> = {
  SUPER_ADMIN: [...ADMIN_PERMISSIONS],
  BUSINESS: ['dashboard.view', 'users.view', 'subscriptions.view', 'subscriptions.grant', 'payments.view', 'audit.view'],
  SUPPORT: ['dashboard.view', 'users.view', 'users.act', 'subscriptions.view', 'payments.view'],
  TECHNICAL: ['dashboard.view', 'services.view'],
  AUDITOR: ['dashboard.view', 'users.view', 'subscriptions.view', 'payments.view', 'services.view', 'audit.view'],
};

export function normalizeAdminRole(raw: unknown): AdminRole | null {
  const value = String(raw ?? '').trim().toUpperCase();
  return (ADMIN_ROLES as string[]).includes(value) ? (value as AdminRole) : null;
}

export function hasAdminPermission(role: AdminRole, permission: AdminPermission): boolean {
  return (ROLE_PERMISSIONS[role] ?? []).includes(permission);
}

export function adminPermissionsFor(role: AdminRole): AdminPermission[] {
  return [...(ROLE_PERMISSIONS[role] ?? [])];
}

/** Validation d'une adresse e-mail administrateur. */
export function validateAdminEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160 ? email : null;
}

/** Motif obligatoire pour toute action administrative (5 à 300 caractères). */
export function validateAdminReason(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'Motif obligatoire (5 caractères minimum).' };
  const value = raw.trim().replace(/\s+/g, ' ');
  if (value.length < 5) return { ok: false, error: 'Motif obligatoire (5 caractères minimum).' };
  if (value.length > 300) return { ok: false, error: 'Motif trop long (300 caractères maximum).' };
  return { ok: true, value };
}

/** Échappe une cellule CSV (séparateur « ; ») et neutralise les formules tableur. */
export function csvEscape(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[";\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** Construit un CSV complet (en-tête + lignes), séparateur « ; », fins de ligne CRLF. */
export function buildCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const lines = [headers, ...rows].map((row) => row.map(csvEscape).join(';'));
  return `${lines.join('\r\n')}\r\n`;
}

function r2(value: number): number {
  return Math.round(value * 100) / 100;
}

function priceForPlan(plan: 'PRO' | 'VIP', prices: { proUsd: number; vipUsd: number }): number {
  return plan === 'VIP' ? prices.vipUsd : prices.proUsd;
}

const PLAN_RANK: Record<PlanId, number> = { FREE: 0, PRO: 1, VIP: 2 };

/** Abonnement payant actif à une date de référence (hors comptes DEMO). */
export function subscriptionActiveAt(record: SubscriptionRecord, at: Date): boolean {
  const start = Date.parse(record.currentPeriodStartUtc);
  const end = Date.parse(record.currentPeriodEndUtc);
  if (!Number.isFinite(end) || end <= at.getTime()) return false;
  if (Number.isFinite(start) && start > at.getTime() + 60_000) return false;
  return true;
}

/**
 * Plan effectif d'un compte client (abonnement payant + accès offert actif).
 * Fonction pure : miroir de `getEffectivePlan` pour les listes admin.
 */
export function effectivePlanFor(
  userId: string,
  subscriptions: SubscriptionRecord[],
  grants: PlanGrantRecord[],
  at: Date
): PlanId {
  let plan: PlanId = 'FREE';
  const sub = subscriptions.find((s) => s.userId === userId);
  if (sub && subscriptionActiveAt(sub, at)) {
    plan = String(sub.plan).toUpperCase() === 'VIP' ? 'VIP' : 'PRO';
  }
  for (const grant of grants) {
    if (grant.userId !== userId) continue;
    if (grant.revokedAtUtc) continue;
    const start = Date.parse(grant.startUtc);
    const end = Date.parse(grant.endUtc);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (start > at.getTime() || end <= at.getTime()) continue;
    if (PLAN_RANK[grant.plan] > PLAN_RANK[plan]) plan = grant.plan;
  }
  return plan;
}

/** Catalogue des plans avec une version déterministe (prix + quotas). */
export function buildPlanCatalog(env: NodeJS.ProcessEnv = process.env): AdminPlanCatalogItem[] {
  const config = getBillingConfig(env);
  const versions = new Map<string, string>();
  const make = (plan: PlanId, priceUsd: number): AdminPlanCatalogItem => {
    const limits = getPlanLimits(plan);
    const signature = crypto
      .createHash('sha256')
      .update(JSON.stringify({ plan, priceUsd, periodDays: config.periodDays, limits }))
      .digest('hex')
      .slice(0, 10);
    const version = `v1-${signature}`;
    versions.set(plan, version);
    return {
      plan,
      label: getPlanLabel(plan),
      priceUsd,
      periodDays: config.periodDays,
      limits: { ...limits },
      version,
    };
  };
  return [
    make('FREE', 0),
    make('PRO', config.priceUsd ?? PLAN_PRICES_DEFAULT.PRO),
    make('VIP', config.priceVipUsd ?? PLAN_PRICES_DEFAULT.VIP),
  ];
}

/**
 * MRR : somme des prix mensuels normalisés des abonnements payants actifs à la
 * date de référence (hors comptes DEMO et hors accès offerts). Les périodes
 * sont des accès de 30 jours : le prix payé est le prix mensuel normalisé.
 * Aucune remise n'est stockée ; les remises futures devront être documentées.
 */
export function computeMrrAt(
  subscriptions: SubscriptionRecord[],
  users: StoredUser[],
  at: Date,
  prices: { proUsd: number; vipUsd: number }
): { mrrUsd: number; activeSubscribers: number } {
  const realUserIds = new Set(users.filter((u) => !u.isDemo).map((u) => u.id));
  const counted = new Set<string>();
  let mrr = 0;
  for (const record of subscriptions) {
    if (!realUserIds.has(record.userId)) continue;
    if (counted.has(record.userId)) continue;
    if (!subscriptionActiveAt(record, at)) continue;
    const plan = String(record.plan).toUpperCase();
    if (plan !== 'PRO' && plan !== 'VIP') continue;
    counted.add(record.userId);
    mrr += priceForPlan(plan, prices);
  }
  return { mrrUsd: r2(mrr), activeSubscribers: counted.size };
}

function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7);
}

function monthEndUtc(year: number, monthIndex: number): Date {
  return new Date(Date.UTC(year, monthIndex + 1, 0, 23, 59, 59, 999));
}

/** Série mensuelle du MRR reconstruite depuis les périodes d'abonnement conservées. */
export function buildMrrSeries(params: {
  subscriptions: SubscriptionRecord[];
  users: StoredUser[];
  now: Date;
  months: number;
  prices: { proUsd: number; vipUsd: number };
}): AdminMrrPoint[] {
  const { now, months } = params;
  const count = Math.max(1, Math.min(24, Math.floor(months)));
  const points: AdminMrrPoint[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const refMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const endOfMonth = monthEndUtc(refMonth.getUTCFullYear(), refMonth.getUTCMonth());
    const ref = endOfMonth.getTime() > now.getTime() ? now : endOfMonth;
    const { mrrUsd } = computeMrrAt(params.subscriptions, params.users, ref, params.prices);
    points.push({ month: monthKey(refMonth), mrrUsd });
  }
  return points;
}

export function computeAdminDashboard(params: {
  users: StoredUser[];
  subscriptions: SubscriptionRecord[];
  payments: SubscriptionPayment[];
  now?: Date;
  months?: number;
  env?: NodeJS.ProcessEnv;
  recentEvents?: AdminDashboardData['recentEvents'];
}): AdminDashboardData {
  const now = params.now ?? new Date();
  const env = params.env ?? process.env;
  const config = getBillingConfig(env);
  const prices = { proUsd: config.priceUsd, vipUsd: config.priceVipUsd };
  const realUsers = params.users.filter((u) => !u.isDemo && Date.parse(u.createdAtUtc) <= now.getTime());
  const demoAccounts = params.users.filter((u) => u.isDemo).length;
  const { mrrUsd, activeSubscribers } = computeMrrAt(params.subscriptions, params.users, now, prices);
  const registeredUsers = realUsers.length;
  const paidConversionPct =
    registeredUsers > 0 ? Math.round((activeSubscribers / registeredUsers) * 1000) / 10 : null;
  const months = Math.max(1, Math.min(24, Math.floor(params.months ?? 12)));
  const mrrSeries = buildMrrSeries({
    subscriptions: params.subscriptions,
    users: params.users,
    now,
    months,
    prices,
  });
  return {
    generatedAtUtc: now.toISOString(),
    periodMonths: months,
    currency: 'USD',
    timezone: 'UTC',
    mrrUsd,
    activePaidSubscribers: activeSubscribers,
    registeredUsers,
    demoAccounts,
    paidConversionPct,
    mrrSeries,
    recentEvents: params.recentEvents ?? [],
    notes: [
      'MRR = somme des prix mensuels des abonnements payants actifs (Pro 19 USD, VIP 59 USD par défaut) à la date de référence. Les accès offerts et les comptes DEMO sont exclus.',
      'Les périodes sont des accès de 30 jours : le prix payé est utilisé comme prix mensuel normalisé. Aucune remise n’est stockée à ce jour.',
      'MRR calculé, distinct des encaissements (voir Paiements). La série mensuelle est reconstruite depuis les périodes conservées ; l’historique antérieur n’est pas disponible.',
      'Conversion payante = abonnés payants actifs / inscrits réels à la date de référence. « Non disponible » si aucun inscrit.',
    ],
  };
}

// ── Utilisateurs ─────────────────────────────────────────────

export function filterAdminUsers(params: {
  users: StoredUser[];
  subscriptions: SubscriptionRecord[];
  grants: PlanGrantRecord[];
  search?: string;
  plan?: string;
  status?: string;
  page?: number;
  pageSize?: number;
  lastActiveByUser?: Record<string, string | null>;
  now?: Date;
}): { rows: AdminUserRow[]; total: number; page: number; pageSize: number } {
  const now = params.now ?? new Date();
  const pageSize = Math.max(1, Math.min(100, Math.floor(params.pageSize ?? 20)));
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const search = String(params.search ?? '').trim().toLowerCase();
  const planFilter = String(params.plan ?? '').trim().toUpperCase();
  const statusFilter = String(params.status ?? '').trim().toUpperCase();

  const all: AdminUserRow[] = params.users.map((user) => {
    const subscription = params.subscriptions.find((s) => s.userId === user.id) ?? null;
    const endMs = subscription ? Date.parse(subscription.currentPeriodEndUtc) : 0;
    const active = Boolean(subscription && Number.isFinite(endMs) && endMs > now.getTime());
    const status: SubscriptionStatus = active ? 'ACTIVE' : subscription ? 'EXPIRED' : 'NONE';
    const plan = effectivePlanFor(user.id, params.subscriptions, params.grants, now);
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      isDemo: user.isDemo,
      emailVerified: user.emailVerified,
      plan,
      subscriptionStatus: status,
      suspended: Boolean(user.suspendedAtUtc),
      suspensionReason: user.suspensionReason ?? null,
      createdAtUtc: user.createdAtUtc,
      currentPeriodEndUtc: subscription?.currentPeriodEndUtc ?? null,
      lastActiveAtUtc: params.lastActiveByUser?.[user.id] ?? null,
    };
  });

  const filtered = all.filter((row) => {
    if (search && !row.id.toLowerCase().includes(search) && !row.email.toLowerCase().includes(search)) return false;
    if (planFilter && planFilter !== 'ALL' && row.plan !== planFilter) return false;
    if (statusFilter && statusFilter !== 'ALL') {
      if (statusFilter === 'SUSPENDED' && !row.suspended) return false;
      if (statusFilter === 'ACTIVE' && !(row.subscriptionStatus === 'ACTIVE' && !row.suspended && !row.isDemo)) return false;
      if (statusFilter === 'EXPIRED' && row.subscriptionStatus !== 'EXPIRED') return false;
      if (statusFilter === 'FREE' && !(row.plan === 'FREE' && row.subscriptionStatus === 'NONE' && !row.suspended)) return false;
      if (statusFilter === 'DEMO' && !row.isDemo) return false;
      if (!['SUSPENDED', 'ACTIVE', 'EXPIRED', 'FREE', 'DEMO'].includes(statusFilter)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc) || a.id.localeCompare(b.id));
  const total = filtered.length;
  const start = (page - 1) * pageSize;
  return { rows: filtered.slice(start, start + pageSize), total, page, pageSize };
}

/** Accès offert actif le plus élevé pour un compte à une date donnée. */
export function activeGrantFor(userId: string, grants: PlanGrantRecord[], at: Date): PlanGrantRecord | null {
  let best: PlanGrantRecord | null = null;
  for (const grant of grants) {
    if (grant.userId !== userId || grant.revokedAtUtc) continue;
    const start = Date.parse(grant.startUtc);
    const end = Date.parse(grant.endUtc);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (start > at.getTime() || end <= at.getTime()) continue;
    if (!best || PLAN_RANK[grant.plan] > PLAN_RANK[best.plan]) best = grant;
  }
  return best;
}

export function validatePlanGrantInput(
  raw: unknown,
  now: Date = new Date()
): { ok: true; value: { plan: 'PRO' | 'VIP'; startUtc: string; endUtc: string; reason: string } } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Demande invalide.' };
  const input = raw as Record<string, unknown>;
  const plan = String(input.plan ?? '').trim().toUpperCase();
  if (plan !== 'PRO' && plan !== 'VIP') return { ok: false, error: 'Plan invalide (PRO ou VIP).' };
  const startDate = input.startUtc === undefined || input.startUtc === null || input.startUtc === '' ? now : new Date(String(input.startUtc));
  const endDate = input.endUtc === undefined || input.endUtc === null || input.endUtc === '' ? null : new Date(String(input.endUtc));
  if (Number.isNaN(startDate.getTime())) return { ok: false, error: 'Date de début invalide.' };
  if (!endDate || Number.isNaN(endDate.getTime())) return { ok: false, error: 'Date de fin obligatoire.' };
  if (startDate.getTime() < now.getTime() - 86400_000) {
    return { ok: false, error: 'La date de début ne peut pas être antérieure à hier.' };
  }
  if (endDate.getTime() <= startDate.getTime()) return { ok: false, error: 'La date de fin doit être après la date de début.' };
  if (endDate.getTime() - startDate.getTime() > 366 * 86400_000) {
    return { ok: false, error: 'Durée maximale d’un accès offert : 366 jours.' };
  }
  const reason = validateAdminReason(input.reason);
  if (!reason.ok) return { ok: false, error: reason.error };
  if (input.confirm !== true) return { ok: false, error: 'Confirmation explicite requise (confirm: true).' };
  return {
    ok: true,
    value: {
      plan,
      startUtc: startDate.toISOString(),
      endUtc: endDate.toISOString(),
      reason: reason.value,
    },
  };
}

// ── Paiements ────────────────────────────────────────────────

export function buildPaymentsReport(
  rows: AdminPaymentRow[],
  payments: SubscriptionPayment[]
): AdminPaymentsReport {
  let confirmedUsd = 0;
  let confirmedCount = 0;
  let pendingUsd = 0;
  let pendingCount = 0;
  let refundedUsd = 0;
  let refundedCount = 0;
  let mismatchCount = 0;
  let failedCount = 0;
  const byCurrency = new Map<string, { count: number; amountUsd: number }>();
  for (const payment of payments) {
    const amount = Number.isFinite(payment.amountUsd) ? payment.amountUsd : 0;
    if (payment.status === 'FINISHED') {
      confirmedUsd += amount;
      confirmedCount += 1;
    } else if (payment.status === 'PENDING') {
      pendingUsd += amount;
      pendingCount += 1;
    } else if (payment.status === 'REFUNDED') {
      refundedUsd += amount;
      refundedCount += 1;
    } else if (payment.status === 'MISMATCH') {
      mismatchCount += 1;
    } else if (['FAILED', 'EXPIRED', 'INVOICE_FAILED', 'PARTIALLY_PAID'].includes(payment.status)) {
      failedCount += 1;
    }
    const currency = (payment.payCurrency || 'USD').toUpperCase();
    const bucket = byCurrency.get(currency) ?? { count: 0, amountUsd: 0 };
    bucket.count += 1;
    bucket.amountUsd = r2(bucket.amountUsd + amount);
    byCurrency.set(currency, bucket);
  }
  for (const row of rows) {
    if (row.anomaly && row.payment.status === 'FINISHED') mismatchCount += 1;
  }
  return {
    confirmedUsd: r2(confirmedUsd),
    confirmedCount,
    pendingUsd: r2(pendingUsd),
    pendingCount,
    refundedUsd: r2(refundedUsd),
    refundedCount,
    mismatchCount,
    failedCount,
    byPayCurrency: Array.from(byCurrency.entries())
      .map(([currency, v]) => ({ currency, count: v.count, amountUsd: r2(v.amountUsd) }))
      .sort((a, b) => a.currency.localeCompare(b.currency)),
  };
}

export function filterAdminPayments(params: {
  payments: SubscriptionPayment[];
  users: StoredUser[];
  fromUtc?: string | null;
  toUtc?: string | null;
  plan?: string | null;
  status?: string | null;
  page?: number;
  pageSize?: number;
  env?: NodeJS.ProcessEnv;
}): AdminPaymentsData {
  const env = params.env ?? process.env;
  const config = getBillingConfig(env);
  const prices = { proUsd: config.priceUsd, vipUsd: config.priceVipUsd };
  const usersById = new Map(params.users.map((u) => [u.id, u]));
  const fromMs = params.fromUtc ? Date.parse(params.fromUtc) : null;
  const toMs = params.toUtc ? Date.parse(params.toUtc) : null;
  const planFilter = String(params.plan ?? '').trim().toUpperCase();
  const statusFilter = String(params.status ?? '').trim().toUpperCase();
  const pageSize = Math.max(1, Math.min(100, Math.floor(params.pageSize ?? 20)));
  const page = Math.max(1, Math.floor(params.page ?? 1));

  const matching = params.payments
    .filter((p) => {
      const created = Date.parse(p.createdAtUtc);
      if (fromMs !== null && Number.isFinite(fromMs) && created < fromMs) return false;
      if (toMs !== null && Number.isFinite(toMs) && created > toMs) return false;
      if (planFilter && planFilter !== 'ALL' && String(p.plan).toUpperCase() !== planFilter) return false;
      if (statusFilter && statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      return true;
    })
    .sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc) || a.id.localeCompare(b.id));

  const allRows: AdminPaymentRow[] = matching.map((payment) => {
    const expected = priceForPlan(payment.plan === 'VIP' ? 'VIP' : 'PRO', prices);
    let anomaly: string | null = null;
    if (payment.status === 'MISMATCH') anomaly = 'Incohérence de montant ou de devise signalée par le prestataire.';
    else if (payment.status === 'FINISHED' && Math.abs(payment.amountUsd - expected) > 0.009) {
      anomaly = `Montant reçu (${payment.amountUsd} USD) différent du montant attendu (${expected} USD).`;
    } else if (payment.status === 'REFUNDED') anomaly = 'Remboursement enregistré (demande ≠ remboursement exécuté).';
    return {
      payment,
      userEmail: usersById.get(payment.userId)?.email ?? payment.userId,
      expectedAmountUsd: expected,
      anomaly,
      activation: payment.activatedAtUtc ? 'ACTIVATED' : 'NOT_ACTIVATED',
    };
  });
  const start = (page - 1) * pageSize;
  return {
    generatedAtUtc: new Date().toISOString(),
    rows: allRows.slice(start, start + pageSize),
    total: allRows.length,
    page,
    pageSize,
    report: buildPaymentsReport(allRows, matching),
    notes: [
      'Périmètre : paiements commerciaux des abonnements via NOWPayments. Aucun fonds client n’est géré ici.',
      'Les accès offerts (attributions gratuites) sont exclus des encaissements ; ils n’apparaissent pas dans cette liste.',
      'Les montants sont stockés en USD à la facture. Aucune conversion crypto n’est documentée ici : le détail par devise de paiement est indicatif.',
      'Un paiement FINISHED active un abonnement une seule fois (idempotence IPN). Un paiement en attente, partiel, échoué ou remboursé n’ajoute pas de jours.',
      'Le premier paiement réel NOWPayments reste à valider ; cet écran reflète uniquement les données enregistrées.',
    ],
  };
}

export function buildSubscriptionsData(params: {
  users: StoredUser[];
  subscriptions: SubscriptionRecord[];
  payments: SubscriptionPayment[];
  grants: PlanGrantRecord[];
  now?: Date;
  env?: NodeJS.ProcessEnv;
}): AdminSubscriptionsData {
  const now = params.now ?? new Date();
  const env = params.env ?? process.env;
  const config = getBillingConfig(env);
  const usersById = new Map(params.users.map((u) => [u.id, u]));
  const rows: AdminSubscriptionsData['rows'] = params.subscriptions
    .map((record) => {
      const user = usersById.get(record.userId);
      const endMs = Date.parse(record.currentPeriodEndUtc);
      const active = Number.isFinite(endMs) && endMs > now.getTime();
      const status: SubscriptionStatus = active ? 'ACTIVE' : 'EXPIRED';
      const userPayments = params.payments.filter((p) => p.userId === record.userId);
      const lastPayment = record.lastPaymentId
        ? params.payments.find((p) => p.id === record.lastPaymentId) ?? null
        : null;
      return {
        userId: record.userId,
        email: user?.email ?? record.userId,
        isDemo: Boolean(user?.isDemo),
        plan: (String(record.plan).toUpperCase() === 'VIP' ? 'VIP' : 'PRO') as PaidPlanId,
        effectivePlan: effectivePlanFor(record.userId, params.subscriptions, params.grants, now),
        status,
        currentPeriodStartUtc: record.currentPeriodStartUtc,
        currentPeriodEndUtc: record.currentPeriodEndUtc,
        lastPaymentId: record.lastPaymentId,
        lastPaymentStatus: lastPayment?.status ?? null,
        renewalCount: userPayments.filter((p) => p.status === 'FINISHED').length,
        updatedAtUtc: record.updatedAtUtc,
      };
    })
    .sort((a, b) => Date.parse(b.currentPeriodEndUtc) - Date.parse(a.currentPeriodEndUtc));
  const grants = params.grants
    .slice()
    .sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc))
    .map((grant) => ({ ...grant, userEmail: usersById.get(grant.userId)?.email ?? grant.userId }));
  return {
    generatedAtUtc: now.toISOString(),
    periodDays: config.periodDays,
    plans: buildPlanCatalog(env),
    rows,
    grants,
    total: rows.length,
    notes: [
      'Les abonnements sont des accès de 30 jours (période définie par SUBSCRIPTION_DAYS). Aucun prélèvement automatique n’est supposé.',
      'Les accès offerts attribués par un administrateur sont listés séparément : ce ne sont pas des encaissements.',
      'Les changements de prix et de quotas sont versionnés par une empreinte du catalogue (prix + quotas). Toute modification future devra conserver les engagements existants.',
      'Les quotas restent appliqués par les services métier existants (plans.ts) ; la console ne les modifie pas.',
    ],
  };
}

export function listAdminAuditEvents(params: {
  events: AdminAuditEvent[];
  action?: string;
  actor?: string;
  fromUtc?: string | null;
  toUtc?: string | null;
  page?: number;
  pageSize?: number;
}): { events: AdminAuditEvent[]; total: number; page: number; pageSize: number } {
  const pageSize = Math.max(1, Math.min(100, Math.floor(params.pageSize ?? 25)));
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const action = String(params.action ?? '').trim().toUpperCase();
  const actor = String(params.actor ?? '').trim().toLowerCase();
  const fromMs = params.fromUtc ? Date.parse(params.fromUtc) : null;
  const toMs = params.toUtc ? Date.parse(params.toUtc) : null;
  const filtered = params.events
    .filter((e) => {
      if (action && action !== 'ALL' && !e.action.toUpperCase().includes(action)) return false;
      if (actor && !e.actorEmailMasked.toLowerCase().includes(actor)) return false;
      const t = Date.parse(e.createdAtUtc);
      if (fromMs !== null && Number.isFinite(fromMs) && t < fromMs) return false;
      if (toMs !== null && Number.isFinite(toMs) && t > toMs) return false;
      return true;
    })
    .sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc) || a.id.localeCompare(b.id));
  const start = (page - 1) * pageSize;
  return { events: filtered.slice(start, start + pageSize), total: filtered.length, page, pageSize };
}

