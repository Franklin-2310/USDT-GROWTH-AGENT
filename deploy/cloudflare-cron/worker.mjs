/**
 * Worker Cloudflare — déclenche les scans planifiés.
 *
 * Pourquoi un Worker : le plan gratuit de Render ne propose pas de Cron Job, et
 * la machine locale peut être éteinte. Un Cron Trigger Cloudflare tourne même
 * si Render est en veille : l'appel réveille le service, puis le serveur décide
 * lui-même quels comptes sont dus (il ignore les autres).
 *
 * Secrets (jamais dans ce fichier) :
 *   npx wrangler secret put APP_URL        # https://<service>.onrender.com
 *   npx wrangler secret put SCAN_SECRET    # même valeur que SCAN_TRIGGER_SECRET
 *
 * Déploiement : npx wrangler deploy
 * Test manuel : curl -X POST "https://<worker>.workers.dev/?token=<SCAN_SECRET>"
 */

const PATH = '/api/v1/internal/run-scheduled-scans';
const MONITOR_PATH = '/api/v1/internal/capital/monitor';
const BOTS_PATH = '/api/v1/internal/bots/tick';
const RECONCILE_PATH = '/api/v1/internal/reconcile';

function trimmed(value) {
  return typeof value === 'string' ? value.replace(/\/+$/, '') : '';
}

async function callTarget(base, secret, path, body, successStatuses) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'x-scan-secret': secret, 'content-type': 'application/json' },
    body,
  });
  const text = await response.text();
  return {
    ok: successStatuses.includes(response.status),
    status: response.status,
    body: text.slice(0, 400),
  };
}

async function trigger(env) {
  const base = trimmed(env.APP_URL);
  const secret = trimmed(env.SCAN_SECRET);
  if (!base || !secret) {
    return { ok: false, status: 0, body: 'APP_URL ou SCAN_SECRET manquant dans le Worker.' };
  }

  // 1) Scans planifiés (200 : passés ; 409 : un scan tourne déjà).
  const scans = await callTarget(base, secret, PATH, '{}', [200, 409]);
  // 2) Surveillance du capital simulé : intérêts, sorties confiance/seuil.
  const monitor = await callTarget(base, secret, MONITOR_PATH, '{}', [200]);
  // 3) Robots simulés : un tick sur les prix réels pour chaque robot en cours.
  const bots = await callTarget(base, secret, BOTS_PATH, '{}', [200]);
  // 4) Réconciliation du ledger et des soldes, sans écriture financière.
  const reconcile = await callTarget(base, secret, RECONCILE_PATH, '{}', [200]);
  const ok = scans.ok && monitor.ok && bots.ok && reconcile.ok;
  const body = JSON.stringify({ scans, monitor, bots, reconcile });
  const firstBad = [scans, monitor, bots, reconcile].find((call) => !call.ok);
  return { ok, status: firstBad ? firstBad.status : 200, body };
}

export default {
  /** Appelé par le Cron Trigger (voir [triggers] dans wrangler.toml). */
  async scheduled(_controller, env, ctx) {
    const result = await trigger(env);
    if (!result.ok) {
      console.error('scan_cron_failed', result.status, result.body);
      ctx.waitUntil(
        Promise.resolve().then(() => {
          throw new Error(`Scan planifié refusé : HTTP ${result.status}`);
        })
      );
    } else {
      console.log('scan_cron_ok', result.status);
    }
  },

  /** Déclenchement manuel, protégé par le même secret. */
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'POST') {
      return new Response('Utiliser POST.', { status: 405 });
    }
    const token = request.headers.get('x-scan-secret') || url.searchParams.get('token');
    if (!token || token !== trimmed(env.SCAN_SECRET)) {
      return new Response('Secret invalide.', { status: 401 });
    }

    const result = await trigger(env);
    return new Response(result.body || '{}', {
      status: result.ok ? 200 : 502,
      headers: { 'content-type': 'application/json' },
    });
  },
};
