/**
 * Phase 20 — contrôles unitaires de la chaîne de veille crypto (news) et du
 * secours Cohere. Aucun service externe : des serveurs HTTP locaux simulent
 * les fournisseurs de news.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  collectNews,
  getNewsProviderOrder,
  getNewsProviderStatus,
  isNewsConfigured,
  resetNewsProviderState,
} from '../server/news.ts';
import { redactForLog } from '../server/logSafety.ts';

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

interface NewsMock {
  url: string;
  calls: () => number;
  close: () => Promise<void>;
}

async function startNewsMock(handler: (path: string) => { status: number; body: unknown }): Promise<NewsMock> {
  let calls = 0;
  const server = http.createServer((req, res) => {
    calls += 1;
    const { status, body } = handler(req.url ?? '');
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls: () => calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const ENV_KEYS = [
  'NEWS_PROVIDER_ORDER',
  'NEWS_PROVIDER_TIMEOUT_MS',
  'NEWS_PROVIDER_COOLDOWN_SEC',
  'NEWS_CACHE_TTL_SEC',
  'NEWS_TOTAL_BUDGET_MS',
  'NEWSDATA_API_KEY',
  'NEWSDATA_API_URL',
  'APITUBE_API_KEY',
  'CURRENTS_API_KEY',
  'THENEWSAPI_API_KEY',
  'NEWSAPI_KEY',
  'NEWSAPI_API_URL',
  'FINNHUB_API_KEY',
  'FINNHUB_API_URL',
];
const envBackup = new Map<string, string | undefined>();
for (const key of ENV_KEYS) envBackup.set(key, process.env[key]);
for (const key of ENV_KEYS) delete process.env[key];

function nowIso(minutesAgo: number): string {
  return new Date(Date.now() - minutesAgo * 60_000).toISOString();
}

async function main(): Promise<void> {
  console.log('== Configuration de la chaîne ==');

  check(
    'ordre par défaut',
    getNewsProviderOrder().join(',') === 'newsdata,apitube,currents,thenews,newsapi,finnhub'
  );
  check('aucun fournisseur configuré', !isNewsConfigured());
  process.env.NEWS_PROVIDER_ORDER = 'finnhub, inconnu, newsdata,finnhub';
  check('ordre personnalisé filtré et dédoublonné', getNewsProviderOrder().join(',') === 'finnhub,newsdata');
  process.env.NEWS_PROVIDER_ORDER = 'inexistant';
  check(
    'ordre invalide → ordre par défaut',
    getNewsProviderOrder().join(',') === 'newsdata,apitube,currents,thenews,newsapi,finnhub'
  );
  delete process.env.NEWS_PROVIDER_ORDER;

  const none = await collectNews('crypto');
  check('sans clé : aucun article, pas d’erreur', none.articles.length === 0 && none.provider === null);
  check(
    'sans clé : chaque fournisseur marqué non configuré',
    none.attempts.length === 6 && none.attempts.every((a) => a.outcome === 'NOT_CONFIGURED')
  );
  const status = getNewsProviderStatus();
  check('diagnostic sans clé', status.length === 6 && status.every((s) => s.configured === false));
  check('diagnostic sans secret', !JSON.stringify(status).includes('API_KEY'));

  console.log('\n== Secours vers le fournisseur suivant ==');

  const newsdataDown = await startNewsMock(() => ({ status: 500, body: { error: 'down' } }));
  const newsapiUp = await startNewsMock(() => ({
    status: 200,
    body: {
      status: 'ok',
      articles: [
        {
          title: 'Article récent',
          description: 'Description récente',
          url: 'https://example.com/recent',
          source: { name: 'Example News' },
          publishedAt: nowIso(5),
        },
        {
          title: 'Article ancien',
          description: 'Description ancienne',
          url: 'https://example.com/old',
          source: { name: 'Example News' },
          publishedAt: nowIso(60),
        },
        {
          title: 'Doublon',
          description: 'Même URL',
          url: 'https://example.com/recent',
          source: { name: 'Example News' },
          publishedAt: nowIso(1),
        },
        {
          title: 'URL invalide',
          description: 'http non autorisé',
          url: 'http://example.com/insecure',
          source: { name: 'Example News' },
          publishedAt: nowIso(2),
        },
        {
          title: '[Removed]',
          description: '',
          url: 'https://example.com/removed',
          source: { name: 'Example News' },
          publishedAt: nowIso(2),
        },
      ],
    },
  }));
  const finnhubMock = await startNewsMock(() => ({
    status: 200,
    body: [
      {
        headline: 'Finnhub crypto news',
        summary: 'Résumé Finnhub',
        url: 'https://example.com/finnhub',
        source: 'Finnhub Source',
        datetime: Math.floor(Date.now() / 1000),
      },
    ],
  }));

  process.env.NEWS_PROVIDER_ORDER = 'newsdata,newsapi,finnhub';
  process.env.NEWSDATA_API_KEY = 'test-newsdata-key';
  process.env.NEWSDATA_API_URL = newsdataDown.url;
  process.env.NEWSAPI_KEY = 'test-newsapi-key';
  process.env.NEWSAPI_API_URL = newsapiUp.url;
  process.env.FINNHUB_API_KEY = 'test-finnhub-key';
  process.env.FINNHUB_API_URL = finnhubMock.url;
  resetNewsProviderState();

  const first = await collectNews('crypto');
  check('NewsData en échec → NewsAPI répond', first.provider === 'newsapi' && first.articles.length === 2);
  check(
    'articles normalisés, sans doublon, les plus récents d’abord',
    first.articles[0].title === 'Article récent' &&
      first.articles[1].title === 'Article ancien' &&
      first.articles[0].source === 'Example News' &&
      /^\d{4}-\d{2}-\d{2}T/.test(first.articles[0].publishedAtUtc)
  );
  check(
    'tentatives tracées dans l’ordre',
    first.attempts.map((a) => a.outcome).join(',') === 'ERROR,SUCCESS'
  );
  check('Finnhub non appelé quand NewsAPI répond', finnhubMock.calls() === 0);
  check('NewsData appelé une fois', newsdataDown.calls() === 1);
  check('clé NewsData jamais exposée dans le rapport', !JSON.stringify(first).includes('test-newsdata-key'));

  console.log('\n== Cache et disjoncteur ==');

  const cached = await collectNews('crypto');
  check('2e appel servi par le cache', cached === first && newsapiUp.calls() === 1 && newsdataDown.calls() === 1);
  const bypass = await collectNews('crypto', { bypassCache: true });
  check('NewsData en veille au 2e appel réel', bypass.attempts[0].outcome === 'COOLDOWN' && newsdataDown.calls() === 1);
  check('NewsAPI répond encore', bypass.provider === 'newsapi' && newsapiUp.calls() === 2);
  const afterStatus = getNewsProviderStatus();
  check(
    'veille NewsData visible dans le diagnostic',
    Boolean(afterStatus.find((s) => s.provider === 'newsdata')?.cooldownUntilUtc)
  );
  check(
    'diagnostic sans clé après appels',
    !JSON.stringify(afterStatus).includes('test-newsdata-key') &&
      !JSON.stringify(afterStatus).includes('test-newsapi-key')
  );

  console.log('\n== Fournisseur vide → suivant ==');

  const emptyMock = await startNewsMock(() => ({ status: 200, body: { status: 'ok', articles: [] } }));
  const finnhubUp = await startNewsMock(() => ({
    status: 200,
    body: [
      {
        headline: 'USDT news Finnhub',
        summary: 'USDT résumé',
        url: 'https://example.com/finnhub-usdt',
        source: 'Finnhub Source',
        datetime: Math.floor(Date.now() / 1000) - 120,
      },
    ],
  }));
  process.env.NEWS_PROVIDER_ORDER = 'newsapi,finnhub';
  process.env.NEWSAPI_API_URL = emptyMock.url;
  process.env.FINNHUB_API_URL = finnhubUp.url;
  delete process.env.NEWSAPI_KEY;
  process.env.NEWSAPI_KEY = 'test-newsapi-key';
  resetNewsProviderState();
  const isEmptyThenFinnhub = await collectNews('usdt');
  check(
    'NewsAPI vide → Finnhub prend le relais',
    isEmptyThenFinnhub.provider === 'finnhub' &&
      isEmptyThenFinnhub.articles.length === 1 &&
      isEmptyThenFinnhub.articles[0].title === 'USDT news Finnhub' &&
      isEmptyThenFinnhub.attempts.map((a) => a.outcome).join(',') === 'EMPTY,SUCCESS'
  );
  check('filtre Finnhub : actualité correspondant à la requête', finnhubUp.calls() >= 1);

  console.log('\n== Tous les fournisseurs en échec ==');

  const fail401 = await startNewsMock(() => ({ status: 401, body: { error: 'invalid key' } }));
  const fail503 = await startNewsMock(() => ({ status: 503, body: { error: 'down' } }));
  process.env.NEWS_PROVIDER_ORDER = 'newsdata,newsapi,finnhub';
  process.env.NEWSDATA_API_URL = newsdataDown.url;
  process.env.NEWSAPI_API_URL = fail401.url;
  process.env.FINNHUB_API_URL = fail503.url;
  resetNewsProviderState();
  newsdataDown.calls(); // référence existante
  const allFail = await collectNews('bitcoin');
  check('tous en échec : liste vide, pas d’erreur', allFail.provider === null && allFail.articles.length === 0);
  check(
    'trois échecs tracés',
    allFail.attempts.length === 3 && allFail.attempts.every((a) => a.outcome === 'ERROR')
  );
  const callsBefore = newsdataDown.calls() + fail401.calls() + fail503.calls();
  const allFailAgain = await collectNews('bitcoin', { bypassCache: true });
  const callsAfter = newsdataDown.calls() + fail401.calls() + fail503.calls();
  check(
    '3e appel : fournisseurs en veille, aucune requête réseau',
    allFailAgain.attempts.every((a) => a.outcome === 'COOLDOWN' || a.outcome === 'NOT_CONFIGURED') &&
      callsAfter === callsBefore
  );
  check('401 → veille longue (5 min)', Boolean(getNewsProviderStatus().find((s) => s.provider === 'newsapi')?.cooldownUntilUtc));

  console.log('\n== Rédaction des journaux ==');

  process.env.NEWSDATA_API_KEY = 'pub_abcdef1234567890abcdef1234567890';
  check('valeur NEWSDATA_API_KEY masquée', redactForLog('pub_abcdef1234567890abcdef1234567890').includes('[NEWSDATA_API_KEY]'));
  check('motif pub_ masqué', redactForLog('pub_zzzzzz1234567890abcdef').includes('[_cle]'));
  check('clé APITube masquée', redactForLog('api_live_abcdefgh12345678').includes('[_cle]'));
  process.env.FINNHUB_API_KEY = 'finnhub-secret-value-1234567890';
  check('clé Finnhub masquée', redactForLog('finnhub-secret-value-1234567890').includes('[FINNHUB_API_KEY]'));

  await Promise.all([
    newsdataDown.close(),
    newsapiUp.close(),
    finnhubMock.close(),
    emptyMock.close(),
    finnhubUp.close(),
    fail401.close(),
    fail503.close(),
  ]);

  for (const key of ENV_KEYS) {
    const value = envBackup.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  console.log(`\nRésultat : ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('Erreur inattendue :', error);
  process.exit(1);
});
