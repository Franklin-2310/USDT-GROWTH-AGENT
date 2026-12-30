import crypto from 'node:crypto';
import {
  closeDatabase,
  databaseConfigured,
  loadAllRecords,
  loadRecentAuditEvents,
  runMigrations,
  writeChanges,
} from './db.ts';
import type { AuditRow, UpsertOp } from './db.ts';
import { logError } from './logSafety.ts';
import type {
  AdminAuditEvent,
  AdminSessionRecord,
  AdminUserRecord,
  AlertItem,
  AnalyticsRun,
  AuditEvent,
  BacktestRun,
  BotBacktest,
  BotRun,
  BotTrade,
  CapitalPlan,
  ExchangeConnection,
  JobRunReport,
  LedgerEvent,
  MissionTask,
  NetworkFeeParam,
  Opportunity,
  PaperOrder,
  PlanGrantRecord,
  RealCapitalAgent,
  RealCapitalPosition,
  RealOrder,
  RealTradingConnection,
  RealTradingMandate,
  ReconciliationReport,
  RewardRecord,
  SessionInfo,
  SimulatedPosition,
  SubscriptionPayment,
  SubscriptionRecord,
  TransferIntent,
  UserProfile,
  WalletConnection,
} from '../src/types/domain.ts';

export interface StoredUser extends UserProfile {
  passwordHash: string;
  mfaSecret: string | null;
  /** Empreintes SHA-256 des codes de secours TOTP, à usage unique. */
  mfaBackupCodes?: string[];
  /** chat_id Telegram chiffré (enveloppe AES-256-GCM), jamais renvoyé au client. */
  telegramChatIdEncrypted?: string;
  /** Dernier scan planifié exécuté pour ce compte. */
  lastScheduledScanAtUtc?: string;
  /**
   * Posé par le webhook Brevo (phase 5) quand l'adresse rebondit ou signale un
   * spam. On cesse alors d'envoyer des e-mails non transactionnels à cette
   * adresse : Continuer abîmerait la réputation du domaine d'envoi.
   */
  emailDeliveryBlocked?: boolean;
  emailDeliveryBlockedReason?: string;
  emailDeliveryBlockedAtUtc?: string;
  /** Suspension administrative (phase 24) : connexions refusées tant que le champ est posé. */
  suspendedAtUtc?: string | null;
  suspensionReason?: string | null;
}

/** Compte administrateur (back-office). Le mot de passe n'est jamais renvoyé. */
export interface StoredAdminUser extends AdminUserRecord {
  passwordHash: string;
  /** Secret TOTP (2FA) — jamais renvoyé par l'API. */
  mfaSecret?: string | null;
  /** Empreintes des codes de secours à usage unique — jamais renvoyées. */
  mfaBackupCodes?: string[];
}

export interface StoredSession extends SessionInfo {
  userId: string;
  /** Empreinte HMAC du jeton opaque ; le jeton en clair n'est jamais stocké. */
  tokenHash: string;
  expiresAtUtc: string;
}

export interface StoredExchange extends ExchangeConnection {
  encryptedCredentialsRef: string;
}

export interface StoredRealConnection extends RealTradingConnection {
  /** Enveloppe chiffrée AES-256-GCM des identifiants (jamais renvoyée au client). */
  encryptedCredentialsRef: string;
}

/** Clé privée EVM chiffrée d'un wallet en garde (jamais renvoyée au client). */
export interface CustodyKeyRecord {
  id: string;
  userId: string;
  walletId: string;
  address: string;
  network: string;
  algorithm: 'secp256k1';
  encryptedPrivateKey: string;
  createdAtUtc: string;
}

export interface UsageCounterRecord {
  id: string;
  userId: string;
  kind: 'AI' | 'NEWS' | 'ANALYTICS_VALIDATION' | 'ANALYTICS_MARKET' | 'ANALYTICS_COMPARISON' | 'ANALYTICS_REPORT';
  dayKey: string;
  count: number;
  updatedAtUtc: string;
}

export interface StoredOneTimeToken {
  id: string;
  userId: string;
  codeHash: string;
  tokenHash: string;
  expiresAtUtc: string;
  usedAtUtc: string | null;
  attempts: number;
  createdAtUtc: string;
}

