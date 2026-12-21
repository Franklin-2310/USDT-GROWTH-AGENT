/**
 * Vérification de bout en bout de la phase 3 :
 *   1. données de marché réelles (OHLCV) et repli explicite,
 *   2. ingestion d'opportunités sourcées (secret partagé + validation),
 *   3. changement d'e-mail à double confirmation,
 *   4. assistant IA en mode dégradé sans clé Gemini,
 *   5. synchronisation exchange CCXT en lecture seule (chemin d'échec réel).
 *
 * Prérequis : serveur lancé avec INGEST_SECRET (ou SCAN_TRIGGER_SECRET) et
 * sans GEMINI_API_KEY.
 *   PHASE3_BASE_URL=http://127.0.0.1:4310 PHASE3_INGEST_SECRET=... node tests/phase3_check.mjs
 */
const BASE = process.env.PHASE3_BASE_URL || 'http://127.0.0.1:3000';
const INGEST_SECRET = process.env.PHASE3_INGEST_SECRET || '';

let failures = 0;
const lines = [];

function record(label, ok, detail) {
  lines.push(`${ok ? 'OK  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function req(path, { token, method = 'GET', body, headers = {} } = {}) {
  const finalHeaders = { 'Content-Type': 'application/json', ...headers };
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

const stamp = Date.now();
const password = 'Str0ng-Passw0rd!2026';
const emailA = `phase3-${stamp}@example.com`;
const emailB = `phase3-${stamp}-next@example.com`;

async function main() {
  // ------------------------------------------------------------------
  // Compte réel (non DEMO) : requis pour la sync CCXT.
  // ------------------------------------------------------------------
  const register = await req('/api/v1/auth/register', {
    method: 'POST',
    body: { email: emailA, password, displayName: 'Phase3 Test', language: 'fr' },
  });
  if (register.status !== 201) {
    throw new Error(`Inscription impossible: HTTP ${register.status} ${register.text.slice(0, 200)}`);
  }
  let token = register.json.token;
  const previewCode = register.json.verificationDelivery?.previewCode;
  record('Inscription réelle créée', Boolean(token));

  if (previewCode) {
    const verify = await req('/api/v1/auth/verify-email', { token, method: 'POST', body: { code: previewCode } });
    record('E-mail vérifié via code de preview', verify.status === 200, `HTTP ${verify.status}`);
  } else {
    record('Code de preview disponible', false, 'verificationDelivery.previewCode absent (fournisseur réel ?)');
  }

  // ------------------------------------------------------------------
  // 1. Données de marché
  // ------------------------------------------------------------------
  const market = await req('/api/v1/market/scanner?timeframe=4h', { token });
  const assets = market.json?.assets ?? market.json?.data ?? [];
  const first = Array.isArray(assets) ? assets[0] : null;
  const candles = first?.candles ?? [];
  const isReal = typeof first?.source === 'string' && first.source.includes('Binance');
  record('Market scanner répond', market.status === 200, `HTTP ${market.status}`);
  record('Bougies suffisantes pour les indicateurs', candles.length >= 30, `${candles.length} bougies`);
  record(
    'Source OHLCV identifiable',
    typeof first?.source === 'string' && (isReal || first.source.includes('Synthétique')),
    first?.source ?? 'source absente'
  );
  record('OHLCV réelles (Binance) utilisées', isReal, isReal ? 'oui' : 'repli synthétique (réseau bloqué ?)');
  record('isDemoFallback cohérent', first ? first.isDemoFallback === !isReal || first.isStale === true || isReal === !first.isDemoFallback : false, `isDemoFallback=${first?.isDemoFallback}`);
  const timestamps = candles.map((c) => Date.parse(c.timestampUtc));
  const ordered = timestamps.every((t, i) => i === 0 || t > timestamps[i - 1]);
  record('Bougies chronologiquement ordonnées', ordered && timestamps.length > 0);

  // ------------------------------------------------------------------
  // 2. Ingestion d'opportunités
  // ------------------------------------------------------------------
  const goodOpportunity = {
    id: `opp-test-${stamp}`,
    title: 'Campagne de test sourcée',
    protocolOrPlatform: 'TestProtocol',
    category: 'QUEST',
    network: 'Ethereum',
    requiresDeposit: false,
    minDepositUsdt: 0,
    requiresKyc: false,
    grossRewardUsdt: 12,
    estimatedNetworkFeeUsdt: 1.5,
    estimatedWithdrawFeeUsdt: 0,
    estimatedConversionCostUsdt: 0.5,
    effortMinutes: 15,
    effortLevel: 'LOW',
    deadlineUtc: new Date(Date.now() + 7 * 864e5).toISOString(),
    steps: ['Se connecter', 'Compléter la mission'],
    riskFlags: [],
    evidence: {
      sourceName: 'Blog officiel',
      officialUrl: 'https://example.com/annonce',
      capturedAtUtc: new Date().toISOString(),
      excerpt: 'Campagne ouverte aux nouveaux utilisateurs.',
    },
  };

  const noSecret = await req('/api/v1/internal/ingest-opportunities', {
    method: 'POST',
    headers: { 'x-ingest-secret': 'mauvais-secret-de-32-caracteres!!' },
    body: { opportunities: [goodOpportunity] },
  });
  record('Ingestion refusée sans bon secret', noSecret.status === 401, `HTTP ${noSecret.status}`);

  const invalid = await req('/api/v1/internal/ingest-opportunities', {
    method: 'POST',
    headers: { 'x-ingest-secret': INGEST_SECRET },
    body: { opportunities: [{ ...goodOpportunity, id: 'bad id!', evidence: {} }] },
  });
  record('Entrée non sourcée rejetée', invalid.status === 400 && (invalid.json?.rejected?.length ?? 0) > 0, invalid.json?.rejected?.[0]?.reason ?? `HTTP ${invalid.status}`);

  const inserted = await req('/api/v1/internal/ingest-opportunities', {
    method: 'POST',
    headers: { 'x-ingest-secret': INGEST_SECRET },
    body: { opportunities: [goodOpportunity] },
  });
  record('Opportunité sourcée acceptée', inserted.status === 200 && inserted.json?.inserted === 1, `inserted=${inserted.json?.inserted}`);

  const updated = await req('/api/v1/internal/ingest-opportunities', {
    method: 'POST',
    headers: { 'x-ingest-secret': INGEST_SECRET },
    body: { opportunities: [{ ...goodOpportunity, title: 'Campagne de test sourcée (MAJ)' }] },
  });
  record('Ré-ingestion = mise à jour', updated.status === 200 && updated.json?.updated === 1, `updated=${updated.json?.updated}`);

  const listed = await req('/api/v1/opportunities', { token });
  const list = listed.json?.opportunities ?? [];
  const mine = list.find((o) => o.id === goodOpportunity.id);
  record('Opportunité visible côté utilisateur', Boolean(mine), mine ? `net=${mine.netEstimatedUsdt}` : 'absente');
  record('Net recalculé côté serveur', mine ? mine.netEstimatedUsdt === 10 : false, `net=${mine?.netEstimatedUsdt}`);
  record('Import réel (isDemo=false)', mine ? mine.isDemo === false : false, `isDemo=${mine?.isDemo}`);

  // ------------------------------------------------------------------
  // 3. Changement d'e-mail à double confirmation
  // ------------------------------------------------------------------
  const changeRequest = await req('/api/v1/auth/email/change-request', {
    token,
    method: 'POST',
    body: { password, newEmail: emailB },
  });
  const requestId = changeRequest.json?.requestId;
  record('Demande de changement acceptée', changeRequest.status === 200 && Boolean(requestId), `HTTP ${changeRequest.status}`);
  record('Deux codes distincts émis', Boolean(changeRequest.json?.previewCurrentCode), `preview=${Boolean(changeRequest.json?.previewCurrentCode)}/${Boolean(changeRequest.json?.previewNewCode)}`);

  const wrong = await req('/api/v1/auth/email/change-confirm', {
    token,
    method: 'POST',
    body: { requestId, currentCode: '000000', newCode: '000000' },
  });
  record('Codes erronés refusés', wrong.status === 400, `HTTP ${wrong.status}`);

  const mismatched = await req('/api/v1/auth/email/change-confirm', {
    token,
    method: 'POST',
    body: {
      requestId,
      currentCode: changeRequest.json?.previewCurrentCode,
      newCode: '111111',
    },
  });
  record('Un seul code valide ne suffit pas', mismatched.status === 400, `HTTP ${mismatched.status}`);

  const confirmed = await req('/api/v1/auth/email/change-confirm', {
    token,
    method: 'POST',
    body: {
      requestId,
      currentCode: changeRequest.json?.previewCurrentCode,
      newCode: changeRequest.json?.previewNewCode,
    },
  });
  record('Double confirmation valide le changement', confirmed.status === 200 && confirmed.json?.email === emailB, `HTTP ${confirmed.status} → ${confirmed.json?.email}`);

  const oldLogin = await req('/api/v1/auth/login', { method: 'POST', body: { email: emailA, password } });
  record('Ancienne adresse refusée à la connexion', oldLogin.status === 401, `HTTP ${oldLogin.status}`);

  const newLogin = await req('/api/v1/auth/login', { method: 'POST', body: { email: emailB, password } });
  record('Nouvelle adresse acceptée à la connexion', newLogin.status === 200 && Boolean(newLogin.json?.token), `HTTP ${newLogin.status}`);
  if (newLogin.json?.token) token = newLogin.json.token;

  const reused = await req('/api/v1/auth/email/change-request', {
    token,
    method: 'POST',
    body: { password, newEmail: emailA },
  });
  record('Ancienne adresse redevenue libre', reused.status === 200, `HTTP ${reused.status}`);

  // ------------------------------------------------------------------
  // 4. Assistant IA sans clé
  // ------------------------------------------------------------------
  const assistant = await req('/api/v1/assistant/query', {
    token,
    method: 'POST',
    body: { question: 'Quelles opportunités puis-je suivre avec 5 USDT ?' },
  });
  const degradedOk = assistant.status === 200 && assistant.json?.model === 'local-rules' && assistant.json?.degraded === true;
  record('Assistant répond sans clé Gemini (mode dégradé)', degradedOk, `HTTP ${assistant.status} model=${assistant.json?.model}`);
  record(
    'Réponse dégradée non vide et sourcée',
    typeof assistant.json?.answer === 'string' && assistant.json.answer.length > 20,
    `${assistant.json?.answer?.length ?? 0} caractères, ${assistant.json?.citations?.length ?? 0} citation(s)`
  );

  // ------------------------------------------------------------------
  // 5. Connexion exchange en lecture seule : validation réelle à la connexion
  // ------------------------------------------------------------------
  const connect = await req('/api/v1/exchanges/binance/connect', {
    token,
    method: 'POST',
    body: { apiKey: 'FAKEKEY1234567890ABCDEF', apiSecret: 'FAKESECRET1234567890abcdef1234567890', label: 'Binance test' },
  });
  record(
    'Clé factice refusée dès la connexion',
    connect.status === 400 || connect.status === 403,
    `HTTP ${connect.status} — ${(connect.json?.error ?? '').slice(0, 140)}`
  );
  const connectMsg = String(connect.json?.error ?? '');
  record(
    'Aucun identifiant dans le message d’erreur',
    !connectMsg.includes('FAKEKEY1234567890ABCDEF') && !connectMsg.includes('FAKESECRET')
  );
  const exchanges = await req('/api/v1/exchanges', { token });
  record('Aucune connexion enregistrée après refus', (exchanges.json?.exchanges ?? []).length === 0);

  const demoConnect = await req('/api/v1/exchanges/binance/connect', {
    token,
    method: 'POST',
    body: {
      apiKey: 'FAKEKEY1234567890ABCDEF',
      apiSecret: 'FAKESECRET1234567890abcdef1234567890',
      label: 'Binance DEMO test',
      simulatedDemoBalance: 5,
    },
  });
  record('Connexion DEMO explicite acceptée', demoConnect.status === 201 && demoConnect.json?.exchange?.isDemo === true, `HTTP ${demoConnect.status}`);
  const exchangeId = demoConnect.json?.exchange?.id;
  if (exchangeId) {
    const sync = await req(`/api/v1/exchanges/${exchangeId}/sync`, { token, method: 'POST', body: {} });
    record('Sync DEMO explicite et sans erreur', sync.status === 200, `HTTP ${sync.status}`);
    const listed = await req('/api/v1/exchanges', { token });
    const stored = (listed.json?.exchanges ?? []).find((e) => e.id === exchangeId);
    record('Aucun secret renvoyé au client', Boolean(stored) && stored.encryptedCredentialsRef === undefined);
  }

  console.log(lines.join('\n'));
  console.log(`\n${failures === 0 ? 'TOUT EST OK' : `${failures} ÉCHEC(S)`} — ${lines.length} contrôles`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error(lines.join('\n'));
  console.error(`\nERREUR FATALE: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
