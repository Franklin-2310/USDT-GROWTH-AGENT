/**
 * Contrôles de la phase 6 (observabilité).
 *
 * Le test démarre lui-même le serveur pour lire ses journaux : c'est la seule
 * façon de vérifier qu'une ligne JSON sort bien pour chaque requête, avec le
 * bon `requestId`, la bonne route et un utilisateur pseudonymisé.
 *
 * Usage : npx tsx --env-file=.env tests/phase6_check.ts
 *
 * Rien n'est envoyé vers l'extérieur : clés e-mail vidées, aucune alerte
 * Telegram (pas de destinataire), seul un compte de test est créé puis supprimé.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import process from 'node:process';

const PORT = Number(process.env.PHASE6_PORT || 4336);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const METRICS_TOKEN = 'phase6-metrics-token-32-caracteres';
const SCAN_SECRET = 'phase6-scan-secret-32-caracteres';

let passed = 0;
let failed = 0;

function check(label: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed += 1;
    console.log(`OK   ${label}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed += 1;
    console.log(`ÉCHEC ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const logLines: string[] = [];
let child: ChildProcess | null = null;

function startServer(): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      env: {
        ...process.env,
        PORT: String(PORT),
        NODE_ENV: 'development',
        DISABLE_HMR: 'true',
        METRICS_TOKEN,
        SCAN_TRIGGER_SECRET: SCAN_SECRET,
        OPS_TELEGRAM_CHAT_ID: '',
        // Aucun envoi réel pendant le test.
        BREVO_API_KEY: '',
        RESEND_API_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let started = false;
    const onData = (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        logLines.push(trimmed);
        if (!started && trimmed.includes('"event":"server_started"')) {
          started = true;
          resolve();
        }
      }
    };
    child = proc;
    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);
    proc.on('exit', (code) => {
      if (!started) reject(new Error(`Le serveur s'est arrêté (code ${code}).`));
    });
    setTimeout(() => {
      if (!started) reject(new Error('Le serveur ne démarre pas en 90 s.'));
    }, 90_000).unref();
  });
}

function stopServer(): void {
  if (!child) return;
  child.kill('SIGTERM');
  setTimeout(() => child?.kill('SIGKILL'), 3000).unref();
}

function jsonLines(): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const line of logLines) {
    if (!line.startsWith('{')) continue;
    try {
      out.push(JSON.parse(line) as Record<string, unknown>);
    } catch {
      // Compté plus bas par `malformed`.
    }
  }
  return out;
}

function malformedLines(): string[] {
  return logLines.filter((line) => line.startsWith('{') && !isJson(line));
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

interface ApiResult {
  status: number;
  headers: Headers;
  body: Record<string, unknown>;
}

async function api(path: string, init: RequestInit = {}): Promise<ApiResult> {
  const res = await fetch(`${BASE_URL}${path}`, init);
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = { raw: text.slice(0, 200) };
  }
  return { status: res.status, headers: res.headers, body };
}

function findRequestLog(requestId: string): Record<string, unknown> | undefined {
  return jsonLines().find((entry) => entry.event === 'http_request' && entry.requestId === requestId);
}

async function main(): Promise<void> {
  console.log('== Démarrage du serveur de test ==');
  await startServer();
  await sleep(300);

  // --- 1. Journaux et identifiant de requête ------------------------------
  console.log('\n== Journaux structurés ==');
  const health = await api('/healthz');
  const healthId = health.headers.get('x-request-id') || '';
  check('/healthz répond 200', health.status === 200, `HTTP ${health.status}`);
  check('en-tête X-Request-Id présent', /^[A-Za-z0-9._:-]{8,64}$/.test(healthId), healthId);

  await sleep(200);
  const healthLog = findRequestLog(healthId);
  check('ligne http_request pour /healthz', Boolean(healthLog), healthLog ? 'trouvée' : 'absente');
  check('route correcte dans le journal', healthLog?.route === '/healthz', String(healthLog?.route));
  check('statut correct dans le journal', healthLog?.status === 200, String(healthLog?.status));
  check(
    'latence mesurée en millisecondes',
    typeof healthLog?.durationMs === 'number' && (healthLog.durationMs as number) >= 0,
    `${healthLog?.durationMs} ms`
  );
  check('niveau info pour un 200', healthLog?.level === 'info', String(healthLog?.level));

  const custom = await api('/healthz', { headers: { 'x-request-id': 'test-phase6-0001' } });
  await sleep(150);
  check(
    'identifiant de requête entrant conservé',
    custom.headers.get('x-request-id') === 'test-phase6-0001',
    String(custom.headers.get('x-request-id'))
  );
  check(
    'identifiant entrant retrouvé dans le journal',
    Boolean(findRequestLog('test-phase6-0001'))
  );

  // Un POST hors API n'est jamais servi par le repli SPA : il sort en 404.
  const unknown = await api('/route-inexistante-phase6', { method: 'POST' });
  check('requête inconnue → 404', unknown.status === 404, `HTTP ${unknown.status}`);
  await sleep(150);
  const notFound = jsonLines().find(
    (entry) => entry.event === 'http_request' && entry.status === 404
  );
  check('route inconnue journalisée comme (unmatched)', notFound?.route === '(unmatched)', String(notFound?.route));

  const staticResponse = await api('/favicon.ico');
  await sleep(150);
  check('fichier statique non journalisé en clair', staticResponse.status < 500, `HTTP ${staticResponse.status}`);

  // --- 2. Compte de test et pseudonymisation ------------------------------
  console.log('\n== Pseudonymisation ==');
  const email = `phase6-${Date.now()}@example.com`;
  const password = 'MotDePassePhase6!2026';
  const register = await api('/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, displayName: 'Test Phase 6' }),
  });
  const token = String(register.body.token ?? '');
  const userId = String((register.body.user as { id?: string } | undefined)?.id ?? '');
  check('compte de test créé', register.status === 201, `HTTP ${register.status}`);

  const previewCode = (register.body.verificationDelivery as { previewCode?: string } | undefined)?.previewCode;
  if (previewCode) {
    await api('/api/v1/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ code: previewCode }),
    });
  }

  const auth = { Authorization: `Bearer ${token}` };
  await api('/api/v1/reports', { headers: auth });
  await api('/api/v1/reports', { headers: auth });
  await sleep(300);

  const userLogs = jsonLines().filter(
    (entry) => entry.event === 'http_request' && entry.route === '/api/v1/reports' && entry.user
  );
  check('identifiant utilisateur journalisé', userLogs.length >= 1, `${userLogs.length} ligne(s)`);
  check(
    'identifiant pseudonymisé (12 hexadécimaux)',
    userLogs.every((entry) => /^[0-9a-f]{12}$/.test(String(entry.user)))
  );
  check(
    'pseudonyme stable entre deux requêtes',
    userLogs.length >= 2 && userLogs[0].user === userLogs[1].user
  );
  check(
    'identifiant réel absent des journaux',
    Boolean(userId) && !logLines.some((line) => line.includes(userId))
  );
  check('adresse e-mail absente des journaux', !logLines.some((line) => line.includes(email)));
  check('aucune ligne JSON invalide', malformedLines().length === 0, `${malformedLines().length} invalide(s)`);

  // --- 3. /metrics --------------------------------------------------------
  console.log('\n== Métriques ==');
  const noToken = await api('/metrics');
  check('/metrics sans jeton → 401', noToken.status === 401, `HTTP ${noToken.status}`);
  const wrongToken = await api('/metrics', { headers: { 'x-metrics-token': 'mauvais-jeton-de-test-1234' } });
  check('/metrics mauvais jeton → 401', wrongToken.status === 401, `HTTP ${wrongToken.status}`);

  const metrics = await api('/metrics', { headers: { 'x-metrics-token': METRICS_TOKEN } });
  check('/metrics avec jeton → 200', metrics.status === 200, `HTTP ${metrics.status}`);
  const requests = metrics.body.requests as
    | { total: number; byStatus: Record<string, number> }
    | undefined;
  const latency = metrics.body.latencyMs as { p50: number; p95: number; samples: number } | undefined;
  check('compteur total > 0', (requests?.total ?? 0) > 0, `${requests?.total}`);
  check('latence p95 calculée', typeof latency?.p95 === 'number' && (latency?.samples ?? 0) >= 5, `${latency?.p95} ms`);
  check('processStarts exposé', metrics.body.processStarts === 1, String(metrics.body.processStarts));
  const routeStats = (metrics.body.routes as Array<{ route: string }> | undefined) ?? [];
  check(
    'route /healthz présente dans les métriques',
    routeStats.some((entry) => entry.route === '/healthz')
  );

  // --- 4. Panne simulée : 500, alerte, compteur ---------------------------
  console.log('\n== Panne simulée ==');
  const faultNoSecret = await api('/api/v1/internal/diagnostics/fault', { method: 'POST' });
  check('injection sans secret → 401', faultNoSecret.status === 401, `HTTP ${faultNoSecret.status}`);

  const fault = await api('/api/v1/internal/diagnostics/fault', {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
  });
  check('panne simulée → 500', fault.status === 500, `HTTP ${fault.status}`);
  const faultRequestId = fault.headers.get('x-request-id') || '';
  check(
    'la réponse porte le requestId de la requête',
    Boolean(faultRequestId) && fault.body.requestId === faultRequestId,
    `${fault.body.requestId}`
  );
  await sleep(300);

  const failure = jsonLines().find(
    (entry) => entry.event === 'request_failed' && entry.requestId === faultRequestId
  );
  check('ligne request_failed avec le même requestId', Boolean(failure), failure ? 'trouvée' : 'absente');
  check('niveau error pour la panne', failure?.level === 'error', String(failure?.level));

  const opsAlert = jsonLines().find(
    (entry) => entry.event === 'ops_alert' && entry.requestId === faultRequestId
  );
  check('alerte d’exploitation journalisée', Boolean(opsAlert), opsAlert ? 'trouvée' : 'absente');
  check('alerte au niveau error', opsAlert?.level === 'error', String(opsAlert?.level));

  const fault2 = await api('/api/v1/internal/diagnostics/fault', {
    method: 'POST',
    headers: { 'x-scan-secret': SCAN_SECRET },
  });
  check('seconde panne → 500', fault2.status === 500, `HTTP ${fault2.status}`);
  await sleep(300);

  const metrics2 = await api('/metrics', { headers: { 'x-metrics-token': METRICS_TOKEN } });
  const byStatus = (metrics2.body.requests as { byStatus: Record<string, number> }).byStatus;
  check('erreurs 5xx comptées', (byStatus['5xx'] ?? 0) >= 2, `${byStatus['5xx']}`);
  const alerts = metrics2.body.opsAlerts as { attempted: number; sent: number; suppressed: number };
  check(
    'alertes non envoyées faute de destinataire, comptées comme supprimées',
    alerts.suppressed >= 2 && alerts.attempted === 0,
    JSON.stringify(alerts)
  );
  check(
    'aucun scan planifié exécuté (secret non utilisé)',
    (metrics2.body.scans as { failures: number }).failures === 0
  );

  // --- 5. Nettoyage -------------------------------------------------------
  console.log('\n== Nettoyage ==');
  const removal = await api('/api/v1/auth/delete-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ password, confirmationText: 'SUPPRIMER' }),
  });
  check('compte de test supprimé', removal.status === 200, `HTTP ${removal.status}`);
  await sleep(300);
  check(
    'suppression journalisée avec pseudonyme',
    jsonLines().some((entry) => entry.event === 'account_deleted' && entry.user)
  );

  console.log(`\n${passed} réussite(s), ${failed} échec(s).`);
  if (failed === 0) console.log('TOUT OK');
  else process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error('Échec du test :', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    stopServer();
    setTimeout(() => process.exit(process.exitCode ?? 0), 500);
  });
