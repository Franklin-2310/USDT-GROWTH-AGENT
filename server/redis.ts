/**
 * Rate limiting distribué via l'API REST Upstash.
 *
 * Pourquoi : le compteur en mémoire disparaît à chaque redémarrage et ne
 * partage rien entre instances. Upstash Free offre 500 000 commandes/mois,
 * d'où l'usage d'un pipeline INCR + EXPIRE NX (2 commandes par requête
 * throttlée, aucune commande de lecture supplémentaire).
 *
 * Sans configuration (ou en cas d'erreur réseau), repli mémoire local pour
 * ne pas bloquer l'application — le repli est signalé par `rateLimitDriver()`.
 */

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
  driver: 'upstash' | 'memory';
}

interface MemoryBucket {
  count: number;
  resetAt: number;
}

const memoryBuckets = new Map<string, MemoryBucket>();
let lastUpstashError: string | null = null;
let lastErrorLogAt = 0;

function restUrl(): string | null {
  const value = process.env.UPSTASH_REDIS_REST_URL?.trim().replace(/\/$/, '');
  return value ? value : null;
}

function restToken(): string | null {
  const value = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  return value ? value : null;
}

export function redisConfigured(): boolean {
  return Boolean(restUrl() && restToken());
}

export function getLastRedisError(): string | null {
  return lastUpstashError;
}

async function pipeline(
  commands: unknown[][],
  timeoutMs = 2_000
): Promise<Array<{ result: unknown; error?: string }>> {
  const base = restUrl();
  const token = restToken();
  if (!base || !token) throw new Error('Upstash non configuré');

  const response = await fetch(`${base}/pipeline`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`Upstash HTTP ${response.status}`);
  }
  const payload = (await response.json()) as Array<{ result: unknown; error?: string }>;
  if (!Array.isArray(payload)) {
    throw new Error('Réponse Upstash inattendue');
  }
  return payload;
}

export async function pingRedis(): Promise<boolean> {
  if (!redisConfigured()) return false;
  try {
    // Délai plus large que pour le rate limiting : au démarrage à froid,
    // la première requête sortante peut dépasser 2 s et provoquer un faux 503.
    const [pong] = await pipeline([['PING']], 5_000);
    lastUpstashError = null;
    return String(pong?.result ?? '').toUpperCase() === 'PONG';
  } catch (error) {
    lastUpstashError = error instanceof Error ? error.message : String(error);
    return false;
  }
}

function memoryLimit(key: string, limit: number, windowSec: number): RateLimitResult {
  const now = Date.now();
  const current = memoryBuckets.get(key);
  if (!current || current.resetAt <= now) {
    memoryBuckets.set(key, { count: 1, resetAt: now + windowSec * 1000 });
    return { allowed: true, limit, remaining: limit - 1, retryAfterSec: windowSec, driver: 'memory' };
  }
  current.count += 1;
  const remaining = Math.max(0, limit - current.count);
  return {
    allowed: current.count <= limit,
    limit,
    remaining,
    retryAfterSec: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    driver: 'memory',
  };
}

/**
 * Fenêtre fixe : INCR incrémente, EXPIRE NX pose la fenêtre au premier hit
 * uniquement (donc pas de fenêtre glissante qui ne se réinitialise jamais).
 */
export async function checkRateLimit(
  bucket: string,
  limit: number,
  windowSec: number
): Promise<RateLimitResult> {
  if (!redisConfigured()) {
    return memoryLimit(bucket, limit, windowSec);
  }
  const key = `ratelimit:${bucket}`;
  try {
    const [incr, expire] = await pipeline([
      ['INCR', key],
      ['EXPIRE', key, windowSec, 'NX'],
    ]);
    if (incr?.error) throw new Error(incr.error);

    const count = Number(incr?.result ?? 0);
    if (!Number.isFinite(count) || count <= 0) {
      throw new Error('Compteur Upstash invalide');
    }
    lastUpstashError = null;

    return {
      allowed: count <= limit,
      limit,
      remaining: Math.max(0, limit - count),
      retryAfterSec: windowSec,
      driver: 'upstash',
    };
  } catch (error) {
    lastUpstashError = error instanceof Error ? error.message : String(error);
    const now = Date.now();
    if (now - lastErrorLogAt > 60_000) {
      lastErrorLogAt = now;
      console.error('[redis] rate limiting dégradé, repli mémoire:', lastUpstashError);
    }
    return memoryLimit(bucket, limit, windowSec);
  }
}

