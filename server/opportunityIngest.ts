import type {
  Opportunity,
  OpportunityRealExecution,
  OpportunitySimulationProfile,
  OpportunityTrustInputs,
} from '../src/types/domain.ts';

/**
 * Ingestion d'opportunités vérifiées (import manuel, flux partenaire, scraping
 * contrôlé). Chaque entrée doit porter une preuve source : sans URL https
 * officielle et horodatage de capture, elle est rejetée. Rien n'est publié en
 * « DEMO » par cette voie : l'import est par définition réel.
 */

const CATEGORIES: Opportunity['category'][] = [
  'LEARN_EARN',
  'AIRDROP',
  'BOUNTY',
  'QUEST',
  'STAKING_PROMO',
  'EXCHANGE_EVENT',
];
const EFFORT_LEVELS: Opportunity['effortLevel'][] = ['LOW', 'MEDIUM', 'HIGH'];
const MAX_ITEMS = 50;

export interface IngestResult {
  inserted: number;
  updated: number;
  rejected: Array<{ index: number; id: string | null; reason: string }>;
  accepted: Opportunity[];
}

function str(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function isoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function boundedNumber(value: unknown, min: number, max: number): { ok: boolean; value?: number } {
  if (value === undefined || value === null) return { ok: true };
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return { ok: false };
  return { ok: true, value };
}

function optionalBool(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') return `${field} doit être un booléen`;
  return null;
}

/** Valide les faits optionnels utilisés par les règles de confiance (phase 9). */
/** Valide le profil de rendement utilisé par la simulation (phase 10). */
export function validateSimulationProfile(
  raw: unknown
): { ok: true; value: OpportunitySimulationProfile | undefined } | { ok: false; reason: string } {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'simulation doit être un objet' };
  const input = raw as Record<string, unknown>;
  if (typeof input.aprPct !== 'number' || !Number.isFinite(input.aprPct) || input.aprPct <= 0 || input.aprPct > 300) {
    return { ok: false, reason: 'simulation.aprPct requis, entre 0 exclu et 300 inclus' };
  }
  const frequencies: Array<OpportunitySimulationProfile['payoutFrequency']> = ['DAILY', 'MONTHLY', 'AT_MATURITY'];
  const payoutFrequency = frequencies.includes(input.payoutFrequency as OpportunitySimulationProfile['payoutFrequency'])
    ? (input.payoutFrequency as OpportunitySimulationProfile['payoutFrequency'])
    : input.payoutFrequency === undefined || input.payoutFrequency === null
      ? 'DAILY'
      : null;
  if (!payoutFrequency) {
    return { ok: false, reason: `simulation.payoutFrequency invalide (${frequencies.join(', ')})` };
  }
  let lockDays = 0;
  if (input.lockDays !== undefined && input.lockDays !== null) {
    if (typeof input.lockDays !== 'number' || !Number.isFinite(input.lockDays) || input.lockDays < 0 || input.lockDays > 3650) {
      return { ok: false, reason: 'simulation.lockDays invalide (0 à 3650)' };
    }
    lockDays = Math.round(input.lockDays);
  }
  const flexible = input.flexible === undefined || input.flexible === null ? lockDays === 0 : input.flexible;
  if (typeof flexible !== 'boolean') return { ok: false, reason: 'simulation.flexible doit être un booléen' };
  const capitalProtected = input.capitalProtected === undefined || input.capitalProtected === null ? false : input.capitalProtected;
  if (typeof capitalProtected !== 'boolean') return { ok: false, reason: 'simulation.capitalProtected doit être un booléen' };
  return {
    ok: true,
    value: {
      aprPct: Math.round(input.aprPct * 100) / 100,
      payoutFrequency,
      lockDays,
      flexible,
      capitalProtected,
    },
  };
}

