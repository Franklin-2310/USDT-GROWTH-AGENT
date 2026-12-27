import type {
  CapitalPreferences,
  Opportunity,
  RealCapitalPosition,
} from '../src/types/domain.ts';
import { buildVerification } from './trust.ts';

/**
 * Phase 23 — Capital réel délégué (agent).
 *
 * Moteur pur : validation des préférences, sélection dynamique des
 * opportunités, répartition d'une enveloppe réelle et contrôle continu de la
 * validité des positions. L'exécution réelle (ordres au marché sur une
 * connexion exchange réelle) vit dans `server.ts` et reste désactivée tant que
 * `REAL_CAPITAL_ENABLED` et `REAL_TRADING_ENABLED` ne valent pas « true ».
 *
 * Aucun gain n'est garanti : le capital réel peut perdre de la valeur.
 */

export const REAL_CAPITAL_DISCLAIMER =
  'Capital réel délégué : l’agent passe de vrais ordres au marché sur votre connexion exchange, dans les plafonds de votre plan et d’un mandat auto armé. Vous pouvez perdre tout ou partie du capital. Aucun gain n’est garanti.';

export const REAL_CAPITAL_PHRASES = {
  start: 'DELEGUER MON CAPITAL REEL',
} as const;

export const MIN_REAL_ALLOCATION_USDT = 1;
export const REAL_CAPITAL_HARD_MAX_POSITIONS = 10;

const CATEGORIES: Opportunity['category'][] = [
  'LEARN_EARN',
  'AIRDROP',
  'BOUNTY',
  'QUEST',
  'STAKING_PROMO',
  'EXCHANGE_EVENT',
];

const SYMBOL_PATTERN = /^[A-Z0-9]{2,12}\/[A-Z0-9]{2,12}$/;

export const DEFAULT_CAPITAL_PREFERENCES: CapitalPreferences = {
  categories: [],
  networks: [],
  excludedPlatforms: [],
  minTrustScore: 70,
  minAprPct: 0,
  maxLockDays: 3650,
  flexibleOnly: false,
  autoRebalance: true,
};

function r2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Vrai seulement si les deux drapeaux réels valent exactement « true ». */
export function realCapitalFlagEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const flag = String(env.REAL_CAPITAL_ENABLED ?? '').trim().toLowerCase() === 'true';
  const real = String(env.REAL_TRADING_ENABLED ?? '').trim().toLowerCase() === 'true';
  return flag && real;
}

export function realCapitalDisabledReason(env: NodeJS.ProcessEnv = process.env): string {
  const flag = String(env.REAL_CAPITAL_ENABLED ?? '').trim().toLowerCase() === 'true';
  const real = String(env.REAL_TRADING_ENABLED ?? '').trim().toLowerCase() === 'true';
  if (!flag && !real) {
    return 'Le capital réel délégué est désactivé. Définissez REAL_CAPITAL_ENABLED=true et REAL_TRADING_ENABLED=true sur le serveur pour l’activer.';
  }
  if (!flag) return 'Le capital réel délégué est désactivé. Définissez REAL_CAPITAL_ENABLED=true sur le serveur.';
  if (!real) return 'Le trading réel est désactivé. Définissez REAL_TRADING_ENABLED=true sur le serveur.';
  return 'Capital réel désactivé.';
}

function stringList(raw: unknown, maxItems: number, maxLength: number): string[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return null;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') return null;
    const value = item.trim();
    if (!value) continue;
    if (value.length > maxLength) return null;
    out.push(value);
  }
  if (out.length > maxItems) return null;
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const value of out) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(value);
  }
  return deduped;
}

function numberIn(raw: unknown, fallback: number, min: number, max: number): number | null {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min || raw > max) return null;
  return raw;
}

