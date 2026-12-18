import type {
  CapitalAllocation,
  CapitalPlan,
  CapitalProjection,
  Opportunity,
  SimulatedPosition,
  TrustVerdict,
} from '../src/types/domain.ts';
import { buildVerification } from './trust.ts';

/**
 * Simulation de capital et objectif de revenu (phase 10).
 *
 * Tout est virtuel : aucun ordre réel, aucun dépôt, aucun retrait. Le moteur
 * répartit un capital simulé sur les seules opportunités VÉRIFIÉES qui portent
 * un profil de rendement (`simulation.aprPct`), en respectant une réserve et un
 * plafond par opportunité. Les intérêts sont calculés au prorata du temps.
 *
 * Les projections sont des hypothèses (APR constant, sans variation de prix ni
 * frais) et non des promesses de gain.
 */

export const CAPITAL_DISCLAIMER =
  'Simulation uniquement : aucun argent réel n’est placé. Les rendements sont des hypothèses constantes (APR fixe, sans variation de prix ni frais) et ne constituent pas une promesse de gain.';

export const SIMULATION_MAX_POSITIONS = 5;

export interface CapitalPlanInput {
  initialCapitalUsdt: number;
  targetMonthlyIncomeUsdt: number;
  horizonMonths: number;
  reservePct: number;
  maxPerOpportunityPct: number;
  stopLossPct: number;
}

function r2(value: number): number {
  return Math.round(value * 100) / 100;
}

function r1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function numberIn(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return null;
  return value;
}

/** Valide les paramètres saisis par l'utilisateur (bornes strictes). */
export function validateCapitalPlanInput(
  raw: unknown
): { ok: true; value: CapitalPlanInput } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'paramètres du plan attendus' };
  const input = raw as Record<string, unknown>;
  const initialCapitalUsdt = numberIn(input.initialCapitalUsdt, 1, 1_000_000_000);
  if (initialCapitalUsdt === null) return { ok: false, reason: 'initialCapitalUsdt invalide (1 à 1 000 000 000)' };
  const targetMonthlyIncomeUsdt = numberIn(input.targetMonthlyIncomeUsdt, 0, 10_000_000);
  if (targetMonthlyIncomeUsdt === null) return { ok: false, reason: 'targetMonthlyIncomeUsdt invalide (0 à 10 000 000)' };
  const horizonMonths = input.horizonMonths === undefined ? 12 : numberIn(input.horizonMonths, 1, 600);
  if (horizonMonths === null) return { ok: false, reason: 'horizonMonths invalide (1 à 600)' };
  const reservePct = input.reservePct === undefined ? 15 : numberIn(input.reservePct, 0, 90);
  if (reservePct === null) return { ok: false, reason: 'reservePct invalide (0 à 90)' };
  const maxPerOpportunityPct = input.maxPerOpportunityPct === undefined ? 30 : numberIn(input.maxPerOpportunityPct, 1, 100);
  if (maxPerOpportunityPct === null) return { ok: false, reason: 'maxPerOpportunityPct invalide (1 à 100)' };
  const stopLossPct = input.stopLossPct === undefined ? 10 : numberIn(input.stopLossPct, 0.5, 90);
  if (stopLossPct === null) return { ok: false, reason: 'stopLossPct invalide (0,5 à 90)' };
  return {
    ok: true,
    value: {
      initialCapitalUsdt: r2(initialCapitalUsdt),
      targetMonthlyIncomeUsdt: r2(targetMonthlyIncomeUsdt),
      horizonMonths: Math.round(horizonMonths),
      reservePct: r2(reservePct),
      maxPerOpportunityPct: r2(maxPerOpportunityPct),
      stopLossPct: r2(stopLossPct),
    },
  };
}

/**
 * Répartit le capital simulé et projette le revenu mensuel.
 * Seules les opportunités au verdict VERIFIED, avec profil de rendement et
 * échéance future, sont retenues.
 */