/** Remise à zéro d'un compteur (ex. après un login réussi). */
export async function resetRateLimit(bucket: string): Promise<void> {
  memoryBuckets.delete(bucket);
  if (!redisConfigured()) return;
  try {
    await pipeline([['DEL', `ratelimit:${bucket}`]]);
  } catch {
    // sans conséquence : le compteur expirera de lui-même
  }
}

export function rateLimitDriver(): 'upstash' | 'memory' {
  return redisConfigured() ? 'upstash' : 'memory';
}

// ============================================================
// Verrouillage progressif par compte (échecs d'authentification)
// ============================================================

/** Nombre d'échecs avant blocage. */
export const AUTH_FAILURE_THRESHOLD = 5;

/**
 * Fenêtre d'observation des échecs. La même durée sert de blocage une fois le
 * seuil atteint : au-delà, `getLockout` rejette sans enregistrer de nouvel
 * échec, donc le verrou ne peut pas s'auto-étendre indéfiniment.
 */
const AUTH_LOCK_SECONDS = 15 * 60;

export interface LockoutState {
  locked: boolean;
  failures: number;
  retryAfterSec: number;
  driver: 'upstash' | 'memory';
}

interface MemoryFailures {
  count: number;
  expiresAt: number;
}

const memoryFailures = new Map<string, MemoryFailures>();

function failureKey(key: string): string {
  return `authfail:${key}`;
}

function memoryLockoutState(key: string): LockoutState {
  const entry = memoryFailures.get(key);
  const now = Date.now();
  if (!entry || entry.expiresAt <= now) {
    if (entry) memoryFailures.delete(key);
    return { locked: false, failures: 0, retryAfterSec: 0, driver: 'memory' };
  }
  return {
    locked: entry.count >= AUTH_FAILURE_THRESHOLD,
    failures: entry.count,
    retryAfterSec: Math.max(1, Math.ceil((entry.expiresAt - now) / 1000)),
    driver: 'memory',
  };
}

/** État de verrouillage d'un compte (clé = empreinte de l'e-mail, pas l'e-mail). */
export async function getLockout(key: string): Promise<LockoutState> {
  if (!redisConfigured()) return memoryLockoutState(key);
  try {
    const [value, ttl] = await pipeline([
      ['GET', failureKey(key)],
      ['TTL', failureKey(key)],
    ]);
    const failures = Number(value?.result ?? 0);
    const seconds = Number(ttl?.result ?? -2);
    if (!Number.isFinite(failures) || failures <= 0 || !Number.isFinite(seconds) || seconds <= 0) {
      return { locked: false, failures: 0, retryAfterSec: 0, driver: 'upstash' };
    }
    return {
      locked: failures >= AUTH_FAILURE_THRESHOLD,
      failures,
      retryAfterSec: seconds,
      driver: 'upstash',
    };
  } catch (error) {
    lastUpstashError = error instanceof Error ? error.message : String(error);
    return memoryLockoutState(key);
  }
}