/** Demande de changement d'adresse e-mail, validée par double code. */
export interface EmailChangeRequest {
  id: string;
  userId: string;
  newEmail: string;
  /** Empreinte du code envoyé à l'adresse actuelle. */
  currentCodeHash: string;
  /** Empreinte du code envoyé à la nouvelle adresse. */
  newCodeHash: string;
  expiresAtUtc: string;
  attempts: number;
  createdAtUtc: string;
  completedAtUtc: string | null;
}

export interface OpportunityActionRecord {
  userId: string;
  opportunityId: string;
  action: 'FOLLOWING' | 'IGNORED' | 'REPORTED';
  updatedAtUtc: string;
}

export interface StoreState {
  users: StoredUser[];
  sessions: StoredSession[];
  emailVerificationTokens: StoredOneTimeToken[];
  passwordResetTokens: StoredOneTimeToken[];
  emailChangeRequests: EmailChangeRequest[];
  exchanges: StoredExchange[];
  wallets: WalletConnection[];
  custodyKeys: CustodyKeyRecord[];
  transfers: TransferIntent[];
  networkFeeParams: NetworkFeeParam[];
  reconciliations: ReconciliationReport[];
  ledger: LedgerEvent[];
  rewards: RewardRecord[];
  opportunities: Opportunity[];
  opportunityActions: OpportunityActionRecord[];
  capitalPlans: CapitalPlan[];
  simPositions: SimulatedPosition[];
  capitalAgents: RealCapitalAgent[];
  realCapitalPositions: RealCapitalPosition[];
  adminUsers: StoredAdminUser[];
  adminSessions: AdminSessionRecord[];
  adminAuditEvents: AdminAuditEvent[];
  planGrants: PlanGrantRecord[];
  analyticsRuns: AnalyticsRun[];
  botBacktests: BotBacktest[];
  botRuns: BotRun[];
  botTrades: BotTrade[];
  realConnections: StoredRealConnection[];
  realMandates: RealTradingMandate[];
  realOrders: RealOrder[];
  missions: MissionTask[];
  backtests: BacktestRun[];
  paperOrders: PaperOrder[];
  alerts: AlertItem[];
  reports: JobRunReport[];
  subscriptions: SubscriptionRecord[];
  payments: SubscriptionPayment[];
  usageCounters: UsageCounterRecord[];
  auditEvents: AuditEvent[];
}

const AUDIT_EVENT_LIMIT = 500;

