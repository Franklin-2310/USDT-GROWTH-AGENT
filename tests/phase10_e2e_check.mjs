/**
 * Phase 10 — recette de bout en bout (objectif de revenu et capital en simulation).
 *
 * Prérequis : serveur local en mémoire :
 *   PORT=4350 DATABASE_URL= NODE_ENV=production npm start
 *   PHASE10_BASE_URL=http://127.0.0.1:4350 node --env-file=.env tests/phase10_e2e_check.mjs
 */
const BASE = (process.env.PHASE10_BASE_URL || 'http://127.0.0.1:4350').replace(/\/$/, '');
const SECRET = (process.env.INGEST_SECRET || process.env.SCAN_TRIGGER_SECRET || '').trim();
const SCAN_SECRET = (process.env.SCAN_TRIGGER_SECRET || process.env.INGEST_SECRET || '').trim();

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

function opportunity(id, { aprPct, lockDays, flexible }) {
  return {
    id,
    title: `Opportunité simulée ${id}`,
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
    deadlineUtc: daysFromNow(60),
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
    simulation: { aprPct, payoutFrequency: 'DAILY', lockDays, flexible, capitalProtected: false },
  };
}

async function main() {
  if (!SECRET || SECRET.length < 16) throw new Error('INGEST_SECRET (ou SCAN_TRIGGER_SECRET) absent.');

  const demo = await req('/api/v1/auth/demo', { method: 'POST', body: { language: 'fr' } });
  const token = demo.json?.token;
  check('compte démo créé', demo.status === 200 && Boolean(token), `HTTP ${demo.status}`);
  if (!token) throw new Error('Jeton absent');

  const initial = await req('/api/v1/capital', { token });
  check('état initial du capital servi', initial.status === 200 && initial.json?.plan === null && initial.json?.projection === null, `HTTP ${initial.status}`);
  check('avertissement de simulation présent', typeof initial.json?.disclaimer === 'string' && initial.json.disclaimer.length > 20);

  const planBody = {
    initialCapitalUsdt: 1000,
    targetMonthlyIncomeUsdt: 5,
    horizonMonths: 12,
    reservePct: 15,
    maxPerOpportunityPct: 30,
    stopLossPct: 10,
  };
  const badPlan = await req('/api/v1/capital/plan', { token, method: 'PUT', body: { ...planBody, initialCapitalUsdt: 0 } });
  check('plan invalide refusé (400)', badPlan.status === 400, `HTTP ${badPlan.status}`);

  const saved1 = await req('/api/v1/capital/plan', { token, method: 'PUT', body: planBody });
  check('plan enregistré', saved1.status === 200 && saved1.json?.plan?.initialCapitalUsdt === 1000, `HTTP ${saved1.status}`);
  check('projection sans opportunité : NOT_FUNDABLE', saved1.json?.projection?.status === 'NOT_FUNDABLE' && saved1.json.projection.allocations.length === 0);
  check('réserve 15 % calculée', saved1.json?.projection?.reserveUsdt === 150, `réserve=${saved1.json?.projection?.reserveUsdt}`);

  const ingest = await req('/api/v1/internal/ingest-opportunities', {
    method: 'POST',
    headers: { 'x-ingest-secret': SECRET },
    body: {
      opportunities: [
        opportunity('opp-p10-flex', { aprPct: 12, lockDays: 0, flexible: true }),
        opportunity('opp-p10-locked', { aprPct: 8, lockDays: 30, flexible: false }),
      ],
    },
  });
  check('ingestion des opportunités avec rendement', ingest.status === 200 && ingest.json?.inserted + ingest.json?.updated >= 2, `HTTP ${ingest.status}`);

  const saved2 = await req('/api/v1/capital/plan', { token, method: 'PUT', body: planBody });
  const projection = saved2.json?.projection;
  check('deux allocations simulées', projection?.allocations?.length === 2, `n=${projection?.allocations?.length}`);
  check(
    'plafond de 30 % respecté (300 USDT chacune)',
    projection?.allocations?.every((a) => a.amountUsdt === 300),
    JSON.stringify(projection?.allocations?.map((a) => a.amountUsdt))
  );
  check('revenu mensuel attendu = 5 USDT', projection?.expectedMonthlyIncomeUsdt === 5, `revenu=${projection?.expectedMonthlyIncomeUsdt}`);
  check('objectif 5 USDT couvert', projection?.status === 'TARGET_REACHED', `statut=${projection?.status}`);
  check(
    'capital non alloué = 250 USDT',
    projection?.unallocatedUsdt === 250,
    `non alloué=${projection?.unallocatedUsdt}`
  );
  check(
    'total cohérent (réserve + placé + non alloué = 1000)',
    Math.abs(projection.reserveUsdt + projection.allocations.reduce((s, a) => s + a.amountUsdt, 0) + projection.unallocatedUsdt - 1000) < 0.01
  );

  const started = await req('/api/v1/capital/simulate/start', { token, method: 'POST', body: {} });
  check('simulation démarrée', started.status === 200 && started.json?.positions?.length === 2, `HTTP ${started.status}`);
  check(
    'positions actives initialisées',
    started.json?.positions?.every((p) => p.status === 'ACTIVE' && p.accruedUsdt === 0) && started.json?.totalPrincipalUsdt === 600,
    `principal=${started.json?.totalPrincipalUsdt}`
  );

  if (!SCAN_SECRET || SCAN_SECRET.length < 16) throw new Error('SCAN_TRIGGER_SECRET absent.');
  const unauthMonitor = await req('/api/v1/internal/capital/monitor', { method: 'POST', body: {} });
  check('surveillance refusée sans secret (401)', unauthMonitor.status === 401, `HTTP ${unauthMonitor.status}`);

  const asOf = daysFromNow(31);
  const monitor = await req('/api/v1/internal/capital/monitor', {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
    body: { asOfUtc: asOf },
  });
  check('surveillance interne OK', monitor.status === 200 && monitor.json?.processed === 2, `HTTP ${monitor.status} ${monitor.text.slice(0, 100)}`);
  check('deux positions ont produit des intérêts', monitor.json?.accrued === 2, `accrued=${monitor.json?.accrued}`);
  check('une position verrouillée arrive à échéance', monitor.json?.matured === 1, `matured=${monitor.json?.matured}`);

  const afterMonitor = await req('/api/v1/capital', { token });
  const flexPos = afterMonitor.json?.positions?.find((p) => p.opportunityId === 'opp-p10-flex');
  const lockedPos = afterMonitor.json?.positions?.find((p) => p.opportunityId === 'opp-p10-locked');
  check('position flexible toujours active avec intérêts', flexPos?.status === 'ACTIVE' && flexPos.accruedUsdt > 3, `statut=${flexPos?.status} intérêts=${flexPos?.accruedUsdt}`);
  check('position verrouillée arrivée à échéance', lockedPos?.status === 'MATURED', `statut=${lockedPos?.status}`);
  check('intérêts positifs sur les deux positions', (flexPos?.accruedUsdt ?? 0) > 3 && (lockedPos?.accruedUsdt ?? 0) > 1.9, `${flexPos?.accruedUsdt} / ${lockedPos?.accruedUsdt}`);

  const shock = await req('/api/v1/internal/capital/monitor', {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
    body: { asOfUtc: asOf, shockPct: 15 },
  });
  check('choc de 15 % traité', shock.status === 200 && shock.json?.exitedShock === 1, `HTTP ${shock.status} ${shock.text.slice(0, 100)}`);

  const afterShock = await req('/api/v1/capital', { token });
  const stoppedFlex = afterShock.json?.positions?.find((p) => p.opportunityId === 'opp-p10-flex');
  check(
    'seuil de perte déclenche la sortie automatique',
    stoppedFlex?.status === 'STOPPED' && (stoppedFlex?.exitReason ?? '').includes('Seuil de perte'),
    `statut=${stoppedFlex?.status} motif=${stoppedFlex?.exitReason}`
  );
  check(
    'valeur après choc ~ 258,06 USDT',
    stoppedFlex?.exitValueUsdt > 257 && stoppedFlex?.exitValueUsdt < 259,
    `valeur=${stoppedFlex?.exitValueUsdt}`
  );

  const manualExit = await req(`/api/v1/capital/positions/${lockedPos.id}/exit`, { token, method: 'POST', body: {} });
  check('arrêt manuel accepté', manualExit.status === 200, `HTTP ${manualExit.status}`);
  const exited = manualExit.json?.positions?.find((p) => p.id === lockedPos.id);
  check('position verrouillée clôturée manuellement', exited?.status === 'STOPPED' && exited?.exitReason === 'Arrêt manuel', `statut=${exited?.status}`);

  const extraExit = await req(`/api/v1/capital/positions/${lockedPos.id}/exit`, { token, method: 'POST', body: {} });
  check('double arrêt refusé (409)', extraExit.status === 409, `HTTP ${extraExit.status}`);

  const reports = await req('/api/v1/reports', { token });
  const capitalAlerts = (reports.json?.alerts ?? []).filter((a) => a.type === 'CAPITAL_EVENT');
  check(
    'alertes de capital créées',
    capitalAlerts.some((a) => a.title.includes('seuil de perte')) && capitalAlerts.some((a) => a.title.includes('échéance')),
    capitalAlerts.map((a) => a.title).join(' | ')
  );

  console.log(`\nPhase 10 E2E: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('ERREUR', error);
  process.exit(1);
});
