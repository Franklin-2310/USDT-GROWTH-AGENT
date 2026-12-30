export type ReferenceCurrency = 'USDT' | 'USD' | 'EUR';
export type CapitalProvenance = 'MANUAL' | 'EXCHANGE' | 'IMPORT';
export type WalletMode = 'MANUAL' | 'EXCHANGE' | 'NON_CUSTODIAL_WALLET' | 'HYBRID';
export type ScanFrequency = 'DAILY' | 'EVERY_12H' | 'EVERY_6H';
export type LanguageCode = 'fr' | 'en' | 'es' | 'pt' | 'ar';

export type EligibilityStatus =
  | 'CONFIRMED'
  | 'NOT_ELIGIBLE'
  | 'UNKNOWN'
  | 'EXPIRED'
  | 'NEEDS_MANUAL_REVIEW';

export type ExchangeProviderId =
  | 'okx'
  | 'binance'
  | 'coinbase'
  | 'kraken'
  | 'bybit'
  | 'kucoin'
  | 'bitget';

export type ExchangeConnectionStatus =
  | 'CONNECTED'
  | 'PERMISSION_MISMATCH'
  | 'REVOKED'
  | 'RATE_LIMITED'
  | 'ERROR';

export type TransferDirection = 'DEPOSIT_TO_WALLET' | 'WITHDRAW_TO_EXCHANGE';
export type TransferState =
  | 'DRAFT'
  | 'AWAITING_SIGNATURE'
  | 'SUBMITTED'
  | 'PENDING'
  | 'CONFIRMED'
  | 'FAILED'
  | 'REJECTED'
  | 'REPLACED';

export type LedgerEventType =
  | 'INITIAL_CAPITAL'
  | 'DEPOSIT'
  | 'WITHDRAWAL'
  | 'REWARD'
  | 'FEE'
  | 'CONVERSION'
  | 'ADJUSTMENT'
  | 'REVERSAL'
  | 'INTERNAL_TRANSFER'
  | 'PAPER_PNL_IGNORED';

export type LedgerSource = 'MANUAL' | 'EXCHANGE' | 'WALLET' | 'SYSTEM';

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  isDemo: boolean;
  emailVerified: boolean;
  onboardingCompleted: boolean;
  referenceCurrency: ReferenceCurrency;
  initialCapital: number;
  initialCapitalProvenance: CapitalProvenance;
  targetCapital: number;
  country: string; // ISO alpha-2 or 'UNKNOWN'
  kycVerified: boolean;
  walletMode: WalletMode;
  timezone: string; // default 'Africa/Porto-Novo'
  scanFrequency: ScanFrequency;
  riskTolerance: 'CONSERVATIVE' | 'MODERATE' | 'DYNAMIC';
  language: LanguageCode;
  telegramHandle: string;
  telegramEnabled: boolean;
  mfaEnabled: boolean;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface SessionInfo {
  id: string;
  userAgent: string;
  createdAtUtc: string;
  lastActiveAtUtc: string;
  isCurrent: boolean;
}

export type SubscriptionStatus = 'NONE' | 'ACTIVE' | 'EXPIRED';

export type PlanId = 'FREE' | 'PRO' | 'VIP';
export type PaidPlanId = 'PRO' | 'VIP';

export interface PlanLimits {
  exchanges: number;
  simulationRobots: number;
  realRobots: number;
  realConnections: number;
  realMaxOrderUsdt: number;
  realMaxDailyUsdt: number;
  realMaxOrdersPerDay: number;
  /** Enveloppe maximale de capital réel délégué à l'agent (0 = simulation seule). */
  realCapitalMaxUsdt: number;
  /** Nombre maximal de positions de capital réel ouvertes en même temps. */
  realCapitalMaxPositions: number;
  custodyWallets: number;
  evmWallet: boolean;
  scansPerDay: number;
  backtestsPerDay: number;
  newsSearchesPerDay: number;
  aiQuestionsPerDay: number;
  /** Quotas analytiques journaliers (phase 25). */
  analyticsValidationPerDay: number;
  analyticsMarketPerDay: number;
  analyticsComparisonPerDay: number;
  analyticsReportPerDay: number;
}

export type AnalyticsRunKind = 'VALIDATION' | 'RISK' | 'MARKET' | 'COMPARISON' | 'REPORT';

export interface AnalyticsRun {
  id: string;
  userId: string;
  kind: AnalyticsRunKind;
  title: string;
  symbol: string | null;
  timeframe: string | null;
  engineVersion: string;
  schemaVersion: string;
  dataHash: string;
  inputSummary: Record<string, unknown>;
  result: Record<string, unknown>;
  flags: string[];
  verdictNote: string;
  createdAtUtc: string;
  isSimulationOnly: true;
}

export interface PlanUsage {
  dayKey: string;
  scansUsed: number;
  backtestsUsed: number;
  newsUsed: number;
  aiUsed: number;
  analyticsValidationUsed: number;
  analyticsMarketUsed: number;
  analyticsComparisonUsed: number;
  analyticsReportUsed: number;
}

export interface PlanOffer {
  plan: PaidPlanId;
  label: string;
  priceUsd: number;
  periodDays: number;
}

