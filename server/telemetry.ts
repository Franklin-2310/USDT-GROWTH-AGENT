/**
 * Observabilité (phase 6).
 *
 * Trois besoins, sans dépendance externe :
 *   1. journaux JSON, une ligne par requête, avec `requestId`, route, statut,
 *      latence et identifiant utilisateur pseudonymisé ;
 *   2. métriques minimales : total, répartition par statut, latence p50/p95/p99,
 *      échecs de scan, erreurs 5xx ;
 *   3. alerte sur 5xx : une ligne `ops_alert`, plus un message Telegram si
 *      `OPS_TELEGRAM_CHAT_ID` est configuré, au plus un toutes les 5 minutes.
 *
 * Tout ce qui part dans les journaux passe par `redactForLog` (phase 4.5) :
 * aucun e-mail, jeton ni clé en clair.
 */

import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { redactForLog } from './logSafety.ts';
import { getGlobalCapStats, getOutboundStats } from './outbound.ts';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const BOOTED_AT_MS = Date.now();
const BOOTED_AT_ISO = new Date(BOOTED_AT_MS).toISOString();

/** Latence > 1 s : seuil au-delà duquel une requête est comptée comme lente. */
const SLOW_REQUEST_MS = 1000;
/** Deux alertes 5xx ne partent jamais à moins de 5 minutes d'intervalle. */
const OPS_ALERT_COOLDOWN_MS = 5 * 60 * 1000;
/** Fenêtre glissante de latences conservée pour les centiles. */
const MAX_SAMPLES = 2048;

interface Counters {
  requests: number;
  status2xx: number;
  status3xx: number;
  status4xx: number;
  status5xx: number;
  slowRequests: number;
  scanFailures: number;
  lastScanFailureAtIso?: string;
  lastScanFailureReason?: string;
  opsAlerts: { attempted: number; sent: number; suppressed: number; failed: number };
}

const counters: Counters = {
  requests: 0,
  status2xx: 0,
  status3xx: 0,
  status4xx: 0,
  status5xx: 0,
  slowRequests: 0,
  scanFailures: 0,
  opsAlerts: { attempted: 0, sent: 0, suppressed: 0, failed: 0 },
};

interface RouteStat {
  count: number;
  errors5xx: number;
  totalMs: number;
  maxMs: number;
}

const routes = new Map<string, RouteStat>();
const samples: number[] = [];
let sampleCursor = 0;
let lastOpsAlertAtMs = 0;

type OpsAlertSender = (text: string) => Promise<{ ok: boolean; error?: string }> | void;
let opsAlertSender: OpsAlertSender | null = null;

/** Branche l'envoi d'alerte (Telegram) sans créer de dépendance circulaire. */
export function setOpsAlertSender(sender: OpsAlertSender | null): void {
  opsAlertSender = sender;
}

/** Identifiant utilisateur pseudonymisé : 12 caractères hexadécimaux stables. */
export function pseudonymizeUserId(userId: string): string {
  if (!userId) return '';
  const salt = process.env.SESSION_SECRET?.trim() || 'telemetry-local-salt';
  return crypto.createHash('sha256').update(`${salt}:${userId}`).digest('hex').slice(0, 12);
}

function redactValue(value: unknown): unknown {
  if (value instanceof Error) return redactForLog(value);
  if (typeof value === 'string') return redactForLog(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactValue(inner);
    }
    return out;
  }
  return value;
}

/** Écrit une ligne JSON. `message` est masqué comme tout le reste. */
export function logEvent(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(redactValue(fields) as Record<string, unknown>),
  };
  let line: string;
  try {
    line = JSON.stringify(payload);
  } catch {
    line = JSON.stringify({ ts: payload.ts, level, event, fields: '[illisible]' });
  }
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

/** Nom de route stable : jamais d'identifiant ni de fichier statique en clair. */
function routeLabel(req: Request): string {
  const route = (req as Request & { route?: { path?: string } }).route;
  if (route?.path) return `${req.baseUrl || ''}${route.path}` || '/';
  const raw = (req.originalUrl || req.url || '/').split('?')[0];
  if (/\.[a-z0-9]{2,5}$/i.test(raw) || raw.startsWith('/assets/')) return '(static)';
  if (raw === '/') return '/';
  return '(unmatched)';
}

function pushSample(durationMs: number): void {
  if (samples.length < MAX_SAMPLES) samples.push(durationMs);
  else {
    samples[sampleCursor] = durationMs;
    sampleCursor = (sampleCursor + 1) % MAX_SAMPLES;
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[index] * 10) / 10;
}

/**
 * Alerte d'exploitation. Toujours journalisée ; envoyée par le canal branché si
 * le délai de 5 minutes est écoulé. Jamais bloquante.
 */
function maybeOpsAlert(req: Request, status: number, requestId: string, route: string): void {
  const text = `[ALERTE] HTTP ${status} ${req.method} ${route} — requestId ${requestId}`;
  logEvent('error', 'ops_alert', {
    requestId,
    method: req.method,
    route,
    status,
    message: text,
  });
  if (!opsAlertSender) {
    counters.opsAlerts.suppressed += 1;
    return;
  }
  const now = Date.now();
  if (now - lastOpsAlertAtMs < OPS_ALERT_COOLDOWN_MS) {
    counters.opsAlerts.suppressed += 1;
    return;
  }
  lastOpsAlertAtMs = now;
  counters.opsAlerts.attempted += 1;
  try {
    const result = opsAlertSender(text);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      void (result as Promise<{ ok: boolean; error?: string }>)
        .then((outcome) => {
          if (outcome?.ok) counters.opsAlerts.sent += 1;
          else {
            counters.opsAlerts.failed += 1;
            logEvent('warn', 'ops_alert_failed', { requestId, error: outcome?.error ?? 'inconnu' });
          }
        })
        .catch((error: unknown) => {
          counters.opsAlerts.failed += 1;
          logEvent('warn', 'ops_alert_failed', { requestId, error });
        });
    } else {
      counters.opsAlerts.sent += 1;
    }
  } catch (error) {
    counters.opsAlerts.failed += 1;
    logEvent('warn', 'ops_alert_failed', { requestId, error });
  }
}

