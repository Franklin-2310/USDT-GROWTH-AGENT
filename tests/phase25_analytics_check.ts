/**
 * Phase 25 — contrôles unitaires de l'analytique (aucun serveur requis).
 *   npm run test:phase25
 */
import { PLAN_LIMITS, getEffectivePlan } from '../server/plans.ts';
import { AnalyticsServiceError, analyticsDisabledReason, getAnalyticsConfig } from '../server/analyticsClient.ts';
import { normalizeAnalyticsSymbol, normalizeAnalyticsTimeframe, ANALYTICS_DISCLAIMER } from '../server/analytics.ts';
import { store } from '../server/store.ts';

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (ok) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

console.log('--- 1. Quotas analytiques par plan ---');
for (const plan of ['FREE', 'PRO', 'VIP'] as const) {
  const l = PLAN_LIMITS[plan];
  check(
    `${plan} : quotas analytiques définis et positifs (Free reste restreint)`,
    l.analyticsValidationPerDay > 0 && l.analyticsMarketPerDay > 0 && l.analyticsComparisonPerDay > 0 && l.analyticsReportPerDay > 0
  );
}
check(
  'Free < Pro < VIP pour chaque quota analytique',
  PLAN_LIMITS.FREE.analyticsValidationPerDay < PLAN_LIMITS.PRO.analyticsValidationPerDay &&
    PLAN_LIMITS.PRO.analyticsValidationPerDay < PLAN_LIMITS.VIP.analyticsValidationPerDay &&
    PLAN_LIMITS.FREE.analyticsMarketPerDay < PLAN_LIMITS.PRO.analyticsMarketPerDay &&
    PLAN_LIMITS.PRO.analyticsMarketPerDay < PLAN_LIMITS.VIP.analyticsMarketPerDay &&
    PLAN_LIMITS.FREE.analyticsComparisonPerDay < PLAN_LIMITS.PRO.analyticsComparisonPerDay &&
    PLAN_LIMITS.FREE.analyticsReportPerDay < PLAN_LIMITS.PRO.analyticsReportPerDay
);
check(
  'quotas existants inchangés (Free 5 scans / 10 backtests / 0 IA ; Pro 4 IA ; VIP 12 IA)',
  PLAN_LIMITS.FREE.scansPerDay === 5 &&
    PLAN_LIMITS.FREE.backtestsPerDay === 10 &&
    PLAN_LIMITS.FREE.aiQuestionsPerDay === 0 &&
    PLAN_LIMITS.PRO.aiQuestionsPerDay === 4 &&
    PLAN_LIMITS.VIP.aiQuestionsPerDay === 12
);

console.log('--- 2. Configuration du service (désactivé par défaut) ---');
const off = getAnalyticsConfig({});
check('désactivé sans ANALYTICS_ENABLED', off.enabled === false && analyticsDisabledReason({}) !== null);
const on = getAnalyticsConfig({
  ANALYTICS_ENABLED: 'true',
  ANALYTICS_SERVICE_URL: 'http://127.0.0.1:8787/',
  ANALYTICS_SERVICE_TOKEN: 'secret-test',
  ANALYTICS_TIMEOUT_MS: '15000',
});
check(
  'activé avec URL normalisée, jeton et délai',
  on.enabled === true && on.url === 'http://127.0.0.1:8787' && on.token === 'secret-test' && on.timeoutMs === 15000
);
check(
  'raison explicite si l’URL ou le jeton manque',
  analyticsDisabledReason({ ANALYTICS_ENABLED: 'true' })?.includes('URL') === true &&
    analyticsDisabledReason({ ANALYTICS_ENABLED: 'true', ANALYTICS_SERVICE_URL: 'http://x' })?.includes('TOKEN') === true
);
check(
  'délai hors bornes ramené à 20 s',
  getAnalyticsConfig({ ANALYTICS_TIMEOUT_MS: '999999' }).timeoutMs === 20000
);
const err = new AnalyticsServiceError('TEST', 'message', 503);
check('erreur de service typée', err.code === 'TEST' && err.status === 503 && err.name === 'AnalyticsServiceError');

console.log('--- 3. Normalisation des entrées ---');
check('symbole accepté et normalisé', normalizeAnalyticsSymbol('btc-usdt') === 'BTC/USDT');
check('symbole invalide remplacé par BTC/USDT', normalizeAnalyticsSymbol('pas un symbole !!!') === 'BTC/USDT');
check('unité de temps valide conservée', normalizeAnalyticsTimeframe('1d') === '1d');
check('unité de temps invalide remplacée par 4h', normalizeAnalyticsTimeframe('7m') === '4h');

console.log('--- 4. Séparation du moteur de confiance ---');
check('avertissement de simulation présent', ANALYTICS_DISCLAIMER.includes('Simulation uniquement') && ANALYTICS_DISCLAIMER.includes('moteur de confiance'));
check('aucun moteur de confiance modifié : pas de fonctionnalité de verdict dans les analyses', !('buildVerification' in store));
check('table analyticsRuns initialisée séparément', Array.isArray(store.analyticsRuns));
check('plan effectif par défaut FREE', getEffectivePlan('utilisateur-inexistant') === 'FREE');

console.log(`\nPhase 25 analytics: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
