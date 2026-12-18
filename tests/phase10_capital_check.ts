import assert from 'node:assert/strict';
import type { Opportunity, SimulatedPosition } from '../src/types/domain.ts';
import { validateOpportunityInput } from '../server/opportunityIngest.ts';
import { buildVerification } from '../server/trust.ts';
import {
  accruePosition,
  applyShockGuardrail,
  checkTrustGuardrail,
  computeCapitalProjection,
  previewPosition,
  summarizePositions,
  validateCapitalPlanInput,
} from '../server/capitalSim.ts';

const NOW = new Date('2026-12-18T12:00:00.000Z');
let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function daysFromNow(days: number): string {
  return new Date(NOW.getTime() + days * 86400_000).toISOString();
}

function makeOpportunity(id: string, aprPct = 10, extra: Record<string, unknown> = {}): Opportunity {
  const raw: Record<string, unknown> = {
    id,
    title: `Opportunité ${id}`,
    protocolOrPlatform: 'Test Platform',
    category: 'STAKING_PROMO',
    network: 'Ethereum',
    requiresDeposit: false,
    minDepositUsdt: 0,
    requiresKyc: false,
    excludedCountries: ['US'],
    grossRewardUsdt: 20,
    estimatedNetworkFeeUsdt: 1,
    estimatedWithdrawFeeUsdt: 1,
    estimatedConversionCostUsdt: 0,
    effortMinutes: 5,
    effortLevel: 'LOW',
    deadlineUtc: daysFromNow(30),
    withdrawalConditions: 'Retrait à tout moment.',
    fullConditions: 'Campagne officielle avec conditions écrites.',
    steps: ['Créer un compte', 'Valider la tâche'],
    riskFlags: [],
    evidence: {
      sourceName: 'Blog officiel',
      officialUrl: 'https://example.com/campagne',
      capturedAtUtc: daysFromNow(-1),
      excerpt: 'Extrait officiel daté avec toutes les conditions.',
      distributionProof: 'tx: 0xabc123',
    },
    trustInputs: {
      market: {
        liquidityUsd: 500000,
        liquidityLocked: true,
        liquidityChange5mPct: 0,
        volume24hUsd: 200000,
        sourceName: 'DexScreener',
        sourceUrl: 'https://dexscreener.com/ethereum/0xabc',
      },
      contract: {
        chain: 'ethereum',
        address: '0x1234567890abcdef1234567890abcdef12345678',
        verified: true,
        mintable: false,
        blacklist: false,
        proxy: false,
        buyTaxPct: 1,
        sellTaxPct: 1,
        top10HoldersPct: 20,
        creatorAgeDays: 90,
        creatorPrevRugCount: 0,
      },
    },
    simulation: { aprPct, payoutFrequency: 'DAILY', lockDays: 0, flexible: true, capitalProtected: false },
    ...extra,
  };
  const parsed = validateOpportunityInput(raw);
  assert.equal(parsed.ok, true, parsed.ok ? '' : `validation refusée : ${parsed.reason}`);
  const opp = parsed.value;
  opp.verification = buildVerification(opp, null, NOW);
  return opp;
}

console.log('--- 1. Validation des paramètres du plan ---');
const validPlan = validateCapitalPlanInput({
  initialCapitalUsdt: 1000,
  targetMonthlyIncomeUsdt: 5,
  horizonMonths: 12,
  reservePct: 15,
  maxPerOpportunityPct: 30,
  stopLossPct: 10,
});
check('plan valide accepté', validPlan.ok);
check('capital 0 refusé', !validateCapitalPlanInput({ initialCapitalUsdt: 0, targetMonthlyIncomeUsdt: 5 }).ok);
check('cible négative refusée', !validateCapitalPlanInput({ initialCapitalUsdt: 100, targetMonthlyIncomeUsdt: -1 }).ok);
check('réserve > 90 refusée', !validateCapitalPlanInput({ initialCapitalUsdt: 100, targetMonthlyIncomeUsdt: 1, reservePct: 95 }).ok);
check('seuil de perte 0 refusé', !validateCapitalPlanInput({ initialCapitalUsdt: 100, targetMonthlyIncomeUsdt: 1, stopLossPct: 0 }).ok);
const defaults = validateCapitalPlanInput({ initialCapitalUsdt: 100, targetMonthlyIncomeUsdt: 1 });
check(
  'valeurs par défaut appliquées',
  defaults.ok && defaults.value.reservePct === 15 && defaults.value.maxPerOpportunityPct === 30 && defaults.value.stopLossPct === 10 && defaults.value.horizonMonths === 12
);

console.log('--- 2. Profil de rendement à l’ingestion ---');
const badApr = validateOpportunityInput({
  ...(makeOpportunity('tmp-bad-apr') as unknown as Record<string, unknown>),
  id: 'tmp-bad-apr',
  simulation: { aprPct: 0 },
});
check('APR nulle refusée', !badApr.ok);
const badFreq = validateOpportunityInput({
  ...(makeOpportunity('tmp-bad-freq') as unknown as Record<string, unknown>),
  id: 'tmp-bad-freq',
  simulation: { aprPct: 5, payoutFrequency: 'HOURLY' },
});
check('fréquence inconnue refusée', !badFreq.ok);
const goodSim = makeOpportunity('opp-good-sim');
check('profil de rendement conservé', goodSim.simulation?.aprPct === 10 && goodSim.simulation?.flexible === true);