/** Valide les préférences d'opportunités de l'utilisateur. */
export function validateCapitalPreferences(
  raw: unknown
): { ok: true; value: CapitalPreferences } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Préférences invalides (objet attendu).' };
  }
  const input = raw as Record<string, unknown>;

  const rawCategories = input.categories === undefined || input.categories === null ? [] : input.categories;
  if (!Array.isArray(rawCategories)) return { ok: false, error: 'categories doit être un tableau.' };
  const categories: Opportunity['category'][] = [];
  for (const item of rawCategories) {
    if (typeof item !== 'string' || !CATEGORIES.includes(item as Opportunity['category'])) {
      return { ok: false, error: `Catégorie invalide (${CATEGORIES.join(', ')}).` };
    }
    if (!categories.includes(item as Opportunity['category'])) categories.push(item as Opportunity['category']);
  }

  const networks = stringList(input.networks, 20, 40);
  if (networks === null) return { ok: false, error: 'networks invalide (20 réseaux maximum, 40 caractères chacun).' };
  const excludedPlatforms = stringList(input.excludedPlatforms, 20, 80);
  if (excludedPlatforms === null) {
    return { ok: false, error: 'excludedPlatforms invalide (20 plateformes maximum, 80 caractères chacune).' };
  }

  const minTrustScore = numberIn(input.minTrustScore, DEFAULT_CAPITAL_PREFERENCES.minTrustScore, 0, 100);
  if (minTrustScore === null) return { ok: false, error: 'minTrustScore invalide (0 à 100).' };
  const minAprPct = numberIn(input.minAprPct, DEFAULT_CAPITAL_PREFERENCES.minAprPct, 0, 300);
  if (minAprPct === null) return { ok: false, error: 'minAprPct invalide (0 à 300).' };
  const maxLockDaysRaw = numberIn(input.maxLockDays, DEFAULT_CAPITAL_PREFERENCES.maxLockDays, 0, 3650);
  if (maxLockDaysRaw === null || !Number.isInteger(maxLockDaysRaw)) {
    return { ok: false, error: 'maxLockDays invalide (entier de 0 à 3650).' };
  }

  const bool = (key: 'flexibleOnly' | 'autoRebalance'): boolean | null => {
    const value = input[key];
    if (value === undefined || value === null) return DEFAULT_CAPITAL_PREFERENCES[key];
    return typeof value === 'boolean' ? value : null;
  };
  const flexibleOnly = bool('flexibleOnly');
  if (flexibleOnly === null) return { ok: false, error: 'flexibleOnly doit être un booléen.' };
  const autoRebalance = bool('autoRebalance');
  if (autoRebalance === null) return { ok: false, error: 'autoRebalance doit être un booléen.' };

  return {
    ok: true,
    value: {
      categories,
      networks,
      excludedPlatforms,
      minTrustScore: r2(minTrustScore),
      minAprPct: r2(minAprPct),
      maxLockDays: maxLockDaysRaw,
      flexibleOnly,
      autoRebalance,
    },
  };
}

export interface CapitalCandidate {
  opportunity: Opportunity;
  trustScore: number;
  scamRisk: number;
}

/**
 * Contrôle dynamique : une opportunité est-elle encore valide et conforme aux
 * préférences ? Utilisé à l'entrée et à chaque cycle de surveillance.
 */
export function opportunityMatchesPreferences(
  opportunity: Opportunity,
  preferences: CapitalPreferences,
  now: Date = new Date()
): { ok: true } | { ok: false; reason: string } {
  const profile = opportunity.simulation;
  if (!profile || !(profile.aprPct > 0)) return { ok: false, reason: 'profil de rendement absent' };

  const deadlineMs = new Date(opportunity.deadlineUtc).getTime();
  if (!Number.isFinite(deadlineMs) || deadlineMs <= now.getTime()) {
    return { ok: false, reason: 'échéance dépassée' };
  }

  const verification = opportunity.verification ?? buildVerification(opportunity, null, now);
  if (verification.verdict !== 'VERIFIED') {
    return { ok: false, reason: `verdict ${verification.verdict}` };
  }

  const route = opportunity.realExecution;
  if (!route || route.venue !== 'EXCHANGE_SPOT' || !SYMBOL_PATTERN.test(String(route.symbol ?? ''))) {
    return { ok: false, reason: 'aucune route d’exécution réelle vérifiée' };
  }

  if (preferences.categories.length > 0 && !preferences.categories.includes(opportunity.category)) {
    return { ok: false, reason: 'catégorie non retenue dans les préférences' };
  }
  if (preferences.networks.length > 0) {
    const wanted = preferences.networks.map((n) => n.toLowerCase());
    if (!wanted.includes(opportunity.network.toLowerCase())) {
      return { ok: false, reason: 'réseau non retenu dans les préférences' };
    }
  }
  if (
    preferences.excludedPlatforms.some(
      (p) => p.toLowerCase() === opportunity.protocolOrPlatform.toLowerCase()
    )
  ) {
    return { ok: false, reason: 'plateforme exclue dans les préférences' };
  }
  if (verification.trustScore < preferences.minTrustScore) {
    return { ok: false, reason: `score de confiance ${verification.trustScore} < ${preferences.minTrustScore}` };
  }
  if (profile.aprPct < preferences.minAprPct) {
    return { ok: false, reason: `APR ${profile.aprPct} % < ${preferences.minAprPct} %` };
  }
  if (profile.lockDays > preferences.maxLockDays) {
    return { ok: false, reason: `verrou ${profile.lockDays} j > ${preferences.maxLockDays} j` };
  }
  if (preferences.flexibleOnly && !profile.flexible) {
    return { ok: false, reason: 'retrait non flexible' };
  }
  return { ok: true };
}

