#!/usr/bin/env node
/**
 * Contrôle « paiement prêt » (étape 3, avant le premier paiement réel).
 *
 * Vérifie, sans jamais afficher de secret :
 *   1. les variables NOWPAYMENTS_API_KEY et NOWPAYMENTS_IPN_SECRET locales ;
 *   2. que l'API NOWPayments répond et accepte la clé API (lecture seule) ;
 *   3. sur une URL publique : /healthz, l'IPN (signature invalide → 401 attendu)
 *      et la protection par session des routes d'abonnement (401 attendu).
 *
 * Aucune écriture : aucun paiement, aucun compte, aucune facture créée.
 *
 * Usage :
 *   npm run payments:preflight
 *   npm run payments:preflight -- https://usdt-growth-agent-14i3.onrender.com
 */

const arg = process.argv.slice(2).find((a) => !a.startsWith('--'));
const rawUrl = (arg || process.env.PAYMENTS_PREFLIGHT_URL || '').trim();
const base = rawUrl ? rawUrl.replace(/\/$/, '') : null;
if (rawUrl && !/^https?:\/\//i.test(rawUrl)) {
  console.error(`URL invalide : ${rawUrl}`);
  process.exit(1);
}

const results = [];
function check(label, ok, detail) {
  results.push({ label, ok });
  console.log(`${ok ? 'OK  ' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
}

const timeout = (ms) => AbortSignal.timeout(ms);

async function main() {
  console.log('== Configuration locale ==');
  const apiKey = (process.env.NOWPAYMENTS_API_KEY || '').trim();
  const ipnSecret = (process.env.NOWPAYMENTS_IPN_SECRET || '').trim();
  const apiUrl = (process.env.NOWPAYMENTS_API_URL?.trim() || 'https://api.nowpayments.io/v1').replace(/\/$/, '');
  const pricePro = Number(process.env.SUBSCRIPTION_PRICE_USD || 19);
  const priceVip = Number(process.env.SUBSCRIPTION_PRICE_VIP_USD || 59);
  const days = Number(process.env.SUBSCRIPTION_DAYS || 30);

  check('NOWPAYMENTS_API_KEY défini (8 caractères min.)', apiKey.length >= 8, apiKey.length >= 8 ? 'défini' : 'absent ou trop court');
  check('NOWPAYMENTS_IPN_SECRET défini (8 caractères min.)', ipnSecret.length >= 8, ipnSecret.length >= 8 ? 'défini' : 'absent ou trop court');
  console.log(`     Tarifs configurés : PRO ${pricePro} USD, VIP ${priceVip} USD, ${days} jours.`);

  console.log('\n== API NOWPayments (lecture seule) ==');
  try {
    const res = await fetch(`${apiUrl}/status`, { signal: timeout(20_000) });
    let message = '';
    try {
      message = String((await res.json())?.message ?? '');
    } catch {
      // ignore
    }
    check('GET /status', res.status === 200, `HTTP ${res.status}${message ? ` (${message})` : ''}`);
  } catch (error) {
    check('GET /status', false, error.message);
  }

  if (apiKey.length >= 8) {
    try {
      const res = await fetch(`${apiUrl}/merchant/coins`, {
        headers: { 'x-api-key': apiKey },
        signal: timeout(20_000),
      });
      let detail = `HTTP ${res.status}`;
      let ok = res.status === 200;
      if (ok) {
        try {
          const json = await res.json();
          const n = Array.isArray(json?.selectedCurrencies) ? json.selectedCurrencies.length : null;
          detail += n !== null ? ` (${n} devises de paiement actives)` : '';
        } catch {
          // ignore
        }
      } else {
        const text = (await res.text().catch(() => '')).slice(0, 120);
        detail += text ? ` ${text}` : '';
      }
      check('Clé API acceptée par NOWPayments', ok, detail);
    } catch (error) {
      check('Clé API acceptée par NOWPayments', false, error.message);
    }
  }

  if (!base) {
    console.log('\n(URL publique non fournie : contrôles production ignorés. Exemple : npm run payments:preflight -- https://usdt-growth-agent-14i3.onrender.com)');
  } else {
    console.log(`\n== Routes publiques (${base}) ==`);
    try {
      const res = await fetch(`${base}/healthz`, { signal: timeout(60_000) });
      check('GET /healthz', res.status === 200, `HTTP ${res.status}`);
    } catch (error) {
      check('GET /healthz', false, error.message);
    }

    // Signature volontairement invalide : la route doit refuser avant toute écriture.
    try {
      const res = await fetch(`${base}/api/v1/billing/nowpayments/ipn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-nowpayments-sig': '0'.repeat(128) },
        body: JSON.stringify({ payment_status: 'finished', order_id: 'preflight-nop' }),
        signal: timeout(60_000),
      });
      const expected = res.status === 401;
      check(
        'IPN : signature invalide refusée (401)',
        expected,
        `HTTP ${res.status}${res.status === 503 ? ' — NOWPAYMENTS_IPN_SECRET absent côté serveur' : ''}`
      );
    } catch (error) {
      check('IPN : signature invalide refusée (401)', false, error.message);
    }

    for (const [method, path, body] of [
      ['GET', '/api/v1/billing', null],
      ['POST', '/api/v1/billing/checkout', {}],
    ]) {
      try {
        const res = await fetch(`${base}${path}`, {
          method,
          headers: body ? { 'Content-Type': 'application/json' } : undefined,
          body: body ? JSON.stringify(body) : undefined,
          signal: timeout(60_000),
        });
        check(`${method} ${path} sans session → 401`, res.status === 401, `HTTP ${res.status}`);
      } catch (error) {
        check(`${method} ${path} sans session → 401`, false, error.message);
      }
    }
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