/** Valide la route d'exécution réelle (phase 23). Absente = opportunité simulée seulement. */
export function validateRealExecution(
  raw: unknown
): { ok: true; value: OpportunityRealExecution | undefined } | { ok: false; reason: string } {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'realExecution doit être un objet' };
  const input = raw as Record<string, unknown>;
  if (input.venue !== 'EXCHANGE_SPOT') {
    return { ok: false, reason: 'realExecution.venue doit valoir EXCHANGE_SPOT' };
  }
  const symbol = typeof input.symbol === 'string' ? input.symbol.trim().toUpperCase() : '';
  if (!/^[A-Z0-9]{2,12}\/[A-Z0-9]{2,12}$/.test(symbol)) {
    return { ok: false, reason: 'realExecution.symbol invalide (format BASE/QUOTE attendu)' };
  }
  return { ok: true, value: { venue: 'EXCHANGE_SPOT', symbol } };
}

export function validateTrustInputs(
  raw: unknown
): { ok: true; value: OpportunityTrustInputs | undefined } | { ok: false; reason: string } {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'trustInputs doit être un objet' };
  const input = raw as Record<string, unknown>;
  const result: OpportunityTrustInputs = {};

  if (input.socialQuery !== undefined && input.socialQuery !== null) {
    const query = str(input.socialQuery, 80);
    if (!query || query.length < 3) return { ok: false, reason: 'trustInputs.socialQuery invalide (3 caractères minimum)' };
    result.socialQuery = query;
  }

  if (input.market !== undefined && input.market !== null) {
    if (typeof input.market !== 'object' || Array.isArray(input.market)) {
      return { ok: false, reason: 'trustInputs.market doit être un objet' };
    }
    const m = input.market as Record<string, unknown>;
    const market: NonNullable<OpportunityTrustInputs['market']> = {};
    const checks: Array<[string, number, number]> = [
      ['liquidityUsd', 0, 1e13],
      ['liquidityChange5mPct', -100, 100000],
      ['volume24hUsd', 0, 1e15],
    ];
    for (const [key, min, max] of checks) {
      const check = boundedNumber(m[key], min, max);
      if (!check.ok) return { ok: false, reason: `trustInputs.market.${key} invalide` };
      if (check.value !== undefined) (market as Record<string, unknown>)[key] = check.value;
    }
    for (const key of ['liquidityLocked'] as const) {
      const bad = optionalBool(m[key], `trustInputs.market.${key}`);
      if (bad) return { ok: false, reason: bad };
      if (typeof m[key] === 'boolean') market[key] = m[key] as boolean;
    }
    const sourceName = str(m.sourceName, 80);
    if (sourceName) market.sourceName = sourceName;
    const sourceUrl = str(m.sourceUrl, 400);
    if (sourceUrl && !/^https:\/\/[^\s]+$/i.test(sourceUrl)) {
      return { ok: false, reason: 'trustInputs.market.sourceUrl doit être une URL https' };
    }
    if (sourceUrl) market.sourceUrl = sourceUrl;
    result.market = market;
  }

  if (input.contract !== undefined && input.contract !== null) {
    if (typeof input.contract !== 'object' || Array.isArray(input.contract)) {
      return { ok: false, reason: 'trustInputs.contract doit être un objet' };
    }
    const c = input.contract as Record<string, unknown>;
    const contract: NonNullable<OpportunityTrustInputs['contract']> = {};
    const chain = str(c.chain, 40);
    if (chain) contract.chain = chain;
    const address = str(c.address, 120);
    if (address) {
      if (!/^[a-zA-Z0-9:_-]{6,120}$/.test(address)) return { ok: false, reason: 'trustInputs.contract.address invalide' };
      contract.address = address;
    }
    for (const key of ['verified', 'mintable', 'blacklist', 'proxy'] as const) {
      const bad = optionalBool(c[key], `trustInputs.contract.${key}`);
      if (bad) return { ok: false, reason: bad };
      if (typeof c[key] === 'boolean') contract[key] = c[key] as boolean;
    }
    const numChecks: Array<[string, number, number]> = [
      ['buyTaxPct', 0, 100],
      ['sellTaxPct', 0, 100],
      ['top10HoldersPct', 0, 100],
      ['creatorAgeDays', 0, 100000],
      ['creatorPrevRugCount', 0, 10000],
    ];
    for (const [key, min, max] of numChecks) {
      const check = boundedNumber(c[key], min, max);
      if (!check.ok) return { ok: false, reason: `trustInputs.contract.${key} invalide` };
      if (check.value !== undefined) (contract as Record<string, unknown>)[key] = check.value;
    }
    result.contract = contract;
  }

  return { ok: true, value: Object.keys(result).length > 0 ? result : undefined };
}