export function computeCapitalProjection(params: {
  plan: Pick<CapitalPlanInput, 'initialCapitalUsdt' | 'targetMonthlyIncomeUsdt' | 'reservePct' | 'maxPerOpportunityPct'>;
  opportunities: Opportunity[];
  now?: Date;
}): CapitalProjection {
  const now = params.now ?? new Date();
  const { plan } = params;
  const capital = plan.initialCapitalUsdt;
  const reserveUsdt = r2(capital * (plan.reservePct / 100));
  const investableUsdt = r2(capital - reserveUsdt);
  const capPerOpportunity = capital * (plan.maxPerOpportunityPct / 100);

  const eligible = params.opportunities
    .filter((opp) => {
      if (!opp.simulation || !(opp.simulation.aprPct > 0)) return false;
      const deadlineMs = new Date(opp.deadlineUtc).getTime();
      if (!Number.isFinite(deadlineMs) || deadlineMs <= now.getTime()) return false;
      const verification = opp.verification ?? buildVerification(opp, null, now);
      return verification.verdict === 'VERIFIED';
    })
    .map((opp) => {
      const verification = opp.verification ?? buildVerification(opp, null, now);
      return { opp, trustScore: verification.trustScore, scamRisk: verification.scamRisk };
    })
    .sort(
      (a, b) =>
        b.trustScore - a.trustScore ||
        a.scamRisk - b.scamRisk ||
        (b.opp.simulation?.aprPct ?? 0) - (a.opp.simulation?.aprPct ?? 0) ||
        a.opp.id.localeCompare(b.opp.id)
    );

  const allocations: CapitalAllocation[] = [];
  let remaining = investableUsdt;
  for (const entry of eligible.slice(0, SIMULATION_MAX_POSITIONS)) {
    if (remaining < 0.01) break;
    const amountUsdt = r2(Math.min(capPerOpportunity, remaining));
    if (amountUsdt < 0.01) break;
    const profile = entry.opp.simulation!;
    allocations.push({
      opportunityId: entry.opp.id,
      title: entry.opp.title,
      platform: entry.opp.protocolOrPlatform,
      aprPct: profile.aprPct,
      amountUsdt,
      weightPct: capital > 0 ? r2((amountUsdt / capital) * 100) : 0,
      expectedMonthlyUsdt: r2((amountUsdt * profile.aprPct) / 100 / 12),
      lockDays: profile.lockDays,
      flexible: profile.flexible,
      trustScore: entry.trustScore,
      scamRisk: entry.scamRisk,
    });
    remaining = r2(remaining - amountUsdt);
  }

  const allocatedUsdt = r2(allocations.reduce((acc, a) => acc + a.amountUsdt, 0));
  const unallocatedUsdt = r2(Math.max(0, investableUsdt - allocatedUsdt));
  const weightedAprPct =
    allocatedUsdt > 0
      ? r2(allocations.reduce((acc, a) => acc + a.amountUsdt * a.aprPct, 0) / allocatedUsdt)
      : 0;
  const expectedMonthlyIncomeUsdt = r2(allocations.reduce((acc, a) => acc + a.expectedMonthlyUsdt, 0));
  const lowMonthlyIncomeUsdt = r2(expectedMonthlyIncomeUsdt * 0.5);
  const highMonthlyIncomeUsdt = r2(expectedMonthlyIncomeUsdt * 1.2);
  const target = plan.targetMonthlyIncomeUsdt;
  const requiredCapitalUsdt =
    target > 0 && weightedAprPct > 0 ? r2((target * 12) / (weightedAprPct / 100)) : null;
  const coveragePct = target > 0 ? r1((expectedMonthlyIncomeUsdt / target) * 100) : 0;
  const monthlyGapUsdt = target > 0 ? r2(Math.max(0, target - expectedMonthlyIncomeUsdt)) : 0;
  const status: CapitalProjection['status'] =
    target <= 0 || expectedMonthlyIncomeUsdt <= 0
      ? 'NOT_FUNDABLE'
      : expectedMonthlyIncomeUsdt >= target
        ? 'TARGET_REACHED'
        : 'PARTIAL';

  const notes: string[] = [
    `Réserve non placée : ${plan.reservePct} % du capital (${reserveUsdt.toFixed(2)} USDT).`,
    `Plafond par opportunité : ${plan.maxPerOpportunityPct} % du capital.`,
    'Seules les opportunités VÉRIFIÉES avec un profil de rendement et une échéance future sont retenues.',
  ];
  if (unallocatedUsdt > 0.009) {
    notes.push(
      `Capital non alloué : ${unallocatedUsdt.toFixed(2)} USDT (pas assez d’opportunités vérifiées ou plafond atteint).`
    );
  }
  if (target <= 0) {
    notes.push('Aucun objectif de revenu mensuel renseigné.');
  } else if (status === 'TARGET_REACHED') {
    notes.push('L’objectif de revenu mensuel est couvert dans l’hypothèse retenue.');
  } else if (status === 'PARTIAL') {
    notes.push(
      requiredCapitalUsdt !== null
        ? `Pour couvrir l’objectif au rendement moyen actuel (${weightedAprPct} %), il faudrait environ ${requiredCapitalUsdt.toFixed(2)} USDT.`
        : 'Le rendement moyen est nul : aucun revenu projeté.'
    );
  }

  return {
    generatedAtUtc: now.toISOString(),
    initialCapitalUsdt: r2(capital),
    reservePct: plan.reservePct,
    reserveUsdt,
    unallocatedUsdt,
    investableUsdt,
    allocations,
    weightedAprPct,
    expectedMonthlyIncomeUsdt,
    lowMonthlyIncomeUsdt,
    highMonthlyIncomeUsdt,
    targetMonthlyIncomeUsdt: r2(target),
    monthlyGapUsdt,
    requiredCapitalUsdt,
    coveragePct,
    status,
    notes,
    isSimulationOnly: true,
  };
}

/**
 * Calcule les intérêts courus jusqu'à `now`, sans jamais dépasser la durée du
 * verrou pour une position non flexible. Fonction pure : renvoie une copie.
 */
