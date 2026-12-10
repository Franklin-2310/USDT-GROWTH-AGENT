import crypto from 'node:crypto';
import type { JobRunReport, Opportunity, UserProfile } from '../src/types/domain.ts';
import { computeOpportunityScore, evaluateEligibility } from './engines.ts';

/**
 * Moteur de scan : parcourt les opportunités réelles du store, applique le
 * moteur d'éligibilité et de score, puis produit un rapport à partir de ces
 * résultats. Aucune valeur de durée ou de source n'est fabriquée.
 */

export interface ScanOutcome {
  report: JobRunReport;
  evaluated: number;
  confirmed: number;
  expired: number;
  needsReview: number;
  depositRequired: number;
  topOpportunity: { id: string; title: string; score: number } | null;
}

export function runOpportunityScan(
  user: UserProfile,
  opportunities: Opportunity[],
  jobName: string
): ScanOutcome {
  const startedMs = Date.now();
  const startedAtUtc = new Date(startedMs).toISOString();

  let confirmed = 0;
  let expired = 0;
  let needsReview = 0;
  let depositRequired = 0;
  let topOpportunity: ScanOutcome['topOpportunity'] = null;
  const sources = new Set<string>();

  for (const opp of opportunities) {
    const eligibility = evaluateEligibility(opp, user);

    if (eligibility.status === 'CONFIRMED') confirmed += 1;
    else if (eligibility.status === 'EXPIRED') expired += 1;
    else if (eligibility.status === 'NEEDS_MANUAL_REVIEW' || eligibility.status === 'UNKNOWN') needsReview += 1;

    if (opp.requiresDeposit) depositRequired += 1;
    if (opp.evidence?.sourceName) sources.add(opp.evidence.sourceName);

    const score = computeOpportunityScore(opp, eligibility.status);
    if (eligibility.status !== 'EXPIRED' && score && (!topOpportunity || score.total > topOpportunity.score)) {
      topOpportunity = { id: opp.id, title: opp.title, score: score.total };
    }
  }

  const finishedAtUtc = new Date().toISOString();

  const parts = [
    `${opportunities.length} opportunité(s) analysée(s)`,
    `${confirmed} éligible(s) confirmée(s)`,
    `${expired} expirée(s)`,
    `${needsReview} à vérifier (KYC/pays)`,
    `${depositRequired} avec dépôt requis`,
  ];
  const summaryText =
    parts.join(', ') +
    '.' +
    (topOpportunity
      ? ` Meilleur score : ${topOpportunity.title} (${topOpportunity.score}/100).`
      : ' Aucune opportunité exploitable pour ce profil.');

  const report: JobRunReport = {
    id: `job-${crypto.randomUUID()}`,
    userId: user.id,
    jobName,
    startedAtUtc,
    finishedAtUtc,
    durationMs: Date.now() - startedMs,
    status: 'SUCCESS',
    sourcesSucceeded: [...sources],
    sourcesFailed: [],
    opportunitiesVerifiedCount: confirmed,
    summaryText,
    isDemo: user.isDemo,
  };

  return {
    report,
    evaluated: opportunities.length,
    confirmed,
    expired,
    needsReview,
    depositRequired,
    topOpportunity,
  };
}