/** Middleware : identifiant de requête, latence, journal, métriques. */
export function requestTelemetry(req: Request, res: Response, next: NextFunction): void {
  const incoming = String(req.headers['x-request-id'] ?? '').trim();
  const requestId = /^[A-Za-z0-9._:-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  (req as Request & { requestId?: string }).requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);
    const status = res.statusCode;
    const route = routeLabel(req);
    const userId = (req as Request & { user?: { id?: string } }).user?.id;

    counters.requests += 1;
    if (status >= 500) counters.status5xx += 1;
    else if (status >= 400) counters.status4xx += 1;
    else if (status >= 300) counters.status3xx += 1;
    else counters.status2xx += 1;
    if (durationMs >= SLOW_REQUEST_MS) counters.slowRequests += 1;

    const stat = routes.get(route) ?? { count: 0, errors5xx: 0, totalMs: 0, maxMs: 0 };
    stat.count += 1;
    if (status >= 500) stat.errors5xx += 1;
    stat.totalMs += durationMs;
    stat.maxMs = Math.max(stat.maxMs, durationMs);
    routes.set(route, stat);
    pushSample(durationMs);

    logEvent(status >= 500 ? 'error' : 'info', 'http_request', {
      requestId,
      method: req.method,
      route,
      status,
      durationMs,
      user: userId ? pseudonymizeUserId(userId) : undefined,
    });

    if (status >= 500) maybeOpsAlert(req, status, requestId, route);
  });

  next();
}

/** Une erreur non rattrapée d'une route. Journalisée puis rendue en 500 JSON. */
export function recordRequestFailure(req: Request, error: unknown): string {
  const requestId = (req as Request & { requestId?: string }).requestId ?? crypto.randomUUID();
  logEvent('error', 'request_failed', { requestId, method: req.method, route: routeLabel(req), error });
  return requestId;
}

/** Échec de scan (utilisateur ou planifié) : compteur + ligne dédiée. */
export function recordScanFailure(scope: 'scheduled' | 'user', error: unknown): void {
  counters.scanFailures += 1;
  counters.lastScanFailureAtIso = new Date().toISOString();
  counters.lastScanFailureReason = redactForLog(error).slice(0, 200);
  logEvent('error', 'scan_failed', { scope, error });
}

export interface MetricsSnapshot {
  bootedAtIso: string;
  uptimeSec: number;
  processStarts: number;
  nodeVersion: string;
  requests: {
    total: number;
    byStatus: { '2xx': number; '3xx': number; '4xx': number; '5xx': number };
    errorRate5xx: number;
    errorRate4xx: number;
    slowRequests: number;
  };
  latencyMs: { p50: number; p95: number; p99: number; max: number; samples: number };
  scans: { failures: number; lastFailureAtIso?: string; lastFailureReason?: string };
  opsAlerts: Counters['opsAlerts'];
  routes: Array<{ route: string; count: number; errors5xx: number; avgMs: number; maxMs: number }>;
  outbound: ReturnType<typeof getOutboundStats>;
  globalCaps: ReturnType<typeof getGlobalCapStats>;
}

export function getMetricsSnapshot(): MetricsSnapshot {
  const sorted = [...samples].sort((a, b) => a - b);
  const total = counters.requests;
  return {
    bootedAtIso: BOOTED_AT_ISO,
    uptimeSec: Math.round(process.uptime()),
    processStarts: 1,
    nodeVersion: process.version,
    requests: {
      total,
      byStatus: {
        '2xx': counters.status2xx,
        '3xx': counters.status3xx,
        '4xx': counters.status4xx,
        '5xx': counters.status5xx,
      },
      errorRate5xx: total ? Math.round((counters.status5xx / total) * 10000) / 100 : 0,
      errorRate4xx: total ? Math.round((counters.status4xx / total) * 10000) / 100 : 0,
      slowRequests: counters.slowRequests,
    },
    latencyMs: {
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      p99: percentile(sorted, 99),
      max: sorted.length ? Math.round(sorted[sorted.length - 1]) : 0,
      samples: sorted.length,
    },
    scans: {
      failures: counters.scanFailures,
      lastFailureAtIso: counters.lastScanFailureAtIso,
      lastFailureReason: counters.lastScanFailureReason,
    },
    opsAlerts: { ...counters.opsAlerts },
    routes: [...routes.entries()]
      .map(([route, stat]) => ({
        route,
        count: stat.count,
        errors5xx: stat.errors5xx,
        avgMs: Math.round(stat.totalMs / stat.count),
        maxMs: stat.maxMs,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 25),
    outbound: getOutboundStats(),
    globalCaps: getGlobalCapStats(),
  };
}

/** Remise à zéro, utilisée par les tests. */
export function resetTelemetry(): void {
  counters.requests = 0;
  counters.status2xx = 0;
  counters.status3xx = 0;
  counters.status4xx = 0;
  counters.status5xx = 0;
  counters.slowRequests = 0;
  counters.scanFailures = 0;
  counters.lastScanFailureAtIso = undefined;
  counters.lastScanFailureReason = undefined;
  counters.opsAlerts = { attempted: 0, sent: 0, suppressed: 0, failed: 0 };
  routes.clear();
  samples.length = 0;
  sampleCursor = 0;
  lastOpsAlertAtMs = 0;
}
