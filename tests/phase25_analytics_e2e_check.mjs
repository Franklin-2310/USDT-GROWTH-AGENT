/**
 * Phase 25 — recette de bout en bout de l'analytique.
 *
 * Prérequis :
 *  - service Python local :
 *      ANALYTICS_SERVICE_TOKEN=test-token ANALYTICS_PORT=8791 python analytics/service.py
 *  - serveur Express local (build fait) :
 *      PORT=4370 DATABASE_URL= NODE_ENV=development ANALYTICS_ENABLED=true \
 *      ANALYTICS_SERVICE_URL=http://127.0.0.1:8791 ANALYTICS_SERVICE_TOKEN=test-token \
 *      npx tsx server.ts
 *  - Internet pour les bougies publiques Binance.
 *
 *   PHASE25_BASE_URL=http://127.0.0.1:4370 node tests/phase25_analytics_e2e_check.mjs
 */
const BASE = (process.env.PHASE25_BASE_URL || 'http://127.0.0.1:4370').replace(/\/$/, '');

let passed = 0;
let failed = 0;
function check(label, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function req(path, { token, method = 'GET', body } = {}) {
  const headers = { 'X-Requested-With': 'XMLHttpRequest' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, {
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
  console.log('--- 1. Accès et quotas ---');
  const anon = await req('/api/v1/analytics/runs');
  check('anonyme : historique refusé (401)', anon.status === 401, `HTTP ${anon.status}`);

  const demo = await req('/api/v1/auth/demo', { method: 'POST', body: { language: 'fr' } });
  const token = demo.json?.token;
  check('compte démo créé', demo.status === 200 && Boolean(token), `HTTP ${demo.status}`);
  if (!token) throw new Error('Jeton absent');

  const ov = await req('/api/v1/analytics/overview', { token });
  check('aperçu servi, fonction activée', ov.status === 200 && ov.json?.enabled === true, `HTTP ${ov.status}`);
  check('plan FREE avec quotas restreints', ov.json?.plan === 'FREE' && ov.json?.limits?.marketPerDay === 1 && ov.json?.limits?.comparisonPerDay === 1 && ov.json?.limits?.validationPerDay === 3);
  check('moteur de confiance déclaré inchangé', ov.json?.trustEngineUnchanged === true);
  check('avertissement de simulation présent', typeof ov.json?.disclaimer === 'string' && ov.json.disclaimer.includes('Simulation uniquement'));

  console.log('--- 2. Recherche de marché (données réelles) ---');
  const market = await req('/api/v1/analytics/market-research', { token, method: 'POST', body: { symbol: 'BTC/USDT', timeframe: '4h' } });
  check('recherche de marché créée (201)', market.status === 201, `HTTP ${market.status} ${market.text.slice(0, 120)}`);
  const mRun = market.json?.run;
  check('résultat exploitable : tendance, régime, volatilité', Boolean(mRun?.result?.market?.trend) && Boolean(mRun?.result?.market?.regime) && typeof mRun?.result?.market?.annualizedVolatilityPct === 'number');
  check('qualité des données sans synthétique', mRun?.result?.market?.dataQuality?.isSynthetic === false && !(mRun?.flags ?? []).includes('SYNTHETIC_DATA'));
  check('empreinte SHA-256 et simulation uniquement', /^[a-f0-9]{64}$/.test(mRun?.dataHash ?? '') && mRun?.isSimulationOnly === true);
  check('note de séparation du moteur de confiance', String(mRun?.verdictNote ?? '').includes('22 règles'));

  const marketAgain = await req('/api/v1/analytics/market-research', { token, method: 'POST', body: { symbol: 'ETH/USDT', timeframe: '4h' } });
  check('quota Free recherche de marché appliqué (429)', marketAgain.status === 429 && marketAgain.json?.code === 'ANALYTICS_QUOTA_REACHED', `HTTP ${marketAgain.status}`);

  console.log('--- 3. Validation d’un backtest existant ---');
  const bt = await req('/api/v1/bots/backtests', { token, method: 'POST', body: { modelId: 'PRUDENT', symbol: 'BTC/USDT', timeframe: '4h', periodDays: 60, virtualCapitalUsdt: 100 } });
  check('backtest robot existant créé', bt.status === 201 && Boolean(bt.json?.backtest?.id), `HTTP ${bt.status} ${bt.text.slice(0, 120)}`);
  const backtestId = bt.json?.backtest?.id;
  if (backtestId) {
    const val = await req('/api/v1/analytics/backtests/validate', { token, method: 'POST', body: { backtestId, source: 'BOT' } });
    check('validation créée (201)', val.status === 201, `HTTP ${val.status} ${val.text.slice(0, 120)}`);
    const vRun = val.json?.run;
    const v = vRun?.result?.validation;
    check('métriques calculées (Sharpe, Sortino, drawdown)', typeof v?.metrics?.sharpe === 'number' && typeof v?.metrics?.maxDrawdownPct === 'number');
    check('Monte Carlo + bootstrap + walk-forward présents', typeof v?.monteCarlo?.pValueSharpe === 'number' && typeof v?.bootstrap?.ciLower === 'number' && v?.walkForward?.analysisType === 'window_consistency');
    check('risque de surapprentissage renseigné', ['LOW', 'MEDIUM', 'HIGH'].includes(v?.overfitRisk));
    check('analyse de risque jointe (drawdowns, VaR)', Array.isArray(vRun?.result?.risk?.drawdowns) && typeof vRun?.result?.risk?.var95Pct === 'number');
    check('validation reproductible : même empreinte de données', v?.reproducible === true && vRun?.dataHash === val.json?.run?.dataHash);
  } else {
    check('validation impossible sans backtest', false);
  }
  const missing = await req('/api/v1/analytics/backtests/validate', { token, method: 'POST', body: { backtestId: 'bt-inexistant', source: 'BOT' } });
  check('backtest inconnu refusé (404)', missing.status === 404, `HTTP ${missing.status}`);

  console.log('--- 4. Comparaison des 6 modèles ---');
  const cmp = await req('/api/v1/analytics/model-comparison', { token, method: 'POST', body: { symbol: 'BTC/USDT', timeframe: '4h', periodDays: 60, virtualCapitalUsdt: 100 } });
  check('comparaison créée (201)', cmp.status === 201, `HTTP ${cmp.status} ${cmp.text.slice(0, 120)}`);
  const models = cmp.json?.run?.result?.models ?? [];
  check('les 6 modèles existants sont comparés', models.length === 6 && new Set(models.map((m) => m.modelId)).size === 6);
  check('chaque modèle a des métriques et un niveau de surapprentissage', models.every((m) => typeof m.metrics?.sharpe === 'number' && ['LOW', 'MEDIUM', 'HIGH'].includes(m.validation?.overfitRisk)));
  check('meilleur Sharpe identifié', Boolean(cmp.json?.run?.result?.comparison?.bestSharpeModelId));

  console.log('--- 5. Rapport ---');
  const report = await req('/api/v1/analytics/reports', { token, method: 'POST', body: {} });
  check('rapport créé (201)', report.status === 201, `HTTP ${report.status} ${report.text.slice(0, 120)}`);
  const md = report.json?.run?.result?.markdown ?? '';
  check('rapport Markdown avec sections et avertissement', md.includes('# Rapport analytique') && md.includes('Simulation uniquement') && md.includes('moteur de confiance'));
  check('rapport cite les analyses sources', md.includes('Recherche de marché') || md.includes('Validation'));

  console.log('--- 6. Isolation entre utilisateurs ---');
  const runs = await req('/api/v1/analytics/runs', { token });
  check('historique du propriétaire servi', runs.status === 200 && (runs.json?.runs ?? []).length >= 4, `HTTP ${runs.status}`);
  const runId = runs.json?.runs?.[0]?.id;
  const demo2 = await req('/api/v1/auth/demo', { method: 'POST', body: { language: 'fr' } });
  const token2 = demo2.json?.token;
  const foreign = await req(`/api/v1/analytics/runs/${runId}`, { token: token2 });
  check('analyse d’un autre compte inaccessible (404)', foreign.status === 404, `HTTP ${foreign.status}`);
  const foreignList = await req('/api/v1/analytics/runs', { token: token2 });
  check('historique du second compte vide', (foreignList.json?.runs ?? []).length === 0);

  console.log('--- 7. Back-office en lecture seule ---');
  const adminAnon = await req('/api/admin/analytics/runs');
  check('anonyme : liste admin refusée (401)', adminAnon.status === 401, `HTTP ${adminAnon.status}`);

  console.log(`\nPhase 25 analytics e2e: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Erreur e2e:', err);
  process.exit(1);
});
