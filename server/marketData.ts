import type { MarketCandle } from '../src/types/domain.ts';
import { outboundFetch } from './outbound.ts';

/**
 * Bougies OHLCV réelles via l'API publique Binance (aucune clé requise).
 *
 * Choix : Binance plutôt que CoinGecko pour l'historique — CoinGecko plafonne
 * fortement les appels OHLC sans clé payante, alors que `/api/v3/klines` est
 * gratuit et limité à 1200 requêtes/minute par IP.
 *
 * En cas d'échec (réseau, blocage régional, quota), on renvoie null : l'appelant
 * retombe sur le générateur synthétique et l'indique explicitement (`isDemoFallback`).
 */

export type KlineTimeframe = '15m' | '1h' | '4h' | '1d';

const CACHE_TTL_MS = 60_000;
const MIN_CANDLES = 30;

const cache = new Map<string, { at: number; candles: MarketCandle[] }>();

export function getMarketDataProviderName(): string {
  return process.env.MARKET_DATA_DISABLED === 'true' ? 'Synthétique (désactivé)' : 'Binance Public API';
}

export async function fetchKlines(
  symbol: string,
  timeframe: KlineTimeframe,
  limit = 90
): Promise<MarketCandle[] | null> {
  if (process.env.MARKET_DATA_DISABLED === 'true') return null;

  const cacheKey = `${symbol}:${timeframe}:${limit}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return cached.candles;
  }

  const pair = symbol.replace('/', '').toUpperCase();
  try {
    // File sortante : un appel à la fois, 120 ms d'intervalle (quota public
    // Binance 1200/min par IP) et un réessai si l'API répond 429/5xx.
    const res = await outboundFetch(
      'market',
      `https://api.binance.com/api/v3/klines?symbol=${pair}&interval=${timeframe}&limit=${limit}`,
      () => ({ signal: AbortSignal.timeout(6_000) })
    );
    if (!res.ok) return null;
    const rows = (await res.json()) as unknown;
    if (!Array.isArray(rows)) return null;

    const candles: MarketCandle[] = rows
      .map((row) => {
        const item = row as unknown[];
        return {
          timestampUtc: new Date(Number(item[0])).toISOString(),
          open: Number(item[1]),
          high: Number(item[2]),
          low: Number(item[3]),
          close: Number(item[4]),
          volume: Number(item[5]),
        };
      })
      .filter((c) => Number.isFinite(c.close) && c.close > 0);

    if (candles.length < MIN_CANDLES) return null;
    cache.set(cacheKey, { at: Date.now(), candles });
    return candles;
  } catch {
    return null;
  }
}
