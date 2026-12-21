/**
 * Phase 15 — recette de bout en bout (nouveaux modèles de robots).
 *
 * Prérequis : serveur local en mémoire + accès Internet pour les bougies Binance :
 *   PORT=4364 DATABASE_URL= BREVO_API_KEY= RESEND_API_KEY= NODE_ENV=production npx tsx server.ts
 *   PHASE15_BASE_URL=http://127.0.0.1:4364 node --env-file=.env tests/phase15_e2e_check.mjs
 */
const BASE = (process.env.PHASE15_BASE_URL || 'http://127.0.0.1:4364').replace(/\/$/, '');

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

async function req(path, { token, method = 'GET', body } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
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

async function main() {
  const demo = await req('/api/v1/auth/demo', { method: 'POST', body: { language: 'fr' } });
  const token = demo.json?.token;
  check('compte démo créé', demo.status === 200 && Boolean(token), `HTTP ${demo.status}`);
  if (!token) throw new Error('Jeton absent');

  const initial = await req('/api/v1/bots', { token });
  const models = initial.json?.models ?? [];
  check('espace robots servi avec 6 modèles', initial.status === 200 && models.length === 6, `HTTP ${initial.status} n=${models.length}`);
  check(
    'nouveaux modèles exposés : Tortue, Grille, Sentinelle',
    ['TURTLE', 'GRID_DCA', 'SENTINEL'].every((id) => models.some((m) => m.id === id)),
    models.map((m) => m.id).join(',')
  );
  const turtle = models.find((m) => m.id === 'TURTLE');
  const grid = models.find((m) => m.id === 'GRID_DCA');
  const sentinel = models.find((m) => m.id === 'SENTINEL');
  check('Tortue expose son stop suiveur', (turtle?.trailingStopPct ?? 0) > 0);
  check('Grille expose ses niveaux DCA', grid?.dcaLevels === 3 && grid?.dcaStepPct === 2.5);
  check('Sentinelle exposée avec ses paramètres', sentinel?.stopLossPct === 5 && sentinel?.takeProfitPct === 10);

  const badModel = await req('/api/v1/bots/backtests', {
    token,
    method: 'POST',
    body: { modelId: 'INCONNU', symbol: 'BTC/USDT' },
  });
  check(
    'modèle inconnu refusé et message à jour (400)',
    badModel.status === 400 && (badModel.json?.error ?? '').includes('SENTINEL'),
    `HTTP ${badModel.status} ${badModel.text.slice(0, 120)}`
  );

  // Backtest réel de chaque nouveau modèle sur les bougies Binance (aucune donnée inventée).
  for (const modelId of ['TURTLE', 'GRID_DCA', 'SENTINEL']) {
    const res = await req('/api/v1/bots/backtests', {
      token,
      method: 'POST',
      body: { modelId, symbol: 'BTC/USDT', timeframe: '4h', periodDays: 180, virtualCapitalUsdt: 100 },
    });
    const bt = res.json?.backtest;
    check(
      `backtest réel ${modelId} accepté`,
      res.status === 201 &&
        bt?.modelId === modelId &&
        Number.isFinite(bt?.netPnlPct) &&
        Number.isFinite(bt?.maxDrawdownPct) &&
        Array.isArray(bt?.equityCurve) &&
        bt.equityCurve.length > 10 &&
        typeof bt?.passed === 'boolean' &&
        Array.isArray(bt?.gateReasons),
      `HTTP ${res.status} ${res.text.slice(0, 160)}`
    );
  }

  // Cherche un couple nouveau modèle / marché / période dont le backtest réel est validé.
  const combos = [];
  for (const modelId of ['GRID_DCA', 'TURTLE', 'SENTINEL']) {
    for (const symbol of ['ETH/USDT', 'BTC/USDT', 'BNB/USDT', 'XRP/USDT', 'SOL/USDT']) {
      for (const periodDays of [180, 120, 90]) combos.push({ modelId, symbol, periodDays });
    }
  }
  let winner = null;
  let attempts = 0;
  for (const combo of combos) {
    if (attempts >= 24 || winner) break;
    attempts += 1;
    const res = await req('/api/v1/bots/backtests', {
      token,
      method: 'POST',
      body: { ...combo, timeframe: '4h', virtualCapitalUsdt: 100 },
    });
    if (res.status !== 201) continue;
    if (res.json.backtest.passed) winner = { ...combo, backtest: res.json.backtest };
  }
  check('au moins un backtest nouveau modèle validé sur données réelles', Boolean(winner), `tentatives=${attempts}`);
  if (!winner) {
    console.log(`\nPhase 15 E2E: ${passed} passed, ${failed} failed`);
    process.exit(1);
  }
  console.log(
    `     couple retenu : ${winner.modelId} ${winner.symbol} ${winner.periodDays} j (pnl ${winner.backtest.netPnlPct} %, ${winner.backtest.tradesCount} trades)`
  );

  const started = await req('/api/v1/bots/runs', {
    token,
    method: 'POST',
    body: {
      modelId: winner.modelId,
      symbol: winner.symbol,
      timeframe: '4h',
      virtualCapitalUsdt: 100,
    },
  });
  const run = started.json?.run;
  check(
    'robot nouveau modèle démarré après backtest validé',
    started.status === 201 && run?.status === 'RUNNING' && run?.modelId === winner.modelId,
    `HTTP ${started.status} ${started.text.slice(0, 140)}`
  );
  if (!run) {
    console.log(`\nPhase 15 E2E: ${passed} passed, ${failed} failed`);
    process.exit(1);
  }
  check('robot en simulation uniquement', run.isSimulationOnly === true && run.executionMode === 'PAPER');

  const tick = await req(`/api/v1/bots/runs/${run.id}/tick`, { token, method: 'POST', body: {} });
  check(
    'tick sur prix réels accepté avec signal explicable',
    tick.status === 200 &&
      tick.json?.price > 0 &&
      ['BUY', 'SELL', 'HOLD'].includes(tick.json?.signal?.action) &&
      typeof tick.json?.signal?.reason === 'string',
    `HTTP ${tick.status} ${tick.text.slice(0, 140)}`
  );

  const stopped = await req(`/api/v1/bots/runs/${run.id}/stop`, { token, method: 'POST', body: {} });
  const stoppedRun = stopped.json?.snapshot?.runs?.find((r) => r.id === run.id);
  check(
    'arrêt manuel du robot nouveau modèle',
    stopped.status === 200 && stoppedRun?.status === 'STOPPED' && stoppedRun?.quantity === 0,
    `HTTP ${stopped.status}`
  );

  const final = await req('/api/v1/bots', { token });
  check(
    'historique backtests et robots conservé',
    (final.json?.backtests?.length ?? 0) >= 4 && (final.json?.runs?.length ?? 0) >= 1
  );
  check('aucun ordre réel créé en simulation', Array.isArray(final.json?.trades) && final.json.trades.every((t) => t.isSimulationOnly === true));

  console.log(`\nPhase 15 E2E: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('ERREUR', error);
  process.exit(1);
});
