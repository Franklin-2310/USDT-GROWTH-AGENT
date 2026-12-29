/**
 * Contrôles des garde-fous de coûts (étape 4) :
 *   - plafonds globaux journaliers IA et news (tous comptes confondus) ;
 *   - comptage dans la file sortante et lever d'erreur au plafond ;
 *   - cache CoinGecko de 300 s, y compris après un échec réseau.
 *
 * Aucun serveur, aucune base, aucun réseau réel : `fetch` est simulé.
 */
import {
  consumeGlobalCap,
  getGlobalCapStats,
  GlobalCapError,
  globalCapLimit,
  outboundFetch,
  resetOutboundState,
} from '../server/outbound.ts';
import { getMarketPricesSnapshot, resetMarketPricesCacheForTests } from '../server/engines.ts';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

const originalFetch = globalThis.fetch;
const savedEnv = {
  ai: process.env.AI_GLOBAL_DAILY_LIMIT,
  news: process.env.NEWS_GLOBAL_DAILY_LIMIT,
  ttl: process.env.COINGECKO_CACHE_TTL_SEC,
};

function restoreEnv() {
  for (const [key, value] of [
    ['AI_GLOBAL_DAILY_LIMIT', savedEnv.ai],
    ['NEWS_GLOBAL_DAILY_LIMIT', savedEnv.news],
    ['COINGECKO_CACHE_TTL_SEC', savedEnv.ttl],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

async function main() {
  // 1. Valeurs par défaut.
  delete process.env.AI_GLOBAL_DAILY_LIMIT;
  delete process.env.NEWS_GLOBAL_DAILY_LIMIT;
  check('plafond global IA par défaut = 200', globalCapLimit('ai') === 200, String(globalCapLimit('ai')));
  check('plafond global news par défaut = 300', globalCapLimit('news') === 300, String(globalCapLimit('news')));

  // 2. Réglage par variable d'environnement.
  process.env.AI_GLOBAL_DAILY_LIMIT = '2';
  process.env.NEWS_GLOBAL_DAILY_LIMIT = '1';
  check('AI_GLOBAL_DAILY_LIMIT est lu', globalCapLimit('ai') === 2, String(globalCapLimit('ai')));
  check('NEWS_GLOBAL_DAILY_LIMIT est lu', globalCapLimit('news') === 1, String(globalCapLimit('news')));
  process.env.AI_GLOBAL_DAILY_LIMIT = 'abc';
  check('valeur invalide → repli sur le défaut', globalCapLimit('ai') === 200, String(globalCapLimit('ai')));
  process.env.AI_GLOBAL_DAILY_LIMIT = '0';
  check('valeur 0 acceptée (bloque tout)', globalCapLimit('ai') === 0, String(globalCapLimit('ai')));
  process.env.AI_GLOBAL_DAILY_LIMIT = '2';

  // 3. Consommation et erreur au plafond, compteurs IA et news séparés.
  resetOutboundState();
  const first = consumeGlobalCap('ai');
  const second = consumeGlobalCap('ai');
  check('compteur IA incrémenté', first.used === 1 && second.used === 2, `${first.used}, ${second.used}`);
  let aiError: unknown = null;
  try {
    consumeGlobalCap('ai');
  } catch (error) {
    aiError = error;
  }
  check('plafond IA atteint → GlobalCapError', aiError instanceof GlobalCapError && aiError.code === 'AI_GLOBAL_DAILY_LIMIT');
  check('plafond IA : limite exposée', aiError instanceof GlobalCapError && aiError.limit === 2);

  consumeGlobalCap('news');
  let newsError: unknown = null;
  try {
    consumeGlobalCap('news');
  } catch (error) {
    newsError = error;
  }
  check('plafond news atteint → GlobalCapError', newsError instanceof GlobalCapError && newsError.code === 'NEWS_GLOBAL_DAILY_LIMIT');
  check('compteur news indépendant du compteur IA', getGlobalCapStats().find((s) => s.scope === 'news')?.usedToday === 1);
  check('getGlobalCapStats expose les plafonds', JSON.stringify(getGlobalCapStats().map((s) => [s.scope, s.dailyLimit])) === '[["ai",2],["news",1]]');

  // 4. La file sortante compte les appels IA et news, pas les autres.
  resetOutboundState();
  process.env.AI_GLOBAL_DAILY_LIMIT = '1';
  process.env.NEWS_GLOBAL_DAILY_LIMIT = '1';
  globalThis.fetch = (async () => new Response('{"ok":true}', { status: 200 })) as typeof fetch;
  await outboundFetch('groq', 'https://example.test/ai', {});
  let outboundAiError: unknown = null;
  try {
    await outboundFetch('openrouter', 'https://example.test/ai2', {});
  } catch (error) {
    outboundAiError = error;
  }
  check('outboundFetch IA consomme le plafond', getGlobalCapStats().find((s) => s.scope === 'ai')?.usedToday === 1);
  check('outboundFetch IA bloqué au plafond', outboundAiError instanceof GlobalCapError);

  await outboundFetch('news', 'https://example.test/news', {});
  let outboundNewsError: unknown = null;
  try {
    await outboundFetch('news', 'https://example.test/news2', {});
  } catch (error) {
    outboundNewsError = error;
  }
  check('outboundFetch news bloqué au plafond', outboundNewsError instanceof GlobalCapError);

  resetOutboundState();
  await outboundFetch('telegram', 'https://example.test/tg', {});
  check(
    'telegram ne consomme pas les plafonds IA/news',
    getGlobalCapStats().every((s) => s.usedToday === 0)
  );

  // 5. Cache CoinGecko : un seul appel réseau pendant 300 s.
  delete process.env.COINGECKO_CACHE_TTL_SEC;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ tether: { usd: 1, eur: 0.92 }, bitcoin: { usd: 100000 } }), { status: 200 });
  }) as typeof fetch;
  resetMarketPricesCacheForTests();
  const p1 = await getMarketPricesSnapshot();
  const p2 = await getMarketPricesSnapshot();
  check('CoinGecko : un seul appel réseau sur deux lectures', calls === 1, `${calls} appel(s)`);
  check('CoinGecko : prix lu et servi depuis le cache', p1.btcUsd === 100000 && p2.btcUsd === 100000 && p2.isStale === false);

  // 6. Après un échec réseau, pas de nouvel essai avant la fin de la fenêtre.
  calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error('réseau indisponible');
  }) as typeof fetch;
  resetMarketPricesCacheForTests();
  const f1 = await getMarketPricesSnapshot();
  const f2 = await getMarketPricesSnapshot();
  check('CoinGecko en échec : un seul essai sur la fenêtre', calls === 1, `${calls} tentative(s)`);
  check('CoinGecko en échec : repli marqué obsolète', f1.isStale === true && f2.isStale === true);

  console.log(`\nGarde-fous de coûts : ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log('Échecs : ' + failures.join(' ; '));
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  })
  .finally(() => {
    globalThis.fetch = originalFetch;
    restoreEnv();
  });
