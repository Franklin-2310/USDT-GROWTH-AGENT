/**
 * Phase 24 — back-office administrateur V1.
 * Contrôle des rôles, des indicateurs reproductibles, des filtres et des
 * rapports de paiement. Aucun serveur requis.
 */
import type {
  AdminAuditEvent,
  PlanGrantRecord,
  SubscriptionPayment,
  SubscriptionRecord,
  UserProfile,
} from '../src/types/domain.ts';
import type { StoredUser } from '../server/store.ts';
import {
  activeGrantFor,
  ADMIN_PERMISSIONS,
  ADMIN_ROLES,
  buildCsv,
  buildPaymentsReport,
  buildPlanCatalog,
  csvEscape,
  buildSubscriptionsData,
  computeAdminDashboard,
  computeMrrAt,
  effectivePlanFor,
  filterAdminPayments,
  filterAdminUsers,
  hasAdminPermission,
  listAdminAuditEvents,
  normalizeAdminRole,
  ROLE_PERMISSIONS,
  validateAdminEmail,
  validateAdminReason,
  validatePlanGrantInput,
} from '../server/admin.ts';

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

const now = new Date('2026-12-27T12:00:00.000Z');
const day = 86400_000;
const iso = (offsetDays: number) => new Date(now.getTime() + offsetDays * day).toISOString();

function makeUser(id: string, overrides: Partial<StoredUser> = {}): StoredUser {
  const profile: StoredUser = {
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
    createdAtUtc: iso(-30),
    updatedAtUtc: iso(-30),
    passwordHash: 'x',
    mfaSecret: null,
    ...overrides,
  };
  return profile as StoredUser;
}

function makeSub(userId: string, plan: 'PRO' | 'VIP', startOffset: number, endOffset: number): SubscriptionRecord {
  return {
    id: `sub-${userId}`,
    userId,
    plan,
    startedAtUtc: iso(startOffset),
    currentPeriodStartUtc: iso(startOffset),
    currentPeriodEndUtc: iso(endOffset),
    lastPaymentId: null,
    updatedAtUtc: iso(startOffset),
  };
}

function makePayment(
  id: string,
  userId: string,
  plan: 'PRO' | 'VIP',
  status: SubscriptionPayment['status'],
  amountUsd: number,
  createdAtOffset: number,
  extra: Partial<SubscriptionPayment> = {}
): SubscriptionPayment {
  return {
    id,
    userId,
    provider: 'NOWPAYMENTS',
    plan,
    amountUsd,
    periodDays: 30,
    status,
    providerStatus: null,
    providerInvoiceId: null,
    providerPaymentId: null,
    invoiceUrl: null,
    payCurrency: 'usdttrc20',
    createdAtUtc: iso(createdAtOffset),
    updatedAtUtc: iso(createdAtOffset),
    paidAtUtc: null,
    activatedAtUtc: null,
    creditedUntilUtc: null,
    ...extra,
  };
}

// 1. Rôles et permissions.
console.log('--- 1. Rôles et permissions ---');
check('5 rôles définis', ADMIN_ROLES.length === 5 && ADMIN_ROLES.includes('SUPER_ADMIN') && ADMIN_ROLES.includes('AUDITOR'));
check('super administrateur a toutes les permissions', ADMIN_PERMISSIONS.every((p) => hasAdminPermission('SUPER_ADMIN', p)));
check('business : pas de suspension ni gestion des admins', hasAdminPermission('BUSINESS', 'subscriptions.grant') && !hasAdminPermission('BUSINESS', 'users.act') && !hasAdminPermission('BUSINESS', 'admins.manage'));
check('support : suspendre oui, attribuer non, pas de journal admin', hasAdminPermission('SUPPORT', 'users.act') && !hasAdminPermission('SUPPORT', 'subscriptions.grant') && !hasAdminPermission('SUPPORT', 'audit.view'));
check('technique : services seulement (+ vue générale)', hasAdminPermission('TECHNICAL', 'services.view') && !hasAdminPermission('TECHNICAL', 'users.view') && !hasAdminPermission('TECHNICAL', 'payments.view'));
check('auditeur : lecture seule', hasAdminPermission('AUDITOR', 'audit.view') && hasAdminPermission('AUDITOR', 'users.view') && !hasAdminPermission('AUDITOR', 'users.act') && !hasAdminPermission('AUDITOR', 'admins.manage'));
check('aucun rôle ne gère les fonds (pas de permission fonds)', !ADMIN_PERMISSIONS.some((p) => /fund|withdraw|order|real|custody/i.test(p)));
check('rôles normalisés', normalizeAdminRole('support') === 'SUPPORT' && normalizeAdminRole('inconnu') === null);
check('e-mail admin validé', validateAdminEmail(' Admin@Example.COM ') === 'admin@example.com' && validateAdminEmail('pas-un-email') === null);
check('motif obligatoire borné', validateAdminReason('  ok  ').ok === false && validateAdminReason('Motif valide').ok === true && validateAdminReason('x'.repeat(301)).ok === false);
check('matrice couvre tous les rôles', ADMIN_ROLES.every((r) => Array.isArray(ROLE_PERMISSIONS[r])));

