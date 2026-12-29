/**
 * File d'attente sortante par fournisseur (phase 5).
 *
 * Un seul appel à la fois et un intervalle minimal entre deux appels pour chaque
 * fournisseur : on ne dépasse jamais le quota documenté, même quand plusieurs
 * comptes déclenchent un envoi au même instant. Sur `429` ou `5xx`, on réessaie
 * avec un délai croissant en respectant `Retry-After`.
 *
 * Le compteur quotidien (Brevo 300 e-mails/jour, Resend 100/jour) est tenu en
 * mémoire par processus : il protège d'un dépassement côté application, le
 * plafond serveur du fournisseur restant la vraie limite.
 */

import { logError } from './logSafety.ts';

export type OutboundProvider = 'brevo' | 'resend' | 'telegram' | 'gemini' | 'groq' | 'nvidia' | 'openrouter' | 'mistral' | 'cohere' | 'market' | 'news';

interface ProviderPolicy {
  /** Intervalle minimal entre deux départs d'appel. */
  minIntervalMs: number;
  /** Plafond d'appels par jour UTC ; absent = pas de plafond applicatif. */
  dailyLimit?: number;
  /** Nombre total de tentatives, première comprise. */
  maxAttempts: number;
  /** Délai de base du backoff exponentiel. */
  baseDelayMs: number;
}

const POLICIES: Record<OutboundProvider, ProviderPolicy> = {
  // Brevo Free : 300 e-mails/jour. Le plafond applicatif laisse une marge pour
  // les e-mails que l'application n'émet pas (rapports, tests).
  brevo: { minIntervalMs: 150, dailyLimit: 250, maxAttempts: 3, baseDelayMs: 1_200 },
  resend: { minIntervalMs: 150, dailyLimit: 90, maxAttempts: 3, baseDelayMs: 1_200 },
  // Telegram : ~30 messages/seconde autorisés, mais 20/minute par groupe. Un
  // message par seconde reste large pour des alertes et évite les 429 en rafale.
  telegram: { minIntervalMs: 1_000, maxAttempts: 3, baseDelayMs: 1_000 },
  // Gemini Flash : quota par minute ; une requête toutes les 250 ms suffit.
  gemini: { minIntervalMs: 250, maxAttempts: 2, baseDelayMs: 1_500 },
  // Secours IA : un appel à la fois. La chaîne de fournisseurs fait office de
  // nouvel essai, donc une seule tentative par fournisseur.
  groq: { minIntervalMs: 300, maxAttempts: 1, baseDelayMs: 1_500 },
  nvidia: { minIntervalMs: 300, maxAttempts: 1, baseDelayMs: 1_500 },
  openrouter: { minIntervalMs: 400, maxAttempts: 1, baseDelayMs: 2_000 },
  mistral: { minIntervalMs: 300, maxAttempts: 1, baseDelayMs: 1_500 },
  cohere: { minIntervalMs: 300, maxAttempts: 1, baseDelayMs: 1_500 },
  // Binance : 1200 requêtes/minute par IP, et les bougies sont cachées 60 s.
  market: { minIntervalMs: 120, maxAttempts: 2, baseDelayMs: 600 },
  // API de news : une seule tentative, la chaîne de fournisseurs sert de
  // secours et les résultats sont cachés 10 min par requête.
  news: { minIntervalMs: 300, maxAttempts: 1, baseDelayMs: 1_000 },
};

interface ProviderState {
  chain: Promise<unknown>;
  lastStartedAt: number;
  dayKey: string;
  dayCount: number;
  stats: { calls: number; retries: number; failures: number; lastError: string | null };
}

const states = new Map<OutboundProvider, ProviderState>();

function stateOf(provider: OutboundProvider): ProviderState {
  let state = states.get(provider);
  if (!state) {
    state = {
      chain: Promise.resolve(),
      lastStartedAt: 0,
      dayKey: utcDayKey(),
      dayCount: 0,
      stats: { calls: 0, retries: 0, failures: 0, lastError: null },
    };
    states.set(provider, state);
  }
  return state;
}

function utcDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class OutboundLimitError extends Error {
  readonly code = 'OUTBOUND_DAILY_LIMIT';
  constructor(readonly provider: OutboundProvider, readonly limit: number) {
    super(`Quota quotidien ${provider} atteint (${limit} appels/jour UTC)`);
    this.name = 'OutboundLimitError';
  }
}

/** Plafonds globaux (tous comptes confondus) pour les fournisseurs payants. */
export type GlobalCapScope = 'ai' | 'news';

