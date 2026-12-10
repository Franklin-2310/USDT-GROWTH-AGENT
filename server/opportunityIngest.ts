import type { Opportunity } from '../src/types/domain.ts';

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