export function accruePosition(
  position: SimulatedPosition,
  now: Date
): { position: SimulatedPosition; newlyAccruedUsdt: number } {
  if (position.status !== 'ACTIVE') return { position, newlyAccruedUsdt: 0 };

  const last = new Date(position.lastAccrualAtUtc).getTime();
  const started = new Date(position.startedAtUtc).getTime();
  const endMs =
    !position.flexible && position.lockDays > 0
      ? Math.min(now.getTime(), started + position.lockDays * 86400_000)
      : now.getTime();
  if (!Number.isFinite(last) || endMs <= last) {
    return { position, newlyAccruedUsdt: 0 };
  }
  const elapsedDays = (endMs - last) / 86400_000;
  const interest = (position.principalUsdt * (position.aprPct / 100) * elapsedDays) / 365;
  const newlyAccruedUsdt = r2(interest);
  const accruedUsdt = r2(position.accruedUsdt + interest);
  const lockDone = !position.flexible && position.lockDays > 0 && endMs >= started + position.lockDays * 86400_000;
  return {
    position: {
      ...position,
      accruedUsdt,
      lastAccrualAtUtc: new Date(endMs).toISOString(),
      status: lockDone ? 'MATURED' : 'ACTIVE',
    },
    newlyAccruedUsdt,
  };
}

export function previewPosition(position: SimulatedPosition, now: Date): SimulatedPosition {
  return accruePosition(position, now).position;
}

const BAD_TRUST: TrustVerdict[] = ['FAKE', 'SUSPICIOUS', 'EXPIRED'];

/**
 * Contrôle la confiance d'une position : si l'opportunité n'est plus fiable
 * (fausse, douteuse ou expirée), la position est clôturée au capital + intérêts.
 */
export function checkTrustGuardrail(
  position: SimulatedPosition,
  opportunity: Opportunity | undefined,
  now: Date
): { position: SimulatedPosition; exited: boolean; reason: string | null } {
  if (position.status !== 'ACTIVE') return { position, exited: false, reason: null };
  if (!opportunity) {
    const exited: SimulatedPosition = {
      ...position,
      status: 'STOPPED',
      exitValueUsdt: r2(position.principalUsdt + position.accruedUsdt),
      exitedAtUtc: now.toISOString(),
      exitReason: 'Opportunité retirée du catalogue',
    };
    return { position: exited, exited: true, reason: exited.exitReason };
  }
  const verification = opportunity.verification ?? buildVerification(opportunity, null, now);
  if (!BAD_TRUST.includes(verification.verdict)) {
    return { position, exited: false, reason: null };
  }
  const reason = `Confiance dégradée (${verification.verdict}) : sortie automatique au capital + intérêts.`;
  const exited: SimulatedPosition = {
    ...position,
    status: 'STOPPED',
    exitValueUsdt: r2(position.principalUsdt + position.accruedUsdt),
    exitedAtUtc: now.toISOString(),
    exitReason: reason,
  };
  return { position: exited, exited: true, reason };
}

/**
 * Applique un choc de marché simulé (baisse en %) à une position active.
 * Si la perte atteint le seuil `stopLossPct` du plan, la position est clôturée
 * à la valeur après choc (capital réduit + intérêts courus).
 */
export function applyShockGuardrail(
  position: SimulatedPosition,
  shockPct: number,
  stopLossPct: number,
  now: Date
): { position: SimulatedPosition; exited: boolean; reason: string | null } {
  if (position.status !== 'ACTIVE') return { position, exited: false, reason: null };
  if (!Number.isFinite(shockPct) || shockPct <= 0 || shockPct < stopLossPct) {
    return { position, exited: false, reason: null };
  }
  const lossRatio = clamp(shockPct, 0, 100) / 100;
  const reason = `Seuil de perte dépassé (${shockPct} % ≥ ${stopLossPct} %) : sortie automatique.`;
  const exited: SimulatedPosition = {
    ...position,
    status: 'STOPPED',
    exitValueUsdt: r2(position.principalUsdt * (1 - lossRatio) + position.accruedUsdt),
    exitedAtUtc: now.toISOString(),
    exitReason: reason,
  };
  return { position: exited, exited: true, reason };
}

/** Totaux d'un portefeuille simulé (positions actives, matures et clôturées). */
export function summarizePositions(positions: SimulatedPosition[]): {
  totalPrincipalUsdt: number;
  totalAccruedUsdt: number;
  totalValueUsdt: number;
} {
  let totalPrincipalUsdt = 0;
  let totalAccruedUsdt = 0;
  let totalValueUsdt = 0;
  for (const p of positions) {
    totalPrincipalUsdt += p.principalUsdt;
    totalAccruedUsdt += p.accruedUsdt;
    totalValueUsdt += p.exitValueUsdt !== null ? p.exitValueUsdt : p.principalUsdt + p.accruedUsdt;
  }
  return {
    totalPrincipalUsdt: r2(totalPrincipalUsdt),
    totalAccruedUsdt: r2(totalAccruedUsdt),
    totalValueUsdt: r2(totalValueUsdt),
  };
}