export class GlobalCapError extends Error {
  readonly code: 'AI_GLOBAL_DAILY_LIMIT' | 'NEWS_GLOBAL_DAILY_LIMIT';
  constructor(readonly scope: GlobalCapScope, readonly limit: number) {
    super(
      scope === 'ai'
        ? `Plafond global IA atteint (${limit} appels/jour UTC, tous comptes confondus)`
        : `Plafond global news atteint (${limit} appels/jour UTC, tous comptes confondus)`
    );
    this.name = 'GlobalCapError';
    this.code = scope === 'ai' ? 'AI_GLOBAL_DAILY_LIMIT' : 'NEWS_GLOBAL_DAILY_LIMIT';
  }
}

const GLOBAL_CAP_DEFAULTS: Record<GlobalCapScope, { envName: string; fallback: number }> = {
  ai: { envName: 'AI_GLOBAL_DAILY_LIMIT', fallback: 200 },
  news: { envName: 'NEWS_GLOBAL_DAILY_LIMIT', fallback: 300 },
};

const GLOBAL_SCOPE_OF: Partial<Record<OutboundProvider, GlobalCapScope>> = {
  gemini: 'ai',
  groq: 'ai',
  nvidia: 'ai',
  openrouter: 'ai',
  mistral: 'ai',
  cohere: 'ai',
  news: 'news',
};

const globalStates = new Map<GlobalCapScope, { dayKey: string; count: number }>();

export function globalCapLimit(scope: GlobalCapScope, env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[GLOBAL_CAP_DEFAULTS[scope].envName];
  if (typeof raw === 'string' && raw.trim() !== '') {
    const value = Number(raw);
    if (Number.isInteger(value) && value >= 0) return value;
  }
  return GLOBAL_CAP_DEFAULTS[scope].fallback;
}

/**
 * Consomme une unité du plafond global journalier (UTC), tous comptes confondus.
 * Lève `GlobalCapError` quand le plafond est atteint : l'appelant répond en
 * mode dégradé (réponse locale pour l'IA, liste vide pour les news).
 */
export function consumeGlobalCap(scope: GlobalCapScope, now = new Date()): { used: number; limit: number } {
  const limit = globalCapLimit(scope);
  const today = now.toISOString().slice(0, 10);
  const state = globalStates.get(scope) ?? { dayKey: today, count: 0 };
  if (state.dayKey !== today) {
    state.dayKey = today;
    state.count = 0;
  }
  if (state.count >= limit) {
    globalStates.set(scope, state);
    throw new GlobalCapError(scope, limit);
  }
  state.count += 1;
  globalStates.set(scope, state);
  return { used: state.count, limit };
}

/** Vue de diagnostic des plafonds globaux (pour /metrics). */
export function getGlobalCapStats(env: NodeJS.ProcessEnv = process.env): Array<{
  scope: GlobalCapScope;
  usedToday: number;
  dailyLimit: number;
}> {
  const today = utcDayKey();
  return (['ai', 'news'] as GlobalCapScope[]).map((scope) => {
    const state = globalStates.get(scope);
    return {
      scope,
      usedToday: state && state.dayKey === today ? state.count : 0,
      dailyLimit: globalCapLimit(scope, env),
    };
  });
}

/** Compteur quotidien courant, remis à zéro au changement de jour UTC. */
function consumeDailyBudget(provider: OutboundProvider): void {
  const state = stateOf(provider);
  const policy = POLICIES[provider];
  const today = utcDayKey();
  if (state.dayKey !== today) {
    state.dayKey = today;
    state.dayCount = 0;
  }
  if (policy.dailyLimit !== undefined && state.dayCount >= policy.dailyLimit) {
    throw new OutboundLimitError(provider, policy.dailyLimit);
  }
  state.dayCount += 1;
}

/** Exécute `task` dans la file du fournisseur, avec l'intervalle minimal. */
export async function withOutboundSlot<T>(provider: OutboundProvider, task: () => Promise<T>): Promise<T> {
  const state = stateOf(provider);
  const policy = POLICIES[provider];
  const run = state.chain.then(async () => {
    const wait = state.lastStartedAt + policy.minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    state.lastStartedAt = Date.now();
    return task();
  });
  // La chaîne ne doit jamais rester rejetée : sinon les appels suivants
  // héritent de l'erreur du précédent.
  state.chain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function retryDelayMs(policy: ProviderPolicy, attempt: number, retryAfterSec: number | null): number {
  if (retryAfterSec !== null && Number.isFinite(retryAfterSec)) {
    return Math.min(Math.max(retryAfterSec, 0), 60) * 1_000;
  }
  const base = policy.baseDelayMs * 2 ** (attempt - 1);
  // Jitter de 20 % : deux instances ne réessaient pas au même instant.
  return base + Math.round(base * 0.2 * Math.random());
}

/** `Retry-After` en secondes (valeur numérique ou date HTTP). */
export function parseRetryAfterHeader(value: string | null): number | null {
  if (!value) return null;
  const asNumber = Number(value.trim());
  if (Number.isFinite(asNumber)) return asNumber;
  const date = Date.parse(value);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.round((date - Date.now()) / 1000));
}