/** Abonnement d'un compte (projeté depuis les paiements confirmés). */
export interface SubscriptionRecord {
  id: string;
  userId: string;
  plan: PaidPlanId;
  startedAtUtc: string;
  currentPeriodStartUtc: string;
  currentPeriodEndUtc: string;
  lastPaymentId: string | null;
  updatedAtUtc: string;
}

export type SubscriptionPaymentStatus =
  | 'PENDING'
  | 'FINISHED'
  | 'PARTIALLY_PAID'
  | 'FAILED'
  | 'REFUNDED'
  | 'EXPIRED'
  | 'INVOICE_FAILED'
  | 'MISMATCH';

export interface SubscriptionPayment {
  id: string;
  userId: string;
  provider: 'NOWPAYMENTS';
  plan: PaidPlanId;
  amountUsd: number;
  periodDays: number;
  status: SubscriptionPaymentStatus;
  providerStatus: string | null;
  providerInvoiceId: string | null;
  providerPaymentId: string | null;
  invoiceUrl: string | null;
  payCurrency: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
  paidAtUtc: string | null;
  activatedAtUtc: string | null;
  creditedUntilUtc: string | null;
}

export interface SubscriptionView {
  plan: PlanId;
  priceUsd: number;
  periodDays: number;
  plans: PlanOffer[];
  limits: PlanLimits;
  usage: PlanUsage;
  status: SubscriptionStatus;
  active: boolean;
  currentPeriodStartUtc: string | null;
  currentPeriodEndUtc: string | null;
  daysRemaining: number;
  billingConfigured: boolean;
  payments: SubscriptionPayment[];
}

export interface ExchangeConnection {
  id: string;
  userId: string;
  provider: ExchangeProviderId;
  providerName: string;
  label: string;
  maskedAccount: string;
  authMethod: 'API_KEY_READ_ONLY' | 'OAUTH_READ_ONLY';
  scopes: string[];
  ipWhitelist: string | null;
  status: ExchangeConnectionStatus;
  errorMessage: string | null;
  syncedCapitalUsdt: number;
  lastValidatedAtUtc: string | null;
  lastSyncAtUtc: string | null;
  isDemo: boolean;
  assets: Array<{
    asset: string;
    amount: number;
    valueUsdt: number;
    priceTimestampUtc: string;
    /** Part disponible (non bloquée) renvoyée par l'exchange, si fournie. */
    free?: number;
    /** Part bloquée en ordres ou en retrait, si fournie. */
    used?: number;
  }>;
}

export interface WalletConnection {
  id: string;
  userId: string;
  connectorType: 'EVM_INJECTED' | 'WALLETCONNECT_DEMO' | 'WATCH_ONLY' | 'CUSTODY';
  label: string;
  address: string;
  network: string;
  chainId: number;
  /** Référence interne d'un wallet en garde. */
  custodyReference?: string;
  /** Mode du wallet en garde : LEDGER (étape 1, sans blockchain) ou EVM (étape 2, on-chain). */
  custodyMode?: 'LEDGER' | 'EVM';
  /** Dernier bloc scanné pour les dépôts ERC-20 du wallet en garde EVM. */
  custodyLastScannedBlock?: number;
  allowlistedAddresses: Array<{
    address: string;
    network: string;
    label: string;
    addedAtUtc: string;
    unlocksAtUtc: string;
  }>;
  balanceUsdt: number;
  /** Provenance du solde affiché : jamais présenté comme une vérité on-chain. */
  balanceSource?: 'DEMO' | 'USER_ESTIMATE' | 'LEDGER_ESTIMATE' | 'ONCHAIN_VERIFIED';
  balanceSourceDetail?: string;
  balanceUpdatedAtUtc?: string;
  isDemo: boolean;
  connectedAtUtc: string;
}

export type TransferVerificationStatus =
  | 'NOT_REQUIRED'
  | 'PENDING'
  | 'VERIFIED'
  | 'SIMULATED'
  | 'FAILED'
  | 'UNAVAILABLE';

