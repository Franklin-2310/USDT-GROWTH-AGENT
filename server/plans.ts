/**
 * Plans d'abonnement (Free / Pro / VIP) — proposition 2 « Progression ».
 *
 * - Le plan effectif vient de l'abonnement actif (PRO ou VIP). Sans abonnement
 *   actif, le compte est en FREE. Les anciens enregistrements « MONTHLY » sont
 *   lus comme PRO.
 * - Chaque plan fixe des limites : connexions exchange, robots, trading réel,
 *   wallets en garde, scans, backtests, news et questions IA par jour UTC.
 * - Les compteurs journaliers IA et news sont persistés dans `usageCounters`.
 *   Les scans et backtests sont comptés depuis les rapports et backtests déjà
 *   stockés.
 */
import { store, saveStore, type UsageCounterRecord } from './store.ts';
import { getRealTradingConfig, type RealTradingConfig } from './realTrading.ts';
import type { PaidPlanId, PlanId, PlanLimits, PlanUsage } from '../src/types/domain.ts';

export const PLAN_LIMITS: Record<PlanId, PlanLimits> = {
  FREE: {
    exchanges: 2,
    simulationRobots: 2,
    realRobots: 0,
    realConnections: 0,
    realMaxOrderUsdt: 0,
    realMaxDailyUsdt: 0,
    realMaxOrdersPerDay: 0,
    realCapitalMaxUsdt: 0,
    realCapitalMaxPositions: 0,
    custodyWallets: 0,
    evmWallet: false,
    scansPerDay: 5,
    backtestsPerDay: 10,
    newsSearchesPerDay: 0,
    aiQuestionsPerDay: 0,
    analyticsValidationPerDay: 3,
    analyticsMarketPerDay: 1,
    analyticsComparisonPerDay: 1,
    analyticsReportPerDay: 1,
  },
  PRO: {
    exchanges: 5,
    simulationRobots: 3,
    realRobots: 1,
    realConnections: 1,
    realMaxOrderUsdt: 50,
    realMaxDailyUsdt: 200,
    realMaxOrdersPerDay: 5,
    realCapitalMaxUsdt: 200,
    realCapitalMaxPositions: 3,
    custodyWallets: 1,
    evmWallet: false,
    scansPerDay: 20,
    backtestsPerDay: 20,
    newsSearchesPerDay: 3,
    aiQuestionsPerDay: 4,
    analyticsValidationPerDay: 20,
    analyticsMarketPerDay: 10,
    analyticsComparisonPerDay: 10,
    analyticsReportPerDay: 5,
  },
  VIP: {
    exchanges: 10,
    simulationRobots: 10,
    realRobots: 5,
    realConnections: 3,
    realMaxOrderUsdt: 100,
    realMaxDailyUsdt: 500,
    realMaxOrdersPerDay: 10,
    realCapitalMaxUsdt: 500,
    realCapitalMaxPositions: 10,
    custodyWallets: 3,
    evmWallet: true,
    scansPerDay: 50,
    backtestsPerDay: 100,
    newsSearchesPerDay: 12,
    aiQuestionsPerDay: 12,
    analyticsValidationPerDay: 100,
    analyticsMarketPerDay: 30,
    analyticsComparisonPerDay: 30,
    analyticsReportPerDay: 20,
  },
};

export const PLAN_PRICES_DEFAULT: Record<PaidPlanId, number> = {
  PRO: 19,
  VIP: 59,
};

export function normalizePaidPlan(raw: unknown): PaidPlanId {
  return String(raw ?? '').trim().toUpperCase() === 'VIP' ? 'VIP' : 'PRO';
}

export function getPlanLabel(plan: PlanId): string {
  if (plan === 'VIP') return 'VIP';
  if (plan === 'PRO') return 'Pro';
  return 'Free';
}

export function getPlanLimits(plan: PlanId): PlanLimits {
  return PLAN_LIMITS[plan];
}

/** Plan actif d'un compte à une date donnée (abonnement payant ou accès offert actif). */
export function getEffectivePlan(userId: string, now = new Date()): PlanId {
  const RANK: Record<PlanId, number> = { FREE: 0, PRO: 1, VIP: 2 };
  let plan: PlanId = 'FREE';
  const record = store.subscriptions.find((s) => s.userId === userId);
  if (record) {
    const endMs = Date.parse(record.currentPeriodEndUtc);
    if (Number.isFinite(endMs) && endMs > now.getTime()) {
      plan = normalizePaidPlan((record as { plan?: unknown }).plan);
    }
  }
  for (const grant of store.planGrants ?? []) {
    if (grant.userId !== userId || grant.revokedAtUtc) continue;
    const startMs = Date.parse(grant.startUtc);
    const endMs = Date.parse(grant.endUtc);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    if (startMs > now.getTime() || endMs <= now.getTime()) continue;
    if (RANK[grant.plan] > RANK[plan]) plan = grant.plan;
  }
  return plan;
}

