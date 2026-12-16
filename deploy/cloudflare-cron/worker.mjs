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

function trimmed(value) {
  return typeof value === 'string' ? value.replace(/\/+$/, '') : '';
}

async function trigger(env) {
  const base = trimmed(env.APP_URL);
  const secret = trimmed(env.SCAN_SECRET);
  if (!base || !secret) {
    return { ok: false, status: 0, body: 'APP_URL ou SCAN_SECRET manquant dans le Worker.' };
  }

  const response = await fetch(`${base}${PATH}`, {
    method: 'POST',
    headers: { 'x-scan-secret': secret, 'content-type': 'application/json' },
    body: '{}',
  });
  const body = await response.text();

  // 200 : scans passés. 409 : un scan tourne déjà, c'est un succès pour nous.
  const ok = response.status === 200 || response.status === 409;
  return { ok, status: response.status, body: body.slice(0, 400) };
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
