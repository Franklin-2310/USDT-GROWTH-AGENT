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
