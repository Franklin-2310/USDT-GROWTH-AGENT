/**
 * Client du service Python d'analytique (phase 25).
 *
 * Le frontend n'appelle jamais ce service. Seul Express l'utilise, avec un
 * jeton partage `ANALYTICS_SERVICE_TOKEN`. La fonction est inactive tant que
 * `ANALYTICS_ENABLED` ne vaut pas exactement « true ».
 */

export interface AnalyticsServiceConfig {
  enabled: boolean;
  url: string;
  token: string;
  timeoutMs: number;
}

export class AnalyticsServiceError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 503) {
    super(message);
    this.name = 'AnalyticsServiceError';
    this.code = code;
    this.status = status;
  }
}

export function getAnalyticsConfig(env: NodeJS.ProcessEnv = process.env): AnalyticsServiceConfig {
  const url = String(env.ANALYTICS_SERVICE_URL ?? '').trim().replace(/\/$/, '');
  const timeoutRaw = Number(env.ANALYTICS_TIMEOUT_MS ?? 20000);
  return {
    enabled: String(env.ANALYTICS_ENABLED ?? '').trim().toLowerCase() === 'true',
    url,
    token: String(env.ANALYTICS_SERVICE_TOKEN ?? '').trim(),
    timeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw >= 1000 && timeoutRaw <= 120000 ? Math.round(timeoutRaw) : 20000,
  };
}

export function analyticsDisabledReason(env: NodeJS.ProcessEnv = process.env): string | null {
  const cfg = getAnalyticsConfig(env);
  if (!cfg.enabled) return 'Les analyses quantitatives sont désactivées sur ce serveur.';
  if (!cfg.url) return 'ANALYTICS_SERVICE_URL manquant.';
  if (!cfg.token) return 'ANALYTICS_SERVICE_TOKEN manquant.';
  return null;
}

/** Disjoncteur simple : après 3 échecs réseau, pause de 60 s. */
let consecutiveFailures = 0;
let circuitOpenUntilMs = 0;

export function resetAnalyticsCircuit(): void {
  consecutiveFailures = 0;
  circuitOpenUntilMs = 0;
}

/** Date ISO de fin d'ouverture du disjoncteur, ou null si le circuit est fermé. */
export function analyticsCircuitOpenUntilUtc(): string | null {
  return Date.now() < circuitOpenUntilMs ? new Date(circuitOpenUntilMs).toISOString() : null;
}

async function callOnce<T>(cfg: AnalyticsServiceConfig, path: string, body: unknown): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetch(`${cfg.url}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Analytics-Token': cfg.token,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      throw new AnalyticsServiceError(
        aborted ? 'ANALYTICS_TIMEOUT' : 'ANALYTICS_UNAVAILABLE',
        aborted ? 'Le service d’analyse a dépassé le délai.' : 'Le service d’analyse est indisponible.',
        aborted ? 504 : 503
      );
    }
    const data = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) {
      const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
      const code = err?.code || 'ANALYTICS_SERVICE_ERROR';
      const message = err?.message || `Erreur du service d’analyse (${res.status}).`;
      const status = res.status === 401 ? 503 : res.status === 422 || res.status === 400 ? 422 : 503;
      // 401 = configuration serveur, ne pas fuiter le détail au client.
      throw new AnalyticsServiceError(
        status === 503 ? 'ANALYTICS_UNAVAILABLE' : code,
        status === 503 ? 'Le service d’analyse a refusé la requête.' : message,
        status
      );
    }
    if (!data || typeof data !== 'object') {
      throw new AnalyticsServiceError('ANALYTICS_BAD_RESPONSE', 'Réponse du service d’analyse illisible.', 503);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function callAnalytics<T = Record<string, unknown>>(
  path: string,
  body: unknown,
  env: NodeJS.ProcessEnv = process.env
): Promise<T> {
  const reason = analyticsDisabledReason(env);
  if (reason) {
    throw new AnalyticsServiceError('ANALYTICS_DISABLED', reason, 503);
  }
  if (Date.now() < circuitOpenUntilMs) {
    throw new AnalyticsServiceError('ANALYTICS_CIRCUIT_OPEN', 'Service d’analyse temporairement suspendu.', 503);
  }
  const cfg = getAnalyticsConfig(env);
  try {
    const result = await callOnce<T>(cfg, path, body);
    consecutiveFailures = 0;
    return result;
  } catch (error) {
    if (error instanceof AnalyticsServiceError && error.status === 503) {
      consecutiveFailures += 1;
      if (consecutiveFailures >= 3) {
        circuitOpenUntilMs = Date.now() + 60_000;
        consecutiveFailures = 0;
      }
    }
    throw error;
  }
}