function buildSeedOpportunities(): Opportunity[] {
  const now = Date.now();
  const daysFromNow = (d: number) => new Date(now + d * 86400_000).toISOString();
  const daysAgo = (d: number) => new Date(now - d * 86400_000).toISOString();

  return [
    {
      id: 'opp-okx-learn-01',
      title: 'Campagne éducative Arbitrum & Stablecoins (DEMO)',
      protocolOrPlatform: 'OKX Learn & Earn',
      category: 'LEARN_EARN',
      network: 'Arbitrum One',
      requiresDeposit: false,
      minDepositUsdt: 0,
      requiresKyc: true,
      excludedCountries: ['US', 'KP', 'IR', 'SY'],
      grossRewardUsdt: 6.0,
      estimatedNetworkFeeUsdt: 0.05,
      estimatedWithdrawFeeUsdt: 0.2,
      estimatedConversionCostUsdt: 0.0,
      netEstimatedUsdt: 5.75,
      effortMinutes: 15,
      effortLevel: 'LOW',
      deadlineUtc: daysFromNow(9),
      withdrawalConditions: 'Distribution sur compte Funding après vérification KYC niveau 1, sans blocage.',
      fullConditions:
        'Compléter 3 modules de lecture officiels et répondre au quiz de vérification. Aucun dépôt requis. Récompense distribuée sous 7 jours ouvrés en USDT.',
      steps: [
        'Vérifier la disponibilité dans votre pays et statut KYC niveau 1',
        'Lire les 3 fiches officielles du module éducatif',
        'Valider le questionnaire de compréhension (score minimum 4/5)',
        'Conserver la capture d’écran de confirmation pour le suivi ledger',
      ],
      riskFlags: ['Vérifier le domaine officiel okx.com avant connexion'],
      evidence: {
        id: 'ev-okx-01',
        officialUrl: 'https://www.okx.com/learn',
        sourceName: 'OKX Official Announcements (DEMO)',
        capturedAtUtc: daysAgo(1),
        excerpt: 'Users completing the Arbitrum stablecoin quiz within the campaign window qualify for a reward pool distribution.',
        version: 2,
        changeDetected: false,
        distributionProof: null,
      },
      isDemo: true,
    },
    {
      id: 'opp-gitcoin-quest-02',
      title: 'Quête vérification identité & gouvernance on-chain (DEMO)',
      protocolOrPlatform: 'Base Ecosystem Quests',
      category: 'QUEST',
      network: 'Base',
      requiresDeposit: false,
      minDepositUsdt: 0,
      requiresKyc: false,
      excludedCountries: ['KP', 'IR'],
      grossRewardUsdt: 8.5,
      estimatedNetworkFeeUsdt: 0.12,
      estimatedWithdrawFeeUsdt: 0.35,
      estimatedConversionCostUsdt: 0.1,
      netEstimatedUsdt: 7.93,
      effortMinutes: 25,
      effortLevel: 'MEDIUM',
      deadlineUtc: daysFromNow(14),
      withdrawalConditions: 'Récompense versée directement sur adresse publique non dépositaire éligible.',
      fullConditions:
        'Effectuer les tâches de vote test sur gouvernance publique et réclamer le badge on-chain sur Base. Aucune approbation token illimitée requise.',
      steps: [
        'Vérifier le contrat officiel sur BaseScan avant toute signature',
        'Voter sur la proposition communautaire test',
        'Vérifier la réception du badge sur le portefeuille public',
      ],
      riskFlags: ['Ne jamais signer d’approbation ERC-20 illimitée pour une quête gratuite'],
      evidence: {
        id: 'ev-base-02',
        officialUrl: 'https://base.org',
        sourceName: 'Base Governance Portal (DEMO)',
        capturedAtUtc: daysAgo(0),
        excerpt: 'Eligible participants receive an allocation upon completion of verified on-chain governance steps.',
        version: 1,
        changeDetected: false,
        distributionProof: null,
      },
      isDemo: true,
    },
    {
      id: 'opp-bounty-docs-03',
      title: 'Bounty documentation & traduction technique Web3 (DEMO)',
      protocolOrPlatform: 'Superteam / Ecosystem Bounties',
      category: 'BOUNTY',
      network: 'Solana',
      requiresDeposit: false,
      minDepositUsdt: 0,
      requiresKyc: false,
      excludedCountries: [],
      grossRewardUsdt: 25.0,
      estimatedNetworkFeeUsdt: 0.01,
      estimatedWithdrawFeeUsdt: 0.5,
      estimatedConversionCostUsdt: 0.25,
      netEstimatedUsdt: 24.24,
      effortMinutes: 90,
      effortLevel: 'HIGH',
      deadlineUtc: daysFromNow(5),
      withdrawalConditions: 'Paiement USDC/USDT sur wallet Solana après validation du livrable par le jury.',
      fullConditions:
        'Rédiger un guide utilisateur vérifié ou une relecture technique en français. Aucune garantie de sélection si les critères qualité ne sont pas atteints.',
      steps: [
        'Lire attentivement le cahier des charges du bounty',
        'Rédiger et relire le livrable avec sources vérifiables',
        'Soumettre le lien public avant la date limite',
      ],
      riskFlags: ['Aucune garantie de paiement : dépend de la sélection du jury'],
      evidence: {
        id: 'ev-bounty-03',
        officialUrl: 'https://earn.superteam.fun',
        sourceName: 'Ecosystem Bounties Feed (DEMO)',
        capturedAtUtc: daysAgo(2),
        excerpt: 'Submissions open for technical French guides. Rewards distributed in USDC after review.',
        version: 1,
        changeDetected: true,
        distributionProof: null,
      },
      isDemo: true,
    },
    {
      id: 'opp-staking-promo-04',
      title: 'Bonus épargne flexible USDT — seuil dépôt requis (DEMO)',
      protocolOrPlatform: 'Binance Simple Earn',
      category: 'STAKING_PROMO',
      network: 'TRC20 / ERC20',
      requiresDeposit: true,
      minDepositUsdt: 50,
      requiresKyc: true,
      excludedCountries: ['US', 'CA', 'NL'],
      grossRewardUsdt: 4.2,
      estimatedNetworkFeeUsdt: 1.0,
      estimatedWithdrawFeeUsdt: 1.0,
      estimatedConversionCostUsdt: 0,
      netEstimatedUsdt: 2.2,
      effortMinutes: 20,
      effortLevel: 'LOW',
      deadlineUtc: daysFromNow(18),
      withdrawalConditions: 'Souscription minimale 50 USDT pendant 14 jours. Frais de retrait réseau à déduire.',
      fullConditions:
        'Offre promotionnelle à taux variable (non garanti). Nécessite un capital déposé sur la plateforme tierce et une vérification KYC complète.',
      steps: [
        'Comparer les frais de transfert aller/retour avant engagement',
        'Vérifier les conditions de sortie anticipée',
        'Suivre les intérêts crédités dans le ledger sans double comptage',
      ],
      riskFlags: ['Dépôt requis (50 USDT)', 'Risque de frais supérieurs au rendement pour petit capital'],
      evidence: {
        id: 'ev-earn-04',
        officialUrl: 'https://www.binance.com/en/earn',
        sourceName: 'Binance Earn Docs (DEMO)',
        capturedAtUtc: daysAgo(1),
        excerpt: 'Promotional bonus APR applies to eligible verified accounts up to tier limit.',
        version: 3,
        changeDetected: false,
        distributionProof: null,
      },
      isDemo: true,
    },
    {
      id: 'opp-expired-05',
      title: 'Campagne Testnet Scroll — Session clôturée (DEMO)',
      protocolOrPlatform: 'Scroll Ecosystem',
      category: 'AIRDROP',
      network: 'Scroll',
      requiresDeposit: false,
      minDepositUsdt: 0,
      requiresKyc: false,
      excludedCountries: [],
      grossRewardUsdt: 12.0,
      estimatedNetworkFeeUsdt: 0.2,
      estimatedWithdrawFeeUsdt: 0.4,
      estimatedConversionCostUsdt: 0,
      netEstimatedUsdt: 11.4,
      effortMinutes: 30,
      effortLevel: 'MEDIUM',
      deadlineUtc: daysAgo(3),
      withdrawalConditions: 'Fenêtre expirée — conservée uniquement pour traçabilité d’audit.',
      fullConditions: 'Date limite dépassée. Le moteur Eligibility classe automatiquement cette campagne en EXPIRED.',
      steps: ['Campagne expirée : aucune action recommandée'],
      riskFlags: ['Campagne expirée — attention aux faux sites de réclamation tardive'],
      evidence: {
        id: 'ev-scroll-05',
        officialUrl: 'https://scroll.io',
        sourceName: 'Scroll Archive (DEMO)',
        capturedAtUtc: daysAgo(10),
        excerpt: 'Campaign window closed.',
        version: 1,
        changeDetected: false,
        distributionProof: null,
      },
      isDemo: true,
    },
  ];
}

