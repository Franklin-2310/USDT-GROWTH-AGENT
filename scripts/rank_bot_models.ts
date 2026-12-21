/**
 * Classement des modèles de robots sur bougies réelles Binance (phase 15).
 *
 * Pour chaque modèle, rejoue un backtest sur plusieurs marchés et unités de
 * temps, puis agrège : rendement moyen, baisse maximale, facteur de profit,
 * taux de validation par la porte d'activation et nombre de trades.
 *
 * Usage : npm run rank:bots
 * Les résultats sont indicatifs : performances passées ≠ résultats futurs.
 */
import { BOT_MODEL_LIST, runBotBacktest } from '../server/botEngine.ts';
import type { BotModelSpec, MarketCandle } from '../src/types/domain.ts';

const SYMBOLS = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'BNB/USDT', 'XRP/USDT'];
const TIMEFRAMES: Array<{ tf: '1h' | '4h' | '1d'; limit: number }> = [
  { tf: '4h', limit: 2000 },
  { tf: '1d', limit: 1000 },
];

async function fetchPage(symbol: string, timeframe: string, limit: number, endTime: number | null): Promise<MarketCandle[]> {
  const pair = symbol.replace('/', '');
  const url =
    `https://api.binance.com/api/v3/klines?symbol=${pair}&interval=${timeframe}&limit=${limit}` +
    (endTime ? `&endTime=${endTime}` : '');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (res.ok) {
      const rows = (await res.json()) as unknown[];
      return rows.map((row) => {
        const r = row as unknown[];
        return {
          timestampUtc: new Date(Number(r[0])).toISOString(),
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          volume: Number(r[5]),
        };
      });
    }
    if (res.status === 429 || res.status >= 500) {
      await new Promise((resolve) => setTimeout(resolve, 1200 * (attempt + 1)));
      continue;
    }
    throw new Error(`Binance HTTP ${res.status} pour ${pair} ${timeframe}`);
  }
  throw new Error(`Binance indisponible pour ${pair} ${timeframe}`);
}