export function validateOpportunityInput(raw: unknown): { ok: true; value: Opportunity } | { ok: false; reason: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'entrée non-objet' };
  const input = raw as Record<string, unknown>;

  const id = str(input.id, 64);
  if (!id || !/^[a-zA-Z0-9._:-]+$/.test(id)) return { ok: false, reason: 'id invalide (alphanumérique, . _ : - ; 64 max)' };

  const title = str(input.title, 140);
  if (!title) return { ok: false, reason: 'titre manquant' };

  const platform = str(input.protocolOrPlatform, 80);
  if (!platform) return { ok: false, reason: 'plateforme manquante' };

  const category = CATEGORIES.includes(input.category as Opportunity['category'])
    ? (input.category as Opportunity['category'])
    : null;
  if (!category) return { ok: false, reason: `catégorie invalide (${CATEGORIES.join(', ')})` };

  const network = str(input.network, 40);
  if (!network) return { ok: false, reason: 'réseau manquant' };

  const effortLevel = EFFORT_LEVELS.includes(input.effortLevel as Opportunity['effortLevel'])
    ? (input.effortLevel as Opportunity['effortLevel'])
    : 'LOW';

  const deadlineUtc = isoDate(input.deadlineUtc);
  if (!deadlineUtc) return { ok: false, reason: 'deadlineUtc invalide (ISO 8601 attendu)' };

  const evidenceInput = (input.evidence ?? {}) as Record<string, unknown>;
  const sourceName = str(evidenceInput.sourceName, 80);
  const officialUrl = str(evidenceInput.officialUrl, 400);
  const capturedAtUtc = isoDate(evidenceInput.capturedAtUtc);
  const excerpt = str(evidenceInput.excerpt, 500);

  if (!sourceName) return { ok: false, reason: 'evidence.sourceName manquant' };
  if (!officialUrl || !/^https:\/\/[^\s]+$/i.test(officialUrl)) return { ok: false, reason: 'evidence.officialUrl doit être une URL https' };
  if (!capturedAtUtc) return { ok: false, reason: 'evidence.capturedAtUtc invalide (ISO 8601 attendu)' };
  if (!excerpt) return { ok: false, reason: 'evidence.excerpt manquant (extrait sourcé)' };

  const grossRewardUsdt = num(input.grossRewardUsdt);
  const estimatedNetworkFeeUsdt = num(input.estimatedNetworkFeeUsdt);
  const estimatedWithdrawFeeUsdt = num(input.estimatedWithdrawFeeUsdt);
  const estimatedConversionCostUsdt = num(input.estimatedConversionCostUsdt);
  const netComputed =
    grossRewardUsdt - estimatedNetworkFeeUsdt - estimatedWithdrawFeeUsdt - estimatedConversionCostUsdt;

  const trust = validateTrustInputs(input.trustInputs);
  if (!trust.ok) return { ok: false, reason: trust.reason };
  const simulation = validateSimulationProfile(input.simulation);
  if (!simulation.ok) return { ok: false, reason: simulation.reason };
  const realExecution = validateRealExecution(input.realExecution);
  if (!realExecution.ok) return { ok: false, reason: realExecution.reason };

  const steps = Array.isArray(input.steps)
    ? input.steps.map((step) => str(step, 200)).filter((step): step is string => Boolean(step)).slice(0, 12)
    : [];
  const riskFlags = Array.isArray(input.riskFlags)
    ? input.riskFlags.map((flag) => str(flag, 120)).filter((flag): flag is string => Boolean(flag)).slice(0, 12)
    : [];
  const excludedCountries = Array.isArray(input.excludedCountries)
    ? input.excludedCountries
        .map((code) => str(code, 12))
        .filter((code): code is string => Boolean(code))
        .map((code) => code.toUpperCase())
        .slice(0, 60)
    : [];

  return {
    ok: true,
    value: {
      id,
      title,
      protocolOrPlatform: platform,
      category,
      network,
      requiresDeposit: Boolean(input.requiresDeposit),
      minDepositUsdt: num(input.minDepositUsdt),
      requiresKyc: Boolean(input.requiresKyc),
      excludedCountries,
      grossRewardUsdt,
      estimatedNetworkFeeUsdt,
      estimatedWithdrawFeeUsdt,
      estimatedConversionCostUsdt,
      netEstimatedUsdt: Number(netComputed.toFixed(4)),
      effortMinutes: Math.round(num(input.effortMinutes)),
      effortLevel,
      deadlineUtc,
      withdrawalConditions: str(input.withdrawalConditions, 400) ?? 'Conditions de retrait non précisées par la source.',
      fullConditions: str(input.fullConditions, 2000) ?? excerpt,
      steps,
      riskFlags,
      evidence: {
        id: `ev-${id}`,
        officialUrl,
        sourceName,
        capturedAtUtc,
        excerpt,
        version: 1,
        changeDetected: false,
        distributionProof: str(evidenceInput.distributionProof, 400) ?? null,
      },
      isDemo: false,
      ...(trust.value ? { trustInputs: trust.value } : {}),
      ...(simulation.value ? { simulation: simulation.value } : {}),
      ...(realExecution.value ? { realExecution: realExecution.value } : {}),
    },
  };
}

