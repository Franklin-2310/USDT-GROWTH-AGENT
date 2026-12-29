/**
 * Veille crypto (phase 20).
 *
 * Chaîne de fournisseurs de news, essayés dans l'ordre de `NEWS_PROVIDER_ORDER`
 * (défaut : NewsData.io, APITube, Currents, TheNewsAPI, NewsAPI, Finnhub).
 * Le premier qui renvoie au moins un article valide sert la requête ; les
 * suivants servent de secours. Un fournisseur sans clé est ignoré. Un
 * fournisseur en échec est mis en veille (60 s par défaut ; 5 min pour 401,
 * 402, 403 ou 429) : il n'est pas retenté tout de suite.
 *
 * Les résultats sont cachés 10 min par requête. Aucun secret n'est journalisé
 * ni renvoyé. Si tout échoue, la fonction renvoie une liste vide avec les
 * tentatives : l'appelant continue sans news, sans erreur 5xx.
 */
import { GlobalCapError, outboundFetch } from './outbound.ts';
import { logError } from './logSafety.ts';

export type NewsProviderName = 'newsdata' | 'apitube' | 'currents' | 'thenews' | 'newsapi' | 'finnhub';

export interface NewsArticle {
  title: string;
  description: string;
  url: string;
  source: string;
  publishedAtUtc: string;
}

export interface NewsAttempt {
  provider: NewsProviderName;
  outcome: 'SUCCESS' | 'ERROR' | 'EMPTY' | 'COOLDOWN' | 'NOT_CONFIGURED' | 'SKIPPED_BUDGET';
  detail: string;
}

export interface NewsReport {
  query: string;
  collectedAtUtc: string;
  provider: NewsProviderName | null;
  articles: NewsArticle[];
  attempts: NewsAttempt[];
}

export interface NewsCollectOptions {
  bypassCache?: boolean;
  totalBudgetMs?: number;
}

const DEFAULT_ORDER: NewsProviderName[] = ['newsdata', 'apitube', 'currents', 'thenews', 'newsapi', 'finnhub'];
const MAX_ARTICLES = 10;
const CACHE_MAX = 50;
const USER_AGENT = 'USDT-Growth-Agent/1.0 (news research)';

interface ProviderConfig {
  provider: NewsProviderName;
  configured: boolean;
  apiKey: string;
  apiUrl: string;
}

const KEY_ENV: Record<NewsProviderName, string> = {
  newsdata: 'NEWSDATA_API_KEY',
  apitube: 'APITUBE_API_KEY',
  currents: 'CURRENTS_API_KEY',
  thenews: 'THENEWSAPI_API_KEY',
  newsapi: 'NEWSAPI_KEY',
  finnhub: 'FINNHUB_API_KEY',
};

const URL_ENV: Record<NewsProviderName, { name: string; fallback: string }> = {
  newsdata: { name: 'NEWSDATA_API_URL', fallback: 'https://newsdata.io' },
  apitube: { name: 'APITUBE_API_URL', fallback: 'https://api.apitube.io' },
  currents: { name: 'CURRENTS_API_URL', fallback: 'https://api.currentsapi.services' },
  thenews: { name: 'THENEWSAPI_API_URL', fallback: 'https://api.thenewsapi.com' },
  newsapi: { name: 'NEWSAPI_API_URL', fallback: 'https://newsapi.org' },
  finnhub: { name: 'FINNHUB_API_URL', fallback: 'https://finnhub.io' },
};

class NewsProviderError extends Error {
  readonly provider: NewsProviderName;
  readonly httpStatus: number | undefined;
  readonly longCooldown: boolean;

  constructor(provider: NewsProviderName, message: string, httpStatus?: number, longCooldown = false) {
    super(message);
    this.name = 'NewsProviderError';
    this.provider = provider;
    this.httpStatus = httpStatus;
    this.longCooldown = longCooldown;
  }
}

function isProviderName(value: string): value is NewsProviderName {
  return value === 'newsdata' || value === 'apitube' || value === 'currents' || value === 'thenews' || value === 'newsapi' || value === 'finnhub';
}

export function getNewsProviderOrder(env: NodeJS.ProcessEnv = process.env): NewsProviderName[] {
  const raw = env.NEWS_PROVIDER_ORDER?.trim();
  if (!raw) return DEFAULT_ORDER;
  const seen = new Set<NewsProviderName>();
  const order: NewsProviderName[] = [];
  for (const part of raw.split(',')) {
    const name = part.trim().toLowerCase();
    if (isProviderName(name) && !seen.has(name)) {
      seen.add(name);
      order.push(name);
    }
  }
  return order.length > 0 ? order : DEFAULT_ORDER;
}