/** Récupère plusieurs pages Binance (l'API plafonne à 1000 bougies par appel). */
async function fetchCandles(symbol: string, timeframe: string, limit: number): Promise<MarketCandle[]> {
  let all: MarketCandle[] = [];
  let endTime: number | null = null;
  while (all.length < limit) {
    const need = Math.min(1000, limit - all.length);
    const page = await fetchPage(symbol, timeframe, need, endTime);
    if (page.length === 0) break;
    all = [...page, ...all];
    endTime = new Date(page[0].timestampUtc).getTime() - 1;
    if (page.length < need) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return all.slice(-limit);
}

interface ScenarioResult {
  symbol: string;
  timeframe: string;
  netPnlPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  tradesCount: number;
  passed: boolean;
}

interface Aggregate {
  model: BotModelSpec;
  scenarios: ScenarioResult[];
  passedCount: number;
  avgPnlPct: number;
  worstPnlPct: number;
  avgDrawdownPct: number;
  maxDrawdownPct: number;
  avgProfitFactor: number;
  totalTrades: number;
  score: number;
}

function round(v: number, digits = 2): number {
  return Number(v.toFixed(digits));
}

function aggregate(model: BotModelSpec, scenarios: ScenarioResult[]): Aggregate {
  const n = Math.max(1, scenarios.length);
  const passedCount = scenarios.filter((s) => s.passed).length;
  const avgPnlPct = scenarios.reduce((a, s) => a + s.netPnlPct, 0) / n;
  const worstPnlPct = Math.min(...scenarios.map((s) => s.netPnlPct));
  const avgDrawdownPct = scenarios.reduce((a, s) => a + s.maxDrawdownPct, 0) / n;
  const maxDrawdownPct = Math.max(...scenarios.map((s) => s.maxDrawdownPct));
  const avgProfitFactor = scenarios.reduce((a, s) => a + s.profitFactor, 0) / n;
  const totalTrades = scenarios.reduce((a, s) => a + s.tradesCount, 0);
  const passRate = passedCount / n;
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  // Score de robustesse sur 100 : validation (35), baisse (30), profit (20), rendement (15).
  const score =
    35 * passRate +
    30 * (1 - clamp(maxDrawdownPct / 30)) +
    20 * clamp(avgProfitFactor / 2) +
    15 * clamp((avgPnlPct + 10) / 20);
  return {
    model,
    scenarios,
    passedCount,
    avgPnlPct: round(avgPnlPct),
    worstPnlPct: round(worstPnlPct),
    avgDrawdownPct: round(avgDrawdownPct),
    maxDrawdownPct: round(maxDrawdownPct),
    avgProfitFactor: round(avgProfitFactor),
    totalTrades,
    score: round(score, 1),
  };
}

async function main(): Promise<void> {
  const allCandles: Record<string, MarketCandle[]> = {};
  for (const { tf, limit } of TIMEFRAMES) {
    for (const symbol of SYMBOLS) {
      const key = `${symbol}:${tf}`;
      allCandles[key] = await fetchCandles(symbol, tf, limit);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  const aggregates: Aggregate[] = [];
  for (const model of BOT_MODEL_LIST) {
    const scenarios: ScenarioResult[] = [];
    for (const { tf } of TIMEFRAMES) {
      for (const symbol of SYMBOLS) {
        const candles = allCandles[`${symbol}:${tf}`];
        const days = Math.round((candles.length * (tf === '1d' ? 24 : tf === '4h' ? 4 : 1)) / 24);
        const { backtest } = runBotBacktest({
          userId: 'rank',
          model,
          symbol,
          timeframe: tf,
          periodDays: days,
          virtualCapitalUsdt: 100,
          candles,
        });
        scenarios.push({
          symbol,
          timeframe: tf,
          netPnlPct: backtest.netPnlPct,
          maxDrawdownPct: backtest.maxDrawdownPct,
          profitFactor: backtest.profitFactor,
          tradesCount: backtest.tradesCount,
          passed: backtest.passed,
        });
      }
    }
    aggregates.push(aggregate(model, scenarios));
    console.log(
      `${model.id.padEnd(10)} rendement moyen ${String(round(aggregates[aggregates.length - 1].avgPnlPct)).padStart(7)} % | baisse max ${String(aggregates[aggregates.length - 1].maxDrawdownPct).padStart(5)} % | PF moyen ${aggregates[aggregates.length - 1].avgProfitFactor} | validés ${aggregates[aggregates.length - 1].passedCount}/${scenarios.length}`
    );
  }

  const ranked = [...aggregates].sort((a, b) => a.score - b.score);
  console.log('\n=== Classement (du moins performant au plus robuste et performant) ===');
  ranked.forEach((a, index) => {
    console.log(
      `${index + 1}. ${a.model.name} (${a.model.id}) — score ${a.score}/100 — rendement moyen ${a.avgPnlPct} %, pire ${a.worstPnlPct} %, baisse max ${a.maxDrawdownPct} %, PF moyen ${a.avgProfitFactor}, validés ${a.passedCount}/${a.scenarios.length}, ${a.totalTrades} trades`
    );
  });
  console.log('\nDétail par scénario :');
  for (const a of ranked) {
    console.log(`\n${a.model.name} (${a.model.id})`);
    for (const s of a.scenarios) {
      console.log(
        `  ${s.symbol.padEnd(8)} ${s.timeframe.padEnd(2)} : ${String(s.netPnlPct).padStart(7)} % | DD ${String(s.maxDrawdownPct).padStart(5)} % | PF ${String(s.profitFactor).padStart(4)} | ${String(s.tradesCount).padStart(3)} trades | ${s.passed ? 'VALIDÉ' : 'refusé'}`
      );
    }
  }
}

main().catch((error) => {
  console.error('ERREUR', error);
  process.exit(1);
});