export interface TransferIntent {
  id: string;
  userId: string;
  direction: TransferDirection;
  asset: string;
  network: string;
  fromAddress: string;
  toAddress: string;
  memoTag: string | null;
  memoRequired: boolean;
  grossAmount: number;
  estimatedFee: number;
  netAmount: number;
  feeSource: string;
  feeVersion?: string;
  feeTimestampUtc: string;
  state: TransferState;
  txHash: string | null;
  confirmations: number;
  requiredConfirmations: number;
  isInternalTransfer: boolean;
  isDemo: boolean;
  /**
   * Transfert d'un wallet en garde interne (étape sans blockchain) : aucune
   * transaction on-chain n'est vérifiée ; la confirmation est faite par
   * l'opérateur via la route interne protégée par le secret de scan.
   */
  ledgerOnly?: boolean;
  /** Transfert d'un wallet en garde EVM (étape 2, on-chain). */
  custodyMode?: 'LEDGER' | 'EVM';
  /** Résultat de la vérification serveur de la transaction réelle. */
  verificationStatus?: TransferVerificationStatus;
  verificationProvider?: string | null;
  verificationDetail?: string | null;
  verifiedAtUtc?: string | null;
  receivedAmount?: number | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface LedgerEvent {
  id: string;
  userId: string;
  idempotencyKey: string;
  type: LedgerEventType;
  source: LedgerSource;
  sourceDetail: string;
  proofOrHash: string | null;
  timestampUtc: string;
  asset: string;
  grossAmount: number;
  fee: number;
  netAmount: number;
  status: 'CONFIRMED' | 'PENDING' | 'FAILED' | 'RECONCILED';
  reference: string;
  note: string;
  /** Identifiant de l'écriture annulée par cette écriture compensatoire. */
  reversesEventId?: string | null;
  correctionReason?: string | null;
  isDemo: boolean;
}

export interface RewardRecord {
  id: string;
  userId: string;
  opportunityId: string;
  title: string;
  asset: string;
  grossAmountUsdt: number;
  feeUsdt: number;
  netAmountUsdt: number;
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED';
  proofHashOrUrl: string | null;
  receivedAtUtc: string | null;
  expectedAtUtc: string | null;
  isDemo: boolean;
}

export interface EvidenceSnapshot {
  id: string;
  officialUrl: string;
  sourceName: string;
  capturedAtUtc: string;
  excerpt: string;
  version: number;
  changeDetected: boolean;
  distributionProof: string | null;
}

export interface OpportunityScoreBreakdown {
  /** Version de la grille de score, pour recalculer un classement à l'identique. */
  version?: string;
  total: number; // /100
  eligibility: number; // /25
  noDeposit: number; // /20
  fees: number; // /15
  reliability: number; // /15
  netValue: number; // /10
  effort: number; // /10
  deadline: number; // /5
  /** Règles éliminatoires appliquées et raisons lisibles du score. */
  vetoes?: string[];
  reasons?: string[];
  missing?: string[];
}

export type TrustVerdict = 'VERIFIED' | 'TO_VERIFY' | 'SUSPICIOUS' | 'FAKE' | 'EXPIRED';
export type TrustRuleStatus = 'PASS' | 'FAIL' | 'UNKNOWN';
export type TrustRuleCategory = 'SOURCE' | 'DEADLINE' | 'REWARD' | 'DEPOSIT' | 'MARKET' | 'CONTRACT' | 'SOCIAL';

export interface TrustRuleResult {
  id: string;
  label: string;
  category: TrustRuleCategory;
  status: TrustRuleStatus;
  weight: number;
  critical: boolean;
  detail: string;
  proofUrl: string | null;
}

export interface TrustProof {
  id: string;
  type: 'OFFICIAL_SOURCE' | 'MARKET_DATA' | 'ONCHAIN' | 'SOCIAL_MENTION';
  title: string;
  url: string | null;
  capturedAtUtc: string;
  excerpt: string;
}

export interface SocialSample {
  source: 'BLUESKY' | 'MASTODON' | 'LEMMY';
  author: string;
  url: string;
  createdAtUtc: string;
  text: string;
}

export interface SocialSignal {
  id: string;
  label: string;
  value: string;
  risk: 'LOW' | 'MEDIUM' | 'HIGH';
  detail: string;
}

export interface SocialSourceStatus {
  source: SocialSample['source'];
  ok: boolean;
  count: number;
  error: string | null;
}

export interface SocialTruthReport {
  query: string;
  collectedAtUtc: string;
  sources: SocialSourceStatus[];
  mentions: number;
  uniqueAuthors: number;
  spamRatio: number; // 0..1
  burstRatio: number; // 0..1 (part des mentions dans la dernière heure)
  suspiciousRatio: number; // 0..1
  truthScore: number; // 0..100
  scamRisk: number; // 0..100
  verdict: 'REAL' | 'UNCERTAIN' | 'LIKELY_SCAM';
  signals: SocialSignal[];
  samples: SocialSample[];
}

/** Faits déclarés par la source ou l'import, utilisés par les règles de confiance. */
export interface OpportunityTrustInputs {
  socialQuery?: string;
  market?: {
    liquidityUsd?: number;
    liquidityLocked?: boolean;
    liquidityChange5mPct?: number;
    volume24hUsd?: number;
    sourceName?: string;
    sourceUrl?: string;
  };
  contract?: {
    chain?: string;
    address?: string;
    verified?: boolean;
    mintable?: boolean;
    blacklist?: boolean;
    proxy?: boolean;
    buyTaxPct?: number;
    sellTaxPct?: number;
    top10HoldersPct?: number;
    creatorAgeDays?: number;
    creatorPrevRugCount?: number;
  };
}

export interface OpportunitySimulationProfile {
  aprPct: number; // rendement annualisé simulé, 0..300
  payoutFrequency: 'DAILY' | 'MONTHLY' | 'AT_MATURITY';
  lockDays: number; // 0 = retrait à tout moment
  flexible: boolean;
  capitalProtected: boolean;
}

export interface OpportunityVerification {
  verdict: TrustVerdict;
  trustScore: number; // 0..100
  scamRisk: number; // 0..100
  verifiedAtUtc: string;
  rules: TrustRuleResult[];
  proofs: TrustProof[];
  social: SocialTruthReport | null;
}

export interface Opportunity {
  id: string;
  title: string;
  protocolOrPlatform: string;
  category: 'LEARN_EARN' | 'AIRDROP' | 'BOUNTY' | 'QUEST' | 'STAKING_PROMO' | 'EXCHANGE_EVENT';
  network: string;
  requiresDeposit: boolean;
  minDepositUsdt: number;
  requiresKyc: boolean;
  excludedCountries: string[];
  grossRewardUsdt: number;
  estimatedNetworkFeeUsdt: number;
  estimatedWithdrawFeeUsdt: number;
  estimatedConversionCostUsdt: number;
  netEstimatedUsdt: number;
  effortMinutes: number;
  effortLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  deadlineUtc: string;
  withdrawalConditions: string;
  fullConditions: string;
  steps: string[];
  riskFlags: string[];
  evidence: EvidenceSnapshot;
  isDemo: boolean;
  /** Faits déclarés (marché, contrat, sujet social) pour les règles de confiance. */
  trustInputs?: OpportunityTrustInputs;
  /** Rapport de confiance calculé par le serveur (règles + preuves + score social). */
  verification?: OpportunityVerification;
  /** Profil de rendement déclaré pour la simulation de capital (phase 10). */
  simulation?: OpportunitySimulationProfile;
  /** Route d'exécution réelle (phase 23) : sans route, l'opportunité reste simulée. */
  realExecution?: OpportunityRealExecution;
  // Computed per-user dynamically on server:
  eligibility?: EligibilityStatus;
  eligibilityReason?: string;
  score?: OpportunityScoreBreakdown;
  userAction?: 'FOLLOWING' | 'IGNORED' | 'REPORTED' | null;
}

export interface MissionTask {
  id: string;
  userId: string;
  opportunityId: string;
  title: string;
  protocolOrPlatform: string;
  deadlineUtc: string;
  steps: Array<{
    id: string;
    label: string;
    completed: boolean;
  }>;
  proofNote: string;
  proofUrl: string;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE' | 'CANCELLED';
  reminderEnabled: boolean;
  updatedAtUtc: string;
  isDemo: boolean;
}

export interface NetworkFeeParam {
  id: string;
  network: string;
  asset: string;
  estimatedFeeUsdt: number;
  source: string;
  sourceUrl: string | null;
  version: string;
  updatedAtUtc: string;
  isFallback: boolean;
}

export interface ReconciliationItem {
  id: string;
  label: string;
  status: 'OK' | 'WARNING' | 'GAP';
  internalValue: string;
  externalValue: string;
  detail: string;
}

export interface ReconciliationReport {
  id: string;
  userId: string;
  createdAtUtc: string;
  status: 'OK' | 'PARTIAL' | 'GAP';
  confirmedCapitalUsdt: number;
  ledgerCapitalUsdt: number;
  externalCapitalUsdt: number;
  differenceUsdt: number;
  priceStale: boolean;
  items: ReconciliationItem[];
  isDemo: boolean;
}

export interface PortfolioSummary {
  referenceCurrency: ReferenceCurrency;
  conversionRateFromUsdt: number;
  priceSource: string;
  priceTimestampUtc: string;
  priceStale: boolean;
  initialCapitalUsdt: number;
  initialCapitalProvenance: CapitalProvenance;
  targetCapitalUsdt: number;
  confirmedCapitalUsdt: number;
  confirmedAssetsUsdt: number;
  confirmedRewardsUsdt: number;
  accountableFeesUsdt: number;
  pendingRewardsUsdt: number;
  pendingTransfersNetUsdt: number;
  progressRatio: number; // raw ratio
  progressPercentClamped: number; // 0..100 for bar display
  syncedExchangeCapitalUsdt: number;
  walletCapitalUsdt: number;
  manualCapitalUsdt: number;
  lastExchangeSyncUtc: string | null;
}

export interface MarketCandle {
  timestampUtc: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface MarketAssetData {
  symbol: string; // e.g. 'BTC/USDT'
  name: string;
  coingeckoId: string;
  priceUsdt: number;
  change24hPct: number;
  volume24hUsdt: number;
  high24h: number;
  low24h: number;
  source: string;
  fetchedAtUtc: string;
  isStale: boolean;
  isDemoFallback: boolean;
  candles: MarketCandle[];
  indicators: {
    ema20: number;
    ema50: number;
    ema200: number;
    rsi14: number;
    macd: number;
    macdSignal: number;
    macdHistogram: number;
    atr14: number;
    vwap: number;
    relativeVolume: number;
    support: number;
    resistance: number;
    signals: Array<{
      name: string;
      bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'NEUTRALIZED_STALE';
      explanation: string;
    }>;
  };
}

export interface BacktestRun {
  id: string;
  userId: string;
  strategyName: 'EMA_CROSS_20_50' | 'RSI_MEAN_REVERSION' | 'MACD_MOMENTUM' | 'GRID_RANGE';
  symbol: string;
  timeframe: '1h' | '4h' | '1d';
  periodDays: number;
  virtualCapitalUsdt: number;
  feePct: number;
  slippagePct: number;
  finalEquityUsdt: number;
  netPnlUsdt: number;
  netPnlPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  expectancyUsdt: number;
  winRatePct: number;
  tradesCount: number;
  equityCurve: Array<{ index: number; timestampUtc: string; equity: number }>;
  createdAtUtc: string;
  isSimulationOnly: true;
}

export interface PaperOrder {
  id: string;
  userId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  entryPrice: number;
  feeUsdt: number;
  realizedPnlUsdt: number;
  status: 'FILLED_PAPER' | 'CLOSED_PAPER';
  createdAtUtc: string;
  isSimulationOnly: true;
}

export type BotModelId = 'PRUDENT' | 'BALANCED' | 'AGGRESSIVE' | 'TURTLE' | 'GRID_DCA' | 'SENTINEL';

export type BotStrategyName =
  | 'RSI_MEAN_REVERSION'
  | 'EMA_CROSS_20_50'
  | 'MACD_MOMENTUM'
  | 'DONCHIAN_BREAKOUT'
  | 'GRID_DCA'
  | 'BOLLINGER_PULLBACK';

export interface BotModelSpec {
  id: BotModelId;
  name: string;
  subtitle: string;
  description: string;
  strategyName: BotStrategyName;
  positionPct: number; // part du capital virtuel engagée par position
  stopLossPct: number;
  takeProfitPct: number;
  dailyLossLimitPct: number; // perte journalière maximale avant arrêt des entrées
  maxTradesPerDay: number;
  feePct: number;
  slippagePct: number;
  timeframe: '1h' | '4h' | '1d';
  minTrades: number;
  minProfitFactor: number;
  maxBacktestDrawdownPct: number;
  /** Stop suiveur optionnel, en pourcentage depuis le plus haut atteint depuis l'entrée. */
  trailingStopPct?: number;
  /** Grille DCA optionnelle : nombre maximal d'entrées étagées. */
  dcaLevels?: number;
  /** Grille DCA optionnelle : baisse minimale entre deux entrées, en pourcentage. */
  dcaStepPct?: number;
}

export interface BotBacktest {
  id: string;
  userId: string;
  modelId: BotModelId;
  modelName: string;
  symbol: string;
  timeframe: '1h' | '4h' | '1d';
  periodDays: number;
  virtualCapitalUsdt: number;
  feePct: number;
  slippagePct: number;
  finalEquityUsdt: number;
  netPnlUsdt: number;
  netPnlPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  winRatePct: number;
  tradesCount: number;
  equityCurve: Array<{ index: number; timestampUtc: string; equity: number }>;
  passed: boolean;
  gateReasons: string[];
  createdAtUtc: string;
  isSimulationOnly: true;
}

export interface BotRun {
  id: string;
  userId: string;
  modelId: BotModelId;
  modelName: string;
  symbol: string;
  timeframe: '1h' | '4h' | '1d';
  virtualCapitalUsdt: number;
  cashUsdt: number;
  quantity: number;
  entryPrice: number | null;
  entryFeeUsdt: number;
  lastPriceUsdt: number | null;
  status: 'RUNNING' | 'STOPPED' | 'KILLED';
  stopReason: string | null;
  startedAtUtc: string;
  lastTickAtUtc: string | null;
  dayKey: string;
  tradesToday: number;
  dayRealizedPnlUsdt: number;
  dailyLossHaltedDay: string | null;
  realizedPnlUsdt: number;
  feesPaidUsdt: number;
  peakEquityUsdt: number;
  backtestId: string | null;
  guardrails: {
    positionPct: number;
    stopLossPct: number;
    takeProfitPct: number;
    dailyLossLimitPct: number;
    maxTradesPerDay: number;
  };
  /** Mode d'exécution : papier (simulation) ou réel (ordres automatiques sur l'exchange). */
  executionMode?: 'PAPER' | 'REAL';
  /** Connexion exchange utilisée pour un robot réel. */
  connectionId?: string | null;
  /** Plus haut prix atteint depuis l'entrée (stop suiveur). */
  trailingHighPrice?: number | null;
  /** Nombre d'entrées DCA déjà effectuées dans la position courante. */
  gridEntries?: number;
  /** Dernier prix d'entrée DCA (pour calculer le palier suivant). */
  lastEntryPrice?: number | null;
  isSimulationOnly: boolean;
}

export interface BotTrade {
  id: string;
  userId: string;
  runId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  price: number;
  feeUsdt: number;
  pnlUsdt: number | null;
  reason: string;
  executedAtUtc: string;
  executionMode?: 'PAPER' | 'REAL';
  realOrderId?: string | null;
  exchangeOrderId?: string | null;
  isSimulationOnly: boolean;
}

export interface BotRealAutoInfo {
  available: boolean;
  reason: string | null;
  phrase: string;
  connections: Array<{
    id: string;
    providerName: string;
    maskedAccount: string;
    lastBalanceUsdt: number | null;
  }>;
  autoMandate: RealTradingMandate | null;
}

export interface BotWorkspaceSnapshot {
  models: BotModelSpec[];
  backtests: BotBacktest[];
  runs: BotRun[];
  trades: BotTrade[];
  disclaimer: string;
  isSimulationOnly: boolean;
  realAuto?: BotRealAutoInfo;
}

// ==========================================
// PHASE 12 — PASSAGE AU RÉEL (ordres manuels uniquement)
// ==========================================
export type RealConnectionStatus = 'CONNECTED' | 'REVOKED' | 'ERROR' | 'PERMISSION_MISMATCH';

export interface RealTradingConnection {
  id: string;
  userId: string;
  provider: ExchangeProviderId;
  providerName: string;
  label: string;
  maskedAccount: string;
  scopes: string[];
  ipWhitelist: string | null;
  status: RealConnectionStatus;
  errorMessage: string | null;
  lastValidatedAtUtc: string | null;
  lastBalanceUsdt: number | null;
  createdAtUtc: string;
}

export interface RealTradingMandate {
  id: string;
  userId: string;
  active: boolean;
  armedAtUtc: string;
  expiresAtUtc: string;
  maxOrderUsdt: number;
  maxDailyUsdt: number;
  maxOrdersPerDay: number;
  /** Vrai si le mandat autorise les robots automatiques à passer des ordres réels. */
  autoAllowed?: boolean;
  revokedAtUtc: string | null;
  revokeReason: string | null;
}

export type RealOrderStatus =
  | 'PENDING'
  | 'SUBMITTED'
  | 'PARTIALLY_FILLED'
  | 'FILLED'
  | 'CANCELED'
  | 'REJECTED'
  | 'FAILED';

export interface RealOrder {
  id: string;
  userId: string;
  connectionId: string;
  provider: ExchangeProviderId;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'MARKET' | 'LIMIT';
  amountUsdt: number;
  baseQuantity: number;
  limitPrice: number | null;
  status: RealOrderStatus;
  exchangeOrderId: string | null;
  filledQuantity: number;
  averagePrice: number | null;
  feeUsdt: number | null;
  idempotencyKey: string;
  errorMessage: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
  /** Origine de l'ordre : manuel, robot automatique ou agent de capital réel. */
  source?: 'MANUAL' | 'BOT_AUTO' | 'CAPITAL_AGENT';
  /** Robot à l'origine de l'ordre (source BOT_AUTO). */
  runId?: string | null;
  /** Position de capital réel à l'origine de l'ordre (source CAPITAL_AGENT). */
  capitalPositionId?: string | null;
  isReal: true;
}

export interface RealTradingSnapshot {
  enabled: boolean;
  disabledReason: string | null;
  subscriptionActive?: boolean;
  limits: {
    maxOrderUsdt: number;
    maxDailyUsdt: number;
    maxOrdersPerDay: number;
    mandateHours: number;
  };
  connections: RealTradingConnection[];
  mandate: RealTradingMandate | null;
  orders: RealOrder[];
  phrases: { connect: string; arm: string; order: string; auto: string };
  disclaimer: string;
}

// ==========================================
// PHASE 24 — BACK-OFFICE ADMINISTRATEUR (V1)
// ==========================================
export type AdminRole = 'SUPER_ADMIN' | 'BUSINESS' | 'SUPPORT' | 'TECHNICAL' | 'AUDITOR';

export type AdminPermission =
  | 'dashboard.view'
  | 'users.view'
  | 'users.act'
  | 'subscriptions.view'
  | 'subscriptions.grant'
  | 'payments.view'
  | 'services.view'
  | 'audit.view'
  | 'admins.manage';

export interface AdminUserRecord {
  id: string;
  email: string;
  displayName: string;
  role: AdminRole;
  active: boolean;
  createdAtUtc: string;
  updatedAtUtc: string;
  lastLoginAtUtc: string | null;
  mfaEnabled?: boolean;
}

export interface AdminSessionRecord {
  id: string;
  adminId: string;
  tokenHash: string;
  expiresAtUtc: string;
  createdAtUtc: string;
  lastActiveAtUtc: string;
  userAgent: string;
}

export interface AdminAuditEvent {
  id: string;
  actorAdminId: string;
  actorEmailMasked: string;
  action: string;
  objectType: string;
  objectId: string | null;
  reason: string;
  result: 'SUCCESS' | 'REJECTED' | 'ERROR';
  reference: string | null;
  createdAtUtc: string;
}

export interface PlanGrantRecord {
  id: string;
  userId: string;
  plan: PaidPlanId;
  startUtc: string;
  endUtc: string;
  reason: string;
  grantedByAdminId: string;
  grantedByEmailMasked: string;
  createdAtUtc: string;
  revokedAtUtc: string | null;
  revokeReason: string | null;
}

export interface AdminMe {
  admin: AdminUserRecord;
  permissions: AdminPermission[];
}

export interface AdminMrrPoint {
  month: string; // YYYY-MM
  mrrUsd: number;
}

export interface AdminDashboardData {
  generatedAtUtc: string;
  periodMonths: number;
  currency: 'USD';
  timezone: 'UTC';
  mrrUsd: number;
  activePaidSubscribers: number;
  registeredUsers: number;
  demoAccounts: number;
  paidConversionPct: number | null;
  mrrSeries: AdminMrrPoint[];
  recentEvents: AdminAuditEvent[];
  notes: string[];
}

export interface AdminUserRow {
  id: string;
  email: string;
  displayName: string;
  isDemo: boolean;
  emailVerified: boolean;
  plan: PlanId;
  subscriptionStatus: SubscriptionStatus;
  suspended: boolean;
  suspensionReason: string | null;
  createdAtUtc: string;
  currentPeriodEndUtc: string | null;
  lastActiveAtUtc: string | null;
}

export interface AdminUserDetail {
  user: UserProfile;
  plan: PlanId;
  subscription: SubscriptionRecord | null;
  subscriptionStatus: SubscriptionStatus;
  suspended: boolean;
  suspensionReason: string | null;
  suspendedAtUtc: string | null;
  payments: SubscriptionPayment[];
  grants: PlanGrantRecord[];
  activeGrant: PlanGrantRecord | null;
  usage: PlanUsage;
  limits: PlanLimits;
  auditEvents: AuditEvent[];
}

export interface AdminSubscriptionsData {
  generatedAtUtc: string;
  periodDays: number;
  plans: AdminPlanCatalogItem[];
  rows: Array<{
    userId: string;
    email: string;
    isDemo: boolean;
    plan: PaidPlanId;
    effectivePlan: PlanId;
    status: SubscriptionStatus;
    currentPeriodStartUtc: string;
    currentPeriodEndUtc: string;
    lastPaymentId: string | null;
    lastPaymentStatus: string | null;
    renewalCount: number;
    updatedAtUtc: string;
  }>;
  grants: Array<PlanGrantRecord & { userEmail: string }>;
  total: number;
  notes: string[];
}

export interface AdminPaymentRow {
  payment: SubscriptionPayment;
  userEmail: string;
  expectedAmountUsd: number;
  anomaly: string | null;
  activation: 'ACTIVATED' | 'NOT_ACTIVATED';
}

export interface AdminPaymentsReport {
  confirmedUsd: number;
  confirmedCount: number;
  pendingUsd: number;
  pendingCount: number;
  refundedUsd: number;
  refundedCount: number;
  mismatchCount: number;
  failedCount: number;
  byPayCurrency: Array<{ currency: string; count: number; amountUsd: number }>;
}

export interface AdminPaymentsData {
  generatedAtUtc: string;
  rows: AdminPaymentRow[];
  total: number;
  page: number;
  pageSize: number;
  report: AdminPaymentsReport;
  notes: string[];
}

export interface AdminServiceItem {
  id: string;
  name: string;
  category: string;
  status: 'UP' | 'DOWN' | 'DEGRADED' | 'NOT_CONFIGURED' | 'UNKNOWN';
  lastCheckedAtUtc: string | null;
  detail: string;
  reference: string | null;
}

export interface AdminJobRow {
  id: string;
  name: string;
  lastRunAtUtc: string;
  durationMs: number;
  status: string;
  failures: number;
  nextDueAtUtc: string | null;
}

export interface AdminServicesData {
  generatedAtUtc: string;
  services: AdminServiceItem[];
  jobs: AdminJobRow[];
  notes: string[];
}

export interface AdminAuditList {
  events: AdminAuditEvent[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminAnalyticsRunRow {
  id: string;
  userId: string;
  kind: AnalyticsRunKind;
  title: string;
  symbol: string | null;
  timeframe: string | null;
  engineVersion: string;
  flags: string[];
  createdAtUtc: string;
  isSimulationOnly: boolean;
}

export interface AdminAnalyticsRunsList {
  runs: AdminAnalyticsRunRow[];
  total: number;
  note: string;
}

export interface AdminPlanCatalogItem {
  plan: PlanId;
  label: string;
  priceUsd: number;
  periodDays: number;
  limits: PlanLimits;
  version: string;
}

export interface AdminSettingsData {
  admins: AdminUserRecord[];
  roles: AdminRole[];
  permissions: AdminPermission[];
  matrix: Record<AdminRole, AdminPermission[]>;
  plans: AdminPlanCatalogItem[];
  notes: string[];
}

export interface AlertItem {
  id: string;
  userId: string;
  type:
    | 'NEW_OPPORTUNITY'
    | 'ELIGIBILITY_CHANGE'
    | 'DEADLINE_SOON'
    | 'REWARD_RECEIVED'
    | 'SYNC_FAILED'
    | 'DAILY_SUMMARY'
    | 'CAPITAL_EVENT'
    | 'BOT_EVENT'
    | 'REAL_TRADING_EVENT';
  title: string;
  message: string;
  severity: 'INFO' | 'WARNING' | 'ERROR' | 'CONFIRMED';
  read: boolean;
  createdAtUtc: string;
  isDemo: boolean;
}

export interface JobRunReport {
  id: string;
  /** Renseigné pour un scan déclenché par un utilisateur ; absent pour un rapport système. */
  userId?: string;
  jobName: string;
  startedAtUtc: string;
  finishedAtUtc: string;
  durationMs: number;
  status: 'SUCCESS' | 'PARTIAL' | 'FAILED';
  sourcesSucceeded: string[];
  sourcesFailed: Array<{ source: string; error: string }>;
  opportunitiesVerifiedCount: number;
  summaryText: string;
  isDemo: boolean;
}

export interface CapitalPlan {
  id: string;
  userId: string;
  initialCapitalUsdt: number;
  targetMonthlyIncomeUsdt: number;
  horizonMonths: number;
  reservePct: number; // part du capital jamais placée, 0..90
  maxPerOpportunityPct: number; // plafond par opportunité, 1..100
  stopLossPct: number; // seuil de perte déclenchant la sortie, 0.5..90
  createdAtUtc: string;
  updatedAtUtc: string;
  isSimulationOnly: true;
}

export interface CapitalAllocation {
  opportunityId: string;
  title: string;
  platform: string;
  aprPct: number;
  amountUsdt: number;
  weightPct: number; // part du capital initial
  expectedMonthlyUsdt: number;
  lockDays: number;
  flexible: boolean;
  trustScore: number;
  scamRisk: number;
}

export interface CapitalProjection {
  generatedAtUtc: string;
  initialCapitalUsdt: number;
  reservePct: number;
  reserveUsdt: number;
  unallocatedUsdt: number;
  investableUsdt: number;
  allocations: CapitalAllocation[];
  weightedAprPct: number;
  expectedMonthlyIncomeUsdt: number;
  lowMonthlyIncomeUsdt: number; // scénario prudent : 50 % du rendement attendu
  highMonthlyIncomeUsdt: number; // scénario favorable : 120 % du rendement attendu
  targetMonthlyIncomeUsdt: number;
  monthlyGapUsdt: number;
  requiredCapitalUsdt: number | null;
  coveragePct: number;
  status: 'TARGET_REACHED' | 'PARTIAL' | 'NOT_FUNDABLE';
  notes: string[];
  isSimulationOnly: true;
}

export interface SimulatedPosition {
  id: string;
  userId: string;
  opportunityId: string;
  title: string;
  platform: string;
  principalUsdt: number;
  aprPct: number;
  lockDays: number;
  flexible: boolean;
  status: 'ACTIVE' | 'MATURED' | 'STOPPED';
  startedAtUtc: string;
  lastAccrualAtUtc: string;
  accruedUsdt: number;
  exitValueUsdt: number | null;
  exitedAtUtc: string | null;
  exitReason: string | null;
  isSimulationOnly: true;
}

export interface CapitalSimulationSummary {
  plan: CapitalPlan | null;
  projection: CapitalProjection | null;
  positions: SimulatedPosition[];
  totalPrincipalUsdt: number;
  totalAccruedUsdt: number;
  totalValueUsdt: number;
  disclaimer: string;
  isSimulationOnly: true;
}

// ==========================================
// PHASE 23 — CAPITAL RÉEL DÉLÉGUÉ (agent)
// ==========================================
export interface OpportunityRealExecution {
  /** Seule route réelle implémentée : ordre au marché sur une connexion exchange réelle. */
  venue: 'EXCHANGE_SPOT';
  /** Marché de la connexion exchange (format BASE/QUOTE, ex. ETH/USDT). */
  symbol: string;
}

export interface CapitalPreferences {
  /** Liste vide = toutes les catégories. */
  categories: Opportunity['category'][];
  /** Liste vide = tous les réseaux. */
  networks: string[];
  excludedPlatforms: string[];
  minTrustScore: number; // 0..100
  minAprPct: number; // 0..300
  maxLockDays: number; // 0..3650
  flexibleOnly: boolean;
  autoRebalance: boolean;
}

export type RealCapitalAgentStatus = 'DRAFT' | 'ACTIVE' | 'STOPPED';

export interface RealCapitalAgent {
  id: string;
  userId: string;
  status: RealCapitalAgentStatus;
  connectionId: string;
  providerName: string;
  capitalUsdt: number;
  preferences: CapitalPreferences;
  startedAtUtc: string | null;
  stoppedAtUtc: string | null;
  lastTickAtUtc: string | null;
  lastTickSummary: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export type RealCapitalPositionStatus = 'OPEN' | 'EXITING' | 'CLOSED' | 'FAILED';

export interface RealCapitalPosition {
  id: string;
  userId: string;
  agentId: string;
  opportunityId: string;
  title: string;
  platform: string;
  category: Opportunity['category'];
  network: string;
  symbol: string;
  connectionId: string;
  provider: ExchangeProviderId;
  allocatedUsdt: number;
  quantity: number;
  entryPrice: number;
  lastPrice: number;
  lastPriceAtUtc: string;
  status: RealCapitalPositionStatus;
  openedAtUtc: string;
  closedAtUtc: string | null;
  exitReason: string | null;
  exitProceedsUsdt: number | null;
  realizedPnlUsdt: number | null;
  openOrderId: string | null;
  closeOrderId: string | null;
  trustScoreAtEntry: number;
  aprPct: number;
  lastError: string | null;
  isSimulationOnly: false;
}

export interface RealCapitalSnapshot {
  enabled: boolean;
  disabledReason: string | null;
  plan: PlanId;
  limits: { realCapitalMaxUsdt: number; maxPositions: number };
  agent: RealCapitalAgent | null;
  positions: RealCapitalPosition[];
  eligibleCount: number;
  preferences: CapitalPreferences;
  monthlyIncomeProjectionUsdt: number;
  totalInvestedUsdt: number;
  totalValueUsdt: number;
  unrealizedPnlUsdt: number;
  realizedPnlUsdt: number;
  connections: Array<{
    id: string;
    providerName: string;
    maskedAccount: string;
    status: RealConnectionStatus;
    lastBalanceUsdt: number | null;
  }>;
  mandate: RealTradingMandate | null;
  autoMandateValid: boolean;
  phrases: { start: string };
  disclaimer: string;
}

export interface AuditEvent {
  id: string;
  userId: string;
  actorMasked: string;
  action: string;
  result: 'SUCCESS' | 'REJECTED' | 'ERROR';
  detail: string;
  timestampUtc: string;
}

export interface RiskScanResult {
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  findings: Array<{
    code: string;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    title: string;
    detail: string;
  }>;
  disclaimer: string;
  analyzedAtUtc: string;
}
