#!/usr/bin/env node
/**
 * Contrôle d'exploitation (étape 4) : santé, métriques et seuils de quota.
 *
 * Interroge une instance publique sans rien modifier :
 *   - GET /healthz (200 attendu) ;
 *   - GET /readyz (200, base de données « up » attendue) ;
 *   - GET /metrics avec l'en-tête `x-metrics-token: $METRICS_TOKEN` ;
 *   - alerte à 70 % des plafonds quotidiens (e-mails, IA globale, news globale)
 *     et sur les indicateurs dégradés (taux 5xx, latence p95).
 *
 * Ne jamais afficher le jeton. Sortie : code 1 si un seuil est franchi.
 *
 * Usage :
 *   npm run ops:check -- https://usdt-growth-agent-14i3.onrender.com
 */

const arg = process.argv.slice(2).find((a) => !a.startsWith('--'));
const rawUrl = (arg || process.env.OPS_URL || '').trim();
if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
  console.error('Usage : npm run ops:check -- https://<service>.onrender.com');
  process.exit(1);
}
const base = rawUrl.replace(/\/$/, '');
const token = (process.env.METRICS_TOKEN || '').trim();
const TIMEOUT_MS = 60_000;
const WARN_AT = 0.7;

const results = [];
function report(level, label, detail) {
  results.push({ level });
  console.log(`${level.padEnd(4)}  ${label}${detail ? ` — ${detail}` : ''}`);
}

async function get(path, headers = {}) {
  return fetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
}

async function main() {
  console.log(`Cible : ${base}\n`);

  // 1. Santé
  try {
    const res = await get('/healthz');
    report(res.status === 200 ? 'OK' : 'FAIL', 'GET /healthz', `HTTP ${res.status}`);
  } catch (error) {
    report('FAIL', 'GET /healthz', error.message);
  }

  // 2. Disponibilité applicative
  try {
    const res = await get('/readyz');
    let detail = `HTTP ${res.status}`;
    let ok = res.status === 200;
    try {
      const json = await res.json();
      detail += ` (base=${json.database ?? '?'}, limites=${json.rateLimit ?? '?'})`;
      if (json.database && json.database !== 'up') ok = false;
    } catch {
      // corps non JSON
    }
    report(ok ? 'OK' : 'FAIL', 'GET /readyz', detail);
  } catch (error) {
    report('FAIL', 'GET /readyz', error.message);
  }

  // 3. Métriques
  if (token.length < 16) {
    report('WARN', 'METRICS_TOKEN', 'absent ou trop court dans l’environnement local');
    return finish();
  }
  let metrics;
  try {
    const res = await get('/metrics', { 'x-metrics-token': token });
    if (!res.ok) {
      report('FAIL', 'GET /metrics', `HTTP ${res.status}${res.status === 401 ? ' (jeton refusé)' : res.status === 503 ? ' (METRICS_TOKEN absent côté serveur)' : ''}`);
      return finish();
    }
    metrics = await res.json();
    report('OK', 'GET /metrics', 'réponse JSON reçue');
  } catch (error) {
    report('FAIL', 'GET /metrics', error.message);
    return finish();
  }

  // 4. Indicateurs généraux
  const err5xx = Number(metrics?.requests?.errorRate5xx ?? 0);
  if (err5xx >= 10) report('FAIL', 'Taux d’erreurs 5xx', `${err5xx} %`);
  else if (err5xx >= 2) report('WARN', 'Taux d’erreurs 5xx', `${err5xx} %`);
  else report('OK', 'Taux d’erreurs 5xx', `${err5xx} %`);

  const p95 = Number(metrics?.latencyMs?.p95 ?? 0);
  if (p95 >= 3000) report('FAIL', 'Latence p95', `${p95} ms`);
  else if (p95 >= 1500) report('WARN', 'Latence p95', `${p95} ms`);
  else report('OK', 'Latence p95', `${p95} ms`);

  const scansFail = Number(metrics?.scans?.failures ?? 0);
  report(scansFail > 0 ? 'WARN' : 'OK', 'Échecs de scan (cumul depuis le démarrage)', String(scansFail));

  const alerts = metrics?.opsAlerts ?? {};
  if (typeof alerts.sent === 'number') {
    report('OK', 'Alertes opérationnelles Telegram', `${alerts.sent} envoyée(s), ${alerts.suppressed ?? 0} retenue(s)`);
  }

  // 5. Quotas quotidiens : sortants (Brevo, Resend) et plafonds globaux (IA, news)
  const quotas = [];
  for (const row of metrics?.outbound ?? []) {
    if (row.dailyLimit === null || row.dailyLimit === undefined) continue;
    quotas.push({
      label: `Sortant ${row.provider}`,
      used: Number(row.usedToday ?? 0),
      limit: Number(row.dailyLimit),
    });
  }
  for (const row of metrics?.globalCaps ?? []) {
    quotas.push({
      label: `Plafond global ${row.scope}`,
      used: Number(row.usedToday ?? 0),
      limit: Number(row.dailyLimit),
    });
  }
  if (quotas.length === 0) {
    report('OK', 'Quotas', 'aucun plafond quotidien déclaré');
  }
  for (const q of quotas) {
    const ratio = q.limit > 0 ? q.used / q.limit : 1;
    const pct = Math.round(ratio * 100);
    const detail = `${q.used}/${q.limit} (${pct} %)`;
    if (ratio >= 1) report('FAIL', q.label, `${detail} — plafond atteint`);
    else if (ratio >= WARN_AT) report('WARN', q.label, `${detail} — seuil d’alerte ${Math.round(WARN_AT * 100)} % franchi`);
    else report('OK', q.label, detail);
  }

  finish();
}

function finish() {
  const fail = results.filter((r) => r.level === 'FAIL').length;
  const warn = results.filter((r) => r.level === 'WARN').length;
  console.log(`\n${results.length} contrôle(s) : ${results.length - fail - warn} OK, ${warn} WARN, ${fail} FAIL.`);
  if (fail > 0 || warn > 0) {
    console.log('Action requise : voir docs/EXPLOITATION.md §3.');
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