/** Valide puis applique un upsert par `id` dans le tableau fourni (mutation en place). */
export function ingestOpportunities(target: Opportunity[], payload: unknown): IngestResult {
  const result: IngestResult = { inserted: 0, updated: 0, rejected: [], accepted: [] };

  const items = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as Record<string, unknown>).opportunities)
      ? ((payload as Record<string, unknown>).opportunities as unknown[])
      : null;

  if (!items) {
    result.rejected.push({ index: -1, id: null, reason: 'corps attendu : { opportunities: [...] } ou tableau' });
    return result;
  }

  if (items.length > MAX_ITEMS) {
    result.rejected.push({ index: -1, id: null, reason: `trop d'entrées (${items.length} > ${MAX_ITEMS})` });
    return result;
  }

  const seen = new Set<string>();
  items.forEach((item, index) => {
    const parsed = validateOpportunityInput(item);
    if (!parsed.ok) {
      result.rejected.push({
        index,
        id: (item as { id?: string } | null)?.id ?? null,
        reason: parsed.reason,
      });
      return;
    }
    if (seen.has(parsed.value.id)) {
      result.rejected.push({ index, id: parsed.value.id, reason: 'id dupliqué dans la requête' });
      return;
    }
    seen.add(parsed.value.id);

    const existingIndex = target.findIndex((o) => o.id === parsed.value.id);
    if (existingIndex >= 0) {
      // On conserve les annotations utilisateur (suivi/ignoré) : elles vivent
      // dans userActions, pas dans l'objet opportunité.
      target[existingIndex] = { ...target[existingIndex], ...parsed.value };
      result.updated += 1;
    } else {
      target.push(parsed.value);
      result.inserted += 1;
    }
    result.accepted.push(parsed.value);
  });

  return result;
}