/** Lit un `retry_after` dans un corps JSON, sans consommer la réponse d'origine. */
async function readRetryAfterFromBody(res: Response, jsonPath: string[]): Promise<number | null> {
  try {
    const body = (await res.clone().json()) as Record<string, unknown>;
    let cursor: unknown = body;
    for (const key of jsonPath) {
      if (typeof cursor !== 'object' || cursor === null) return null;
      cursor = (cursor as Record<string, unknown>)[key];
    }
    const value = Number(cursor);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export interface OutboundRequestOptions {
  /** Chemin JSON du délai de réessai dans le corps, ex. `['parameters','retry_after']`. */
  retryAfterJsonPath?: string[];
  /** Nombre maximal de tentatives pour cet appel (prime sur la politique). */
  maxAttempts?: number;
}

/**
 * `fetch` avec file, quota quotidien et réessais. Lève la réponse finale :
 * l'appelant décide quoi faire d'un statut d'erreur définitif.
 */
export async function outboundFetch(
  provider: OutboundProvider,
  url: string,
  init: RequestInit | (() => RequestInit),
  options: OutboundRequestOptions = {}
): Promise<Response> {
  const policy = POLICIES[provider];
  const maxAttempts = Math.max(1, options.maxAttempts ?? policy.maxAttempts);
  const state = stateOf(provider);
  // Une factory permet de recréer le `AbortSignal.timeout` à chaque tentative :
  // un signal créé avant le premier réessai serait déjà expiré.
  const buildInit = typeof init === 'function' ? init : () => init;

  return withOutboundSlot(provider, async () => {
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      consumeDailyBudget(provider);
      const globalScope = GLOBAL_SCOPE_OF[provider];
      if (globalScope) consumeGlobalCap(globalScope);
      state.stats.calls += 1;
      try {
        const res = await fetch(url, buildInit());
        if (res.status !== 429 && res.status < 500) return res;

        const retryAfter =
          parseRetryAfterHeader(res.headers.get('retry-after')) ??
          (options.retryAfterJsonPath ? await readRetryAfterFromBody(res, options.retryAfterJsonPath) : null);

        if (attempt === maxAttempts) return res;
        state.stats.retries += 1;
        await sleep(retryDelayMs(policy, attempt, retryAfter));
        lastError = new Error(`${provider} HTTP ${res.status}`);
      } catch (error) {
        // Erreur réseau ou délai dépassé : on réessaie aussi.
        lastError = error;
        if (attempt === maxAttempts) {
          state.stats.failures += 1;
          state.stats.lastError = error instanceof Error ? error.message : String(error);
          throw error;
        }
        state.stats.retries += 1;
        await sleep(retryDelayMs(policy, attempt, null));
      }
    }
    state.stats.failures += 1;
    state.stats.lastError = lastError instanceof Error ? lastError.message : String(lastError);
    throw lastError instanceof Error ? lastError : new Error(`Échec ${provider}`);
  });
}

/** Vue de diagnostic : consommé aujourd'hui, plafond, réessais. */
export function getOutboundStats(): Array<{
  provider: OutboundProvider;
  usedToday: number;
  dailyLimit: number | null;
  calls: number;
  retries: number;
  failures: number;
  lastError: string | null;
}> {
  return (Object.keys(POLICIES) as OutboundProvider[]).map((provider) => {
    const state = stateOf(provider);
    const fresh = state.dayKey === utcDayKey();
    return {
      provider,
      usedToday: fresh ? state.dayCount : 0,
      dailyLimit: POLICIES[provider].dailyLimit ?? null,
      calls: state.stats.calls,
      retries: state.stats.retries,
      failures: state.stats.failures,
      lastError: state.stats.lastError,
    };
  });
}

/** Attend la fin des appels en cours (tests et arrêt propre). */
export async function waitForOutboundIdle(): Promise<void> {
  await Promise.all(Array.from(states.values(), (state) => state.chain));
}

/** Réinitialise compteurs et files — usage réservé aux tests. */
export function resetOutboundState(): void {
  states.clear();
  globalStates.clear();
}

/** Journalise un échec sortant sans secret (helper commun aux appelants). */
export function logOutboundFailure(scope: string, error: unknown): void {
  logError(`outbound:${scope}`, error);
}
