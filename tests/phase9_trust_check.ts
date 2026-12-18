import assert from 'node:assert/strict';
import type { Opportunity, SocialSample } from '../src/types/domain.ts';
import { validateOpportunityInput, validateTrustInputs } from '../server/opportunityIngest.ts';
import { buildVerification } from '../server/trust.ts';
import { analyzeSocialTruth } from '../server/socialTruth.ts';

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

function baseRaw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'opp-test-1',
    title: 'Campagne test de staking',
    protocolOrPlatform: 'Test Protocol',
    category: 'STAKING_PROMO',
    network: 'Ethereum',
    requiresDeposit: false,
    minDepositUsdt: 0,
    requiresKyc: false,
    excludedCountries: ['US', 'KP'],
    grossRewardUsdt: 20,
    estimatedNetworkFeeUsdt: 1,
    estimatedWithdrawFeeUsdt: 1,
    estimatedConversionCostUsdt: 0,
    effortMinutes: 5,
    effortLevel: 'LOW',
    deadlineUtc: daysFromNow(20),
    withdrawalConditions: 'Retrait possible à tout moment.',
    fullConditions: 'Campagne officielle pour les nouveaux utilisateurs.',
    steps: ['Créer un compte', 'Valider la tâche'],
    riskFlags: [],
    evidence: {
      sourceName: 'Blog officiel',
      officialUrl: 'https://example.com/campaign',
      capturedAtUtc: daysFromNow(-2),
      excerpt: 'Offre officielle vérifiée avec conditions écrites.',
      distributionProof: 'tx: 0xabc123',
    },
    ...overrides,
  };
}

function parse(raw: Record<string, unknown>): Opportunity {
  const parsed = validateOpportunityInput(raw);
  assert.equal(parsed.ok, true, parsed.ok ? '' : `validation refusée : ${parsed.reason}`);
  return parsed.value;
}

function sample(i: number, overrides: Partial<SocialSample> = {}): SocialSample {
  return {
    source: 'BLUESKY',
    author: `user${i}.bsky.social`,
    url: `https://bsky.app/profile/user${i}.bsky.social/post/post${i}`,
    createdAtUtc: daysFromNow(-1),
    text: `Retour d’expérience numéro ${i} sur la campagne officielle : retrait reçu comme promis.`,
    ...overrides,
  };
}

function socialFor(query: string, samples: SocialSample[]) {
  return analyzeSocialTruth({
    query,
    samples,
    sources: [{ source: 'BLUESKY', ok: true, count: samples.length, error: null }],
    now: NOW,
  });
}

