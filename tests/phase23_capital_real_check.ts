/**
 * Phase 23 — capital réel délégué (agent).
 * Contrôle des drapeaux, des préférences, de la validation dynamique des
 * opportunités, de la répartition et des règles de sortie. Aucun serveur ni
 * ordre réel : le moteur pur est testé directement.
 */
import type { CapitalPreferences, Opportunity, RealCapitalPosition, TrustVerdict } from '../src/types/domain.ts';
import {
  computeRealAllocations,
  DEFAULT_CAPITAL_PREFERENCES,
  evaluateRealPositionExit,
  markRealPosition,
  opportunityMatchesPreferences,
  REAL_CAPITAL_PHRASES,
  realCapitalDisabledReason,
  realCapitalFlagEnabled,
  realPositionMarketValueUsdt,
  realPositionStopLossTriggered,
  realPositionUnrealizedPnlUsdt,
  selectRealCapitalCandidates,
  validateCapitalPreferences,
} from '../server/capitalAgent.ts';
import { validateRealExecution, ingestOpportunities } from '../server/opportunityIngest.ts';
import { PLAN_LIMITS } from '../server/plans.ts';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const now = new Date('2026-12-27T12:00:00.000Z');
const future = new Date(now.getTime() + 30 * 86400_000).toISOString();
const past = new Date(now.getTime() - 86400_000).toISOString();

function makeOpp(
  id: string,
  overrides: Partial<Opportunity> & { verdict?: string; trust?: number; apr?: number; lock?: number; flexible?: boolean } = {}
): Opportunity {
  const { verdict = 'VERIFIED', trust = 85, apr = 10, lock = 30, flexible = false, ...rest } = overrides;
  return {
    id,
    title: `Opportunité ${id}`,
    protocolOrPlatform: 'Plateforme Test',
    category: 'STAKING_PROMO',
    network: 'Arbitrum One',
    requiresDeposit: true,
    minDepositUsdt: 10,
    requiresKyc: false,
    excludedCountries: [],
    grossRewardUsdt: 20,
    estimatedNetworkFeeUsdt: 1,
    estimatedWithdrawFeeUsdt: 1,
    estimatedConversionCostUsdt: 0,
    netEstimatedUsdt: 18,
    effortMinutes: 10,
    effortLevel: 'LOW',
    deadlineUtc: future,
    withdrawalConditions: 'Retrait selon conditions.',
    fullConditions: 'Conditions complètes.',
    steps: ['Étape 1'],
    riskFlags: [],
    evidence: {
      id: `ev-${id}`,
      officialUrl: 'https://example.com/offre',
      sourceName: 'Source officielle',
      capturedAtUtc: past,
      excerpt: 'Extrait officiel.',
      version: 1,
      changeDetected: false,
      distributionProof: null,
    },
    isDemo: false,
    trustInputs: {
      market: {
        liquidityUsd: 500_000,
        liquidityLocked: true,
        liquidityChange5mPct: 0,
        volume24hUsd: 200_000,
        sourceName: 'DexScreener',
        sourceUrl: 'https://dexscreener.com/ethereum/0xabc',
      },
      contract: {
        chain: 'arbitrum',
        address: '0x1111111111111111111111111111111111111111',
        verified: true,
        mintable: false,
        blacklist: false,
        proxy: false,
        buyTaxPct: 0,
        sellTaxPct: 0,
        top10HoldersPct: 20,
        creatorAgeDays: 120,
        creatorPrevRugCount: 0,
      },
    },
    simulation: { aprPct: apr, payoutFrequency: 'DAILY', lockDays: lock, flexible, capitalProtected: true },
    realExecution: { venue: 'EXCHANGE_SPOT', symbol: 'ETH/USDT' },
    verification: {
      verdict: verdict as TrustVerdict,
      trustScore: trust,
      scamRisk: 10,
      verifiedAtUtc: now.toISOString(),
      rules: [],
      proofs: [],
      social: null,
    },
    ...rest,
  } as Opportunity;
}

function makePosition(overrides: Partial<RealCapitalPosition> = {}): RealCapitalPosition {
  return {
    id: 'rcpos-1',
    userId: 'u-1',
    agentId: 'rcap-1',
    opportunityId: 'opp-1',
    title: 'Opportunité opp-1',
    platform: 'Plateforme Test',
    category: 'STAKING_PROMO',
    network: 'Arbitrum One',
    symbol: 'ETH/USDT',
    connectionId: 'conn-1',
    provider: 'okx',
    allocatedUsdt: 60,
    quantity: 0.02,
    entryPrice: 3000,
    lastPrice: 3000,
    lastPriceAtUtc: now.toISOString(),
    status: 'OPEN',
    openedAtUtc: past,
    closedAtUtc: null,
    exitReason: null,
    exitProceedsUsdt: null,
    realizedPnlUsdt: null,
    openOrderId: 'o-1',
    closeOrderId: null,
    trustScoreAtEntry: 85,
    aprPct: 10,
    lastError: null,
    isSimulationOnly: false,
    ...overrides,
  };
}

