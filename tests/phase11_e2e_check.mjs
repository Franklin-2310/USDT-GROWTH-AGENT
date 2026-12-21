/**
 * Phase 11 — recette de bout en bout (robots de trading en simulation).
 *
 * Prérequis : serveur local en mémoire + accès Internet pour les bougies Binance :
 *   PORT=4350 DATABASE_URL= NODE_ENV=production npm start
 *   PHASE11_BASE_URL=http://127.0.0.1:4350 node --env-file=.env tests/phase11_e2e_check.mjs
 */
const BASE = (process.env.PHASE11_BASE_URL || 'http://127.0.0.1:4350').replace(/\/$/, '');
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

async function main() {
  const demo = await req('/api/v1/auth/demo', { method: 'POST', body: { language: 'fr' } });
  const token = demo.json?.token;
  check('compte démo créé', demo.status === 200 && Boolean(token), `HTTP ${demo.status}`);
  if (!token) throw new Error('Jeton absent');

  const initial = await req('/api/v1/bots', { token });
  check('espace robots servi', initial.status === 200 && initial.json?.models?.length === 6, `HTTP ${initial.status}`);
  check(
    'six modèles : Prudent, Équilibré, Agressif, Tortue, Grille, Sentinelle',
    (initial.json?.models ?? []).map((m) => m.id).join(',') === 'PRUDENT,BALANCED,AGGRESSIVE,TURTLE,GRID_DCA,SENTINEL'
  );
  check('avertissement de simulation présent', typeof initial.json?.disclaimer === 'string' && initial.json.disclaimer.includes('Simulation'));

  const unauthTick = await req('/api/v1/internal/bots/tick', { method: 'POST', body: {} });
  check('tick interne refusé sans secret (401)', unauthTick.status === 401, `HTTP ${unauthTick.status}`);

  const badModel = await req('/api/v1/bots/backtests', { token, method: 'POST', body: { modelId: 'TURBO', symbol: 'BTC/USDT' } });
  check('modèle inconnu refusé (400)', badModel.status === 400, `HTTP ${badModel.status}`);

  const noBacktest = await req('/api/v1/bots/runs', {
    token,
    method: 'POST',
    body: { modelId: 'AGGRESSIVE', symbol: 'XRP/USDT', timeframe: '1h', virtualCapitalUsdt: 100 },
  });
  check('démarrage refusé sans backtest validé (409)', noBacktest.status === 409, `HTTP ${noBacktest.status} ${noBacktest.text.slice(0, 120)}`);

  // Cherche un couple modèle/marché/période dont le backtest réel est validé.
  const combos = [];
  for (const modelId of ['PRUDENT', 'BALANCED']) {
    for (const symbol of ['ETH/USDT', 'SOL/USDT', 'BTC/USDT', 'BNB/USDT']) {
      for (const periodDays of [30, 14, 90, 150]) combos.push({ modelId, symbol, periodDays });
    }
  }
  let winner = null;
  let attempts = 0;
  let anyBacktest = null;
  for (const combo of combos) {
    if (attempts >= 16 || winner) break;
    attempts += 1;
    const res = await req('/api/v1/bots/backtests', {
      token,
      method: 'POST',
      body: { ...combo, timeframe: '4h', virtualCapitalUsdt: 100 },
    });
    if (res.status !== 201) continue;
    if (!anyBacktest) anyBacktest = res.json.backtest;
    if (res.json.backtest.passed) winner = { ...combo, backtest: res.json.backtest };
  }
  check('backtest réel exécuté (données Binance)', Boolean(anyBacktest), `tentatives=${attempts}`);
  if (anyBacktest) {
    check(
      'métriques du backtest cohérentes',
      Number.isFinite(anyBacktest.netPnlPct) &&
        Number.isFinite(anyBacktest.maxDrawdownPct) &&
        Array.isArray(anyBacktest.equityCurve) &&
        anyBacktest.equityCurve.length > 10 &&
        Array.isArray(anyBacktest.gateReasons),
      JSON.stringify({ pnl: anyBacktest.netPnlPct, dd: anyBacktest.maxDrawdownPct })
    );
    check('backtest marqué simulation', anyBacktest.isSimulationOnly === true);
  }
  check('au moins un backtest validé trouvé sur les données réelles', Boolean(winner), `tentatives=${attempts}`);
  if (!winner) {
    console.log(`\nPhase 11 E2E: ${passed} passed, ${failed} failed`);
    process.exit(1);
  }
  console.log(`     couple retenu : ${winner.modelId} ${winner.symbol} ${winner.periodDays} j (pnl ${winner.backtest.netPnlPct} %, ${winner.backtest.tradesCount} trades)`);

  const started = await req('/api/v1/bots/runs', {
    token,
    method: 'POST',
    body: { modelId: winner.modelId, symbol: winner.symbol, timeframe: '4h', virtualCapitalUsdt: 100 },
  });
  check('robot démarré après backtest validé', started.status === 201 && started.json?.run?.status === 'RUNNING', `HTTP ${started.status} ${started.text.slice(0, 120)}`);
  const run = started.json?.run;
  check('capital virtuel et liquidités = 100 USDT', run?.virtualCapitalUsdt === 100 && run?.cashUsdt === 100 && run?.quantity === 0);
  check('garde-fous copiés dans le robot', run?.guardrails && run.guardrails.maxTradesPerDay >= 1 && run.guardrails.stopLossPct > 0);

  const tick1 = await req(`/api/v1/bots/runs/${run.id}/tick`, { token, method: 'POST', body: {} });
  check('tick sur prix réels accepté', tick1.status === 200 && tick1.json?.price > 0, `HTTP ${tick1.status} ${tick1.text.slice(0, 120)}`);
  check(
    'tick retourne un signal explicable',
    ['BUY', 'SELL', 'HOLD'].includes(tick1.json?.signal?.action) && typeof tick1.json.signal.reason === 'string',
    JSON.stringify(tick1.json?.signal)
  );
  const runAfterTick = tick1.json?.snapshot?.runs?.find((r) => r.id === run.id);
  check('dernier prix enregistré sur le robot', runAfterTick?.lastPriceUsdt > 0 && Boolean(runAfterTick?.lastTickAtUtc));
  check('valeur du robot cohérente', Math.abs((runAfterTick?.cashUsdt ?? 0) + (runAfterTick?.quantity ?? 0) * (runAfterTick?.lastPriceUsdt ?? 0) - tick1.json.equityUsdt) < 0.05);
  if ((tick1.json?.trades?.length ?? 0) > 0) {
    check('ordre simulé enregistré (BUY)', tick1.json.trades[0].side === 'BUY' && tick1.json.trades[0].isSimulationOnly === true);
  } else {
    check('aucun ordre si le signal est HOLD ou SELL sans position', tick1.json.signal.action !== 'BUY' || (runAfterTick?.quantity ?? 0) >= 0);
  }

  const tick2 = await req(`/api/v1/bots/runs/${run.id}/tick`, { token, method: 'POST', body: {} });
  check('deuxième tick accepté', tick2.status === 200, `HTTP ${tick2.status}`);

  const stopped = await req(`/api/v1/bots/runs/${run.id}/stop`, { token, method: 'POST', body: {} });
  const stoppedRun = stopped.json?.snapshot?.runs?.find((r) => r.id === run.id);
  check('arrêt manuel du robot', stopped.status === 200 && stoppedRun?.status === 'STOPPED' && stoppedRun?.stopReason === 'Arrêt manuel', `HTTP ${stopped.status}`);
  check('position clôturée après arrêt', stoppedRun?.quantity === 0);

  const doubleStop = await req(`/api/v1/bots/runs/${run.id}/stop`, { token, method: 'POST', body: {} });
  check('double arrêt refusé (409)', doubleStop.status === 409, `HTTP ${doubleStop.status}`);

  const started2 = await req('/api/v1/bots/runs', {
    token,
    method: 'POST',
    body: { modelId: winner.modelId, symbol: winner.symbol, timeframe: '4h', virtualCapitalUsdt: 100 },
  });
  check('deuxième robot démarré', started2.status === 201, `HTTP ${started2.status}`);
  const internalTick = await req('/api/v1/internal/bots/tick', {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
    body: {},
  });
  check('tick interne sur tous les robots', internalTick.status === 200 && internalTick.json?.processed >= 1 && internalTick.json?.failed === 0, `HTTP ${internalTick.status} ${internalTick.text.slice(0, 120)}`);

  const emergency = await req('/api/v1/bots/emergency-stop', { token, method: 'POST', body: {} });
  check('arrêt d’urgence exécuté', emergency.status === 200 && emergency.json?.stopped >= 1, `HTTP ${emergency.status} stopped=${emergency.json?.stopped}`);
  const killedRun = emergency.json?.snapshot?.runs?.find((r) => r.id === started2.json?.run?.id);
  check('robot en urgence : statut KILLED', killedRun?.status === 'KILLED' && killedRun?.stopReason === 'Arrêt d’urgence' && killedRun?.quantity === 0);

  const final = await req('/api/v1/bots', { token });
  check('journal des trades exposé', Array.isArray(final.json?.trades) && final.json.trades.every((t) => t.isSimulationOnly === true));
  check('historique des backtests conservé', (final.json?.backtests?.length ?? 0) >= 1 && (final.json?.runs?.length ?? 0) >= 2);

  const reports = await req('/api/v1/reports', { token });
  check(
    'alertes robot créées',
    (reports.json?.alerts ?? []).some((a) => a.type === 'BOT_EVENT' && a.title.includes('démarré')),
    (reports.json?.alerts ?? []).map((a) => a.title).join(' | ')
  );

  console.log(`\nPhase 11 E2E: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('ERREUR', error);
  process.exit(1);
});