// 2. MRR et tableau de bord.
console.log('--- 2. MRR et tableau de bord ---');
const users = [
  makeUser('u-pro', { createdAtUtc: iso(-60) }),
  makeUser('u-vip', { createdAtUtc: iso(-50) }),
  makeUser('u-expired', { createdAtUtc: iso(-40) }),
  makeUser('u-free', { createdAtUtc: iso(-20) }),
  makeUser('u-free2', { createdAtUtc: iso(-10) }),
  makeUser('u-demo', { isDemo: true, createdAtUtc: iso(-5) }),
  makeUser('u-future', { createdAtUtc: iso(2) }),
];
const subscriptions: SubscriptionRecord[] = [
  makeSub('u-pro', 'PRO', -10, 20),
  makeSub('u-vip', 'VIP', -5, 25),
  makeSub('u-expired', 'PRO', -40, -10),
  makeSub('u-demo', 'VIP', -1, 29),
];
const grant: PlanGrantRecord = {
  id: 'grnt-1',
  userId: 'u-free',
  plan: 'VIP',
  startUtc: iso(-1),
  endUtc: iso(10),
  reason: 'Geste commercial',
  grantedByAdminId: 'adm-1',
  grantedByEmailMasked: 'a***@example.test',
  createdAtUtc: iso(-1),
  revokedAtUtc: null,
  revokeReason: null,
};
const dashboard = computeAdminDashboard({
  users,
  subscriptions,
  payments: [],
  now,
  months: 3,
  env: {},
});
check('inscrits réels = 5 (DEMO et futur exclus)', dashboard.registeredUsers === 5, `n=${dashboard.registeredUsers}`);
check('comptes DEMO séparés', dashboard.demoAccounts === 1);
check('abonnés payants actifs = 2 (DEMO exclu)', dashboard.activePaidSubscribers === 2);
check('MRR = 19 + 59 = 78 USD (accès offert exclu)', dashboard.mrrUsd === 78, `mrr=${dashboard.mrrUsd}`);
check('conversion = 2/5 = 40 %', dashboard.paidConversionPct === 40);
check('série MRR sur 3 mois, dernier point = 78', dashboard.mrrSeries.length === 3 && dashboard.mrrSeries[2].mrrUsd === 78);
check('notes MRR : remises et 30 jours documentés', dashboard.notes.some((n) => n.includes('remise')) && dashboard.notes.some((n) => n.includes('30 jours')));
check('aucune conversion sans inscrit', computeAdminDashboard({ users: [], subscriptions: [], payments: [], now, env: {} }).paidConversionPct === null);
check('MRR à une date passée avant tout début = 0', computeMrrAt(subscriptions, users, new Date(now.getTime() - 60 * day), { proUsd: 19, vipUsd: 59 }).mrrUsd === 0);
check('tarifs personnalisés appliqués', computeMrrAt(subscriptions, users, now, { proUsd: 25, vipUsd: 70 }).mrrUsd === 95);

// 3. Plan effectif et accès offerts.
console.log('--- 3. Plan effectif et accès offerts ---');
check('accès offert actif rend VIP', effectivePlanFor('u-free', subscriptions, [grant], now) === 'VIP');
check('accès offert expiré ignoré', effectivePlanFor('u-free', subscriptions, [{ ...grant, endUtc: iso(-1) }], now) === 'FREE');
check('accès offert révoqué ignoré', effectivePlanFor('u-free', subscriptions, [{ ...grant, revokedAtUtc: iso(-1) }], now) === 'FREE');
check('abonnement VIP prioritaire sur accès offert PRO', effectivePlanFor('u-vip', subscriptions, [{ ...grant, userId: 'u-vip', plan: 'PRO' }], now) === 'VIP');
check('accès offert actif retrouvé', activeGrantFor('u-free', [grant], now)?.id === 'grnt-1');
const parsedGrant = validatePlanGrantInput({ plan: 'VIP', endUtc: iso(30), reason: 'Test partenariat', confirm: true }, now);
check('attribution valide acceptée', parsedGrant.ok && parsedGrant.value.plan === 'VIP');
check('attribution sans confirmation refusée', !validatePlanGrantInput({ plan: 'VIP', endUtc: iso(30), reason: 'Test partenariat' }, now).ok);
check('attribution sans fin refusée', !validatePlanGrantInput({ plan: 'VIP', reason: 'Test partenariat', confirm: true }, now).ok);
check('attribution > 366 jours refusée', !validatePlanGrantInput({ plan: 'PRO', endUtc: iso(400), reason: 'Test partenariat', confirm: true }, now).ok);
check('attribution avec motif court refusée', !validatePlanGrantInput({ plan: 'PRO', endUtc: iso(10), reason: 'ok', confirm: true }, now).ok);
check('attribution dans le passé refusée', !validatePlanGrantInput({ plan: 'PRO', startUtc: iso(-3), endUtc: iso(10), reason: 'Test partenariat', confirm: true }, now).ok);