/** Configuration trading réel bornée par le plan du compte. */
export function getPlanRealTradingConfig(plan: PlanId, env: NodeJS.ProcessEnv = process.env): RealTradingConfig {
  const base = getRealTradingConfig(env);
  const limits = PLAN_LIMITS[plan];
  if (!base.enabled) return base;
  const maxOrderUsdt = Math.min(base.maxOrderUsdt, limits.realMaxOrderUsdt);
  const maxDailyUsdt = Math.max(maxOrderUsdt, Math.min(base.maxDailyUsdt, limits.realMaxDailyUsdt));
  const maxOrdersPerDay = Math.min(base.maxOrdersPerDay, limits.realMaxOrdersPerDay);
  return { ...base, maxOrderUsdt, maxDailyUsdt, maxOrdersPerDay };
}

export function getRealConfigForUser(userId: string, env: NodeJS.ProcessEnv = process.env): RealTradingConfig {
  return getPlanRealTradingConfig(getEffectivePlan(userId), env);
}

export function utcDayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function secondsToUtcMidnight(now: Date): number {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  return Math.max(1, Math.ceil((start.getTime() + 86400_000 - now.getTime()) / 1000));
}

export type DailyCounterKind =
  | 'AI'
  | 'NEWS'
  | 'ANALYTICS_VALIDATION'
  | 'ANALYTICS_MARKET'
  | 'ANALYTICS_COMPARISON'
  | 'ANALYTICS_REPORT';

export function getDailyCounter(userId: string, kind: DailyCounterKind, now = new Date()): number {
  const id = `${userId}:${kind}:${utcDayKey(now)}`;
  return store.usageCounters.find((c) => c.id === id)?.count ?? 0;
}

/**
 * Consomme une unité du compteur journalier si la limite n'est pas atteinte.
 * `used` est le nombre d'utilisations avant cette demande.
 */
export function consumeDailyCounter(
  userId: string,
  kind: DailyCounterKind,
  limit: number,
  now = new Date()
): { allowed: boolean; used: number; limit: number; retryAfterSec: number } {
  const dayKey = utcDayKey(now);
  const id = `${userId}:${kind}:${dayKey}`;
  const existing = store.usageCounters.find((c) => c.id === id);
  const used = existing?.count ?? 0;
  const retryAfterSec = secondsToUtcMidnight(now);
  if (used >= limit) {
    return { allowed: false, used, limit, retryAfterSec };
  }
  const nowIso = now.toISOString();
  if (existing) {
    existing.count += 1;
    existing.updatedAtUtc = nowIso;
  } else {
    const record: UsageCounterRecord = {
      id,
      userId,
      kind,
      dayKey,
      count: 1,
      updatedAtUtc: nowIso,
    };
    store.usageCounters.push(record);
  }
  // Nettoyage des compteurs de plus de 8 jours.
  const cutoff = utcDayKey(new Date(now.getTime() - 8 * 86400_000));
  store.usageCounters = store.usageCounters.filter((c) => c.dayKey >= cutoff);
  saveStore();
  return { allowed: true, used, limit, retryAfterSec };
}

export function getPlanUsage(userId: string, now = new Date()): PlanUsage {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  const startMs = start.getTime();
  return {
    dayKey: utcDayKey(now),
    scansUsed: store.reports.filter(
      (r) => r.userId === userId && new Date(r.finishedAtUtc).getTime() >= startMs
    ).length,
    backtestsUsed: store.botBacktests.filter(
      (b) => b.userId === userId && new Date(b.createdAtUtc).getTime() >= startMs
    ).length,
    newsUsed: getDailyCounter(userId, 'NEWS', now),
    aiUsed: getDailyCounter(userId, 'AI', now),
    analyticsValidationUsed: getDailyCounter(userId, 'ANALYTICS_VALIDATION', now),
    analyticsMarketUsed: getDailyCounter(userId, 'ANALYTICS_MARKET', now),
    analyticsComparisonUsed: getDailyCounter(userId, 'ANALYTICS_COMPARISON', now),
    analyticsReportUsed: getDailyCounter(userId, 'ANALYTICS_REPORT', now),
  };
}