console.log('--- 3. Projection sans opportunité éligible ---');
const planBase = { initialCapitalUsdt: 1000, targetMonthlyIncomeUsdt: 10, reservePct: 15, maxPerOpportunityPct: 30 };
const emptyProjection = computeCapitalProjection({ plan: planBase, opportunities: [], now: NOW });
check('aucune allocation sans opportunité', emptyProjection.allocations.length === 0);
check('réserve = 15 % du capital', emptyProjection.reserveUsdt === 150, `réserve=${emptyProjection.reserveUsdt}`);
check('statut NOT_FUNDABLE', emptyProjection.status === 'NOT_FUNDABLE');
check('capital requis null', emptyProjection.requiredCapitalUsdt === null);
check('note sur le capital non alloué', emptyProjection.notes.some((n) => n.includes('non alloué')));

console.log('--- 4. Répartition équilibrée sur trois opportunités ---');
const opp12 = makeOpportunity('opp-12', 12);
const opp8 = makeOpportunity('opp-8', 8);
const opp6 = makeOpportunity('opp-6', 6);
const projection = computeCapitalProjection({ plan: planBase, opportunities: [opp12, opp8, opp6], now: NOW });
check('trois positions simulées', projection.allocations.length === 3, `n=${projection.allocations.length}`);
check(
  'plafond de 30 % respecté par opportunité',
  projection.allocations.every((a) => a.amountUsdt <= 300.001),
  projection.allocations.map((a) => a.amountUsdt).join(',')
);
check(
  'montants 300 + 300 + 250',
  projection.allocations.map((a) => a.amountUsdt).join(',') === '300,300,250',
  projection.allocations.map((a) => a.amountUsdt).join(',')
);
check('capital total cohérent (réserve + alloué + non alloué)', Math.abs(projection.reserveUsdt + projection.allocations.reduce((s, a) => s + a.amountUsdt, 0) + projection.unallocatedUsdt - 1000) < 0.01);
check('revenu mensuel attendu = 6,25 USDT', projection.expectedMonthlyIncomeUsdt === 6.25, `attendu=${projection.expectedMonthlyIncomeUsdt}`);
check('rendement pondéré = 8,82 %', projection.weightedAprPct === 8.82, `pondéré=${projection.weightedAprPct}`);
check('scénario bas = 50 %', projection.lowMonthlyIncomeUsdt === 3.13, `bas=${projection.lowMonthlyIncomeUsdt}`);
check('scénario haut = 120 %', projection.highMonthlyIncomeUsdt === 7.5, `haut=${projection.highMonthlyIncomeUsdt}`);

console.log('--- 5. Atteinte de l’objectif ---');
const reached = computeCapitalProjection({
  plan: { initialCapitalUsdt: 1000, targetMonthlyIncomeUsdt: 5, reservePct: 15, maxPerOpportunityPct: 30 },
  opportunities: [opp12, opp8, opp6],
  now: NOW,
});
check('objectif 5 USDT couvert', reached.status === 'TARGET_REACHED', `statut=${reached.status}`);
check('couverture 125 %', reached.coveragePct === 125, `couverture=${reached.coveragePct}`);
check('écart mensuel nul', reached.monthlyGapUsdt === 0);
check(
  'capital requis cohérent (~680 USDT)',
  reached.requiredCapitalUsdt !== null && Math.abs(reached.requiredCapitalUsdt - 680.27) < 0.1,
  `requis=${reached.requiredCapitalUsdt}`
);

const partial = computeCapitalProjection({ plan: planBase, opportunities: [opp12, opp8, opp6], now: NOW });
check('objectif 10 USDT partiel', partial.status === 'PARTIAL', `statut=${partial.status}`);
check('écart mensuel = 3,75 USDT', partial.monthlyGapUsdt === 3.75, `écart=${partial.monthlyGapUsdt}`);
check('couverture 62,5 %', partial.coveragePct === 62.5, `couverture=${partial.coveragePct}`);

console.log('--- 6. Seules les opportunités VÉRIFIÉES sont retenues ---');
const fakeOpp = makeOpportunity('opp-fake', 100);
fakeOpp.verification = { ...fakeOpp.verification!, verdict: 'FAKE', trustScore: 10, scamRisk: 95 };
const reviewOpp = makeOpportunity('opp-review', 50);
reviewOpp.verification = { ...reviewOpp.verification!, verdict: 'TO_VERIFY', trustScore: 60 };
const expiredOpp = makeOpportunity('opp-expired', 40, { deadlineUtc: daysFromNow(-1) });
const noProfileOpp = makeOpportunity('opp-no-profile', 9);
delete noProfileOpp.simulation;
const mixed = computeCapitalProjection({
  plan: planBase,
  opportunities: [fakeOpp, reviewOpp, expiredOpp, noProfileOpp, opp8],
  now: NOW,
});
check('une seule opportunité retenue', mixed.allocations.length === 1, `n=${mixed.allocations.length}`);
check('l’opportunité retenue est la vérifiée', mixed.allocations[0]?.opportunityId === 'opp-8', `id=${mixed.allocations[0]?.opportunityId}`);
check('le reste du capital est non alloué', mixed.unallocatedUsdt === 550, `non alloué=${mixed.unallocatedUsdt}`);