// 4. Filtres utilisateurs.
console.log('--- 4. Filtres utilisateurs ---');
const allUsers = filterAdminUsers({ users, subscriptions, grants: [grant], now, pageSize: 50 });
check('liste complète = 7 comptes', allUsers.total === 7);
check('recherche par e-mail', filterAdminUsers({ users, subscriptions, grants: [grant], now, search: 'u-vip@' }).total === 1);
check('filtre plan VIP inclut accès offert', filterAdminUsers({ users, subscriptions, grants: [grant], now, plan: 'VIP' }).rows.some((r) => r.id === 'u-free'));
check('filtre plan PRO', filterAdminUsers({ users, subscriptions, grants: [grant], now, plan: 'PRO' }).total === 1);
check('filtre statut suspendu', filterAdminUsers({ users: [...users, makeUser('u-susp', { suspendedAtUtc: iso(-1), suspensionReason: 'Fraude' })], subscriptions, grants: [grant], now, status: 'SUSPENDED' }).total === 1);
check('filtre statut DEMO', filterAdminUsers({ users, subscriptions, grants: [grant], now, status: 'DEMO' }).total === 1);
check('filtre statut ACTIVE exclut DEMO', filterAdminUsers({ users, subscriptions, grants: [grant], now, status: 'ACTIVE' }).rows.every((r) => !r.isDemo && r.subscriptionStatus === 'ACTIVE'));
check('pagination stable', filterAdminUsers({ users, subscriptions, grants: [grant], now, page: 2, pageSize: 3 }).rows.length === 3 && filterAdminUsers({ users, subscriptions, grants: [grant], now, page: 2, pageSize: 3 }).page === 2);
check('plan effectif de l’accès offert renvoyé', allUsers.rows.find((r) => r.id === 'u-free')?.plan === 'VIP');

// 5. Paiements.
console.log('--- 5. Paiements et rapprochement ---');
const payments: SubscriptionPayment[] = [
  makePayment('pay-1', 'u-pro', 'PRO', 'FINISHED', 19, -10, { activatedAtUtc: iso(-10) }),
  makePayment('pay-2', 'u-vip', 'VIP', 'FINISHED', 50, -5, { activatedAtUtc: iso(-5) }),
  makePayment('pay-3', 'u-free2', 'PRO', 'PENDING', 19, -2),
  makePayment('pay-4', 'u-expired', 'PRO', 'REFUNDED', 19, -30),
  makePayment('pay-5', 'u-free', 'VIP', 'MISMATCH', 59, -3),
  makePayment('pay-6', 'u-free', 'PRO', 'FAILED', 19, -1),
  makePayment('pay-7', 'u-pro', 'VIP', 'FINISHED', 59, -20, { activatedAtUtc: iso(-20) }),
];
const payData = filterAdminPayments({ payments, users, env: {}, pageSize: 50 });
check('total paiements = 7', payData.total === 7);
check('encaissements confirmés = 19 + 50 + 59 = 128 USD', payData.report.confirmedUsd === 128 && payData.report.confirmedCount === 3);
check('en attente = 19 USD', payData.report.pendingUsd === 19 && payData.report.pendingCount === 1);
check('remboursé = 19 USD', payData.report.refundedUsd === 19 && payData.report.refundedCount === 1);
check('anomalies = 2 (MISMATCH + montant FINISHED incohérent)', payData.report.mismatchCount === 2, `n=${payData.report.mismatchCount}`);
check('échecs = 1', payData.report.failedCount === 1);
check('anomalie montant signalée', payData.rows.find((r) => r.payment.id === 'pay-2')?.anomaly?.includes('attendu') === true);
check('activation liée au paiement', payData.rows.find((r) => r.payment.id === 'pay-1')?.activation === 'ACTIVATED' && payData.rows.find((r) => r.payment.id === 'pay-3')?.activation === 'NOT_ACTIVATED');
check('filtre plan VIP', filterAdminPayments({ payments, users, env: {}, plan: 'VIP' }).total === 3);
check('filtre statut PENDING', filterAdminPayments({ payments, users, env: {}, status: 'PENDING' }).total === 1);
check('filtre période', filterAdminPayments({ payments, users, env: {}, fromUtc: iso(-6), toUtc: iso(0) }).total === 4);
check('rapport par devise de paiement', payData.report.byPayCurrency.length === 1 && payData.report.byPayCurrency[0].currency === 'USDTTRC20');
check('notes : accès offerts exclus des encaissements', payData.notes.some((n) => n.includes('accès offerts') || n.includes('Accès offerts') || n.includes('accès offert')));
const emptyReport = buildPaymentsReport([], []);
check('rapport vide à zéro', emptyReport.confirmedUsd === 0 && emptyReport.pendingCount === 0 && emptyReport.refundedUsd === 0);

