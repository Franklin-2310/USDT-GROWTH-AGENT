#!/usr/bin/env node
/**
 * Contrôle « prêt pour le domaine » (étape 2, sans acheter de domaine).
 *
 * Vérifie qu'une instance publique répond correctement et que toute l'apparence
 * publique (canonical, robots.txt, sitemap.xml, en-têtes de sécurité, redirection
 * HTTP → HTTPS) pointe bien vers l'URL testée. Le jour de l'achat du domaine,
 * lancer le script sur la nouvelle adresse : tout doit passer sans changement
 * de code.
 *
 * Usage :
 *   npm run domain:preflight
 *   npm run domain:preflight -- https://app.mondomaine.com
 *   APP_URL=https://usdt-growth-agent-14i3.onrender.com npm run domain:preflight
 *
 * Sortie : code 1 si au moins un contrôle échoue.
 */

const arg = process.argv.slice(2).find((a) => !a.startsWith('--'));
const rawUrl = (arg || process.env.APP_URL || '').trim();
if (!rawUrl) {
  console.error('Usage : npm run domain:preflight -- https://app.mondomaine.com');
  process.exit(1);
}

let base;
try {
  const u = new URL(rawUrl);
  if (!/^https?:$/.test(u.protocol)) throw new Error('schéma non géré');
  base = u.origin;
} catch {
  console.error(`URL invalide : ${rawUrl}`);
  process.exit(1);
}

const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(base).hostname);
const TIMEOUT_MS = 60_000;
const results = [];
function check(label, ok, detail) {
  results.push({ label, ok, detail });
  console.log(`${ok ? 'OK  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
}

async function get(path, options = {}) {
  return fetch(`${base}${path}`, {
    redirect: options.redirect ?? 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'user-agent': 'usdt-growth-domain-preflight/1.0' },
  });
}

async function main() {
  console.log(`Cible : ${base}\n`);

  // 1. HTTPS (sauf local)
  if (isLocal) {
    check('HTTPS', true, 'ignoré en local');
  } else {
    check('URL en HTTPS', base.startsWith('https://'), base.startsWith('https://') ? 'oui' : 'non');
  }

  // 2. /healthz
  try {
    const res = await get('/healthz');
    check('GET /healthz', res.status === 200, `HTTP ${res.status}`);
  } catch (error) {
    check('GET /healthz', false, error.message);
  }

  // 3. /readyz
  try {
    const res = await get('/readyz');
    let detail = `HTTP ${res.status}`;
    try {
      const json = await res.json();
      detail += ` (database=${json.database ?? '?'}, rateLimit=${json.rateLimit ?? '?'})`;
    } catch {
      // corps non JSON : on garde le code HTTP
    }
    check('GET /readyz', res.status === 200, detail);
  } catch (error) {
    check('GET /readyz', false, error.message);
  }

  // 4. Page d'accueil, canonical et en-têtes
  try {
    const res = await get('/');
    const html = await res.text();
    check('GET /', res.status === 200, `HTTP ${res.status}`);

    const canonical = html.match(/<link rel="canonical" href="([^"]+)"/i)?.[1] ?? '';
    check('Balise canonical = URL testée', canonical === `${base}/`, canonical || 'absente');

    const ogUrl = html.match(/<meta property="og:url" content="([^"]+)"/i)?.[1] ?? '';
    check('og:url = URL testée', ogUrl === `${base}/`, ogUrl || 'absent');

    const ogImage = html.match(/<meta property="og:image" content="([^"]+)"/i)?.[1] ?? '';
    check('og:image sur le bon hôte', ogImage.startsWith(`${base}/`), ogImage || 'absent');

    check('En-tête X-Content-Type-Options', res.headers.get('x-content-type-options') === 'nosniff', res.headers.get('x-content-type-options') || 'absent');
    check('En-tête Content-Security-Policy', Boolean(res.headers.get('content-security-policy')), res.headers.get('content-security-policy') ? 'présent' : 'absent');

    if (isLocal) {
      check('HSTS', true, 'ignoré en local');
    } else {
      const hsts = res.headers.get('strict-transport-security') || '';
      check('En-tête HSTS', /max-age=\d+/.test(hsts), hsts || 'absent');
    }
  } catch (error) {
    check('GET /', false, error.message);
    check('Balise canonical = URL testée', false, 'page inaccessible');
    check('og:url = URL testée', false, 'page inaccessible');
    check('og:image sur le bon hôte', false, 'page inaccessible');
    check('En-tête X-Content-Type-Options', false, 'page inaccessible');
    check('En-tête Content-Security-Policy', false, 'page inaccessible');
    check('En-tête HSTS', false, 'page inaccessible');
  }

  // 5. robots.txt
  try {
    const res = await get('/robots.txt');
    const body = await res.text();
    check('robots.txt : Sitemap sur la bonne URL', res.status === 200 && body.includes(`Sitemap: ${base}/sitemap.xml`), `HTTP ${res.status}`);
  } catch (error) {
    check('robots.txt : Sitemap sur la bonne URL', false, error.message);
  }

  // 6. sitemap.xml
  try {
    const res = await get('/sitemap.xml');
    const body = await res.text();
    check('sitemap.xml : <loc> sur la bonne URL', res.status === 200 && body.includes(`<loc>${base}/</loc>`), `HTTP ${res.status}`);
  } catch (error) {
    check('sitemap.xml : <loc> sur la bonne URL', false, error.message);
  }

  // 7. Redirection HTTP → HTTPS
  if (isLocal) {
    check('Redirection HTTP → HTTPS', true, 'ignoré en local');
  } else {
    try {
      const httpBase = base.replace(/^https:\/\//, 'http://');
      const res = await fetch(`${httpBase}/healthz`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const location = res.headers.get('location') || '';
      check(
        'Redirection HTTP → HTTPS',
        [301, 302, 307, 308].includes(res.status) && location.startsWith('https://'),
        `HTTP ${res.status}${location ? ` → ${location}` : ''}`
      );
    } catch (error) {
      check('Redirection HTTP → HTTPS', false, error.message);
    }
  }

  // 8. Console admin
  try {
    const res = await get('/admin');
    check('GET /admin', res.status === 200, `HTTP ${res.status}`);
  } catch (error) {
    check('GET /admin', false, error.message);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} contrôles passés.`);
  if (failed.length > 0) {
    console.log('Échecs : ' + failed.map((f) => f.label).join(' ; '));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
