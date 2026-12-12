/**
 * Contrôles de la phase 5 (intégrations externes).
 *
 * Partie 1 — hors serveur : file sortante, réessai sur 429, parsing des délais.
 * Partie 2 — contre un serveur réel : webhook Brevo (jeton, rebond, spam).
 *
 * Prérequis pour la partie 2 : serveur démarré avec `BREVO_WEBHOOK_TOKEN`
 * (16 caractères minimum) et sans fournisseur d'e-mail réel, par exemple :
 *   PORT=4334 BREVO_WEBHOOK_TOKEN=... BREVO_API_KEY= RESEND_API_KEY= \
 *     npx tsx --env-file=.env server.ts
 *   BASE_URL=http://localhost:4334 BREVO_WEBHOOK_TOKEN=... npx tsx tests/phase5_check.ts
 */

import http from 'node:http';
import { AddressInfo } from 'node:net';
import {
  getOutboundStats,
  outboundFetch,
  parseRetryAfterHeader,
  resetOutboundState,
  withOutboundSlot,
} from '../server/outbound.ts';
import { parseTelegramRetryAfter } from '../server/telegram.ts';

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
  return new Promise((r) => setTimeout(r, ms));
}

/** Serveur de test : répond `statuses[i]` au i-ème appel, puis 200. */
function startFlakyServer(statuses: number[]): Promise<{ url: string; calls: () => number; close: () => Promise<void> }> {
  let calls = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  const server = http.createServer((req, res) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const status = statuses[calls] ?? 200;
    calls += 1;
    setTimeout(() => {
      inFlight -= 1;
      res.writeHead(status, { 'content-type': 'application/json', 'retry-after': '0' });
      res.end(JSON.stringify({ status }));
    }, 30);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}/probe`,
        calls: () => calls,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
        // exposé pour le contrôle de sérialisation
        ...({ maxInFlight: () => maxInFlight } as object),
      });
    });
  });
}

async function outboundChecks(): Promise<void> {
  console.log('\n== File sortante et réessais ==');

  resetOutboundState();

  // 1. Réessai sur 429 puis succès.
  const flaky = await startFlakyServer([429]);
  const res = await outboundFetch('market', flaky.url, { method: 'GET' });
  check('429 → réessai puis 200', res.status === 200, `${flaky.calls()} appel(s)`);
  check('deux appels émis', flaky.calls() === 2);

  // 2. 5xx définitif : la réponse est renvoyée après la dernière tentative.
  const broken = await startFlakyServer([500, 500, 500]);
  const brokenRes = await outboundFetch('market', broken.url, { method: 'GET' }, { maxAttempts: 2 });
  check('5xx renvoyé après la dernière tentative', brokenRes.status === 500, `${broken.calls()} appel(s)`);
  check('maxAttempts respecté', broken.calls() === 2);

  // 3. Sérialisation : les appels d'un même fournisseur ne se chevauchent pas.
  const sequential = await startFlakyServer([]);
  await Promise.all([
    outboundFetch('market', sequential.url, { method: 'GET' }),
    outboundFetch('market', sequential.url, { method: 'GET' }),
    outboundFetch('market', sequential.url, { method: 'GET' }),
  ]);
  const maxInFlight = (sequential as unknown as { maxInFlight: () => number }).maxInFlight();
  check('un seul appel en vol par fournisseur', maxInFlight === 1, `max simultané = ${maxInFlight}`);

  // 4. Intervalle minimal : trois appels « market » (120 ms) prennent > 240 ms.
  const startedAt = Date.now();
  await Promise.all([
    withOutboundSlot('market', async () => undefined),
    withOutboundSlot('market', async () => undefined),
    withOutboundSlot('market', async () => undefined),
  ]);
  const elapsed = Date.now() - startedAt;
  check('intervalle minimal appliqué', elapsed >= 220, `${elapsed} ms pour 3 créneaux`);

  // 5. Compteur quotidien visible.
  const stats = getOutboundStats();
  const market = stats.find((s) => s.provider === 'market');
  check('compteur du jour incrémenté', Boolean(market && market.usedToday > 0), `${market?.usedToday} appel(s)`);
  check('plafond Brevo documenté', stats.find((s) => s.provider === 'brevo')?.dailyLimit === 250);

  // 6. Parsing des délais.
  check('Retry-After numérique', parseRetryAfterHeader('7') === 7);
  const inSeconds = parseRetryAfterHeader(new Date(Date.now() + 5_000).toUTCString());
  check('Retry-After date HTTP', inSeconds !== null && inSeconds >= 3 && inSeconds <= 6, String(inSeconds));
  check('Retry-After absent', parseRetryAfterHeader(null) === null);
  check('retry_after Telegram', parseTelegramRetryAfter({ parameters: { retry_after: 12 } }) === 12);
  check('retry_after Telegram absent', parseTelegramRetryAfter({ ok: false }) === null);

  await flaky.close();
  await broken.close();
  await sequential.close();
}

interface ApiResult {
  status: number;
  body: Record<string, unknown>;
}

async function api(baseUrl: string, path: string, init: RequestInit = {}): Promise<ApiResult> {
  const res = await fetch(`${baseUrl}${path}`, init);
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = { raw: text.slice(0, 200) };
  }
  return { status: res.status, body };
}

async function webhookChecks(baseUrl: string, webhookToken: string): Promise<void> {
  console.log('\n== Webhook Brevo ==');

  const email = `phase5-${Date.now()}@example.com`;
  const password = 'MotDePassePhase5!2026';
  const register = await api(baseUrl, '/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, displayName: 'Test Phase 5' }),
  });
  check('compte de test créé', register.status === 201, `HTTP ${register.status}`);
  const token = String(register.body.token ?? '');
  if (!token) {
    check('jeton de session reçu', false, JSON.stringify(register.body).slice(0, 120));
    return;
  }
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // Sans fournisseur d'e-mail réel, le code est renvoyé dans la réponse : on
  // vérifie l'adresse pour accéder aux routes de l'espace de travail.
  const previewCode = (register.body.verificationDelivery as { previewCode?: string } | undefined)?.previewCode;
  if (previewCode) {
    const verify = await api(baseUrl, '/api/v1/auth/verify-email', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ code: previewCode }),
    });
    check('adresse de test vérifiée', verify.status === 200, `HTTP ${verify.status}`);
  }

  // Jeton absent côté serveur → 503 (route refusée plutôt qu'ouverte).
  const noHeader = await api(baseUrl, '/api/v1/webhooks/brevo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([]),
  });
  check('jeton absent dans l’en-tête → 401', noHeader.status === 401, `HTTP ${noHeader.status}`);

  const wrongToken = await api(baseUrl, '/api/v1/webhooks/brevo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-brevo-webhook-token': 'mauvais-jeton-de-test-1234' },
    body: JSON.stringify([]),
  });
  check('mauvais jeton → 401', wrongToken.status === 401, `HTTP ${wrongToken.status}`);

  // Événement non bloquant : ignoré.
  const softEvent = await api(baseUrl, '/api/v1/webhooks/brevo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-brevo-webhook-token': webhookToken },
    body: JSON.stringify([{ event: 'delivered', email }]),
  });
  check(
    'événement non bloquant ignoré',
    softEvent.status === 200 && Number(softEvent.body.blocked) === 0,
    JSON.stringify(softEvent.body)
  );

  // Rebond dur : l'adresse est marquée.
  const bounce = await api(baseUrl, '/api/v1/webhooks/brevo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-brevo-webhook-token': webhookToken },
    body: JSON.stringify([{ event: 'hard_bounce', email, reason: 'mailbox unavailable' }]),
  });
  check(
    'rebond dur enregistré',
    bounce.status === 200 && Number(bounce.body.blocked) === 1,
    JSON.stringify(bounce.body)
  );

  await sleep(400);
  const audit = await api(baseUrl, '/api/v1/reports', { headers: { Authorization: `Bearer ${token}` } });
  const events = (audit.body.auditEvents as Array<{ action: string; result: string }>) || [];
  check(
    'événement d’audit EMAIL_DELIVERY_BLOCKED',
    events.some((e) => e.action === 'EMAIL_DELIVERY_BLOCKED' && e.result === 'SUCCESS')
  );

  // Adresse bloquée : plus d'alerte e-mail après un changement de mot de passe.
  const change = await api(baseUrl, '/api/v1/auth/change-password', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ currentPassword: password, newPassword: 'MotDePassePhase5!2027' }),
  });
  check('changement de mot de passe accepté', change.status === 200, `HTTP ${change.status}`);
  await sleep(600);
  const audit2 = await api(baseUrl, '/api/v1/reports', { headers: { Authorization: `Bearer ${token}` } });
  const events2 = (audit2.body.auditEvents as Array<{ action: string; message: string }>) || [];
  check(
    'aucune alerte e-mail vers une adresse bloquée',
    !events2.some((e) => e.action === 'SECURITY_ALERT_EMAIL'),
    `${events2.length} événement(s) d'audit`
  );

  // Adresse inconnue : 200 sans effet (Brevo ne doit pas recevoir d'erreur).
  const unknown = await api(baseUrl, '/api/v1/webhooks/brevo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-brevo-webhook-token': webhookToken },
    body: JSON.stringify([{ event: 'spam', email: 'inconnu-phase5@example.com' }]),
  });
  check(
    'adresse inconnue ignorée sans erreur',
    unknown.status === 200 && Number(unknown.body.blocked) === 0,
    JSON.stringify(unknown.body)
  );

  // Nettoyage : suppression du compte de test (cascade).
  const removal = await api(baseUrl, '/api/v1/auth/delete-account', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ password: 'MotDePassePhase5!2027', confirmationText: 'SUPPRIMER' }),
  });
  check('compte de test supprimé', removal.status === 200, `HTTP ${removal.status}`);
}

async function main(): Promise<void> {
  await outboundChecks();

  const baseUrl = process.env.BASE_URL?.trim();
  const webhookToken = process.env.BREVO_WEBHOOK_TOKEN?.trim();
  if (baseUrl && webhookToken && webhookToken.length >= 16) {
    await webhookChecks(baseUrl, webhookToken);
  } else {
    console.log('\n== Webhook Brevo ==');
    console.log('IGNORÉ : BASE_URL et BREVO_WEBHOOK_TOKEN requis pour cette partie.');
  }

  console.log(`\n${passed} réussite(s), ${failed} échec(s).`);
  if (failed === 0) {
    console.log('TOUT OK');
  } else {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('Erreur du test :', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