/** Enregistre un échec et renvoie l'état à jour (verrouillé ou non). */
export async function recordAuthFailure(key: string): Promise<LockoutState> {
  if (!redisConfigured()) {
    const now = Date.now();
    const entry = memoryFailures.get(key);
    const current = entry && entry.expiresAt > now ? entry.count : 0;
    const failures = current + 1;
    const ttlSeconds = AUTH_LOCK_SECONDS;
    memoryFailures.set(key, { count: failures, expiresAt: now + ttlSeconds * 1000 });
    return {
      locked: failures >= AUTH_FAILURE_THRESHOLD,
      failures,
      retryAfterSec: ttlSeconds,
      driver: 'memory',
    };
  }

  try {
    const [incr] = await pipeline([['INCR', failureKey(key)]]);
    const failures = Number(incr?.result ?? 1);
    const ttlSeconds = AUTH_LOCK_SECONDS;
    const [expire] = await pipeline([['EXPIRE', failureKey(key), ttlSeconds]]);
    if (expire?.error) throw new Error(expire.error);
    lastUpstashError = null;
    return {
      locked: failures >= AUTH_FAILURE_THRESHOLD,
      failures,
      retryAfterSec: ttlSeconds,
      driver: 'upstash',
    };
  } catch (error) {
    lastUpstashError = error instanceof Error ? error.message : String(error);
    const now = Date.now();
    const entry = memoryFailures.get(key);
    const failures = (entry && entry.expiresAt > now ? entry.count : 0) + 1;
    const ttlSeconds = AUTH_LOCK_SECONDS;
    memoryFailures.set(key, { count: failures, expiresAt: now + ttlSeconds * 1000 });
    return {
      locked: failures >= AUTH_FAILURE_THRESHOLD,
      failures,
      retryAfterSec: ttlSeconds,
      driver: 'memory',
    };
  }
}

// ============================================================
// Verrous distribués (scans planifiés)
// ============================================================

const memoryLocks = new Map<string, number>();

/** Acquiert un verrou exclusif avec expiration. false si déjà détenu. */
export async function acquireLock(name: string, ttlSec: number): Promise<boolean> {
  const key = `lock:${name}`;
  if (!redisConfigured()) {
    const now = Date.now();
    for (const [entry, expiresAt] of memoryLocks) {
      if (expiresAt <= now) memoryLocks.delete(entry);
    }
    if (memoryLocks.has(key)) return false;
    memoryLocks.set(key, now + ttlSec * 1000);
    return true;
  }
  try {
    const [result] = await pipeline([['SET', key, String(Date.now()), 'NX', 'EX', ttlSec]]);
    return result?.result === 'OK';
  } catch (error) {
    lastUpstashError = error instanceof Error ? error.message : String(error);
    // Sans Upstash, on prend le verrou mémoire : mieux vaut un doublon rare qu'aucun scan.
    const now = Date.now();
    if (memoryLocks.has(key) && (memoryLocks.get(key) ?? 0) > now) return false;
    memoryLocks.set(key, now + ttlSec * 1000);
    return true;
  }
}

export async function releaseLock(name: string): Promise<void> {
  const key = `lock:${name}`;
  memoryLocks.delete(key);
  if (!redisConfigured()) return;
  try {
    await pipeline([['DEL', key]]);
  } catch {
    // le verrou expirera de lui-même
  }
}

/**
 * Anti-rejeu TOTP : un même pas de temps (±1) ne peut être consommé qu'une
 * fois, y compris entre instances. Retourne false si le code a déjà servi.
 */
export async function consumeTotpStep(userId: string, step: number): Promise<boolean> {
  const key = `totp:${userId}:${step}`;
  if (!redisConfigured()) {
    const now = Date.now();
    for (const [entry, expiresAt] of memoryTotpSteps) {
      if (expiresAt <= now) memoryTotpSteps.delete(entry);
    }
    if (memoryTotpSteps.has(key)) return false;
    memoryTotpSteps.set(key, now + 5 * 60 * 1000);
    return true;
  }
  try {
    const [result] = await pipeline([['SET', key, '1', 'NX', 'EX', 300]]);
    return result?.result === 'OK';
  } catch (error) {
    lastUpstashError = error instanceof Error ? error.message : String(error);
    // Sans Upstash, on refuse le code plutôt que d'accepter un rejeu possible.
    return false;
  }
}

const memoryTotpSteps = new Map<string, number>();

/** Connexion réussie : remise à zéro du compteur d'échecs. */
export async function clearAuthFailures(key: string): Promise<void> {
  memoryFailures.delete(key);
  if (!redisConfigured()) return;
  try {
    await pipeline([['DEL', failureKey(key)]]);
  } catch {
    // sans conséquence : la clé expirera d'elle-même
  }
}
