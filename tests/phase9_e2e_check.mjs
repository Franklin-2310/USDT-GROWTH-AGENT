/**
 * Phase 9 — recette de bout en bout (confiance et preuves).
 *
 * Prérequis : un serveur local lancé, sans base de données de production
 * (mode mémoire) :
 *   PORT=4350 DATABASE_URL= NODE_ENV=production npm start
 *   PHASE9_BASE_URL=http://127.0.0.1:4350 node --env-file=.env tests/phase9_e2e_check.mjs
 *
 * `INGEST_SECRET` (ou `SCAN_TRIGGER_SECRET`) doit être présent dans l'environnement.
 */
const BASE = (process.env.PHASE9_BASE_URL || 'http://127.0.0.1:4350').replace(/\/$/, '');
const SECRET = (process.env.INGEST_SECRET || process.env.SCAN_TRIGGER_SECRET || '').trim();

let passed = 0;
let failed = 0;
const failures = [];

function check(label, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function req(path, { token, method = 'GET', body, headers = {} } = {}) {
  const finalHeaders = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

function daysFromNow(days) {
  return new Date(Date.now() + days * 86400_000).toISOString();
}

function opportunity(id, overrides = {}) {
  return {
    id,
    title: 'Campagne test phase 9',
    protocolOrPlatform: 'Test Protocol',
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
    deadlineUtc: daysFromNow(20),
    withdrawalConditions: 'Retrait à tout moment.',
    fullConditions: 'Conditions officielles publiées sur le site.',
    steps: ['Créer un compte', 'Valider la tâche'],
    riskFlags: [],
    evidence: {
      sourceName: 'Blog officiel',
      officialUrl: 'https://example.com/campagne',
      capturedAtUtc: daysFromNow(-1),
      excerpt: 'Extrait officiel daté avec les conditions complètes.',
      distributionProof: 'tx: 0xabc123',
    },
    trustInputs: {
      socialQuery: 'bitcoin',
      market: {
        liquidityUsd: 400000,
        liquidityLocked: true,
        liquidityChange5mPct: 0,
        volume24hUsd: 150000,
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
    ...overrides,
  };
}

async function main() {
  if (!SECRET || SECRET.length < 16) {
    throw new Error('INGEST_SECRET (ou SCAN_TRIGGER_SECRET) absent dans l’environnement.');
  }

  const health = await req('/healthz');
  check('serveur joignable (/healthz 200)', health.status === 200, `HTTP ${health.status}`);

  const demo = await req('/api/v1/auth/demo', { method: 'POST', body: { language: 'fr' } });
  check('compte démo créé', demo.status === 200 && Boolean(demo.json?.token), `HTTP ${demo.status}`);
  const token = demo.json?.token;
  if (!token) throw new Error('Jeton démo absent');

  const list1 = await req('/api/v1/opportunities', { token });
  const opps1 = list1.json?.opportunities ?? [];
  check('liste des opportunités servie', list1.status === 200 && opps1.length > 0, `HTTP ${list1.status}, ${opps1.length}`);
  check(
    'chaque opportunité porte un rapport de confiance',
    opps1.every((o) => o.verification && Array.isArray(o.verification.rules) && o.verification.rules.length > 0 && Array.isArray(o.verification.proofs)),
    `missing=${opps1.filter((o) => !o.verification).map((o) => o.id).join(',')}`
  );
  check(
    'chaque rapport a une preuve officielle',
    opps1.every((o) => o.verification.proofs.some((p) => p.type === 'OFFICIAL_SOURCE')),
  );
  const verdicts = new Set(['VERIFIED', 'TO_VERIFY', 'SUSPICIOUS', 'FAKE', 'EXPIRED']);
  check(
    'verdicts dans la liste attendue',
    opps1.every((o) => verdicts.has(o.verification.verdict)),
    opps1.map((o) => `${o.id}:${o.verification.verdict}`).join(', ')
  );

  const unauth = await req('/api/v1/internal/verification/refresh', { method: 'POST', body: {} });
  check('rafraîchissement refusé sans secret (401)', unauth.status === 401, `HTTP ${unauth.status}`);
  const wrong = await req('/api/v1/internal/verification/refresh', {
    method: 'POST',
    body: {},
    headers: { 'x-ingest-secret': 'mauvais-secret-de-32-caracteres' },
  });
  check('rafraîchissement refusé avec mauvais secret (401)', wrong.status === 401, `HTTP ${wrong.status}`);

  const goodId = 'opp-p9-e2e-good';
  const fakeId = 'opp-p9-e2e-fake';
  const fake = opportunity(fakeId, {
    title: 'Rendement garanti 300 %',
    fullConditions: 'Rendement garanti : envoyez 100 USDT et recevez 300 USDT en 24 h.',
    trustInputs: undefined,
  });
  const ingest = await req('/api/v1/internal/ingest-opportunities', {
    method: 'POST',
    body: { opportunities: [opportunity(goodId), fake] },
    headers: { 'x-ingest-secret': SECRET },
  });
  check('ingestion des deux opportunités', ingest.status === 200 && ingest.json?.inserted + ingest.json?.updated >= 2, `HTTP ${ingest.status} ${ingest.text.slice(0, 120)}`);

  const list2 = await req('/api/v1/opportunities', { token });
  const storedFake = (list2.json?.opportunities ?? []).find((o) => o.id === fakeId);
  check('opportunité piège classée FAKE dès l’ingestion', storedFake?.verification?.verdict === 'FAKE', `verdict=${storedFake?.verification?.verdict}`);

  const refresh = await req('/api/v1/internal/verification/refresh', {
    method: 'POST',
    body: { ids: [goodId, fakeId], social: true },
    headers: { 'x-ingest-secret': SECRET },
  });
  check('rafraîchissement autorisé avec secret (200)', refresh.status === 200, `HTTP ${refresh.status}`);
  const goodResult = refresh.json?.results?.find((r) => r.id === goodId);
  const fakeResult = refresh.json?.results?.find((r) => r.id === fakeId);
  check('bonne opportunité non rejetée', goodResult && ['VERIFIED', 'TO_VERIFY'].includes(goodResult.verdict), `verdict=${goodResult?.verdict} score=${goodResult?.trustScore}`);
  check('résultat piège toujours FAKE', fakeResult?.verdict === 'FAKE', `verdict=${fakeResult?.verdict}`);
  check(
    'les trois sources sociales sont interrogées',
    goodResult?.sources?.length === 3 && goodResult.sources.some((s) => s.ok),
    JSON.stringify(goodResult?.sources)
  );
  check('mention sociale réelle retournée', typeof goodResult?.mentions === 'number' && goodResult.mentions >= 0, `mentions=${goodResult?.mentions}`);

  const list3 = await req('/api/v1/opportunities', { token });
  const storedGood = (list3.json?.opportunities ?? []).find((o) => o.id === goodId);
  check(
    'rapport social persisté dans l’opportunité',
    Boolean(storedGood?.verification?.social) && storedGood.verification.social.sources.length === 3,
    `social=${Boolean(storedGood?.verification?.social)}`
  );
  check(
    'règle sociale présente avec statut PASS/FAIL/UNKNOWN',
    ['PASS', 'FAIL', 'UNKNOWN'].includes(storedGood?.verification?.rules?.find((r) => r.id === 'social_truth')?.status ?? ''),
  );
  check(
    'score de confiance et risque d’arnaque dans 0..100',
    storedGood &&
      Number.isInteger(storedGood.verification.trustScore) &&
      storedGood.verification.trustScore >= 0 &&
      storedGood.verification.trustScore <= 100 &&
      storedGood.verification.scamRisk >= 0 &&
      storedGood.verification.scamRisk <= 100,
    `score=${storedGood?.verification?.trustScore} risque=${storedGood?.verification?.scamRisk}`
  );

  console.log(`\nPhase 9 E2E: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('ERREUR', error);
  process.exit(1);
});