// 6. Abonnements.
console.log('--- 6. Abonnements ---');
const subsData = buildSubscriptionsData({ users, subscriptions, payments, grants: [grant], now, env: {} });
check('lignes abonnements = 4 (DEMO inclus pour transparence)', subsData.rows.length === 4);
check('renouvellements comptés sur paiements FINISHED', subsData.rows.find((r) => r.userId === 'u-vip')?.renewalCount === 1);
check('accès offerts listés séparément', subsData.grants.length === 1 && subsData.grants[0].userEmail === 'u-free@example.test');
check('catalogue 3 plans versionnés', subsData.plans.length === 3 && subsData.plans.every((p) => /^v1-[0-9a-f]{10}$/.test(p.version)));
check('prix catalogue Pro 19, VIP 59', subsData.plans.find((p) => p.plan === 'PRO')?.priceUsd === 19 && subsData.plans.find((p) => p.plan === 'VIP')?.priceUsd === 59);
check('durée catalogue 30 jours', subsData.plans.every((p) => p.periodDays === 30));
check('version stable et distincte par plan', new Set(subsData.plans.map((p) => p.version)).size === 3 && buildPlanCatalog({})[1].version === subsData.plans[1].version);
check('notes : pas de prélèvement automatique supposé', subsData.notes.some((n) => n.includes('prélèvement automatique')));

// 7. Journal admin.
console.log('--- 7. Journal admin ---');
const events: AdminAuditEvent[] = [
  { id: 'e1', actorAdminId: 'a1', actorEmailMasked: 'a***@x.test', action: 'ADMIN_LOGIN', objectType: 'admin', objectId: 'a1', reason: 'Connexion', result: 'SUCCESS', reference: null, createdAtUtc: iso(-1) },
  { id: 'e2', actorAdminId: 'a1', actorEmailMasked: 'a***@x.test', action: 'ADMIN_USER_SUSPEND', objectType: 'user', objectId: 'u-1', reason: 'Fraude', result: 'SUCCESS', reference: null, createdAtUtc: iso(0) },
  { id: 'e3', actorAdminId: 'a2', actorEmailMasked: 'b***@x.test', action: 'ADMIN_ACCESS_DENIED', objectType: 'route', objectId: null, reason: 'Permission manquante', result: 'REJECTED', reference: null, createdAtUtc: iso(-2) },
];
check('journal trié du plus récent au plus ancien', listAdminAuditEvents({ events }).events[0].id === 'e2');
check('filtre par action', listAdminAuditEvents({ events, action: 'USER_SUSPEND' }).total === 1);
check('filtre par acteur', listAdminAuditEvents({ events, actor: 'b***' }).total === 1);
check('filtre par période', listAdminAuditEvents({ events, fromUtc: iso(-1.5), toUtc: iso(1) }).total === 2);
check('pagination journal', listAdminAuditEvents({ events, pageSize: 1, page: 2 }).events[0].id === 'e1');

// 8. Exports CSV.
console.log('--- 8. Exports CSV ---');
check('CSV : cellule simple inchangée', csvEscape('abc') === 'abc');
check('CSV : séparateur point-virgule protégé', csvEscape('a;b') === '"a;b"');
check('CSV : guillemets doublés', csvEscape('a"b') === '"a""b"');
check('CSV : saut de ligne protégé', csvEscape('a\nb') === '"a\nb"');
check('CSV : formule = neutralisée', csvEscape('=SUM(A1)') === "'=SUM(A1)");
check('CSV : formule + neutralisée', csvEscape('+1') === "'+1");
check('CSV : formule - neutralisée', csvEscape('-1') === "'-1");
check('CSV : formule @ neutralisée', csvEscape('@cmd') === "'@cmd");
check('CSV : null et undefined deviennent vides', csvEscape(null) === '' && csvEscape(undefined) === '');
const csv = buildCsv(['id', 'email'], [['u-1', 'a;b'], ['u-2', '=x']]);
check('CSV : en-tête et lignes avec CRLF', csv === 'id;email\r\nu-1;"a;b"\r\nu-2;\'=x\r\n');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('Échecs :', failures.join(' | '));
  process.exit(1);
}
