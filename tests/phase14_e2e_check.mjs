/**
 * Phase 14 — recette HTTP (robots réels automatiques, sans aucun ordre réel).
 *
 * Prérequis : serveur local en mémoire, trading réel activé, e-mail en aperçu :
 *   PORT=4362 DATABASE_URL= BREVO_API_KEY= RESEND_API_KEY= NODE_ENV=production \
 *     REAL_TRADING_ENABLED=true npx tsx server.ts
 *   PHASE14_BASE_URL=http://127.0.0.1:4362 node tests/phase14_e2e_check.mjs
 */
const BASE = (process.env.PHASE14_BASE_URL || 'http://127.0.0.1:4362').replace(/\/$/, '');
const PHRASES = {
  connect: 'JE COMPRENDS LES RISQUES',
  arm: 'ACTIVER LE TRADING REEL',
  auto: 'AUTORISER LES ROBOTS REELS',
};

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
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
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
  const email = `qa-auto-${Date.now()}@example.com`;
  const password = 'TestPass#2026x';
  const reg = await req('/api/v1/auth/register', {
    method: 'POST',
    body: { email, password, displayName: 'QA Auto', language: 'fr' },
  });
  check('compte de test créé', reg.status === 201 && Boolean(reg.json?.token), `HTTP ${reg.status} ${reg.text.slice(0, 120)}`);
  const token = reg.json?.token;
  const verify = await req('/api/v1/auth/verify-email', {
    token,
    method: 'POST',
    body: { code: reg.json?.verificationDelivery?.previewCode },
  });
  check('e-mail vérifié', verify.status === 200 && verify.json?.user?.emailVerified === true, `HTTP ${verify.status}`);

  const real = await req('/api/v1/real', { token });
  check('espace réel activé', real.status === 200 && real.json?.enabled === true, `HTTP ${real.status}`);
  check('phrase auto exposée', real.json?.phrases?.auto === PHRASES.auto);
  check('aucune connexion réelle au départ', real.json?.connections?.length === 0);

  const bots = await req('/api/v1/bots', { token });
  check('espace robots servi', bots.status === 200 && Array.isArray(bots.json?.runs));
  check(
    'mode réel indisponible sans connexion, raison donnée',
    bots.json?.realAuto?.available === false &&
      typeof bots.json?.realAuto?.reason === 'string' &&
      bots.json.realAuto.reason.length > 0,
    JSON.stringify(bots.json?.realAuto)
  );
  check('phrase auto dans l’espace robots', bots.json?.realAuto?.phrase === PHRASES.auto);

  // Mandat auto : refus tant qu'aucune connexion réelle n'existe.
  const autoWrongPwd = await req('/api/v1/real/arm-auto', {
    token,
    method: 'POST',
    body: { password: 'MauvaisMotDePasse#1', confirmText: PHRASES.auto },
  });
  check('mandat auto : mauvais mot de passe refusé (403)', autoWrongPwd.status === 403, `HTTP ${autoWrongPwd.status}`);

  const autoWrongPhrase = await req('/api/v1/real/arm-auto', {
    token,
    method: 'POST',
    body: { password, confirmText: PHRASES.arm },
  });
  check(
    'mandat auto : phrase manuelle refusée (400)',
    autoWrongPhrase.status === 400 && autoWrongPhrase.json?.code === 'CONFIRM_PHRASE_REQUIRED',
    `HTTP ${autoWrongPhrase.status} ${autoWrongPhrase.text.slice(0, 100)}`
  );

  const autoNoConn = await req('/api/v1/real/arm-auto', {
    token,
    method: 'POST',
    body: { password, confirmText: PHRASES.auto },
  });
  check('mandat auto : connexion requise (409)', autoNoConn.status === 409, `HTTP ${autoNoConn.status} ${autoNoConn.text.slice(0, 100)}`);

  const afterArm = await req('/api/v1/real', { token });
  check('mandat non armé après refus', afterArm.json?.mandate === null);

  // Démarrage d'un robot réel : refus contrôlés avant tout appel exchange.
  const runBody = {
    modelId: 'BALANCED',
    symbol: 'BTC/USDT',
    timeframe: '4h',
    virtualCapitalUsdt: 100,
    executionMode: 'REAL',
  };
  const noPhrase = await req('/api/v1/bots/runs', {
    token,
    method: 'POST',
    body: { ...runBody, password, confirmText: 'OUI', connectionId: 'rconn-x' },
  });
  check(
    'robot réel : phrase incorrecte refusée (400)',
    noPhrase.status === 400 && noPhrase.json?.code === 'CONFIRM_PHRASE_REQUIRED',
    `HTTP ${noPhrase.status} ${noPhrase.text.slice(0, 120)}`
  );

  const badPwd = await req('/api/v1/bots/runs', {
    token,
    method: 'POST',
    body: { ...runBody, password: 'MauvaisMotDePasse#1', confirmText: PHRASES.auto, connectionId: 'rconn-x' },
  });
  check('robot réel : mauvais mot de passe refusé (403)', badPwd.status === 403, `HTTP ${badPwd.status}`);

  const noConn = await req('/api/v1/bots/runs', {
    token,
    method: 'POST',
    body: { ...runBody, password, confirmText: PHRASES.auto, connectionId: 'rconn-x' },
  });
  check('robot réel : connexion inconnue refusée (404)', noConn.status === 404, `HTTP ${noConn.status} ${noConn.text.slice(0, 100)}`);

  const after = await req('/api/v1/bots', { token });
  check('aucun robot créé après refus', after.json?.runs?.length === 0);
  check('aucun ordre réel enregistré', (await req('/api/v1/real', { token })).json?.orders?.length === 0);

  // Le tick interne reste protégé par le secret.
  const tickNoSecret = await req('/api/v1/internal/bots/tick', { method: 'POST', body: {} });
  check('tick interne sans secret refusé (401 ou 503)', tickNoSecret.status === 401 || tickNoSecret.status === 503, `HTTP ${tickNoSecret.status}`);

  console.log('');
  console.log(`${passed}/${passed + failed} contrôles réussis`);
  if (failed > 0) {
    console.log('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('Erreur fatale du test :', error);
  process.exit(1);
});
