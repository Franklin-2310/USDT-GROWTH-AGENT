import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AlertItem,
  AuditEvent,
  BacktestRun,
  ExchangeConnection,
  JobRunReport,
  LedgerEvent,
  MissionTask,
  Opportunity,
  PaperOrder,
  RewardRecord,
  SessionInfo,
  TransferIntent,
  UserProfile,
  WalletConnection,
} from '../src/types/domain.ts';

export interface StoredUser extends UserProfile {
  passwordHash: string;
  mfaSecret: string | null;
}

export interface StoredSession extends SessionInfo {
  userId: string;
}

export interface StoredExchange extends ExchangeConnection {
  encryptedCredentialsRef: string;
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
  exchanges: StoredExchange[];
  wallets: WalletConnection[];
  transfers: TransferIntent[];
  ledger: LedgerEvent[];
  rewards: RewardRecord[];
  opportunities: Opportunity[];
  opportunityActions: OpportunityActionRecord[];
  missions: MissionTask[];
  backtests: BacktestRun[];
  paperOrders: PaperOrder[];
  alerts: AlertItem[];
  reports: JobRunReport[];
  auditEvents: AuditEvent[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'usdt_growth_store.json');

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

function loadStore(): StoreState {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as StoreState;
      if (parsed && Array.isArray(parsed.opportunities)) {
        return {
          ...parsed,
          emailVerificationTokens: Array.isArray(parsed.emailVerificationTokens) ? parsed.emailVerificationTokens : [],
          passwordResetTokens: Array.isArray(parsed.passwordResetTokens) ? parsed.passwordResetTokens : [],
        };
      }
    } catch {
      // Fallback to fresh store if corrupted
    }
  }
  const initial: StoreState = {
    users: [],
    sessions: [],
    emailVerificationTokens: [],
    passwordResetTokens: [],
    exchanges: [],
    wallets: [],
    transfers: [],
    ledger: [],
    rewards: [],
    opportunities: buildSeedOpportunities(),
    opportunityActions: [],
    missions: [],
    backtests: [],
    paperOrders: [],
    alerts: [],
    reports: buildSeedReports(),
    auditEvents: [],
  };
  saveStore(initial);
  return initial;
}

export const store: StoreState = loadStore();

export function saveStore(state: StoreState = store): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${STORE_PATH}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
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
  if (store.auditEvents.length > 500) {
    store.auditEvents.length = 500;
  }
  saveStore();
}