export function getNewsProviderConfig(provider: NewsProviderName, env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  const apiKey = env[KEY_ENV[provider]]?.trim() || '';
  const urlDef = URL_ENV[provider];
  return {
    provider,
    configured: apiKey.length > 0,
    apiKey,
    apiUrl: (env[urlDef.name]?.trim() || urlDef.fallback).replace(/\/$/, ''),
  };
}

export function isNewsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getNewsProviderOrder(env).some((provider) => getNewsProviderConfig(provider, env).configured);
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function providerTimeoutMs(env: NodeJS.ProcessEnv): number {
  return parsePositiveInt(env.NEWS_PROVIDER_TIMEOUT_MS, 6_000, 1_000, 30_000);
}

function providerCooldownMs(env: NodeJS.ProcessEnv): number {
  return parsePositiveInt(env.NEWS_PROVIDER_COOLDOWN_SEC, 60, 5, 3_600) * 1_000;
}

function cacheTtlMs(env: NodeJS.ProcessEnv): number {
  return parsePositiveInt(env.NEWS_CACHE_TTL_SEC, 600, 30, 7_200) * 1_000;
}

function totalBudgetMs(env: NodeJS.ProcessEnv): number {
  return parsePositiveInt(env.NEWS_TOTAL_BUDGET_MS, 15_000, 1_000, 60_000);
}

interface ProviderHealth {
  openUntil: number;
  lastError: string | null;
}

const health = new Map<NewsProviderName, ProviderHealth>();
const cache = new Map<string, { at: number; report: NewsReport }>();

/** Remet l'état et le cache à zéro — réservé aux tests. */
export function resetNewsProviderState(): void {
  health.clear();
  cache.clear();
}

/** Vue de diagnostic, sans aucune clé. */
export function getNewsProviderStatus(env: NodeJS.ProcessEnv = process.env): Array<{
  provider: NewsProviderName;
  order: number;
  configured: boolean;
  cooldownUntilUtc: string | null;
}> {
  const now = Date.now();
  return getNewsProviderOrder(env).map((provider, index) => {
    const config = getNewsProviderConfig(provider, env);
    const entry = health.get(provider);
    return {
      provider,
      order: index + 1,
      configured: config.configured,
      cooldownUntilUtc: entry && entry.openUntil > now ? new Date(entry.openUntil).toISOString() : null,
    };
  });
}

function clean(value: unknown, max = 240): string {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function httpsUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (trimmed.length > 500 || /\s/.test(trimmed)) return '';
  return /^https:\/\/[^\s]+$/i.test(trimmed) ? trimmed : '';
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function toIsoUtc(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value < 1e12 ? value * 1_000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
  }
  if (typeof value !== 'string' || !value.trim()) return '';
  let text = value.trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) text = `${text.replace(' ', 'T')}Z`;
  else if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{4}$/.test(text)) {
    text = text.replace(' ', 'T').replace(/ ([+-]\d{2})(\d{2})$/, '$1:$2');
  }
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

interface RawArticle {
  title: unknown;
  description: unknown;
  url: unknown;
  source: unknown;
  publishedAt: unknown;
}

function normalizeArticles(rows: RawArticle[], limit = MAX_ARTICLES): NewsArticle[] {
  const seen = new Set<string>();
  const articles: NewsArticle[] = [];
  for (const row of rows) {
    const title = clean(row.title, 180);
    const url = httpsUrl(row.url);
    const publishedAtUtc = toIsoUtc(row.publishedAt);
    if (!title || !url || !publishedAtUtc) continue;
    if (/^\[removed\]/i.test(title)) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    articles.push({
      title,
      description: clean(row.description, 300),
      url,
      source: clean(row.source, 80) || hostOf(url),
      publishedAtUtc,
    });
  }
  return articles.sort((a, b) => b.publishedAtUtc.localeCompare(a.publishedAtUtc)).slice(0, limit);
}

async function requestJson(config: ProviderConfig, url: string, timeoutMs: number): Promise<unknown> {
  const res = await outboundFetch(
    'news',
    url,
    () => ({
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
    }),
    { maxAttempts: 1 }
  );
  if (!res.ok) {
    const longCooldown = res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429;
    throw new NewsProviderError(config.provider, `HTTP ${res.status}`, res.status, longCooldown);
  }
  try {
    return await res.json();
  } catch {
    throw new NewsProviderError(config.provider, 'réponse JSON invalide', undefined, false);
  }
}

