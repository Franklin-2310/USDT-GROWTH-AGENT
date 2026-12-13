/**
 * Test de charge léger (phase 7).
 *
 * Question posée par la feuille de route : « le rate limiter et le pool Neon
 * tiennent-ils 50 utilisateurs simultanés ? »
 *
 * Ce script ne remplace pas k6. Il mesure ce qui compte pour un usage
 * personnel : latence sous concurrence, absence de 5xx, et comportement du
 * limiteur de débit quand un même client insiste.
 *
 * Prérequis : serveur démarré sans fournisseur d'e-mail, par exemple
 *   PORT=4339 BREVO_API_KEY= RESEND_API_KEY= npx tsx --env-file=.env server.ts
 *   QA_BASE_URL=http://127.0.0.1:4339 node tests/phase7_load_check.mjs
 *
 * Le script crée un compte de test, puis le supprime.
 */

import process from 'node:process';

const BASE = process.env.QA_BASE_URL || 'http://127.0.0.1:3000';
const CONCURRENCY = Number(process.env.LOAD_CONCURRENCY || 50);
const ROUNDS = Number(process.env.LOAD_ROUNDS || 4);

let passed = 0;
let failed = 0;

function check(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`OK   ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed += 1;
    console.log(`ÉCHEC ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[Math.max(0, index)] * 10) / 10;
}

async function call(path, init = {}) {
  const startedAt = performance.now();
  let status = 0;
  try {
    const res = await fetch(`${BASE}${path}`, init);
    status = res.status;
    await res.arrayBuffer();
  } catch {
    status = 0;
  }
  return { status, ms: performance.now() - startedAt };
}

function summary(label, results) {
  const durations = results.map((r) => r.ms).sort((a, b) => a - b);
  const statuses = {};
  for (const r of results) statuses[r.status] = (statuses[r.status] || 0) + 1;
  const line = {
    requêtes: results.length,
    p50: percentile(durations, 50),
    p95: percentile(durations, 95),
    max: Math.round(durations[durations.length - 1] || 0),
    statuts: statuses,
  };
  console.log(`   ${label} : ${JSON.stringify(line)}`);
  return { ...line, durations };
}

async function burst(count, path, init = {}) {
  const jobs = Array.from({ length: count }, () => call(path, init));
  return Promise.all(jobs);
}

async function main() {
  console.log(`Serveur : ${BASE} — ${CONCURRENCY} requêtes simultanées, ${ROUNDS} tours\n`);

  const health = await call('/healthz');
  check('serveur joignable', health.status === 200, `HTTP ${health.status}`);
  if (health.status !== 200) {
    console.log('\nArrêt : le serveur ne répond pas.');
    process.exitCode = 1;
    return;
  }

  // --- 1. Lecture publique sous concurrence -------------------------------
  console.log('== Lecture publique ==');
  const publicResults = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    publicResults.push(...(await burst(CONCURRENCY, '/healthz')));
  }
  const publicSummary = summary('GET /healthz', publicResults);
  check('aucune erreur 5xx', !publicSummary.statuts['5xx'], JSON.stringify(publicSummary.statuts));
  check('p95 sous 1 s', publicSummary.p95 < 1000, `${publicSummary.p95} ms`);
  check('toutes les réponses sont 200', publicSummary.statuts['200'] === publicResults.length);

  // --- 2. Compte et route authentifiée ------------------------------------
  console.log('\n== Route authentifiée (pool base de données) ==');
  const email = `phase7-load-${Date.now()}@example.com`;
  const password = 'MotDePassePhase7!2026';
  const register = await fetch(`${BASE}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, displayName: 'Charge Phase 7' }),
  });
  const registerBody = await register.json().catch(() => ({}));
  const token = String(registerBody.token || '');
  const previewCode = registerBody.verificationDelivery?.previewCode;
  check('compte de charge créé', register.status === 201 && Boolean(token), `HTTP ${register.status}`);

  if (previewCode) {
    await fetch(`${BASE}/api/v1/auth/verify-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ code: previewCode }),
    });
  }

  const auth = { Authorization: `Bearer ${token}` };
  const authResults = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    authResults.push(...(await burst(CONCURRENCY, '/api/v1/reports', { headers: auth })));
  }
  const authSummary = summary('GET /api/v1/reports', authResults);
  check('aucune erreur 5xx sur les lectures authentifiées', !authSummary.statuts['5xx'], JSON.stringify(authSummary.statuts));
  check('p95 sous 2 s', authSummary.p95 < 2000, `${authSummary.p95} ms`);
  check(
    'aucune réponse 401 (session stable sous charge)',
    !authSummary.statuts['401'],
    JSON.stringify(authSummary.statuts)
  );

  // --- 3. Limiteur de débit ----------------------------------------------
  console.log('\n== Limiteur de débit (25 tentatives/minute par IP) ==');
  const budget = 40;
  const authBurst = await burst(
    budget,
    '/api/v1/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `inconnu-${Date.now()}@example.com`, password: 'MauvaisMotDePasse!2026' }),
    }
  );
  const refused = authBurst.filter((r) => r.status === 429).length;
  const rejected = authBurst.filter((r) => r.status === 401).length;
  check('le limiteur renvoie 429', refused > 0, `${refused} refus sur ${budget}`);
  check('les premières tentatives sont traitées', rejected > 0, `${rejected} réponse(s) 401`);
  check('aucune 5xx pendant la rafale', !authBurst.some((r) => r.status >= 500));

  // --- 4. Nettoyage -------------------------------------------------------
  console.log('\n== Nettoyage ==');
  const removal = await fetch(`${BASE}/api/v1/auth/delete-account`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ password, confirmationText: 'SUPPRIMER' }),
  });
  check('compte de charge supprimé', removal.status === 200, `HTTP ${removal.status}`);

  console.log(`\n${passed} réussite(s), ${failed} échec(s).`);
  if (failed === 0) console.log('TOUT OK');
  else process.exitCode = 1;
}

main().catch((error) => {
  console.error('Échec du test de charge :', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