console.log('--- 1. Campagne saine avec toutes les preuves ---');
const healthyInputs = {
  socialQuery: 'test protocol staking',
  market: {
    liquidityUsd: 500_000,
    liquidityLocked: true,
    liquidityChange5mPct: 0.5,
    volume24hUsd: 200_000,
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
    creatorAgeDays: 120,
    creatorPrevRugCount: 0,
  },
};
const healthy = parse(baseRaw({ trustInputs: healthyInputs }));
check('trustInputs conservés après validation', healthy.trustInputs?.market?.liquidityUsd === 500_000);
const realSocial = socialFor('test protocol staking', [0, 1, 2, 3, 4, 5].map((i) => sample(i)));
const healthyReport = buildVerification(healthy, realSocial, NOW);
check('sain : verdict VERIFIED', healthyReport.verdict === 'VERIFIED', `verdict=${healthyReport.verdict} score=${healthyReport.trustScore}`);
check('sain : score >= 80', healthyReport.trustScore >= 80, `score=${healthyReport.trustScore}`);
check('sain : risque arnaque <= 20', healthyReport.scamRisk <= 20, `risque=${healthyReport.scamRisk}`);
check('sain : aucune règle FAIL', healthyReport.rules.every((r) => r.status !== 'FAIL'), healthyReport.rules.filter((r) => r.status === 'FAIL').map((r) => r.id).join(','));
check('sain : preuve officielle en tête', healthyReport.proofs[0]?.type === 'OFFICIAL_SOURCE');
check('sain : preuves marché, on-chain et sociales', ['MARKET_DATA', 'ONCHAIN', 'SOCIAL_MENTION'].every((type) => healthyReport.proofs.some((p) => p.type === type)));
check('sain : toutes les preuves ont une URL https', healthyReport.proofs.every((p) => p.url === null || /^https:\/\//.test(p.url)));

console.log('--- 2. Texte d’arnaque ---');
const scamText = parse(
  baseRaw({
    fullConditions: 'Rendement garanti de 300 % en 24 h. Envoyez 100 USDT et recevez 300 USDT.',
    evidence: {
      sourceName: 'Blog officiel',
      officialUrl: 'https://example.com/campaign',
      capturedAtUtc: daysFromNow(-1),
      excerpt: 'Offre officielle avec rendement garanti.',
      distributionProof: null,
    },
  })
);
const scamTextReport = buildVerification(scamText, null, NOW);
const textRule = scamTextReport.rules.find((r) => r.id === 'text_scam_scan');
check('texte : règle text_scam_scan FAIL', textRule?.status === 'FAIL');
check('texte : verdict FAKE', scamTextReport.verdict === 'FAKE', `verdict=${scamTextReport.verdict}`);
check('texte : risque arnaque élevé', scamTextReport.scamRisk >= 70, `risque=${scamTextReport.scamRisk}`);

console.log('--- 3. Jeton suspect (liquidité, contrat, détenteurs, créateur) ---');
const rug = parse(
  baseRaw({
    requiresDeposit: true,
    minDepositUsdt: 500,
    trustInputs: {
      socialQuery: 'rug token',
      market: { liquidityUsd: 5_000, liquidityLocked: false, liquidityChange5mPct: -80, volume24hUsd: 500 },
      contract: {
        chain: 'bsc',
        address: '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        verified: false,
        mintable: true,
        blacklist: true,
        proxy: true,
        buyTaxPct: 15,
        sellTaxPct: 25,
        top10HoldersPct: 95,
        creatorAgeDays: 2,
        creatorPrevRugCount: 2,
      },
    },
  })
);
const rugReport = buildVerification(rug, null, NOW);
check('jeton : verdict FAKE', rugReport.verdict === 'FAKE', `verdict=${rugReport.verdict}`);
check('jeton : risque arnaque >= 75', rugReport.scamRisk >= 75, `risque=${rugReport.scamRisk}`);
const failedRules = rugReport.rules.filter((r) => r.status === 'FAIL').map((r) => r.id);
check(
  'jeton : règles critiques en échec',
  ['market_liquidity_locked', 'market_liquidity_change', 'contract_verified', 'contract_no_mint', 'contract_no_blacklist', 'contract_holders', 'creator_history'].every((id) => failedRules.includes(id)),
  failedRules.join(',')
);
check('jeton : dépôt élevé signalé', failedRules.includes('deposit_guard'));
check('jeton : preuve on-chain pointe vers BscScan', rugReport.proofs.some((p) => p.type === 'ONCHAIN' && (p.url ?? '').startsWith('https://bscscan.com/address/')));

console.log('--- 4. Vérité sociale : spam et mots-clés d’arnaque ---');
const spamSamples = Array.from({ length: 6 }, (_, i) =>
  sample(i, {
    author: 'bot.bsky.social',
    text: 'SCAM ! Impossible de retirer, arnaque totale, ne pas investir ici !',
    createdAtUtc: daysFromNow(-0.01),
  })
);
const spamReport = socialFor('fake offer', spamSamples);
check('spam : verdict LIKELY_SCAM', spamReport.verdict === 'LIKELY_SCAM', `verdict=${spamReport.verdict}`);
check('spam : ratio spam >= 0.5', spamReport.spamRatio >= 0.5, `spam=${spamReport.spamRatio}`);
check('spam : ratio suspect >= 0.25', spamReport.suspiciousRatio >= 0.25, `suspect=${spamReport.suspiciousRatio}`);
check('spam : risque >= 60', spamReport.scamRisk >= 60, `risque=${spamReport.scamRisk}`);
const socialOnLegit = buildVerification(healthy, spamReport, NOW);
const socialRule = socialOnLegit.rules.find((r) => r.id === 'social_truth');
check('spam : règle sociale FAIL', socialRule?.status === 'FAIL');
check('spam : opportunité déclassée en FAKE', socialOnLegit.verdict === 'FAKE', `verdict=${socialOnLegit.verdict}`);

console.log('--- 5. Vérité sociale : signal réel ---');
check('réel : verdict REAL', realSocial.verdict === 'REAL', `verdict=${realSocial.verdict}`);
check('réel : indice de vérité >= 65', realSocial.truthScore >= 65, `score=${realSocial.truthScore}`);
check('réel : risque <= 20', realSocial.scamRisk <= 20, `risque=${realSocial.scamRisk}`);
check('réel : aucun échantillon sans lien', realSocial.samples.every((s) => /^https:\/\//.test(s.url)));

console.log('--- 6. Sans collecte sociale ---');
const noSocialReport = buildVerification(healthy, null, NOW);
check('sans social : pas de règle sociale', !noSocialReport.rules.some((r) => r.id === 'social_truth'));
check('sans social : toujours VERIFIED si le reste est prouvé', noSocialReport.verdict === 'VERIFIED', `verdict=${noSocialReport.verdict}`);

console.log('--- 7. Expiration ---');
const expired = parse(baseRaw({ deadlineUtc: daysFromNow(-3) }));
const expiredReport = buildVerification(expired, null, NOW);
check('expirée : règle deadline FAIL', expiredReport.rules.find((r) => r.id === 'deadline')?.status === 'FAIL');
check('expirée : verdict EXPIRED', expiredReport.verdict === 'EXPIRED', `verdict=${expiredReport.verdict}`);

console.log('--- 8. Preuve ancienne ---');
const old = parse(
  baseRaw({
    evidence: {
      sourceName: 'Blog officiel',
      officialUrl: 'https://example.com/campaign',
      capturedAtUtc: daysFromNow(-60),
      excerpt: 'Offre officielle vérifiée avec conditions écrites.',
      distributionProof: 'tx: 0xabc123',
    },
  })
);
const oldReport = buildVerification(old, null, NOW);
check('ancienne : règle source_fresh FAIL', oldReport.rules.find((r) => r.id === 'source_fresh')?.status === 'FAIL');
check('ancienne : pas VERIFIED', oldReport.verdict !== 'VERIFIED', `verdict=${oldReport.verdict}`);

console.log('--- 9. Source douteuse (HTTP, raccourcisseur) ---');
// L'ingestion refuse déjà HTTP ; on construit l'objet directement pour vérifier
// que le moteur de confiance rejette aussi une source non HTTPS.
const httpSource: Opportunity = {
  ...parse(baseRaw()),
  evidence: {
    id: 'ev-http',
    sourceName: 'Blog',
    officialUrl: 'http://example.com/campaign',
    capturedAtUtc: daysFromNow(-1),
    excerpt: 'Offre officielle vérifiée avec conditions écrites.',
    version: 1,
    changeDetected: false,
    distributionProof: null,
  },
};
const httpReport = buildVerification(httpSource, null, NOW);
check('source HTTP : règle source_https FAIL', httpReport.rules.find((r) => r.id === 'source_https')?.status === 'FAIL');
check('source HTTP : verdict non fiable', ['SUSPICIOUS', 'FAKE'].includes(httpReport.verdict), `verdict=${httpReport.verdict}`);

const shortUrl = parse(
  baseRaw({
    evidence: {
      sourceName: 'Blog',
      officialUrl: 'https://bit.ly/claim-airdrop',
      capturedAtUtc: daysFromNow(-1),
      excerpt: 'Offre officielle vérifiée avec conditions écrites.',
      distributionProof: null,
    },
  })
);
const shortReport = buildVerification(shortUrl, null, NOW);
check('raccourcisseur : verdict FAKE', shortReport.verdict === 'FAKE', `verdict=${shortReport.verdict}`);

console.log('--- 10. Validation des faits déclarés ---');
check('trustInputs absent accepté', validateTrustInputs(undefined).ok);
check('trustInputs valide accepté', validateTrustInputs({ socialQuery: 'bitcoin ethereum', market: { liquidityUsd: 10 } }).ok);
const badLiquidity = validateTrustInputs({ market: { liquidityUsd: 'beaucoup' } });
check('liquidité non numérique refusée', !badLiquidity.ok);
const badUrl = validateTrustInputs({ market: { sourceUrl: 'http://insecure.example' } });
check('URL marché non HTTPS refusée', !badUrl.ok);
const badTax = validateTrustInputs({ contract: { buyTaxPct: 500 } });
check('taxe hors bornes refusée', !badTax.ok);
const badAddress = validateTrustInputs({ contract: { address: '<script>' } });
check('adresse de contrat invalide refusée', !badAddress.ok);
const ingestBad = validateOpportunityInput(baseRaw({ trustInputs: { contract: { mintable: 'oui' } } }));
check('ingestion refuse un booléen textuel', !ingestBad.ok);

const unknownReport = buildVerification(parse(baseRaw({ trustInputs: { contract: {} } })), null, NOW);
check('contrat vide : règles UNKNOWN, pas de FAIL critique', unknownReport.rules.some((r) => r.category === 'CONTRACT' && r.status === 'UNKNOWN') && !unknownReport.rules.some((r) => r.category === 'CONTRACT' && r.status === 'FAIL'));

console.log(`\nPhase 9 trust: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  console.error('Échecs :', failures.join(' | '));
  process.exit(1);
}