// 1. Drapeaux et plans.
console.log('--- 1. Drapeaux et limites de plan ---');
check('drapeaux absents : capital réel désactivé', !realCapitalFlagEnabled({}));
check('un seul drapeau : désactivé', !realCapitalFlagEnabled({ REAL_CAPITAL_ENABLED: 'true' }) && !realCapitalFlagEnabled({ REAL_TRADING_ENABLED: 'true' }));
check('valeurs non booléennes refusées', !realCapitalFlagEnabled({ REAL_CAPITAL_ENABLED: '1', REAL_TRADING_ENABLED: 'yes' }));
check('deux drapeaux exacts : activé', realCapitalFlagEnabled({ REAL_CAPITAL_ENABLED: 'true', REAL_TRADING_ENABLED: 'true' }));
check('raison explicite si désactivé', realCapitalDisabledReason({}).includes('REAL_CAPITAL_ENABLED=true'));
check('Free : aucun capital réel', PLAN_LIMITS.FREE.realCapitalMaxUsdt === 0 && PLAN_LIMITS.FREE.realCapitalMaxPositions === 0);
check('Pro : 200 USDT, 3 positions', PLAN_LIMITS.PRO.realCapitalMaxUsdt === 200 && PLAN_LIMITS.PRO.realCapitalMaxPositions === 3);
check('VIP : 500 USDT, 10 positions', PLAN_LIMITS.VIP.realCapitalMaxUsdt === 500 && PLAN_LIMITS.VIP.realCapitalMaxPositions === 10);
check('phrase de délégation présente', REAL_CAPITAL_PHRASES.start === 'DELEGUER MON CAPITAL REEL');

// 2. Préférences.
console.log('--- 2. Préférences ---');
const defaults = validateCapitalPreferences({});
check('préférences par défaut valides', defaults.ok && defaults.value.minTrustScore === 70 && defaults.value.categories.length === 0 && defaults.value.autoRebalance === true);
check('confiance hors bornes refusée', !validateCapitalPreferences({ minTrustScore: 101 }).ok);
check('catégorie inconnue refusée', !validateCapitalPreferences({ categories: ['INCONNUE'] }).ok);
const fullPrefs = validateCapitalPreferences({
  categories: ['STAKING_PROMO', 'LEARN_EARN', 'STAKING_PROMO'],
  networks: [' Arbitrum One ', 'arbitrum one', 'Base'],
  excludedPlatforms: ['Binance'],
  minTrustScore: 80,
  minAprPct: 5,
  maxLockDays: 90,
  flexibleOnly: true,
  autoRebalance: false,
});
check(
  'préférences complètes normalisées',
  fullPrefs.ok && fullPrefs.value.categories.length === 2 && fullPrefs.value.networks.length === 2 && fullPrefs.value.minTrustScore === 80 && fullPrefs.value.flexibleOnly === true && fullPrefs.value.autoRebalance === false
);
check('maxLockDays entier exigé', !validateCapitalPreferences({ maxLockDays: 12.5 }).ok);
check('booléen invalide refusé', !validateCapitalPreferences({ autoRebalance: 'oui' }).ok);