async function fetchNewsData(config: ProviderConfig, query: string, timeout: number): Promise<NewsArticle[]> {
  const url = `${config.apiUrl}/api/1/latest?apikey=${encodeURIComponent(config.apiKey)}&q=${encodeURIComponent(query)}&language=en`;
  const body = (await requestJson(config, url, timeout)) as { results?: Array<Record<string, unknown>> };
  const rows = Array.isArray(body?.results) ? body.results : [];
  return normalizeArticles(
    rows.map((r) => ({
      title: r.title,
      description: r.description,
      url: r.link,
      source: r.source_name ?? r.source_id ?? '',
      publishedAt: r.pubDate,
    }))
  );
}

async function fetchApiTube(config: ProviderConfig, query: string, timeout: number): Promise<NewsArticle[]> {
  // APITube attend `query` (et non `q`) pour la recherche plein texte.
  const url = `${config.apiUrl}/v1/news/everything?api_key=${encodeURIComponent(config.apiKey)}&query=${encodeURIComponent(query)}&language=en&limit=10`;
  const body = (await requestJson(config, url, timeout)) as { results?: Array<Record<string, unknown>> };
  const rows = Array.isArray(body?.results) ? body.results : [];
  const english = rows.filter((r) => !r.language || r.language === 'en');
  const picked = english.length > 0 ? english : rows;
  return normalizeArticles(
    picked.map((r) => {
      const source = (r.source ?? {}) as Record<string, unknown>;
      return {
        title: r.title,
        description: r.description ?? r.summary,
        url: r.href ?? r.url,
        source: source.domain ?? source.name ?? '',
        publishedAt: r.published_at,
      };
    })
  );
}

async function fetchCurrents(config: ProviderConfig, query: string, timeout: number): Promise<NewsArticle[]> {
  const url = `${config.apiUrl}/v1/search?keywords=${encodeURIComponent(query)}&language=en&apiKey=${encodeURIComponent(config.apiKey)}`;
  const body = (await requestJson(config, url, timeout)) as { news?: Array<Record<string, unknown>> };
  const rows = Array.isArray(body?.news) ? body.news : [];
  return normalizeArticles(
    rows.map((r) => ({
      title: r.title,
      description: r.description,
      url: r.url,
      source: '',
      publishedAt: r.published,
    }))
  );
}

async function fetchTheNews(config: ProviderConfig, query: string, timeout: number): Promise<NewsArticle[]> {
  const url = `${config.apiUrl}/v1/news/top?api_token=${encodeURIComponent(config.apiKey)}&search=${encodeURIComponent(query)}&locale=us&limit=3`;
  const body = (await requestJson(config, url, timeout)) as { data?: Array<Record<string, unknown>> };
  const rows = Array.isArray(body?.data) ? body.data : [];
  return normalizeArticles(
    rows.map((r) => ({
      title: r.title,
      description: r.description ?? r.snippet,
      url: r.url,
      source: r.source,
      publishedAt: r.published_at,
    }))
  );
}

async function fetchNewsApi(config: ProviderConfig, query: string, timeout: number): Promise<NewsArticle[]> {
  const url = `${config.apiUrl}/v2/everything?q=${encodeURIComponent(query)}&language=en&sortBy=publishedAt&pageSize=10&apiKey=${encodeURIComponent(config.apiKey)}`;
  const body = (await requestJson(config, url, timeout)) as { articles?: Array<Record<string, unknown>> };
  const rows = Array.isArray(body?.articles) ? body.articles : [];
  return normalizeArticles(
    rows.map((r) => {
      const source = (r.source ?? {}) as Record<string, unknown>;
      return {
        title: r.title,
        description: r.description,
        url: r.url,
        source: source.name ?? '',
        publishedAt: r.publishedAt,
      };
    })
  );
}

