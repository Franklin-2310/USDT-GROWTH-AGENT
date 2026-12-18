/**
 * Phase 12 — recette de bout en bout (passage au réel, sans aucun ordre réel).
 *
 * Prérequis : serveur local en mémoire, drapeau réel activé, e-mail en mode aperçu :
 *   PORT=4350 DATABASE_URL= BREVO_API_KEY= RESEND_API_KEY= NODE_ENV=production \
 *     REAL_TRADING_ENABLED=true REAL_MAX_ORDER_USDT=100 REAL_MAX_DAILY_USDT=250 \
 *     REAL_MAX_ORDERS_PER_DAY=4 REAL_MANDATE_HOURS=2 npx tsx server.ts
 *   PHASE12_BASE_URL=http://127.0.0.1:4350 node tests/phase12_e2e_check.mjs
 */
const BASE = (process.env.PHASE12_BASE_URL || 'http://127.0.0.1:4350').replace(/\/$/, '');
const PHRASES = { connect: 'JE COMPRENDS LES RISQUES', arm: 'ACTIVER LE TRADING REEL', order: 'CONFIRMER ORDRE REEL' };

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
  const email = `qa-real-${Date.now()}@example.com`;
  const password = 'TestPass#2026x';
  const reg = await req('/api/v1/auth/register', { method: 'POST', body: { email, password, displayName: 'QA Real', language: 'fr' } });
  check('compte de test créé (mode aperçu)', reg.status === 201 && Boolean(reg.json?.token), `HTTP ${reg.status} ${reg.text.slice(0, 120)}`);
  let token = reg.json?.token;
  const verifyCode = reg.json?.verificationDelivery?.previewCode;
  const verify = await req('/api/v1/auth/verify-email', { token, method: 'POST', body: { code: verifyCode } });
  check('e-mail vérifié', verify.status === 200 && verify.json?.user?.emailVerified === true, `HTTP ${verify.status}`);

  const unauth = await req('/api/v1/real');
  check('GET /real sans session refusé (401)', unauth.status === 401, `HTTP ${unauth.status}`);

  const initial = await req('/api/v1/real', { token });
  check('espace réel servi et activé par drapeau', initial.status === 200 && initial.json?.enabled === true, `HTTP ${initial.status}`);
  check(
    'plafonds serveur appliqués',
    initial.json?.limits?.maxOrderUsdt === 100 &&
      initial.json?.limits?.maxDailyUsdt === 250 &&
      initial.json?.limits?.maxOrdersPerDay === 4 &&
      initial.json?.limits?.mandateHours === 2,
    JSON.stringify(initial.json?.limits)
  );
  check('aucune connexion ni mandat au départ', initial.json?.connections?.length === 0 && initial.json?.mandate === null && initial.json?.orders?.length === 0);
  check('phrases et avertissement exposés', initial.json?.phrases?.order === PHRASES.order && typeof initial.json?.disclaimer === 'string');

  // --- Connexion réelle : refus avant tout appel réseau ---
  const wrongPwd = await req('/api/v1/real/connections/binance/connect', {
    token,
    method: 'POST',
    body: {
      apiKey: 'fakekey123', apiSecret: 'fakesecret123', requestedPermissions: ['READ', 'TRADE'],
      acceptRisk: true, confirmText: PHRASES.connect, password: 'MauvaisMotDePasse#1',
    },
  });
  check('connexion réelle : mauvais mot de passe refusé (403)', wrongPwd.status === 403, `HTTP ${wrongPwd.status}`);

  const badPhrase = await req('/api/v1/real/connections/binance/connect', {
    token,
    method: 'POST',
    body: {
      apiKey: 'fakekey123', apiSecret: 'fakesecret123', requestedPermissions: ['READ', 'TRADE'],
      acceptRisk: true, confirmText: 'OUI', password,
    },
  });
  check('connexion réelle : phrase incorrecte refusée (400)', badPhrase.status === 400, `HTTP ${badPhrase.status}`);

  const withdraw = await req('/api/v1/real/connections/binance/connect', {
    token,
    method: 'POST',
    body: {
      apiKey: 'fakekey123', apiSecret: 'fakesecret123', requestedPermissions: ['READ', 'TRADE', 'WITHDRAW'],
      acceptRisk: true, confirmText: PHRASES.connect, password,
    },
  });
  check('permission WITHDRAW strictement refusée (400)', withdraw.status === 400 && withdraw.json?.code === 'FORBIDDEN_WITHDRAW', `HTTP ${withdraw.status} ${withdraw.text.slice(0, 100)}`);

  const noTrade = await req('/api/v1/real/connections/binance/connect', {
    token,
    method: 'POST',
    body: {
      apiKey: 'fakekey123', apiSecret: 'fakesecret123', requestedPermissions: ['READ'],
      acceptRisk: true, confirmText: PHRASES.connect, password,
    },
  });
  check('permission TRADE obligatoire (400)', noTrade.status === 400 && noTrade.json?.code === 'INVALID_REAL_PERMISSIONS', `HTTP ${noTrade.status}`);

  // Clés factices : la validation CCXT doit échouer et ne rien enregistrer.
  const fakeKeys = await req('/api/v1/real/connections/binance/connect', {
    token,
    method: 'POST',
    body: {
      apiKey: 'fakekey123456', apiSecret: 'fakesecret123456', requestedPermissions: ['READ', 'TRADE'],
      acceptRisk: true, confirmText: PHRASES.connect, password,
    },
  });
  check('clés invalides refusées à la validation (502)', fakeKeys.status === 502, `HTTP ${fakeKeys.status} ${fakeKeys.text.slice(0, 140)}`);
  const afterFail = await req('/api/v1/real', { token });
  check('aucune connexion enregistrée après échec', afterFail.json?.connections?.length === 0);
  check('message d’erreur sans secret', !fakeKeys.text.includes('fakesecret123456'));

  // --- Mandat impossible sans connexion ---
  const armNoConn = await req('/api/v1/real/arm', {
    token,
    method: 'POST',
    body: { password, confirmText: PHRASES.arm, maxOrderUsdt: 20, maxDailyUsdt: 40, maxOrdersPerDay: 2 },
  });
  check('armement refusé sans connexion valide (409)', armNoConn.status === 409, `HTTP ${armNoConn.status}`);

  // --- Ordre : validations même sans mandat ---
  const orderWrongPhrase = await req('/api/v1/real/orders', {
    token,
    method: 'POST',
    body: { connectionId: 'rconn-x', symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 10, password, confirmText: 'non' },
  });
  check('ordre réel : phrase incorrecte refusée (400)', orderWrongPhrase.status === 400, `HTTP ${orderWrongPhrase.status}`);

  const orderWrongPwd = await req('/api/v1/real/orders', {
    token,
    method: 'POST',
    body: { connectionId: 'rconn-x', symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 10, password: 'Mauvais#2026', confirmText: PHRASES.order },
  });
  check('ordre réel : mauvais mot de passe refusé (403)', orderWrongPwd.status === 403, `HTTP ${orderWrongPwd.status}`);

  const orderNoMandate = await req('/api/v1/real/orders', {
    token,
    method: 'POST',
    body: { connectionId: 'rconn-x', symbol: 'BTC/USDT', side: 'BUY', type: 'MARKET', amountUsdt: 10, password, confirmText: PHRASES.order },
  });
  check('ordre réel sans mandat armé refusé (409)', orderNoMandate.status === 409, `HTTP ${orderNoMandate.status} ${orderNoMandate.text.slice(0, 100)}`);

  const snapAfter = await req('/api/v1/real', { token });
  check('aucun ordre réel enregistré', snapAfter.json?.orders?.length === 0 && snapAfter.json?.mandate === null);

  const disarm = await req('/api/v1/real/disarm', { token, method: 'POST', body: {} });
  const halt = await req('/api/v1/real/halt', { token, method: 'POST', body: {} });
  check('désarmement et arrêt d’urgence sans effet néfaste', disarm.status === 200 && disarm.json?.changed === false && halt.status === 200 && halt.json?.changed === false);

  // --- Compte DEMO : réel interdit ---
  const demo = await req('/api/v1/auth/demo', { method: 'POST', body: { language: 'fr' } });
  const demoToken = demo.json?.token;
  const demoReal = await req('/api/v1/real', { token: demoToken });
  check('compte DEMO : trading réel désactivé', demoReal.status === 200 && demoReal.json?.enabled === false && String(demoReal.json?.disabledReason).includes('DEMO'));
  const demoArm = await req('/api/v1/real/arm', {
    token: demoToken,
    method: 'POST',
    body: { password: 'x', confirmText: PHRASES.arm },
  });
  check('compte DEMO : armement refusé (403)', demoArm.status === 403, `HTTP ${demoArm.status}`);

  // --- Nettoyage du compte de test ---
  const del = await req('/api/v1/auth/delete-account', { token, method: 'POST', body: { confirmationText: 'SUPPRIMER', password } });
  check('compte de test supprimé', del.status === 200 && del.json?.deleted === true, `HTTP ${del.status}`);

  console.log(`\nPhase 12 E2E: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('ERREUR', error);
  process.exit(1);
});