// 3. Validation dynamique des opportunités.
console.log('--- 3. Validité et préférences ---');
const prefs: CapitalPreferences = { ...DEFAULT_CAPITAL_PREFERENCES, minTrustScore: 70 };
check('opportunité vérifiée acceptée', opportunityMatchesPreferences(makeOpp('opp-1'), prefs, now).ok);
check('verdict non vérifié refusé', !opportunityMatchesPreferences(makeOpp('opp-2', { verdict: 'SUSPICIOUS' }), prefs, now).ok);
check('échéance passée refusée', !opportunityMatchesPreferences(makeOpp('opp-3', { deadlineUtc: past }), prefs, now).ok);
const noRoute = makeOpp('opp-4');
delete noRoute.realExecution;
check('sans route réelle refusée', !opportunityMatchesPreferences(noRoute, prefs, now).ok);
check('confiance insuffisante refusée', !opportunityMatchesPreferences(makeOpp('opp-5', { trust: 60 }), prefs, now).ok);
const strict = { ...prefs, minAprPct: 12 };
check('APR minimal refusé si trop bas', !opportunityMatchesPreferences(makeOpp('opp-6', { apr: 8 }), strict, now).ok);
const shortLock = { ...prefs, maxLockDays: 15 };
check('verrou maximal refusé si trop long', !opportunityMatchesPreferences(makeOpp('opp-7', { lock: 30 }), shortLock, now).ok);
const flexPrefs = { ...prefs, flexibleOnly: true };
check('flexible uniquement refusé si bloqué', !opportunityMatchesPreferences(makeOpp('opp-8', { flexible: false }), flexPrefs, now).ok);
check('flexible uniquement accepté si flexible', opportunityMatchesPreferences(makeOpp('opp-9', { flexible: true, lock: 0 }), flexPrefs, now).ok);
const catPrefs = { ...prefs, categories: ['AIRDROP' as const] };
check('catégorie hors préférences refusée', !opportunityMatchesPreferences(makeOpp('opp-10'), catPrefs, now).ok);
const platformPrefs = { ...prefs, excludedPlatforms: ['plateforme test'] };
check('plateforme exclue refusée (insensible à la casse)', !opportunityMatchesPreferences(makeOpp('opp-11'), platformPrefs, now).ok);
const networkPrefs = { ...prefs, networks: ['Base'] };
check('réseau hors préférences refusé', !opportunityMatchesPreferences(makeOpp('opp-12'), networkPrefs, now).ok);

// 4. Tri des candidats.
console.log('--- 4. Sélection et tri ---');
const list = [
  makeOpp('opp-b', { trust: 80, apr: 15 }),
  makeOpp('opp-a', { trust: 90, apr: 8 }),
  makeOpp('opp-c', { trust: 90, apr: 8 }),
  makeOpp('opp-bad', { verdict: 'FAKE', trust: 99 }),
];
const selected = selectRealCapitalCandidates({ opportunities: list, preferences: prefs, now });
check('candidats filtrés (3)', selected.length === 3, `n=${selected.length}`);
check('tri par confiance puis identifiant', selected[0].opportunity.id === 'opp-a' && selected[1].opportunity.id === 'opp-c' && selected[2].opportunity.id === 'opp-b');

// 5. Répartition.
console.log('--- 5. Répartition du capital réel ---');
const baseAlloc = {
  capitalUsdt: 200,
  reservePct: 10,
  maxPerOpportunityPct: 30,
  maxPositions: 3,
  opportunities: [makeOpp('opp-1', { trust: 90, apr: 12 }), makeOpp('opp-2', { trust: 85, apr: 10 }), makeOpp('opp-3', { trust: 80, apr: 8 }), makeOpp('opp-4', { trust: 70, apr: 5 })],
  preferences: prefs,
  existingExposure: [],
  now,
};
const cappedOrder = computeRealAllocations({ ...baseAlloc, maxPerOrderUsdt: 50 });
check('plafond par ordre respecté', cappedOrder.allocations.length === 3 && cappedOrder.allocations.every((a) => a.amountUsdt === 50), JSON.stringify(cappedOrder.allocations.map((a) => a.amountUsdt)));
check('réserve 10 % = 20 USDT', cappedOrder.reserveUsdt === 20 && cappedOrder.investableUsdt === 180);
check('total réparti = 150, non investi = 30', cappedOrder.allocations.reduce((acc, a) => acc + a.amountUsdt, 0) === 150 && cappedOrder.unallocatedUsdt === 30);
const noOrderCap = computeRealAllocations({ ...baseAlloc });
check('plafond par opportunité 30 % = 60 USDT', noOrderCap.allocations.length === 3 && noOrderCap.allocations.every((a) => a.amountUsdt === 60));
check('capital investi complet (180)', noOrderCap.unallocatedUsdt === 0);
const withExisting = computeRealAllocations({
  ...baseAlloc,
  existingExposure: [{ opportunityId: 'opp-1', allocatedUsdt: 60 }],
});
check('opportunité déjà détenue non renforcée', withExisting.allocations.every((a) => a.opportunityId !== 'opp-1') && withExisting.allocations.length === 2);
check('budget restant après exposition existante', withExisting.allocations.every((a) => a.amountUsdt === 60) && withExisting.unallocatedUsdt === 0);
const noSlots = computeRealAllocations({ ...baseAlloc, maxPositions: 0 });
check('aucune position autorisée : zéro allocation', noSlots.allocations.length === 0);
const tiny = computeRealAllocations({ ...baseAlloc, capitalUsdt: 1, reservePct: 90, maxPerOpportunityPct: 100, maxPositions: 3 });
check('capital sous le minimum : zéro allocation', tiny.allocations.length === 0);