function buildSeedReports(): JobRunReport[] {
  const now = Date.now();
  return [
    {
      id: 'job-scan-01',
      jobName: 'Scan quotidien des opportunités & valorisation (DEMO)',
      startedAtUtc: new Date(now - 3600_000 * 4).toISOString(),
      finishedAtUtc: new Date(now - 3600_000 * 4 + 4200).toISOString(),
      durationMs: 4200,
      status: 'PARTIAL',
      sourcesSucceeded: ['OKX Official Announcements', 'Base Governance Portal', 'CoinGecko Public Prices'],
      sourcesFailed: [
        {
          source: 'Bybit Promotions Feed',
          error: 'HTTP 429 Rate Limit — backoff appliqué, données précédentes conservées',
        },
      ],
      opportunitiesVerifiedCount: 4,
      summaryText: '4 opportunités actives vérifiées, 1 campagne expirée classée EXPIRED, 1 source en rate-limit isolée.',
      isDemo: true,
    },
    {
      id: 'job-scan-02',
      jobName: 'Rapport quotidien de contrôle intégrité & échéances (DEMO)',
      startedAtUtc: new Date(now - 86400_000).toISOString(),
      finishedAtUtc: new Date(now - 86400_000 + 2850).toISOString(),
      durationMs: 2850,
      status: 'SUCCESS',
      sourcesSucceeded: ['OKX Official Announcements', 'Base Governance Portal', 'Ecosystem Bounties Feed'],
      sourcesFailed: [],
      opportunitiesVerifiedCount: 4,
      summaryText: 'Exécution nominale. Aucun secret détecté dans les journaux d’audit.',
      isDemo: true,
    },
  ];
}

