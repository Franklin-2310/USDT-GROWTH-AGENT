import type { NetworkFeeParam } from '../src/types/domain.ts';
import { saveStore, store } from './store.ts';
import { SUPPORTED_NETWORKS } from './engines.ts';

/**
 * Paramètres de frais réseau versionnés.
 *
 * Les valeurs par défaut restent un barème de secours explicite. Une source
 * externe (fichier de configuration, flux partenaire ou route interne) peut
 * les remplacer sans redéploiement. Chaque intention de transfert conserve la
 * version, la source et l'horodatage du frais utilisé.
 */
export const DEFAULT_FEE_VERSION = '2026-12-20.1';

export function feeParamId(network: string, asset: string): string {
  return `${network}|${asset}`;
}

/** Crée les paramètres manquants sans écraser une version déjà publiée. */
export function ensureNetworkFeeParams(nowIso = new Date().toISOString()): void {
  let changed = false;
  for (const [network, spec] of Object.entries(SUPPORTED_NETWORKS)) {
    for (const asset of spec.assets) {
      const id = feeParamId(network, asset);
      if (store.networkFeeParams.some((p) => p.id === id)) continue;
      store.networkFeeParams.push({
        id,
        network,
        asset,
        estimatedFeeUsdt: spec.estimatedFeeUsdt,
        source: 'Barème interne versionné (secours)',
        sourceUrl: null,
        version: DEFAULT_FEE_VERSION,
        updatedAtUtc: nowIso,
        isFallback: true,
      });
      changed = true;
    }
  }
  if (changed) saveStore();
}

export function getNetworkFeeParam(network: string, asset: string): NetworkFeeParam {
  ensureNetworkFeeParams();
  const id = feeParamId(network, asset.toUpperCase());
  const found = store.networkFeeParams.find((p) => p.id === id);
  if (found) return found;
  const spec = SUPPORTED_NETWORKS[network];
  return {
    id,
    network,
    asset: asset.toUpperCase(),
    estimatedFeeUsdt: spec?.estimatedFeeUsdt ?? 0,
    source: 'Barème interne (réseau inconnu)',
    sourceUrl: null,
    version: DEFAULT_FEE_VERSION,
    updatedAtUtc: new Date().toISOString(),
    isFallback: true,
  };
}

export function listNetworkFeeParams(): NetworkFeeParam[] {
  ensureNetworkFeeParams();
  return store.networkFeeParams
    .slice()
    .sort((a, b) => a.network.localeCompare(b.network) || a.asset.localeCompare(b.asset));
}

export interface FeeParamUpdateInput {
  network: string;
  asset: string;
  estimatedFeeUsdt: number;
  source: string;
  sourceUrl?: string | null;
  version: string;
}

export function validateFeeParamUpdate(raw: unknown): { ok: true; value: FeeParamUpdateInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Corps JSON invalide.' };
  const input = raw as Record<string, unknown>;
  const network = typeof input.network === 'string' ? input.network.trim() : '';
  const spec = SUPPORTED_NETWORKS[network];
  if (!spec) return { ok: false, error: 'Réseau non supporté.' };
  const asset = typeof input.asset === 'string' ? input.asset.trim().toUpperCase() : '';
  if (!spec.assets.includes(asset)) return { ok: false, error: `Actif non supporté sur ${network}.` };
  const fee = Number(input.estimatedFeeUsdt);
  if (!Number.isFinite(fee) || fee < 0 || fee > 1000) {
    return { ok: false, error: 'Frais estimés invalides (0 à 1000 USDT).' };
  }
  const source = typeof input.source === 'string' ? input.source.trim() : '';
  if (source.length < 3 || source.length > 120) {
    return { ok: false, error: 'Source requise (3 à 120 caractères).' };
  }
  const sourceUrl =
    input.sourceUrl === undefined || input.sourceUrl === null || input.sourceUrl === ''
      ? null
      : typeof input.sourceUrl === 'string'
        ? input.sourceUrl.trim()
        : null;
  if (sourceUrl !== null && !/^https:\/\/[^\s]+$/i.test(sourceUrl)) {
    return { ok: false, error: 'sourceUrl doit être une URL https.' };
  }
  const version = typeof input.version === 'string' ? input.version.trim() : '';
  if (!version || version.length > 40) {
    return { ok: false, error: 'Version requise (40 caractères maximum).' };
  }
  return { ok: true, value: { network, asset, estimatedFeeUsdt: fee, source, sourceUrl, version } };
}

export function applyFeeParamUpdate(input: FeeParamUpdateInput, nowIso = new Date().toISOString()): NetworkFeeParam {
  ensureNetworkFeeParams(nowIso);
  const id = feeParamId(input.network, input.asset);
  const existing = store.networkFeeParams.find((p) => p.id === id);
  const next: NetworkFeeParam = {
    id,
    network: input.network,
    asset: input.asset,
    estimatedFeeUsdt: Number(input.estimatedFeeUsdt.toFixed(4)),
    source: input.source,
    sourceUrl: input.sourceUrl ?? null,
    version: input.version,
    updatedAtUtc: nowIso,
    isFallback: false,
  };
  if (existing) {
    Object.assign(existing, next);
    return existing;
  }
  store.networkFeeParams.push(next);
  return next;
}

/** Catalogue exposé à l'interface : règles du réseau + frais versionné. */
export function networkCatalogWithFees() {
  ensureNetworkFeeParams();
  const out: Record<
    string,
    {
      label: string;
      assets: string[];
      addressRegex: RegExp;
      memoRequiredAssets: string[];
      requiredConfirmations: number;
      fees: NetworkFeeParam[];
    }
  > = {};
  for (const [network, spec] of Object.entries(SUPPORTED_NETWORKS)) {
    out[network] = {
      label: spec.label,
      assets: spec.assets,
      addressRegex: spec.addressRegex,
      memoRequiredAssets: spec.memoRequiredAssets,
      requiredConfirmations: spec.requiredConfirmations,
      fees: spec.assets.map((asset) => getNetworkFeeParam(network, asset)),
    };
  }
  return out;
}