// 6. Sorties dynamiques.
console.log('--- 6. Contrôles de sortie ---');
const pos = makePosition();
check('position conforme conservée', !evaluateRealPositionExit({ position: pos, opportunity: makeOpp('opp-1'), preferences: prefs, now }).shouldExit);
const missing = evaluateRealPositionExit({ position: pos, opportunity: undefined, preferences: prefs, now });
check('opportunité retirée : sortie', missing.shouldExit && Boolean(missing.reason?.includes('retirée')));
const degraded = evaluateRealPositionExit({ position: pos, opportunity: makeOpp('opp-1', { verdict: 'FAKE' }), preferences: prefs, now });
check('confiance dégradée : sortie', degraded.shouldExit && Boolean(degraded.reason?.includes('Confiance')));
const expired = evaluateRealPositionExit({ position: pos, opportunity: makeOpp('opp-1', { deadlineUtc: past }), preferences: prefs, now });
check('échéance dépassée : sortie', expired.shouldExit);
const prefChanged = evaluateRealPositionExit({ position: pos, opportunity: makeOpp('opp-1', { apr: 8 }), preferences: { ...prefs, minAprPct: 12 }, now });
check('préférence modifiée : sortie et réallocation', prefChanged.shouldExit && Boolean(prefChanged.reason?.includes('Préférence')));
const closed = evaluateRealPositionExit({ position: makePosition({ status: 'CLOSED' }), opportunity: undefined, preferences: prefs, now });
check('position déjà fermée : aucune sortie', !closed.shouldExit);

// 7. Valorisation et seuil de perte.
console.log('--- 7. Valorisation et seuil de perte ---');
const marked = markRealPosition(pos, 3300, now);
check('dernier prix mis à jour', marked.lastPrice === 3300);
check('prix invalide ignoré', markRealPosition(pos, -5, now).lastPrice === 3000);
check('valeur de marché = quantité × prix', realPositionMarketValueUsdt(marked) === 66);
check('PnL latent = +6 USDT', realPositionUnrealizedPnlUsdt(marked) === 6);
check('position fermée : valeur = produit de sortie', realPositionMarketValueUsdt(makePosition({ status: 'CLOSED', exitProceedsUsdt: 55, realizedPnlUsdt: -5 })) === 55 && realPositionUnrealizedPnlUsdt(makePosition({ status: 'CLOSED', exitProceedsUsdt: 55 })) === 0);
check('seuil de perte atteint à -10 %', realPositionStopLossTriggered(pos, 10, 2700));
check('seuil de perte non atteint à -9 %', !realPositionStopLossTriggered(pos, 10, 2730));

// 8. Ingestion de la route réelle.
console.log('--- 8. Ingestion ---');
check('route réelle valide normalisée', (() => {
  const r = validateRealExecution({ venue: 'EXCHANGE_SPOT', symbol: ' eth/usdt ' });
  return r.ok && r.value?.symbol === 'ETH/USDT';
})());
check('venue inconnue refusée', !validateRealExecution({ venue: 'EVM_TRANSFER', symbol: 'ETH/USDT' }).ok);
check('symbole invalide refusé', !validateRealExecution({ venue: 'EXCHANGE_SPOT', symbol: 'ETHUSDT' }).ok);
check('route absente : opportunité simulée seulement', validateRealExecution(undefined).ok);
const target: Opportunity[] = [];
const ingest = ingestOpportunities(target, {
  opportunities: [
    {
      id: 'opp-ingest-1',
      title: 'Staking vérifié',
      protocolOrPlatform: 'Test Platform',
      category: 'STAKING_PROMO',
      network: 'Arbitrum One',
      deadlineUtc: future,
      evidence: {
        sourceName: 'Blog officiel',
        officialUrl: 'https://example.com/campagne',
        capturedAtUtc: past,
        excerpt: 'Extrait officiel daté avec toutes les conditions.',
      },
      simulation: { aprPct: 9, payoutFrequency: 'DAILY', lockDays: 0, flexible: true, capitalProtected: true },
      realExecution: { venue: 'EXCHANGE_SPOT', symbol: 'eth/usdt' },
    },
  ],
});
check('ingestion conserve la route réelle', ingest.inserted === 1 && target[0]?.realExecution?.symbol === 'ETH/USDT');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('Échecs :', failures.join(' | '));
  process.exit(1);
}