console.log('--- 7. Calcul des intérêts courus ---');
const basePos: SimulatedPosition = {
  id: 'sim-1',
  userId: 'user-1',
  opportunityId: 'opp-12',
  title: 'Opportunité opp-12',
  platform: 'Test Platform',
  principalUsdt: 300,
  aprPct: 12,
  lockDays: 30,
  flexible: false,
  status: 'ACTIVE',
  startedAtUtc: NOW.toISOString(),
  lastAccrualAtUtc: NOW.toISOString(),
  accruedUsdt: 0,
  exitValueUsdt: null,
  exitedAtUtc: null,
  exitReason: null,
  isSimulationOnly: true,
};
const in30Days = new Date(NOW.getTime() + 30 * 86400_000);
const accrued = accruePosition(basePos, in30Days);
check('intérêts sur 30 jours = 2,96 USDT', accrued.position.accruedUsdt === 2.96, `intérêts=${accrued.position.accruedUsdt} (nouveaux=${accrued.newlyAccruedUsdt})`);
check('verrou de 30 jours terminé => MATURED', accrued.position.status === 'MATURED', `statut=${accrued.position.status}`);
const again = accruePosition(accrued.position, in30Days);
check('deuxième calcul au même instant : aucun doublon', again.newlyAccruedUsdt === 0 && again.position.accruedUsdt === 2.96);
const flexiblePos = { ...basePos, flexible: true, lockDays: 0 };
const flexAccrued = accruePosition(flexiblePos, in30Days);
check('position flexible reste ACTIVE après 30 jours', flexAccrued.position.status === 'ACTIVE');
const preview = previewPosition(basePos, in30Days);
check('aperçu sans mutation : position d’origine intacte', basePos.accruedUsdt === 0 && preview.accruedUsdt === 2.96);

console.log('--- 8. Garde-fou confiance ---');
// Position flexible encore ACTIVE après 30 jours d'intérêts (2,96 USDT).
const activePos = flexAccrued.position;
const fakeOppNow = makeOpportunity('opp-fake-now', 12);
fakeOppNow.verification = { ...fakeOppNow.verification!, verdict: 'FAKE', trustScore: 5, scamRisk: 92 };
const trustExit = checkTrustGuardrail(activePos, fakeOppNow, in30Days);
check('confiance FAKE => sortie automatique', trustExit.exited && trustExit.position.status === 'STOPPED', `statut=${trustExit.position.status}`);
check('sortie au capital + intérêts (302,96)', trustExit.position.exitValueUsdt === 302.96, `valeur=${trustExit.position.exitValueUsdt}`);
const trustHold = checkTrustGuardrail(activePos, opp12, in30Days);
check('confiance VERIFIED => position conservée', !trustHold.exited && trustHold.position.status === 'ACTIVE');
const missingOpp = checkTrustGuardrail(activePos, undefined, in30Days);
check('opportunité retirée => sortie automatique', missingOpp.exited && missingOpp.position.status === 'STOPPED');

console.log('--- 9. Seuil de perte (choc simulé) ---');
const shockBelow = applyShockGuardrail(activePos, 5, 10, in30Days);
check('perte 5 % < seuil 10 % => pas de sortie', !shockBelow.exited);
const shockHit = applyShockGuardrail(activePos, 15, 10, in30Days);
check('perte 15 % ≥ seuil 10 % => sortie', shockHit.exited && shockHit.position.status === 'STOPPED');
check(
  'valeur après choc = 300 × 0,85 + 2,96 = 257,96',
  shockHit.position.exitValueUsdt === 257.96,
  `valeur=${shockHit.position.exitValueUsdt}`
);
const shockOnMatured = applyShockGuardrail(accrued.position, 20, 10, in30Days);
check('position déjà MATURED non touchée par le choc', !shockOnMatured.exited);

console.log('--- 10. Totaux ---');
const totals = summarizePositions([
  { ...basePos, accruedUsdt: 2.96 },
  { ...basePos, id: 'sim-2', principalUsdt: 250, accruedUsdt: 1.25 },
  { ...basePos, id: 'sim-3', principalUsdt: 300, accruedUsdt: 2.96, status: 'STOPPED', exitValueUsdt: 257.96 },
]);
check('principal total = 850', totals.totalPrincipalUsdt === 850);
check('intérêts totaux = 7,17', totals.totalAccruedUsdt === 7.17, `intérêts=${totals.totalAccruedUsdt}`);
check('valeur totale = 812,17', totals.totalValueUsdt === 812.17, `valeur=${totals.totalValueUsdt}`);

console.log(`\nPhase 10 capital: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('Échecs :', failures.join(' | '));
  process.exit(1);
}