async function fetchFinnhub(config: ProviderConfig, query: string, timeout: number): Promise<NewsArticle[]> {
  const url = `${config.apiUrl}/api/v1/news?category=crypto&token=${encodeURIComponent(config.apiKey)}`;
  const body = await requestJson(config, url, timeout);
  const rows = Array.isArray(body) ? (body as Array<Record<string, unknown>>) : [];
  // Finnhub ne prend pas de recherche : on filtre sur les mots de la requête,
  // et on garde les dernières actualités crypto si aucun mot ne correspond.
  const tokens = query
    .toLowerCase()
    .match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const matching = rows.filter((r) => {
    const text = `${String(r.headline ?? '')} ${String(r.summary ?? '')}`.toLowerCase();
    return tokens.some((t) => text.includes(t));
  });
  const picked = matching.length > 0 ? matching : rows;
  return normalizeArticles(
    picked.map((r) => ({
      title: r.headline,
      description: r.summary,
      url: r.url,
      source: r.source,
      publishedAt: r.datetime,
    }))
  );
}

const FETCHERS: Record<
  NewsProviderName,
  (config: ProviderConfig, query: string, timeoutMs: number) => Promise<NewsArticle[]>
> = {
  newsdata: fetchNewsData,
  apitube: fetchApiTube,
  currents: fetchCurrents,
  thenews: fetchTheNews,
  newsapi: fetchNewsApi,
  finnhub: fetchFinnhub,
};

/**
 * Collecte les actualités crypto pour `query` via la chaîne de secours.
 * Ne lève jamais : en cas d'échec total, `articles` est vide et `provider` vaut
 * `null`.
 */
export async function collectNews(rawQuery: string, options: NewsCollectOptions = {}): Promise<NewsReport> {
  const env = process.env;
  const query = clean(rawQuery, 80) || 'crypto';
  const cacheKey = query.toLowerCase();
  const now = Date.now();

  if (!options.bypassCache) {
    const hit = cache.get(cacheKey);
    if (hit && now - hit.at < cacheTtlMs(env)) {
      return hit.report;
    }
  }

  const startedAt = Date.now();
  const budget = options.totalBudgetMs ?? totalBudgetMs(env);
  const perProviderTimeout = Math.min(providerTimeoutMs(env), budget);
  const attempts: NewsAttempt[] = [];

  for (const provider of getNewsProviderOrder(env)) {
    const config = getNewsProviderConfig(provider, env);
    if (!config.configured) {
      attempts.push({ provider, outcome: 'NOT_CONFIGURED', detail: 'clé absente' });
      continue;
    }
    const entry = health.get(provider);
    if (entry && entry.openUntil > Date.now()) {
      attempts.push({
        provider,
        outcome: 'COOLDOWN',
        detail: `en veille jusqu’à ${new Date(entry.openUntil).toISOString()}`,
      });
      continue;
    }
    const remaining = budget - (Date.now() - startedAt);
    if (remaining < 500) {
      attempts.push({ provider, outcome: 'SKIPPED_BUDGET', detail: 'budget de temps épuisé' });
      break;
    }

    try {
      const articles = await FETCHERS[provider](config, query, Math.min(perProviderTimeout, remaining));
      if (articles.length === 0) {
        attempts.push({ provider, outcome: 'EMPTY', detail: 'aucun article' });
        continue;
      }
      health.delete(provider);
      attempts.push({ provider, outcome: 'SUCCESS', detail: `${articles.length} article(s)` });
      const report: NewsReport = {
        query,
        collectedAtUtc: new Date().toISOString(),
        provider,
        articles,
        attempts,
      };
      cache.set(cacheKey, { at: Date.now(), report });
      if (cache.size > CACHE_MAX) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      return report;
    } catch (error) {
      // Plafond global news atteint : pas de nouvel appel réseau, pas de veille
      // de santé journalisée, on passe au fournisseur suivant puis on renvoie
      // une liste vide (comportement dégradé habituel).
      if (error instanceof GlobalCapError) {
        attempts.push({ provider, outcome: 'COOLDOWN', detail: error.message });
        continue;
      }
      const failure =
        error instanceof NewsProviderError
          ? error
          : new NewsProviderError(provider, error instanceof Error ? error.message : String(error), undefined, false);
      const base = providerCooldownMs(env);
      const wait = failure.longCooldown ? Math.max(base, 300_000) : base;
      health.set(provider, { openUntil: Date.now() + wait, lastError: failure.message });
      logError(`news:${provider}`, new Error(failure.httpStatus ? `HTTP ${failure.httpStatus}` : failure.message));
      attempts.push({ provider, outcome: 'ERROR', detail: failure.message });
    }
  }

  const empty: NewsReport = {
    query,
    collectedAtUtc: new Date().toISOString(),
    provider: null,
    articles: [],
    attempts,
  };
  cache.set(cacheKey, { at: Date.now(), report: empty });
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return empty;
}
