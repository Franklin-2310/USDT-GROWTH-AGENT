import type { SocialSample, SocialSourceStatus, SocialTruthReport } from '../src/types/domain.ts';
import { analyzeSocialTruth } from './socialTruth.ts';

/**
 * Collecte des mentions publiques (phase 9) sur des sources gratuites, sans clé :
 * - Bluesky (API publique AT Protocol)
 * - Mastodon (recherche publique de mastodon.social)
 * - Lemmy (recherche publique de lemmy.world)
 *
 * X/Twitter est volontairement absent : la recherche est payante. Chaque source
 * est interrogée avec un délai court ; un échec réseau ou HTTP n'interrompt pas
 * les autres et apparaît dans `sources` avec son erreur.
 */

const COLLECT_TIMEOUT_MS = 8_000;
const CACHE_TTL_MS = 10 * 60_000;
const CACHE_MAX = 50;
const MAX_SAMPLES = 40;

const cache = new Map<string, { at: number; report: SocialTruthReport }>();

const USER_AGENT = 'USDT-Growth-Agent/1.0 (public research; contact: app owner)';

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

function isoOrEmpty(value: unknown): string {
  if (typeof value !== 'string' || !value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(COLLECT_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'délai dépassé';
    return error.message.slice(0, 120);
  }
  return String(error).slice(0, 120);
}

async function fetchBluesky(query: string): Promise<SocialSample[]> {
  // Deux hôtes équivalents : certains réseaux bloquent l'un des deux (CDN).
  const hosts = ['https://api.bsky.app', 'https://public.api.bsky.app'];
  let data: { posts?: Array<Record<string, any>> } | null = null;
  let lastError: unknown = null;
  for (const host of hosts) {
    try {
      data = (await getJson(`${host}/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(query)}&limit=50&sort=latest`)) as {
        posts?: Array<Record<string, any>>;
      };
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!data) throw lastError ?? new Error('Bluesky indisponible');
  const posts = Array.isArray(data?.posts) ? data.posts : [];
  const samples: SocialSample[] = [];
  for (const post of posts) {
    const handle = clean(post?.author?.handle, 80) || 'inconnu';
    const rkey = String(post?.uri ?? '').split('/').pop() ?? '';
    const text = clean(post?.record?.text, 240);
    const createdAtUtc = isoOrEmpty(post?.record?.createdAt ?? post?.indexedAt);
    if (!text || !rkey || !createdAtUtc) continue;
    samples.push({
      source: 'BLUESKY',
      author: handle,
      url: `https://bsky.app/profile/${encodeURIComponent(handle)}/post/${encodeURIComponent(rkey)}`,
      createdAtUtc,
      text,
    });
  }
  return samples.slice(0, 30);
}

async function fetchMastodon(query: string): Promise<SocialSample[]> {
  // La recherche publique de mastodon.social renvoie souvent une liste vide
  // sans jeton : on lit la chronologie publique du mot-dièse principal, qui ne
  // demande aucune clé. Un mot-dièse est un mot : on prend le premier terme.
  const tag = (query.toLowerCase().match(/[\p{L}\p{N}]{2,}/u)?.[0] ?? '').slice(0, 60);
  if (!tag) return [];
  const url = `https://mastodon.social/api/v1/timelines/tag/${encodeURIComponent(tag)}?limit=20`;
  const data = (await getJson(url)) as Array<Record<string, any>>;
  const statuses = Array.isArray(data) ? data : [];
  const samples: SocialSample[] = [];
  for (const status of statuses) {
    const author = clean(status?.account?.acct, 80) || 'inconnu';
    const text = clean(status?.content, 240);
    const createdAtUtc = isoOrEmpty(status?.created_at);
    const link = typeof status?.url === 'string' && /^https:\/\//i.test(status.url) ? status.url : '';
    if (!text || !link || !createdAtUtc) continue;
    samples.push({
      source: 'MASTODON',
      author: author.includes('@') ? author : `${author}@mastodon.social`,
      url: link,
      createdAtUtc,
      text,
    });
  }
  return samples.slice(0, 20);
}

async function fetchLemmy(query: string): Promise<SocialSample[]> {
  const url = `https://lemmy.world/api/v3/search?q=${encodeURIComponent(query)}&type_=Posts&sort=TopAll&limit=20`;
  const data = (await getJson(url)) as { posts?: Array<Record<string, any>> };
  const posts = Array.isArray(data?.posts) ? data.posts : [];
  const samples: SocialSample[] = [];
  for (const entry of posts) {
    const post = entry?.post ?? {};
    const author = clean(entry?.creator?.name, 80) || 'inconnu';
    const title = clean(post?.name, 160);
    const body = clean(post?.body, 160);
    const text = clean(body ? `${title} — ${body}` : title, 240);
    const createdAtUtc = isoOrEmpty(post?.published);
    const id = post?.id;
    if (!text || !createdAtUtc || id === undefined) continue;
    samples.push({
      source: 'LEMMY',
      author: `${author}@lemmy.world`,
      url: `https://lemmy.world/post/${encodeURIComponent(String(id))}`,
      createdAtUtc,
      text,
    });
  }
  return samples.slice(0, 20);
}

async function runSource(
  source: SocialSample['source'],
  task: () => Promise<SocialSample[]>,
  statuses: SocialSourceStatus[]
): Promise<SocialSample[]> {
  try {
    const samples = await task();
    statuses.push({ source, ok: true, count: samples.length, error: null });
    return samples;
  } catch (error) {
    statuses.push({ source, ok: false, count: 0, error: errorText(error) });
    return [];
  }
}

/** Interroge les trois sources publiques puis analyse les mentions. */
export async function collectSocialTruth(query: string, options: { bypassCache?: boolean } = {}): Promise<SocialTruthReport> {
  const trimmed = query.trim().slice(0, 120);
  const cacheKey = trimmed.toLowerCase();
  if (!options.bypassCache) {
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return hit.report;
    }
  }

  const statuses: SocialSourceStatus[] = [];
  const [bluesky, mastodon, lemmy] = await Promise.all([
    runSource('BLUESKY', () => fetchBluesky(trimmed), statuses),
    runSource('MASTODON', () => fetchMastodon(trimmed), statuses),
    runSource('LEMMY', () => fetchLemmy(trimmed), statuses),
  ]);

  const all = [...bluesky, ...mastodon, ...lemmy]
    .sort((a, b) => b.createdAtUtc.localeCompare(a.createdAtUtc))
    .slice(0, MAX_SAMPLES);

  const report = analyzeSocialTruth({ query: trimmed, samples: all, sources: statuses });

  cache.set(cacheKey, { at: Date.now(), report });
  if (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return report;
}

/** Vide le cache (tests). */
export function clearSocialCache(): void {
  cache.clear();
}
