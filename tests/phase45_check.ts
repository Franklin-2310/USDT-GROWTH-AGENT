/**
 * Contrôles de la phase 4.5 — données sensibles.
 *
 * 1. Enveloppes de chiffrement : AAD liée au compte et à la connexion,
 *    compatibilité des anciennes enveloppes v1, masquage à 4 caractères.
 * 2. RGPD : export complet, suppression en cascade, révocation de session.
 *
 * Lancement (le serveur doit accepter les inscriptions et rendre un code de
 * vérification, donc tourner sans clé d'e-mail) :
 *   PORT=4333 BREVO_API_KEY= RESEND_API_KEY= npm run dev
 *   BASE_URL=http://localhost:4333 npx tsx --env-file=.env tests/phase45_check.ts
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import {
  decryptSecretEnvelope,
  encryptSecretEnvelope,
  secretEnvelopeAad,
  maskKeyId,
} from '../server/crypto.ts';

const BASE = process.env.BASE_URL || 'http://localhost:4333';
const email = `rgpd-${Date.now()}@example.com`;
const password = 'Str0ng-Passw0rd!2026';
let failures = 0;

function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!ok) failures += 1;
}

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL || '') ? undefined : { rejectUnauthorized: true },
  max: 2,
});

async function api(path: string, init: RequestInit = {}, token?: string) {
  const headers: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' };
  if (init.body) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { ...init, headers });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

function cryptoChecks() {
  const userA = `usr-${randomUUID()}`;
  const userB = `usr-${randomUUID()}`;
  const exA = `ex-${randomUUID()}`;
  const exB = `ex-${randomUUID()}`;
  const aadA = secretEnvelopeAad(userA, `exchange:${exA}`);

  const envelope = encryptSecretEnvelope(JSON.stringify({ apiKey: 'cle-secrete-1234' }), aadA);
  check('enveloppe écrite en v2', (JSON.parse(envelope) as { v: number }).v === 2);
  check('déchiffre avec le bon AAD', decryptSecretEnvelope(envelope, aadA)?.includes('cle-secrete') === true);
  check(
    'refuse un autre compte',
    decryptSecretEnvelope(envelope, secretEnvelopeAad(userB, `exchange:${exA}`)) === null
  );
  check(
    'refuse une autre connexion',
    decryptSecretEnvelope(envelope, secretEnvelopeAad(userA, `exchange:${exB}`)) === null
  );
  check('refuse sans AAD', decryptSecretEnvelope(envelope) === null);

  const tampered = JSON.parse(envelope) as { ct: string };
  tampered.ct = Buffer.from('autre-chose').toString('base64');
  check('refuse un chiffré modifié', decryptSecretEnvelope(JSON.stringify(tampered), aadA) === null);

  const legacy = encryptSecretEnvelope('demo-readonly-reference');
  check('enveloppe v1 sans AAD', (JSON.parse(legacy) as { v: number }).v === 1);
  check('enveloppe v1 lisible', decryptSecretEnvelope(legacy) === 'demo-readonly-reference');

  check('masquage : 4 derniers caractères', maskKeyId('ABCDEFGH1234') === '****1234');
  check('masquage : clé courte', maskKeyId('abc') === '****');
}

async function rgpdChecks() {
  const reg = await api('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password, displayName: 'RGPD Test', language: 'fr' }),
  });
  check('inscription de test', reg.status === 201, `HTTP ${reg.status}`);
  const uid = reg.json?.user?.id as string;
  const previewCode = reg.json?.verificationDelivery?.previewCode as string | undefined;

  if (previewCode) {
    const verified = await api(
      '/api/v1/auth/verify-email',
      { method: 'POST', body: JSON.stringify({ code: previewCode }) },
      reg.json.token
    );
    check('e-mail vérifié', verified.json?.user?.emailVerified === true, `HTTP ${verified.status}`);
  } else {
    check('code de vérification disponible', false, 'serveur configuré avec un vrai fournisseur d’e-mail');
  }

  const login = await api('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  check('connexion', login.status === 200, `HTTP ${login.status}`);
  const token = login.json?.token as string;

  const exported = await api('/api/v1/user/export.json', {}, token);
  check('export RGPD', exported.status === 200, `HTTP ${exported.status}`);
  check('export : formatVersion', exported.json?.formatVersion === 1);
  check('export : sessions incluses', Array.isArray(exported.json?.sessions) && exported.json.sessions.length > 0);
  check('export : aucun chiffré de clé', !exported.text.includes('encryptedCredentialsRef'));
  check('export : pas de chat_id Telegram', !exported.text.includes('telegramChatIdEncrypted'));

  const wrong = await api(
    '/api/v1/auth/delete-account',
    { method: 'POST', body: JSON.stringify({ confirmationText: 'SUPPRIMER', password: 'mauvais-mot-de-passe' }) },
    token
  );
  check(
    'suppression refusée sans le bon mot de passe',
    wrong.status === 403 && wrong.json?.code === 'INVALID_PASSWORD',
    `HTTP ${wrong.status}`
  );

  const noConfirm = await api(
    '/api/v1/auth/delete-account',
    { method: 'POST', body: JSON.stringify({ confirmationText: 'oui', password }) },
    token
  );
  check(
    'suppression refusée sans confirmation',
    noConfirm.status === 400 && noConfirm.json?.code === 'CONFIRMATION_REQUIRED'
  );

  const del = await api(
    '/api/v1/auth/delete-account',
    { method: 'POST', body: JSON.stringify({ confirmationText: 'SUPPRIMER', password }) },
    token
  );
  check('suppression acceptée', del.status === 200 && del.json?.deleted === true, `HTTP ${del.status}`);

  // Les écritures sont différées de 150 ms : on laisse la purge partir en base.
  await new Promise((resolve) => setTimeout(resolve, 1500));

  const leftovers = await pool.query(
    'select store_name, count(*)::int as n from app_records where user_id = $1 or id = $1 group by 1',
    [uid]
  );
  const auditLeft = await pool.query('select count(*)::int as n from audit_events where user_id = $1', [uid]);
  check('aucune ligne de données restante', leftovers.rows.length === 0, JSON.stringify(leftovers.rows));
  check('aucun événement d’audit restant', auditLeft.rows[0].n === 0, String(auditLeft.rows[0].n));

  const after = await api('/api/v1/user/export.json', {}, token);
  check('session révoquée après suppression', after.status === 401, `HTTP ${after.status}`);
}

async function main() {
  cryptoChecks();
  await rgpdChecks();
  await pool.end();
  console.log(failures === 0 ? 'TOUT OK' : `${failures} échec(s)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error('ERREUR', err instanceof Error ? err.message : err);
  await pool.end().catch(() => {});
  process.exit(1);
});
