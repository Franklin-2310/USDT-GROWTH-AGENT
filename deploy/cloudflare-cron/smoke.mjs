/**
 * Contrôle du Worker de scans, sans Cloudflare.
 *
 * Le Worker est importé tel quel et appelé comme le fera Cloudflare. Il tape un
 * serveur local qui possède le même secret.
 *
 * Prérequis : un serveur local démarré avec SCAN_TRIGGER_SECRET.
 *   PORT=4341 SCAN_TRIGGER_SECRET=<secret de 16+ caractères> npx tsx server.ts
 *   CRON_APP_URL=http://127.0.0.1:4341 CRON_SECRET=<même secret> node deploy/cloudflare-cron/smoke.mjs
 */

import worker from './worker.mjs';

const APP_URL = process.env.CRON_APP_URL || 'http://127.0.0.1:3000';
const SCAN_SECRET = process.env.CRON_SECRET || '';
const env = { APP_URL, SCAN_SECRET };

let failed = 0;
function check(label, condition, detail = '') {
  if (!condition) failed += 1;
  console.log(`${condition ? 'OK  ' : 'ÉCHEC'} ${label}${detail ? ` — ${detail}` : ''}`);
}

const url = 'https://worker.example/';

const wrong = await worker.fetch(
  new Request(url, { method: 'POST', headers: { 'x-scan-secret': 'mauvais-secret-de-32-caracteres' } }),
  env
);
check('mauvais secret refusé', wrong.status === 401, `HTTP ${wrong.status}`);

const noSecret = await worker.fetch(new Request(url, { method: 'POST' }), env);
check('secret absent refusé', noSecret.status === 401, `HTTP ${noSecret.status}`);

const get = await worker.fetch(new Request(url), env);
check('GET refusé', get.status === 405, `HTTP ${get.status}`);

const good = await worker.fetch(
  new Request(`${url}?token=${encodeURIComponent(SCAN_SECRET)}`, { method: 'POST' }),
  env
);
const body = await good.text();
check('déclenchement accepté', good.status === 200, `HTTP ${good.status} ${body.slice(0, 120)}`);

// Sans secret configuré, aucune comparaison n'est possible : refus immédiat.
const missing = await worker.fetch(new Request(url, { method: 'POST' }), { APP_URL: '', SCAN_SECRET: '' });
check('configuration absente refusée', missing.status === 401, `HTTP ${missing.status}`);

// Secret valide mais service cible inconnu : le Worker signale l'erreur côté
// service (502), il ne prétend pas au succès.
const noTarget = await worker.fetch(
  new Request(`${url}?token=${encodeURIComponent(SCAN_SECRET)}`, { method: 'POST' }),
  { APP_URL: '', SCAN_SECRET },
);
check('service cible absent signalé', noTarget.status === 502, `HTTP ${noTarget.status}`);

// L'appel planifié doit réussir silencieusement (aucun compte dû ici).
let scheduledError = null;
await worker.scheduled({}, env, { waitUntil: (p) => p.catch((error) => { scheduledError = error; }) });
check('appel planifié sans erreur', scheduledError === null, scheduledError ? String(scheduledError) : '');

console.log(failed === 0 ? '\nTOUT OK' : `\n${failed} échec(s).`);
if (failed) process.exitCode = 1;
