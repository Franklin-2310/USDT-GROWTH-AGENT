import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import {
  appendAuditEvent,
  closeStore,
  initStore,
  saveStore,
  storageDriver,
  store,
  type EmailChangeRequest,
  type StoredAdminUser,
  type StoredExchange,
  type StoredSession,
  type StoredUser,
} from './server/store.ts';
import { databaseConfigured, getLastDatabaseError, pingDatabase } from './server/db.ts';
import {
  AUTH_FAILURE_THRESHOLD,
  acquireLock,
  checkRateLimit,
  clearAuthFailures,
  consumeTotpStep,
  getLastRedisError,
  getLockout,
  pingRedis,
  rateLimitDriver,
  recordAuthFailure,
  redisConfigured,
  releaseLock,
} from './server/redis.ts';
import { runOpportunityScan } from './server/scanner.ts';
import { isProviderSupported, syncExchangeBalances, validateReadOnlyExchange } from './server/exchangeSync.ts';
import {
  applyFeeParamUpdate,
  ensureNetworkFeeParams,
  getNetworkFeeParam,
  listNetworkFeeParams,
  networkCatalogWithFees,
  validateFeeParamUpdate,
} from './server/networkParams.ts';
import { verifyOnChainTransfer } from './server/onchainVerify.ts';
import {
  CustodyEvmError,
  createCustodyEvmKey,
  decryptCustodyEvmKey,
  fetchErc20Deposits,
  getCustodyEvmNetwork,
  getCustodyEvmToken,
  getCustodyRpcUrl,
  getEvmBlockNumber,
  getEvmNativeBalance,
  getEvmTokenBalance,
  sendErc20Transfer,
  tokenAmountToUnits,
  unitsToTokenAmount,
} from './server/custodyEvm.ts';
import { buildReconciliationReport } from './server/reconciliation.ts';
import { ingestOpportunities } from './server/opportunityIngest.ts';
import { buildVerification } from './server/trust.ts';
import { collectSocialTruth } from './server/socialCollect.ts';
import { fetchKlines } from './server/marketData.ts';
import {
  BOT_DISCLAIMER,
  BOT_MODEL_LIST,
  botModelById,
  runBotBacktest,
  stopBotRun,
  tickBotRun,
} from './server/botEngine.ts';
import {
  closeRealBotPosition,
  tickBotWithRealOrders,
  type AutoOrderDraft,
  type AutoRealContext,
  type AutoTickOutcome,
  type ClosePositionOutcome,
} from './server/autoBot.ts';
import {
  cancelRealOrderWithClient,
  createRealExchangeClient,
  evaluateRealOrderGuardrails,
  executeRealOrder,
  getRealTradingConfig,
  REAL_DISCLAIMER,
  REAL_PHRASES,
  realTradingDisabledReason,
  sanitizeRealError,
  validateMandateLimits,
  validateRealOrderInput,
  type CcxtRealClient,
} from './server/realTrading.ts';
import {
  accruePosition,
  applyShockGuardrail,
  CAPITAL_DISCLAIMER,
  checkTrustGuardrail,
  computeCapitalProjection,
  previewPosition,
  summarizePositions,
  validateCapitalPlanInput,
} from './server/capitalSim.ts';
import {
  computeRealAllocations,
  DEFAULT_CAPITAL_PREFERENCES,
  evaluateRealPositionExit,
  markRealPosition,
  REAL_CAPITAL_DISCLAIMER,
  REAL_CAPITAL_PHRASES,
  realCapitalDisabledReason,
  realCapitalFlagEnabled,
  realPositionMarketValueUsdt,
  realPositionStopLossTriggered,
  realPositionUnrealizedPnlUsdt,
  selectRealCapitalCandidates,
  validateCapitalPreferences,
} from './server/capitalAgent.ts';
import {
  isValidTelegramChatId,
  sendTelegramMessage,
  telegramConfigured,
} from './server/telegram.ts';
import {
  assertProductionSecrets,
  auditSecrets,
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  secretEnvelopeAad,
  generateSessionToken,
  generateSixDigitCode,
  generateTotpCode,
  generateTotpSecret,
  generateUrlToken,
  generateBackupCodes,
  hashBackupCode,
  hashPassword,
  hashSessionToken,
  isBackupCodeFormat,
  matchTotpStep,
  sessionExpiryFromNow,
  warnIfEphemeralSecrets,
  maskEmail,
  maskKeyId,
  sha256Hex,
  verifyPassword,
  verifyTotpCode,
} from './server/crypto.ts';
import { PASSWORD_POLICY_TEXT, validatePassword } from './server/authPolicy.ts';
import { logError } from './server/logSafety.ts';
import {
  getMetricsSnapshot,
  logEvent,
  recordRequestFailure,
  recordScanFailure,
  pseudonymizeUserId,
  requestTelemetry,
  setOpsAlertSender,
} from './server/telemetry.ts';
import {
  getMailProviderName,
  isMailProviderConfigured,
  sendEmailChangeCodeEmail,
  sendPasswordResetEmail,
  sendSecurityAlertEmail,
  sendVerificationEmail,
} from './server/mailer.ts';
import { OutboundLimitError } from './server/outbound.ts';
import {
  analyzeRiskAndScam,
  computeOpportunityScore,
  computePortfolioSummary,
  evaluateEligibility,
  getMarketPricesSnapshot,
  getMarketScannerData,
  runChronologicalBacktest,
  SUPPORTED_NETWORKS,
  validateTransferParams,
} from './server/engines.ts';
import {
  buildDegradedAnswer,
  isAssistantConfigured,
  isGeminiConfigured,
  runResearchAssistant,
} from './server/gemini.ts';
import { getAiProviderStatus } from './server/aiProviders.ts';
import { collectNews, getNewsProviderStatus, isNewsConfigured } from './server/news.ts';
import {
  applyNowpaymentsIpn,
  BillingError,
  createNowpaymentsInvoice,
  getBillingConfig,
  getSubscriptionView,
  isSubscriptionActive,
  verifyNowpaymentsSignature,
} from './server/billing.ts';
import {
  consumeDailyCounter,
  getDailyCounter,
  getEffectivePlan,
  getPlanLabel,
  getPlanLimits,
  getPlanRealTradingConfig,
  getPlanUsage,
  utcDayKey,
} from './server/plans.ts';
import {
  AnalyticsInputError,
  ANALYTICS_DISCLAIMER,
  getAnalyticsRunForUser,
  listAnalyticsRunsForUser,
  runMarketResearchAgent,
  runModelComparisonAgent,
  runReportAgent,
  runValidationAgent,
} from './server/analytics.ts';
import {
  AnalyticsServiceError,
  analyticsCircuitOpenUntilUtc,
  analyticsDisabledReason,
  getAnalyticsConfig,
} from './server/analyticsClient.ts';
import {
  ADMIN_PERMISSIONS,
  ADMIN_ROLE_LABELS,
  ADMIN_ROLES,
  ROLE_PERMISSIONS,
  activeGrantFor,
  adminPermissionsFor,
  buildCsv,
  buildPlanCatalog,
  buildSubscriptionsData,
  computeAdminDashboard,
  filterAdminPayments,
  filterAdminUsers,
  hasAdminPermission,
  listAdminAuditEvents,
  normalizeAdminRole,
  validateAdminEmail,
  validateAdminReason,
  validatePlanGrantInput,
} from './server/admin.ts';
import type {
  AdminAuditEvent,
  AdminMe,
  AdminPermission,
  AdminServiceItem,
  AdminSettingsData,
  BotRealAutoInfo,
  BotRun,
  BotTrade,
  BotWorkspaceSnapshot,
  CapitalSimulationSummary,
  ExchangeConnection,
  ExchangeProviderId,
  LedgerEvent,
  MarketCandle,
  MissionTask,
  Opportunity,
  PaperOrder,
  PlanGrantRecord,
  RealCapitalAgent,
  RealCapitalPosition,
  RealCapitalSnapshot,
  RealOrder,
  RealTradingMandate,
  RealTradingSnapshot,
  RewardRecord,
  TransferIntent,
  UserProfile,
  WalletConnection,
} from './src/types/domain.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Quotas par compte (phase 4.4). Ils bornent l'abus d'un compte authentifié.
const JSON_BODY_LIMIT = '100kb';

const app = express();
const SESSION_COOKIE_NAME = 'uga_session';

function getAppBaseUrl(req: Request): string {
  const envUrl = process.env.APP_URL;
  if (envUrl && envUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/$/, '');
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || `localhost:${PORT}`).split(',')[0].trim();
  return `${proto}://${host}`;
}

// `req.secure` est la seule source utilisée : il applique le réglage
// `app.set('trust proxy', 1)`, donc seul le pair immédiat (le proxy Render) peut
// annoncer HTTPS. Un client qui forge `x-forwarded-proto` n'obtient un
// traitement HTTPS que pour sa propre requête, jamais pour celle d'un autre.
// HSTS et cookie `Secure` ne sont donc émis que si la requête est réputée HTTPS.
function isSecureRequest(req: Request): boolean {
  return req.secure;
}

// Empreinte factice : elle force un vrai calcul scrypt quand l'adresse est
// inconnue. Le temps de réponse ne distingue alors plus un compte existant
// d'un compte inexistant (anti-énumération par chronométrage).
const DUMMY_PASSWORD_HASH = hashPassword('timing-equalizer-not-a-real-password');

function todayStartUtc(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

// Quota de scans par compte et par jour (UTC), selon le plan actif.
function checkDailyScanQuota(user: StoredUser): {
  allowed: boolean;
  used: number;
  limit: number;
  retryAfterSec: number;
} {
  const start = todayStartUtc();
  const limit = getPlanLimits(getEffectivePlan(user.id)).scansPerDay;
  const used = store.reports.filter(
    (r) => r.userId === user.id && new Date(r.finishedAtUtc).getTime() >= start.getTime()
  ).length;
  const nextDay = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return {
    allowed: used < limit,
    used,
    limit,
    retryAfterSec: Math.max(1, Math.ceil((nextDay.getTime() - Date.now()) / 1000)),
  };
}

// Quota de backtests par compte et par jour (UTC), selon le plan actif.
function checkDailyBacktestQuota(user: StoredUser): {
  allowed: boolean;
  used: number;
  limit: number;
  retryAfterSec: number;
} {
  const start = todayStartUtc();
  const limit = getPlanLimits(getEffectivePlan(user.id)).backtestsPerDay;
  const used = store.botBacktests.filter(
    (b) => b.userId === user.id && new Date(b.createdAtUtc).getTime() >= start.getTime()
  ).length;
  const nextDay = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return {
    allowed: used < limit,
    used,
    limit,
    retryAfterSec: Math.max(1, Math.ceil((nextDay.getTime() - Date.now()) / 1000)),
  };
}

/** Configuration trading réel bornée par le plan du compte. */
function realConfigFor(user: StoredUser) {
  return getPlanRealTradingConfig(getEffectivePlan(user.id));
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = 60 * 60 * 24 * 7;
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isSecureRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function extractSessionCookie(req: Request): string | null {
  const rawCookie = req.headers.cookie;
  if (!rawCookie) return null;
  for (const part of rawCookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function timingSafeHexEqual(hexA: string, hexB: string): boolean {
  const a = Buffer.from(hexA, 'hex');
  const b = Buffer.from(hexB, 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function getSecurityReadiness() {
  const secrets = auditSecrets();
  return {
    persistentSessionSecret: secrets.find((s) => s.name === 'SESSION_SECRET')?.ok ?? false,
    persistentEnvelopeKey: secrets.find((s) => s.name === 'ENVELOPE_MASTER_KEY')?.ok ?? false,
    mailProvider: getMailProviderName(),
    mailConfigured: isMailProviderConfigured(),
    storageDriver: storageDriver(),
    databaseConfigured: databaseConfigured(),
    rateLimitDriver: rateLimitDriver(),
    telegramConfigured: telegramConfigured(),
    scanTriggerConfigured: Boolean(process.env.SCAN_TRIGGER_SECRET?.trim()),
    geminiConfigured: isGeminiConfigured(),
    assistantConfigured: isAssistantConfigured(),
    aiProviders: getAiProviderStatus(),
    newsConfigured: isNewsConfigured(),
    newsProviders: getNewsProviderStatus(),
  };
}

app.set('trust proxy', 1);
app.disable('x-powered-by');
// En-têtes de sécurité (phase 4.4).
// CSP stricte en production : aucun script inline, aucun eval. En
// développement, Vite injecte du code inline et un WebSocket HMR : la CSP y
// serait immédiatement violée, elle est donc désactivée dans ce seul cas.
app.use(
  helmet({
    contentSecurityPolicy: IS_PROD
      ? {
          useDefaults: false,
          directives: {
            defaultSrc: ["'self'"],
            baseUri: ["'self'"],
            objectSrc: ["'none'"],
            frameAncestors: ["'none'"],
            formAction: ["'self'"],
            scriptSrc: ["'self'"],
            // Tailwind et React posent des attributs `style` : `unsafe-inline`
            // est requis sur les styles, jamais sur les scripts.
            styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
            fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
            imgSrc: ["'self'", 'data:', 'blob:'],
            connectSrc: ["'self'"],
            manifestSrc: ["'self'"],
            workerSrc: ["'self'"],
          },
        }
      : false,
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    frameguard: { action: 'deny' },
    // HSTS posé plus bas, uniquement quand le proxy annonce bien HTTPS.
    hsts: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    // `x-powered-by` est déjà retiré par `app.disable`.
    xPoweredBy: false,
  })
);
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // HSTS seulement derrière un proxy de confiance qui annonce HTTPS ; jamais
  // sur une réponse servie en clair (sinon le navigateur garde la consigne).
  if (isSecureRequest(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
app.use(
  express.json({
    limit: JSON_BODY_LIMIT,
    // Conserve le corps brut pour vérifier la signature HMAC du webhook NOWPayments.
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
    },
  })
);

// Phase 6 : identifiant de requête, latence, journal JSON et métriques.
app.use(requestTelemetry);

// Rate limiting des routes d'authentification.
// Compteur distribué via Upstash ; repli mémoire si non configuré ou en erreur.
async function rateLimitAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const result = await checkRateLimit(`auth:${req.ip || 'unknown'}`, 25, 60);
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.status(429).json({ error: 'Trop de tentatives. Réessayez dans une minute.' });
    return;
  }
  next();
}

interface AuthedRequest extends Request {
  user?: StoredUser;
  sessionId?: string;
}

function sanitizeUser(u: StoredUser): UserProfile {
  // Champs serveur uniquement : jamais renvoyés au client, même chiffrés
  // (le cryptogramme Telegram et les codes de secours n'ont aucune utilité
  // côté navigateur).
  const {
    passwordHash: _p,
    mfaSecret: _m,
    mfaBackupCodes: _b,
    telegramChatIdEncrypted: _t,
    emailDeliveryBlocked: _e,
    emailDeliveryBlockedReason: _r,
    emailDeliveryBlockedAtUtc: _a,
    ...profile
  } = u;
  return profile;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function stripExchangeSecret(ex: StoredExchange): ExchangeConnection {
  const { encryptedCredentialsRef: _s, ...safe } = ex;
  return safe;
}

// Les enveloppes v1 (sans AAD) écrites avant la phase 4.5 restent lisibles ;
// les nouvelles sont liées au compte et au champ `telegram:chat_id`.
function decryptTelegramChatId(user: StoredUser): string | null {
  if (!user.telegramChatIdEncrypted) return null;
  return decryptSecretEnvelope(
    user.telegramChatIdEncrypted,
    secretEnvelopeAad(user.id, 'telegram:chat_id')
  );
}

/**
 * Crée une session révocable : le client reçoit un jeton opaque, la base
 * conserve uniquement son empreinte HMAC et une date d'expiration.
 */
function createSession(req: Request, userId: string): { session: StoredSession; token: string } {
  const now = new Date().toISOString();
  const token = generateSessionToken();
  const session: StoredSession = {
    id: `ses-${crypto.randomUUID()}`,
    userId,
    tokenHash: hashSessionToken(token),
    expiresAtUtc: sessionExpiryFromNow(),
    userAgent: String(req.headers['user-agent'] || 'Navigateur Web').slice(0, 120),
    createdAtUtc: now,
    lastActiveAtUtc: now,
    isCurrent: true,
  };
  store.sessions.push(session);
  return { session, token };
}

/** Vue publique d'une session : jamais l'empreinte du jeton. */
function publicSessionView(session: StoredSession, currentSessionId?: string) {
  return {
    id: session.id,
    userAgent: session.userAgent,
    createdAtUtc: session.createdAtUtc,
    lastActiveAtUtc: session.lastActiveAtUtc,
    expiresAtUtc: session.expiresAtUtc,
    isCurrent: session.id === currentSessionId,
  };
}

/**
 * Exige une adresse e-mail confirmée. Branché sur les routes qui manipulent
 * des identifiants exchange : une adresse non vérifiée ne peut pas en
 * enregistrer ni en piloter.
 */
function requireVerifiedEmail(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }
  if (!req.user.emailVerified) {
    res.status(403).json({
      error: 'Confirmez votre adresse e-mail avant de connecter ou piloter un exchange.',
      code: 'EMAIL_NOT_VERIFIED',
    });
    return;
  }
  next();
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const bearerToken = header && header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : null;
  const cookieToken = !bearerToken ? extractSessionCookie(req) : null;
  const token = bearerToken || cookieToken;
  if (!token) {
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }

  // CSRF check when session is authenticated via cookie on state-changing requests
  if (cookieToken && !bearerToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const hasCustomHeader = req.headers['x-requested-with'] === 'XMLHttpRequest';
    const origin = req.headers.origin;
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    let originOk = true;
    if (origin && expectedHost) {
      try {
        originOk = new URL(origin).host === expectedHost;
      } catch {
        originOk = false;
      }
    }
    // Contrat CSRF documenté dans README.md : une session par cookie exige
    // l'en-tête `X-Requested-With: XMLHttpRequest` et une `Origin` identique à
    // l'hôte. Une session par `Authorization: Bearer` en est dispensée (un
    // autre site ne peut pas poser cet en-tête sans préflight CORS).
    if (!hasCustomHeader || !originOk) {
      res.status(403).json({
        code: 'CSRF_REQUIRED',
        error: 'Protection CSRF : en-tête de sécurité requis.',
      });
      return;
    }
  }

  // Le jeton est opaque : seule son empreinte est comparée à la base.
  const session = store.sessions.find((s) => s.tokenHash === hashSessionToken(token));
  if (!session) {
    res.status(401).json({ error: 'Session expirée ou révoquée.' });
    return;
  }
  if (new Date(session.expiresAtUtc).getTime() <= Date.now()) {
    store.sessions = store.sessions.filter((s) => s.id !== session.id);
    saveStore();
    res.status(401).json({ error: 'Session expirée.' });
    return;
  }
  const user = store.users.find((u) => u.id === session.userId);
  if (!user) {
    res.status(401).json({ error: 'Compte introuvable.' });
    return;
  }
  if (user.suspendedAtUtc) {
    store.sessions = store.sessions.filter((s) => s.userId !== user.id);
    saveStore();
    res.status(403).json({ code: 'ACCOUNT_SUSPENDED', error: 'Compte suspendu. Contactez le support.' });
    return;
  }
  session.lastActiveAtUtc = new Date().toISOString();
  req.user = user;
  req.sessionId = session.id;
  next();
}

// ==========================================
// AUTHENTICATION, EMAIL VERIFICATION & SESSIONS
// ==========================================
async function issueEmailVerificationForUser(req: Request, user: StoredUser) {
  const now = new Date();
  const code = generateSixDigitCode();
  const urlToken = generateUrlToken();

  // Invalidate prior unused verification tokens for this user
  store.emailVerificationTokens = store.emailVerificationTokens.filter(
    (t) => t.userId !== user.id || t.usedAtUtc !== null
  );

  store.emailVerificationTokens.push({
    id: `ev-${crypto.randomUUID()}`,
    userId: user.id,
    codeHash: sha256Hex(code),
    tokenHash: sha256Hex(urlToken),
    expiresAtUtc: new Date(now.getTime() + 15 * 60_000).toISOString(),
    usedAtUtc: null,
    attempts: 0,
    createdAtUtc: now.toISOString(),
  });

  const verifyUrl = `${getAppBaseUrl(req)}/?verifyToken=${encodeURIComponent(urlToken)}`;
  return sendVerificationEmail({
    to: user.email,
    displayName: user.displayName,
    code,
    verifyUrl,
    language: user.language,
  });
}

app.get('/api/v1/health', (_req: Request, res: Response) => {
  res.json({ ok: true, securityStatus: getSecurityReadiness() });
});

// Sonde de vie : le processus répond.
app.get('/healthz', (_req: Request, res: Response) => {
  res.json({ ok: true, uptimeSec: Math.round(process.uptime()) });
});

// Sonde de disponibilité : dépendances réellement joignables.
app.get('/readyz', async (_req: Request, res: Response) => {
  const databaseOk = databaseConfigured() ? await pingDatabase() : false;
  const redisOk = redisConfigured() ? await pingRedis() : false;
  const ready = databaseOk && (redisConfigured() ? redisOk : true);
  res.status(ready ? 200 : 503).json({
    ready,
    database: databaseConfigured() ? (databaseOk ? 'up' : 'down') : 'not_configured',
    databaseError: databaseOk ? undefined : getLastDatabaseError() ?? undefined,
    rateLimit: redisConfigured() ? (redisOk ? 'upstash' : 'degraded') : 'memory',
    rateLimitError: redisOk ? undefined : getLastRedisError() ?? undefined,
  });
});

/**
 * Métriques d'exploitation (phase 6). Hors session : réservées au jeton
 * `METRICS_TOKEN` (en-tête `x-metrics-token`), pour un tableau de bord ou une
 * sonde externe. Jamais de données personnelles : identifiants pseudonymisés.
 */
app.get('/metrics', (req: Request, res: Response) => {
  const expected = process.env.METRICS_TOKEN?.trim();
  if (!expected || expected.length < 16) {
    res.status(503).json({ error: 'METRICS_TOKEN absent ou trop court (16 caractères minimum).' });
    return;
  }
  const provided = String(req.headers['x-metrics-token'] ?? '');
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    res.status(401).json({ error: 'Jeton de métriques invalide.' });
    return;
  }
  res.json(getMetricsSnapshot());
});

app.post('/api/v1/auth/register', rateLimitAuth, async (req: Request, res: Response) => {
  const { email, password, displayName, language } = req.body ?? {};
  const allowedLangs = ['fr', 'en', 'es', 'pt', 'ar'] as const;
  const preferredLang = allowedLangs.includes(language) ? language : 'fr';
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400).json({ error: 'Adresse e-mail invalide.' });
    return;
  }
  const normalizedEmail = email.trim().toLowerCase();
  const passwordError = validatePassword(password, normalizedEmail);
  if (passwordError) {
    res.status(400).json({ error: passwordError, passwordPolicy: PASSWORD_POLICY_TEXT });
    return;
  }
  if (store.users.some((u) => u.email === normalizedEmail)) {
    res.status(409).json({ error: 'Un compte existe déjà avec cet e-mail.' });
    return;
  }

  const now = new Date().toISOString();
  const userId = `usr-${crypto.randomUUID()}`;
  const newUser: StoredUser = {
    id: userId,
    email: normalizedEmail,
    displayName: typeof displayName === 'string' && displayName.trim() ? displayName.trim().slice(0, 60) : normalizedEmail.split('@')[0],
    isDemo: false,
    emailVerified: false,
    onboardingCompleted: false,
    referenceCurrency: 'USDT',
    initialCapital: 1,
    initialCapitalProvenance: 'MANUAL',
    targetCapital: 50,
    country: 'UNKNOWN',
    kycVerified: false,
    walletMode: 'MANUAL',
    timezone: 'Africa/Porto-Novo',
    scanFrequency: 'DAILY',
    riskTolerance: 'CONSERVATIVE',
    language: preferredLang,
    telegramHandle: '',
    telegramEnabled: false,
    mfaEnabled: false,
    passwordHash: hashPassword(password),
    mfaSecret: null,
    createdAtUtc: now,
    updatedAtUtc: now,
  };

  store.users.push(newUser);
  const { session: newSession, token } = createSession(req, userId);

  store.alerts.unshift({
    id: `alt-${crypto.randomUUID()}`,
    userId,
    type: 'DAILY_SUMMARY',
    title: 'Vérification e-mail requise',
    message: 'Confirmez votre adresse e-mail via le code à 6 chiffres ou le lien reçu avant de démarrer l’onboarding.',
    severity: 'INFO',
    read: false,
    createdAtUtc: now,
    isDemo: false,
  });

  let verificationDelivery;
  try {
    verificationDelivery = await issueEmailVerificationForUser(req, newUser);
  } catch (err) {
    // Roll back user/session creation if production mail delivery fails
    store.users = store.users.filter((u) => u.id !== userId);
    store.sessions = store.sessions.filter((s) => s.id !== newSession.id);
    store.emailVerificationTokens = store.emailVerificationTokens.filter((t) => t.userId !== userId);
    store.alerts = store.alerts.filter((a) => a.userId !== userId);
    res.status(502).json({
      error: err instanceof Error ? `Échec d’envoi de l’e-mail de vérification : ${err.message}` : 'Échec d’envoi e-mail.',
    });
    return;
  }

  saveStore();
  appendAuditEvent(
    userId,
    maskEmail(normalizedEmail),
    'AUTH_REGISTER',
    'SUCCESS',
    `Compte créé · vérification e-mail envoyée (${verificationDelivery.provider})`
  );
  setSessionCookie(req, res, token);
  res.status(201).json({ token, user: sanitizeUser(newUser), verificationDelivery });
});

app.post('/api/v1/auth/login', rateLimitAuth, async (req: Request, res: Response) => {
  const { email, password, totpCode } = req.body ?? {};
  if (typeof email !== 'string' || typeof password !== 'string') {
    res.status(400).json({ error: 'Identifiants requis.' });
    return;
  }
  const normalizedEmail = email.trim().toLowerCase();
  // Clé de verrouillage : empreinte de l'e-mail, pour ne pas stocker d'e-mail
  // en clair côté Upstash. Le verrou s'applique aussi aux comptes inexistants,
  // sans révéler leur existence.
  const lockoutKey = sha256Hex(normalizedEmail);
  const existingLockout = await getLockout(lockoutKey);
  if (existingLockout.locked) {
    res.setHeader('Retry-After', String(existingLockout.retryAfterSec));
    res.status(429).json({
      error: 'Trop de tentatives échouées. Connexion temporairement bloquée.',
      retryAfterSec: existingLockout.retryAfterSec,
    });
    return;
  }

  const user = store.users.find((u) => u.email === normalizedEmail);
  // Adresse inconnue : on paie le même coût scrypt qu'une adresse connue,
  // sinon la durée de la réponse révèle l'existence du compte.
  if (!user) {
    verifyPassword(password, DUMMY_PASSWORD_HASH);
  }
  if (!user || !verifyPassword(password, user.passwordHash)) {
    const state = await recordAuthFailure(lockoutKey);
    if (state.locked) {
      res.setHeader('Retry-After', String(state.retryAfterSec));
      res.status(429).json({
        error: 'Trop de tentatives échouées. Connexion temporairement bloquée.',
        retryAfterSec: state.retryAfterSec,
      });
      return;
    }
    res.status(401).json({
      error: 'E-mail ou mot de passe incorrect.',
      attemptsRemaining: Math.max(0, AUTH_FAILURE_THRESHOLD - state.failures),
    });
    return;
  }
  if (user.suspendedAtUtc) {
    appendAuditEvent(user.id, maskEmail(user.email), 'AUTH_LOGIN', 'REJECTED', 'Compte suspendu');
    res.status(403).json({ code: 'ACCOUNT_SUSPENDED', error: 'Compte suspendu. Contactez le support.' });
    return;
  }
  if (user.mfaEnabled && user.mfaSecret) {
    const submittedBackupCode = typeof req.body?.backupCode === 'string' ? req.body.backupCode.trim() : '';
    let mfaOk = false;

    if (submittedBackupCode && isBackupCodeFormat(submittedBackupCode)) {
      const hashes = user.mfaBackupCodes ?? [];
      const candidate = hashBackupCode(submittedBackupCode);
      if (hashes.includes(candidate)) {
        mfaOk = true;
        // Usage unique : le code est consommé immédiatement.
        user.mfaBackupCodes = hashes.filter((h) => h !== candidate);
        appendAuditEvent(
          user.id,
          maskEmail(user.email),
          'MFA_BACKUP_CODE_USED',
          'SUCCESS',
          `Code de secours consommé · ${user.mfaBackupCodes.length} restant(s)`
        );
      }
    } else if (typeof totpCode === 'string') {
      const step = matchTotpStep(user.mfaSecret, totpCode);
      if (step !== null) {
        // Anti-rejeu partagé entre instances : un pas de temps ne sert qu'une fois.
        mfaOk = await consumeTotpStep(user.id, step);
        if (!mfaOk) {
          appendAuditEvent(user.id, maskEmail(user.email), 'MFA_REPLAY_BLOCKED', 'REJECTED', 'Code TOTP déjà utilisé');
        }
      }
    }

    if (!mfaOk) {
      const state = await recordAuthFailure(lockoutKey);
      res.setHeader('Retry-After', String(state.retryAfterSec));
      res.status(403).json({ error: 'Code MFA requis ou invalide.', mfaRequired: true });
      return;
    }
  }
  await clearAuthFailures(lockoutKey);
  const { token } = createSession(req, user.id);
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'AUTH_LOGIN', 'SUCCESS', 'Connexion session sécurisée');
  setSessionCookie(req, res, token);
  res.json({ token, user: sanitizeUser(user) });
});

// One-click isolated DEMO workspace creation (explicitly labeled DEMO, no hardcoded password)
app.post('/api/v1/auth/demo', rateLimitAuth, (req: Request, res: Response) => {
  const now = new Date().toISOString();
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const daysFromNow = (d: number) => new Date(Date.now() + d * 86400_000).toISOString();

  const userId = `usr-demo-${crypto.randomBytes(6).toString('hex')}`;
  const demoEmail = `demo-${userId.slice(-6)}@usdtgrowth.demo`;
  const allowedLangs = ['fr', 'en', 'es', 'pt', 'ar'] as const;
  const reqLang = req.body?.language;
  const preferredLang = allowedLangs.includes(reqLang) ? reqLang : 'fr';
  const demoUser: StoredUser = {
    id: userId,
    email: demoEmail,
    displayName: 'Explorateur DEMO',
    isDemo: true,
    emailVerified: true,
    onboardingCompleted: true,
    referenceCurrency: 'USDT',
    initialCapital: 1,
    initialCapitalProvenance: 'MANUAL',
    targetCapital: 50,
    country: 'BJ',
    kycVerified: true,
    walletMode: 'HYBRID',
    timezone: 'Africa/Porto-Novo',
    scanFrequency: 'DAILY',
    riskTolerance: 'MODERATE',
    language: preferredLang,
    telegramHandle: '@demo_alerts',
    telegramEnabled: true,
    mfaEnabled: false,
    passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
    mfaSecret: null,
    createdAtUtc: now,
    updatedAtUtc: now,
  };
  store.users.push(demoUser);

  const { token: demoToken } = createSession(req, userId);

  // Seed DEMO OKX Read-only exchange
  store.exchanges.push({
    id: `ex-${crypto.randomUUID()}`,
    userId,
    provider: 'okx',
    providerName: 'OKX',
    label: 'OKX Principal (DEMO)',
    maskedAccount: 'okx_****94f2',
    authMethod: 'API_KEY_READ_ONLY',
    scopes: ['READ_ONLY', 'BALANCE_VIEW'],
    ipWhitelist: '197.234.**.**',
    status: 'CONNECTED',
    errorMessage: null,
    syncedCapitalUsdt: 18.4,
    lastValidatedAtUtc: hoursAgo(2),
    lastSyncAtUtc: hoursAgo(1),
    isDemo: true,
    assets: [
      { asset: 'USDT', amount: 14.2, valueUsdt: 14.2, priceTimestampUtc: hoursAgo(1) },
      { asset: 'ARB', amount: 4.28, valueUsdt: 4.2, priceTimestampUtc: hoursAgo(1) },
    ],
    encryptedCredentialsRef: encryptSecretEnvelope(
      'demo-readonly-reference',
      secretEnvelopeAad(userId, 'exchange:demo-okx')
    ),
  });

  // Seed DEMO Non-custodial wallet
  const walletAddr = '0x71C9A2E4B5D801F39E2C478B12D4F9A4B3E81209';
  store.wallets.push({
    id: `wal-${crypto.randomUUID()}`,
    userId,
    connectorType: 'WALLETCONNECT_DEMO',
    label: 'Wallet Arbitrum Non Dépositaire (DEMO)',
    address: walletAddr,
    network: 'Arbitrum Sepolia (Testnet)',
    chainId: 421614,
    allowlistedAddresses: [
      {
        address: '0x9A81F0C3D2E1B4A50987654321FEDCBA09876543',
        network: 'Arbitrum One',
        label: 'Dépôt OKX Arbitrum (DEMO)',
        addedAtUtc: hoursAgo(48),
        unlocksAtUtc: hoursAgo(24),
      },
    ],
    balanceUsdt: 6.2,
    isDemo: true,
    connectedAtUtc: hoursAgo(72),
  });

  // Seed DEMO Ledger (append-only)
  store.ledger.push(
    {
      id: `led-${crypto.randomUUID()}`,
      userId,
      idempotencyKey: `init-${userId}`,
      type: 'INITIAL_CAPITAL',
      source: 'MANUAL',
      sourceDetail: 'Onboarding capital initial',
      proofOrHash: null,
      timestampUtc: hoursAgo(96),
      asset: 'USDT',
      grossAmount: 1.0,
      fee: 0,
      netAmount: 1.0,
      status: 'CONFIRMED',
      reference: 'INIT-MANUAL-01',
      note: 'Capital initial déclaré (DEMO)',
      isDemo: true,
    },
    {
      id: `led-${crypto.randomUUID()}`,
      userId,
      idempotencyKey: `rew-conf-${userId}`,
      type: 'REWARD',
      source: 'EXCHANGE',
      sourceDetail: 'OKX Learn & Earn',
      proofOrHash: 'okx-dist-2026-081',
      timestampUtc: hoursAgo(36),
      asset: 'USDT',
      grossAmount: 5.5,
      fee: 0,
      netAmount: 5.5,
      status: 'CONFIRMED',
      reference: 'REW-OKX-081',
      note: 'Récompense éducative confirmée (DEMO)',
      isDemo: true,
    },
    {
      id: `led-${crypto.randomUUID()}`,
      userId,
      idempotencyKey: `fee-1-${userId}`,
      type: 'FEE',
      source: 'WALLET',
      sourceDetail: 'Arbitrum Gas',
      proofOrHash: '0xabc12345def67890',
      timestampUtc: hoursAgo(24),
      asset: 'USDT',
      grossAmount: 0.15,
      fee: 0.15,
      netAmount: -0.15,
      status: 'CONFIRMED',
      reference: 'FEE-ARB-01',
      note: 'Frais réseau vérification wallet (DEMO)',
      isDemo: true,
    }
  );

  // Seed DEMO Rewards (1 confirmed, 1 pending — NET-01)
  store.rewards.push(
    {
      id: `rew-${crypto.randomUUID()}`,
      userId,
      opportunityId: 'opp-okx-learn-01',
      title: 'Module Arbitrum & Stablecoins (DEMO)',
      asset: 'USDT',
      grossAmountUsdt: 5.5,
      feeUsdt: 0,
      netAmountUsdt: 5.5,
      status: 'CONFIRMED',
      proofHashOrUrl: 'okx-dist-2026-081',
      receivedAtUtc: hoursAgo(36),
      expectedAtUtc: hoursAgo(36),
      isDemo: true,
    },
    {
      id: `rew-${crypto.randomUUID()}`,
      userId,
      opportunityId: 'opp-gitcoin-quest-02',
      title: 'Quête gouvernance Base — distribution annoncée (DEMO)',
      asset: 'USDT',
      grossAmountUsdt: 4.75,
      feeUsdt: 0.25,
      netAmountUsdt: 4.5,
      status: 'PENDING',
      proofHashOrUrl: null,
      receivedAtUtc: null,
      expectedAtUtc: daysFromNow(4),
      isDemo: true,
    }
  );

  // Seed DEMO Pending Transfer (excluded from Confirmed Capital — TRF-04)
  store.transfers.push({
    id: `trf-${crypto.randomUUID()}`,
    userId,
    direction: 'DEPOSIT_TO_WALLET',
    asset: 'USDT',
    network: 'Arbitrum Sepolia (Testnet)',
    fromAddress: 'OKX Withdraw (Externe)',
    toAddress: walletAddr,
    memoTag: null,
    memoRequired: false,
    grossAmount: 10.2,
    estimatedFee: 0.2,
    netAmount: 10.0,
    feeSource: 'Arbitrum RPC Estimator (DEMO)',
    feeTimestampUtc: hoursAgo(1),
    state: 'PENDING',
    txHash: '0x99887766554433221100aabbccddeeff11223344556677889900aabbccddeeff',
    confirmations: 1,
    requiredConfirmations: 3,
    isInternalTransfer: false,
    isDemo: true,
    createdAtUtc: hoursAgo(1),
    updatedAtUtc: hoursAgo(1),
  });

  // Seed DEMO Missions
  store.missions.push(
    {
      id: `mis-${crypto.randomUUID()}`,
      userId,
      opportunityId: 'opp-okx-learn-01',
      title: 'Campagne éducative Arbitrum & Stablecoins (DEMO)',
      protocolOrPlatform: 'OKX Learn & Earn',
      deadlineUtc: daysFromNow(9),
      steps: [
        { id: 's1', label: 'Vérifier la disponibilité pays et KYC niveau 1', completed: true },
        { id: 's2', label: 'Lire les 3 fiches officielles du module', completed: true },
        { id: 's3', label: 'Valider le questionnaire de compréhension', completed: false },
      ],
      proofNote: 'Capture module 1 & 2 archivée',
      proofUrl: 'https://www.okx.com/learn',
      status: 'IN_PROGRESS',
      reminderEnabled: true,
      updatedAtUtc: hoursAgo(5),
      isDemo: true,
    },
    {
      id: `mis-${crypto.randomUUID()}`,
      userId,
      opportunityId: 'opp-bounty-docs-03',
      title: 'Bounty documentation technique Web3 (DEMO)',
      protocolOrPlatform: 'Superteam Bounties',
      deadlineUtc: daysFromNow(2),
      steps: [
        { id: 's1', label: 'Lire le cahier des charges du bounty', completed: true },
        { id: 's2', label: 'Rédiger et relire le livrable sourcé', completed: false },
      ],
      proofNote: '',
      proofUrl: '',
      status: 'IN_PROGRESS',
      reminderEnabled: true,
      updatedAtUtc: hoursAgo(12),
      isDemo: true,
    }
  );

  // Seed DEMO Alerts
  store.alerts.push(
    {
      id: `alt-${crypto.randomUUID()}`,
      userId,
      type: 'NEW_OPPORTUNITY',
      title: 'Nouvelle opportunité vérifiée sans dépôt (DEMO)',
      message: 'Campagne éducative Arbitrum & Stablecoins · Gain net estimé +5.75 USDT · Score 87/100.',
      severity: 'CONFIRMED',
      read: false,
      createdAtUtc: hoursAgo(3),
      isDemo: true,
    },
    {
      id: `alt-${crypto.randomUUID()}`,
      userId,
      type: 'DEADLINE_SOON',
      title: 'Échéance proche : Bounty documentation Web3 (DEMO)',
      message: 'Il reste moins de 48h avant la clôture de soumission.',
      severity: 'WARNING',
      read: false,
      createdAtUtc: hoursAgo(6),
      isDemo: true,
    },
    {
      id: `alt-${crypto.randomUUID()}`,
      userId,
      type: 'SYNC_FAILED',
      title: 'Bybit Promotions Feed en rate-limit (DEMO)',
      message: 'HTTP 429 détecté lors du scan quotidien — backoff automatique activé, aucune donnée perdue.',
      severity: 'ERROR',
      read: true,
      createdAtUtc: hoursAgo(4),
      isDemo: true,
    }
  );

  saveStore();
  appendAuditEvent(userId, maskEmail(demoEmail), 'AUTH_DEMO_SESSION', 'SUCCESS', 'Session DEMO isolée ouverte');
  setSessionCookie(req, res, demoToken);
  res.json({ token: demoToken, user: sanitizeUser(demoUser) });
});

app.get('/api/v1/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json({ user: sanitizeUser(req.user!), securityStatus: getSecurityReadiness() });
});

app.post('/api/v1/auth/verify-email', requireAuth, rateLimitAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.emailVerified) {
    res.json({ user: sanitizeUser(user), alreadyVerified: true });
    return;
  }
  const { code, token } = req.body ?? {};
  const record = store.emailVerificationTokens.find(
    (t) => t.userId === user.id && t.usedAtUtc === null
  );
  if (!record || new Date(record.expiresAtUtc).getTime() < Date.now()) {
    res.status(400).json({ error: 'Code expiré ou inexistant. Demandez un nouvel e-mail de vérification.' });
    return;
  }
  if (record.attempts >= 5) {
    res.status(429).json({ error: 'Nombre maximal d’essais atteint. Demandez un nouveau code.' });
    return;
  }

  let matched = false;
  if (typeof code === 'string' && /^\d{6}$/.test(code.trim())) {
    matched = timingSafeHexEqual(sha256Hex(code.trim()), record.codeHash);
  } else if (typeof token === 'string' && token.trim().length >= 16) {
    matched = timingSafeHexEqual(sha256Hex(token.trim()), record.tokenHash);
  }

  if (!matched) {
    record.attempts += 1;
    saveStore();
    appendAuditEvent(user.id, maskEmail(user.email), 'AUTH_EMAIL_VERIFY', 'REJECTED', 'Code de vérification invalide');
    res.status(400).json({ error: 'Code de vérification incorrect.' });
    return;
  }

  const now = new Date().toISOString();
  record.usedAtUtc = now;
  user.emailVerified = true;
  user.updatedAtUtc = now;
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'AUTH_EMAIL_VERIFY', 'SUCCESS', 'Adresse e-mail confirmée');
  res.json({ user: sanitizeUser(user) });
});

app.post('/api/v1/auth/verify-email-link', rateLimitAuth, (req: Request, res: Response) => {
  const { token } = req.body ?? {};
  if (typeof token !== 'string' || token.trim().length < 16) {
    res.status(400).json({ error: 'Lien de vérification invalide.' });
    return;
  }
  const tokenHash = sha256Hex(token.trim());
  const record = store.emailVerificationTokens.find(
    (t) => t.usedAtUtc === null && timingSafeHexEqual(tokenHash, t.tokenHash)
  );
  if (!record || new Date(record.expiresAtUtc).getTime() < Date.now()) {
    res.status(400).json({ error: 'Lien de vérification invalide ou expiré.' });
    return;
  }
  const user = store.users.find((u) => u.id === record.userId);
  if (!user) {
    res.status(404).json({ error: 'Compte introuvable.' });
    return;
  }
  const now = new Date().toISOString();
  record.usedAtUtc = now;
  user.emailVerified = true;
  user.updatedAtUtc = now;

  const { token: sessionToken } = createSession(req, user.id);
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'AUTH_EMAIL_VERIFY_LINK', 'SUCCESS', 'E-mail confirmé par lien');
  setSessionCookie(req, res, sessionToken);
  res.json({ token: sessionToken, user: sanitizeUser(user) });
});

app.post('/api/v1/auth/resend-verification', requireAuth, rateLimitAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.emailVerified) {
    res.json({ ok: true, alreadyVerified: true, user: sanitizeUser(user) });
    return;
  }
  const latest = store.emailVerificationTokens
    .filter((t) => t.userId === user.id)
    .sort((a, b) => b.createdAtUtc.localeCompare(a.createdAtUtc))[0];
  if (latest && Date.now() - new Date(latest.createdAtUtc).getTime() < 30_000) {
    res.status(429).json({ error: 'Patientez 30 secondes avant de renvoyer un code.' });
    return;
  }
  try {
    const verificationDelivery = await issueEmailVerificationForUser(req, user);
    saveStore();
    appendAuditEvent(
      user.id,
      maskEmail(user.email),
      'AUTH_VERIFICATION_RESENT',
      'SUCCESS',
      `Renvoi via ${verificationDelivery.provider}`
    );
    res.json({ ok: true, verificationDelivery });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? `Échec de renvoi e-mail : ${err.message}` : 'Échec de renvoi e-mail.',
    });
  }
});

app.post('/api/v1/auth/forgot-password', rateLimitAuth, async (req: Request, res: Response) => {
  const { email, language } = req.body ?? {};
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    res.status(400).json({ error: 'Adresse e-mail invalide.' });
    return;
  }
  const normalized = email.trim().toLowerCase();
  const user = store.users.find((u) => u.email === normalized && !u.isDemo);
  const genericMsg = 'Si un compte correspond à cet e-mail, un code de réinitialisation vient d’être émis.';

  if (!user) {
    res.json({
      ok: true,
      message: genericMsg,
      delivery: { provider: getMailProviderName(), delivered: isMailProviderConfigured() },
    });
    return;
  }

  // Chaque demande émet un nouveau code et remplace l'ancien : l'utilisateur
  // qui n'a rien reçu peut réessayer tout de suite. Le limiteur de débit par
  // IP (rateLimitAuth) borne les abus.
  const now = new Date();
  const code = generateSixDigitCode();
  const urlToken = generateUrlToken();
  store.passwordResetTokens = store.passwordResetTokens.filter(
    (t) => t.userId !== user.id || t.usedAtUtc !== null
  );
  store.passwordResetTokens.push({
    id: `pr-${crypto.randomUUID()}`,
    userId: user.id,
    codeHash: sha256Hex(code),
    tokenHash: sha256Hex(urlToken),
    expiresAtUtc: new Date(now.getTime() + 15 * 60_000).toISOString(),
    usedAtUtc: null,
    attempts: 0,
    createdAtUtc: now.toISOString(),
  });

  try {
    const resetUrl = `${getAppBaseUrl(req)}/?resetToken=${encodeURIComponent(urlToken)}`;
    const delivery = await sendPasswordResetEmail({
      to: user.email,
      displayName: user.displayName,
      code,
      resetUrl,
      language: ['fr', 'en', 'es', 'pt', 'ar'].includes(language) ? language : user.language,
    });
    saveStore();
    appendAuditEvent(
      user.id,
      maskEmail(user.email),
      'AUTH_PASSWORD_RESET_REQUEST',
      'SUCCESS',
      `Demande de réinitialisation (${delivery.provider})`
    );
    res.json({ ok: true, message: genericMsg, delivery });
  } catch (err) {
    // Même réponse qu'un envoi réussi : une panne du fournisseur d'e-mail ne
    // doit pas révéler qu'un compte existe pour cette adresse. Le détail part
    // dans le journal serveur et l'audit, jamais vers le client.
    logError('auth', err);
    appendAuditEvent(
      user.id,
      maskEmail(user.email),
      'AUTH_PASSWORD_RESET_REQUEST',
      'ERROR',
      'Envoi e-mail impossible (détail côté serveur)'
    );
    res.json({
      ok: true,
      message: genericMsg,
      delivery: { provider: getMailProviderName(), delivered: isMailProviderConfigured() },
    });
  }
});

app.post('/api/v1/auth/reset-password', rateLimitAuth, (req: Request, res: Response) => {
  const { email, code, token, newPassword } = req.body ?? {};
  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    res.status(400).json({ error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' });
    return;
  }

  let targetUser: StoredUser | undefined;
  let record: (typeof store.passwordResetTokens)[number] | undefined;

  if (typeof token === 'string' && token.trim().length >= 16) {
    const tHash = sha256Hex(token.trim());
    record = store.passwordResetTokens.find((t) => t.usedAtUtc === null && timingSafeHexEqual(tHash, t.tokenHash));
    if (record) {
      targetUser = store.users.find((u) => u.id === record!.userId);
    }
  } else if (typeof email === 'string' && typeof code === 'string' && /^\d{6}$/.test(code.trim())) {
    const normalized = email.trim().toLowerCase();
    targetUser = store.users.find((u) => u.email === normalized && !u.isDemo);
    if (targetUser) {
      record = store.passwordResetTokens.find((t) => t.userId === targetUser!.id && t.usedAtUtc === null);
      if (record) {
        if (record.attempts >= 5) {
          res.status(429).json({ error: 'Trop d’essais sur ce code. Demandez-en un nouveau.' });
          return;
        }
        if (!timingSafeHexEqual(sha256Hex(code.trim()), record.codeHash)) {
          record.attempts += 1;
          saveStore();
          appendAuditEvent(targetUser.id, maskEmail(targetUser.email), 'AUTH_PASSWORD_RESET', 'REJECTED', 'Code invalide');
          res.status(400).json({ error: 'Code ou lien de réinitialisation invalide.' });
          return;
        }
      }
    }
  }

  if (!record || !targetUser || new Date(record.expiresAtUtc).getTime() < Date.now()) {
    res.status(400).json({ error: 'Code ou lien de réinitialisation invalide ou expiré.' });
    return;
  }

  const resetPasswordError = validatePassword(newPassword, targetUser.email);
  if (resetPasswordError) {
    res.status(400).json({ error: resetPasswordError, passwordPolicy: PASSWORD_POLICY_TEXT });
    return;
  }

  const now = new Date().toISOString();
  record.usedAtUtc = now;
  targetUser.passwordHash = hashPassword(newPassword);
  targetUser.emailVerified = true; // Possession of inbox confirmed
  targetUser.updatedAtUtc = now;

  // Revoke all existing sessions for security
  store.sessions = store.sessions.filter((s) => s.userId !== targetUser!.id);
  saveStore();
  appendAuditEvent(
    targetUser.id,
    maskEmail(targetUser.email),
    'AUTH_PASSWORD_RESET',
    'SUCCESS',
    'Mot de passe réinitialisé et sessions révoquées'
  );
  res.json({ ok: true });
});

app.post('/api/v1/auth/change-password', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.isDemo) {
    res.status(400).json({ error: 'Action indisponible en mode DEMO.' });
    return;
  }
  const { currentPassword, newPassword } = req.body ?? {};
  if (typeof currentPassword !== 'string' || !verifyPassword(currentPassword, user.passwordHash)) {
    res.status(403).json({ error: 'Mot de passe actuel incorrect.' });
    return;
  }
  const changePasswordError = validatePassword(newPassword, user.email);
  if (changePasswordError) {
    res.status(400).json({ error: changePasswordError, passwordPolicy: PASSWORD_POLICY_TEXT });
    return;
  }
  user.passwordHash = hashPassword(newPassword);
  user.updatedAtUtc = new Date().toISOString();
  store.sessions = store.sessions.filter((s) => s.userId !== user.id || s.id === req.sessionId);
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'AUTH_PASSWORD_CHANGED', 'SUCCESS', 'Mot de passe modifié');
  res.json({ ok: true });
  // Après la réponse : l'alerte e-mail ne retarde pas l'utilisateur.
  void notifySecurityAlert(user, 'PASSWORD_CHANGED', 'Nouveau mot de passe enregistré');
});

app.post('/api/v1/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
  store.sessions = store.sessions.filter((s) => s.id !== req.sessionId);
  saveStore();
  clearSessionCookie(req, res);
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'AUTH_LOGOUT', 'SUCCESS', 'Session fermée');
  res.json({ ok: true });
});

app.get('/api/v1/auth/sessions', requireAuth, (req: AuthedRequest, res: Response) => {
  const sessions = store.sessions
    .filter((s) => s.userId === req.user!.id)
    .map((s) => publicSessionView(s, req.sessionId));
  res.json({ sessions });
});

app.post('/api/v1/auth/sessions/revoke-all', requireAuth, (req: AuthedRequest, res: Response) => {
  const before = store.sessions.filter((s) => s.userId === req.user!.id).length;
  store.sessions = store.sessions.filter((s) => s.userId !== req.user!.id || s.id === req.sessionId);
  saveStore();
  const revoked = Math.max(0, before - 1);
  appendAuditEvent(
    req.user!.id,
    maskEmail(req.user!.email),
    'SESSION_REVOKE_ALL',
    'SUCCESS',
    `${revoked} session(s) révoquée(s), session courante conservée`
  );
  res.json({ ok: true, revoked });
});

app.delete('/api/v1/auth/sessions/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const targetId = req.params.id;
  store.sessions = store.sessions.filter((s) => !(s.userId === req.user!.id && s.id === targetId));
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'SESSION_REVOKE', 'SUCCESS', `Session ${targetId.slice(0, 8)} révoquée`);
  res.json({ ok: true });
});

// MFA TOTP setup & verify
app.post('/api/v1/auth/mfa/setup', requireAuth, (req: AuthedRequest, res: Response) => {
  const secret = generateTotpSecret();
  req.user!.mfaSecret = secret;
  saveStore();
  const otpauthUrl = `otpauth://totp/USDTGrowthAgent:${encodeURIComponent(req.user!.email)}?secret=${secret}&issuer=USDTGrowthAgent`;
  res.json({ secret, otpauthUrl, currentTestCode: generateTotpCode(secret) });
});

app.post('/api/v1/auth/mfa/enable', requireAuth, (req: AuthedRequest, res: Response) => {
  const { code } = req.body ?? {};
  if (!req.user!.mfaSecret || typeof code !== 'string' || !verifyTotpCode(req.user!.mfaSecret, code)) {
    res.status(400).json({ error: 'Code TOTP invalide.' });
    return;
  }
  const backupCodes = generateBackupCodes();
  req.user!.mfaEnabled = true;
  req.user!.mfaBackupCodes = backupCodes.map(hashBackupCode);
  req.user!.updatedAtUtc = new Date().toISOString();
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'MFA_ENABLED', 'SUCCESS', 'MFA TOTP activée · codes de secours générés');
  // Les codes en clair ne sont affichés qu'une fois, seules les empreintes sont stockées.
  res.json({ user: sanitizeUser(req.user!), backupCodes });
});

app.post('/api/v1/auth/mfa/backup-codes', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (!user.mfaEnabled) {
    res.status(400).json({ error: 'Activez la MFA avant de générer des codes de secours.' });
    return;
  }
  const backupCodes = generateBackupCodes();
  user.mfaBackupCodes = backupCodes.map(hashBackupCode);
  user.updatedAtUtc = new Date().toISOString();
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'MFA_BACKUP_CODES_REGENERATED', 'SUCCESS', `${backupCodes.length} codes régénérés`);
  res.json({ backupCodes });
});

app.post('/api/v1/auth/mfa/disable', requireAuth, (req: AuthedRequest, res: Response) => {
  // Une session volée ne doit pas pouvoir retirer le second facteur sans le mot de passe.
  if (!req.user!.isDemo) {
    const password = req.body?.password;
    if (typeof password !== 'string' || !verifyPassword(password, req.user!.passwordHash)) {
      res.status(403).json({ error: 'Mot de passe requis pour désactiver la MFA.' });
      return;
    }
  }
  req.user!.mfaEnabled = false;
  req.user!.mfaSecret = null;
  req.user!.mfaBackupCodes = [];
  req.user!.updatedAtUtc = new Date().toISOString();
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'MFA_DISABLED', 'SUCCESS', 'MFA désactivée');
  res.json({ user: sanitizeUser(req.user!) });
});

// Suppression définitive (droit à l'effacement). Tout ce qui porte le `userId`
// disparaît, journal d'audit compris : aucune trace nominative ne reste.
app.post('/api/v1/auth/delete-account', requireAuth, (req: AuthedRequest, res: Response) => {
  const { password, confirmationText } = req.body ?? {};
  const u = req.user!;
  // Un compte DEMO n'a pas de mot de passe : il ne doit pas pouvoir effacer
  // les données d'un autre compte par confusion de session.
  if (u.isDemo) {
    res.status(400).json({ error: 'Action indisponible en mode DEMO.' });
    return;
  }
  if (confirmationText !== 'SUPPRIMER') {
    res.status(400).json({ code: 'CONFIRMATION_REQUIRED', error: 'Saisissez SUPPRIMER pour confirmer la suppression.' });
    return;
  }
  if (typeof password !== 'string' || !verifyPassword(password, u.passwordHash)) {
    appendAuditEvent(u.id, maskEmail(u.email), 'ACCOUNT_DELETE', 'REJECTED', 'Mot de passe incorrect');
    res.status(403).json({ code: 'INVALID_PASSWORD', error: 'Mot de passe requis pour supprimer le compte.' });
    return;
  }
  const uid = u.id;
  // Un wallet en garde EVM détient une clé privée : sa suppression définitive
  // détruirait l'accès aux fonds. On refuse tant qu'il reste un solde ou un
  // transfert en attente.
  const evmWallets = store.wallets.filter(
    (w) => w.userId === uid && w.connectorType === 'CUSTODY' && w.custodyMode === 'EVM'
  );
  const evmPending = store.transfers.some(
    (t) =>
      t.userId === uid &&
      t.custodyMode === 'EVM' &&
      (t.state === 'AWAITING_SIGNATURE' || t.state === 'PENDING' || t.state === 'DRAFT')
  );
  if (evmWallets.some((w) => w.balanceUsdt > 0) || evmPending) {
    res.status(409).json({
      code: 'CUSTODY_EVM_FUNDS_PRESENT',
      error: 'Suppression refusée : un wallet en garde EVM contient un solde ou un transfert en attente. Retirez d’abord les fonds et terminez les transferts.',
    });
    return;
  }
  for (const key of store.custodyKeys) {
    if (key.userId === uid) key.encryptedPrivateKey = '';
  }
  store.custodyKeys = store.custodyKeys.filter((x) => x.userId !== uid);
  store.users = store.users.filter((x) => x.id !== uid);
  store.sessions = store.sessions.filter((x) => x.userId !== uid);
  store.emailVerificationTokens = store.emailVerificationTokens.filter((x) => x.userId !== uid);
  store.passwordResetTokens = store.passwordResetTokens.filter((x) => x.userId !== uid);
  store.emailChangeRequests = store.emailChangeRequests.filter((x) => x.userId !== uid);
  store.exchanges = store.exchanges.filter((x) => x.userId !== uid);
  store.wallets = store.wallets.filter((x) => x.userId !== uid);
  store.transfers = store.transfers.filter((x) => x.userId !== uid);
  store.reconciliations = store.reconciliations.filter((x) => x.userId !== uid);
  store.ledger = store.ledger.filter((x) => x.userId !== uid);
  store.rewards = store.rewards.filter((x) => x.userId !== uid);
  store.opportunityActions = store.opportunityActions.filter((x) => x.userId !== uid);
  store.capitalPlans = store.capitalPlans.filter((x) => x.userId !== uid);
  store.simPositions = store.simPositions.filter((x) => x.userId !== uid);
  store.capitalAgents = store.capitalAgents.filter((x) => x.userId !== uid);
  store.realCapitalPositions = store.realCapitalPositions.filter((x) => x.userId !== uid);
  store.botBacktests = store.botBacktests.filter((x) => x.userId !== uid);
  store.botRuns = store.botRuns.filter((x) => x.userId !== uid);
  store.botTrades = store.botTrades.filter((x) => x.userId !== uid);
  for (const conn of store.realConnections) {
    if (conn.userId === uid) conn.encryptedCredentialsRef = '';
  }
  store.realConnections = store.realConnections.filter((x) => x.userId !== uid);
  store.realMandates = store.realMandates.filter((x) => x.userId !== uid);
  store.realOrders = store.realOrders.filter((x) => x.userId !== uid);
  store.missions = store.missions.filter((x) => x.userId !== uid);
  store.backtests = store.backtests.filter((x) => x.userId !== uid);
  store.paperOrders = store.paperOrders.filter((x) => x.userId !== uid);
  store.alerts = store.alerts.filter((x) => x.userId !== uid);
  store.reports = store.reports.filter((x) => x.userId !== uid);
  store.subscriptions = store.subscriptions.filter((x) => x.userId !== uid);
  store.payments = store.payments.filter((x) => x.userId !== uid);
  store.auditEvents = store.auditEvents.filter((x) => x.userId !== uid);
  saveStore();
  clearSessionCookie(req, res);
  // Trace technique sans donnée personnelle : identifiant pseudonymisé.
  logEvent('info', 'account_deleted', { user: pseudonymizeUserId(uid) });
  res.json({ ok: true, deleted: true });
});

// Require verified email on all workspace routes below
app.use('/api/v1', (req: Request, res: Response, next: NextFunction) => {
  // Routes machine à machine : pas de session, chaque route /internal/*
  // vérifie elle-même le secret partagé x-scan-secret (SCAN_TRIGGER_SECRET)
  // dans son gestionnaire. Elles ne passent pas par la session.
  if (req.path.startsWith('/internal/')) {
    next();
    return;
  }
  // Webhook Brevo : authentifié par jeton partagé dans son propre gestionnaire
  // (Brevo n'a pas de session). Doit rester avant la garde d'authentification.
  if (req.method === 'POST' && req.path === '/webhooks/brevo') {
    next();
    return;
  }
  // Notification IPN NOWPayments : authentifiée par signature HMAC-SHA512
  // vérifiée dans son propre gestionnaire (NOWPayments n'a pas de session).
  if (req.method === 'POST' && req.path === '/billing/nowpayments/ipn') {
    next();
    return;
  }
  requireAuth(req as AuthedRequest, res, () => {
    const user = (req as AuthedRequest).user!;
    if (!user.isDemo && !user.emailVerified) {
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Veuillez vérifier votre adresse e-mail avant d’accéder à l’espace de travail.',
      });
      return;
    }
    next();
  });
});

// ==========================================
// CHANGEMENT D'ADRESSE E-MAIL (DOUBLE CONFIRMATION)
// ==========================================
// Deux codes indépendants sont envoyés : un à l'adresse actuelle, un à la
// nouvelle. Les deux sont requis, ce qui bloque un changement déclenché par
// quelqu'un qui n'a accès qu'à une seule des deux boîtes.
const EMAIL_CHANGE_TTL_MS = 30 * 60_000;
const EMAIL_CHANGE_MAX_ATTEMPTS = 5;

app.post('/api/v1/auth/email/change-request', requireAuth, rateLimitAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.isDemo) {
    res.status(400).json({ error: 'Le compte de démonstration ne peut pas changer d’adresse e-mail.' });
    return;
  }

  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const rawEmail = typeof req.body?.newEmail === 'string' ? req.body.newEmail.trim().toLowerCase() : '';

  if (!password || !verifyPassword(password, user.passwordHash)) {
    appendAuditEvent(user.id, maskEmail(user.email), 'EMAIL_CHANGE_REQUEST', 'REJECTED', 'Mot de passe incorrect');
    res.status(401).json({ error: 'Mot de passe incorrect.' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    res.status(400).json({ error: 'Nouvelle adresse e-mail invalide.' });
    return;
  }
  if (rawEmail === user.email) {
    res.status(400).json({ error: 'La nouvelle adresse est identique à l’adresse actuelle.' });
    return;
  }
  if (store.users.some((u) => u.email === rawEmail)) {
    res.status(409).json({ error: 'Cette adresse e-mail est déjà utilisée par un autre compte.' });
    return;
  }

  const now = new Date();
  const expiresAtUtc = new Date(now.getTime() + EMAIL_CHANGE_TTL_MS).toISOString();
  const currentCode = generateSixDigitCode();
  const newCode = generateSixDigitCode();

  // Une seule demande active par utilisateur.
  store.emailChangeRequests = store.emailChangeRequests.filter((r) => r.userId !== user.id || r.completedAtUtc !== null);

  const request: EmailChangeRequest = {
    id: `ecr-${crypto.randomUUID()}`,
    userId: user.id,
    newEmail: rawEmail,
    currentCodeHash: sha256Hex(currentCode),
    newCodeHash: sha256Hex(newCode),
    expiresAtUtc,
    attempts: 0,
    createdAtUtc: now.toISOString(),
    completedAtUtc: null,
  };
  store.emailChangeRequests.push(request);
  saveStore();

  const currentSend = await sendEmailChangeCodeEmail({
    to: user.email,
    displayName: user.displayName,
    code: currentCode,
    kind: 'CURRENT_ADDRESS',
    newEmail: rawEmail,
    language: user.language,
  });
  const newSend = await sendEmailChangeCodeEmail({
    to: rawEmail,
    displayName: user.displayName,
    code: newCode,
    kind: 'NEW_ADDRESS',
    newEmail: rawEmail,
    language: user.language,
  });

  appendAuditEvent(
    user.id,
    maskEmail(user.email),
    'EMAIL_CHANGE_REQUEST',
    'SUCCESS',
    `Demande de changement vers ${maskEmail(rawEmail)}`
  );

  res.json({
    ok: true,
    requestId: request.id,
    expiresAtUtc,
    delivery: { currentAddress: currentSend.delivered, newAddress: newSend.delivered },
    // En mode PREVIEW_OUTBOX (dev sans fournisseur), les codes sont renvoyés
    // pour permettre le test de bout en bout. Jamais avec un vrai fournisseur.
    ...(currentSend.previewCode ? { previewCurrentCode: currentSend.previewCode } : {}),
    ...(newSend.previewCode ? { previewNewCode: newSend.previewCode } : {}),
  });
});

app.post('/api/v1/auth/email/change-confirm', requireAuth, rateLimitAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId : '';
  const currentCode = typeof req.body?.currentCode === 'string' ? req.body.currentCode.trim() : '';
  const newCode = typeof req.body?.newCode === 'string' ? req.body.newCode.trim() : '';

  const request = store.emailChangeRequests.find(
    (r) => r.id === requestId && r.userId === user.id && r.completedAtUtc === null
  );
  if (!request) {
    res.status(404).json({ error: 'Demande de changement introuvable ou déjà finalisée.' });
    return;
  }
  if (new Date(request.expiresAtUtc).getTime() < Date.now()) {
    res.status(410).json({ error: 'Cette demande a expiré. Relancez une nouvelle demande.' });
    return;
  }
  if (request.attempts >= EMAIL_CHANGE_MAX_ATTEMPTS) {
    res.status(429).json({ error: 'Trop de codes erronés. Relancez une nouvelle demande.' });
    return;
  }

  const currentOk = timingSafeEqualHex(sha256Hex(currentCode), request.currentCodeHash);
  const newOk = timingSafeEqualHex(sha256Hex(newCode), request.newCodeHash);

  if (!currentOk || !newOk) {
    request.attempts += 1;
    saveStore();
    appendAuditEvent(user.id, maskEmail(user.email), 'EMAIL_CHANGE_CONFIRM', 'REJECTED', 'Code(s) invalide(s)');
    res.status(400).json({
      error: 'Les deux codes doivent être valides (un par adresse).',
      attemptsRemaining: Math.max(0, EMAIL_CHANGE_MAX_ATTEMPTS - request.attempts),
    });
    return;
  }

  if (store.users.some((u) => u.email === request.newEmail && u.id !== user.id)) {
    res.status(409).json({ error: 'Cette adresse e-mail est déjà utilisée par un autre compte.' });
    return;
  }

  const previousEmail = user.email;
  user.email = request.newEmail;
  user.emailVerified = true;
  user.updatedAtUtc = new Date().toISOString();
  request.completedAtUtc = user.updatedAtUtc;

  // Toutes les autres sessions tombent : l'identifiant de connexion a changé.
  store.sessions = store.sessions.filter((s) => s.userId !== user.id || s.id === req.sessionId);
  saveStore();

  appendAuditEvent(
    user.id,
    maskEmail(user.email),
    'EMAIL_CHANGE_CONFIRM',
    'SUCCESS',
    `Adresse changée depuis ${maskEmail(previousEmail)}`
  );

  res.json({ ok: true, email: user.email, sessionsRevoked: true });
  // L'alerte part vers la nouvelle adresse : elle confirme le changement et
  // sert d'avertissement si quelqu'un d'autre a validé les deux codes.
  void notifySecurityAlert(user, 'EMAIL_CHANGED', `Ancienne adresse : ${maskEmail(previousEmail)}`);
});

// ==========================================
// ONBOARDING & SETTINGS
// ==========================================
app.post('/api/v1/onboarding', requireAuth, (req: AuthedRequest, res: Response) => {
  const u = req.user!;
  const body = req.body ?? {};
  const initialCapital = Number(body.initialCapital ?? 1);
  const targetCapital = Number(body.targetCapital ?? 50);

  if (!Number.isFinite(initialCapital) || initialCapital <= 0) {
    res.status(400).json({ error: 'Le capital initial doit être strictement positif.' });
    return;
  }
  if (!Number.isFinite(targetCapital) || targetCapital <= initialCapital) {
    res.status(400).json({ error: 'L’objectif doit être supérieur au capital initial.' });
    return;
  }

  const prevInitial = u.initialCapital;
  u.referenceCurrency = ['USDT', 'USD', 'EUR'].includes(body.referenceCurrency) ? body.referenceCurrency : 'USDT';
  u.initialCapital = initialCapital;
  u.initialCapitalProvenance = ['MANUAL', 'EXCHANGE', 'IMPORT'].includes(body.initialCapitalProvenance)
    ? body.initialCapitalProvenance
    : 'MANUAL';
  u.targetCapital = targetCapital;
  u.country = typeof body.country === 'string' && body.country.trim() ? body.country.trim().toUpperCase().slice(0, 12) : 'UNKNOWN';
  u.kycVerified = Boolean(body.kycVerified);
  u.walletMode = ['MANUAL', 'EXCHANGE', 'NON_CUSTODIAL_WALLET', 'HYBRID'].includes(body.walletMode)
    ? body.walletMode
    : 'MANUAL';
  u.timezone = typeof body.timezone === 'string' && body.timezone ? body.timezone : 'Africa/Porto-Novo';
  u.scanFrequency = ['DAILY', 'EVERY_12H', 'EVERY_6H'].includes(body.scanFrequency) ? body.scanFrequency : 'DAILY';
  u.riskTolerance = ['CONSERVATIVE', 'MODERATE', 'DYNAMIC'].includes(body.riskTolerance) ? body.riskTolerance : 'CONSERVATIVE';
  u.language = ['fr', 'en', 'es', 'pt', 'ar'].includes(body.language) ? body.language : 'fr';
  u.onboardingCompleted = true;
  u.updatedAtUtc = new Date().toISOString();

  // Create initial ledger event if none exists yet, or audit adjustment if changing capital (ONB-02)
  const existingInit = store.ledger.find((l) => l.userId === u.id && l.type === 'INITIAL_CAPITAL');
  if (!existingInit) {
    store.ledger.push({
      id: `led-${crypto.randomUUID()}`,
      userId: u.id,
      idempotencyKey: `init-${u.id}`,
      type: 'INITIAL_CAPITAL',
      source: u.initialCapitalProvenance === 'MANUAL' ? 'MANUAL' : 'EXCHANGE',
      sourceDetail: `Onboarding (${u.initialCapitalProvenance})`,
      proofOrHash: null,
      timestampUtc: u.updatedAtUtc,
      asset: 'USDT',
      grossAmount: initialCapital,
      fee: 0,
      netAmount: initialCapital,
      status: 'CONFIRMED',
      reference: `INIT-${u.initialCapitalProvenance}`,
      note: 'Capital initial déclaré lors de l’onboarding',
      isDemo: u.isDemo,
    });
  } else if (prevInitial !== initialCapital) {
    const delta = Number((initialCapital - prevInitial).toFixed(4));
    store.ledger.unshift({
      id: `led-${crypto.randomUUID()}`,
      userId: u.id,
      idempotencyKey: `adj-onb-${Date.now()}`,
      type: 'ADJUSTMENT',
      source: 'MANUAL',
      sourceDetail: 'Ajustement capital initial',
      proofOrHash: null,
      timestampUtc: u.updatedAtUtc,
      asset: 'USDT',
      grossAmount: delta,
      fee: 0,
      netAmount: delta,
      status: 'CONFIRMED',
      reference: 'ADJ-ONB',
      note: `Modification capital de référence (${prevInitial} -> ${initialCapital} USDT)`,
      isDemo: u.isDemo,
    });
  }

  saveStore();
  appendAuditEvent(
    u.id,
    maskEmail(u.email),
    'ONBOARDING_SAVED',
    'SUCCESS',
    `Capital=${initialCapital} (${u.initialCapitalProvenance}), Objectif=${targetCapital}, Pays=${u.country}`
  );
  res.json({ user: sanitizeUser(u) });
});

app.patch('/api/v1/settings', requireAuth, (req: AuthedRequest, res: Response) => {
  const u = req.user!;
  const body = req.body ?? {};
  const now = new Date().toISOString();

  if (typeof body.displayName === 'string' && body.displayName.trim()) {
    u.displayName = body.displayName.trim().slice(0, 60);
  }
  if (['USDT', 'USD', 'EUR'].includes(body.referenceCurrency)) {
    u.referenceCurrency = body.referenceCurrency;
  }
  if (typeof body.country === 'string' && body.country.trim()) {
    u.country = body.country.trim().toUpperCase().slice(0, 12);
  }
  if (typeof body.kycVerified === 'boolean') {
    u.kycVerified = body.kycVerified;
  }
  if (typeof body.timezone === 'string' && body.timezone.trim()) {
    u.timezone = body.timezone.trim().slice(0, 60);
  }
  if (['DAILY', 'EVERY_12H', 'EVERY_6H'].includes(body.scanFrequency)) {
    u.scanFrequency = body.scanFrequency;
  }
  if (['fr', 'en', 'es', 'pt', 'ar'].includes(body.language)) {
    u.language = body.language;
  }
  if (typeof body.telegramHandle === 'string') {
    u.telegramHandle = body.telegramHandle.trim().slice(0, 50);
  }
  if (typeof body.telegramEnabled === 'boolean') {
    u.telegramEnabled = body.telegramEnabled;
  }
  if (body.targetCapital !== undefined) {
    const nextTarget = Number(body.targetCapital);
    if (!Number.isFinite(nextTarget) || nextTarget <= u.initialCapital) {
      res.status(400).json({ error: 'L’objectif doit rester supérieur au capital initial.' });
      return;
    }
    u.targetCapital = nextTarget;
  }
  if (body.initialCapital !== undefined) {
    const nextInit = Number(body.initialCapital);
    if (!Number.isFinite(nextInit) || nextInit <= 0) {
      res.status(400).json({ error: 'Le capital initial doit être strictement positif.' });
      return;
    }
    if (nextInit !== u.initialCapital) {
      const delta = Number((nextInit - u.initialCapital).toFixed(4));
      u.initialCapital = nextInit;
      store.ledger.unshift({
        id: `led-${crypto.randomUUID()}`,
        userId: u.id,
        idempotencyKey: `adj-set-${Date.now()}`,
        type: 'ADJUSTMENT',
        source: 'MANUAL',
        sourceDetail: 'Modification capital de référence',
        proofOrHash: null,
        timestampUtc: now,
        asset: 'USDT',
        grossAmount: delta,
        fee: 0,
        netAmount: delta,
        status: 'CONFIRMED',
        reference: 'ADJ-SETTINGS',
        note: `Ajustement auditable du capital initial (${delta >= 0 ? '+' : ''}${delta} USDT)`,
        isDemo: u.isDemo,
      });
      appendAuditEvent(u.id, maskEmail(u.email), 'CAPITAL_REFERENCE_UPDATED', 'SUCCESS', `Delta ${delta} USDT`);
    }
  }

  u.updatedAtUtc = now;
  saveStore();
  appendAuditEvent(u.id, maskEmail(u.email), 'SETTINGS_UPDATED', 'SUCCESS', 'Préférences mises à jour');
  res.json({ user: sanitizeUser(u) });
});

// ==========================================
// ALERTES TELEGRAM
// ==========================================
app.post('/api/v1/settings/telegram', requireAuth, (req: AuthedRequest, res: Response) => {
  const u = req.user!;
  const { chatId, enabled } = req.body ?? {};

  // Un compte DEMO est créé sans mot de passe : il ne doit jamais pouvoir
  // faire envoyer des messages par le bot réel (vecteur de spam).
  if (u.isDemo) {
    res.status(400).json({ error: 'Action indisponible en mode DEMO.' });
    return;
  }

  if (!telegramConfigured()) {
    res.status(503).json({
      error: 'Envoi Telegram non configuré sur ce serveur (TELEGRAM_BOT_TOKEN manquant).',
      code: 'TELEGRAM_NOT_CONFIGURED',
    });
    return;
  }
  if (!isValidTelegramChatId(chatId)) {
    res.status(400).json({ error: 'chat_id Telegram invalide : identifiant numérique attendu (ex. 123456789).' });
    return;
  }

  // Le chat_id est chiffré comme les identifiants exchange : jamais en clair en base.
  u.telegramChatIdEncrypted = encryptSecretEnvelope(
    chatId.trim(),
    secretEnvelopeAad(u.id, 'telegram:chat_id')
  );
  u.telegramEnabled = enabled !== false;
  u.updatedAtUtc = new Date().toISOString();
  saveStore();
  appendAuditEvent(
    u.id,
    maskEmail(u.email),
    'TELEGRAM_SETTINGS',
    'SUCCESS',
    `chat_id enregistré (chiffré), alertes ${u.telegramEnabled ? 'activées' : 'désactivées'}`
  );
  res.json({ user: sanitizeUser(u) });
});

app.post('/api/v1/settings/telegram/test', requireAuth, async (req: AuthedRequest, res: Response) => {
  const u = req.user!;
  if (u.isDemo) {
    res.status(400).json({ error: 'Action indisponible en mode DEMO.' });
    return;
  }
  if (!u.telegramChatIdEncrypted) {
    res.status(400).json({ error: 'Aucun chat_id enregistré. Enregistrez-le d’abord.' });
    return;
  }
  const chatId = decryptTelegramChatId(u);
  if (!chatId) {
    res.status(500).json({ error: 'chat_id illisible : la clé maîtresse a changé depuis l’enregistrement.' });
    return;
  }
  const result = await sendTelegramMessage(
    chatId,
    `USDT Growth Agent — message de test (${new Date().toISOString()})`
  );
  appendAuditEvent(
    u.id,
    maskEmail(u.email),
    'TELEGRAM_TEST',
    result.ok ? 'SUCCESS' : 'ERROR',
    result.ok ? 'Message de test envoyé' : `Échec: ${result.error ?? 'inconnu'}`
  );
  if (!result.ok) {
    res.status(502).json({ error: `Envoi impossible : ${result.error ?? 'erreur inconnue'}` });
    return;
  }
  res.json({ ok: true });
});

// ==========================================
// EXCHANGES (READ-ONLY ENFORCED)
// ==========================================
const EXCHANGE_PROVIDERS: Array<{
  id: ExchangeProviderId;
  name: string;
  method: string;
  securityNote: string;
  supportsPassphrase: boolean;
}> = [
  {
    id: 'okx',
    name: 'OKX',
    method: 'API Key Read-only d’abord · OAuth/Fast API après approbation',
    securityNote: 'Refus strict de Withdraw et Trade ; domaine régional et IP whitelist recommandés.',
    supportsPassphrase: true,
  },
  {
    id: 'binance',
    name: 'Binance',
    method: 'Clé API lecture USER_DATA',
    securityNote: 'Pas de TRADE ni WITHDRAW ; vérifier la disponibilité régionale.',
    supportsPassphrase: false,
  },
  {
    id: 'coinbase',
    name: 'Coinbase Advanced',
    method: 'Permission View uniquement',
    securityNote: 'Valider scopes View et endpoints de lecture.',
    supportsPassphrase: false,
  },
  {
    id: 'kraken',
    name: 'Kraken',
    method: 'Scopes de consultation (Query Funds)',
    securityNote: 'Validation stricte des permissions lecture seule.',
    supportsPassphrase: false,
  },
  {
    id: 'bybit',
    name: 'Bybit',
    method: 'Adaptateur CCXT Read-only',
    securityNote: 'Matrice de capacités vérifiée par endpoint.',
    supportsPassphrase: false,
  },
  {
    id: 'kucoin',
    name: 'KuCoin',
    method: 'Adaptateur CCXT Read-only',
    securityNote: 'Lecture seule ; passphrase requise.',
    supportsPassphrase: true,
  },
  {
    id: 'bitget',
    name: 'Bitget',
    method: 'Adaptateur CCXT Read-only',
    securityNote: 'Lecture seule ; passphrase requise.',
    supportsPassphrase: true,
  },
];

app.get('/api/v1/exchanges/providers', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({ providers: EXCHANGE_PROVIDERS });
});

app.get('/api/v1/exchanges', requireAuth, (req: AuthedRequest, res: Response) => {
  const list = store.exchanges.filter((e) => e.userId === req.user!.id).map(stripExchangeSecret);
  res.json({ exchanges: list });
});

app.post('/api/v1/exchanges/:provider/connect', requireAuth, requireVerifiedEmail, async (req: AuthedRequest, res: Response) => {
  const providerId = req.params.provider as ExchangeProviderId;
  const providerMeta = EXCHANGE_PROVIDERS.find((p) => p.id === providerId);
  if (!providerMeta) {
    res.status(404).json({ error: 'Fournisseur exchange non supporté.' });
    return;
  }

  // Quota par compte, selon le plan : borne les jeux de clés stockés et chiffrés.
  const ownExchanges = store.exchanges.filter((e) => e.userId === req.user!.id);
  const plan = getEffectivePlan(req.user!.id);
  const exchangeLimit = getPlanLimits(plan).exchanges;
  if (ownExchanges.length >= exchangeLimit) {
    appendAuditEvent(
      req.user!.id,
      maskEmail(req.user!.email),
      'EXCHANGE_CONNECT',
      'REJECTED',
      `Quota atteint (${ownExchanges.length}/${exchangeLimit} connexions, plan ${getPlanLabel(plan)})`
    );
    res.status(409).json({
      code: 'EXCHANGE_QUOTA_REACHED',
      plan,
      limit: exchangeLimit,
      error: `Limite de ${exchangeLimit} connexions exchange du plan ${getPlanLabel(plan)} atteinte. Supprimez une connexion ou passez à un plan supérieur.`,
    });
    return;
  }

  const { label, apiKey, apiSecret, passphrase, requestedPermissions, ipWhitelist, simulatedDemoBalance } = req.body ?? {};
  const isDemoSync = req.user!.isDemo || Boolean(simulatedDemoBalance);
  const perms: string[] = Array.isArray(requestedPermissions)
    ? requestedPermissions.map((p) => String(p).toUpperCase())
    : ['READ_ONLY'];

  // EX-02: Strict rejection if Withdraw or Trade permission is present
  if (perms.includes('WITHDRAW') || perms.includes('TRADE')) {
    appendAuditEvent(
      req.user!.id,
      maskEmail(req.user!.email),
      'EXCHANGE_CONNECT',
      'REJECTED',
      `Permission interdite détectée (${perms.filter((p) => p === 'WITHDRAW' || p === 'TRADE').join(', ')}) sur ${providerMeta.name}`
    );
    res.status(400).json({
      code: 'FORBIDDEN_PERMISSION',
      error: `Connexion refusée : les permissions Withdraw et Trade sont strictement interdites. Révoquez immédiatement cette clé chez ${providerMeta.name} et créez une clé Read-only uniquement.`,
    });
    return;
  }

  // EX-03: Neutral error on invalid secret, zero secrets in logs
  if (typeof apiKey !== 'string' || apiKey.trim().length < 6 || typeof apiSecret !== 'string' || apiSecret.trim().length < 8) {
    appendAuditEvent(
      req.user!.id,
      maskEmail(req.user!.email),
      'EXCHANGE_CONNECT',
      'ERROR',
      `Identifiants invalides pour ${providerMeta.name} (aucun secret journalisé)`
    );
    res.status(400).json({
      code: 'INVALID_CREDENTIALS',
      error: `Validation échouée auprès de ${providerMeta.name}. Vérifiez que la clé API et le secret sont valides et en lecture seule.`,
    });
    return;
  }

  if (providerMeta.supportsPassphrase && (typeof passphrase !== 'string' || passphrase.trim().length < 3)) {
    res.status(400).json({
      code: 'INVALID_CREDENTIALS',
      error: `Passphrase requise pour ${providerMeta.name}.`,
    });
    return;
  }

  // Test réel de la clé en lecture seule : seul le solde est lu, aucun ordre
  // ni retrait n'est tenté. Les connexions DEMO explicites gardent le chemin simulé.
  if (!isDemoSync) {
    const validation = await validateReadOnlyExchange(providerId, {
      apiKey: apiKey.trim(),
      apiSecret: apiSecret.trim(),
      passphrase: typeof passphrase === 'string' && passphrase.trim() ? passphrase.trim() : undefined,
    });
    if (!validation.ok) {
      appendAuditEvent(
        req.user!.id,
        maskEmail(req.user!.email),
        'EXCHANGE_CONNECT',
        'REJECTED',
        `Validation lecture seule échouée pour ${providerMeta.name}${validation.forbidden ? ' (permission interdite détectée)' : ''}`
      );
      res.status(validation.forbidden ? 403 : 400).json({
        code: validation.forbidden ? 'FORBIDDEN_PERMISSION' : 'INVALID_CREDENTIALS',
        error: validation.error ?? `Validation lecture seule échouée auprès de ${providerMeta.name}.`,
      });
      return;
    }
  }

  const now = new Date().toISOString();
  const syncedVal = Number.isFinite(Number(simulatedDemoBalance)) && Number(simulatedDemoBalance) >= 0
    ? Number(simulatedDemoBalance)
    : 0;

  // L'identifiant est généré avant le chiffrement : il entre dans l'AAD, donc
  // une enveloppe copiée sur une autre connexion (autre compte, autre id) ne
  // se déchiffre plus.
  const exchangeId = `ex-${crypto.randomUUID()}`;
  const envelope = encryptSecretEnvelope(
    JSON.stringify({
      apiKey: apiKey.trim(),
      apiSecret: apiSecret.trim(),
      passphrase: typeof passphrase === 'string' ? passphrase.trim() : undefined,
    }),
    secretEnvelopeAad(req.user!.id, `exchange:${exchangeId}`)
  );

  const created: StoredExchange = {
    id: exchangeId,
    userId: req.user!.id,
    provider: providerId,
    providerName: providerMeta.name,
    label: typeof label === 'string' && label.trim() ? label.trim().slice(0, 48) : `${providerMeta.name} Read-only`,
    maskedAccount: `${providerId}_${maskKeyId(apiKey.trim())}`,
    authMethod: 'API_KEY_READ_ONLY',
    scopes: isDemoSync ? ['READ_ONLY', 'BALANCE_VIEW', 'DEMO'] : ['READ_ONLY', 'BALANCE_VIEW'],
    ipWhitelist: typeof ipWhitelist === 'string' && ipWhitelist.trim() ? ipWhitelist.trim() : null,
    status: 'CONNECTED',
    errorMessage: null,
    syncedCapitalUsdt: syncedVal,
    lastValidatedAtUtc: now,
    lastSyncAtUtc: isDemoSync ? now : null,
    isDemo: isDemoSync,
    assets: syncedVal > 0 ? [{ asset: 'USDT', amount: syncedVal, valueUsdt: syncedVal, priceTimestampUtc: now }] : [],
    encryptedCredentialsRef: envelope,
  };

  store.exchanges.push(created);
  saveStore();
  appendAuditEvent(
    req.user!.id,
    maskEmail(req.user!.email),
    'EXCHANGE_CONNECT',
    'SUCCESS',
    `${providerMeta.name} connecté (${created.maskedAccount}) en lecture seule`
  );
  res.status(201).json({ exchange: stripExchangeSecret(created) });
});

app.post('/api/v1/exchanges/:id/test', requireAuth, requireVerifiedEmail, async (req: AuthedRequest, res: Response) => {
  const ex = store.exchanges.find((e) => e.id === req.params.id && e.userId === req.user!.id);
  if (!ex) {
    res.status(404).json({ error: 'Connexion exchange introuvable.' });
    return;
  }
  const simulateMode = req.body?.simulate;
  const now = new Date().toISOString();

  if (simulateMode === 'PERMISSION_MISMATCH') {
    ex.status = 'PERMISSION_MISMATCH';
    ex.errorMessage = 'Scope Withdraw détecté lors de la revérification : synchronisation bloquée. Révoquez et recréez une clé Read-only.';
  } else if (simulateMode === 'REVOKED') {
    ex.status = 'REVOKED';
    ex.errorMessage = 'Clé révoquée ou expirée côté fournisseur. Reconnectez une clé Read-only.';
  } else if (ex.isDemo) {
    ex.status = 'CONNECTED';
    ex.errorMessage = null;
    ex.lastValidatedAtUtc = now;
  } else {
    const plaintext = decryptSecretEnvelope(ex.encryptedCredentialsRef, secretEnvelopeAad(ex.userId, `exchange:${ex.id}`));
    if (!plaintext) {
      ex.status = 'REVOKED';
      ex.errorMessage = 'Identifiants illisibles : reconnectez la clé.';
    } else {
      try {
        const creds = JSON.parse(plaintext) as { apiKey?: string; apiSecret?: string; passphrase?: string };
        const validation =
          creds.apiKey && creds.apiSecret
            ? await validateReadOnlyExchange(ex.provider, {
                apiKey: creds.apiKey,
                apiSecret: creds.apiSecret,
                passphrase: creds.passphrase,
              })
            : { ok: false, error: 'Clé API ou secret manquant.' };
        if (!validation.ok) {
          ex.status = 'forbidden' in validation && validation.forbidden ? 'PERMISSION_MISMATCH' : 'REVOKED';
          ex.errorMessage = validation.error ?? 'Validation de la clé échouée.';
        } else {
          ex.status = 'CONNECTED';
          ex.errorMessage = null;
          ex.lastValidatedAtUtc = now;
        }
      } catch {
        ex.status = 'REVOKED';
        ex.errorMessage = 'Identifiants stockés illisibles.';
      }
    }
  }

  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'EXCHANGE_TEST_PERMS', ex.status === 'CONNECTED' ? 'SUCCESS' : 'REJECTED', `${ex.providerName} ${ex.status}`);
  res.json({
    exchange: stripExchangeSecret(ex),
    verificationLimit: 'Vérification basée sur les scopes déclarés et endpoints de lecture autorisés (aucune tentative d’ordre ni de retrait).',
  });
});

app.post('/api/v1/exchanges/:id/sync', requireAuth, requireVerifiedEmail, async (req: AuthedRequest, res: Response) => {
  const ex = store.exchanges.find((e) => e.id === req.params.id && e.userId === req.user!.id);
  if (!ex) {
    res.status(404).json({ error: 'Connexion exchange introuvable.' });
    return;
  }
  if (ex.status === 'PERMISSION_MISMATCH' || ex.status === 'REVOKED') {
    res.status(403).json({
      error: ex.errorMessage || 'Synchronisation bloquée en raison du statut de permissions.',
    });
    return;
  }

  // Les connexions DEMO n'ont pas d'identifiants réels : on conserve la simulation.
  if (!ex.isDemo && isProviderSupported(ex.provider)) {
    const fx = await getMarketPricesSnapshot();
    const outcome = await syncExchangeBalances(ex, fx);

    if (!outcome.ok) {
      ex.errorMessage = outcome.error ?? 'Échec de synchronisation.';
      // Une clé refusée par la plateforme ne doit pas rester « connectée ».
      if (outcome.credentialsRejected) ex.status = 'REVOKED';
      saveStore();
      appendAuditEvent(
        req.user!.id,
        maskEmail(req.user!.email),
        'EXCHANGE_SYNC',
        'ERROR',
        `${ex.providerName}: ${ex.errorMessage}`
      );
      res.status(502).json({
        error: `Synchronisation impossible : ${ex.errorMessage}`,
        exchange: stripExchangeSecret(ex),
      });
      return;
    }

    const syncedAt = new Date().toISOString();
    ex.syncedCapitalUsdt = outcome.syncedCapitalUsdt;
    ex.assets = outcome.assets;
    ex.lastSyncAtUtc = syncedAt;
    ex.lastValidatedAtUtc = syncedAt;
    ex.status = 'CONNECTED';
    ex.errorMessage = null;
    saveStore();
    appendAuditEvent(
      req.user!.id,
      maskEmail(req.user!.email),
      'EXCHANGE_SYNC',
      'SUCCESS',
      `${ex.providerName} (${ex.maskedAccount}) : ${outcome.assets.length} actif(s), ${outcome.syncedCapitalUsdt} USDT`
    );
    res.json({
      exchange: stripExchangeSecret(ex),
      sync: { assets: outcome.assets.length, syncedCapitalUsdt: outcome.syncedCapitalUsdt },
    });
    return;
  }

  ex.lastSyncAtUtc = new Date().toISOString();
  ex.status = 'CONNECTED';
  ex.errorMessage = null;
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'EXCHANGE_SYNC', 'SUCCESS', `${ex.providerName} synchronisé (${ex.maskedAccount})`);
  res.json({ exchange: stripExchangeSecret(ex) });
});

app.delete('/api/v1/exchanges/:id', requireAuth, requireVerifiedEmail, (req: AuthedRequest, res: Response) => {
  const idx = store.exchanges.findIndex((e) => e.id === req.params.id && e.userId === req.user!.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Connexion exchange introuvable.' });
    return;
  }
  const removed = store.exchanges[idx];
  // Cryptographic purge of secret envelope before removal
  removed.encryptedCredentialsRef = '';
  store.exchanges.splice(idx, 1);
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'EXCHANGE_DISCONNECT', 'SUCCESS', `${removed.providerName} purgé (${removed.maskedAccount})`);
  res.json({
    ok: true,
    revocationGuide: `Secret purgé côté serveur. Pensez à supprimer définitivement la clé ${removed.maskedAccount} dans le portail API de ${removed.providerName}.`,
  });
});

// ==========================================
// ABONNEMENT MENSUEL & PAIEMENT NOWPAYMENTS
// ==========================================
// Fonctionnalités payantes : trading réel (connexion, mandat, ordres),
// robots en mode REAL et ouverture d'un wallet en garde. La consultation, la
// simulation et la sortie des fonds restent toujours accessibles.
function requireActiveSubscription(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentification requise.' });
    return;
  }
  if (!isSubscriptionActive(req.user.id)) {
    res.status(403).json({
      code: 'SUBSCRIPTION_REQUIRED',
      error: 'Un abonnement mensuel actif est requis pour cette fonctionnalité. Activez-le dans Paramètres → Abonnement.',
      subscription: getSubscriptionView(req.user),
    });
    return;
  }
  next();
}

app.get('/api/v1/billing', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json(getSubscriptionView(req.user!));
});

app.post('/api/v1/billing/checkout', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const requestedPlan = typeof req.body?.plan === 'string' ? req.body.plan : undefined;
  try {
    const result = await createNowpaymentsInvoice({
      user,
      baseUrl: getAppBaseUrl(req),
      plan: requestedPlan as 'PRO' | 'VIP' | undefined,
    });
    appendAuditEvent(
      user.id,
      maskEmail(user.email),
      'BILLING_INVOICE_CREATE',
      'SUCCESS',
      `Facture NOWPayments ${result.payment.id} · plan ${result.payment.plan} · ${result.payment.amountUsd} USD · ${result.payment.periodDays} jours${result.reused ? ' (réutilisée)' : ''}`
    );
    res.status(result.reused ? 200 : 201).json({
      payment: result.payment,
      invoiceUrl: result.payment.invoiceUrl,
      reused: result.reused,
      subscription: getSubscriptionView(user),
    });
  } catch (error) {
    if (error instanceof BillingError) {
      if (error.code !== 'DEMO_SUBSCRIPTION_NOT_ALLOWED') {
        appendAuditEvent(user.id, maskEmail(user.email), 'BILLING_INVOICE_CREATE', 'REJECTED', `${error.code}: ${error.message}`);
      }
      res.status(error.httpStatus).json({ code: error.code, error: error.message });
      return;
    }
    logError('billing:checkout', error);
    res.status(500).json({ code: 'BILLING_ERROR', error: 'Création de la facture impossible.' });
  }
});

// IPN NOWPayments : route machine à machine, hors session, signature HMAC-SHA512.
// Toujours répondre 200 après traitement d'une notification signée valide, pour
// éviter les renvois en boucle. Les doublons sont idempotents.
app.post('/api/v1/billing/nowpayments/ipn', (req: Request, res: Response) => {
  const secret = process.env.NOWPAYMENTS_IPN_SECRET?.trim() || '';
  if (secret.length < 8) {
    res.status(503).json({ error: 'NOWPAYMENTS_IPN_SECRET absent ou trop court.' });
    return;
  }
  const rawSignature = req.headers['x-nowpayments-sig'];
  const signature = Array.isArray(rawSignature) ? rawSignature[0] : String(rawSignature ?? '');
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'Corps IPN invalide.' });
    return;
  }
  const rawBody = (req as Request & { rawBody?: string }).rawBody ?? null;
  if (!verifyNowpaymentsSignature({ rawBody, body, signature, secret })) {
    logEvent('warn', 'billing_ipn_bad_signature', {});
    res.status(401).json({ error: 'Signature IPN invalide.' });
    return;
  }
  const result = applyNowpaymentsIpn(body as Record<string, unknown>);
  const billedUser = result.payment ? store.users.find((u) => u.id === result.payment!.userId) : undefined;
  if (result.payment && billedUser) {
    const actor = maskEmail(billedUser.email);
    if (result.outcome === 'ACTIVATED') {
      appendAuditEvent(billedUser.id, actor, 'BILLING_SUBSCRIPTION_ACTIVATED', 'SUCCESS', result.detail);
    } else if (result.outcome === 'MISMATCH') {
      appendAuditEvent(billedUser.id, actor, 'BILLING_IPN_MISMATCH', 'REJECTED', result.detail);
    } else if (result.outcome === 'STATUS_UPDATED') {
      appendAuditEvent(billedUser.id, actor, 'BILLING_IPN_STATUS', 'SUCCESS', result.detail);
    }
  }
  res.json({ ok: true, outcome: result.outcome, activated: result.outcome === 'ACTIVATED' });
});

// ==========================================
// PHASE 12 — PASSAGE AU RÉEL (ORDRES MANUELS UNIQUEMENT)
// ==========================================
function stripRealSecret(conn: (typeof store.realConnections)[number]) {
  const { encryptedCredentialsRef: _secret, ...safe } = conn;
  return safe;
}

function pushRealAlert(
  user: StoredUser,
  title: string,
  message: string,
  severity: 'INFO' | 'WARNING' | 'ERROR' | 'CONFIRMED'
): void {
  store.alerts.unshift({
    id: `alt-${crypto.randomUUID()}`,
    userId: user.id,
    type: 'REAL_TRADING_EVENT',
    title,
    message,
    severity,
    read: false,
    createdAtUtc: new Date().toISOString(),
    isDemo: user.isDemo,
  });
}

function buildRealSnapshot(user: StoredUser): RealTradingSnapshot {
  const config = realConfigFor(user);
  const subscriptionActive = isSubscriptionActive(user.id);
  const disabledReason = user.isDemo
    ? 'Compte DEMO : le trading réel est interdit. Créez un compte réel vérifié.'
    : !config.enabled
      ? realTradingDisabledReason(config)
      : !subscriptionActive
        ? 'Abonnement mensuel inactif : activez l’abonnement dans Paramètres → Abonnement pour utiliser le trading réel.'
        : null;
  return {
    enabled: config.enabled && !user.isDemo && subscriptionActive,
    disabledReason,
    subscriptionActive,
    limits: {
      maxOrderUsdt: config.maxOrderUsdt,
      maxDailyUsdt: config.maxDailyUsdt,
      maxOrdersPerDay: config.maxOrdersPerDay,
      mandateHours: config.mandateHours,
    },
    connections: store.realConnections.filter((c) => c.userId === user.id).map(stripRealSecret),
    mandate: store.realMandates.find((m) => m.userId === user.id) ?? null,
    orders: store.realOrders.filter((o) => o.userId === user.id).slice(0, 100),
    phrases: REAL_PHRASES,
    disclaimer: REAL_DISCLAIMER,
  };
}

function revokeRealMandate(userId: string, reason: string): boolean {
  const mandate = store.realMandates.find((m) => m.userId === userId);
  if (!mandate || !mandate.active) return false;
  mandate.active = false;
  mandate.revokedAtUtc = new Date().toISOString();
  mandate.revokeReason = reason;
  return true;
}

app.get('/api/v1/real', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json(buildRealSnapshot(req.user!));
});

app.post('/api/v1/real/connections/:provider/connect', requireAuth, requireVerifiedEmail, requireActiveSubscription, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const config = realConfigFor(user);
  if (user.isDemo) {
    res.status(403).json({ error: 'Compte DEMO : le trading réel est interdit.' });
    return;
  }
  if (!config.enabled) {
    res.status(403).json({ error: realTradingDisabledReason(config), code: 'REAL_TRADING_DISABLED' });
    return;
  }
  const providerId = req.params.provider as ExchangeProviderId;
  const providerMeta = EXCHANGE_PROVIDERS.find((p) => p.id === providerId);
  if (!providerMeta) {
    res.status(404).json({ error: 'Fournisseur exchange non supporté.' });
    return;
  }
  const own = store.realConnections.filter((c) => c.userId === user.id);
  const plan = getEffectivePlan(user.id);
  const realConnectionLimit = getPlanLimits(plan).realConnections;
  if (own.length >= realConnectionLimit) {
    res.status(409).json({
      code: 'REAL_CONNECTION_QUOTA_REACHED',
      plan,
      limit: realConnectionLimit,
      error: `Limite de ${realConnectionLimit} connexion(s) réelle(s) du plan ${getPlanLabel(plan)} atteinte. Supprimez une connexion ou passez à un plan supérieur.`,
    });
    return;
  }
  const { label, apiKey, apiSecret, passphrase, ipWhitelist, requestedPermissions, acceptRisk, confirmText, password } = req.body ?? {};
  if (typeof password !== 'string' || !verifyPassword(password, user.passwordHash)) {
    res.status(403).json({ error: 'Mot de passe incorrect.' });
    return;
  }
  if (acceptRisk !== true || typeof confirmText !== 'string' || confirmText.trim() !== REAL_PHRASES.connect) {
    res.status(400).json({ error: `Cochez l’acceptation du risque et saisissez la phrase « ${REAL_PHRASES.connect} ».` });
    return;
  }
  const perms: string[] = Array.isArray(requestedPermissions)
    ? requestedPermissions.map((p) => String(p).toUpperCase())
    : ['TRADE'];
  if (perms.includes('WITHDRAW')) {
    appendAuditEvent(user.id, maskEmail(user.email), 'REAL_CONNECT', 'REJECTED', `Permission WITHDRAW refusée (${providerMeta.name})`);
    res.status(400).json({
      code: 'FORBIDDEN_WITHDRAW',
      error: 'Clé refusée : la permission WITHDRAW est strictement interdite. Créez une clé avec lecture et trading uniquement, sans retrait.',
    });
    return;
  }
  if (!perms.includes('TRADE') || perms.some((p) => !['READ', 'READ_ONLY', 'TRADE'].includes(p))) {
    res.status(400).json({
      code: 'INVALID_REAL_PERMISSIONS',
      error: 'Déclarez une clé avec les permissions lecture et TRADE, sans WITHDRAW ni autre droit.',
    });
    return;
  }
  if (typeof apiKey !== 'string' || apiKey.trim().length < 6 || typeof apiSecret !== 'string' || apiSecret.trim().length < 8) {
    res.status(400).json({ code: 'INVALID_CREDENTIALS', error: `Clé ou secret invalide pour ${providerMeta.name}.` });
    return;
  }
  if (providerMeta.supportsPassphrase && (typeof passphrase !== 'string' || passphrase.trim().length < 3)) {
    res.status(400).json({ code: 'INVALID_CREDENTIALS', error: `Passphrase requise pour ${providerMeta.name}.` });
    return;
  }
  const credentials = {
    apiKey: apiKey.trim(),
    apiSecret: apiSecret.trim(),
    passphrase: typeof passphrase === 'string' && passphrase.trim() ? passphrase.trim() : undefined,
  };
  const secrets = [credentials.apiKey, credentials.apiSecret, credentials.passphrase ?? ''];
  let client: Awaited<ReturnType<typeof createRealExchangeClient>> | null = null;
  let quoteBalance: number | null = null;
  try {
    client = await createRealExchangeClient(providerId, credentials);
    const balance = await client.fetchBalance();
    const total = balance?.total ?? {};
    const quote = ['USDT', 'USDC', 'FDUSD'].reduce((sum, asset) => {
      const value = Number(total[asset]);
      return sum + (Number.isFinite(value) ? value : 0);
    }, 0);
    quoteBalance = Number(quote.toFixed(4));
  } catch (error) {
    const message = sanitizeRealError(error instanceof Error ? error.message : String(error), secrets);
    appendAuditEvent(user.id, maskEmail(user.email), 'REAL_CONNECT', 'ERROR', `${providerMeta.name} : validation des clés impossible (${message})`);
    res.status(502).json({ error: `Validation des clés impossible auprès de ${providerMeta.name} : ${message}` });
    return;
  } finally {
    try {
      client?.close?.();
    } catch {
      // fermeture best-effort
    }
  }
  const exchangeId = `rconn-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const created = {
    id: exchangeId,
    userId: user.id,
    provider: providerId,
    providerName: providerMeta.name,
    label: typeof label === 'string' && label.trim() ? label.trim().slice(0, 48) : `${providerMeta.name} Réel`,
    maskedAccount: `${providerId}_${maskKeyId(credentials.apiKey)}`,
    scopes: ['READ', 'TRADE'],
    ipWhitelist: typeof ipWhitelist === 'string' && ipWhitelist.trim() ? ipWhitelist.trim() : null,
    status: 'CONNECTED' as const,
    errorMessage: null,
    lastValidatedAtUtc: now,
    lastBalanceUsdt: quoteBalance,
    createdAtUtc: now,
    encryptedCredentialsRef: encryptSecretEnvelope(
      JSON.stringify(credentials),
      secretEnvelopeAad(user.id, `real:${exchangeId}`)
    ),
  };
  store.realConnections.push(created);
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'REAL_CONNECT', 'SUCCESS', `${providerMeta.name} réel connecté (${created.maskedAccount}), solde USDT/USDC : ${quoteBalance ?? 'n/d'}`);
  pushRealAlert(user, 'Connexion réelle ajoutée', `${providerMeta.name} (${created.maskedAccount}) connecté pour le trading réel. Clé sans retrait exigée.`, 'WARNING');
  res.status(201).json({ connection: stripRealSecret(created), snapshot: buildRealSnapshot(user) });
});

app.delete('/api/v1/real/connections/:id', requireAuth, requireVerifiedEmail, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.isDemo) {
    res.status(403).json({ error: 'Compte DEMO : le trading réel est interdit.' });
    return;
  }
  const idx = store.realConnections.findIndex((c) => c.id === req.params.id && c.userId === user.id);
  if (idx < 0) {
    res.status(404).json({ error: 'Connexion réelle introuvable.' });
    return;
  }
  const removed = store.realConnections[idx];
  removed.encryptedCredentialsRef = '';
  store.realConnections.splice(idx, 1);
  if (!store.realConnections.some((c) => c.userId === user.id && c.status === 'CONNECTED')) {
    revokeRealMandate(user.id, 'Connexion réelle supprimée');
  }
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'REAL_DISCONNECT', 'SUCCESS', `${removed.providerName} (${removed.maskedAccount}) purgé`);
  res.json({ ok: true, snapshot: buildRealSnapshot(user) });
});

function armRealMandate(req: AuthedRequest, res: Response, auto: boolean): void {
  const user = req.user!;
  const config = realConfigFor(user);
  if (user.isDemo) {
    res.status(403).json({ error: 'Compte DEMO : le trading réel est interdit.' });
    return;
  }
  if (!config.enabled) {
    res.status(403).json({ error: realTradingDisabledReason(config), code: 'REAL_TRADING_DISABLED' });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (typeof body.password !== 'string' || !verifyPassword(body.password, user.passwordHash)) {
    res.status(403).json({ error: 'Mot de passe incorrect.' });
    return;
  }
  const phrase = auto ? REAL_PHRASES.auto : REAL_PHRASES.arm;
  if (typeof body.confirmText !== 'string' || body.confirmText.trim() !== phrase) {
    res.status(400).json({
      code: 'CONFIRM_PHRASE_REQUIRED',
      error: `Saisissez la phrase « ${phrase} » pour armer le mandat réel${auto ? ' automatique' : ''}.`,
    });
    return;
  }
  const hasConnection = store.realConnections.some((c) => c.userId === user.id && c.status === 'CONNECTED');
  if (!hasConnection) {
    res.status(409).json({ error: 'Connectez d’abord une clé réelle valide (lecture + TRADE, sans WITHDRAW).' });
    return;
  }
  const limits = validateMandateLimits(
    { maxOrderUsdt: body.maxOrderUsdt, maxDailyUsdt: body.maxDailyUsdt, maxOrdersPerDay: body.maxOrdersPerDay },
    config
  );
  if (!limits.ok) {
    res.status(400).json({ error: limits.error });
    return;
  }
  const { maxOrderUsdt, maxDailyUsdt, maxOrdersPerDay } = limits.value;
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAtUtc = new Date(now.getTime() + config.mandateHours * 3600_000).toISOString();
  const existing = store.realMandates.find((m) => m.userId === user.id);
  let mandate: RealTradingMandate;
  if (existing) {
    existing.active = true;
    existing.armedAtUtc = nowIso;
    existing.expiresAtUtc = expiresAtUtc;
    existing.maxOrderUsdt = maxOrderUsdt;
    existing.maxDailyUsdt = maxDailyUsdt;
    existing.maxOrdersPerDay = maxOrdersPerDay;
    existing.autoAllowed = auto;
    existing.revokedAtUtc = null;
    existing.revokeReason = null;
    mandate = existing;
  } else {
    mandate = {
      id: `rtm-${crypto.randomUUID()}`,
      userId: user.id,
      active: true,
      armedAtUtc: nowIso,
      expiresAtUtc,
      maxOrderUsdt,
      maxDailyUsdt,
      maxOrdersPerDay,
      autoAllowed: auto,
      revokedAtUtc: null,
      revokeReason: null,
    };
    store.realMandates.push(mandate);
  }
  saveStore();
  appendAuditEvent(
    user.id,
    maskEmail(user.email),
    'REAL_ARM',
    'SUCCESS',
    `Mandat réel${auto ? ' automatique (robots)' : ' manuel'} armé : ${maxOrderUsdt} USDT/ordre, ${maxDailyUsdt} USDT/jour, ${maxOrdersPerDay} ordres/jour, expire ${expiresAtUtc}`
  );
  pushRealAlert(
    user,
    auto ? 'Robots réels autorisés' : 'Trading réel armé',
    `Mandat actif jusqu’à ${expiresAtUtc}. Plafond ${maxOrderUsdt} USDT par ordre.${auto ? ' Les robots peuvent passer des ordres réels automatiquement dans ces plafonds.' : ''}`,
    'WARNING'
  );
  res.json({ mandate, snapshot: buildRealSnapshot(user) });
}

app.post('/api/v1/real/arm', requireAuth, requireVerifiedEmail, requireActiveSubscription, (req: AuthedRequest, res: Response) => {
  armRealMandate(req, res, false);
});

app.post('/api/v1/real/arm-auto', requireAuth, requireVerifiedEmail, requireActiveSubscription, (req: AuthedRequest, res: Response) => {
  armRealMandate(req, res, true);
});

app.post('/api/v1/real/disarm', requireAuth, requireVerifiedEmail, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const changed = revokeRealMandate(user.id, 'Désarmement manuel');
  if (changed) {
    saveStore();
    appendAuditEvent(user.id, maskEmail(user.email), 'REAL_DISARM', 'SUCCESS', 'Mandat réel désarmé');
  }
  res.json({ ok: true, changed, snapshot: buildRealSnapshot(user) });
});

app.post('/api/v1/real/halt', requireAuth, requireVerifiedEmail, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const changed = revokeRealMandate(user.id, 'Arrêt d’urgence');
  if (changed) {
    saveStore();
    appendAuditEvent(user.id, maskEmail(user.email), 'REAL_HALT', 'SUCCESS', 'Arrêt d’urgence : mandat réel révoqué');
    pushRealAlert(user, 'Arrêt d’urgence réel', 'Mandat révoqué : aucun nouvel ordre réel ne sera envoyé. Les ordres ouverts restent à annuler chez l’exchange.', 'ERROR');
  }
  res.json({ ok: true, changed, snapshot: buildRealSnapshot(user) });
});

app.post('/api/v1/real/orders', requireAuth, requireVerifiedEmail, requireActiveSubscription, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const config = realConfigFor(user);
  if (user.isDemo) {
    res.status(403).json({ error: 'Compte DEMO : le trading réel est interdit.' });
    return;
  }
  if (!config.enabled) {
    res.status(403).json({ error: realTradingDisabledReason(config), code: 'REAL_TRADING_DISABLED' });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (typeof body.password !== 'string' || !verifyPassword(body.password, user.passwordHash)) {
    res.status(403).json({ error: 'Mot de passe incorrect.' });
    return;
  }
  const validated = validateRealOrderInput(body);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }
  const now = new Date();
  const dayKey = now.toISOString().slice(0, 10);
  const todayOrders = store.realOrders.filter(
    (o) => o.userId === user.id && o.createdAtUtc.slice(0, 10) === dayKey && !['FAILED', 'REJECTED', 'CANCELED'].includes(o.status)
  );
  const mandate = store.realMandates.find((m) => m.userId === user.id) ?? null;
  const guard = evaluateRealOrderGuardrails({
    config,
    mandate: mandate ? { active: mandate.active, expiresAtUtc: mandate.expiresAtUtc, maxOrderUsdt: mandate.maxOrderUsdt, maxDailyUsdt: mandate.maxDailyUsdt, maxOrdersPerDay: mandate.maxOrdersPerDay } : null,
    amountUsdt: validated.value.amountUsdt,
    dayOrdersCount: todayOrders.length,
    dayNotionalUsdt: todayOrders.reduce((sum, o) => sum + o.amountUsdt, 0),
    now,
  });
  if (!guard.ok) {
    res.status(409).json({ error: guard.error });
    return;
  }
  const conn = store.realConnections.find((c) => c.id === body.connectionId && c.userId === user.id);
  if (!conn) {
    res.status(404).json({ error: 'Connexion réelle introuvable.' });
    return;
  }
  if (conn.status !== 'CONNECTED') {
    res.status(409).json({ error: `Connexion réelle indisponible (${conn.status}). Reconnectez une clé valide.` });
    return;
  }
  let idempotencyKey = typeof body.idempotencyKey === 'string' && /^[A-Za-z0-9:_-]{8,80}$/.test(body.idempotencyKey)
    ? body.idempotencyKey
    : `manual-${crypto.randomUUID()}`;
  const duplicate = store.realOrders.find((o) => o.userId === user.id && o.idempotencyKey === idempotencyKey);
  if (duplicate) {
    res.json({ order: duplicate, snapshot: buildRealSnapshot(user), duplicate: true });
    return;
  }
  let credentials: { apiKey?: string; apiSecret?: string; passphrase?: string };
  try {
    const plaintext = decryptSecretEnvelope(conn.encryptedCredentialsRef, secretEnvelopeAad(user.id, `real:${conn.id}`));
    if (!plaintext) throw new Error('empty');
    credentials = JSON.parse(plaintext);
  } catch {
    res.status(500).json({ error: 'Identifiants réels illisibles. Reconnectez la clé.' });
    return;
  }
  if (!credentials.apiKey || !credentials.apiSecret) {
    res.status(500).json({ error: 'Identifiants réels incomplets. Reconnectez la clé.' });
    return;
  }
  const secrets = [credentials.apiKey, credentials.apiSecret, credentials.passphrase ?? ''];
  const order: RealOrder = {
    id: `rord-${crypto.randomUUID()}`,
    userId: user.id,
    connectionId: conn.id,
    provider: conn.provider,
    symbol: validated.value.symbol,
    side: validated.value.side,
    type: validated.value.type,
    amountUsdt: validated.value.amountUsdt,
    baseQuantity: 0,
    limitPrice: validated.value.type === 'LIMIT' ? validated.value.limitPrice : null,
    status: 'PENDING',
    exchangeOrderId: null,
    filledQuantity: 0,
    averagePrice: null,
    feeUsdt: null,
    idempotencyKey,
    errorMessage: null,
    createdAtUtc: now.toISOString(),
    updatedAtUtc: now.toISOString(),
    isReal: true,
  };
  store.realOrders.unshift(order);
  saveStore();
  let client: Awaited<ReturnType<typeof createRealExchangeClient>> | null = null;
  let result;
  try {
    client = await createRealExchangeClient(conn.provider, {
      apiKey: credentials.apiKey,
      apiSecret: credentials.apiSecret,
      passphrase: credentials.passphrase,
    });
    result = await executeRealOrder(client, validated.value);
  } catch (error) {
    result = {
      ok: false,
      baseQuantity: 0,
      referencePrice: null,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    try {
      client?.close?.();
    } catch {
      // fermeture best-effort
    }
  }
  order.updatedAtUtc = new Date().toISOString();
  order.baseQuantity = result.baseQuantity;
  if (result.ok) {
    order.status = result.status ?? 'SUBMITTED';
    order.exchangeOrderId = result.exchangeOrderId ?? null;
    order.filledQuantity = result.filledQuantity ?? 0;
    order.averagePrice = result.averagePrice ?? null;
    order.feeUsdt = result.feeUsdt ?? null;
    saveStore();
    appendAuditEvent(user.id, maskEmail(user.email), 'REAL_ORDER', 'SUCCESS', `${order.side} ${order.symbol} ${order.amountUsdt} USDT (${order.status}) sur ${conn.providerName}`);
    pushRealAlert(user, 'Ordre réel envoyé', `${order.side} ${order.symbol} · ${order.amountUsdt} USDT → ${order.status} (${conn.providerName}).`, 'CONFIRMED');
    res.status(201).json({ order, snapshot: buildRealSnapshot(user) });
    return;
  }
  const sanitized = sanitizeRealError(result.error ?? 'Erreur inconnue', secrets) || 'Erreur exchange.';
  order.status = result.credentialsRejected ? 'REJECTED' : 'FAILED';
  order.errorMessage = sanitized;
  if (result.credentialsRejected) {
    conn.status = 'REVOKED';
    conn.errorMessage = 'Clés refusées par l’exchange lors d’un ordre réel.';
    revokeRealMandate(user.id, 'Clés réelles refusées');
  }
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'REAL_ORDER', 'ERROR', `${order.side} ${order.symbol} ${order.amountUsdt} USDT : ${sanitized}`);
  pushRealAlert(user, 'Ordre réel non exécuté', `${order.side} ${order.symbol} ${order.amountUsdt} USDT : ${sanitized}`, 'ERROR');
  res.status(502).json({ error: `Ordre réel non exécuté : ${sanitized}`, order, snapshot: buildRealSnapshot(user) });
});

app.post('/api/v1/real/orders/:id/cancel', requireAuth, requireVerifiedEmail, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  if (user.isDemo) {
    res.status(403).json({ error: 'Compte DEMO : le trading réel est interdit.' });
    return;
  }
  const order = store.realOrders.find((o) => o.id === req.params.id && o.userId === user.id);
  if (!order) {
    res.status(404).json({ error: 'Ordre réel introuvable.' });
    return;
  }
  if (!['SUBMITTED', 'PARTIALLY_FILLED'].includes(order.status) || !order.exchangeOrderId) {
    res.status(409).json({ error: 'Cet ordre ne peut plus être annulé (statut terminal ou non envoyé).' });
    return;
  }
  const conn = store.realConnections.find((c) => c.id === order.connectionId && c.userId === user.id);
  if (!conn) {
    res.status(409).json({ error: 'Connexion réelle introuvable pour cet ordre.' });
    return;
  }
  let credentials: { apiKey?: string; apiSecret?: string; passphrase?: string };
  try {
    const plaintext = decryptSecretEnvelope(conn.encryptedCredentialsRef, secretEnvelopeAad(user.id, `real:${conn.id}`));
    if (!plaintext) throw new Error('empty');
    credentials = JSON.parse(plaintext);
  } catch {
    res.status(500).json({ error: 'Identifiants réels illisibles. Reconnectez la clé.' });
    return;
  }
  if (!credentials.apiKey || !credentials.apiSecret) {
    res.status(500).json({ error: 'Identifiants réels incomplets.' });
    return;
  }
  const secrets = [credentials.apiKey, credentials.apiSecret, credentials.passphrase ?? ''];
  let client: Awaited<ReturnType<typeof createRealExchangeClient>> | null = null;
  let outcome: { ok: boolean; error?: string } = { ok: false, error: 'Erreur inconnue.' };
  try {
    client = await createRealExchangeClient(conn.provider, credentials as { apiKey: string; apiSecret: string; passphrase?: string });
    outcome = await cancelRealOrderWithClient(client, order.exchangeOrderId, order.symbol);
  } catch (error) {
    outcome = { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    try {
      client?.close?.();
    } catch {
      // fermeture best-effort
    }
  }
  if (!outcome.ok) {
    const sanitized = sanitizeRealError(outcome.error ?? 'Erreur inconnue', secrets);
    appendAuditEvent(user.id, maskEmail(user.email), 'REAL_ORDER_CANCEL', 'ERROR', `${order.symbol} : ${sanitized}`);
    res.status(502).json({ error: `Annulation impossible : ${sanitized}` });
    return;
  }
  order.status = 'CANCELED';
  order.updatedAtUtc = new Date().toISOString();
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'REAL_ORDER_CANCEL', 'SUCCESS', `${order.symbol} ordre ${order.exchangeOrderId} annulé`);
  pushRealAlert(user, 'Ordre réel annulé', `${order.symbol} · ordre ${order.exchangeOrderId} annulé.`, 'INFO');
  res.json({ order, snapshot: buildRealSnapshot(user) });
});

// ==========================================
// NON-CUSTODIAL WALLETS & TRANSFER CENTER
// ==========================================
const CUSTODY_DISCLAIMER =
  'Wallet en garde étape 1 : registre interne sans clé privée et sans transaction on-chain. Les dépôts et virements vers l’exchange sont déclarés puis confirmés par l’opérateur. Aucun fonds réel n’est encore détenu à ce stade.';

const CUSTODY_EVM_DISCLAIMER =
  'Wallet en garde EVM : l’application génère et conserve une clé privée chiffrée, puis signe de vraies transactions ERC-20 on-chain. Vous devez alimenter l’adresse en jeton natif (ETH) pour payer le gaz. Ne déposez que des fonds que vous acceptez de confier à la plateforme.';

function custodyWalletEnabled(): boolean {
  return String(process.env.CUSTODY_WALLET_ENABLED ?? '').trim().toLowerCase() === 'true';
}

function custodyEvmEnabled(): boolean {
  return (
    custodyWalletEnabled() &&
    String(process.env.CUSTODY_EVM_ENABLED ?? '').trim().toLowerCase() === 'true'
  );
}

function custodyModeOf(wallet: WalletConnection): 'LEDGER' | 'EVM' {
  return wallet.connectorType === 'CUSTODY' && wallet.custodyMode === 'EVM' ? 'EVM' : 'LEDGER';
}

function allowlistDelayMs(): number {
  const raw = Number(process.env.CUSTODY_ALLOWLIST_DELAY_MS);
  return Number.isFinite(raw) && raw >= 0 ? raw : 15 * 60 * 1000;
}

function custodyDisclaimerFor(mode: 'LEDGER' | 'EVM'): string {
  return mode === 'EVM' ? CUSTODY_EVM_DISCLAIMER : CUSTODY_DISCLAIMER;
}

// Sérialise la signature/diffusion d'un même virement EVM (évite deux nonces
// concurrents si l'opérateur rappelle la route au même instant).
const custodyEvmBroadcastLocks = new Set<string>();

function custodyEvmWalletForUser(userId: string): WalletConnection | undefined {
  return store.wallets.find(
    (w) => w.userId === userId && w.connectorType === 'CUSTODY' && w.custodyMode === 'EVM'
  );
}

interface CustodyEvmScanResult {
  walletId: string;
  userId: string;
  network: string;
  address: string;
  fromBlock: number;
  toBlock: number;
  creditedCount: number;
  creditedAmount: number;
  deposits: Array<{ asset: string; txHash: string; amount: number; blockNumber: number; logIndex: number }>;
}

/** Scanne les logs ERC-20 reçus par le wallet et crédite chaque dépôt une seule fois. */
async function scanCustodyEvmDeposits(wallet: WalletConnection): Promise<CustodyEvmScanResult> {
  const cfg = getCustodyEvmNetwork(wallet.network);
  if (!cfg) {
    throw new CustodyEvmError('CUSTODY_EVM_NETWORK_UNSUPPORTED', `Réseau EVM non supporté : ${wallet.network}.`);
  }
  const rpcUrl = getCustodyRpcUrl(wallet.network);
  const required = SUPPORTED_NETWORKS[wallet.network]?.requiredConfirmations ?? 1;
  const latest = await getEvmBlockNumber(rpcUrl);
  const toBlock = latest - required + 1;
  const lookbackRaw = Number(process.env.CUSTODY_EVM_DEPOSIT_LOOKBACK_BLOCKS);
  const lookback = Number.isFinite(lookbackRaw) && lookbackRaw > 0 ? Math.floor(lookbackRaw) : 5000;
  const fromBlock =
    typeof wallet.custodyLastScannedBlock === 'number'
      ? wallet.custodyLastScannedBlock + 1
      : Math.max(0, toBlock - lookback + 1);
  const result: CustodyEvmScanResult = {
    walletId: wallet.id,
    userId: wallet.userId,
    network: wallet.network,
    address: wallet.address,
    fromBlock,
    toBlock,
    creditedCount: 0,
    creditedAmount: 0,
    deposits: [],
  };
  if (toBlock < 0 || toBlock < fromBlock) return result;

  const deposits = await fetchErc20Deposits({
    network: wallet.network,
    walletAddress: wallet.address,
    fromBlock,
    toBlock,
    rpcUrl,
  });
  const now = new Date().toISOString();
  for (const deposit of deposits) {
    const idemKey = `custody-evm-deposit:${deposit.txHash}:${deposit.logIndex}:${deposit.asset}`;
    if (store.ledger.some((l) => l.idempotencyKey === idemKey)) continue;
    if (
      store.ledger.some(
        (l) =>
          l.userId === wallet.userId &&
          l.type === 'DEPOSIT' &&
          l.asset === deposit.asset &&
          String(l.proofOrHash ?? '').toLowerCase() === deposit.txHash
      )
    ) {
      continue;
    }
    const amount = Number(deposit.amount.toFixed(4));
    if (amount <= 0) continue;
    const transfer: TransferIntent = {
      id: `trf-${crypto.randomUUID()}`,
      userId: wallet.userId,
      direction: 'DEPOSIT_TO_WALLET',
      asset: deposit.asset,
      network: wallet.network,
      fromAddress: deposit.fromAddress,
      toAddress: wallet.address,
      memoTag: null,
      memoRequired: false,
      grossAmount: amount,
      estimatedFee: 0,
      netAmount: amount,
      feeSource: 'Dépôt ERC-20 : frais payés par l’émetteur',
      feeVersion: 'custody-evm',
      feeTimestampUtc: now,
      state: 'CONFIRMED',
      txHash: deposit.txHash,
      confirmations: required,
      requiredConfirmations: required,
      isInternalTransfer: false,
      isDemo: false,
      custodyMode: 'EVM',
      verificationStatus: 'VERIFIED',
      verificationProvider: 'CUSTODY_EVM_RPC',
      verificationDetail: `Dépôt ERC-20 détecté on-chain (bloc ${deposit.blockNumber}, ${required} confirmations).`,
      verifiedAtUtc: now,
      receivedAmount: amount,
      createdAtUtc: now,
      updatedAtUtc: now,
    };
    store.transfers.unshift(transfer);
    store.ledger.unshift({
      id: `led-${crypto.randomUUID()}`,
      userId: wallet.userId,
      idempotencyKey: idemKey,
      type: 'DEPOSIT',
      source: 'WALLET',
      sourceDetail: `${wallet.network} (wallet en garde EVM)`,
      proofOrHash: deposit.txHash,
      timestampUtc: now,
      asset: deposit.asset,
      grossAmount: amount,
      fee: 0,
      netAmount: amount,
      status: 'CONFIRMED',
      reference: `EVM-${deposit.txHash.slice(2, 10).toUpperCase()}`,
      note: 'Dépôt ERC-20 en garde EVM détecté on-chain (idempotent par transaction et index de log)',
      isDemo: false,
    });
    wallet.balanceUsdt = Number((wallet.balanceUsdt + amount).toFixed(4));
    wallet.balanceSource = 'LEDGER_ESTIMATE';
    wallet.balanceSourceDetail = 'Dépôt détecté on-chain : solde à confirmer par synchronisation RPC';
    wallet.balanceUpdatedAtUtc = now;
    result.creditedCount += 1;
    result.creditedAmount = Number((result.creditedAmount + amount).toFixed(4));
    result.deposits.push({
      asset: deposit.asset,
      txHash: deposit.txHash,
      amount,
      blockNumber: deposit.blockNumber,
      logIndex: deposit.logIndex,
    });
    appendAuditEvent(
      wallet.userId,
      'internal:custody-evm',
      'CUSTODY_EVM_DEPOSIT_CREDITED',
      'SUCCESS',
      `${deposit.asset} ${amount} crédité (${deposit.txHash.slice(0, 12)}..., log ${deposit.logIndex})`
    );
  }
  wallet.custodyLastScannedBlock = toBlock;
  return result;
}

/** Relit le solde ERC-20 et le gaz natif du wallet sur le nœud RPC. */
async function refreshCustodyEvmWalletBalance(wallet: WalletConnection): Promise<{
  tokens: Record<string, string>;
  totalUsdt: number;
  nativeBalanceWei: string;
}> {
  const cfg = getCustodyEvmNetwork(wallet.network);
  if (!cfg) {
    throw new CustodyEvmError('CUSTODY_EVM_NETWORK_UNSUPPORTED', `Réseau EVM non supporté : ${wallet.network}.`);
  }
  const rpcUrl = getCustodyRpcUrl(wallet.network);
  const tokens: Record<string, string> = {};
  let total = 0;
  for (const [asset, token] of Object.entries(cfg.tokens)) {
    const units = await getEvmTokenBalance(rpcUrl, token.address, wallet.address);
    const amount = unitsToTokenAmount(units, token.decimals);
    tokens[asset] = String(amount);
    total += amount;
  }
  const native = await getEvmNativeBalance(rpcUrl, wallet.address);
  const now = new Date().toISOString();
  wallet.balanceUsdt = Number(total.toFixed(4));
  wallet.balanceSource = 'ONCHAIN_VERIFIED';
  wallet.balanceSourceDetail = `Solde lu on-chain via RPC (${Object.keys(cfg.tokens).join(', ')}), gaz natif ${native.toString()} wei`;
  wallet.balanceUpdatedAtUtc = now;
  return { tokens, totalUsdt: wallet.balanceUsdt, nativeBalanceWei: native.toString() };
}

app.get('/api/v1/wallets', requireAuth, (req: AuthedRequest, res: Response) => {
  const wallets = store.wallets.filter((w) => w.userId === req.user!.id);
  ensureNetworkFeeParams();
  res.json({
    wallets,
    supportedNetworks: networkCatalogWithFees(),
    custodyEnabled: custodyWalletEnabled(),
    custodyEvmEnabled: custodyEvmEnabled(),
    custodyMode: custodyEvmEnabled() ? 'evm' : 'ledger',
    custodyDisclaimer: custodyDisclaimerFor(custodyEvmEnabled() ? 'EVM' : 'LEDGER'),
    custodyLedgerDisclaimer: CUSTODY_DISCLAIMER,
    custodyEvmDisclaimer: CUSTODY_EVM_DISCLAIMER,
  });
});

// Ouvre (ou renvoie) le wallet en garde du compte. Avec CUSTODY_EVM_ENABLED=true,
// l'étape 2 crée une vraie adresse EVM et une clé privée chiffrée.
app.post('/api/v1/custody/wallet', requireAuth, requireVerifiedEmail, (req: AuthedRequest, res: Response) => {
  if (!custodyWalletEnabled()) {
    res.status(403).json({
      code: 'CUSTODY_DISABLED',
      error: 'Le wallet en garde est désactivé. Définissez CUSTODY_WALLET_ENABLED=true sur le serveur pour l’ouvrir.',
    });
    return;
  }
  const user = req.user!;
  const plan = getEffectivePlan(user.id);
  const planLimits = getPlanLimits(plan);
  const custodyExisting = store.wallets.filter((w) => w.userId === user.id && w.connectorType === 'CUSTODY');
  // Limite du plan atteinte : on renvoie le premier wallet existant (au lieu
  // d'en créer un de plus). Sans wallet existant, on continue vers la création.
  if (custodyExisting.length > 0 && custodyExisting.length >= Math.max(1, planLimits.custodyWallets)) {
    const existing = custodyExisting[0];
    const mode = custodyModeOf(existing);
    res.json({
      wallet: existing,
      created: false,
      mode: mode === 'EVM' ? 'evm' : 'ledger',
      disclaimer: custodyDisclaimerFor(mode),
      ...(mode === 'EVM' ? { depositAddress: existing.address } : {}),
    });
    return;
  }
  if (!isSubscriptionActive(user.id)) {
    res.status(403).json({
      code: 'SUBSCRIPTION_REQUIRED',
      error: 'Un abonnement actif (Pro ou VIP) est requis pour ouvrir un wallet en garde. Activez-le dans Paramètres → Abonnement.',
      subscription: getSubscriptionView(user),
    });
    return;
  }
  if (custodyExisting.length >= planLimits.custodyWallets) {
    res.status(403).json({
      code: 'CUSTODY_WALLET_QUOTA_REACHED',
      plan,
      limit: planLimits.custodyWallets,
      error: `Limite de ${planLimits.custodyWallets} wallet(s) en garde du plan ${getPlanLabel(plan)} atteinte.`,
      subscription: getSubscriptionView(user),
    });
    return;
  }
  const requestedNetwork = typeof req.body?.network === 'string' ? req.body.network : '';
  if (custodyEvmEnabled()) {
    if (user.isDemo) {
      res.status(403).json({
        code: 'CUSTODY_EVM_REAL_ACCOUNT_REQUIRED',
        error: 'Le wallet en garde EVM est réservé aux comptes réels vérifiés (pas de mode DEMO).',
      });
      return;
    }
    if (!planLimits.evmWallet) {
      res.status(403).json({
        code: 'PLAN_UPGRADE_REQUIRED',
        plan,
        error: 'Le wallet en garde EVM est réservé au plan VIP. Le plan Pro ouvre un wallet en garde en registre interne.',
        subscription: getSubscriptionView(user),
      });
      return;
    }
    const network = requestedNetwork || 'Arbitrum One';
    const cfg = getCustodyEvmNetwork(network);
    if (!cfg) {
      res.status(400).json({
        code: 'CUSTODY_EVM_NETWORK_UNSUPPORTED',
        error: `Réseau EVM non supporté pour le wallet en garde : ${network}. Réseaux acceptés : Arbitrum One, Arbitrum Sepolia (Testnet) si jeton configuré, ERC20 (Ethereum).`,
      });
      return;
    }
    const reference = `CUST-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const walletId = `wal-${crypto.randomUUID()}`;
    const generated = createCustodyEvmKey(user.id, walletId);
    const now = new Date().toISOString();
    const wallet: WalletConnection = {
      id: walletId,
      userId: user.id,
      connectorType: 'CUSTODY',
      custodyMode: 'EVM',
      label:
        typeof req.body?.label === 'string' && req.body.label.trim()
          ? req.body.label.trim().slice(0, 48)
          : 'Wallet en garde EVM',
      address: generated.address,
      network,
      chainId: cfg.chainId,
      custodyReference: reference,
      allowlistedAddresses: [],
      balanceUsdt: 0,
      balanceSource: 'LEDGER_ESTIMATE',
      balanceSourceDetail: 'Wallet en garde EVM : solde non encore synchronisé on-chain',
      balanceUpdatedAtUtc: now,
      isDemo: false,
      connectedAtUtc: now,
    };
    store.wallets.push(wallet);
    store.custodyKeys.push({
      id: `ck-${crypto.randomUUID()}`,
      userId: user.id,
      walletId,
      address: generated.address,
      network,
      algorithm: 'secp256k1',
      encryptedPrivateKey: generated.encryptedPrivateKey,
      createdAtUtc: now,
    });
    saveStore();
    appendAuditEvent(
      user.id,
      maskEmail(user.email),
      'CUSTODY_WALLET_OPENED',
      'SUCCESS',
      `Wallet en garde EVM ${reference} ouvert (${network}, adresse ${generated.address.slice(0, 8)}...${generated.address.slice(-4)}, clé chiffrée)`
    );
    res.status(201).json({
      wallet,
      created: true,
      mode: 'evm',
      disclaimer: CUSTODY_EVM_DISCLAIMER,
      depositAddress: wallet.address,
    });
    return;
  }
  // Étape 1 : registre interne sans clé privée ni blockchain.
  const network = requestedNetwork && SUPPORTED_NETWORKS[requestedNetwork] ? requestedNetwork : 'Arbitrum One';
  if (!SUPPORTED_NETWORKS[network].assets.includes('USDT')) {
    res.status(400).json({ error: `Le réseau ${network} ne prend pas en charge USDT.` });
    return;
  }
  const reference = `CUST-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
  const now = new Date().toISOString();
  const wallet: WalletConnection = {
    id: `wal-${crypto.randomUUID()}`,
    userId: user.id,
    connectorType: 'CUSTODY',
    custodyMode: 'LEDGER',
    label:
      typeof req.body?.label === 'string' && req.body.label.trim()
        ? req.body.label.trim().slice(0, 48)
        : 'Wallet en garde (registre interne)',
    address: `custody:${reference}`,
    network,
    chainId: network.includes('Sepolia') ? 421614 : 42161,
    custodyReference: reference,
    allowlistedAddresses: [],
    balanceUsdt: 0,
    balanceSource: 'LEDGER_ESTIMATE',
    balanceSourceDetail: 'Registre interne en garde (étape sans blockchain, sans clé privée)',
    balanceUpdatedAtUtc: now,
    isDemo: user.isDemo,
    connectedAtUtc: now,
  };
  store.wallets.push(wallet);
  saveStore();
  appendAuditEvent(
    user.id,
    maskEmail(user.email),
    'CUSTODY_WALLET_OPENED',
    'SUCCESS',
    `Wallet en garde ${reference} ouvert (${network}, registre interne)`
  );
  res.status(201).json({ wallet, created: true, mode: 'ledger', disclaimer: CUSTODY_DISCLAIMER });
});

// Synchronise les dépôts ERC-20 et le solde on-chain du wallet en garde EVM.
app.post('/api/v1/custody/evm/sync', requireAuth, async (req: AuthedRequest, res: Response) => {
  if (!custodyEvmEnabled()) {
    res.status(403).json({
      code: 'CUSTODY_EVM_DISABLED',
      error: 'Le wallet en garde EVM est désactivé. Définissez CUSTODY_WALLET_ENABLED=true et CUSTODY_EVM_ENABLED=true sur le serveur.',
    });
    return;
  }
  const wallet = custodyEvmWalletForUser(req.user!.id);
  if (!wallet) {
    res.status(404).json({ code: 'CUSTODY_EVM_WALLET_NOT_FOUND', error: 'Aucun wallet en garde EVM sur ce compte.' });
    return;
  }
  try {
    const scan = await scanCustodyEvmDeposits(wallet);
    const balance = await refreshCustodyEvmWalletBalance(wallet);
    saveStore();
    appendAuditEvent(
      req.user!.id,
      maskEmail(req.user!.email),
      'CUSTODY_EVM_SYNC',
      'SUCCESS',
      `${scan.creditedCount} dépôt(s) crédité(s), solde on-chain ${balance.totalUsdt} (${wallet.network})`
    );
    res.json({ wallet, scan, balance });
  } catch (error) {
    const code = error instanceof CustodyEvmError ? error.code : 'CUSTODY_EVM_SYNC_FAILED';
    const message = error instanceof Error ? error.message : 'Synchronisation impossible.';
    appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'CUSTODY_EVM_SYNC', 'ERROR', message.slice(0, 160));
    res.status(code === 'CUSTODY_EVM_NETWORK_UNSUPPORTED' ? 400 : 502).json({ code, error: message });
  }
});

app.get('/api/v1/transfers/network-params', requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({
    fees: listNetworkFeeParams(),
    networks: networkCatalogWithFees(),
    disclaimer: 'Les frais sont des estimations versionnées et horodatées. Ils ne remplacent pas le prix affiché par votre exchange ou votre wallet au moment de signer.',
  });
});

app.post('/api/v1/wallets/connect', requireAuth, (req: AuthedRequest, res: Response) => {
  const { address, network, connectorType, label, balanceUsdt } = req.body ?? {};
  const net = typeof network === 'string' && SUPPORTED_NETWORKS[network] ? network : 'Arbitrum Sepolia (Testnet)';
  const spec = SUPPORTED_NETWORKS[net];
  if (typeof address !== 'string' || !spec.addressRegex.test(address.trim())) {
    res.status(400).json({ error: `Adresse publique invalide pour le réseau ${net}.` });
    return;
  }
  const cleanAddr = address.trim();
  const isDemoWallet = connectorType === 'WALLETCONNECT_DEMO' || net.includes('Testnet');
  const existing = store.wallets.find((w) => w.userId === req.user!.id && w.address.toLowerCase() === cleanAddr.toLowerCase());
  if (existing) {
    existing.network = net;
    existing.balanceSource = existing.balanceSource ?? (isDemoWallet ? 'DEMO' : 'USER_ESTIMATE');
    existing.balanceSourceDetail = existing.balanceSourceDetail ?? 'Solde estimé non vérifié on-chain';
    existing.balanceUpdatedAtUtc = existing.balanceUpdatedAtUtc ?? new Date().toISOString();
    saveStore();
    res.json({ wallet: existing });
    return;
  }

  const now = new Date().toISOString();
  const wallet: WalletConnection = {
    id: `wal-${crypto.randomUUID()}`,
    userId: req.user!.id,
    connectorType: (['EVM_INJECTED', 'WALLETCONNECT_DEMO', 'WATCH_ONLY'].includes(connectorType)
      ? connectorType
      : 'EVM_INJECTED') as 'EVM_INJECTED' | 'WALLETCONNECT_DEMO' | 'WATCH_ONLY',
    label: typeof label === 'string' && label.trim() ? label.trim().slice(0, 48) : `Wallet ${net}`,
    address: cleanAddr,
    network: net,
    chainId: net.includes('Sepolia') ? 421614 : 42161,
    allowlistedAddresses: [],
    balanceUsdt: Number.isFinite(Number(balanceUsdt)) && Number(balanceUsdt) >= 0 ? Number(balanceUsdt) : 0,
    balanceSource: isDemoWallet ? 'DEMO' : 'USER_ESTIMATE',
    balanceSourceDetail: isDemoWallet
      ? 'Solde de test fourni à la connexion (réseau de test ou mode démo)'
      : 'Solde estimé fourni par l’utilisateur, non vérifié on-chain',
    balanceUpdatedAtUtc: now,
    isDemo: isDemoWallet,
    connectedAtUtc: now,
  };
  store.wallets.push(wallet);
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'WALLET_CONNECT', 'SUCCESS', `Adresse publique liée (${cleanAddr.slice(0, 6)}...${cleanAddr.slice(-4)})`);
  res.status(201).json({ wallet });
});

app.post('/api/v1/wallets/:id/allowlist', requireAuth, (req: AuthedRequest, res: Response) => {
  const wallet = store.wallets.find((w) => w.id === req.params.id && w.userId === req.user!.id);
  if (!wallet) {
    res.status(404).json({ error: 'Portefeuille introuvable.' });
    return;
  }
  const { address, network, label } = req.body ?? {};
  const spec = SUPPORTED_NETWORKS[network];
  if (!spec || typeof address !== 'string' || !spec.addressRegex.test(address.trim())) {
    res.status(400).json({ error: 'Adresse ou réseau invalide pour l’allowlist.' });
    return;
  }
  const now = Date.now();
  wallet.allowlistedAddresses.push({
    address: address.trim(),
    network,
    label: typeof label === 'string' && label.trim() ? label.trim().slice(0, 40) : 'Adresse de dépôt exchange',
    addedAtUtc: new Date(now).toISOString(),
    unlocksAtUtc: new Date(now + allowlistDelayMs()).toISOString(), // 15 min par défaut
  });
  saveStore();
  res.json({ wallet });
});

app.get('/api/v1/transfers', requireAuth, (req: AuthedRequest, res: Response) => {
  const transfers = store.transfers.filter((t) => t.userId === req.user!.id);
  res.json({ transfers });
});

// TRF-01: Prepare deposit intent (from exchange -> connected non-custodial wallet)
app.post('/api/v1/transfers/deposit-intents', requireAuth, (req: AuthedRequest, res: Response) => {
  const { walletId, asset, network, grossAmount, isInternalTransfer } = req.body ?? {};
  const wallet = store.wallets.find((w) => w.id === walletId && w.userId === req.user!.id);
  if (!wallet) {
    res.status(400).json({ error: 'Connectez d’abord un portefeuille non dépositaire pour obtenir votre adresse de réception.' });
    return;
  }
  const amount = Number(grossAmount);
  if (wallet.network !== network) {
    res.status(400).json({ error: `Le réseau choisi (${network}) ne correspond pas au réseau du wallet (${wallet.network}).` });
    return;
  }
  const isCustodyWallet = wallet.connectorType === 'CUSTODY';
  const isCustodyEvm = isCustodyWallet && wallet.custodyMode === 'EVM';
  let check: { ok: true; networkSpec: (typeof SUPPORTED_NETWORKS)[string] } | { ok: false; error: string };
  if (isCustodyWallet) {
    const spec = SUPPORTED_NETWORKS[network];
    if (!spec) check = { ok: false, error: `Réseau non supporté : ${network}.` };
    else if (!spec.assets.includes(asset)) {
      check = { ok: false, error: `Incompatibilité réseau/actif (TRF-03) : ${asset} n'est pas supporté sur ${network}.` };
    } else if (isCustodyEvm && !getCustodyEvmToken(network, asset)) {
      check = { ok: false, error: `Le wallet en garde EVM ne prend en charge que les jetons ERC-20 configurés (USDT, USDC) sur ${network}.` };
    } else if (!Number.isFinite(amount) || amount <= 0) {
      check = { ok: false, error: 'Le montant doit être strictement positif.' };
    } else {
      check = { ok: true, networkSpec: spec };
    }
  } else {
    check = validateTransferParams({ asset, network, address: wallet.address, amount });
  }
  if (!check.ok) {
    res.status(400).json({ error: check.error });
    return;
  }
  const now = new Date().toISOString();
  const feeParam = getNetworkFeeParam(network, asset);
  const fee = isCustodyEvm ? 0 : feeParam.estimatedFeeUsdt;
  const feeSource = isCustodyEvm
    ? 'Dépôt ERC-20 : frais payés par l’émetteur (aucun frais déduit)'
    : `${feeParam.source} (v${feeParam.version})`;
  const feeVersion = isCustodyEvm ? 'custody-evm' : feeParam.version;
  const isDemoTransfer = isCustodyEvm ? false : wallet.isDemo || network.includes('Testnet');
  const intent: TransferIntent = {
    id: `trf-${crypto.randomUUID()}`,
    userId: req.user!.id,
    direction: 'DEPOSIT_TO_WALLET',
    asset,
    network,
    fromAddress: 'Exchange externe (retrait manuel utilisateur)',
    toAddress: wallet.address,
    memoTag: null,
    memoRequired: false,
    grossAmount: amount,
    estimatedFee: fee,
    netAmount: Math.max(0, Number((amount - fee).toFixed(4))),
    feeSource,
    feeVersion,
    feeTimestampUtc: now,
    state: 'AWAITING_SIGNATURE',
    txHash: null,
    confirmations: 0,
    requiredConfirmations: check.networkSpec.requiredConfirmations,
    isInternalTransfer: Boolean(isInternalTransfer),
    isDemo: isDemoTransfer,
    ...(isCustodyWallet && !isCustodyEvm ? { ledgerOnly: true } : {}),
    ...(isCustodyWallet ? { custodyMode: isCustodyEvm ? 'EVM' : 'LEDGER' } : {}),
    verificationStatus: isCustodyEvm ? 'PENDING' : isCustodyWallet ? 'PENDING' : isDemoTransfer ? 'SIMULATED' : 'PENDING',
    verificationProvider: isCustodyEvm ? 'CUSTODY_EVM' : isCustodyWallet ? 'CUSTODY_LEDGER' : null,
    verificationDetail: isCustodyEvm
      ? 'Dépôt en garde EVM : soumettez le hash réel de la transaction on-chain pour vérification.'
      : isCustodyWallet
        ? 'Dépôt en garde interne : confirmation par l’opérateur requise (sans on-chain).'
        : null,
    verifiedAtUtc: null,
    receivedAmount: null,
    createdAtUtc: now,
    updatedAtUtc: now,
  };
  store.transfers.unshift(intent);
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'TRANSFER_DEPOSIT_INTENT', 'SUCCESS', `${amount} ${asset} sur ${network} (aucun crédit avant confirmation)`);
  res.status(201).json({ transfer: intent });
});

// TRF-02 / TRF-03: Prepare withdraw intent (from connected wallet -> exchange deposit address)
app.post('/api/v1/transfers/withdraw-intents', requireAuth, (req: AuthedRequest, res: Response) => {
  const { walletId, asset, network, toAddress, memoTag, grossAmount, isInternalTransfer } = req.body ?? {};
  const wallet = store.wallets.find((w) => w.id === walletId && w.userId === req.user!.id);
  if (!wallet) {
    res.status(400).json({ error: 'Portefeuille non dépositaire requis pour préparer une signature.' });
    return;
  }
  const amount = Number(grossAmount);
  if (wallet.network !== network) {
    res.status(400).json({ error: `Le réseau choisi (${network}) ne correspond pas au réseau du wallet (${wallet.network}).` });
    return;
  }
  const isCustodyWallet = wallet.connectorType === 'CUSTODY';
  const isCustodyEvm = isCustodyWallet && wallet.custodyMode === 'EVM';
  if (isCustodyEvm && !getCustodyEvmToken(network, String(asset || '').toUpperCase())) {
    res.status(400).json({
      code: 'CUSTODY_EVM_ASSET_UNSUPPORTED',
      error: `Le wallet en garde EVM ne peut signer que des transferts ERC-20 configurés (USDT, USDC) sur ${network}.`,
    });
    return;
  }
  const check = validateTransferParams({
    asset,
    network,
    address: String(toAddress || ''),
    memoTag,
    amount,
  });
  if (!check.ok) {
    appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'TRANSFER_WITHDRAW_VALIDATION', 'REJECTED', check.error);
    res.status(400).json({ error: check.error });
    return;
  }
  const toAddressClean = String(toAddress).trim();
  const allowlisted = wallet.allowlistedAddresses.find(
    (entry) =>
      entry.network === network && entry.address.trim().toLowerCase() === toAddressClean.toLowerCase()
  );
  if (!allowlisted) {
    appendAuditEvent(
      req.user!.id,
      maskEmail(req.user!.email),
      'TRANSFER_WITHDRAW_VALIDATION',
      'REJECTED',
      `Destination absente de l’allowlist (${network})`
    );
    res.status(403).json({
      code: 'DESTINATION_NOT_ALLOWLISTED',
      error: 'Retrait refusé : ajoutez d’abord cette adresse à la liste d’adresses autorisées de ce wallet, sur le même réseau.',
    });
    return;
  }
  const unlockMs = Date.parse(allowlisted.unlocksAtUtc);
  if (Number.isFinite(unlockMs) && Date.now() < unlockMs) {
    appendAuditEvent(
      req.user!.id,
      maskEmail(req.user!.email),
      'TRANSFER_WITHDRAW_VALIDATION',
      'REJECTED',
      'Délai de sécurité de l’allowlist non écoulé'
    );
    res.status(423).json({
      code: 'ALLOWLIST_LOCKED',
      error: `Adresse autorisée mais encore en délai de sécurité. Réessayez après ${new Date(unlockMs).toISOString()} (15 minutes après l’ajout).`,
      unlocksAtUtc: allowlisted.unlocksAtUtc,
    });
    return;
  }
  const feeParam = getNetworkFeeParam(network, asset);
  const fee = isCustodyEvm ? 0 : feeParam.estimatedFeeUsdt;
  const feeSource = isCustodyEvm
    ? 'Frais gas natif payés par le wallet (hors montant ERC-20)'
    : `${feeParam.source} (v${feeParam.version})`;
  const feeVersion = isCustodyEvm ? 'custody-evm' : feeParam.version;
  if (amount > wallet.balanceUsdt) {
    res.status(400).json({ error: `Solde estimé insuffisant sur le wallet (${wallet.balanceUsdt} USDT).` });
    return;
  }
  const now = new Date().toISOString();
  const isDemoTransfer = isCustodyEvm ? false : wallet.isDemo || network.includes('Testnet');
  const intent: TransferIntent = {
    id: `trf-${crypto.randomUUID()}`,
    userId: req.user!.id,
    direction: 'WITHDRAW_TO_EXCHANGE',
    asset,
    network,
    fromAddress: wallet.address,
    toAddress: toAddressClean,
    memoTag: memoTag ? String(memoTag).trim() : null,
    memoRequired: check.networkSpec.memoRequiredAssets.includes(asset),
    grossAmount: amount,
    estimatedFee: fee,
    netAmount: Math.max(0, Number((amount - fee).toFixed(4))),
    feeSource,
    feeVersion,
    feeTimestampUtc: now,
    state: 'AWAITING_SIGNATURE',
    txHash: null,
    confirmations: 0,
    requiredConfirmations: check.networkSpec.requiredConfirmations,
    isInternalTransfer: Boolean(isInternalTransfer),
    isDemo: isDemoTransfer,
    ...(isCustodyWallet && !isCustodyEvm ? { ledgerOnly: true } : {}),
    ...(isCustodyWallet ? { custodyMode: isCustodyEvm ? 'EVM' : 'LEDGER' } : {}),
    verificationStatus: isCustodyEvm ? 'PENDING' : isCustodyWallet ? 'PENDING' : isDemoTransfer ? 'SIMULATED' : 'PENDING',
    verificationProvider: isCustodyEvm ? 'CUSTODY_EVM' : isCustodyWallet ? 'CUSTODY_LEDGER' : null,
    verificationDetail: isCustodyEvm
      ? 'Virement en garde EVM : en attente de signature et de diffusion on-chain par l’opérateur.'
      : isCustodyWallet
        ? 'Virement en garde interne : confirmation par l’opérateur requise (sans on-chain).'
        : null,
    verifiedAtUtc: null,
    receivedAmount: null,
    createdAtUtc: now,
    updatedAtUtc: now,
  };
  store.transfers.unshift(intent);
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'TRANSFER_WITHDRAW_INTENT', 'SUCCESS', `Préparation retrait ${amount} ${asset} (${network})`);
  res.status(201).json({ transfer: intent });
});

// Submit txHash -> PENDING (TRF-04: NEVER counted in confirmed capital)
app.post('/api/v1/transfers/:id/submit', requireAuth, (req: AuthedRequest, res: Response) => {
  const trf = store.transfers.find((t) => t.id === req.params.id && t.userId === req.user!.id);
  if (!trf) {
    res.status(404).json({ error: 'Transfert introuvable.' });
    return;
  }
  if (trf.state === 'CONFIRMED') {
    res.status(409).json({ error: 'Ce transfert est déjà confirmé.', transfer: trf });
    return;
  }
  const { txHash } = req.body ?? {};
  const providedHash = typeof txHash === 'string' ? txHash.trim() : '';
  if (trf.ledgerOnly && trf.txHash && trf.state === 'PENDING') {
    res.json({ transfer: trf, idempotent: true });
    return;
  }
  if (trf.custodyMode === 'EVM' && trf.direction === 'WITHDRAW_TO_EXCHANGE') {
    res.status(409).json({
      code: 'CUSTODY_EVM_OPERATOR_BROADCAST_REQUIRED',
      error: 'Le virement EVM est signé et diffusé par l’opérateur. Aucun hash ne doit être fourni par l’utilisateur.',
    });
    return;
  }
  if (!trf.isDemo && !trf.ledgerOnly && providedHash.length < 12) {
    res.status(400).json({
      code: 'TX_HASH_REQUIRED',
      error: 'Hash de transaction réel requis. Copiez-le depuis votre exchange ou votre wallet après l’envoi.',
    });
    return;
  }
  const cleanHash = trf.ledgerOnly
    ? providedHash || `CUSTODY-${crypto.randomBytes(8).toString('hex').toUpperCase()}`
    : providedHash.length >= 12
      ? providedHash
      : `0x${crypto.randomBytes(32).toString('hex')}`;
  if (
    !trf.isDemo &&
    !trf.ledgerOnly &&
    store.transfers.some((other) => other.id !== trf.id && other.userId === req.user!.id && other.txHash === cleanHash)
  ) {
    res.status(409).json({ code: 'DUPLICATE_TX_HASH', error: 'Ce hash de transaction est déjà utilisé par un autre transfert de votre compte.' });
    return;
  }
  trf.txHash = cleanHash;
  trf.state = 'PENDING';
  trf.confirmations = trf.isDemo && !trf.ledgerOnly ? 1 : 0;
  trf.verificationStatus = trf.ledgerOnly ? 'PENDING' : trf.isDemo ? 'SIMULATED' : 'PENDING';
  trf.verificationProvider = trf.ledgerOnly ? 'CUSTODY_LEDGER' : trf.custodyMode === 'EVM' ? 'CUSTODY_EVM' : null;
  trf.verificationDetail = trf.ledgerOnly
    ? 'Transfert en garde interne soumis : confirmation par l’opérateur requise (sans on-chain).'
    : trf.custodyMode === 'EVM'
      ? 'Dépôt en garde EVM soumis : vérification on-chain du hash en attente.'
      : trf.isDemo
        ? 'Transfert de démonstration : confirmation simulée, aucune vérification blockchain.'
        : 'En attente de vérification serveur on-chain.';
  trf.verifiedAtUtc = null;
  trf.receivedAmount = null;
  trf.updatedAtUtc = new Date().toISOString();
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'TRANSFER_SUBMITTED_PENDING', 'SUCCESS', `Hash ${cleanHash.slice(0, 12)}... en attente`);
  res.json({ transfer: trf });
});

// TRF-05: Confirm on-chain -> idempotent ledger event
app.post('/api/v1/transfers/:id/confirm', requireAuth, async (req: AuthedRequest, res: Response) => {
  const trf = store.transfers.find((t) => t.id === req.params.id && t.userId === req.user!.id);
  if (!trf) {
    res.status(404).json({ error: 'Transfert introuvable.' });
    return;
  }
  const outcome = req.body?.outcome === 'FAILED' ? 'FAILED' : 'CONFIRMED';
  const now = new Date().toISOString();

  if (outcome === 'FAILED') {
    trf.state = 'FAILED';
    trf.verificationStatus = trf.isDemo ? 'SIMULATED' : 'FAILED';
    trf.verificationDetail = 'Marqué en échec par l’utilisateur : aucun crédit appliqué.';
    trf.updatedAtUtc = now;
    saveStore();
    appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'TRANSFER_FAILED', 'ERROR', `Transfert ${trf.id.slice(0, 8)} échoué (aucun crédit)`);
    res.json({ transfer: trf });
    return;
  }

  // Un transfert déjà confirmé reste idempotent : aucune double écriture.
  if (trf.state === 'CONFIRMED') {
    res.json({ transfer: trf, idempotent: true });
    return;
  }
  if (trf.ledgerOnly) {
    res.status(403).json({
      code: 'OPERATOR_CONFIRMATION_REQUIRED',
      error: 'Transfert en garde interne : la confirmation est réalisée par l’opérateur (route interne protégée, aucune vérification on-chain).',
    });
    return;
  }
  if (trf.custodyMode === 'EVM' && trf.direction === 'WITHDRAW_TO_EXCHANGE' && !trf.txHash) {
    res.status(409).json({
      code: 'CUSTODY_EVM_AWAITING_BROADCAST',
      error: 'Virement EVM en attente de signature et de diffusion par l’opérateur. Réessayez après la diffusion.',
    });
    return;
  }

  // Vérification serveur avant tout crédit pour un transfert réel.
  if (!trf.isDemo) {
    if (!trf.txHash) {
      res.status(400).json({ code: 'TX_HASH_REQUIRED', error: 'Aucun hash de transaction à vérifier. Soumettez d’abord le hash réel.' });
      return;
    }
    if (trf.direction === 'WITHDRAW_TO_EXCHANGE') {
      const sourceWallet = store.wallets.find((w) => w.userId === req.user!.id && w.address === trf.fromAddress);
      const allowed = sourceWallet?.allowlistedAddresses.find(
        (entry) => entry.network === trf.network && entry.address.trim().toLowerCase() === trf.toAddress.trim().toLowerCase()
      );
      if (!allowed || (Number.isFinite(Date.parse(allowed.unlocksAtUtc)) && Date.now() < Date.parse(allowed.unlocksAtUtc))) {
        trf.state = 'REJECTED';
        trf.verificationStatus = 'FAILED';
        trf.verificationDetail = 'Destination absente de l’allowlist ou délai de sécurité non écoulé.';
        trf.updatedAtUtc = now;
        saveStore();
        appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'TRANSFER_CONFIRMED', 'REJECTED', 'Retrait hors allowlist bloqué avant crédit');
        res.status(403).json({ code: 'DESTINATION_NOT_ALLOWLISTED', error: trf.verificationDetail, transfer: trf });
        return;
      }
    }
    const verification = await verifyOnChainTransfer({
      txHash: trf.txHash,
      network: trf.network,
      asset: trf.asset,
      direction: trf.direction,
      toAddress: trf.toAddress,
      fromAddress: trf.direction === 'WITHDRAW_TO_EXCHANGE' ? trf.fromAddress : undefined,
      grossAmount: trf.grossAmount,
      expectedNetAmount: trf.netAmount,
      requiredConfirmations: trf.requiredConfirmations,
      memoTag: trf.memoTag,
      memoRequired: trf.memoRequired,
    });
    trf.verificationProvider = verification.provider;
    trf.verificationDetail = verification.detail;
    trf.receivedAmount = verification.receivedAmount;
    trf.confirmations = verification.confirmations;
    trf.updatedAtUtc = now;
    trf.verificationStatus = verification.status;
    if (verification.status !== 'VERIFIED') {
      if (verification.status === 'FAILED') {
        trf.state = 'FAILED';
        saveStore();
        appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'TRANSFER_VERIFICATION', 'REJECTED', verification.detail.slice(0, 160));
        res.status(422).json({ code: 'ONCHAIN_VERIFICATION_FAILED', error: verification.detail, transfer: trf, verification });
        return;
      }
      saveStore();
      appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'TRANSFER_VERIFICATION', verification.status === 'UNAVAILABLE' ? 'ERROR' : 'SUCCESS', verification.detail.slice(0, 160));
      res.status(verification.status === 'UNAVAILABLE' ? 503 : 202).json({
        code: verification.status === 'UNAVAILABLE' ? 'ONCHAIN_VERIFICATION_UNAVAILABLE' : 'ONCHAIN_PENDING',
        error: verification.detail,
        transfer: trf,
        verification,
      });
      return;
    }
    trf.verifiedAtUtc = now;
  } else {
    trf.verificationStatus = 'SIMULATED';
    trf.verificationProvider = 'SIMULATION_DEMO';
    trf.verificationDetail = 'Confirmation simulée pour un transfert de démonstration.';
  }

  trf.state = 'CONFIRMED';
  trf.confirmations = trf.requiredConfirmations;
  if (!trf.txHash) {
    trf.txHash = `0x${crypto.randomBytes(32).toString('hex')}`;
  }
  trf.updatedAtUtc = now;

  // Idempotent ledger entry
  const idemKey = `trf-confirmed:${trf.id}`;
  const alreadyInLedger = store.ledger.some((l) => l.idempotencyKey === idemKey);
  if (!alreadyInLedger) {
    const wallet = store.wallets.find((w) => w.userId === req.user!.id && w.address === (trf.direction === 'DEPOSIT_TO_WALLET' ? trf.toAddress : trf.fromAddress));
    if (wallet) {
      if (trf.direction === 'DEPOSIT_TO_WALLET') {
        wallet.balanceUsdt = Number((wallet.balanceUsdt + trf.netAmount).toFixed(4));
      } else {
        wallet.balanceUsdt = Math.max(0, Number((wallet.balanceUsdt - trf.grossAmount).toFixed(4)));
      }
      if (!trf.isDemo) {
        wallet.balanceSource = trf.custodyMode === 'EVM' && wallet.balanceSource === 'ONCHAIN_VERIFIED' ? 'ONCHAIN_VERIFIED' : 'LEDGER_ESTIMATE';
        wallet.balanceSourceDetail = trf.custodyMode === 'EVM'
          ? 'Solde mis à jour après transfert vérifié on-chain (RPC)'
          : 'Solde estimé mis à jour par le ledger après transfert confirmé (non lu on-chain)';
        wallet.balanceUpdatedAtUtc = now;
      }
    }

    store.ledger.unshift({
      id: `led-${crypto.randomUUID()}`,
      userId: req.user!.id,
      idempotencyKey: idemKey,
      type: trf.isInternalTransfer
        ? 'INTERNAL_TRANSFER'
        : trf.direction === 'DEPOSIT_TO_WALLET'
          ? 'DEPOSIT'
          : 'WITHDRAWAL',
      source: 'WALLET',
      sourceDetail: `${trf.network} (${trf.isInternalTransfer ? 'Transfert interne' : trf.direction})`,
      proofOrHash: trf.txHash,
      timestampUtc: now,
      asset: trf.asset,
      grossAmount: trf.direction === 'DEPOSIT_TO_WALLET' ? trf.grossAmount : -trf.grossAmount,
      fee: trf.estimatedFee,
      netAmount: trf.direction === 'DEPOSIT_TO_WALLET' ? trf.netAmount : -trf.grossAmount,
      status: 'CONFIRMED',
      reference: trf.id.slice(0, 12).toUpperCase(),
      note: trf.isInternalTransfer
        ? 'Transfert interne rapproché (sans double comptage)'
        : trf.isDemo
          ? `Transfert ${trf.direction} simulé (démo, aucun crédit réel)`
          : `Transfert ${trf.direction} vérifié on-chain (${trf.verificationProvider ?? 'RPC'})`,
      isDemo: trf.isDemo,
    });
  }

  if (trf.custodyMode === 'EVM') {
    const evmWallet = store.wallets.find(
      (w) => w.userId === req.user!.id && w.address === (trf.direction === 'DEPOSIT_TO_WALLET' ? trf.toAddress : trf.fromAddress)
    );
    if (evmWallet) {
      await refreshCustodyEvmWalletBalance(evmWallet).catch(() => undefined);
    }
  }
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'TRANSFER_CONFIRMED', 'SUCCESS', `Hash ${trf.txHash.slice(0, 12)}... inscrit au ledger`);
  res.json({ transfer: trf });
});

// ==========================================
// PORTFOLIO & APPEND-ONLY LEDGER
// ==========================================
app.get('/api/v1/portfolio/summary', requireAuth, async (req: AuthedRequest, res: Response) => {
  const summary = await computePortfolioSummary(req.user!);
  const ledger = store.ledger.filter((l) => l.userId === req.user!.id);
  const rewards = store.rewards.filter((r) => r.userId === req.user!.id);
  res.json({ summary, ledger, rewards });
});

app.post('/api/v1/portfolio/events', requireAuth, (req: AuthedRequest, res: Response) => {
  const { type, asset, grossAmount, fee, note, proofOrHash, source } = req.body ?? {};
  const allowedTypes = ['DEPOSIT', 'WITHDRAWAL', 'REWARD', 'FEE', 'ADJUSTMENT'];
  if (!allowedTypes.includes(type)) {
    res.status(400).json({ error: 'Type d’événement ledger invalide.' });
    return;
  }
  const gross = Number(grossAmount);
  const feeNum = Math.max(0, Number(fee || 0));
  if (!Number.isFinite(gross) || gross === 0) {
    res.status(400).json({ error: 'Montant brut non nul requis.' });
    return;
  }
  const now = new Date().toISOString();
  const signedNet = type === 'WITHDRAWAL' || type === 'FEE' ? -Math.abs(gross) : gross - feeNum;

  if (type === 'REWARD') {
    const reward: RewardRecord = {
      id: `rew-${crypto.randomUUID()}`,
      userId: req.user!.id,
      opportunityId: 'manual',
      title: typeof note === 'string' && note.trim() ? note.trim() : 'Récompense enregistrée',
      asset: typeof asset === 'string' ? asset.toUpperCase() : 'USDT',
      grossAmountUsdt: Math.abs(gross),
      feeUsdt: feeNum,
      netAmountUsdt: Math.max(0, Math.abs(gross) - feeNum),
      status: req.body?.status === 'PENDING' ? 'PENDING' : 'CONFIRMED',
      proofHashOrUrl: proofOrHash ? String(proofOrHash).trim() : null,
      receivedAtUtc: req.body?.status === 'PENDING' ? null : now,
      expectedAtUtc: now,
      isDemo: req.user!.isDemo,
    };
    store.rewards.unshift(reward);
  }

  const evt: LedgerEvent = {
    id: `led-${crypto.randomUUID()}`,
    userId: req.user!.id,
    idempotencyKey: `man-${crypto.randomUUID()}`,
    type,
    source: source === 'WALLET' || source === 'EXCHANGE' ? source : 'MANUAL',
    sourceDetail: 'Saisie manuelle utilisateur',
    proofOrHash: proofOrHash ? String(proofOrHash).trim() : null,
    timestampUtc: now,
    asset: typeof asset === 'string' ? asset.toUpperCase() : 'USDT',
    grossAmount: gross,
    fee: feeNum,
    netAmount: Number(signedNet.toFixed(4)),
    status: req.body?.status === 'PENDING' ? 'PENDING' : 'CONFIRMED',
    reference: `MAN-${Date.now().toString().slice(-6)}`,
    note: typeof note === 'string' ? note.trim().slice(0, 180) : '',
    isDemo: req.user!.isDemo,
  };
  store.ledger.unshift(evt);
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'LEDGER_APPEND', 'SUCCESS', `${type} ${evt.netAmount} ${evt.asset}`);
  res.status(201).json({ event: evt });
});

// Écriture compensatoire : le ledger reste append-only, l'original n'est jamais modifié.
app.post('/api/v1/portfolio/events/:id/reverse', requireAuth, (req: AuthedRequest, res: Response) => {
  const original = store.ledger.find((l) => l.id === req.params.id && l.userId === req.user!.id);
  if (!original) {
    res.status(404).json({ error: 'Écriture ledger introuvable.' });
    return;
  }
  if (original.status !== 'CONFIRMED') {
    res.status(409).json({ error: 'Seule une écriture confirmée peut être compensée.' });
    return;
  }
  const reversibleTypes = ['INITIAL_CAPITAL', 'DEPOSIT', 'WITHDRAWAL', 'ADJUSTMENT'];
  if (original.source !== 'MANUAL' || !reversibleTypes.includes(original.type)) {
    res.status(400).json({
      code: 'LEDGER_ENTRY_NOT_REVERSIBLE',
      error: 'Seules les écritures manuelles de capital (dépôt, retrait, ajustement, capital initial) peuvent être compensées ici. Les mouvements issus d’un exchange ou d’un wallet gardent leur propre preuve.',
    });
    return;
  }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 4 || reason.length > 200) {
    res.status(400).json({ error: 'Motif de correction requis (4 à 200 caractères).' });
    return;
  }
  if (store.ledger.some((l) => l.userId === req.user!.id && l.reversesEventId === original.id)) {
    res.status(409).json({ code: 'ALREADY_REVERSED', error: 'Cette écriture possède déjà une écriture compensatoire.' });
    return;
  }
  const now = new Date().toISOString();
  const reversal: LedgerEvent = {
    id: `led-${crypto.randomUUID()}`,
    userId: req.user!.id,
    idempotencyKey: `rev-${original.id}`,
    type: 'REVERSAL',
    source: 'MANUAL',
    sourceDetail: `Compensation de ${original.reference}`,
    proofOrHash: original.proofOrHash,
    timestampUtc: now,
    asset: original.asset,
    grossAmount: -original.grossAmount,
    fee: 0,
    netAmount: -original.netAmount,
    status: 'CONFIRMED',
    reference: `REV-${Date.now().toString().slice(-6)}`,
    note: `Écriture compensatoire de ${original.id} : ${reason}`,
    reversesEventId: original.id,
    correctionReason: reason,
    isDemo: req.user!.isDemo,
  };
  store.ledger.unshift(reversal);
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'LEDGER_REVERSE', 'SUCCESS', `${original.id} compensée (${reversal.netAmount} ${reversal.asset})`);
  res.status(201).json({ event: reversal, original });
});

app.post('/api/v1/portfolio/reconcile', requireAuth, async (req: AuthedRequest, res: Response) => {
  const report = await buildReconciliationReport(req.user!);
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'RECONCILIATION_RUN', 'SUCCESS', `Statut ${report.status}, écart ${report.differenceUsdt} USDT`);
  res.status(201).json({ report });
});

app.get('/api/v1/portfolio/reconciliation', requireAuth, (req: AuthedRequest, res: Response) => {
  const latest = store.reconciliations.find((r) => r.userId === req.user!.id) ?? null;
  res.json({ report: latest });
});

app.get('/api/v1/portfolio/export.csv', requireAuth, (req: AuthedRequest, res: Response) => {
  const rows = store.ledger.filter((l) => l.userId === req.user!.id);
  const header = 'id,timestampUtc,type,source,asset,grossAmount,fee,netAmount,status,proofOrHash,reference,note,isDemo\n';
  const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
  const lines = rows
    .map((r) =>
      [
        r.id,
        r.timestampUtc,
        r.type,
        r.source,
        r.asset,
        r.grossAmount,
        r.fee,
        r.netAmount,
        r.status,
        r.proofOrHash ?? '',
        r.reference,
        r.note,
        r.isDemo,
      ]
        .map(escapeCsv)
        .join(',')
    )
    .join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="usdt-growth-ledger.csv"');
  res.send(header + lines);
});

// ==========================================
// OPPORTUNITIES, ELIGIBILITY, RANKING & MISSIONS
// ==========================================
function enrichOpportunitiesForUser(user: StoredUser): Opportunity[] {
  return store.opportunities
    .map((opp) => {
      const elig = evaluateEligibility(opp, user);
      const score = computeOpportunityScore(opp, elig.status);
      const act = store.opportunityActions.find((a) => a.userId === user.id && a.opportunityId === opp.id);
      const verification = opp.verification ?? buildVerification(opp, null);
      return {
        ...opp,
        verification,
        eligibility: elig.status,
        eligibilityReason: elig.reason,
        score,
        userAction: act?.action ?? null,
      };
    })
    .sort((a, b) => (b.score?.total ?? 0) - (a.score?.total ?? 0));
}

app.get('/api/v1/opportunities', requireAuth, (req: AuthedRequest, res: Response) => {
  const list = enrichOpportunitiesForUser(req.user!);
  res.json({ opportunities: list });
});

app.post('/api/v1/opportunities/:id/action', requireAuth, (req: AuthedRequest, res: Response) => {
  const opp = store.opportunities.find((o) => o.id === req.params.id);
  if (!opp) {
    res.status(404).json({ error: 'Opportunité introuvable.' });
    return;
  }
  const { action } = req.body ?? {};
  if (!['FOLLOWING', 'IGNORED', 'REPORTED'].includes(action)) {
    res.status(400).json({ error: 'Action invalide.' });
    return;
  }
  const existing = store.opportunityActions.find((a) => a.userId === req.user!.id && a.opportunityId === opp.id);
  const now = new Date().toISOString();
  if (existing) {
    existing.action = action;
    existing.updatedAtUtc = now;
  } else {
    store.opportunityActions.push({ userId: req.user!.id, opportunityId: opp.id, action, updatedAtUtc: now });
  }

  // If FOLLOWING, automatically create a MissionTask if none exists
  if (action === 'FOLLOWING') {
    const hasMission = store.missions.some((m) => m.userId === req.user!.id && m.opportunityId === opp.id);
    if (!hasMission) {
      const mission: MissionTask = {
        id: `mis-${crypto.randomUUID()}`,
        userId: req.user!.id,
        opportunityId: opp.id,
        title: opp.title,
        protocolOrPlatform: opp.protocolOrPlatform,
        deadlineUtc: opp.deadlineUtc,
        steps: opp.steps.map((s, idx) => ({ id: `step-${idx + 1}`, label: s, completed: false })),
        proofNote: '',
        proofUrl: opp.evidence.officialUrl,
        status: new Date(opp.deadlineUtc).getTime() < Date.now() ? 'OVERDUE' : 'IN_PROGRESS',
        reminderEnabled: true,
        updatedAtUtc: now,
        isDemo: opp.isDemo,
      };
      store.missions.unshift(mission);
    }
  }
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), `OPPORTUNITY_${action}`, 'SUCCESS', opp.id);
  res.json({ ok: true });
});

// ==========================================
// OBJECTIF DE REVENU & CAPITAL EN SIMULATION (phase 10)
// Aucun ordre réel : tout est virtuel, aucune clé d'exchange n'est utilisée.
// ==========================================
function opportunitiesWithVerification(): Opportunity[] {
  return store.opportunities.map((opp) => (opp.verification ? opp : { ...opp, verification: buildVerification(opp, null) }));
}

function buildCapitalSnapshot(userId: string): CapitalSimulationSummary {
  const plan = store.capitalPlans.find((p) => p.userId === userId) ?? null;
  const projection = plan
    ? computeCapitalProjection({ plan, opportunities: opportunitiesWithVerification() })
    : null;
  const now = new Date();
  const positions = store.simPositions
    .filter((p) => p.userId === userId)
    .map((p) => previewPosition(p, now));
  const totals = summarizePositions(positions);
  return {
    plan,
    projection,
    positions,
    ...totals,
    disclaimer: CAPITAL_DISCLAIMER,
    isSimulationOnly: true,
  };
}

function pushCapitalAlert(
  user: StoredUser,
  title: string,
  message: string,
  severity: 'INFO' | 'WARNING' | 'ERROR' | 'CONFIRMED'
): void {
  store.alerts.unshift({
    id: `alt-${crypto.randomUUID()}`,
    userId: user.id,
    type: 'CAPITAL_EVENT',
    title,
    message,
    severity,
    read: false,
    createdAtUtc: new Date().toISOString(),
    isDemo: user.isDemo,
  });
}

app.get('/api/v1/capital', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json(buildCapitalSnapshot(req.user!.id));
});

app.put('/api/v1/capital/plan', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const parsed = validateCapitalPlanInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.reason });
    return;
  }
  const nowIso = new Date().toISOString();
  let plan = store.capitalPlans.find((p) => p.userId === user.id);
  if (plan) {
    Object.assign(plan, parsed.value, { updatedAtUtc: nowIso });
  } else {
    plan = {
      id: `cap-${crypto.randomUUID()}`,
      userId: user.id,
      ...parsed.value,
      createdAtUtc: nowIso,
      updatedAtUtc: nowIso,
      isSimulationOnly: true,
    };
    store.capitalPlans.push(plan);
  }
  // Le capital initial et le capital cible restent cohérents avec le profil.
  user.initialCapital = parsed.value.initialCapitalUsdt;
  user.targetCapital = Number(
    (parsed.value.initialCapitalUsdt + parsed.value.targetMonthlyIncomeUsdt * parsed.value.horizonMonths).toFixed(2)
  );
  user.updatedAtUtc = nowIso;
  saveStore();
  appendAuditEvent(
    user.id,
    maskEmail(user.email),
    'CAPITAL_PLAN_UPDATE',
    'SUCCESS',
    `Capital simulé ${parsed.value.initialCapitalUsdt} USDT, objectif ${parsed.value.targetMonthlyIncomeUsdt} USDT/mois`
  );
  res.json(buildCapitalSnapshot(user.id));
});

app.post('/api/v1/capital/simulate/start', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const plan = store.capitalPlans.find((p) => p.userId === user.id);
  if (!plan) {
    res.status(409).json({ error: 'Enregistrez d’abord un plan de capital.' });
    return;
  }
  const projection = computeCapitalProjection({ plan, opportunities: opportunitiesWithVerification() });
  if (projection.allocations.length === 0) {
    res.status(409).json({
      error: 'Aucune opportunité VÉRIFIÉE avec un profil de rendement et une échéance future. La simulation ne peut pas démarrer.',
      projection,
    });
    return;
  }
  const now = new Date();
  const nowIso = now.toISOString();
  for (const existing of store.simPositions) {
    if (existing.userId === user.id && existing.status === 'ACTIVE') {
      existing.status = 'STOPPED';
      existing.exitValueUsdt = Number((existing.principalUsdt + existing.accruedUsdt).toFixed(2));
      existing.exitedAtUtc = nowIso;
      existing.exitReason = 'Remplacée par un nouveau démarrage de simulation';
    }
  }
  for (const alloc of projection.allocations) {
    store.simPositions.push({
      id: `sim-${crypto.randomUUID()}`,
      userId: user.id,
      opportunityId: alloc.opportunityId,
      title: alloc.title,
      platform: alloc.platform,
      principalUsdt: alloc.amountUsdt,
      aprPct: alloc.aprPct,
      lockDays: alloc.lockDays,
      flexible: alloc.flexible,
      status: 'ACTIVE',
      startedAtUtc: nowIso,
      lastAccrualAtUtc: nowIso,
      accruedUsdt: 0,
      exitValueUsdt: null,
      exitedAtUtc: null,
      exitReason: null,
      isSimulationOnly: true,
    });
  }
  pushCapitalAlert(
    user,
    'Simulation de capital démarrée',
    `${projection.allocations.length} position(s) simulée(s) pour ${projection.allocations.reduce((acc, a) => acc + a.amountUsdt, 0).toFixed(2)} USDT placés. Aucun argent réel.`,
    'INFO'
  );
  saveStore();
  appendAuditEvent(
    user.id,
    maskEmail(user.email),
    'CAPITAL_SIMULATION_START',
    'SUCCESS',
    `${projection.allocations.length} position(s) simulée(s)`
  );
  res.json(buildCapitalSnapshot(user.id));
});

app.post('/api/v1/capital/simulate/accrue', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const now = new Date();
  let changed = false;
  store.simPositions = store.simPositions.map((position) => {
    if (position.userId !== user.id || position.status !== 'ACTIVE') return position;
    const accrued = accruePosition(position, now);
    let next = accrued.position;
    if (accrued.newlyAccruedUsdt > 0) changed = true;
    if (next.status === 'MATURED') {
      pushCapitalAlert(
        user,
        'Position simulée arrivée à échéance',
        `${next.title} : verrou de ${next.lockDays} jours terminé. Capital + intérêts disponibles en simulation.`,
        'INFO'
      );
      changed = true;
    }
    if (next.status === 'ACTIVE') {
      const opp = store.opportunities.find((o) => o.id === next.opportunityId);
      const guarded = checkTrustGuardrail(next, opp, now);
      if (guarded.exited) {
        next = guarded.position;
        pushCapitalAlert(user, 'Sortie automatique (confiance)', `${next.title} : ${guarded.reason}`, 'WARNING');
        appendAuditEvent(user.id, maskEmail(user.email), 'CAPITAL_SIMULATION_AUTO_EXIT', 'SUCCESS', `${next.id} · ${next.exitReason}`);
        changed = true;
      }
    }
    return next;
  });
  if (changed) saveStore();
  res.json(buildCapitalSnapshot(user.id));
});

app.post('/api/v1/capital/positions/:id/exit', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const now = new Date();
  const index = store.simPositions.findIndex((p) => p.id === req.params.id && p.userId === user.id);
  if (index < 0) {
    res.status(404).json({ error: 'Position simulée introuvable.' });
    return;
  }
  const preview = previewPosition(store.simPositions[index], now);
  if (preview.status === 'STOPPED') {
    res.status(409).json({ error: 'Cette position est déjà clôturée.' });
    return;
  }
  store.simPositions[index] = {
    ...preview,
    status: 'STOPPED',
    exitValueUsdt: Number((preview.principalUsdt + preview.accruedUsdt).toFixed(2)),
    exitedAtUtc: now.toISOString(),
    exitReason: 'Arrêt manuel',
  };
  pushCapitalAlert(
    user,
    'Position simulée clôturée',
    `${preview.title} : arrêt manuel, ${(preview.principalUsdt + preview.accruedUsdt).toFixed(2)} USDT retournés en simulation.`,
    'INFO'
  );
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'CAPITAL_SIMULATION_EXIT', 'SUCCESS', preview.id);
  res.json(buildCapitalSnapshot(user.id));
});

// ==========================================
// PHASE 23 — CAPITAL RÉEL DÉLÉGUÉ (agent)
// Désactivé par défaut : exige REAL_CAPITAL_ENABLED=true et
// REAL_TRADING_ENABLED=true, un plan Pro/VIP, un mandat auto armé et une
// connexion exchange réelle. Les sorties de risque restent prioritaires.
// ==========================================
function roundUsd(value: number): number {
  return Math.round(value * 100) / 100;
}

function findCapitalAgent(userId: string): RealCapitalAgent | null {
  return store.capitalAgents.find((a) => a.userId === userId) ?? null;
}

function ensureCapitalAgentDraft(user: StoredUser): RealCapitalAgent {
  const existing = findCapitalAgent(user.id);
  if (existing) return existing;
  const nowIso = new Date().toISOString();
  const agent: RealCapitalAgent = {
    id: `rcap-${crypto.randomUUID()}`,
    userId: user.id,
    status: 'DRAFT',
    connectionId: '',
    providerName: '',
    capitalUsdt: 0,
    preferences: { ...DEFAULT_CAPITAL_PREFERENCES },
    startedAtUtc: null,
    stoppedAtUtc: null,
    lastTickAtUtc: null,
    lastTickSummary: null,
    createdAtUtc: nowIso,
    updatedAtUtc: nowIso,
  };
  store.capitalAgents.push(agent);
  return agent;
}

function validAutoMandate(userId: string, now = new Date()): RealTradingMandate | null {
  const mandate = store.realMandates.find((m) => m.userId === userId);
  if (!mandate || !mandate.active || mandate.autoAllowed !== true) return null;
  if (Date.parse(mandate.expiresAtUtc) <= now.getTime()) return null;
  return mandate;
}

function realCapitalBlockReason(user: StoredUser, now = new Date()): string | null {
  if (user.isDemo) return 'Compte DEMO : le capital réel est interdit. Créez un compte réel vérifié.';
  if (!realCapitalFlagEnabled()) return realCapitalDisabledReason();
  const plan = getEffectivePlan(user.id, now);
  const limits = getPlanLimits(plan);
  if (limits.realCapitalMaxUsdt <= 0) {
    return `Plan ${getPlanLabel(plan)} : capital réel indisponible (simulation uniquement). Passez en Pro ou VIP.`;
  }
  if (!user.emailVerified) return 'Confirmez votre adresse e-mail avant de déléguer du capital réel.';
  if (!isSubscriptionActive(user.id, now)) {
    return 'Abonnement mensuel inactif : activez l’abonnement dans Paramètres → Abonnement pour déléguer du capital réel.';
  }
  const config = realConfigFor(user);
  if (!config.enabled) return realTradingDisabledReason(config);
  return null;
}

function buildRealCapitalSnapshot(user: StoredUser): RealCapitalSnapshot {
  const now = new Date();
  const plan = getEffectivePlan(user.id, now);
  const limits = getPlanLimits(plan);
  const agent = findCapitalAgent(user.id);
  const preferences = agent?.preferences ?? { ...DEFAULT_CAPITAL_PREFERENCES };
  const positions = store.realCapitalPositions.filter((p) => p.userId === user.id).slice(0, 200);
  const open = positions.filter((p) => p.status === 'OPEN' || p.status === 'EXITING');
  const totalInvestedUsdt = roundUsd(open.reduce((acc, p) => acc + p.allocatedUsdt, 0));
  const totalValueUsdt = roundUsd(open.reduce((acc, p) => acc + realPositionMarketValueUsdt(p), 0));
  const unrealizedPnlUsdt = roundUsd(open.reduce((acc, p) => acc + realPositionUnrealizedPnlUsdt(p), 0));
  const realizedPnlUsdt = roundUsd(
    positions.reduce((acc, p) => acc + (p.realizedPnlUsdt ?? 0), 0)
  );
  const monthlyIncomeProjectionUsdt = roundUsd(
    open.reduce((acc, p) => acc + (p.allocatedUsdt * (p.aprPct / 100)) / 12, 0)
  );
  const eligibleCount = selectRealCapitalCandidates({
    opportunities: opportunitiesWithVerification(),
    preferences,
    now,
  }).length;
  const disabledReason = realCapitalBlockReason(user, now);
  const mandate = store.realMandates.find((m) => m.userId === user.id) ?? null;
  const autoMandateValid = Boolean(validAutoMandate(user.id, now));
  const connections = store.realConnections
    .filter((c) => c.userId === user.id)
    .map((c) => ({
      id: c.id,
      providerName: c.providerName,
      maskedAccount: c.maskedAccount,
      status: c.status,
      lastBalanceUsdt: c.lastBalanceUsdt,
    }));
  return {
    enabled: disabledReason === null,
    disabledReason,
    plan,
    limits: {
      realCapitalMaxUsdt: limits.realCapitalMaxUsdt,
      maxPositions: limits.realCapitalMaxPositions,
    },
    agent,
    positions,
    eligibleCount,
    preferences,
    monthlyIncomeProjectionUsdt,
    totalInvestedUsdt,
    totalValueUsdt,
    unrealizedPnlUsdt,
    realizedPnlUsdt,
    connections,
    mandate,
    autoMandateValid,
    phrases: { start: REAL_CAPITAL_PHRASES.start },
    disclaimer: REAL_CAPITAL_DISCLAIMER,
  };
}

interface RealCapitalTickResult {
  ok: boolean;
  opened: number;
  closed: number;
  failed: number;
  exitsPending: number;
  messages: string[];
  skipped?: string;
}

const realCapitalTickLocks = new Set<string>();

async function realClientPrice(client: CcxtRealClient, symbol: string): Promise<number | null> {
  if (typeof client.fetchTicker !== 'function') return null;
  try {
    const ticker = await client.fetchTicker(symbol);
    for (const candidate of [ticker.last, ticker.close, ticker.ask, ticker.bid]) {
      const value = Number(candidate);
      if (Number.isFinite(value) && value > 0) return value;
    }
  } catch {
    // prix indisponible : le dernier prix connu est conservé
  }
  return null;
}

/**
 * Cycle de l'agent de capital réel : contrôle de validité des opportunités,
 * sorties automatiques, puis réallocation dynamique dans l'enveloppe déléguée.
 */
async function runRealCapitalAgent(
  user: StoredUser,
  opts: { now?: Date; trigger: string; forceOpen?: boolean; closeAll?: boolean }
): Promise<RealCapitalTickResult> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const result: RealCapitalTickResult = {
    ok: true,
    opened: 0,
    closed: 0,
    failed: 0,
    exitsPending: 0,
    messages: [],
  };
  const agent = findCapitalAgent(user.id);
  if (!agent || agent.status !== 'ACTIVE') return { ...result, ok: false, skipped: 'Agent inactif.' };
  if (realCapitalTickLocks.has(user.id)) return { ...result, ok: false, skipped: 'Cycle déjà en cours.' };
  realCapitalTickLocks.add(user.id);
  try {
    const blockReason = opts.closeAll
      ? user.isDemo
        ? 'Compte DEMO : le capital réel est interdit.'
        : !realCapitalFlagEnabled()
          ? realCapitalDisabledReason()
          : null
      : realCapitalBlockReason(user, now);
    if (blockReason) {
      agent.lastTickAtUtc = nowIso;
      agent.lastTickSummary = `Cycle ignoré : ${blockReason}`;
      agent.updatedAtUtc = nowIso;
      return { ...result, ok: false, skipped: blockReason };
    }
    const conn = store.realConnections.find((c) => c.id === agent.connectionId && c.userId === user.id);
    if (!conn || conn.status !== 'CONNECTED') {
      agent.lastTickAtUtc = nowIso;
      agent.lastTickSummary = 'Cycle ignoré : connexion réelle indisponible. Reconnectez une clé valide dans Trading réel.';
      agent.updatedAtUtc = nowIso;
      return { ...result, ok: false, skipped: agent.lastTickSummary };
    }
    const mandate = validAutoMandate(user.id, now);
    if (!mandate) {
      const summary = `Mandat auto requis ou expiré : réarmez-le dans Trading réel (mot de passe + phrase « ${REAL_PHRASES.auto} »).`;
      if (!String(agent.lastTickSummary ?? '').startsWith('Mandat auto requis')) {
        pushCapitalAlert(
          user,
          'Capital réel : mandat requis',
          `${summary} Les positions ouvertes restent surveillées sans nouvel ordre.`,
          'WARNING'
        );
      }
      agent.lastTickAtUtc = nowIso;
      agent.lastTickSummary = summary;
      agent.updatedAtUtc = nowIso;
      return { ...result, ok: false, skipped: summary };
    }
    const config = realConfigFor(user);
    let client: CcxtRealClient;
    let secrets: string[] = [];
    try {
      const credentials = realCredentialsOf(user, conn);
      secrets = [credentials.apiKey, credentials.apiSecret, credentials.passphrase ?? ''];
      client = await createRealExchangeClient(conn.provider, credentials);
    } catch (error) {
      const message = sanitizeRealError(error instanceof Error ? error.message : String(error), secrets) || 'Identifiants réels illisibles.';
      agent.lastTickAtUtc = nowIso;
      agent.lastTickSummary = `Cycle ignoré : ${message}`;
      agent.updatedAtUtc = nowIso;
      return { ...result, ok: false, skipped: agent.lastTickSummary };
    }

    let credentialsRejected = false;
    const dayKey = nowIso.slice(0, 10);
    const countTodayOrders = () =>
      store.realOrders.filter(
        (o) =>
          o.userId === user.id &&
          o.createdAtUtc.slice(0, 10) === dayKey &&
          !['FAILED', 'REJECTED', 'CANCELED'].includes(o.status)
      );
    let dayCount = countTodayOrders().length;
    let dayNotional = countTodayOrders().reduce((acc, o) => acc + o.amountUsdt, 0);

    const recordOrder = (
      side: 'BUY' | 'SELL',
      symbol: string,
      amountUsdt: number,
      outcome: {
        ok: boolean;
        baseQuantity: number;
        referencePrice: number | null;
        exchangeOrderId?: string | null;
        status?: string;
        filledQuantity?: number;
        averagePrice?: number | null;
        feeUsdt?: number | null;
        error?: string;
        credentialsRejected?: boolean;
      },
      positionId: string | null
    ): RealOrder => {
      const order: RealOrder = {
        id: `rord-${crypto.randomUUID()}`,
        userId: user.id,
        connectionId: conn.id,
        provider: conn.provider,
        symbol,
        side,
        type: 'MARKET',
        amountUsdt: roundUsd(amountUsdt),
        baseQuantity: outcome.baseQuantity,
        limitPrice: null,
        status: outcome.ok ? ((outcome.status as RealOrder['status']) ?? 'SUBMITTED') : outcome.credentialsRejected ? 'REJECTED' : 'FAILED',
        exchangeOrderId: outcome.exchangeOrderId ?? null,
        filledQuantity: outcome.filledQuantity ?? 0,
        averagePrice: outcome.averagePrice ?? null,
        feeUsdt: outcome.feeUsdt ?? null,
        idempotencyKey: `capital-${side.toLowerCase()}-${crypto.randomUUID()}`,
        errorMessage: outcome.ok ? null : sanitizeRealError(outcome.error ?? 'Erreur exchange.', secrets) || 'Erreur exchange.',
        createdAtUtc: nowIso,
        updatedAtUtc: nowIso,
        source: 'CAPITAL_AGENT',
        capitalPositionId: positionId,
        isReal: true,
      };
      store.realOrders.unshift(order);
      return order;
    };

    const applyCredentialsRejected = (): void => {
      credentialsRejected = true;
      conn.status = 'REVOKED';
      conn.errorMessage = 'Clés refusées par l’exchange lors d’un ordre réel.';
      revokeRealMandate(user.id, 'Clés réelles refusées');
      pushRealAlert(user, 'Clés réelles refusées', `Connexion ${conn.providerName} révoquée : l’exchange a refusé la clé.`, 'ERROR');
    };

    const openBuy = async (
      allocation: {
        opportunityId: string;
        title: string;
        platform: string;
        category: Opportunity['category'];
        network: string;
        symbol: string;
        aprPct: number;
        amountUsdt: number;
        trustScore: number;
      }
    ): Promise<boolean> => {
      if (credentialsRejected) return false;
      const guard = evaluateRealOrderGuardrails({
        config,
        mandate: {
          active: mandate.active,
          expiresAtUtc: mandate.expiresAtUtc,
          maxOrderUsdt: mandate.maxOrderUsdt,
          maxDailyUsdt: mandate.maxDailyUsdt,
          maxOrdersPerDay: mandate.maxOrdersPerDay,
          autoAllowed: mandate.autoAllowed === true,
        },
        amountUsdt: allocation.amountUsdt,
        dayOrdersCount: dayCount,
        dayNotionalUsdt: dayNotional,
        now,
        requireAuto: true,
      });
      if (!guard.ok) {
        result.messages.push(`Ordre d’achat ignoré (${allocation.symbol}) : ${guard.error}`);
        return false;
      }
      let outcome;
      try {
        outcome = await executeRealOrder(client, {
          symbol: allocation.symbol,
          side: 'BUY',
          type: 'MARKET',
          amountUsdt: allocation.amountUsdt,
          limitPrice: null,
        });
      } catch (error) {
        outcome = {
          ok: false,
          baseQuantity: 0,
          referencePrice: null,
          error: error instanceof Error ? error.message : String(error),
        };
      }
      const order = recordOrder('BUY', allocation.symbol, allocation.amountUsdt, outcome, null);
      if (!outcome.ok) {
        result.failed += 1;
        result.messages.push(`Achat ${allocation.symbol} non exécuté : ${order.errorMessage}`);
        appendAuditEvent(user.id, maskEmail(user.email), 'CAPITAL_REAL_ORDER', 'ERROR', `BUY ${allocation.symbol} ${allocation.amountUsdt} USDT : ${order.errorMessage}`);
        if (outcome.credentialsRejected) applyCredentialsRejected();
        return false;
      }
      dayCount += 1;
      dayNotional += allocation.amountUsdt;
      const quantity = outcome.filledQuantity && outcome.filledQuantity > 0 ? outcome.filledQuantity : outcome.baseQuantity;
      const entryPrice = outcome.averagePrice && outcome.averagePrice > 0 ? outcome.averagePrice : outcome.referencePrice ?? 0;
      const position: RealCapitalPosition = {
        id: `rcpos-${crypto.randomUUID()}`,
        userId: user.id,
        agentId: agent.id,
        opportunityId: allocation.opportunityId,
        title: allocation.title,
        platform: allocation.platform,
        category: allocation.category,
        network: allocation.network,
        symbol: allocation.symbol,
        connectionId: conn.id,
        provider: conn.provider,
        allocatedUsdt: allocation.amountUsdt,
        quantity,
        entryPrice,
        lastPrice: entryPrice,
        lastPriceAtUtc: nowIso,
        status: 'OPEN',
        openedAtUtc: nowIso,
        closedAtUtc: null,
        exitReason: null,
        exitProceedsUsdt: null,
        realizedPnlUsdt: null,
        openOrderId: order.id,
        closeOrderId: null,
        trustScoreAtEntry: allocation.trustScore,
        aprPct: allocation.aprPct,
        lastError: null,
        isSimulationOnly: false,
      };
      order.capitalPositionId = position.id;
      store.realCapitalPositions.unshift(position);
      result.opened += 1;
      result.messages.push(`Position ouverte : ${allocation.title} (${allocation.symbol}, ${allocation.amountUsdt} USDT).`);
      appendAuditEvent(user.id, maskEmail(user.email), 'CAPITAL_REAL_ORDER', 'SUCCESS', `BUY ${allocation.symbol} ${allocation.amountUsdt} USDT (${order.status})`);
      pushCapitalAlert(user, 'Capital réel : position ouverte', `${allocation.title} · ${allocation.symbol} · ${allocation.amountUsdt} USDT investis.`, 'CONFIRMED');
      return true;
    };

    try {
      // 1) Contrôle de validité et sorties de risque (prioritaires).
      const preferences = agent.preferences;
      const plan = store.capitalPlans.find((p) => p.userId === user.id);
      const stopLossPct = plan?.stopLossPct ?? 10;
      const posIds = store.realCapitalPositions
        .filter((p) => p.userId === user.id && (p.status === 'OPEN' || p.status === 'EXITING'))
        .map((p) => p.id);
      for (const posId of posIds) {
        if (credentialsRejected) break;
        const index = store.realCapitalPositions.findIndex((p) => p.id === posId);
        if (index < 0) continue;
        let position = store.realCapitalPositions[index];
        if (position.status !== 'OPEN' && position.status !== 'EXITING') continue;
        const price = await realClientPrice(client, position.symbol);
        position = markRealPosition(position, price, now);
        const opportunity = store.opportunities.find((o) => o.id === position.opportunityId);
        let shouldExit = false;
        let reason: string | null = null;
        if (opts.closeAll) {
          shouldExit = true;
          reason = 'Arrêt de l’agent de capital réel';
        } else if (position.status === 'EXITING') {
          shouldExit = true;
          reason = position.exitReason ?? 'Sortie en attente';
        } else {
          const evaluation = evaluateRealPositionExit({ position, opportunity, preferences, now });
          if (evaluation.shouldExit) {
            shouldExit = true;
            reason = evaluation.reason;
          } else if (price !== null && realPositionStopLossTriggered(position, stopLossPct, price)) {
            shouldExit = true;
            reason = `Seuil de perte atteint (${stopLossPct} %) : sortie automatique.`;
          }
        }
        if (!shouldExit) {
          store.realCapitalPositions[index] = position;
          continue;
        }
        const markPrice = position.lastPrice > 0 ? position.lastPrice : position.entryPrice;
        const amountUsdt = Math.max(0.01, roundUsd(position.quantity * markPrice));
        let outcome;
        try {
          outcome = await executeRealOrder(client, {
            symbol: position.symbol,
            side: 'SELL',
            type: 'MARKET',
            amountUsdt,
            limitPrice: null,
            baseQuantity: position.quantity,
          });
        } catch (error) {
          outcome = {
            ok: false,
            baseQuantity: 0,
            referencePrice: null,
            error: error instanceof Error ? error.message : String(error),
          };
        }
        const order = recordOrder('SELL', position.symbol, amountUsdt, outcome, position.id);
        if (!outcome.ok) {
          result.failed += 1;
          result.exitsPending += 1;
          store.realCapitalPositions[index] = {
            ...position,
            status: 'EXITING',
            exitReason: reason,
            lastError: order.errorMessage,
          };
          result.messages.push(`Vente ${position.symbol} non exécutée : ${order.errorMessage}. Nouvel essai au prochain cycle.`);
          appendAuditEvent(user.id, maskEmail(user.email), 'CAPITAL_REAL_ORDER', 'ERROR', `SELL ${position.symbol} : ${order.errorMessage}`);
          pushCapitalAlert(user, 'Capital réel : sortie en attente', `${position.title} : ${order.errorMessage}`, 'ERROR');
          if (outcome.credentialsRejected) applyCredentialsRejected();
          continue;
        }
        const sellPrice = outcome.averagePrice && outcome.averagePrice > 0 ? outcome.averagePrice : markPrice;
        const proceeds = roundUsd(position.quantity * sellPrice);
        const realized = roundUsd(proceeds - position.allocatedUsdt);
        store.realCapitalPositions[index] = {
          ...position,
          lastPrice: sellPrice,
          lastPriceAtUtc: nowIso,
          status: 'CLOSED',
          closedAtUtc: nowIso,
          exitReason: reason,
          exitProceedsUsdt: proceeds,
          realizedPnlUsdt: realized,
          closeOrderId: order.id,
          lastError: null,
        };
        result.closed += 1;
        result.messages.push(`Position fermée : ${position.title} (${position.symbol}) · ${reason} · PnL réalisé ${realized} USDT.`);
        appendAuditEvent(user.id, maskEmail(user.email), 'CAPITAL_REAL_ORDER', 'SUCCESS', `SELL ${position.symbol} ${position.quantity} (${order.status}) : ${reason} · PnL ${realized} USDT`);
        pushCapitalAlert(user, 'Capital réel : position fermée', `${position.title} · ${position.symbol} · ${reason} · PnL réalisé ${realized} USDT.`, 'INFO');
        if (Number.isFinite(realized) && realized < 0) {
          // Perte réalisée : signalée dans l'alerte de clôture, sans masquer le montant.
        }
      }

      // 2) Réallocation dynamique dans l'enveloppe déléguée.
      const canOpen = !opts.closeAll && !credentialsRejected && (opts.forceOpen === true || preferences.autoRebalance);
      if (canOpen) {
        const openPositions = store.realCapitalPositions.filter(
          (p) => p.userId === user.id && (p.status === 'OPEN' || p.status === 'EXITING')
        );
        const limits = getPlanLimits(getEffectivePlan(user.id, now));
        const dailyCap = Math.min(config.maxDailyUsdt, mandate.maxDailyUsdt);
        const ordersCap = Math.min(config.maxOrdersPerDay, mandate.maxOrdersPerDay);
        const remainingDaily = Math.max(0, roundUsd(dailyCap - dayNotional));
        const remainingOrders = Math.max(0, ordersCap - dayCount);
        const maxPositions = Math.max(0, Math.min(limits.realCapitalMaxPositions, remainingOrders));
        const maxPerOrder = Math.max(0, Math.min(config.maxOrderUsdt, mandate.maxOrderUsdt, remainingDaily));
        if (maxPositions > 0 && remainingDaily >= 1 && maxPerOrder >= 1) {
          const planned = computeRealAllocations({
            capitalUsdt: agent.capitalUsdt,
            reservePct: plan?.reservePct ?? 15,
            maxPerOpportunityPct: plan?.maxPerOpportunityPct ?? 30,
            maxPositions,
            maxPerOrderUsdt: maxPerOrder,
            opportunities: opportunitiesWithVerification(),
            preferences,
            existingExposure: openPositions.map((p) => ({ opportunityId: p.opportunityId, allocatedUsdt: p.allocatedUsdt })),
            now,
          });
          for (const allocation of planned.allocations) {
            if (credentialsRejected) break;
            const opened = await openBuy(allocation);
            if (!opened) continue;
          }
          if (planned.allocations.length === 0 && result.opened === 0 && result.closed === 0) {
            result.messages.push(...planned.notes);
          }
        } else if (result.opened === 0 && result.closed === 0) {
          result.messages.push('Aucun nouvel achat : plafond journalier ou nombre d’ordres du jour atteint.');
        }
      }
    } finally {
      try {
        client.close?.();
      } catch {
        // fermeture best-effort
      }
    }

    agent.lastTickAtUtc = nowIso;
    agent.lastTickSummary =
      result.messages.length > 0
        ? result.messages.slice(0, 4).join(' ')
        : 'Cycle terminé : aucune action requise.';
    agent.updatedAtUtc = nowIso;
    saveStore();
    if (opts.trigger !== 'CRON' || result.opened + result.closed + result.failed > 0) {
      appendAuditEvent(
        user.id,
        maskEmail(user.email),
        'CAPITAL_REAL_TICK',
        'SUCCESS',
        `${opts.trigger} : ${result.opened} ouverture(s), ${result.closed} clôture(s), ${result.failed} échec(s), ${result.exitsPending} sortie(s) en attente`
      );
    }
    return result;
  } finally {
    realCapitalTickLocks.delete(user.id);
  }
}

app.get('/api/v1/capital/real', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json(buildRealCapitalSnapshot(req.user!));
});

app.put('/api/v1/capital/real/preferences', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const parsed = validateCapitalPreferences(req.body?.preferences ?? req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const agent = ensureCapitalAgentDraft(user);
  agent.preferences = parsed.value;
  agent.updatedAtUtc = new Date().toISOString();
  saveStore();
  appendAuditEvent(
    user.id,
    maskEmail(user.email),
    'CAPITAL_REAL_PREFERENCES',
    'SUCCESS',
    `Préférences : ${parsed.value.categories.join(',') || 'toutes catégories'}, confiance ≥ ${parsed.value.minTrustScore}, APR ≥ ${parsed.value.minAprPct} %, verrou ≤ ${parsed.value.maxLockDays} j, rééquilibrage ${parsed.value.autoRebalance ? 'oui' : 'non'}`
  );
  // Application dynamique immédiate si l'agent est actif.
  let tick: RealCapitalTickResult | null = null;
  if (agent.status === 'ACTIVE' && realCapitalFlagEnabled()) {
    try {
      tick = await runRealCapitalAgent(user, { trigger: 'PREFERENCES' });
    } catch (error) {
      logError('capital-real-preferences', error);
    }
  }
  res.json({ ...buildRealCapitalSnapshot(user), tick });
});

app.post('/api/v1/capital/real/start', requireAuth, requireVerifiedEmail, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const now = new Date();
  const nowIso = now.toISOString();
  const blockReason = realCapitalBlockReason(user, now);
  if (blockReason) {
    res.status(403).json({ code: blockReason.includes('Plan ') ? 'PLAN_UPGRADE_REQUIRED' : 'REAL_CAPITAL_DISABLED', error: blockReason });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const plan = getEffectivePlan(user.id, now);
  const limits = getPlanLimits(plan);
  const capitalUsdt = Number(body.capitalUsdt);
  if (!Number.isFinite(capitalUsdt) || capitalUsdt < 1) {
    res.status(400).json({ error: 'Montant de capital réel invalide (1 USDT minimum).' });
    return;
  }
  if (capitalUsdt > limits.realCapitalMaxUsdt) {
    res.status(403).json({
      code: 'REAL_CAPITAL_QUOTA_REACHED',
      plan,
      limit: limits.realCapitalMaxUsdt,
      error: `Le plan ${getPlanLabel(plan)} autorise au maximum ${limits.realCapitalMaxUsdt} USDT de capital réel délégué.`,
    });
    return;
  }
  if (typeof body.password !== 'string' || !verifyPassword(body.password, user.passwordHash)) {
    res.status(403).json({ error: 'Mot de passe incorrect.' });
    return;
  }
  if (typeof body.confirmText !== 'string' || body.confirmText.trim() !== REAL_CAPITAL_PHRASES.start) {
    res.status(400).json({
      code: 'CONFIRM_PHRASE_REQUIRED',
      error: `Saisissez la phrase « ${REAL_CAPITAL_PHRASES.start} » pour déléguer du capital réel.`,
    });
    return;
  }
  const mandate = validAutoMandate(user.id, now);
  if (!mandate) {
    res.status(409).json({
      code: 'AUTO_MANDATE_REQUIRED',
      error: `Capital réel non autorisé. Armez d’abord le mandat auto dans l’onglet Trading réel (mot de passe + phrase « ${REAL_PHRASES.auto} »).`,
    });
    return;
  }
  const existingAgent = findCapitalAgent(user.id);
  const openPositions = store.realCapitalPositions.filter(
    (p) => p.userId === user.id && (p.status === 'OPEN' || p.status === 'EXITING')
  );
  if (existingAgent?.status === 'ACTIVE' && openPositions.length > 0) {
    res.status(409).json({
      error: 'Un agent de capital réel est déjà actif avec des positions ouvertes. Arrêtez-le avant de redémarrer.',
    });
    return;
  }
  const conn = store.realConnections.find((c) => c.id === body.connectionId && c.userId === user.id);
  if (!conn) {
    res.status(404).json({ error: 'Connexion réelle introuvable.' });
    return;
  }
  if (conn.status !== 'CONNECTED') {
    res.status(409).json({ error: `Connexion réelle indisponible (${conn.status}). Reconnectez une clé valide.` });
    return;
  }
  const prefsParsed = body.preferences !== undefined ? validateCapitalPreferences(body.preferences) : null;
  if (prefsParsed && !prefsParsed.ok) {
    res.status(400).json({ error: prefsParsed.error });
    return;
  }
  const preferences = prefsParsed?.ok
    ? prefsParsed.value
    : existingAgent?.preferences ?? { ...DEFAULT_CAPITAL_PREFERENCES };

  const config = realConfigFor(user);
  const dayKey = nowIso.slice(0, 10);
  const today = store.realOrders.filter(
    (o) =>
      o.userId === user.id &&
      o.createdAtUtc.slice(0, 10) === dayKey &&
      !['FAILED', 'REJECTED', 'CANCELED'].includes(o.status)
  );
  const dayNotional = today.reduce((acc, o) => acc + o.amountUsdt, 0);
  const dayCount = today.length;
  const dailyCap = Math.min(config.maxDailyUsdt, mandate.maxDailyUsdt);
  const remainingDaily = roundUsd(dailyCap - dayNotional);
  if (capitalUsdt > remainingDaily) {
    res.status(409).json({
      code: 'REAL_DAILY_BUDGET_EXCEEDED',
      error: `Budget réel journalier insuffisant : ${Math.max(0, remainingDaily)} USDT disponibles aujourd’hui sur le plafond du plan et du mandat.`,
    });
    return;
  }
  const ordersCap = Math.min(config.maxOrdersPerDay, mandate.maxOrdersPerDay);
  const remainingOrders = Math.max(0, ordersCap - dayCount);
  const orderCap = Math.min(config.maxOrderUsdt, mandate.maxOrderUsdt);
  const planSim = store.capitalPlans.find((p) => p.userId === user.id);
  const preview = computeRealAllocations({
    capitalUsdt,
    reservePct: planSim?.reservePct ?? 15,
    maxPerOpportunityPct: planSim?.maxPerOpportunityPct ?? 30,
    maxPositions: Math.min(limits.realCapitalMaxPositions, remainingOrders),
    maxPerOrderUsdt: orderCap,
    opportunities: opportunitiesWithVerification(),
    preferences,
    existingExposure: openPositions.map((p) => ({ opportunityId: p.opportunityId, allocatedUsdt: p.allocatedUsdt })),
    now,
  });
  if (preview.allocations.length === 0) {
    res.status(409).json({
      code: 'NO_REAL_OPPORTUNITY',
      error:
        'Aucune opportunité vérifiée avec une route d’exécution réelle ne correspond à vos préférences et à vos plafonds. Ajustez vos préférences ou attendez un nouveau scan.',
      notes: preview.notes,
    });
    return;
  }
  const agent = ensureCapitalAgentDraft(user);
  agent.status = 'ACTIVE';
  agent.connectionId = conn.id;
  agent.providerName = conn.providerName;
  agent.capitalUsdt = roundUsd(capitalUsdt);
  agent.preferences = preferences;
  agent.startedAtUtc = nowIso;
  agent.stoppedAtUtc = null;
  agent.updatedAtUtc = nowIso;
  saveStore();
  appendAuditEvent(
    user.id,
    maskEmail(user.email),
    'CAPITAL_REAL_START',
    'SUCCESS',
    `Capital réel délégué ${roundUsd(capitalUsdt)} USDT sur ${conn.providerName} (${preview.allocations.length} allocation(s) prévue(s))`
  );
  const tick = await runRealCapitalAgent(user, { now, trigger: 'START', forceOpen: true });
  const snapshot = buildRealCapitalSnapshot(user);
  if (tick.opened === 0 && tick.failed > 0) {
    res.status(502).json({ error: tick.messages[0] ?? 'Aucun ordre réel exécuté.', tick, snapshot });
    return;
  }
  res.status(201).json({ tick, snapshot });
});

app.post('/api/v1/capital/real/tick', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const agent = findCapitalAgent(user.id);
  if (!agent || agent.status !== 'ACTIVE') {
    res.status(409).json({ error: 'Aucun agent de capital réel actif.' });
    return;
  }
  const tick = await runRealCapitalAgent(user, { trigger: 'USER' });
  res.json({ tick, snapshot: buildRealCapitalSnapshot(user) });
});

app.post('/api/v1/capital/real/stop', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const agent = findCapitalAgent(user.id);
  if (!agent || agent.status === 'DRAFT') {
    res.status(409).json({ error: 'Aucun agent de capital réel à arrêter.' });
    return;
  }
  let tick: RealCapitalTickResult | null = null;
  if (agent.status === 'ACTIVE') {
    tick = await runRealCapitalAgent(user, { trigger: 'STOP', closeAll: true });
  }
  agent.status = 'STOPPED';
  agent.stoppedAtUtc = new Date().toISOString();
  agent.updatedAtUtc = new Date().toISOString();
  agent.lastTickSummary = tick
    ? tick.skipped
      ? `Agent arrêté, mais sorties non exécutées : ${tick.skipped}`
      : tick.messages.length > 0
        ? tick.messages.slice(0, 3).join(' ')
        : 'Agent arrêté : aucune position ouverte.'
    : 'Agent arrêté.';
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'CAPITAL_REAL_STOP', 'SUCCESS', 'Agent de capital réel arrêté');
  pushCapitalAlert(user, 'Capital réel : agent arrêté', 'Aucun nouvel ordre réel ne sera envoyé.', 'INFO');
  res.json({ tick, snapshot: buildRealCapitalSnapshot(user) });
});

app.get('/api/v1/missions', requireAuth, (req: AuthedRequest, res: Response) => {
  const now = Date.now();
  const missions = store.missions
    .filter((m) => m.userId === req.user!.id)
    .map((m) => {
      if (m.status === 'IN_PROGRESS' && new Date(m.deadlineUtc).getTime() < now) {
        m.status = 'OVERDUE';
      }
      return m;
    });
  res.json({ missions });
});

app.patch('/api/v1/missions/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const mission = store.missions.find((m) => m.id === req.params.id && m.userId === req.user!.id);
  if (!mission) {
    res.status(404).json({ error: 'Mission introuvable.' });
    return;
  }
  const { steps, proofNote, proofUrl, status, reminderEnabled } = req.body ?? {};
  if (Array.isArray(steps)) {
    mission.steps = steps.map((s) => ({
      id: String(s.id),
      label: String(s.label),
      completed: Boolean(s.completed),
    }));
  }
  if (typeof proofNote === 'string') mission.proofNote = proofNote.slice(0, 300);
  if (typeof proofUrl === 'string') mission.proofUrl = proofUrl.slice(0, 300);
  if (typeof reminderEnabled === 'boolean') mission.reminderEnabled = reminderEnabled;
  if (['IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'CANCELLED'].includes(status)) {
    mission.status = status;
  } else if (mission.steps.length > 0 && mission.steps.every((s) => s.completed)) {
    mission.status = 'COMPLETED';
  }
  mission.updatedAtUtc = new Date().toISOString();
  saveStore();
  res.json({ mission });
});

// ==========================================
// MARKET SCANNER & TRADING LAB (SIMULATION ONLY)
// ==========================================
app.get('/api/v1/market/scanner', requireAuth, async (req: AuthedRequest, res: Response) => {
  const tf = req.query.timeframe;
  const timeframe = tf === '15m' || tf === '1h' || tf === '4h' || tf === '1d' ? tf : '4h';
  const simulateStale = req.query.stale === '1';
  const assets = await getMarketScannerData(timeframe, simulateStale);
  res.json({ timeframe, assets });
});

app.get('/api/v1/trading/lab', requireAuth, (req: AuthedRequest, res: Response) => {
  const backtests = store.backtests.filter((b) => b.userId === req.user!.id);
  const paperOrders = store.paperOrders.filter((o) => o.userId === req.user!.id);
  res.json({ backtests, paperOrders });
});

app.post('/api/v1/trading/backtests', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { strategyName, symbol, timeframe, periodDays, virtualCapitalUsdt, feePct, slippagePct } = req.body ?? {};
  const validStrategies = ['EMA_CROSS_20_50', 'RSI_MEAN_REVERSION', 'MACD_MOMENTUM', 'GRID_RANGE'];
  const strat = validStrategies.includes(strategyName) ? strategyName : 'EMA_CROSS_20_50';
  const tf = timeframe === '1h' || timeframe === '4h' || timeframe === '1d' ? timeframe : '4h';
  const cap = Math.max(10, Math.min(1_000_000, Number(virtualCapitalUsdt || 100)));
  const fee = Math.max(0, Math.min(2, Number(feePct ?? 0.1)));
  const slip = Math.max(0, Math.min(2, Number(slippagePct ?? 0.05)));

  const run = await runChronologicalBacktest({
    userId: req.user!.id,
    strategyName: strat,
    symbol: typeof symbol === 'string' ? symbol : 'BTC/USDT',
    timeframe: tf,
    periodDays: Math.max(7, Math.min(365, Number(periodDays || 30))),
    virtualCapitalUsdt: cap,
    feePct: fee,
    slippagePct: slip,
  });

  store.backtests.unshift(run);
  // Purge par utilisateur : le plafond ne doit jamais supprimer les essais d'un autre compte.
  const userBacktests = store.backtests.filter((b) => b.userId === req.user!.id);
  if (userBacktests.length > 50) {
    const excess = new Set(userBacktests.slice(50).map((b) => b.id));
    store.backtests = store.backtests.filter((b) => !excess.has(b.id));
  }
  saveStore();
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'TRADING_LAB_BACKTEST', 'SUCCESS', `${strat} sur ${run.symbol} (simulation uniquement)`);
  res.status(201).json({ backtest: run });
});

app.post('/api/v1/trading/paper-orders', requireAuth, (req: AuthedRequest, res: Response) => {
  const { symbol, side, quantity, entryPrice } = req.body ?? {};
  const qty = Number(quantity);
  const price = Number(entryPrice);
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
    res.status(400).json({ error: 'Quantité et prix virtuels valides requis.' });
    return;
  }
  const order: PaperOrder = {
    id: `pap-${crypto.randomUUID()}`,
    userId: req.user!.id,
    symbol: typeof symbol === 'string' ? symbol : 'BTC/USDT',
    side: side === 'SELL' ? 'SELL' : 'BUY',
    quantity: qty,
    entryPrice: price,
    feeUsdt: Number((qty * price * 0.001).toFixed(4)),
    realizedPnlUsdt: 0,
    status: 'FILLED_PAPER',
    createdAtUtc: new Date().toISOString(),
    isSimulationOnly: true,
  };
  store.paperOrders.unshift(order);
  saveStore();
  res.status(201).json({ order });
});

app.delete('/api/v1/trading/lab', requireAuth, (req: AuthedRequest, res: Response) => {
  store.backtests = store.backtests.filter((b) => b.userId !== req.user!.id);
  store.paperOrders = store.paperOrders.filter((o) => o.userId !== req.user!.id);
  saveStore();
  res.json({ ok: true });
});

// ==========================================
// ROBOTS DE TRADING EN SIMULATION (phase 11)
// Aucun ordre réel : backtest + paper trading sur bougies publiques.
// ==========================================
const BOT_SYMBOL_PATTERN = /^[A-Z0-9]{2,12}\/[A-Z0-9]{2,12}$/;

function normalizeBotSymbol(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return BOT_SYMBOL_PATTERN.test(value) ? value : 'BTC/USDT';
}

function botTimeframe(raw: unknown, fallback: '1h' | '4h' | '1d'): '1h' | '4h' | '1d' {
  return raw === '1h' || raw === '4h' || raw === '1d' ? raw : fallback;
}

function botCandleLimit(timeframe: '1h' | '4h' | '1d', periodDays: number): number {
  const hoursPerCandle = timeframe === '1h' ? 1 : timeframe === '4h' ? 4 : 24;
  const needed = Math.ceil((periodDays * 24) / hoursPerCandle) + 70;
  return Math.max(80, Math.min(1000, needed));
}

function botRealAutoInfo(user: StoredUser): BotRealAutoInfo {
  const config = realConfigFor(user);
  const mandate = store.realMandates.find((m) => m.userId === user.id) ?? null;
  const activeAuto =
    mandate && mandate.active && mandate.autoAllowed === true && new Date(mandate.expiresAtUtc).getTime() > Date.now()
      ? mandate
      : null;
  const connections = store.realConnections
    .filter((c) => c.userId === user.id && c.status === 'CONNECTED')
    .map((c) => ({
      id: c.id,
      providerName: c.providerName,
      maskedAccount: c.maskedAccount,
      lastBalanceUsdt: c.lastBalanceUsdt,
    }));
  let reason: string | null = null;
  if (user.isDemo) reason = 'Compte DEMO : le trading réel est interdit.';
  else if (!config.enabled) reason = realTradingDisabledReason(config);
  else if (!user.emailVerified) reason = 'Confirmez votre adresse e-mail avant de démarrer un robot réel.';
  else if (!isSubscriptionActive(user.id)) {
    reason = 'Abonnement mensuel inactif : activez l’abonnement dans Paramètres → Abonnement pour utiliser les robots réels.';
  } else if (connections.length === 0) reason = 'Connectez une clé réelle (lecture + TRADE, sans retrait) dans l’onglet Trading réel.';
  else if (!activeAuto) {
    reason = `Armez le mandat « auto » dans l’onglet Trading réel (mot de passe + phrase « ${REAL_PHRASES.auto} »).`;
  }
  return { available: reason === null, reason, phrase: REAL_PHRASES.auto, connections, autoMandate: activeAuto };
}

function realOrderFromDraft(
  userId: string,
  connectionId: string,
  provider: ExchangeProviderId,
  draft: AutoOrderDraft
): RealOrder {
  return {
    id: draft.id,
    userId,
    connectionId,
    provider,
    symbol: draft.symbol,
    side: draft.side,
    type: draft.type,
    amountUsdt: draft.amountUsdt,
    baseQuantity: draft.baseQuantity,
    limitPrice: draft.limitPrice,
    status: draft.status,
    exchangeOrderId: draft.exchangeOrderId,
    filledQuantity: draft.filledQuantity,
    averagePrice: draft.averagePrice,
    feeUsdt: draft.feeUsdt,
    idempotencyKey: draft.idempotencyKey,
    errorMessage: draft.errorMessage,
    createdAtUtc: draft.createdAtUtc,
    updatedAtUtc: draft.updatedAtUtc,
    source: draft.source,
    runId: draft.runId,
    isReal: true,
  };
}

function buildBotSnapshot(user: StoredUser): BotWorkspaceSnapshot {
  const userId = user.id;
  const runs = store.botRuns.filter((r) => r.userId === userId).slice(0, 20);
  const runIds = new Set(runs.map((r) => r.id));
  return {
    models: BOT_MODEL_LIST,
    backtests: store.botBacktests.filter((b) => b.userId === userId).slice(0, 30),
    runs,
    trades: store.botTrades.filter((t) => t.userId === userId && runIds.has(t.runId)).slice(0, 150),
    disclaimer: BOT_DISCLAIMER,
    isSimulationOnly: !runs.some((r) => r.executionMode === 'REAL'),
    realAuto: botRealAutoInfo(user),
  };
}

function pushBotAlert(
  user: StoredUser,
  title: string,
  message: string,
  severity: 'INFO' | 'WARNING' | 'ERROR' | 'CONFIRMED'
): void {
  store.alerts.unshift({
    id: `alt-${crypto.randomUUID()}`,
    userId: user.id,
    type: 'BOT_EVENT',
    title,
    message,
    severity,
    read: false,
    createdAtUtc: new Date().toISOString(),
    isDemo: user.isDemo,
  });
}

function realCredentialsOf(user: StoredUser, conn: (typeof store.realConnections)[number]): {
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
} {
  const plaintext = decryptSecretEnvelope(conn.encryptedCredentialsRef, secretEnvelopeAad(user.id, `real:${conn.id}`));
  if (!plaintext) throw new Error('Identifiants réels illisibles.');
  const parsed = JSON.parse(plaintext) as { apiKey?: string; apiSecret?: string; passphrase?: string };
  if (!parsed.apiKey || !parsed.apiSecret) throw new Error('Identifiants réels incomplets.');
  return { apiKey: parsed.apiKey, apiSecret: parsed.apiSecret, passphrase: parsed.passphrase };
}

/**
 * Avance un robot d'un tick : papier (phase 11) ou réel (phase 14).
 * En réel, les ordres sont envoyés à l'exchange et enregistrés dans realOrders.
 * Les écritures du store sont faites ici ; l'appelant appelle saveStore().
 */
async function executeBotTickForRun(
  runIndex: number,
  candles: MarketCandle[],
  now: Date = new Date()
): Promise<{
  run: BotRun;
  trades: BotTrade[];
  errors: string[];
  signal: AutoTickOutcome['signal'];
  price: number;
  equityUsdt: number;
  executedCount: number;
}> {
  const run = store.botRuns[runIndex];
  const model = botModelById(run.modelId);
  if (!model) throw new Error('Modèle du robot introuvable.');
  const user = store.users.find((u) => u.id === run.userId);
  const config = user ? realConfigFor(user) : getRealTradingConfig();
  const isReal = (run.executionMode ?? 'PAPER') === 'REAL';
  let client: CcxtRealClient | null = null;
  let secrets: string[] = [];
  let conn: (typeof store.realConnections)[number] | null = null;
  let prepError: string | null = null;

  if (isReal) {
    if (!user || user.isDemo) prepError = 'Compte DEMO : le trading réel est interdit.';
    else if (!config.enabled) prepError = realTradingDisabledReason(config);
    else if (!isSubscriptionActive(run.userId)) {
      prepError = 'Abonnement mensuel inactif : renouvelez l’abonnement dans Paramètres → Abonnement.';
    } else {
      conn = store.realConnections.find((c) => c.id === run.connectionId && c.userId === run.userId) ?? null;
      if (!conn) prepError = 'Connexion réelle introuvable pour ce robot.';
      else if (conn.status !== 'CONNECTED') prepError = `Connexion réelle indisponible (${conn.status}).`;
      else {
        try {
          const credentials = realCredentialsOf(user, conn);
          secrets = [credentials.apiKey, credentials.apiSecret, credentials.passphrase ?? ''];
          client = await createRealExchangeClient(conn.provider, credentials);
        } catch (error) {
          prepError =
            sanitizeRealError(error instanceof Error ? error.message : String(error), secrets) ||
            'Identifiants réels illisibles.';
        }
      }
    }
  }

  if (prepError && isReal) {
    const fallback = tickBotRun({ run: { ...run, status: 'STOPPED' }, model, candles, now });
    if (user) pushRealAlert(user, 'Robot réel : ordre impossible', `${run.modelName} sur ${run.symbol} : ${prepError}`, 'ERROR');
    return {
      run,
      trades: [],
      errors: [prepError],
      signal: fallback.signal,
      price: fallback.price,
      equityUsdt: fallback.equityUsdt,
      executedCount: 0,
    };
  }

  const dayKey = now.toISOString().slice(0, 10);
  const today = store.realOrders.filter(
    (o) =>
      o.userId === run.userId &&
      o.createdAtUtc.slice(0, 10) === dayKey &&
      !['FAILED', 'REJECTED', 'CANCELED'].includes(o.status)
  );
  const mandate = store.realMandates.find((m) => m.userId === run.userId) ?? null;
  const ctx: AutoRealContext = {
    config,
    mandate: mandate
      ? {
          active: mandate.active,
          expiresAtUtc: mandate.expiresAtUtc,
          maxOrderUsdt: mandate.maxOrderUsdt,
          maxDailyUsdt: mandate.maxDailyUsdt,
          maxOrdersPerDay: mandate.maxOrdersPerDay,
          autoAllowed: mandate.autoAllowed === true,
        }
      : null,
    dayOrdersCount: today.length,
    dayNotionalUsdt: today.reduce((sum, o) => sum + o.amountUsdt, 0),
    now,
  };

  let outcome: AutoTickOutcome;
  try {
    outcome = await tickBotWithRealOrders({ run, model, candles, client, ctx, secrets });
  } finally {
    try {
      client?.close?.();
    } catch {
      // fermeture best-effort
    }
  }

  store.botRuns[runIndex] = outcome.run;
  if (outcome.trades.length > 0) store.botTrades.unshift(...outcome.trades);
  for (const draft of outcome.orders) {
    const order = realOrderFromDraft(run.userId, conn?.id ?? run.connectionId ?? '', conn?.provider ?? 'okx', draft);
    store.realOrders.unshift(order);
    const bad = order.status === 'FAILED' || order.status === 'REJECTED';
    appendAuditEvent(
      run.userId,
      user ? maskEmail(user.email) : 'robot',
      'BOT_AUTO_ORDER',
      bad ? 'ERROR' : 'SUCCESS',
      `${order.side} ${order.symbol} ${order.amountUsdt} USDT (${order.status})${order.errorMessage ? ` : ${order.errorMessage.slice(0, 100)}` : ''}`
    );
  }
  if (user && outcome.errors.length > 0) {
    pushRealAlert(user, 'Robot réel : ordre non exécuté', `${run.modelName} sur ${run.symbol} : ${outcome.errors[0]}`, 'ERROR');
  }
  if (user && outcome.trades.length > 0) {
    pushBotAlert(
      user,
      'Robot réel : ordre exécuté',
      `${run.modelName} sur ${run.symbol} : ${outcome.trades.length} ordre(s) réel(s) exécuté(s).`,
      'CONFIRMED'
    );
  }
  if (outcome.credentialsRejected && conn) {
    conn.status = 'REVOKED';
    conn.errorMessage = 'Clés refusées par l’exchange lors d’un ordre réel.';
    revokeRealMandate(run.userId, 'Clés réelles refusées');
  }
  return {
    run: outcome.run,
    trades: outcome.trades,
    errors: outcome.errors,
    signal: outcome.signal,
    price: outcome.price,
    equityUsdt: outcome.equityUsdt,
    executedCount: outcome.executedCount,
  };
}

/** Clôture la position réelle d'un robot (SELL au marché) et enregistre l'ordre. */
async function closeRealBotRunForUser(params: {
  user: StoredUser;
  conn: (typeof store.realConnections)[number];
  run: BotRun;
  model: NonNullable<ReturnType<typeof botModelById>>;
  price: number | null;
  reason: string;
}): Promise<ClosePositionOutcome> {
  const { user, conn, run, model, price, reason } = params;
  let client: CcxtRealClient | null = null;
  let secrets: string[] = [];
  try {
    const credentials = realCredentialsOf(user, conn);
    secrets = [credentials.apiKey, credentials.apiSecret, credentials.passphrase ?? ''];
    client = await createRealExchangeClient(conn.provider, credentials);
  } catch (error) {
    const message =
      sanitizeRealError(error instanceof Error ? error.message : String(error), secrets) || 'Identifiants réels illisibles.';
    return { ok: false, run, trade: null, order: null, error: message };
  }
  try {
    const ctx: AutoRealContext = {
      config: realConfigFor(user),
      mandate: null,
      dayOrdersCount: 0,
      dayNotionalUsdt: 0,
    };
    const outcome = await closeRealBotPosition({ run, model, price, reason, client, ctx, secrets });
    if (outcome.order) {
      const order = realOrderFromDraft(user.id, conn.id, conn.provider, outcome.order);
      store.realOrders.unshift(order);
      const bad = order.status === 'FAILED' || order.status === 'REJECTED';
      appendAuditEvent(
        user.id,
        maskEmail(user.email),
        'BOT_AUTO_ORDER',
        bad ? 'ERROR' : 'SUCCESS',
        `${order.side} ${order.symbol} ${order.amountUsdt} USDT (${order.status}) · clôture robot ${run.id.slice(0, 8)}`
      );
    }
    if (outcome.credentialsRejected) {
      conn.status = 'REVOKED';
      conn.errorMessage = 'Clés refusées par l’exchange lors d’un ordre réel.';
      revokeRealMandate(user.id, 'Clés réelles refusées');
      pushRealAlert(user, 'Clés réelles refusées', `Connexion ${conn.providerName} révoquée : l’exchange a refusé la clé.`, 'ERROR');
    }
    return outcome;
  } finally {
    try {
      client?.close?.();
    } catch {
      // fermeture best-effort
    }
  }
}

app.get('/api/v1/bots', requireAuth, (req: AuthedRequest, res: Response) => {
  res.json(buildBotSnapshot(req.user!));
});

app.post('/api/v1/bots/backtests', requireAuth, async (req: AuthedRequest, res: Response) => {
  const backtestQuota = checkDailyBacktestQuota(req.user!);
  if (!backtestQuota.allowed) {
    appendAuditEvent(
      req.user!.id,
      maskEmail(req.user!.email),
      'BOT_BACKTEST',
      'REJECTED',
      `Quota quotidien atteint (${backtestQuota.used}/${backtestQuota.limit})`
    );
    res.setHeader('Retry-After', String(backtestQuota.retryAfterSec));
    res.status(429).json({
      code: 'BACKTEST_QUOTA_REACHED',
      error: `Limite de ${backtestQuota.limit} backtests par jour atteinte pour votre plan. Le compteur se réinitialise à minuit UTC.`,
      retryAfterSec: backtestQuota.retryAfterSec,
      used: backtestQuota.used,
      limit: backtestQuota.limit,
      plan: getEffectivePlan(req.user!.id),
    });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const model = botModelById(body.modelId);
  if (!model) {
    res.status(400).json({ error: 'Modèle inconnu (PRUDENT, BALANCED, AGGRESSIVE, TURTLE, GRID_DCA ou SENTINEL).' });
    return;
  }
  const symbol = normalizeBotSymbol(body.symbol);
  const timeframe = botTimeframe(body.timeframe, model.timeframe);
  const periodDays = Math.max(7, Math.min(180, Math.round(Number(body.periodDays ?? 60) || 60)));
  const capital = Math.max(10, Math.min(1_000_000, Number(body.virtualCapitalUsdt ?? 100) || 100));
  const limit = botCandleLimit(timeframe, periodDays);

  let candles;
  try {
    candles = await fetchKlines(symbol, timeframe, limit);
  } catch {
    candles = null;
  }
  if (!candles || candles.length < 60) {
    res.status(503).json({ error: 'Données de marché réelles indisponibles pour ce symbole. Backtest refusé (aucune donnée inventée).' });
    return;
  }

  const { backtest } = runBotBacktest({
    userId: req.user!.id,
    model,
    symbol,
    timeframe,
    periodDays,
    virtualCapitalUsdt: capital,
    candles,
  });
  store.botBacktests.unshift(backtest);
  const mine = store.botBacktests.filter((b) => b.userId === req.user!.id);
  if (mine.length > 50) {
    const excess = new Set(mine.slice(50).map((b) => b.id));
    store.botBacktests = store.botBacktests.filter((b) => !excess.has(b.id));
  }
  saveStore();
  appendAuditEvent(
    req.user!.id,
    maskEmail(req.user!.email),
    'BOT_BACKTEST',
    'SUCCESS',
    `${model.name} sur ${symbol} ${timeframe} : ${backtest.netPnlPct} % (${backtest.passed ? 'validé' : 'refusé'})`
  );
  res.status(201).json({ backtest, snapshot: buildBotSnapshot(req.user!) });
});

app.post('/api/v1/bots/runs', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const model = botModelById(body.modelId);
  if (!model) {
    res.status(400).json({ error: 'Modèle inconnu (PRUDENT, BALANCED, AGGRESSIVE, TURTLE, GRID_DCA ou SENTINEL).' });
    return;
  }
  const symbol = normalizeBotSymbol(body.symbol);
  const timeframe = botTimeframe(body.timeframe, model.timeframe);
  const passed = store.botBacktests.find(
    (b) => b.userId === user.id && b.modelId === model.id && b.symbol === symbol && b.timeframe === timeframe && b.passed
  ) ?? null;
  const executionMode: 'PAPER' | 'REAL' = body.executionMode === 'REAL' ? 'REAL' : 'PAPER';
  const capital = Math.max(10, Math.min(1_000_000, Number(body.virtualCapitalUsdt ?? passed?.virtualCapitalUsdt ?? 100) || 100));
  let connectionId: string | null = null;
  let realConnLabel: string | null = null;
  if (executionMode === 'REAL') {
    if (user.isDemo) {
      res.status(403).json({ error: 'Compte DEMO : le trading réel est interdit.' });
      return;
    }
    if (!user.emailVerified) {
      res.status(403).json({
        code: 'EMAIL_NOT_VERIFIED',
        error: 'Confirmez votre adresse e-mail avant de démarrer un robot réel.',
      });
      return;
    }
    if (!isSubscriptionActive(user.id)) {
      res.status(403).json({
        code: 'SUBSCRIPTION_REQUIRED',
        error: 'Abonnement mensuel inactif : activez l’abonnement dans Paramètres → Abonnement pour démarrer un robot réel.',
        subscription: getSubscriptionView(user),
      });
      return;
    }
    const config = realConfigFor(user);
    if (!config.enabled) {
      res.status(403).json({ error: realTradingDisabledReason(config), code: 'REAL_TRADING_DISABLED' });
      return;
    }
    if (typeof body.password !== 'string' || !verifyPassword(body.password, user.passwordHash)) {
      res.status(403).json({ error: 'Mot de passe incorrect.' });
      return;
    }
    if (typeof body.confirmText !== 'string' || body.confirmText.trim() !== REAL_PHRASES.auto) {
      res.status(400).json({
        code: 'CONFIRM_PHRASE_REQUIRED',
        error: `Saisissez la phrase « ${REAL_PHRASES.auto} » pour démarrer un robot réel.`,
      });
      return;
    }
    const conn = store.realConnections.find((c) => c.id === body.connectionId && c.userId === user.id);
    if (!conn) {
      res.status(404).json({ error: 'Connexion réelle introuvable.' });
      return;
    }
    if (conn.status !== 'CONNECTED') {
      res.status(409).json({ error: `Connexion réelle indisponible (${conn.status}). Reconnectez une clé valide.` });
      return;
    }
    const mandate = store.realMandates.find((m) => m.userId === user.id);
    const mandateValid = Boolean(
      mandate &&
        mandate.active &&
        mandate.autoAllowed === true &&
        Date.parse(mandate.expiresAtUtc) > Date.now()
    );
    if (!mandate || !mandateValid) {
      res.status(409).json({
        code: 'AUTO_MANDATE_REQUIRED',
        error: `Robots réels non autorisés. Armez d’abord le mandat « auto » dans l’onglet Trading réel (mot de passe + phrase « ${REAL_PHRASES.auto} »).`,
      });
      return;
    }
    const positionUsdt = Number(((capital * model.positionPct) / 100).toFixed(2));
    const orderCap = Math.min(config.maxOrderUsdt, mandate.maxOrderUsdt);
    if (!(positionUsdt > 0) || positionUsdt > orderCap) {
      res.status(400).json({
        error: `Montant par position (${positionUsdt} USDT) au-dessus du plafond par ordre (${orderCap} USDT). Réduisez le capital du robot ou augmentez le plafond du mandat.`,
      });
      return;
    }
    connectionId = conn.id;
    realConnLabel = conn.providerName;
  }
  // Limite du plan : robots simulation et robots réels en cours simultanément.
  {
    const plan = getEffectivePlan(user.id);
    const limits = getPlanLimits(plan);
    const maxRobots = executionMode === 'REAL' ? limits.realRobots : limits.simulationRobots;
    const activeSameMode = store.botRuns.filter(
      (r) => r.userId === user.id && r.status === 'RUNNING' && (r.executionMode ?? 'PAPER') === executionMode
    ).length;
    if (activeSameMode >= maxRobots) {
      appendAuditEvent(
        user.id,
        maskEmail(user.email),
        'BOT_RUN_START',
        'REJECTED',
        `Quota de robots ${executionMode === 'REAL' ? 'réels' : 'simulation'} atteint (${activeSameMode}/${maxRobots}, plan ${getPlanLabel(plan)})`
      );
      res.status(403).json({
        code: 'ROBOT_QUOTA_REACHED',
        plan,
        limit: maxRobots,
        used: activeSameMode,
        error:
          maxRobots === 0
            ? `Les robots réels ne sont pas inclus dans le plan ${getPlanLabel(plan)}. Passez au plan Pro ou VIP.`
            : `Limite de ${maxRobots} robot(s) ${executionMode === 'REAL' ? 'réel(s)' : 'de simulation'} en cours atteinte pour le plan ${getPlanLabel(plan)}. Arrêtez un robot ou passez à un plan supérieur.`,
      });
      return;
    }
  }
  if (!passed) {
    res.status(409).json({
      error: `Aucun backtest réussi pour ${model.name} sur ${symbol} (${timeframe}). Lancez d’abord un backtest validé.`,
    });
    return;
  }
  const nowIso = new Date().toISOString();
  const run: BotRun = {
    id: `bot-${crypto.randomUUID()}`,
    userId: user.id,
    modelId: model.id,
    modelName: model.name,
    symbol,
    timeframe,
    virtualCapitalUsdt: capital,
    cashUsdt: capital,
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
    peakEquityUsdt: capital,
    backtestId: passed.id,
    guardrails: {
      positionPct: model.positionPct,
      stopLossPct: model.stopLossPct,
      takeProfitPct: model.takeProfitPct,
      dailyLossLimitPct: model.dailyLossLimitPct,
      maxTradesPerDay: model.maxTradesPerDay,
    },
    executionMode,
    connectionId,
    isSimulationOnly: executionMode === 'PAPER',
  };
  store.botRuns.unshift(run);
  if (executionMode === 'REAL') {
    pushRealAlert(
      user,
      'Robot réel démarré',
      `${model.name} sur ${symbol} (${timeframe}) : ${capital} USDT alloués, ordres réels automatiques sur ${realConnLabel} dans les plafonds du mandat.`,
      'WARNING'
    );
  } else {
    pushBotAlert(user, 'Robot simulé démarré', `${model.name} sur ${symbol} (${timeframe}) avec ${capital} USDT virtuels. Aucun ordre réel.`, 'INFO');
  }
  saveStore();
  appendAuditEvent(
    user.id,
    maskEmail(user.email),
    'BOT_RUN_START',
    'SUCCESS',
    `${model.name} ${symbol} ${timeframe} (${executionMode === 'REAL' ? 'RÉEL' : 'simulation'})${realConnLabel ? ` via ${realConnLabel}` : ''}`
  );
  res.status(201).json({ run, snapshot: buildBotSnapshot(user) });
});

app.post('/api/v1/bots/runs/:id/tick', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const index = store.botRuns.findIndex((r) => r.id === req.params.id && r.userId === user.id);
  if (index < 0) {
    res.status(404).json({ error: 'Robot simulé introuvable.' });
    return;
  }
  const run = store.botRuns[index];
  if (run.status !== 'RUNNING') {
    res.status(409).json({ error: 'Ce robot est arrêté.' });
    return;
  }
  if ((run.executionMode ?? 'PAPER') === 'REAL' && !isSubscriptionActive(user.id)) {
    res.status(403).json({
      code: 'SUBSCRIPTION_REQUIRED',
      error: 'Abonnement mensuel inactif : renouvelez l’abonnement dans Paramètres → Abonnement.',
      subscription: getSubscriptionView(user),
    });
    return;
  }
  const model = botModelById(run.modelId);
  if (!model) {
    res.status(500).json({ error: 'Modèle du robot introuvable.' });
    return;
  }
  let candles;
  try {
    candles = await fetchKlines(run.symbol, run.timeframe, 200);
  } catch {
    candles = null;
  }
  if (!candles || candles.length < 60) {
    res.status(503).json({ error: 'Prix réels indisponibles pour ce symbole. Tick refusé (aucune donnée inventée).' });
    return;
  }
  const wasHalted = run.dailyLossHaltedDay;
  const outcome = await executeBotTickForRun(index, candles);
  const nextRun = store.botRuns[index];
  if (nextRun.dailyLossHaltedDay && nextRun.dailyLossHaltedDay !== wasHalted) {
    pushBotAlert(
      user,
      'Limite de perte journalière atteinte',
      `${model.name} sur ${run.symbol} : nouvelles entrées bloquées jusqu’à demain (${(run.executionMode ?? 'PAPER') === 'REAL' ? 'réel' : 'simulation'}).`,
      'WARNING'
    );
  }
  const mineRuns = new Set(store.botRuns.filter((r) => r.userId === user.id).map((r) => r.id));
  const mineTrades = store.botTrades.filter((t) => t.userId === user.id && mineRuns.has(t.runId));
  if (mineTrades.length > 500) {
    const excess = new Set(mineTrades.slice(500).map((t) => t.id));
    store.botTrades = store.botTrades.filter((t) => !excess.has(t.id));
  }
  saveStore();
  if (outcome.errors.length > 0 && outcome.trades.length === 0) {
    res.status(502).json({ error: outcome.errors[0], errors: outcome.errors, snapshot: buildBotSnapshot(user) });
    return;
  }
  res.json({
    run: nextRun,
    trades: outcome.trades,
    signal: outcome.signal,
    price: outcome.price,
    equityUsdt: outcome.equityUsdt,
    errors: outcome.errors,
    snapshot: buildBotSnapshot(user),
  });
});

app.post('/api/v1/bots/runs/:id/stop', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const index = store.botRuns.findIndex((r) => r.id === req.params.id && r.userId === user.id);
  if (index < 0) {
    res.status(404).json({ error: 'Robot simulé introuvable.' });
    return;
  }
  const run = store.botRuns[index];
  if (run.status !== 'RUNNING') {
    res.status(409).json({ error: 'Ce robot est déjà arrêté.' });
    return;
  }
  const model = botModelById(run.modelId);
  if (!model) {
    res.status(500).json({ error: 'Modèle du robot introuvable.' });
    return;
  }
  let price = run.lastPriceUsdt ?? run.entryPrice;
  try {
    const candles = await fetchKlines(run.symbol, run.timeframe, 100);
    if (candles && candles.length > 0) price = candles[candles.length - 1].close;
  } catch {
    // On garde le dernier prix connu si le marché est injoignable.
  }
  if ((run.executionMode ?? 'PAPER') === 'REAL') {
    let stoppedRun: BotRun;
    if (run.quantity > 0) {
      const conn = store.realConnections.find((c) => c.id === run.connectionId && c.userId === user.id);
      if (!conn) {
        res.status(409).json({ error: 'Connexion réelle introuvable : impossible de vendre la position. Le robot reste en cours.' });
        return;
      }
      const closure = await closeRealBotRunForUser({ user, conn, run, model, price, reason: 'Arrêt manuel' });
      if (!closure.ok) {
        saveStore();
        res.status(502).json({
          error: `Arrêt impossible : ${closure.error ?? 'ordre de vente non exécuté.'} Le robot reste en cours et la position reste ouverte sur l’exchange.`,
          snapshot: buildBotSnapshot(user),
        });
        return;
      }
      if (closure.trade) store.botTrades.unshift(closure.trade);
      stoppedRun = { ...closure.run, status: 'STOPPED', stopReason: 'Arrêt manuel', lastTickAtUtc: new Date().toISOString() };
    } else {
      stoppedRun = stopBotRun({ run, model, price, reason: 'Arrêt manuel', status: 'STOPPED' }).run;
    }
    store.botRuns[index] = stoppedRun;
    pushRealAlert(user, 'Robot réel arrêté', `${model.name} sur ${run.symbol} : arrêt manuel, position clôturée par ordre au marché.`, 'INFO');
    saveStore();
    appendAuditEvent(user.id, maskEmail(user.email), 'BOT_RUN_STOP', 'SUCCESS', `${run.id} (réel)`);
    res.json({ snapshot: buildBotSnapshot(user) });
    return;
  }
  const result = stopBotRun({ run, model, price, reason: 'Arrêt manuel', status: 'STOPPED' });
  store.botRuns[index] = result.run;
  if (result.trades.length > 0) store.botTrades.unshift(...result.trades);
  pushBotAlert(user, 'Robot simulé arrêté', `${model.name} sur ${run.symbol} : arrêt manuel.`, 'INFO');
  saveStore();
  appendAuditEvent(user.id, maskEmail(user.email), 'BOT_RUN_STOP', 'SUCCESS', run.id);
  res.json({ snapshot: buildBotSnapshot(user) });
});

app.post('/api/v1/bots/emergency-stop', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  let stopped = 0;
  let realCloseFailed = 0;
  for (let i = 0; i < store.botRuns.length; i += 1) {
    const run = store.botRuns[i];
    if (run.userId !== user.id || run.status !== 'RUNNING') continue;
    const model = botModelById(run.modelId);
    if (!model) continue;
    if ((run.executionMode ?? 'PAPER') === 'REAL') {
      let closedRun = run;
      let closeNote = '';
      if (run.quantity > 0) {
        const conn = store.realConnections.find((c) => c.id === run.connectionId && c.userId === user.id);
        const closure: ClosePositionOutcome = conn
          ? await closeRealBotRunForUser({
              user,
              conn,
              run,
              model,
              price: run.lastPriceUsdt ?? run.entryPrice,
              reason: 'Arrêt d’urgence',
            })
          : { ok: false, run, trade: null, order: null, error: 'Connexion réelle introuvable.' };
        if (closure.trade) store.botTrades.unshift(closure.trade);
        if (closure.ok) closedRun = closure.run;
        else {
          realCloseFailed += 1;
          closeNote = ` (vente réelle non exécutée : ${closure.error ?? 'erreur exchange'})`;
        }
      }
      store.botRuns[i] = {
        ...closedRun,
        status: 'KILLED',
        stopReason: `Arrêt d’urgence${closeNote}`,
        lastTickAtUtc: new Date().toISOString(),
      };
      stopped += 1;
      continue;
    }
    const result = stopBotRun({
      run,
      model,
      price: run.lastPriceUsdt ?? run.entryPrice,
      reason: 'Arrêt d’urgence',
      status: 'KILLED',
    });
    if (result.trades.length > 0) store.botTrades.unshift(...result.trades);
    store.botRuns[i] = result.run;
    stopped += 1;
  }
  if (stopped > 0) {
    pushBotAlert(
      user,
      'Arrêt d’urgence des robots',
      `${stopped} robot(s) arrêté(s).${realCloseFailed > 0 ? ` ${realCloseFailed} position(s) réelle(s) n’ont pas pu être vendues : vérifiez votre exchange.` : ' Positions clôturées.'}`,
      realCloseFailed > 0 ? 'ERROR' : 'WARNING'
    );
    saveStore();
    appendAuditEvent(
      user.id,
      maskEmail(user.email),
      'BOT_EMERGENCY_STOP',
      'SUCCESS',
      `${stopped} robot(s)${realCloseFailed ? `, ${realCloseFailed} vente(s) réelle(s) échouée(s)` : ''}`
    );
  }
  res.json({ stopped, realCloseFailed, snapshot: buildBotSnapshot(user) });
});

// ==========================================
// REPORTS, ALERTS, AUDIT, RISK SCAN & GEMINI ASSISTANT
// ==========================================
// ==========================================
// WEBHOOK BREVO (rebonds et plaintes spam, phase 5)
// ==========================================
/**
 * Brevo poste ici les événements de livraison (`hard_bounce`, `spam`,
 * `blocked`, `invalid_email`, `unsubscribed`). On ne traite que les événements
 * bloquants : ils marquent l'adresse comme non joignable pour ne pas continuer
 * à dégrader la réputation du domaine d'envoi.
 *
 * Le jeton est comparé en temps constant et passé en en-tête ou en query
 * (`?token=`) selon la configuration du webhook dans Brevo.
 */
const BREVO_BLOCKING_EVENTS = new Set(['hard_bounce', 'spam', 'blocked', 'invalid_email', 'unsubscribed']);

app.post('/api/v1/webhooks/brevo', (req: Request, res: Response) => {
  const expected = process.env.BREVO_WEBHOOK_TOKEN?.trim();
  if (!expected || expected.length < 16) {
    res.status(503).json({ error: 'BREVO_WEBHOOK_TOKEN absent ou trop court (16 caractères minimum).' });
    return;
  }
  const provided = String(req.headers['x-brevo-webhook-token'] ?? (typeof req.query.token === 'string' ? req.query.token : ''));
  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    res.status(401).json({ error: 'Jeton de webhook invalide.' });
    return;
  }

  const raw = Array.isArray(req.body) ? req.body : [req.body];
  const events = raw.slice(0, 100) as Array<{ event?: unknown; email?: unknown; reason?: unknown }>;
  let blocked = 0;
  let ignored = 0;

  for (const item of events) {
    const event = typeof item?.event === 'string' ? item.event.toLowerCase() : '';
    const email = typeof item?.email === 'string' ? item.email.trim().toLowerCase() : '';
    if (!BREVO_BLOCKING_EVENTS.has(event) || !email) {
      ignored += 1;
      continue;
    }
    const user = store.users.find((u) => u.email.toLowerCase() === email);
    if (!user) {
      // Adresse inconnue (e-mail de test, ancien compte supprimé) : rien à faire.
      ignored += 1;
      continue;
    }
    user.emailDeliveryBlocked = true;
    user.emailDeliveryBlockedReason = event;
    user.emailDeliveryBlockedAtUtc = new Date().toISOString();
    user.updatedAtUtc = user.emailDeliveryBlockedAtUtc;
    blocked += 1;
    appendAuditEvent(
      user.id,
      maskEmail(user.email),
      'EMAIL_DELIVERY_BLOCKED',
      'SUCCESS',
      `Webhook Brevo: ${event}${typeof item.reason === 'string' ? ` (${item.reason.slice(0, 80)})` : ''}`
    );
  }

  if (blocked > 0) saveStore();
  res.json({ ok: true, blocked, ignored });
});

// ==========================================
// SCANS PLANIFIÉS (déclenchés par Cron Cloudflare / QStash)
// ==========================================
const SCAN_INTERVALS_MS: Record<string, number> = {
  DAILY: 24 * 3600_000,
  EVERY_12H: 12 * 3600_000,
  EVERY_6H: 6 * 3600_000,
};

app.post('/api/v1/internal/ingest-opportunities', (req: Request, res: Response) => {
  const secret = (process.env.INGEST_SECRET ?? process.env.SCAN_TRIGGER_SECRET)?.trim();
  if (!secret || secret.length < 16) {
    res.status(503).json({ error: 'INGEST_SECRET (ou SCAN_TRIGGER_SECRET) absent ou trop court (16 caractères minimum).' });
    return;
  }
  const provided = String(req.headers['x-ingest-secret'] ?? '');
  const providedBuf = Buffer.from(provided, 'utf8');
  const secretBuf = Buffer.from(secret, 'utf8');
  if (providedBuf.length !== secretBuf.length || !crypto.timingSafeEqual(providedBuf, secretBuf)) {
    res.status(401).json({ error: 'Secret d’ingestion invalide.' });
    return;
  }

  const result = ingestOpportunities(store.opportunities, req.body);
  if (result.accepted.length > 0) {
    // Rapport de confiance initial (sans réseau) : les preuves statiques sont
    // évaluées tout de suite, la collecte sociale passe par la route dédiée.
    for (const accepted of result.accepted) {
      const stored = store.opportunities.find((o) => o.id === accepted.id);
      if (stored) stored.verification = buildVerification(stored, null);
    }
    saveStore();
    appendAuditEvent(
      'system',
      'internal:ingest',
      'OPPORTUNITY_INGEST',
      'SUCCESS',
      `${result.inserted} ajoutée(s), ${result.updated} mise(s) à jour, ${result.rejected.length} rejetée(s)`
    );
  } else {
    appendAuditEvent('system', 'internal:ingest', 'OPPORTUNITY_INGEST', 'REJECTED', `${result.rejected.length} entrée(s) rejetée(s)`);
  }

  res.status(result.accepted.length > 0 ? 200 : 400).json({
    inserted: result.inserted,
    updated: result.updated,
    rejected: result.rejected,
    total: store.opportunities.length,
  });
});

// VÉRIFICATION DE CONFIANCE (phase 9) : collecte sociale + règles + preuves
// Réservée au secret d'ingestion / de scan, comme l'import d'opportunités.
app.post('/api/v1/internal/verification/refresh', async (req: Request, res: Response) => {
  const secret = (process.env.INGEST_SECRET ?? process.env.SCAN_TRIGGER_SECRET)?.trim();
  if (!secret || secret.length < 16) {
    res.status(503).json({ error: 'INGEST_SECRET (ou SCAN_TRIGGER_SECRET) absent ou trop court (16 caractères minimum).' });
    return;
  }
  const provided = String(req.headers['x-ingest-secret'] ?? '');
  const providedBuf = Buffer.from(provided, 'utf8');
  const secretBuf = Buffer.from(secret, 'utf8');
  if (providedBuf.length !== secretBuf.length || !crypto.timingSafeEqual(providedBuf, secretBuf)) {
    res.status(401).json({ error: 'Secret d’ingestion invalide.' });
    return;
  }

  const body = (req.body ?? {}) as { ids?: unknown; social?: unknown; bypassCache?: unknown };
  const requestedIds = Array.isArray(body.ids)
    ? body.ids.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : null;
  const useSocial = body.social !== false;
  const bypassCache = body.bypassCache === true;
  const maxTargets = requestedIds ? 15 : 5;

  let targets = requestedIds
    ? store.opportunities.filter((o) => requestedIds.includes(o.id))
    : store.opportunities.slice(0, maxTargets);
  if (targets.length > maxTargets) targets = targets.slice(0, maxTargets);

  if (targets.length === 0) {
    res.status(404).json({ error: 'Aucune opportunité ciblée.' });
    return;
  }

  const results: Array<{
    id: string;
    verdict: string;
    trustScore: number;
    scamRisk: number;
    mentions: number | null;
    sources: Array<{ source: string; ok: boolean; count: number; error: string | null }> | null;
  }> = [];

  for (const opp of targets) {
    let social = null;
    if (useSocial) {
      const query = opp.trustInputs?.socialQuery || opp.protocolOrPlatform || opp.title;
      try {
        social = await collectSocialTruth(query, { bypassCache });
      } catch (error) {
        logError('verification:social', error);
      }
    }
    const verification = buildVerification(opp, social, new Date());
    opp.verification = verification;
    results.push({
      id: opp.id,
      verdict: verification.verdict,
      trustScore: verification.trustScore,
      scamRisk: verification.scamRisk,
      mentions: verification.social ? verification.social.mentions : null,
      sources: verification.social ? verification.social.sources : null,
    });
  }

  saveStore();
  appendAuditEvent(
    'system',
    'internal:verification',
    'OPPORTUNITY_VERIFICATION_REFRESH',
    'SUCCESS',
    `${results.length} opportunité(s) vérifiée(s), ${results.filter((r) => r.verdict === 'FAKE').length} rejetée(s) comme fausse(s)`
  );

  res.json({ refreshed: results.length, social: useSocial, results });
});

// TICK DES ROBOTS (phase 11 simulés, phase 14 réels) — appelé par le cron
// (secret partagé). Lit les prix réels une fois par couple symbole/unité de
// temps, puis avance chaque robot en cours : signal, stop-loss, take-profit,
// limites du jour. En mode réel, les ordres partent sur l'exchange dans les
// plafonds du mandat auto (5 robots réels traités au maximum par appel).
app.post('/api/v1/internal/bots/tick', async (req: Request, res: Response) => {
  const secret = process.env.SCAN_TRIGGER_SECRET?.trim();
  if (!secret || secret.length < 16) {
    res.status(503).json({ error: 'SCAN_TRIGGER_SECRET absent ou trop court (16 caractères minimum).' });
    return;
  }
  const provided = String(req.headers['x-scan-secret'] ?? '');
  const providedBuf = Buffer.from(provided, 'utf8');
  const secretBuf = Buffer.from(secret, 'utf8');
  if (providedBuf.length !== secretBuf.length || !crypto.timingSafeEqual(providedBuf, secretBuf)) {
    res.status(401).json({ error: 'Secret de scan invalide.' });
    return;
  }

  const cacheKey = (symbol: string, timeframe: string) => `${symbol}:${timeframe}`;
  const candleCache = new Map<string, Awaited<ReturnType<typeof fetchKlines>>>();
  let processed = 0;
  let traded = 0;
  let failed = 0;
  let realProcessed = 0;
  let realOrders = 0;

  for (let i = 0; i < store.botRuns.length && processed < 30; i += 1) {
    const run = store.botRuns[i];
    if (run.status !== 'RUNNING') continue;
    const model = botModelById(run.modelId);
    if (!model) continue;
    const isReal = (run.executionMode ?? 'PAPER') === 'REAL';
    if (isReal && realProcessed >= 5) continue;
    if (isReal && !isSubscriptionActive(run.userId)) continue;
    processed += 1;
    if (isReal) realProcessed += 1;
    const key = cacheKey(run.symbol, run.timeframe);
    if (!candleCache.has(key)) {
      let candles = null;
      try {
        candles = await fetchKlines(run.symbol, run.timeframe, 200);
      } catch {
        candles = null;
      }
      candleCache.set(key, candles && candles.length >= 60 ? candles : null);
    }
    const candles = candleCache.get(key);
    if (!candles) {
      failed += 1;
      continue;
    }
    const user = store.users.find((u) => u.id === run.userId);
    const wasHalted = run.dailyLossHaltedDay;
    let outcome;
    try {
      outcome = await executeBotTickForRun(i, candles);
    } catch (error) {
      logError('internal:bots-tick', error);
      failed += 1;
      continue;
    }
    if (outcome.trades.length > 0) {
      traded += outcome.trades.length;
      if (isReal) realOrders += outcome.trades.length;
    }
    if (outcome.errors.length > 0) failed += 1;
    const nextRun = store.botRuns[i];
    if (user && nextRun.dailyLossHaltedDay && nextRun.dailyLossHaltedDay !== wasHalted) {
      pushBotAlert(
        user,
        'Limite de perte journalière atteinte',
        `${model.name} sur ${run.symbol} : nouvelles entrées bloquées jusqu’à demain (${isReal ? 'réel' : 'simulation'}).`,
        'WARNING'
      );
    }
  }

  if (processed > 0) {
    saveStore();
    appendAuditEvent(
      'system',
      'internal:bots-tick',
      'BOT_TICK_ALL',
      'SUCCESS',
      `${processed} robot(s), ${traded} ordre(s) (${realOrders} réel(s)), ${failed} échec(s)`
    );
  }
  res.json({ processed, traded, failed, realProcessed, realOrders });
});

// SURVEILLANCE DU CAPITAL SIMULÉ (phase 10) — appelée par le cron (secret partagé).
// Applique les intérêts courus, les sorties automatiques sur confiance dégradée
// et, si `shockPct` est fourni (test de résistance), le seuil de perte du plan.
app.post('/api/v1/internal/capital/monitor', async (req: Request, res: Response) => {
  // Même secret que le cron des scans : le Worker Cloudflare appelle cette
  // route chaque heure avec l'en-tête x-scan-secret.
  const secret = process.env.SCAN_TRIGGER_SECRET?.trim();
  if (!secret || secret.length < 16) {
    res.status(503).json({ error: 'SCAN_TRIGGER_SECRET absent ou trop court (16 caractères minimum).' });
    return;
  }
  const provided = String(req.headers['x-scan-secret'] ?? '');
  const providedBuf = Buffer.from(provided, 'utf8');
  const secretBuf = Buffer.from(secret, 'utf8');
  if (providedBuf.length !== secretBuf.length || !crypto.timingSafeEqual(providedBuf, secretBuf)) {
    res.status(401).json({ error: 'Secret de scan invalide.' });
    return;
  }

  const body = (req.body ?? {}) as { shockPct?: unknown; asOfUtc?: unknown };
  const now = new Date();
  let asOf = now;
  if (typeof body.asOfUtc === 'string') {
    const parsed = new Date(body.asOfUtc);
    const maxFuture = now.getTime() + 10 * 365 * 86400_000;
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() < now.getTime() - 86400_000 || parsed.getTime() > maxFuture) {
      res.status(400).json({ error: 'asOfUtc invalide (date ISO, entre hier et +10 ans).' });
      return;
    }
    asOf = parsed;
  }
  let shockPct = 0;
  if (body.shockPct !== undefined && body.shockPct !== null) {
    if (typeof body.shockPct !== 'number' || !Number.isFinite(body.shockPct) || body.shockPct < 0 || body.shockPct > 100) {
      res.status(400).json({ error: 'shockPct invalide (0 à 100).' });
      return;
    }
    shockPct = body.shockPct;
  }

  let processed = 0;
  let accruedCount = 0;
  let exitedTrust = 0;
  let exitedShock = 0;
  let matured = 0;

  store.simPositions = store.simPositions.map((position) => {
    if (position.status !== 'ACTIVE') return position;
    processed += 1;
    const user = store.users.find((u) => u.id === position.userId);
    if (!user) return position;
    const plan = store.capitalPlans.find((p) => p.userId === user.id);
    const accrued = accruePosition(position, asOf);
    let next = accrued.position;
    if (accrued.newlyAccruedUsdt > 0) accruedCount += 1;
    if (next.status === 'MATURED') {
      matured += 1;
      pushCapitalAlert(
        user,
        'Position simulée arrivée à échéance',
        `${next.title} : verrou de ${next.lockDays} jours terminé. Capital + intérêts disponibles en simulation.`,
        'INFO'
      );
    }
    const opp = store.opportunities.find((o) => o.id === next.opportunityId);
    const trustCheck = checkTrustGuardrail(next, opp, asOf);
    if (trustCheck.exited) {
      next = trustCheck.position;
      exitedTrust += 1;
      pushCapitalAlert(user, 'Sortie automatique (confiance)', `${next.title} : ${trustCheck.reason}`, 'WARNING');
    } else if (next.status === 'ACTIVE' && shockPct > 0) {
      const shockCheck = applyShockGuardrail(next, shockPct, plan?.stopLossPct ?? 10, asOf);
      if (shockCheck.exited) {
        next = shockCheck.position;
        exitedShock += 1;
        pushCapitalAlert(user, 'Sortie automatique (seuil de perte)', `${next.title} : ${shockCheck.reason}`, 'ERROR');
      }
    }
    return next;
  });

  // Agent de capital réel (phase 23) : uniquement si les drapeaux réels sont actifs.
  let realAgents = 0;
  let realOpened = 0;
  let realClosed = 0;
  let realFailed = 0;
  if (realCapitalFlagEnabled()) {
    const realNow = new Date();
    const activeAgents = store.capitalAgents.filter((a) => a.status === 'ACTIVE').slice(0, 25);
    for (const agent of activeAgents) {
      const agentUser = store.users.find((u) => u.id === agent.userId);
      if (!agentUser) continue;
      realAgents += 1;
      try {
        const outcome = await runRealCapitalAgent(agentUser, { now: realNow, trigger: 'CRON' });
        realOpened += outcome.opened;
        realClosed += outcome.closed;
        realFailed += outcome.failed;
      } catch (error) {
        realFailed += 1;
        logError('capital-real-monitor', error);
      }
    }
  }

  if (processed > 0 || realAgents > 0) {
    saveStore();
    appendAuditEvent(
      'system',
      'internal:capital-monitor',
      'CAPITAL_SIMULATION_MONITOR',
      'SUCCESS',
      `${processed} position(s), ${exitedTrust} sortie(s) confiance, ${exitedShock} sortie(s) seuil de perte, ${matured} échéance(s) · capital réel : ${realAgents} agent(s), ${realOpened} ouverture(s), ${realClosed} clôture(s), ${realFailed} échec(s)`
    );
  }
  res.json({ processed, accrued: accruedCount, exitedTrust, exitedShock, matured, realAgents, realOpened, realClosed, realFailed });
});

// WALLET EN GARDE INTERNE (étape 1, sans blockchain) — liste et confirmation
// opérateur des transferts « ledgerOnly ». Protégées par le secret de scan.
function internalSecretOk(req: Request, res: Response): boolean {
  const secret = process.env.SCAN_TRIGGER_SECRET?.trim();
  if (!secret || secret.length < 16) {
    res.status(503).json({ error: 'SCAN_TRIGGER_SECRET absent ou trop court (16 caractères minimum).' });
    return false;
  }
  const provided = String(req.headers['x-scan-secret'] ?? '');
  const providedBuf = Buffer.from(provided, 'utf8');
  const secretBuf = Buffer.from(secret, 'utf8');
  if (providedBuf.length !== secretBuf.length || !crypto.timingSafeEqual(providedBuf, secretBuf)) {
    res.status(401).json({ error: 'Secret de scan invalide.' });
    return false;
  }
  return true;
}

app.get('/api/v1/internal/custody/transfers', (req: Request, res: Response) => {
  if (!internalSecretOk(req, res)) return;
  const pending = store.transfers
    .filter(
      (trf) =>
        (trf.ledgerOnly || trf.custodyMode === 'EVM') &&
        trf.state !== 'CONFIRMED' &&
        trf.state !== 'FAILED' &&
        trf.state !== 'REJECTED'
    )
    .map((trf) => ({
      id: trf.id,
      userId: trf.userId,
      direction: trf.direction,
      asset: trf.asset,
      network: trf.network,
      grossAmount: trf.grossAmount,
      netAmount: trf.netAmount,
      estimatedFee: trf.estimatedFee,
      fromAddress: trf.fromAddress,
      toAddress: trf.toAddress,
      state: trf.state,
      txHash: trf.txHash,
      custodyMode: trf.custodyMode ?? 'LEDGER',
      ledgerOnly: Boolean(trf.ledgerOnly),
      verificationStatus: trf.verificationStatus,
      isDemo: trf.isDemo,
      createdAtUtc: trf.createdAtUtc,
    }));
  res.json({
    transfers: pending,
    count: pending.length,
    disclaimer: custodyEvmEnabled() ? CUSTODY_EVM_DISCLAIMER : CUSTODY_DISCLAIMER,
  });
});

app.post('/api/v1/internal/custody/transfers/:id/confirm', async (req: Request, res: Response) => {
  if (!internalSecretOk(req, res)) return;
  const trf = store.transfers.find((t) => t.id === req.params.id);
  if (!trf) {
    res.status(404).json({ error: 'Transfert introuvable.' });
    return;
  }
  const wallet = store.wallets.find(
    (w) => w.userId === trf.userId && w.address === (trf.direction === 'DEPOSIT_TO_WALLET' ? trf.toAddress : trf.fromAddress)
  );
  if (!wallet || wallet.connectorType !== 'CUSTODY') {
    res.status(404).json({ code: 'CUSTODY_WALLET_NOT_FOUND', error: 'Wallet en garde associé introuvable.' });
    return;
  }
  const isEvmCustody = trf.custodyMode === 'EVM' || wallet.custodyMode === 'EVM';
  if (!trf.ledgerOnly && !isEvmCustody) {
    res.status(400).json({ code: 'NOT_CUSTODY_TRANSFER', error: 'Ce transfert n’est pas un transfert en garde.' });
    return;
  }
  const now = new Date().toISOString();
  if (trf.state === 'CONFIRMED') {
    res.json({ transfer: trf, wallet, idempotent: true });
    return;
  }
  if (trf.state === 'FAILED' || trf.state === 'REJECTED' || trf.state === 'REPLACED') {
    res.status(409).json({ code: 'TRANSFER_NOT_PENDING', error: `Transfert dans l’état ${trf.state} : confirmation impossible.` });
    return;
  }

  if (isEvmCustody) {
    if (trf.direction !== 'WITHDRAW_TO_EXCHANGE') {
      res.status(400).json({
        code: 'CUSTODY_EVM_DEPOSIT_AUTO_VERIFY',
        error: 'Les dépôts EVM sont vérifiés on-chain par la route utilisateur ou le scan automatique, pas par la confirmation opérateur.',
      });
      return;
    }
    const allowed = wallet.allowlistedAddresses.find(
      (entry) => entry.network === trf.network && entry.address.trim().toLowerCase() === trf.toAddress.trim().toLowerCase()
    );
    if (!allowed || (Number.isFinite(Date.parse(allowed.unlocksAtUtc)) && Date.now() < Date.parse(allowed.unlocksAtUtc))) {
      trf.state = 'REJECTED';
      trf.verificationStatus = 'FAILED';
      trf.verificationProvider = 'CUSTODY_EVM';
      trf.verificationDetail = 'Destination absente de l’allowlist ou délai de sécurité de 15 minutes non écoulé.';
      trf.updatedAtUtc = now;
      saveStore();
      appendAuditEvent('internal:custody', 'internal:custody', 'CUSTODY_TRANSFER_CONFIRMED', 'REJECTED', 'Retrait EVM hors allowlist bloqué avant signature');
      res.status(403).json({ code: 'DESTINATION_NOT_ALLOWLISTED', error: trf.verificationDetail, transfer: trf });
      return;
    }
    if (wallet.balanceUsdt + 1e-9 < trf.grossAmount) {
      res.status(400).json({ code: 'INSUFFICIENT_BALANCE', error: 'Solde du wallet en garde insuffisant pour ce virement.' });
      return;
    }
    if (trf.txHash) {
      res.json({ transfer: trf, wallet, idempotent: true, message: 'Transaction déjà diffusée : aucune nouvelle signature.' });
      return;
    }
    if (custodyEvmBroadcastLocks.has(trf.id)) {
      res.status(409).json({
        code: 'CUSTODY_EVM_BROADCAST_IN_PROGRESS',
        error: 'Signature et diffusion déjà en cours pour ce virement. Réessayez dans quelques secondes.',
      });
      return;
    }
    custodyEvmBroadcastLocks.add(trf.id);
    const token = getCustodyEvmToken(trf.network, trf.asset);
    const cfg = getCustodyEvmNetwork(trf.network);
    if (!token || !cfg) {
      custodyEvmBroadcastLocks.delete(trf.id);
      res.status(400).json({
        code: 'CUSTODY_EVM_ASSET_UNSUPPORTED',
        error: `Jeton ERC-20 non configuré pour ${trf.asset} sur ${trf.network}.`,
      });
      return;
    }
    const keyRecord = store.custodyKeys.find((k) => k.userId === wallet.userId && k.walletId === wallet.id);
    if (!keyRecord) {
      custodyEvmBroadcastLocks.delete(trf.id);
      appendAuditEvent('internal:custody', 'internal:custody', 'CUSTODY_EVM_WITHDRAWAL_BROADCAST', 'ERROR', 'Clé chiffrée introuvable pour ce wallet');
      res.status(500).json({ code: 'CUSTODY_EVM_KEY_UNAVAILABLE', error: 'Clé privée chiffrée introuvable pour ce wallet en garde.' });
      return;
    }
    const privateKeyHex = decryptCustodyEvmKey(keyRecord.encryptedPrivateKey, wallet.userId, wallet.id);
    if (!privateKeyHex) {
      custodyEvmBroadcastLocks.delete(trf.id);
      appendAuditEvent('internal:custody', 'internal:custody', 'CUSTODY_EVM_WITHDRAWAL_BROADCAST', 'ERROR', 'Clé chiffrée illisible (clé maîtresse ou AAD)');
      res.status(500).json({ code: 'CUSTODY_EVM_KEY_UNREADABLE', error: 'Clé privée chiffrée illisible. Vérifiez ENVELOPPE_MASTER_KEY et la rotation.' });
      return;
    }
    try {
      const amountUnits = tokenAmountToUnits(trf.grossAmount, token.decimals);
      const rpcUrl = getCustodyRpcUrl(trf.network);
      const onchainBalance = await getEvmTokenBalance(rpcUrl, token.address, wallet.address);
      if (onchainBalance < amountUnits) {
        res.status(400).json({
          code: 'CUSTODY_EVM_INSUFFICIENT_ONCHAIN_BALANCE',
          error: `Solde on-chain insuffisant : ${unitsToTokenAmount(onchainBalance, token.decimals)} ${trf.asset} disponible, ${trf.grossAmount} demandé. Synchronisez le solde.`,
        });
        return;
      }
      const sent = await sendErc20Transfer({
        network: trf.network,
        privateKeyHex,
        tokenAddress: token.address,
        toAddress: trf.toAddress,
        amountUnits,
        rpcUrl,
      });
      trf.txHash = sent.txHash;
      trf.state = 'PENDING';
      trf.confirmations = 0;
      trf.verificationStatus = 'PENDING';
      trf.verificationProvider = 'CUSTODY_EVM';
      trf.verificationDetail = `Transaction signée et diffusée on-chain (nonce ${sent.nonce}). En attente de ${trf.requiredConfirmations} confirmations.`;
      trf.verifiedAtUtc = null;
      trf.receivedAmount = null;
      trf.updatedAtUtc = now;
      saveStore();
      appendAuditEvent(
        'internal:custody',
        'internal:custody',
        'CUSTODY_EVM_WITHDRAWAL_BROADCAST',
        'SUCCESS',
        `${trf.grossAmount} ${trf.asset} vers ${trf.toAddress.slice(0, 8)}...${trf.toAddress.slice(-4)} (tx ${sent.txHash.slice(0, 12)}..., nonce ${sent.nonce})`
      );
      res.json({ transfer: trf, wallet, idempotent: false, broadcast: { txHash: sent.txHash, nonce: sent.nonce } });
    } catch (error) {
      const code = error instanceof CustodyEvmError ? error.code : 'CUSTODY_EVM_BROADCAST_FAILED';
      const message = error instanceof Error ? error.message : 'Diffusion on-chain impossible.';
      trf.verificationDetail = `Échec de diffusion : ${message}`.slice(0, 220);
      trf.updatedAtUtc = now;
      saveStore();
      appendAuditEvent('internal:custody', 'internal:custody', 'CUSTODY_EVM_WITHDRAWAL_BROADCAST', 'ERROR', message.slice(0, 160));
      const clientError = [
        'CUSTODY_EVM_GAS_REQUIRED',
        'CUSTODY_EVM_INVALID_AMOUNT',
        'CUSTODY_EVM_ESTIMATE_FAILED',
        'CUSTODY_EVM_NETWORK_UNSUPPORTED',
      ].includes(code);
      res.status(clientError ? 400 : 502).json({ code, error: message, transfer: trf });
    } finally {
      custodyEvmBroadcastLocks.delete(trf.id);
    }
    return;
  }

  if (trf.direction === 'WITHDRAW_TO_EXCHANGE') {
    const allowed = wallet.allowlistedAddresses.find(
      (entry) => entry.network === trf.network && entry.address.trim().toLowerCase() === trf.toAddress.trim().toLowerCase()
    );
    if (!allowed || (Number.isFinite(Date.parse(allowed.unlocksAtUtc)) && Date.now() < Date.parse(allowed.unlocksAtUtc))) {
      trf.state = 'REJECTED';
      trf.verificationStatus = 'FAILED';
      trf.verificationProvider = 'CUSTODY_LEDGER';
      trf.verificationDetail = 'Destination absente de l’allowlist ou délai de sécurité de 15 minutes non écoulé.';
      trf.updatedAtUtc = now;
      saveStore();
      appendAuditEvent('internal:custody', 'internal:custody', 'CUSTODY_TRANSFER_CONFIRMED', 'REJECTED', 'Retrait hors allowlist bloqué avant débit');
      res.status(403).json({ code: 'DESTINATION_NOT_ALLOWLISTED', error: trf.verificationDetail, transfer: trf });
      return;
    }
    if (wallet.balanceUsdt + 1e-9 < trf.grossAmount) {
      res.status(400).json({ code: 'INSUFFICIENT_BALANCE', error: 'Solde du wallet en garde insuffisant pour ce virement.' });
      return;
    }
  }
  if (!trf.txHash) {
    trf.txHash = `CUSTODY-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  }
  trf.state = 'CONFIRMED';
  trf.confirmations = trf.requiredConfirmations;
  trf.verificationStatus = 'NOT_REQUIRED';
  trf.verificationProvider = 'CUSTODY_LEDGER';
  trf.verificationDetail = 'Confirmé par l’opérateur sur registre interne en garde (sans transaction on-chain).';
  trf.verifiedAtUtc = now;
  trf.receivedAmount = trf.direction === 'DEPOSIT_TO_WALLET' ? trf.netAmount : trf.grossAmount;
  trf.updatedAtUtc = now;

  const idemKey = `trf-confirmed:${trf.id}`;
  const alreadyInLedger = store.ledger.some((l) => l.idempotencyKey === idemKey);
  if (!alreadyInLedger) {
    if (trf.direction === 'DEPOSIT_TO_WALLET') {
      wallet.balanceUsdt = Number((wallet.balanceUsdt + trf.netAmount).toFixed(4));
    } else {
      wallet.balanceUsdt = Math.max(0, Number((wallet.balanceUsdt - trf.grossAmount).toFixed(4)));
    }
    wallet.balanceSource = 'LEDGER_ESTIMATE';
    wallet.balanceSourceDetail = 'Solde interne en garde mis à jour par le ledger (confirmation opérateur, sans on-chain)';
    wallet.balanceUpdatedAtUtc = now;
    store.ledger.unshift({
      id: `led-${crypto.randomUUID()}`,
      userId: trf.userId,
      idempotencyKey: idemKey,
      type: trf.direction === 'DEPOSIT_TO_WALLET' ? 'DEPOSIT' : 'WITHDRAWAL',
      source: 'WALLET',
      sourceDetail: `${trf.network} (wallet en garde interne)`,
      proofOrHash: trf.txHash,
      timestampUtc: now,
      asset: trf.asset,
      grossAmount: trf.direction === 'DEPOSIT_TO_WALLET' ? trf.grossAmount : -trf.grossAmount,
      fee: trf.estimatedFee,
      netAmount: trf.direction === 'DEPOSIT_TO_WALLET' ? trf.netAmount : -trf.grossAmount,
      status: 'CONFIRMED',
      reference: trf.id.slice(0, 12).toUpperCase(),
      note: 'Transfert en garde interne confirmé par opérateur (registre applicatif, sans blockchain)',
      isDemo: trf.isDemo,
    });
  }
  saveStore();
  const owner = store.users.find((u) => u.id === trf.userId);
  appendAuditEvent(
    'internal:custody',
    'internal:custody',
    'CUSTODY_TRANSFER_CONFIRMED',
    'SUCCESS',
    `${trf.direction} ${trf.grossAmount} ${trf.asset} confirmé sur le registre interne (${owner ? maskEmail(owner.email) : trf.userId})`
  );
  res.json({ transfer: trf, wallet, idempotent: false });
});

// Scan planifié des dépôts ERC-20 des wallets en garde EVM (route interne).
app.post('/api/v1/internal/custody/evm/scan-deposits', async (req: Request, res: Response) => {
  if (!internalSecretOk(req, res)) return;
  if (!custodyEvmEnabled()) {
    res.status(403).json({
      code: 'CUSTODY_EVM_DISABLED',
      error: 'Le wallet en garde EVM est désactivé (CUSTODY_WALLET_ENABLED et CUSTODY_EVM_ENABLED).',
    });
    return;
  }
  const requestedUserId = typeof req.body?.userId === 'string' ? req.body.userId : null;
  const wallets = store.wallets.filter(
    (w) =>
      w.connectorType === 'CUSTODY' &&
      w.custodyMode === 'EVM' &&
      (!requestedUserId || w.userId === requestedUserId)
  );
  const results: Array<Record<string, unknown>> = [];
  let creditedTotal = 0;
  for (const wallet of wallets) {
    try {
      const scan = await scanCustodyEvmDeposits(wallet);
      const balance = await refreshCustodyEvmWalletBalance(wallet);
      creditedTotal += scan.creditedCount;
      results.push({ ...scan, balance });
    } catch (error) {
      results.push({
        walletId: wallet.id,
        userId: wallet.userId,
        network: wallet.network,
        address: wallet.address,
        error: error instanceof Error ? error.message : 'Scan impossible.',
        code: error instanceof CustodyEvmError ? error.code : 'CUSTODY_EVM_SCAN_FAILED',
      });
    }
  }
  if (wallets.length > 0) {
    saveStore();
    appendAuditEvent(
      'internal:custody-evm',
      'internal:custody-evm',
      'CUSTODY_EVM_DEPOSIT_SCAN',
      'SUCCESS',
      `${wallets.length} wallet(s), ${creditedTotal} dépôt(s) crédité(s)`
    );
  }
  res.json({ processed: wallets.length, credited: creditedTotal, results });
});

// RÉCONCILIATION PÉRIODIQUE — appelée par le cron, sans écriture financière.
app.post('/api/v1/internal/reconcile', async (req: Request, res: Response) => {
  const secret = process.env.SCAN_TRIGGER_SECRET?.trim();
  if (!secret || secret.length < 16) {
    res.status(503).json({ error: 'SCAN_TRIGGER_SECRET absent ou trop court (16 caractères minimum).' });
    return;
  }
  const provided = String(req.headers['x-scan-secret'] ?? '');
  const providedBuf = Buffer.from(provided, 'utf8');
  const secretBuf = Buffer.from(secret, 'utf8');
  if (providedBuf.length !== secretBuf.length || !crypto.timingSafeEqual(providedBuf, secretBuf)) {
    res.status(401).json({ error: 'Secret de déclenchement invalide.' });
    return;
  }
  const requestedUserId = typeof req.body?.userId === 'string' ? req.body.userId : null;
  const users = store.users.filter((u) => !u.isDemo && (!requestedUserId || u.id === requestedUserId));
  const results: Array<{ userId: string; status: string; differenceUsdt: number }> = [];
  for (const user of users) {
    const report = await buildReconciliationReport(user);
    results.push({ userId: user.id, status: report.status, differenceUsdt: report.differenceUsdt });
  }
  appendAuditEvent(
    'system',
    'internal:reconcile',
    'RECONCILIATION_BATCH',
    'SUCCESS',
    `${results.length} compte(s), ${results.filter((r) => r.status === 'GAP').length} écart(s)`
  );
  res.json({ processed: results.length, results });
});

// MISE À JOUR DU BARÈME DE FRAIS VERSIONNÉ (source externe ou administratif).
app.post('/api/v1/internal/network-fees', (req: Request, res: Response) => {
  const secret = (process.env.INGEST_SECRET ?? process.env.SCAN_TRIGGER_SECRET)?.trim();
  if (!secret || secret.length < 16) {
    res.status(503).json({ error: 'INGEST_SECRET (ou SCAN_TRIGGER_SECRET) absent ou trop court (16 caractères minimum).' });
    return;
  }
  const provided = String(req.headers['x-ingest-secret'] ?? '');
  const providedBuf = Buffer.from(provided, 'utf8');
  const secretBuf = Buffer.from(secret, 'utf8');
  if (providedBuf.length !== secretBuf.length || !crypto.timingSafeEqual(providedBuf, secretBuf)) {
    res.status(401).json({ error: 'Secret d’ingestion invalide.' });
    return;
  }
  const validation = validateFeeParamUpdate(req.body);
  if (!validation.ok) {
    res.status(400).json({ error: validation.error });
    return;
  }
  const updated = applyFeeParamUpdate(validation.value);
  saveStore();
  appendAuditEvent(
    'system',
    'internal:network-fees',
    'NETWORK_FEE_UPDATE',
    'SUCCESS',
    `${updated.network} ${updated.asset} : ${updated.estimatedFeeUsdt} USDT (v${updated.version})`
  );
  res.json({ fee: updated });
});

/**
 * Injection de panne (phase 6, runbook). Réservée au secret de scan : elle sert
 * à répéter l'exercice « une panne simulée se diagnostique en moins de
 * 10 minutes depuis les journaux ». Elle renvoie toujours 500.
 */
app.post('/api/v1/internal/diagnostics/fault', (req: Request, res: Response, next: NextFunction) => {
  const secret = process.env.SCAN_TRIGGER_SECRET?.trim();
  if (!secret || secret.length < 16) {
    res.status(503).json({ error: 'SCAN_TRIGGER_SECRET absent ou trop court (16 caractères minimum).' });
    return;
  }
  const provided = String(req.headers['x-scan-secret'] ?? '');
  const providedBuf = Buffer.from(provided, 'utf8');
  const secretBuf = Buffer.from(secret, 'utf8');
  if (providedBuf.length !== secretBuf.length || !crypto.timingSafeEqual(providedBuf, secretBuf)) {
    res.status(401).json({ error: 'Secret de déclenchement invalide.' });
    return;
  }
  next(new Error('Panne simulée demandée par le runbook (phase 6).'));
});

app.post('/api/v1/internal/run-scheduled-scans', async (req: Request, res: Response) => {
  const secret = process.env.SCAN_TRIGGER_SECRET?.trim();
  if (!secret || secret.length < 16) {
    res.status(503).json({ error: 'SCAN_TRIGGER_SECRET absent ou trop court (16 caractères minimum).' });
    return;
  }
  const provided = String(req.headers['x-scan-secret'] ?? '');
  const providedBuf = Buffer.from(provided, 'utf8');
  const secretBuf = Buffer.from(secret, 'utf8');
  if (providedBuf.length !== secretBuf.length || !crypto.timingSafeEqual(providedBuf, secretBuf)) {
    res.status(401).json({ error: 'Secret de déclenchement invalide.' });
    return;
  }

  // Un seul scan planifié à la fois, même avec plusieurs instances.
  if (!(await acquireLock('scheduled-scan', 900))) {
    res.status(409).json({ error: 'Un scan planifié est déjà en cours.' });
    return;
  }

  const now = Date.now();
  const results: Array<{ userId: string; status: 'SCANNED' | 'SKIPPED'; reportId?: string; confirmed?: number }> = [];

  try {
    for (const user of store.users.filter((u) => !u.isDemo)) {
      const interval = SCAN_INTERVALS_MS[user.scanFrequency] ?? SCAN_INTERVALS_MS.DAILY;
      const lastRun = user.lastScheduledScanAtUtc ? Date.parse(user.lastScheduledScanAtUtc) : 0;
      if (Number.isFinite(lastRun) && lastRun > 0 && now - lastRun < interval) {
        results.push({ userId: user.id, status: 'SKIPPED' });
        continue;
      }

      const outcome = runOpportunityScan(user, store.opportunities, 'Scan planifié des opportunités');
      user.lastScheduledScanAtUtc = outcome.report.finishedAtUtc;
      user.updatedAtUtc = outcome.report.finishedAtUtc;
      store.reports.unshift(outcome.report);
      trimUserReports(user.id);
      store.alerts.unshift({
        id: `alt-${crypto.randomUUID()}`,
        userId: user.id,
        type: 'DAILY_SUMMARY',
        title: 'Scan planifié terminé',
        message: outcome.report.summaryText,
        severity: 'INFO',
        read: false,
        createdAtUtc: outcome.report.finishedAtUtc,
        isDemo: false,
      });
      appendAuditEvent(
        user.id,
        maskEmail(user.email),
        'SCAN_SCHEDULED',
        'SUCCESS',
        `${outcome.evaluated} opportunité(s) analysée(s), ${outcome.confirmed} confirmée(s)`
      );
      await notifyTelegram(user, `USDT Growth Agent\n${outcome.report.summaryText}`);
      results.push({ userId: user.id, status: 'SCANNED', reportId: outcome.report.id, confirmed: outcome.confirmed });
    }

    saveStore();
    res.json({
      ok: true,
      scanned: results.filter((r) => r.status === 'SCANNED').length,
      skipped: results.filter((r) => r.status === 'SKIPPED').length,
      results,
    });
  } catch (error) {
    // Un scan planifié qui casse ne doit pas laisser la requête pendue :
    // compteur + ligne JSON, puis 500 explicite.
    recordScanFailure('scheduled', error);
    res.status(500).json({ error: 'Le scan planifié a échoué.', requestId: (req as Request & { requestId?: string }).requestId });
  } finally {
    await releaseLock('scheduled-scan');
  }
});

app.get('/api/v1/reports', requireAuth, (req: AuthedRequest, res: Response) => {
  const alerts = store.alerts.filter((a) => a.userId === req.user!.id);
  const auditEvents = store.auditEvents.filter((a) => a.userId === req.user!.id);
  // Les rapports système (sans userId) restent partagés ; ceux d'un scan
  // utilisateur ne sont visibles que par leur auteur.
  const reports = store.reports.filter((r) => !r.userId || r.userId === req.user!.id);
  res.json({ reports, alerts, auditEvents });
});

/** Conserve les 50 derniers rapports d'un utilisateur, sans toucher aux autres. */
function trimUserReports(userId: string): void {
  const mine = store.reports.filter((r) => r.userId === userId);
  if (mine.length <= 50) return;
  const excess = new Set(mine.slice(50).map((r) => r.id));
  store.reports = store.reports.filter((r) => !excess.has(r.id));
}

/**
 * E-mail d'alerte après une modification sensible (phase 5). Ne bloque jamais
 * l'action demandée : un échec est journalisé et audité, l'utilisateur garde le
 * résultat de sa requête.
 */
async function notifySecurityAlert(
  user: StoredUser,
  kind: 'PASSWORD_CHANGED' | 'EMAIL_CHANGED',
  detail: string
): Promise<void> {
  if (user.isDemo || user.emailDeliveryBlocked || !isMailProviderConfigured()) return;
  try {
    await sendSecurityAlertEmail({
      to: user.email,
      displayName: user.displayName || 'vous',
      language: user.language,
      kind,
      detail,
      occurredAtUtc: new Date().toISOString(),
    });
    appendAuditEvent(user.id, maskEmail(user.email), 'SECURITY_ALERT_EMAIL', 'SUCCESS', `Alerte ${kind} envoyée`);
  } catch (error) {
    logError('security-alert', error);
    appendAuditEvent(
      user.id,
      maskEmail(user.email),
      'SECURITY_ALERT_EMAIL',
      'ERROR',
      error instanceof OutboundLimitError ? `${error.code} (${error.provider})` : 'échec d’envoi'
    );
  }
}

/** Push Telegram si le compte l'a activé ; une panne d'envoi ne casse pas le scan. */
async function notifyTelegram(user: StoredUser, text: string): Promise<void> {
  if (!user.telegramEnabled || !user.telegramChatIdEncrypted || !telegramConfigured()) return;
  const chatId = decryptTelegramChatId(user);
  if (!chatId) {
    appendAuditEvent(user.id, maskEmail(user.email), 'TELEGRAM_SEND', 'ERROR', 'chat_id indéchiffrable');
    return;
  }
  const result = await sendTelegramMessage(chatId, text);
  appendAuditEvent(
    user.id,
    maskEmail(user.email),
    'TELEGRAM_SEND',
    result.ok ? 'SUCCESS' : 'ERROR',
    result.ok ? 'Alerte Telegram envoyée' : `Échec Telegram: ${result.error ?? 'inconnu'}`
  );
}

app.post('/api/v1/reports/run-scan', requireAuth, async (req: AuthedRequest, res: Response) => {
  const quota = checkDailyScanQuota(req.user!);
  if (!quota.allowed) {
    appendAuditEvent(
      req.user!.id,
      maskEmail(req.user!.email),
      'SCAN_RUN',
      'REJECTED',
      `Quota quotidien atteint (${quota.used}/${quota.limit})`
    );
    res.setHeader('Retry-After', String(quota.retryAfterSec));
    res.status(429).json({
      code: 'SCAN_QUOTA_REACHED',
      error: `Limite de ${quota.limit} scans par jour atteinte pour votre plan. Le compteur se réinitialise à minuit UTC.`,
      retryAfterSec: quota.retryAfterSec,
      used: quota.used,
      limit: quota.limit,
      plan: getEffectivePlan(req.user!.id),
    });
    return;
  }
  const outcome = runOpportunityScan(
    req.user!,
    store.opportunities,
    'Scan manuel d’opportunités & contrôle éligibilité'
  );
  const { report } = outcome;
  store.reports.unshift(report);
  trimUserReports(req.user!.id);

  store.alerts.unshift({
    id: `alt-${crypto.randomUUID()}`,
    userId: req.user!.id,
    type: 'DAILY_SUMMARY',
    title: 'Rapport de scan généré',
    message: report.summaryText,
    severity: 'INFO',
    read: false,
    createdAtUtc: report.finishedAtUtc,
    isDemo: req.user!.isDemo,
  });

  appendAuditEvent(
    req.user!.id,
    maskEmail(req.user!.email),
    'SCAN_RUN',
    'SUCCESS',
    `${outcome.evaluated} opportunité(s) analysée(s), ${outcome.confirmed} confirmée(s)`
  );
  saveStore();
  await notifyTelegram(req.user!, `USDT Growth Agent\n${report.summaryText}`);
  res.status(201).json({ report });
});

app.post('/api/v1/alerts/:id/read', requireAuth, (req: AuthedRequest, res: Response) => {
  const alert = store.alerts.find((a) => a.id === req.params.id && a.userId === req.user!.id);
  if (alert) {
    alert.read = true;
    saveStore();
  }
  res.json({ ok: true });
});

app.post('/api/v1/risk/scan', requireAuth, (req: AuthedRequest, res: Response) => {
  const { url, message, contractOrSignature } = req.body ?? {};
  const result = analyzeRiskAndScam({ url, message, contractOrSignature });
  appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'RISK_SCAM_SCAN', 'SUCCESS', `Niveau détecté: ${result.riskLevel}`);
  res.json({ result });
});

// Veille crypto (phase 20) : lecture gratuite, sans abonnement. La chaîne de
// fournisseurs de news est en secours automatique ; en cas d'échec total, la
// route renvoie une liste vide au lieu d'une erreur 5xx.
app.get('/api/v1/news', requireAuth, async (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const plan = getEffectivePlan(user.id);
  const planLimits = getPlanLimits(plan);
  const raw = typeof req.query.q === 'string' ? req.query.q : 'crypto';
  const query = raw.trim().slice(0, 80) || 'crypto';
  const isCryptoQuery = query.toLowerCase() === 'crypto';
  // Plan Free : veille crypto mutualisée uniquement (0 recherche personnalisée).
  if (planLimits.newsSearchesPerDay === 0 && !isCryptoQuery) {
    res.status(403).json({
      code: 'PLAN_UPGRADE_REQUIRED',
      plan,
      error: 'Le plan Free donne accès uniquement à la veille crypto (« crypto »). Passez au plan Pro pour une recherche personnalisée.',
    });
    return;
  }
  // Plans payants : compteur journalier de recherches news.
  if (planLimits.newsSearchesPerDay > 0) {
    const quota = consumeDailyCounter(user.id, 'NEWS', planLimits.newsSearchesPerDay);
    if (!quota.allowed) {
      res.setHeader('Retry-After', String(quota.retryAfterSec));
      res.status(429).json({
        code: 'NEWS_QUOTA_REACHED',
        plan,
        error: `Limite de ${quota.limit} recherches news par jour atteinte pour le plan ${getPlanLabel(plan)}. Le compteur se réinitialise à minuit UTC.`,
        retryAfterSec: quota.retryAfterSec,
        used: quota.used,
        limit: quota.limit,
      });
      return;
    }
  }
  try {
    const report = await collectNews(query);
    res.json({
      query: report.query,
      collectedAtUtc: report.collectedAtUtc,
      provider: report.provider,
      articles: report.articles,
      sources: report.attempts.map((a) => ({ provider: a.provider, outcome: a.outcome })),
    });
  } catch (error) {
    logError('news:route', error);
    res.json({ query, collectedAtUtc: new Date().toISOString(), provider: null, articles: [], sources: [] });
  }
});

app.post('/api/v1/assistant/query', requireAuth, async (req: AuthedRequest, res: Response) => {
  const { question } = req.body ?? {};
  if (typeof question !== 'string' || !question.trim()) {
    res.status(400).json({ error: 'Veuillez saisir une question.' });
    return;
  }
  try {
    const user = req.user!;
    const plan = getEffectivePlan(user.id);
    const planLimits = getPlanLimits(plan);
    const portfolio = await computePortfolioSummary(user);
    const opportunities = enrichOpportunitiesForUser(user);

    // Mode dégradé : plan Free (réponse locale uniquement) ou aucun fournisseur
    // IA configuré. On répond avec les données persistées, sans erreur 5xx.
    if (planLimits.aiQuestionsPerDay === 0 || !isAssistantConfigured()) {
      const degraded = buildDegradedAnswer({
        question: question.trim(),
        language: user.language,
        portfolio,
        opportunities,
      });
      appendAuditEvent(
        user.id,
        maskEmail(user.email),
        'AI_RESEARCH_QUERY',
        'SUCCESS',
        planLimits.aiQuestionsPerDay === 0
          ? `Réponse locale (plan ${getPlanLabel(plan)})`
          : 'Réponse locale (aucun fournisseur IA configuré)'
      );
      res.json(degraded);
      return;
    }

    // Plans payants : compteur journalier de questions IA.
    const quota = consumeDailyCounter(user.id, 'AI', planLimits.aiQuestionsPerDay);
    if (!quota.allowed) {
      res.setHeader('Retry-After', String(quota.retryAfterSec));
      res.status(429).json({
        code: 'AI_QUOTA_REACHED',
        plan,
        error: `Limite de ${quota.limit} questions IA par jour atteinte pour le plan ${getPlanLabel(plan)}. Le compteur se réinitialise à minuit UTC.`,
        retryAfterSec: quota.retryAfterSec,
        used: quota.used,
        limit: quota.limit,
      });
      return;
    }

    // Contexte news récent, borné à 4 s et jamais bloquant : si la veille
    // échoue ou dépasse le délai, l'assistant répond avec le reste du contexte.
    let news: Awaited<ReturnType<typeof collectNews>>['articles'] = [];
    try {
      const report = await collectNews('crypto', { totalBudgetMs: 4_000 });
      news = report.articles;
    } catch (error) {
      logError('assistant:news', error);
    }

    const result = await runResearchAssistant({
      question: question.trim().slice(0, 1000),
      language: req.user!.language,
      userCountry: req.user!.country,
      portfolio,
      opportunities,
      reports: store.reports.filter((r) => !r.userId || r.userId === req.user!.id),
      news,
    });
    // Les détails internes des tentatives restent côté serveur.
    const { attempts: _attempts, ...payload } = result;
    appendAuditEvent(
      req.user!.id,
      maskEmail(req.user!.email),
      'AI_RESEARCH_QUERY',
      'SUCCESS',
      result.degraded
        ? `Réponse locale (fournisseurs IA indisponibles : ${result.provider})`
        : `Réponse sourcée générée (${result.provider})`
    );
    res.json(payload);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur fournisseur IA';
    res.status(502).json({
      error: `Impossible de générer la réponse IA pour le moment : ${msg}`,
    });
  }
});

// Export RGPD complet (droits d'accès et de portabilité). Aucune valeur
// chiffrée ni secret : `stripExchangeSecret` retire l'enveloppe des clés, les
// empreintes de session et le `chat_id` Telegram ne sont pas exportés.
app.get('/api/v1/user/export.json', requireAuth, async (req: AuthedRequest, res: Response) => {
  const uid = req.user!.id;
  const summary = await computePortfolioSummary(req.user!);
  const payload = {
    formatVersion: 1,
    exportedAtUtc: new Date().toISOString(),
    profile: sanitizeUser(req.user!),
    portfolioSummary: summary,
    exchanges: store.exchanges.filter((e) => e.userId === uid).map(stripExchangeSecret),
    wallets: store.wallets.filter((w) => w.userId === uid),
    transfers: store.transfers.filter((t) => t.userId === uid),
    ledger: store.ledger.filter((l) => l.userId === uid),
    rewards: store.rewards.filter((r) => r.userId === uid),
    opportunityActions: store.opportunityActions.filter((o) => o.userId === uid),
    missions: store.missions.filter((m) => m.userId === uid),
    backtests: store.backtests.filter((b) => b.userId === uid),
    analyticsRuns: store.analyticsRuns.filter((r) => r.userId === uid),
    paperOrders: store.paperOrders.filter((p) => p.userId === uid),
    alerts: store.alerts.filter((a) => a.userId === uid),
    reports: store.reports.filter((r) => r.userId === uid),
    subscriptions: store.subscriptions.filter((s) => s.userId === uid),
    payments: store.payments.filter((p) => p.userId === uid),
    auditEvents: store.auditEvents.filter((a) => a.userId === uid),
    sessions: store.sessions
      .filter((s) => s.userId === uid)
      .map(({ tokenHash: _hash, ...rest }) => rest),
  };
  appendAuditEvent(uid, maskEmail(req.user!.email), 'ACCOUNT_EXPORT', 'SUCCESS', 'Export RGPD téléchargé');
  saveStore();
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="usdt-growth-agent-export.json"');
  res.setHeader('Cache-Control', 'no-store');
  res.send(JSON.stringify(payload, null, 2));
});

// ==========================================
// PHASE 24 — BACK-OFFICE ADMINISTRATEUR (V1)
// Console privée : authentification et rôles séparés de l'espace client,
// permissions contrôlées côté serveur, aucune opération sur les fonds.
// ==========================================
const ADMIN_SESSION_TTL_MS = 12 * 3600_000;
const ADMIN_AUDIT_LIMIT = 2000;

interface AdminRequest extends Request {
  admin?: StoredAdminUser;
  adminSessionId?: string;
}

function sanitizeAdmin(admin: StoredAdminUser) {
  const { passwordHash: _p, mfaSecret: _m, mfaBackupCodes: _b, ...safe } = admin;
  return { ...safe, mfaEnabled: Boolean(admin.mfaEnabled) };
}

function adminMe(admin: StoredAdminUser): AdminMe {
  return { admin: sanitizeAdmin(admin) as AdminMe['admin'], permissions: adminPermissionsFor(admin.role) };
}

function adminAudit(
  actor: { id: string; email: string } | null,
  action: string,
  result: AdminAuditEvent['result'],
  objectType: string,
  objectId: string | null,
  reason: string,
  reference: string | null = null
): void {
  store.adminAuditEvents.unshift({
    id: `aad-${crypto.randomUUID()}`,
    actorAdminId: actor?.id ?? 'anonymous',
    actorEmailMasked: actor ? maskEmail(actor.email) : 'anonyme',
    action,
    objectType,
    objectId,
    reason: reason.slice(0, 300),
    result,
    reference,
    createdAtUtc: new Date().toISOString(),
  });
  if (store.adminAuditEvents.length > ADMIN_AUDIT_LIMIT) store.adminAuditEvents.length = ADMIN_AUDIT_LIMIT;
  saveStore();
}

function queryString(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

function queryInt(raw: unknown, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

/** Crée le super administrateur initial depuis l'environnement (jamais de mot de passe par défaut). */
async function ensureBootstrapAdmin(): Promise<void> {
  if (store.adminUsers.length > 0) return;
  const email = validateAdminEmail(process.env.ADMIN_BOOTSTRAP_EMAIL);
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD ?? '';
  if (!email || password.length < 12) {
    logEvent('info', 'admin_bootstrap_absent', { hint: 'ADMIN_BOOTSTRAP_EMAIL et ADMIN_BOOTSTRAP_PASSWORD (12 caractères minimum) requis pour créer le premier administrateur.' });
    return;
  }
  const passwordError = validatePassword(password, email);
  if (passwordError) {
    logEvent('warn', 'admin_bootstrap_refused', { reason: passwordError });
    return;
  }
  const nowIso = new Date().toISOString();
  store.adminUsers.push({
    id: `adm-${crypto.randomUUID()}`,
    email,
    displayName: 'Administrateur',
    role: 'SUPER_ADMIN',
    active: true,
    createdAtUtc: nowIso,
    updatedAtUtc: nowIso,
    lastLoginAtUtc: null,
    mfaEnabled: false,
    mfaSecret: null,
    mfaBackupCodes: [],
    passwordHash: hashPassword(password),
  });
  saveStore();
  logEvent('info', 'admin_bootstrap_created', { email: maskEmail(email) });
}

/** Authentification admin séparée : jeton Bearer uniquement, stocké haché. */
function requireAdmin(permission?: AdminPermission) {
  return (req: AdminRequest, res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    const token = header && header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (!token) {
      res.status(401).json({ code: 'ADMIN_AUTH_REQUIRED', error: 'Authentification administrateur requise.' });
      return;
    }
    const session = store.adminSessions.find((s) => s.tokenHash === hashSessionToken(token));
    if (!session) {
      res.status(401).json({ code: 'ADMIN_SESSION_INVALID', error: 'Session administrateur invalide ou expirée.' });
      return;
    }
    if (Date.parse(session.expiresAtUtc) <= Date.now()) {
      store.adminSessions = store.adminSessions.filter((s) => s.id !== session.id);
      saveStore();
      res.status(401).json({ code: 'ADMIN_SESSION_EXPIRED', error: 'Session administrateur expirée.' });
      return;
    }
    const admin = store.adminUsers.find((a) => a.id === session.adminId);
    if (!admin || !admin.active) {
      res.status(401).json({ code: 'ADMIN_ACCOUNT_DISABLED', error: 'Compte administrateur désactivé.' });
      return;
    }
    if (permission && !hasAdminPermission(admin.role, permission)) {
      adminAudit(admin, 'ADMIN_ACCESS_DENIED', 'REJECTED', 'route', req.path, `Permission manquante : ${permission}`);
      res.status(403).json({ code: 'ADMIN_FORBIDDEN', error: 'Accès refusé pour votre rôle.' });
      return;
    }
    session.lastActiveAtUtc = new Date().toISOString();
    req.admin = admin;
    req.adminSessionId = session.id;
    next();
  };
}

// ==========================================
// Analyses quantitatives (phase 25)
// Resultats separes du moteur de confiance. Simulation uniquement.
// ==========================================

type AnalyticsQuotaKind = 'VALIDATION' | 'MARKET' | 'COMPARISON' | 'REPORT';

function analyticsCounterKind(kind: AnalyticsQuotaKind): 'ANALYTICS_VALIDATION' | 'ANALYTICS_MARKET' | 'ANALYTICS_COMPARISON' | 'ANALYTICS_REPORT' {
  return `ANALYTICS_${kind}` as 'ANALYTICS_VALIDATION' | 'ANALYTICS_MARKET' | 'ANALYTICS_COMPARISON' | 'ANALYTICS_REPORT';
}

function analyticsQuotaLimit(userId: string, kind: AnalyticsQuotaKind): number {
  const limits = getPlanLimits(getEffectivePlan(userId));
  switch (kind) {
    case 'VALIDATION':
      return limits.analyticsValidationPerDay;
    case 'MARKET':
      return limits.analyticsMarketPerDay;
    case 'COMPARISON':
      return limits.analyticsComparisonPerDay;
    case 'REPORT':
      return limits.analyticsReportPerDay;
  }
}

function consumeAnalyticsQuota(user: StoredUser, kind: AnalyticsQuotaKind): {
  allowed: boolean;
  used: number;
  limit: number;
  retryAfterSec: number;
} {
  return consumeDailyCounter(user.id, analyticsCounterKind(kind), analyticsQuotaLimit(user.id, kind));
}

function refundAnalyticsQuota(userId: string, kind: AnalyticsQuotaKind): void {
  const id = `${userId}:${analyticsCounterKind(kind)}:${utcDayKey()}`;
  const counter = store.usageCounters.find((c) => c.id === id);
  if (counter && counter.count > 0) {
    counter.count -= 1;
    counter.updatedAtUtc = new Date().toISOString();
    saveStore();
  }
}

function sendAnalyticsError(req: AuthedRequest, res: Response, error: unknown, kind: AnalyticsQuotaKind | null): void {
  if (kind) refundAnalyticsQuota(req.user!.id, kind);
  if (error instanceof AnalyticsInputError) {
    res.status(error.status).json({ code: error.code, error: error.message });
    return;
  }
  if (error instanceof AnalyticsServiceError) {
    res.status(error.status).json({ code: error.code, error: error.message });
    return;
  }
  logError('analytics', error);
  res.status(500).json({ code: 'ANALYTICS_ERROR', error: 'Erreur interne pendant l’analyse.' });
}

function requireAnalyticsEnabled(_req: AuthedRequest, res: Response, next: NextFunction): void {
  const reason = analyticsDisabledReason();
  if (reason) {
    res.status(503).json({ code: 'ANALYTICS_DISABLED', error: reason });
    return;
  }
  next();
}

function requireAnalyticsQuota(kind: AnalyticsQuotaKind) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const quota = consumeAnalyticsQuota(req.user!, kind);
    if (!quota.allowed) {
      const plan = getEffectivePlan(req.user!.id);
      appendAuditEvent(
        req.user!.id,
        maskEmail(req.user!.email),
        `ANALYTICS_${kind}`,
        'REJECTED',
        `Quota quotidien atteint (${quota.used}/${quota.limit})`
      );
      res.setHeader('Retry-After', String(quota.retryAfterSec));
      res.status(429).json({
        code: 'ANALYTICS_QUOTA_REACHED',
        error: `Limite de ${quota.limit} analyse(s) de ce type par jour atteinte pour le plan ${getPlanLabel(plan)}. Le compteur se réinitialise à minuit UTC.`,
        retryAfterSec: quota.retryAfterSec,
        used: quota.used,
        limit: quota.limit,
        plan,
      });
      return;
    }
    next();
  };
}

app.get('/api/v1/analytics/overview', requireAuth, (req: AuthedRequest, res: Response) => {
  const user = req.user!;
  const plan = getEffectivePlan(user.id);
  const reason = analyticsDisabledReason();
  res.json({
    enabled: !reason,
    reason,
    plan,
    disclaimer: ANALYTICS_DISCLAIMER,
    trustEngineUnchanged: true,
    limits: {
      validationPerDay: analyticsQuotaLimit(user.id, 'VALIDATION'),
      marketPerDay: analyticsQuotaLimit(user.id, 'MARKET'),
      comparisonPerDay: analyticsQuotaLimit(user.id, 'COMPARISON'),
      reportPerDay: analyticsQuotaLimit(user.id, 'REPORT'),
    },
    usage: {
      validationUsed: getDailyCounter(user.id, 'ANALYTICS_VALIDATION'),
      marketUsed: getDailyCounter(user.id, 'ANALYTICS_MARKET'),
      comparisonUsed: getDailyCounter(user.id, 'ANALYTICS_COMPARISON'),
      reportUsed: getDailyCounter(user.id, 'ANALYTICS_REPORT'),
    },
  });
});

app.get('/api/v1/analytics/runs', requireAuth, (req: AuthedRequest, res: Response) => {
  const limit = queryInt(req.query.limit, 20, 1, 50);
  res.json({ runs: listAnalyticsRunsForUser(req.user!.id, limit), disclaimer: ANALYTICS_DISCLAIMER });
});

app.get('/api/v1/analytics/runs/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const run = getAnalyticsRunForUser(req.user!.id, String(req.params.id ?? ''));
  if (!run) {
    res.status(404).json({ code: 'ANALYTICS_RUN_NOT_FOUND', error: 'Analyse introuvable.' });
    return;
  }
  res.json({ run });
});

app.post('/api/v1/analytics/backtests/validate', requireAuth, requireAnalyticsEnabled, requireAnalyticsQuota('VALIDATION'), async (req: AuthedRequest, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const backtestId = typeof body.backtestId === 'string' ? body.backtestId : '';
    const source = body.source === 'BOT' || body.source === 'LAB' ? body.source : undefined;
    const run = await runValidationAgent(req.user!.id, backtestId, source);
    appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'ANALYTICS_VALIDATION', 'SUCCESS', `${run.symbol ?? ''} ${run.timeframe ?? ''} (simulation uniquement)`);
    res.status(201).json({ run });
  } catch (error) {
    sendAnalyticsError(req, res, error, 'VALIDATION');
  }
});

app.post('/api/v1/analytics/market-research', requireAuth, requireAnalyticsEnabled, requireAnalyticsQuota('MARKET'), async (req: AuthedRequest, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const run = await runMarketResearchAgent(req.user!.id, body.symbol, body.timeframe);
    appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'ANALYTICS_MARKET', 'SUCCESS', `${run.symbol ?? ''} ${run.timeframe ?? ''} (simulation uniquement)`);
    res.status(201).json({ run });
  } catch (error) {
    sendAnalyticsError(req, res, error, 'MARKET');
  }
});

app.post('/api/v1/analytics/model-comparison', requireAuth, requireAnalyticsEnabled, requireAnalyticsQuota('COMPARISON'), async (req: AuthedRequest, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const run = await runModelComparisonAgent(req.user!.id, body.symbol, body.timeframe, body.periodDays, body.virtualCapitalUsdt);
    appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'ANALYTICS_COMPARISON', 'SUCCESS', `${run.symbol ?? ''} ${run.timeframe ?? ''} (simulation uniquement)`);
    res.status(201).json({ run });
  } catch (error) {
    sendAnalyticsError(req, res, error, 'COMPARISON');
  }
});

app.post('/api/v1/analytics/reports', requireAuth, requireAnalyticsEnabled, requireAnalyticsQuota('REPORT'), async (req: AuthedRequest, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const run = await runReportAgent(req.user!.id, body.runIds);
    appendAuditEvent(req.user!.id, maskEmail(req.user!.email), 'ANALYTICS_REPORT', 'SUCCESS', `${run.inputSummary?.runIds ? (run.inputSummary.runIds as string[]).length : 0} analyse(s) agrégée(s)`);
    res.status(201).json({ run });
  } catch (error) {
    sendAnalyticsError(req, res, error, 'REPORT');
  }
});

app.post('/api/admin/auth/login', rateLimitAuth, async (req: Request, res: Response) => {
  const email = validateAdminEmail(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!email || !password) {
    res.status(400).json({ error: 'E-mail et mot de passe requis.' });
    return;
  }
  const lockoutKey = `admin:${sha256Hex(email)}`;
  const existingLockout = await getLockout(lockoutKey);
  if (existingLockout.locked) {
    res.setHeader('Retry-After', String(existingLockout.retryAfterSec));
    res.status(429).json({ error: 'Trop de tentatives échouées. Connexion temporairement bloquée.', retryAfterSec: existingLockout.retryAfterSec });
    return;
  }
  const admin = store.adminUsers.find((a) => a.email === email);
  if (!admin) verifyPassword(password, DUMMY_PASSWORD_HASH);
  if (!admin || !admin.active || !verifyPassword(password, admin.passwordHash)) {
    if (admin) adminAudit(admin, 'ADMIN_LOGIN', 'REJECTED', 'admin', admin.id, 'Mot de passe incorrect ou compte désactivé');
    const state = await recordAuthFailure(lockoutKey);
    if (state.locked) {
      res.setHeader('Retry-After', String(state.retryAfterSec));
      res.status(429).json({ error: 'Trop de tentatives échouées. Connexion temporairement bloquée.', retryAfterSec: state.retryAfterSec });
      return;
    }
    res.status(401).json({ error: 'E-mail ou mot de passe incorrect.' });
    return;
  }
  if (admin.mfaEnabled && admin.mfaSecret) {
    const rawCode = typeof req.body?.mfaCode === 'string' ? req.body.mfaCode.trim() : '';
    let mfaOk = false;
    let mfaReplay = false;
    if (rawCode && isBackupCodeFormat(rawCode)) {
      const hashes = admin.mfaBackupCodes ?? [];
      const candidate = hashBackupCode(rawCode);
      if (hashes.includes(candidate)) {
        mfaOk = true;
        admin.mfaBackupCodes = hashes.filter((h) => h !== candidate);
        adminAudit(admin, 'ADMIN_MFA_BACKUP_USED', 'SUCCESS', 'admin', admin.id, `Code de secours consommé · ${admin.mfaBackupCodes.length} restant(s)`);
      }
    } else if (rawCode) {
      const step = matchTotpStep(admin.mfaSecret, rawCode);
      if (step !== null) {
        mfaOk = await consumeTotpStep(`admin:${admin.id}`, step);
        if (!mfaOk) mfaReplay = true;
      }
    }
    if (!mfaOk) {
      adminAudit(admin, mfaReplay ? 'ADMIN_MFA_REPLAY_BLOCKED' : 'ADMIN_LOGIN', 'REJECTED', 'admin', admin.id, mfaReplay ? 'Code TOTP déjà utilisé' : 'Code MFA requis ou invalide');
      const state = await recordAuthFailure(lockoutKey);
      if (state.locked) {
        res.setHeader('Retry-After', String(state.retryAfterSec));
        res.status(429).json({ error: 'Trop de tentatives échouées. Connexion temporairement bloquée.', retryAfterSec: state.retryAfterSec });
        return;
      }
      res.status(403).json({ error: 'Code MFA requis ou invalide.', mfaRequired: true });
      return;
    }
  }
  await clearAuthFailures(lockoutKey);
  const now = new Date();
  const nowIso = now.toISOString();
  store.adminSessions = store.adminSessions.filter((s) => Date.parse(s.expiresAtUtc) > now.getTime());
  const token = generateSessionToken();
  store.adminSessions.push({
    id: `ase-${crypto.randomUUID()}`,
    adminId: admin.id,
    tokenHash: hashSessionToken(token),
    expiresAtUtc: new Date(now.getTime() + ADMIN_SESSION_TTL_MS).toISOString(),
    createdAtUtc: nowIso,
    lastActiveAtUtc: nowIso,
    userAgent: String(req.headers['user-agent'] || 'Navigateur Web').slice(0, 120),
  });
  admin.lastLoginAtUtc = nowIso;
  admin.updatedAtUtc = nowIso;
  adminAudit(admin, 'ADMIN_LOGIN', 'SUCCESS', 'admin', admin.id, 'Connexion console administrateur');
  saveStore();
  res.json({ token, ...adminMe(admin) });
});

app.get('/api/admin/auth/me', requireAdmin(), (req: AdminRequest, res: Response) => {
  res.json(adminMe(req.admin!));
});

app.post('/api/admin/auth/logout', requireAdmin(), (req: AdminRequest, res: Response) => {
  if (req.adminSessionId) {
    store.adminSessions = store.adminSessions.filter((s) => s.id !== req.adminSessionId);
  }
  adminAudit(req.admin!, 'ADMIN_LOGOUT', 'SUCCESS', 'admin', req.admin!.id, 'Déconnexion console administrateur');
  saveStore();
  res.json({ ok: true });
});

app.post('/api/admin/auth/mfa/setup', requireAdmin(), (req: AdminRequest, res: Response) => {
  const admin = req.admin!;
  if (admin.mfaEnabled && admin.mfaSecret) {
    res.status(400).json({ error: 'MFA déjà activée. Désactivez-la avant d’en configurer une nouvelle.' });
    return;
  }
  const secret = generateTotpSecret();
  admin.mfaSecret = secret;
  admin.updatedAtUtc = new Date().toISOString();
  adminAudit(admin, 'ADMIN_MFA_SETUP', 'SUCCESS', 'admin', admin.id, 'Secret TOTP généré (non activé)');
  saveStore();
  const otpauthUrl = `otpauth://totp/USDTGrowthAgentAdmin:${encodeURIComponent(admin.email)}?secret=${secret}&issuer=USDTGrowthAgentAdmin`;
  res.json({ secret, otpauthUrl });
});

app.post('/api/admin/auth/mfa/enable', requireAdmin(), (req: AdminRequest, res: Response) => {
  const admin = req.admin!;
  if (admin.mfaEnabled) {
    res.status(400).json({ error: 'MFA déjà activée.' });
    return;
  }
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  if (!admin.mfaSecret || !code || !verifyTotpCode(admin.mfaSecret, code)) {
    res.status(400).json({ error: 'Code TOTP invalide.' });
    return;
  }
  const backupCodes = generateBackupCodes();
  admin.mfaEnabled = true;
  admin.mfaBackupCodes = backupCodes.map(hashBackupCode);
  admin.updatedAtUtc = new Date().toISOString();
  adminAudit(admin, 'ADMIN_MFA_ENABLED', 'SUCCESS', 'admin', admin.id, 'MFA TOTP activée · codes de secours générés');
  saveStore();
  res.json({ backupCodes });
});

app.post('/api/admin/auth/mfa/disable', requireAdmin(), (req: AdminRequest, res: Response) => {
  const admin = req.admin!;
  if (!admin.mfaEnabled || !admin.mfaSecret) {
    res.status(400).json({ error: 'MFA inactive.' });
    return;
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password || !verifyPassword(password, admin.passwordHash)) {
    adminAudit(admin, 'ADMIN_MFA_DISABLE', 'REJECTED', 'admin', admin.id, 'Mot de passe incorrect');
    res.status(403).json({ error: 'Mot de passe incorrect.' });
    return;
  }
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  let ok = false;
  if (code && isBackupCodeFormat(code)) {
    const hashes = admin.mfaBackupCodes ?? [];
    const candidate = hashBackupCode(code);
    if (hashes.includes(candidate)) {
      ok = true;
      admin.mfaBackupCodes = hashes.filter((h) => h !== candidate);
    }
  } else if (code) {
    ok = verifyTotpCode(admin.mfaSecret, code);
  }
  if (!ok) {
    adminAudit(admin, 'ADMIN_MFA_DISABLE', 'REJECTED', 'admin', admin.id, 'Code MFA invalide');
    res.status(403).json({ error: 'Code MFA requis ou invalide.' });
    return;
  }
  admin.mfaEnabled = false;
  admin.mfaSecret = null;
  admin.mfaBackupCodes = [];
  admin.updatedAtUtc = new Date().toISOString();
  adminAudit(admin, 'ADMIN_MFA_DISABLED', 'SUCCESS', 'admin', admin.id, 'MFA désactivée');
  saveStore();
  res.json({ ok: true });
});

app.get('/api/admin/dashboard', requireAdmin('dashboard.view'), (req: AdminRequest, res: Response) => {
  const months = queryInt(req.query.months, 12, 1, 24);
  const data = computeAdminDashboard({
    users: store.users,
    subscriptions: store.subscriptions,
    payments: store.payments,
    months,
    recentEvents: store.adminAuditEvents.slice(0, 8),
  });
  res.json(data);
});

app.get('/api/admin/users', requireAdmin('users.view'), (req: AdminRequest, res: Response) => {
  const lastActiveByUser: Record<string, string | null> = {};
  for (const session of store.sessions) {
    const prev = lastActiveByUser[session.userId];
    if (!prev || Date.parse(session.lastActiveAtUtc) > Date.parse(prev)) {
      lastActiveByUser[session.userId] = session.lastActiveAtUtc;
    }
  }
  const result = filterAdminUsers({
    users: store.users,
    subscriptions: store.subscriptions,
    grants: store.planGrants,
    search: queryString(req.query.q),
    plan: queryString(req.query.plan),
    status: queryString(req.query.status),
    page: queryInt(req.query.page, 1, 1, 100000),
    pageSize: queryInt(req.query.pageSize, 20, 1, 100),
    lastActiveByUser,
  });
  res.json(result);
});

app.get('/api/admin/export/users.csv', requireAdmin('users.view'), (req: AdminRequest, res: Response) => {
  const lastActiveByUser: Record<string, string | null> = {};
  for (const session of store.sessions) {
    const prev = lastActiveByUser[session.userId];
    if (!prev || Date.parse(session.lastActiveAtUtc) > Date.parse(prev)) {
      lastActiveByUser[session.userId] = session.lastActiveAtUtc;
    }
  }
  const all: ReturnType<typeof filterAdminUsers>['rows'] = [];
  for (let page = 1; page <= 10000; page += 1) {
    const result = filterAdminUsers({
      users: store.users,
      subscriptions: store.subscriptions,
      grants: store.planGrants,
      search: queryString(req.query.q),
      plan: queryString(req.query.plan),
      status: queryString(req.query.status),
      page,
      pageSize: 100,
      lastActiveByUser,
    });
    all.push(...result.rows);
    if (all.length >= result.total || result.rows.length === 0) break;
  }
  const csv = buildCsv(
    ['id', 'email', 'displayName', 'isDemo', 'emailVerified', 'plan', 'subscriptionStatus', 'suspended', 'suspensionReason', 'createdAtUtc', 'currentPeriodEndUtc', 'lastActiveAtUtc'],
    all.map((r) => [r.id, r.email, r.displayName, r.isDemo ? 'oui' : 'non', r.emailVerified ? 'oui' : 'non', r.plan, r.subscriptionStatus, r.suspended ? 'oui' : 'non', r.suspensionReason ?? '', r.createdAtUtc, r.currentPeriodEndUtc ?? '', r.lastActiveAtUtc ?? ''])
  );
  const filename = `utilisateurs-${new Date().toISOString().slice(0, 10)}.csv`;
  adminAudit(req.admin!, 'ADMIN_EXPORT_CSV', 'SUCCESS', 'export', 'users', `${all.length} ligne(s) exportée(s) (utilisateurs)`);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(`\uFEFF${csv}`);
});

app.get('/api/admin/users/:id', requireAdmin('users.view'), (req: AdminRequest, res: Response) => {
  const user = store.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: 'Utilisateur introuvable.' });
    return;
  }
  const now = new Date();
  const plan = getEffectivePlan(user.id, now);
  const subscription = store.subscriptions.find((s) => s.userId === user.id) ?? null;
  const endMs = subscription ? Date.parse(subscription.currentPeriodEndUtc) : 0;
  const active = Boolean(subscription && Number.isFinite(endMs) && endMs > now.getTime());
  res.json({
    user: sanitizeUser(user),
    plan,
    subscription,
    subscriptionStatus: active ? 'ACTIVE' : subscription ? 'EXPIRED' : 'NONE',
    suspended: Boolean(user.suspendedAtUtc),
    suspensionReason: user.suspensionReason ?? null,
    suspendedAtUtc: user.suspendedAtUtc ?? null,
    payments: store.payments
      .filter((p) => p.userId === user.id)
      .slice()
      .sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc)),
    grants: store.planGrants
      .filter((g) => g.userId === user.id)
      .slice()
      .sort((a, b) => Date.parse(b.createdAtUtc) - Date.parse(a.createdAtUtc)),
    activeGrant: activeGrantFor(user.id, store.planGrants, now),
    usage: getPlanUsage(user.id, now),
    limits: getPlanLimits(plan),
    auditEvents: store.auditEvents.filter((e) => e.userId === user.id).slice(0, 30),
  });
});

app.post('/api/admin/users/:id/suspend', requireAdmin('users.act'), (req: AdminRequest, res: Response) => {
  const user = store.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: 'Utilisateur introuvable.' });
    return;
  }
  const reason = validateAdminReason(req.body?.reason);
  if (!reason.ok) {
    res.status(400).json({ error: reason.error });
    return;
  }
  if (req.body?.confirm !== true) {
    res.status(400).json({ error: 'Confirmation explicite requise (confirm: true).' });
    return;
  }
  if (user.suspendedAtUtc) {
    res.status(409).json({ error: 'Ce compte est déjà suspendu.' });
    return;
  }
  const nowIso = new Date().toISOString();
  user.suspendedAtUtc = nowIso;
  user.suspensionReason = reason.value;
  user.updatedAtUtc = nowIso;
  const revoked = store.sessions.filter((s) => s.userId === user.id).length;
  store.sessions = store.sessions.filter((s) => s.userId !== user.id);
  store.alerts.unshift({
    id: `alt-${crypto.randomUUID()}`,
    userId: user.id,
    type: 'DAILY_SUMMARY',
    title: 'Compte suspendu',
    message: `Votre compte est suspendu. Motif : ${reason.value}`,
    severity: 'ERROR',
    read: false,
    createdAtUtc: nowIso,
    isDemo: user.isDemo,
  });
  appendAuditEvent(user.id, maskEmail(user.email), 'ACCOUNT_SUSPENDED', 'SUCCESS', `Suspension administrative : ${reason.value}`);
  adminAudit(req.admin!, 'ADMIN_USER_SUSPEND', 'SUCCESS', 'user', user.id, reason.value);
  saveStore();
  res.json({ ok: true, userId: user.id, suspended: true, suspendedAtUtc: nowIso, sessionsRevoked: revoked });
});

app.post('/api/admin/users/:id/reactivate', requireAdmin('users.act'), (req: AdminRequest, res: Response) => {
  const user = store.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: 'Utilisateur introuvable.' });
    return;
  }
  const reason = validateAdminReason(req.body?.reason);
  if (!reason.ok) {
    res.status(400).json({ error: reason.error });
    return;
  }
  if (req.body?.confirm !== true) {
    res.status(400).json({ error: 'Confirmation explicite requise (confirm: true).' });
    return;
  }
  if (!user.suspendedAtUtc) {
    res.status(409).json({ error: 'Ce compte n’est pas suspendu.' });
    return;
  }
  const nowIso = new Date().toISOString();
  user.suspendedAtUtc = null;
  user.suspensionReason = null;
  user.updatedAtUtc = nowIso;
  appendAuditEvent(user.id, maskEmail(user.email), 'ACCOUNT_REACTIVATED', 'SUCCESS', `Réactivation administrative : ${reason.value}`);
  adminAudit(req.admin!, 'ADMIN_USER_REACTIVATE', 'SUCCESS', 'user', user.id, reason.value);
  saveStore();
  res.json({ ok: true, userId: user.id, suspended: false });
});

app.post('/api/admin/users/:id/grant-plan', requireAdmin('subscriptions.grant'), (req: AdminRequest, res: Response) => {
  const user = store.users.find((u) => u.id === req.params.id);
  if (!user) {
    res.status(404).json({ error: 'Utilisateur introuvable.' });
    return;
  }
  if (user.isDemo) {
    res.status(400).json({ error: 'Compte DEMO : l’attribution gratuite est réservée aux comptes réels.' });
    return;
  }
  const parsed = validatePlanGrantInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const grant: PlanGrantRecord = {
    id: `grnt-${crypto.randomUUID()}`,
    userId: user.id,
    plan: parsed.value.plan,
    startUtc: parsed.value.startUtc,
    endUtc: parsed.value.endUtc,
    reason: parsed.value.reason,
    grantedByAdminId: req.admin!.id,
    grantedByEmailMasked: maskEmail(req.admin!.email),
    createdAtUtc: new Date().toISOString(),
    revokedAtUtc: null,
    revokeReason: null,
  };
  store.planGrants.push(grant);
  appendAuditEvent(user.id, maskEmail(user.email), 'PLAN_GRANTED', 'SUCCESS', `Accès offert ${grant.plan} jusqu’au ${grant.endUtc} : ${grant.reason}`);
  adminAudit(req.admin!, 'ADMIN_PLAN_GRANT', 'SUCCESS', 'user', user.id, grant.reason, grant.id);
  saveStore();
  res.status(201).json({ grant, note: 'Accès offert : distingué des encaissements, aucun paiement créé.' });
});

app.post('/api/admin/grants/:id/revoke', requireAdmin('subscriptions.grant'), (req: AdminRequest, res: Response) => {
  const grant = store.planGrants.find((g) => g.id === req.params.id);
  if (!grant) {
    res.status(404).json({ error: 'Accès offert introuvable.' });
    return;
  }
  const reason = validateAdminReason(req.body?.reason);
  if (!reason.ok) {
    res.status(400).json({ error: reason.error });
    return;
  }
  if (grant.revokedAtUtc) {
    res.status(409).json({ error: 'Cet accès offert est déjà révoqué.' });
    return;
  }
  grant.revokedAtUtc = new Date().toISOString();
  grant.revokeReason = reason.value;
  adminAudit(req.admin!, 'ADMIN_PLAN_GRANT_REVOKE', 'SUCCESS', 'grant', grant.id, reason.value, grant.userId);
  appendAuditEvent(grant.userId, 'admin', 'PLAN_GRANT_REVOKED', 'SUCCESS', `Accès offert révoqué : ${reason.value}`);
  saveStore();
  res.json({ grant });
});

app.get('/api/admin/subscriptions', requireAdmin('subscriptions.view'), (req: AdminRequest, res: Response) => {
  const data = buildSubscriptionsData({
    users: store.users,
    subscriptions: store.subscriptions,
    payments: store.payments,
    grants: store.planGrants,
  });
  const plan = queryString(req.query.plan).toUpperCase();
  const status = queryString(req.query.status).toUpperCase();
  const page = queryInt(req.query.page, 1, 1, 100000);
  const pageSize = queryInt(req.query.pageSize, 20, 1, 100);
  const filtered = data.rows.filter((row) => {
    if (plan && plan !== 'ALL' && row.plan !== plan) return false;
    if (status && status !== 'ALL' && row.status !== status) return false;
    return true;
  });
  const start = (page - 1) * pageSize;
  res.json({ ...data, rows: filtered.slice(start, start + pageSize), total: filtered.length });
});

app.get('/api/admin/payments', requireAdmin('payments.view'), (req: AdminRequest, res: Response) => {
  const data = filterAdminPayments({
    payments: store.payments,
    users: store.users,
    fromUtc: queryString(req.query.from) || null,
    toUtc: queryString(req.query.to) || null,
    plan: queryString(req.query.plan) || null,
    status: queryString(req.query.status) || null,
    page: queryInt(req.query.page, 1, 1, 100000),
    pageSize: queryInt(req.query.pageSize, 20, 1, 100),
  });
  res.json(data);
});

app.get('/api/admin/export/payments.csv', requireAdmin('payments.view'), (req: AdminRequest, res: Response) => {
  const all: ReturnType<typeof filterAdminPayments>['rows'] = [];
  for (let page = 1; page <= 10000; page += 1) {
    const result = filterAdminPayments({
      payments: store.payments,
      users: store.users,
      fromUtc: queryString(req.query.from) || null,
      toUtc: queryString(req.query.to) || null,
      plan: queryString(req.query.plan) || null,
      status: queryString(req.query.status) || null,
      page,
      pageSize: 100,
    });
    all.push(...result.rows);
    if (all.length >= result.total || result.rows.length === 0) break;
  }
  const csv = buildCsv(
    ['id', 'userId', 'userEmail', 'plan', 'status', 'amountUsd', 'expectedAmountUsd', 'payCurrency', 'createdAtUtc', 'paidAtUtc', 'activatedAtUtc', 'providerPaymentId', 'activation', 'anomaly'],
    all.map((r) => [r.payment.id, r.payment.userId, r.userEmail, r.payment.plan, r.payment.status, r.payment.amountUsd, r.expectedAmountUsd, r.payment.payCurrency ?? '', r.payment.createdAtUtc, r.payment.paidAtUtc ?? '', r.payment.activatedAtUtc ?? '', r.payment.providerPaymentId ?? '', r.activation, r.anomaly ?? ''])
  );
  const filename = `paiements-${new Date().toISOString().slice(0, 10)}.csv`;
  adminAudit(req.admin!, 'ADMIN_EXPORT_CSV', 'SUCCESS', 'export', 'payments', `${all.length} ligne(s) exportée(s) (paiements)`);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(`\uFEFF${csv}`);
});

app.get('/api/admin/services', requireAdmin('services.view'), async (_req: AdminRequest, res: Response) => {
  const now = new Date();
  const nowIso = now.toISOString();
  const services: AdminServiceItem[] = [];

  const withTimeout = async (probe: Promise<boolean>, ms: number): Promise<boolean | null> => {
    try {
      return await Promise.race([
        probe,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
      ]);
    } catch {
      return false;
    }
  };

  const renderDetected = Boolean(process.env.RENDER || process.env.RENDER_EXTERNAL_URL);
  services.push({
    id: 'render',
    name: 'Render (hébergement)',
    category: 'Hébergement',
    status: renderDetected ? 'UNKNOWN' : 'NOT_CONFIGURED',
    lastCheckedAtUtc: null,
    detail: renderDetected
      ? 'Aucune mesure interne disponible. Consulter le tableau de bord Render.'
      : 'Variables Render absentes de cet environnement.',
    reference: process.env.RENDER_SERVICE_ID ?? null,
  });

  if (!databaseConfigured()) {
    services.push({ id: 'neon', name: 'Neon (PostgreSQL)', category: 'Base de données', status: 'NOT_CONFIGURED', lastCheckedAtUtc: nowIso, detail: `Mode ${storageDriver()} : aucune base distante configurée.`, reference: null });
  } else {
    const ok = await withTimeout(pingDatabase(), 2500);
    services.push({
      id: 'neon',
      name: 'Neon (PostgreSQL)',
      category: 'Base de données',
      status: ok === true ? 'UP' : ok === false ? 'DOWN' : 'UNKNOWN',
      lastCheckedAtUtc: nowIso,
      detail: ok === true ? 'Ping PostgreSQL réussi.' : ok === false ? `Ping échoué : ${(getLastDatabaseError() ?? 'erreur inconnue').slice(0, 140)}` : 'Délai de ping dépassé (2,5 s).',
      reference: null,
    });
  }

  if (!redisConfigured()) {
    services.push({ id: 'upstash', name: 'Upstash (Redis)', category: 'Limiteurs et verrous', status: 'NOT_CONFIGURED', lastCheckedAtUtc: nowIso, detail: 'Redis non configuré : repli mémoire local.', reference: null });
  } else {
    const ok = await withTimeout(pingRedis(), 2500);
    services.push({
      id: 'upstash',
      name: 'Upstash (Redis)',
      category: 'Limiteurs et verrous',
      status: ok === true ? 'UP' : ok === false ? 'DOWN' : 'UNKNOWN',
      lastCheckedAtUtc: nowIso,
      detail: ok === true ? 'Ping Redis réussi.' : ok === false ? `Ping échoué : ${(getLastRedisError() ?? 'erreur inconnue').slice(0, 140)}` : 'Délai de ping dépassé (2,5 s).',
      reference: null,
    });
  }

  services.push({
    id: 'cloudflare',
    name: 'Cloudflare Workers (cron)',
    category: 'Tâches planifiées',
    status: 'UNKNOWN',
    lastCheckedAtUtc: null,
    detail: 'Aucune mesure interne disponible pour le Worker cron.',
    reference: 'usdt-growth-agent-cron',
  });

  services.push({
    id: 'brevo',
    name: 'Brevo (e-mails)',
    category: 'E-mails',
    status: isMailProviderConfigured() ? 'UNKNOWN' : 'NOT_CONFIGURED',
    lastCheckedAtUtc: null,
    detail: isMailProviderConfigured()
      ? `Fournisseur actif : ${getMailProviderName()}. Disponibilité et taux de rebond non mesurés ici.`
      : 'Aucun fournisseur e-mail configuré : mode aperçu.',
    reference: null,
  });

  const billing = getBillingConfig();
  services.push({
    id: 'nowpayments',
    name: 'NOWPayments (paiements)',
    category: 'Paiements',
    status: billing.configured ? 'UNKNOWN' : 'NOT_CONFIGURED',
    lastCheckedAtUtc: null,
    detail: billing.configured ? 'Clés présentes. Aucun test de paiement réel ni de solde dans la console.' : 'Clés NOWPayments absentes : facturation indisponible.',
    reference: null,
  });

  const analyticsCfg = getAnalyticsConfig();
  const analyticsOff = analyticsDisabledReason();
  const analyticsOpenUntil = analyticsCircuitOpenUntilUtc();
  services.push({
    id: 'analytics',
    name: 'Service analytique Python',
    category: 'Analyses quantitatives',
    status: analyticsOff ? 'NOT_CONFIGURED' : analyticsOpenUntil ? 'DEGRADED' : 'UNKNOWN',
    lastCheckedAtUtc: analyticsOpenUntil,
    detail: analyticsOff
      ? analyticsOff
      : analyticsOpenUntil
        ? `Disjoncteur ouvert jusqu’à ${analyticsOpenUntil}.`
        : `Configuré (délai ${analyticsCfg.timeoutMs} ms). Aucun appel récent mesuré ici ; la console n’appelle pas le service.`,
    reference: 'usdt-growth-analytics',
  });

  for (const provider of getAiProviderStatus()) {
    const open = Boolean(provider.cooldownUntilUtc && Date.parse(provider.cooldownUntilUtc) > now.getTime());
    services.push({
      id: `ai-${provider.provider}`,
      name: `IA · ${provider.provider}`,
      category: 'Fournisseurs IA',
      status: !provider.configured ? 'NOT_CONFIGURED' : open ? 'DEGRADED' : 'UNKNOWN',
      lastCheckedAtUtc: open ? nowIso : null,
      detail: !provider.configured
        ? 'Clé absente.'
        : open
          ? `Disjoncteur ouvert jusqu’à ${provider.cooldownUntilUtc}.`
          : `Configuré (modèle ${provider.model}). Aucun appel récent mesuré ici.`,
      reference: null,
    });
  }

  for (const provider of getNewsProviderStatus()) {
    const open = Boolean(provider.cooldownUntilUtc && Date.parse(provider.cooldownUntilUtc) > now.getTime());
    services.push({
      id: `news-${provider.provider}`,
      name: `Actualités · ${provider.provider}`,
      category: 'Actualités',
      status: !provider.configured ? 'NOT_CONFIGURED' : open ? 'DEGRADED' : 'UNKNOWN',
      lastCheckedAtUtc: open ? nowIso : null,
      detail: !provider.configured
        ? 'Clé absente.'
        : open
          ? `Disjoncteur ouvert jusqu’à ${provider.cooldownUntilUtc}.`
          : 'Configuré. Aucun appel récent mesuré ici.',
      reference: null,
    });
  }

  const byJob = new Map<string, Array<(typeof store.reports)[number]>>();
  for (const report of store.reports) {
    const bucket = byJob.get(report.jobName) ?? [];
    bucket.push(report);
    byJob.set(report.jobName, bucket);
  }
  const jobs = Array.from(byJob.entries()).map(([name, reports]) => {
    const sorted = reports.slice().sort((a, b) => Date.parse(b.startedAtUtc) - Date.parse(a.startedAtUtc));
    const latest = sorted[0];
    return {
      id: `job-${name}`,
      name,
      lastRunAtUtc: latest.startedAtUtc,
      durationMs: latest.durationMs,
      status: latest.status,
      failures: reports.filter((r) => r.status !== 'SUCCESS').length,
      nextDueAtUtc: null,
    };
  });

  res.json({
    generatedAtUtc: nowIso,
    services,
    jobs,
    notes: [
      'Un service sans mesure récente est affiché « inconnu » (jamais « disponible » par défaut).',
      'La console supervise uniquement : elle ne déclenche aucun paiement, aucun ordre et aucun transfert.',
      'Les prochaines échéances des tâches planifiées ne sont pas exposées par le Worker cron.',
    ],
  });
});

app.get('/api/admin/audit', requireAdmin('audit.view'), (req: AdminRequest, res: Response) => {
  res.json(
    listAdminAuditEvents({
      events: store.adminAuditEvents,
      action: queryString(req.query.action),
      actor: queryString(req.query.actor),
      fromUtc: queryString(req.query.from) || null,
      toUtc: queryString(req.query.to) || null,
      page: queryInt(req.query.page, 1, 1, 100000),
      pageSize: queryInt(req.query.pageSize, 25, 1, 100),
    })
  );
});

// Lecture seule des analyses quantitatives (phase 25). Aucun secret, aucun jeton.
app.get('/api/admin/analytics/runs', requireAdmin('audit.view'), (req: AdminRequest, res: Response) => {
  const limit = queryInt(req.query.limit, 25, 1, 100);
  const runs = store.analyticsRuns.slice(0, limit).map((r) => ({
    id: r.id,
    userId: r.userId,
    kind: r.kind,
    title: r.title,
    symbol: r.symbol,
    timeframe: r.timeframe,
    engineVersion: r.engineVersion,
    flags: r.flags,
    createdAtUtc: r.createdAtUtc,
    isSimulationOnly: true,
  }));
  res.json({ runs, total: store.analyticsRuns.length, note: 'Lecture seule : les analyses sont séparées du moteur de confiance.' });
});

app.get('/api/admin/settings', requireAdmin('admins.manage'), (_req: AdminRequest, res: Response) => {
  const data: AdminSettingsData = {
    admins: store.adminUsers
      .slice()
      .sort((a, b) => Date.parse(a.createdAtUtc) - Date.parse(b.createdAtUtc))
      .map((a) => sanitizeAdmin(a) as AdminSettingsData['admins'][number]),
    roles: ADMIN_ROLES,
    permissions: ADMIN_PERMISSIONS,
    matrix: ROLE_PERMISSIONS,
    plans: buildPlanCatalog(),
    notes: [
      'Aucun rôle ne donne accès aux fonds, aux clés privées, au trading réel, à la garde EVM ni à l’exécution d’ordres.',
      'Les droits sont appliqués côté serveur à chaque requête ; l’interface masque seulement ce que le rôle ne peut pas faire.',
      'Les changements de rôle sont journalisés dans le journal d’activité.',
    ],
  };
  res.json(data);
});

app.post('/api/admin/admins', requireAdmin('admins.manage'), (req: AdminRequest, res: Response) => {
  const email = validateAdminEmail(req.body?.email);
  if (!email) {
    res.status(400).json({ error: 'Adresse e-mail administrateur invalide.' });
    return;
  }
  if (store.adminUsers.some((a) => a.email === email)) {
    res.status(409).json({ error: 'Un administrateur existe déjà avec cet e-mail.' });
    return;
  }
  const role = normalizeAdminRole(req.body?.role);
  if (!role) {
    res.status(400).json({ error: `Rôle invalide (${ADMIN_ROLES.join(', ')}).` });
    return;
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const passwordError = validatePassword(password, email);
  if (passwordError) {
    res.status(400).json({ error: passwordError, passwordPolicy: PASSWORD_POLICY_TEXT });
    return;
  }
  const displayName = typeof req.body?.displayName === 'string' && req.body.displayName.trim() ? req.body.displayName.trim().slice(0, 60) : email.split('@')[0];
  const nowIso = new Date().toISOString();
  const created: StoredAdminUser = {
    id: `adm-${crypto.randomUUID()}`,
    email,
    displayName,
    role,
    active: true,
    createdAtUtc: nowIso,
    updatedAtUtc: nowIso,
    lastLoginAtUtc: null,
    mfaEnabled: false,
    mfaSecret: null,
    mfaBackupCodes: [],
    passwordHash: hashPassword(password),
  };
  store.adminUsers.push(created);
  adminAudit(req.admin!, 'ADMIN_CREATE', 'SUCCESS', 'admin', created.id, `Création ${ADMIN_ROLE_LABELS[role]} (${maskEmail(email)})`);
  saveStore();
  res.status(201).json({ admin: sanitizeAdmin(created) });
});

app.patch('/api/admin/admins/:id', requireAdmin('admins.manage'), (req: AdminRequest, res: Response) => {
  const target = store.adminUsers.find((a) => a.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Administrateur introuvable.' });
    return;
  }
  const nextRole = req.body?.role !== undefined ? normalizeAdminRole(req.body.role) : target.role;
  if (!nextRole) {
    res.status(400).json({ error: `Rôle invalide (${ADMIN_ROLES.join(', ')}).` });
    return;
  }
  const nextActive = typeof req.body?.active === 'boolean' ? req.body.active : target.active;
  const otherActiveSuperAdmins = store.adminUsers.filter(
    (a) => a.id !== target.id && a.active && a.role === 'SUPER_ADMIN'
  ).length;
  if (target.active && target.role === 'SUPER_ADMIN' && (nextRole !== 'SUPER_ADMIN' || !nextActive) && otherActiveSuperAdmins === 0) {
    adminAudit(req.admin!, 'ADMIN_UPDATE', 'REJECTED', 'admin', target.id, 'Dernier super administrateur actif protégé');
    res.status(400).json({ error: 'Impossible de désactiver ou rétrograder le dernier super administrateur actif.' });
    return;
  }
  const before = `${target.role}/${target.active ? 'actif' : 'inactif'}`;
  target.role = nextRole;
  target.active = nextActive;
  target.updatedAtUtc = new Date().toISOString();
  if (!nextActive) {
    store.adminSessions = store.adminSessions.filter((s) => s.adminId !== target.id);
  }
  adminAudit(
    req.admin!,
    'ADMIN_UPDATE',
    'SUCCESS',
    'admin',
    target.id,
    `Modification ${before} → ${nextRole}/${nextActive ? 'actif' : 'inactif'}${typeof req.body?.reason === 'string' ? ` · ${req.body.reason.slice(0, 120)}` : ''}`
  );
  saveStore();
  res.json({ admin: sanitizeAdmin(target) });
});

app.post('/api/admin/admins/:id/reset-mfa', requireAdmin('admins.manage'), (req: AdminRequest, res: Response) => {
  const target = store.adminUsers.find((a) => a.id === req.params.id);
  if (!target) {
    res.status(404).json({ error: 'Administrateur introuvable.' });
    return;
  }
  let reason = 'Réinitialisation MFA par un super administrateur';
  if (req.body?.reason !== undefined && req.body.reason !== null && req.body.reason !== '') {
    const parsed = validateAdminReason(req.body.reason);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    reason = parsed.value;
  }
  target.mfaEnabled = false;
  target.mfaSecret = null;
  target.mfaBackupCodes = [];
  target.updatedAtUtc = new Date().toISOString();
  store.adminSessions = store.adminSessions.filter((s) => s.adminId !== target.id);
  adminAudit(req.admin!, 'ADMIN_MFA_RESET', 'SUCCESS', 'admin', target.id, `${reason} (${maskEmail(target.email)})`);
  saveStore();
  res.json({ admin: sanitizeAdmin(target) });
});

app.get('/robots.txt', (req: Request, res: Response) => {
  const baseUrl = (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL')
    ? process.env.APP_URL.replace(/\/$/, '')
    : `${req.protocol}://${req.get('host')}`;
  res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /admin\nDisallow: /api/admin/\n\nSitemap: ${baseUrl}/sitemap.xml\n`);
});

app.get('/sitemap.xml', (req: Request, res: Response) => {
  const baseUrl = (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL')
    ? process.env.APP_URL.replace(/\/$/, '')
    : `${req.protocol}://${req.get('host')}`;
  const lastmod = new Date().toISOString().slice(0, 10);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <url>
    <loc>${baseUrl}/</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
    <xhtml:link rel="alternate" hreflang="fr" href="${baseUrl}/" />
    <xhtml:link rel="alternate" hreflang="en" href="${baseUrl}/?lang=en" />
    <xhtml:link rel="alternate" hreflang="es" href="${baseUrl}/?lang=es" />
    <xhtml:link rel="alternate" hreflang="pt" href="${baseUrl}/?lang=pt" />
    <xhtml:link rel="alternate" hreflang="ar" href="${baseUrl}/?lang=ar" />
  </url>
</urlset>`;
  res.type('application/xml').send(xml);
});

// ==========================================
// ERREURS NON RATTRAPÉES
// ==========================================
/**
 * Filet de sécurité (phase 6) : toute erreur passée à `next(err)` sort en 500
 * JSON avec son `requestId`, et laisse une ligne `request_failed` dans les
 * journaux. Sans cela, Express 4 laisse la requête pendue.
 */
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  const requestId = recordRequestFailure(req, err);
  if (res.headersSent) {
    next(err);
    return;
  }
  res.status(500).json({ error: 'Erreur interne du serveur.', requestId });
});

// ==========================================
// VITE DEV / PRODUCTION STATIC SERVING
// ==========================================
async function startServer(): Promise<void> {
  // Fail-fast : en production, aucun démarrage sans secrets persistants.
  try {
    assertProductionSecrets();
  } catch (error) {
    logEvent('error', 'startup_refused', { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
  }
  warnIfEphemeralSecrets();

  // Phase 6 : alerte d'exploitation sur 5xx, par Telegram, si un destinataire
  // est configuré. Sans destinataire, l'alerte reste dans les journaux.
  const opsChatId = process.env.OPS_TELEGRAM_CHAT_ID?.trim();
  setOpsAlertSender(
    opsChatId && telegramConfigured()
      ? async (text: string) => {
          const result = await sendTelegramMessage(opsChatId, text);
          return { ok: result.ok, error: result.error };
        }
      : null
  );

  // Une promesse rejetée ne doit plus disparaître dans le silence.
  process.on('unhandledRejection', (reason: unknown) => {
    logEvent('error', 'unhandled_rejection', { error: reason });
  });
  process.on('uncaughtException', (error: Error) => {
    logEvent('error', 'uncaught_exception', { error });
    // Redémarrage par la plateforme : mieux vaut un processus neuf qu'un état douteux.
    setTimeout(() => process.exit(1), 500).unref();
  });

  const httpServer = http.createServer(app);

  // Chargement de l'état persistant avant d'accepter la moindre requête.
  await initStore();
  ensureNetworkFeeParams();
  await ensureBootstrapAdmin();

  // Console admin séparée (phase 24) : jamais indexée, jamais mise en cache.
  const sendAdminPage = (htmlPath: string, transform?: (html: string) => Promise<string>) => {
    return async (req: Request, res: Response): Promise<void> => {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
      res.setHeader('Cache-Control', 'no-store');
      if (!fs.existsSync(htmlPath)) {
        res.status(404).send('Console admin absente. Lancez npm run build.');
        return;
      }
      try {
        let html = fs.readFileSync(htmlPath, 'utf8');
        if (transform) html = await transform(html);
        res.type('html').send(html);
      } catch (error) {
        logError('admin_html', error);
        res.status(500).send('Console admin indisponible.');
      }
    };
  };
  const ADMIN_PATHS = ['/admin', '/admin/*', '/admin.html'];

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    const adminHtmlPath = path.resolve(process.cwd(), 'admin.html');
    app.get(ADMIN_PATHS, sendAdminPage(adminHtmlPath, (html) => vite.transformIndexHtml('/admin', html)));
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.get(ADMIN_PATHS, sendAdminPage(path.join(distDir, 'admin.html')));
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Application build missing. Run npm run build.');
      }
    });
  }

  const shutdown = (signal: string) => {
    logEvent('info', 'server_stopping', { signal });
    httpServer.close(() => {
      void closeStore().finally(() => process.exit(0));
    });
    // Filet de sécurité si une connexion reste ouverte.
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  httpServer.listen(PORT, '0.0.0.0', () => {
    logEvent('info', 'server_started', {
      port: PORT,
      baseUrl: `http://0.0.0.0:${PORT}`,
      node: process.version,
      production: IS_PROD,
    });
  });
}

startServer().catch((err) => {
  logEvent('error', 'server_start_failed', { error: err });
  process.exit(1);
});