/** Opportunités éligibles triées : confiance, risque, APR, identifiant. */
export function selectRealCapitalCandidates(params: {
  opportunities: Opportunity[];
  preferences: CapitalPreferences;
  now?: Date;
}): CapitalCandidate[] {
  const now = params.now ?? new Date();
  const out: CapitalCandidate[] = [];
  for (const opportunity of params.opportunities) {
    if (!opportunityMatchesPreferences(opportunity, params.preferences, now).ok) continue;
    const verification = opportunity.verification ?? buildVerification(opportunity, null, now);
    out.push({ opportunity, trustScore: verification.trustScore, scamRisk: verification.scamRisk });
  }
  return out.sort(
    (a, b) =>
      b.trustScore - a.trustScore ||
      a.scamRisk - b.scamRisk ||
      (b.opportunity.simulation?.aprPct ?? 0) - (a.opportunity.simulation?.aprPct ?? 0) ||
      a.opportunity.id.localeCompare(b.opportunity.id)
  );
}

export interface RealAllocation {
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

/**
 * Répartit une enveloppe réelle :
 * - réserve de sécurité non investie ;
 * - plafond par opportunité et plafond par ordre ;
 * - nombre de positions borné par le plan et les ordres restants du jour ;
 * - les opportunités déjà détenues ne sont pas renforcées.
 */
export function computeRealAllocations(params: {
  capitalUsdt: number;
  reservePct: number;
  maxPerOpportunityPct: number;
  maxPositions: number;
  maxPerOrderUsdt?: number;
  opportunities: Opportunity[];
  preferences: CapitalPreferences;
  existingExposure: Array<{ opportunityId: string; allocatedUsdt: number }>;
  now?: Date;
}): {
  allocations: RealAllocation[];
  reserveUsdt: number;
  investableUsdt: number;
  alreadyInvestedUsdt: number;
  unallocatedUsdt: number;
  notes: string[];
} {
  const now = params.now ?? new Date();
  const capital = Math.max(0, params.capitalUsdt);
  const reserveUsdt = r2(capital * (params.reservePct / 100));
  const investableUsdt = r2(capital - reserveUsdt);
  const capPerOpportunity = capital * (params.maxPerOpportunityPct / 100);
  const perOrderCap =
    typeof params.maxPerOrderUsdt === 'number' && Number.isFinite(params.maxPerOrderUsdt) && params.maxPerOrderUsdt > 0
      ? params.maxPerOrderUsdt
      : Number.POSITIVE_INFINITY;
  const hardPositions = Math.max(0, Math.min(REAL_CAPITAL_HARD_MAX_POSITIONS, Math.floor(params.maxPositions)));

  const exposureByOpp = new Map<string, number>();
  for (const row of params.existingExposure) {
    exposureByOpp.set(row.opportunityId, (exposureByOpp.get(row.opportunityId) ?? 0) + row.allocatedUsdt);
  }
  const alreadyInvestedUsdt = r2(Array.from(exposureByOpp.values()).reduce((acc, v) => acc + v, 0));
  const existingPositions = params.existingExposure.filter((e) => e.allocatedUsdt > 0);
  const slots = Math.max(0, hardPositions - existingPositions.length);
  let budget = r2(Math.max(0, investableUsdt - alreadyInvestedUsdt));

  const candidates = selectRealCapitalCandidates({
    opportunities: params.opportunities,
    preferences: params.preferences,
    now,
  });

  const allocations: RealAllocation[] = [];
  for (const candidate of candidates) {
    if (allocations.length >= slots) break;
    if (budget < MIN_REAL_ALLOCATION_USDT) break;
    const opp = candidate.opportunity;
    if ((exposureByOpp.get(opp.id) ?? 0) > 0) continue;
    const room = Math.min(capPerOpportunity, perOrderCap, budget);
    const amountUsdt = r2(room);
    if (amountUsdt < MIN_REAL_ALLOCATION_USDT) continue;
    allocations.push({
      opportunityId: opp.id,
      title: opp.title,
      platform: opp.protocolOrPlatform,
      category: opp.category,
      network: opp.network,
      symbol: opp.realExecution!.symbol,
      aprPct: opp.simulation!.aprPct,
      amountUsdt,
      trustScore: candidate.trustScore,
    });
    budget = r2(budget - amountUsdt);
  }

  const allocated = r2(allocations.reduce((acc, a) => acc + a.amountUsdt, 0));
  const unallocatedUsdt = r2(Math.max(0, investableUsdt - alreadyInvestedUsdt - allocated));
  const notes: string[] = [
    `Réserve non investie : ${params.reservePct} % (${reserveUsdt.toFixed(2)} USDT).`,
    `Plafond par opportunité : ${params.maxPerOpportunityPct} % du capital délégué${Number.isFinite(perOrderCap) ? `, plafond par ordre ${perOrderCap} USDT` : ''}.`,
    `${allocations.length} nouvelle(s) allocation(s) sur ${candidates.length} opportunité(s) éligible(s).`,
  ];
  if (unallocatedUsdt >= MIN_REAL_ALLOCATION_USDT) {
    notes.push(`Capital non investi : ${unallocatedUsdt.toFixed(2)} USDT (plafonds ou opportunités insuffisantes).`);
  }
  if (slots === 0) notes.push('Nombre maximal de positions du plan atteint.');
  return { allocations, reserveUsdt, investableUsdt, alreadyInvestedUsdt, unallocatedUsdt, notes };
}

/**
 * Contrôle continu d'une position : sortie si l'opportunité disparaît, si sa
 * confiance se dégrade, si son échéance passe ou si elle ne respecte plus les
 * préférences courantes de l'utilisateur.
 */
export function evaluateRealPositionExit(params: {
  position: RealCapitalPosition;
  opportunity: Opportunity | undefined;
  preferences: CapitalPreferences;
  now?: Date;
}): { shouldExit: boolean; reason: string | null } {
  const { position, opportunity, preferences } = params;
  const now = params.now ?? new Date();
  if (position.status !== 'OPEN') return { shouldExit: false, reason: null };
  if (!opportunity) {
    return { shouldExit: true, reason: 'Opportunité retirée du catalogue : sortie automatique.' };
  }
  const verification = opportunity.verification ?? buildVerification(opportunity, null, now);
  if (verification.verdict !== 'VERIFIED') {
    return {
      shouldExit: true,
      reason: `Confiance dégradée (${verification.verdict}) : sortie automatique.`,
    };
  }
  const deadlineMs = new Date(opportunity.deadlineUtc).getTime();
  if (!Number.isFinite(deadlineMs) || deadlineMs <= now.getTime()) {
    return { shouldExit: true, reason: 'Échéance de l’opportunité dépassée : sortie automatique.' };
  }
  const match = opportunityMatchesPreferences(opportunity, preferences, now);
  if (!match.ok) {
    return { shouldExit: true, reason: `Préférence ou validité modifiée (${match.reason}) : sortie et réallocation.` };
  }
  return { shouldExit: false, reason: null };
}

/** Met à jour le dernier prix connu d'une position ouverte. */
export function markRealPosition(
  position: RealCapitalPosition,
  price: number | null | undefined,
  now: Date = new Date()
): RealCapitalPosition {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return position;
  if (price === position.lastPrice) return position;
  return { ...position, lastPrice: price, lastPriceAtUtc: now.toISOString() };
}

/** Valeur de marché d'une position ouverte (quantité × dernier prix). */
export function realPositionMarketValueUsdt(position: RealCapitalPosition): number {
  if (position.status === 'CLOSED') {
    return r2(position.exitProceedsUsdt ?? 0);
  }
  return r2(position.quantity * position.lastPrice);
}

export function realPositionUnrealizedPnlUsdt(position: RealCapitalPosition): number {
  if (position.status !== 'OPEN' && position.status !== 'EXITING') return 0;
  return r2(realPositionMarketValueUsdt(position) - position.allocatedUsdt);
}

/** Seuil de perte : sortie si la baisse depuis le prix d'entrée atteint le seuil. */
export function realPositionStopLossTriggered(
  position: RealCapitalPosition,
  stopLossPct: number,
  price: number
): boolean {
  if (!(position.entryPrice > 0) || !(price > 0) || !(stopLossPct > 0)) return false;
  const dropPct = ((position.entryPrice - price) / position.entryPrice) * 100;
  return dropPct >= stopLossPct;
}