// Tables synchronisées vers Postgres. `auditEvents` est traité à part :
// table dédiée, colonnes réelles, index sur l'utilisateur et la date.
const TABLE_NAMES = [
  'users',
  'sessions',
  'emailVerificationTokens',
  'passwordResetTokens',
  'emailChangeRequests',
  'exchanges',
  'wallets',
  'custodyKeys',
  'transfers',
  'networkFeeParams',
  'reconciliations',
  'ledger',
  'rewards',
  'opportunities',
  'opportunityActions',
  'capitalPlans',
  'simPositions',
  'capitalAgents',
  'realCapitalPositions',
  'adminUsers',
  'adminSessions',
  'adminAuditEvents',
  'planGrants',
  'analyticsRuns',
  'botBacktests',
  'botRuns',
  'botTrades',
  'realConnections',
  'realMandates',
  'realOrders',
  'missions',
  'backtests',
  'paperOrders',
  'alerts',
  'reports',
  'subscriptions',
  'payments',
  'usageCounters',
] as const;

type TableName = (typeof TABLE_NAMES)[number];

function createEmptyState(): StoreState {
  return {
    users: [],
    sessions: [],
    emailVerificationTokens: [],
    passwordResetTokens: [],
    emailChangeRequests: [],
    exchanges: [],
    wallets: [],
    custodyKeys: [],
    transfers: [],
    networkFeeParams: [],
    reconciliations: [],
    ledger: [],
    rewards: [],
    opportunities: [],
    opportunityActions: [],
    capitalPlans: [],
    simPositions: [],
    capitalAgents: [],
    realCapitalPositions: [],
    adminUsers: [],
    adminSessions: [],
    adminAuditEvents: [],
    planGrants: [],
    analyticsRuns: [],
    botBacktests: [],
    botRuns: [],
    botTrades: [],
    realConnections: [],
    realMandates: [],
    realOrders: [],
    missions: [],
    backtests: [],
    paperOrders: [],
    alerts: [],
    reports: [],
    subscriptions: [],
    payments: [],
    usageCounters: [],
    auditEvents: [],
  };
}

/**
 * Cache de travail en mémoire. Les handlers lisent et mutent ces tableaux
 * de façon synchrone ; `saveStore()` planifie leur persistance.
 * L'identité de l'objet est stable : on remplit les tableaux sur place.
 */
export const store: StoreState = createEmptyState();

let persistedSignatures = new Map<string, string>();
let dirty = false;
let flushTimer: NodeJS.Timeout | null = null;
let flushChain: Promise<void> = Promise.resolve();

function hashRecord(record: unknown): string {
  return crypto.createHash('sha1').update(JSON.stringify(record) ?? '').digest('hex');
}

function recordIdentity(table: string, record: any): { key: string; id: string; userId: string | null } {
  const userId = typeof record?.userId === 'string' ? record.userId : null;
  if (typeof record?.id === 'string' && record.id.length > 0) {
    return { key: `${table}:${record.id}`, id: record.id, userId };
  }
  if (table === 'opportunityActions' && record?.userId && record?.opportunityId) {
    const id = `${record.userId}:${record.opportunityId}`;
    return { key: `${table}:${id}`, id, userId };
  }
  const id = hashRecord(record);
  return { key: `${table}:${id}`, id, userId };
}

function buildSignatures(): Map<string, string> {
  const signatures = new Map<string, string>();
  for (const table of TABLE_NAMES) {
    for (const record of store[table] as any[]) {
      signatures.set(recordIdentity(table, record).key, hashRecord(record));
    }
  }
  for (const event of store.auditEvents) {
    signatures.set(`auditEvents:${event.id}`, hashRecord(event));
  }
  return signatures;
}

export function storageDriver(): 'POSTGRES' | 'MEMORY' {
  return databaseConfigured() ? 'POSTGRES' : 'MEMORY';
}

export function hasPendingWrites(): boolean {
  return dirty;
}

/**
 * Charge l'état depuis Postgres et applique les migrations.
 * À appeler une seule fois, avant d'écouter le port HTTP.
 */
export async function initStore(): Promise<void> {
  for (const table of TABLE_NAMES) {
    (store as any)[table] = [];
  }
  store.auditEvents = [];

  if (!databaseConfigured()) {
    store.opportunities.push(...buildSeedOpportunities());
    store.reports.push(...buildSeedReports());
    console.warn('[store] DATABASE_URL absent : mode mémoire non persistant.');
    return;
  }

  await runMigrations();

  const rows = await loadAllRecords();
  for (const row of rows) {
    const table = (store as any)[row.store_name];
    if (Array.isArray(table)) {
      table.push(row.payload);
    }
  }

  store.auditEvents = (await loadRecentAuditEvents(AUDIT_EVENT_LIMIT)).map((row) => ({
    id: row.id,
    userId: row.userId,
    actorMasked: row.actorMasked,
    action: row.action,
    result: row.result,
    detail: row.detail,
    timestampUtc: row.createdAtUtc,
  }));

  // Les signatures reflètent l'état réellement lu en base : ce qui suit
  // (seed initial) sera donc bien détecté comme non persisté.
  persistedSignatures = buildSignatures();

  // Première initialisation : on insère les données de démonstration.
  if (store.opportunities.length === 0) {
    store.opportunities.push(...buildSeedOpportunities());
  }
  if (store.reports.length === 0) {
    store.reports.push(...buildSeedReports());
  }

  dirty = true;
  await flushStore();

  console.log(
    `[store] état chargé depuis Postgres : ${store.users.length} utilisateur(s), ${store.auditEvents.length} événement(s) d'audit.`
  );
}

async function persistSnapshot(): Promise<void> {
  if (!databaseConfigured() || !dirty) return;
  dirty = false;

  const nextSignatures = new Map<string, string>();
  const upserts: UpsertOp[] = [];
  const auditUpserts: AuditRow[] = [];
  const auditDeletes: string[] = [];
  const deletesByStore = new Map<string, string[]>();

  for (const table of TABLE_NAMES) {
    for (const record of store[table] as any[]) {
      const identity = recordIdentity(table, record);
      const hash = hashRecord(record);
      nextSignatures.set(identity.key, hash);
      if (persistedSignatures.get(identity.key) === hash) continue;
      upserts.push({
        storeName: table,
        id: identity.id,
        userId: identity.userId,
        payload: record,
      });
    }
  }

  for (const event of store.auditEvents) {
    const key = `auditEvents:${event.id}`;
    const hash = hashRecord(event);
    nextSignatures.set(key, hash);
    if (persistedSignatures.get(key) === hash) continue;
    auditUpserts.push({
      id: event.id,
      userId: event.userId,
      actorMasked: event.actorMasked,
      action: event.action,
      result: event.result,
      detail: event.detail,
      createdAtUtc: event.timestampUtc,
    });
  }

  for (const key of persistedSignatures.keys()) {
    if (nextSignatures.has(key)) continue;
    const separator = key.indexOf(':');
    const table = key.slice(0, separator);
    const id = key.slice(separator + 1);
    if (table === 'auditEvents') {
      auditDeletes.push(id);
      continue;
    }
    const bucket = deletesByStore.get(table) ?? [];
    bucket.push(id);
    deletesByStore.set(table, bucket);
  }

  try {
    await writeChanges(upserts, auditUpserts, deletesByStore, auditDeletes);
    persistedSignatures = nextSignatures;
  } catch (error) {
    dirty = true;
    logError('store', error);
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        void flushStore();
      }, 2_000);
    }
  }
}

/**
 * Persiste les changements en attente. Les appels sont sérialisés.
 */
export async function flushStore(): Promise<void> {
  flushChain = flushChain.then(persistSnapshot, persistSnapshot);
  return flushChain;
}

/**
 * Marque l'état comme modifié et planifie une écriture groupée.
 * Signature conservée : les handlers existants restent synchrones.
 */
export function saveStore(_state: StoreState = store): void {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushStore();
  }, 150);
}

/** Vide les écritures en attente puis ferme le pool. */
export async function closeStore(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  await flushStore().catch(() => undefined);
  await closeDatabase();
}

export function appendAuditEvent(
  userId: string,
  actorMasked: string,
  action: string,
  result: 'SUCCESS' | 'REJECTED' | 'ERROR',
  detail: string
): void {
  store.auditEvents.unshift({
    id: `aud-${crypto.randomUUID()}`,
    userId,
    actorMasked,
    action,
    result,
    detail,
    timestampUtc: new Date().toISOString(),
  });
  if (store.auditEvents.length > AUDIT_EVENT_LIMIT) {
    store.auditEvents.length = AUDIT_EVENT_LIMIT;
  }
  saveStore();
}
