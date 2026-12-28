/**
 * Orchestrateur d'agents analytiques (phase 25).
 *
 * Cinq agents serveur : Market Research, Quantitative Analysis, Risk
 * Management, Model Validation, Report Generation. Ils appellent le service
 * Python interne et stockent des resultats separes. Ils ne modifient jamais
 * le Confidence Engine (`server/trust.ts`).
 */
import crypto from 'node:crypto';
import type { AnalyticsRun, AnalyticsRunKind, BotBacktest, BacktestRun } from '../src/types/domain.ts';
import { saveStore, store } from './store.ts';
import { BOT_MODEL_LIST, runBotBacktest } from './botEngine.ts';
import { fetchKlines, type KlineTimeframe } from './marketData.ts';
import { callAnalytics } from './analyticsClient.ts';

export const ANALYTICS_DISCLAIMER =
  'Simulation uniquement : ces analyses portent sur des données historiques et des capitaux virtuels. Aucun ordre réel n’est passé. Les performances passées ne garantissent pas les résultats futurs. Le moteur de confiance reste inchangé et déterministe.';

export class AnalyticsInputError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'AnalyticsInputError';
    this.code = code;
    this.status = status;
  }
}

const ANALYTICS_RUN_LIMIT_PER_USER = 40;

export function normalizeAnalyticsSymbol(raw: unknown): string {
  const value = String(raw ?? 'BTC/USDT').trim().toUpperCase().replace('-', '/');
  return /^[A-Z0-9]{2,12}\/[A-Z0-9]{2,12}$/.test(value) ? value : 'BTC/USDT';
}

export function normalizeAnalyticsTimeframe(raw: unknown): KlineTimeframe {
  return raw === '15m' || raw === '1h' || raw === '4h' || raw === '1d' ? raw : '4h';
}

function persistAnalyticsRun(
  userId: string,
  data: {
    kind: AnalyticsRunKind;
    title: string;
    symbol: string | null;
    timeframe: string | null;
    engineVersion: string;
    schemaVersion: string;
    dataHash: string;
    inputSummary: Record<string, unknown>;
    result: Record<string, unknown>;
    flags: string[];
  }
): AnalyticsRun {
  const run: AnalyticsRun = {
    id: `ana-${crypto.randomUUID()}`,
    userId,
    kind: data.kind,
    title: data.title,
    symbol: data.symbol,
    timeframe: data.timeframe,
    engineVersion: data.engineVersion,
    schemaVersion: data.schemaVersion,
    dataHash: data.dataHash,
    inputSummary: data.inputSummary,
    result: data.result,
    flags: data.flags,
    verdictNote: 'Analyse séparée : ne modifie ni les 22 règles, ni les 5 verdicts, ni les 2 scores du moteur de confiance.',
    createdAtUtc: new Date().toISOString(),
    isSimulationOnly: true,
  };
  store.analyticsRuns.unshift(run);
  const mine = store.analyticsRuns.filter((r) => r.userId === userId);
  if (mine.length > ANALYTICS_RUN_LIMIT_PER_USER) {
    const excess = new Set(mine.slice(ANALYTICS_RUN_LIMIT_PER_USER).map((r) => r.id));
    store.analyticsRuns = store.analyticsRuns.filter((r) => !excess.has(r.id));
  }
  saveStore();
  return run;
}

function envelopeMeta(payload: Record<string, unknown>): {
  engineVersion: string;
  schemaVersion: string;
  dataHash: string;
} {
  return {
    engineVersion: String(payload.engineVersion ?? '1.0.0'),
    schemaVersion: String(payload.schemaVersion ?? '1.0'),
    dataHash: String(payload.dataHash ?? ''),
  };
}

function flagsFromValidation(payload: Record<string, unknown>): string[] {
  const flags = payload.flags;
  return Array.isArray(flags) ? flags.map(String) : [];
}

export function findBacktestForUser(
  userId: string,
  backtestId: string,
  source?: string
): { run: BacktestRun | BotBacktest; origin: 'BOT' | 'LAB' } | null {
  if (typeof backtestId !== 'string' || !backtestId.trim()) return null;
  if (!source || source === 'BOT' || source === 'AUTO') {
    const bot = store.botBacktests.find((b) => b.id === backtestId && b.userId === userId);
    if (bot) return { run: bot, origin: 'BOT' };
  }
  if (!source || source === 'LAB' || source === 'AUTO') {
    const lab = store.backtests.find((b) => b.id === backtestId && b.userId === userId);
    if (lab) return { run: lab, origin: 'LAB' };
  }
  return null;
}

/** Agent Validation + agent Risk sur un backtest deja stocke. */
export async function runValidationAgent(userId: string, backtestId: string, source?: string): Promise<AnalyticsRun> {
  const found = findBacktestForUser(userId, backtestId, source);
  if (!found) {
    throw new AnalyticsInputError('BACKTEST_NOT_FOUND', 'Backtest introuvable pour ce compte.', 404);
  }
  const { run: bt, origin } = found;
  if (!Array.isArray(bt.equityCurve) || bt.equityCurve.length < 5) {
    throw new AnalyticsInputError('BACKTEST_TOO_SHORT', 'Ce backtest a trop peu de points pour être analysé.', 422);
  }
  const isBot = origin === 'BOT';
  const title = isBot ? (bt as BotBacktest).modelName : (bt as BacktestRun).strategyName;
  const inputSummary = {
    backtestId: bt.id,
    origin,
    symbol: bt.symbol,
    timeframe: bt.timeframe,
    periodDays: bt.periodDays,
    virtualCapitalUsdt: bt.virtualCapitalUsdt,
    points: bt.equityCurve.length,
  };
  const equityCurve = bt.equityCurve.map((p) => ({ timestampUtc: p.timestampUtc, equity: p.equity }));
  const validation = await callAnalytics<Record<string, unknown>>('/v1/validate', {
    equityCurve,
    timeframe: bt.timeframe,
    initialCapitalUsdt: bt.virtualCapitalUsdt,
    nSimulations: 500,
    nBootstrap: 500,
    nWindows: 5,
    seed: 42,
    dataQuality: { source: 'BINANCE_PUBLIC', isSynthetic: false, provided: true },
  });
  const risk = await callAnalytics<Record<string, unknown>>('/v1/risk', {
    equityCurve,
    timeframe: bt.timeframe,
    initialCapitalUsdt: bt.virtualCapitalUsdt,
  });
  const meta = envelopeMeta(validation);
  return persistAnalyticsRun(userId, {
    kind: 'VALIDATION',
    title: `Validation — ${title} ${bt.symbol} ${bt.timeframe}`,
    symbol: bt.symbol,
    timeframe: bt.timeframe,
    engineVersion: meta.engineVersion,
    schemaVersion: meta.schemaVersion,
    dataHash: meta.dataHash,
    inputSummary,
    result: {
      existingBacktest: {
        modelId: isBot ? (bt as BotBacktest).modelId : null,
        netPnlPct: bt.netPnlPct,
        maxDrawdownPct: bt.maxDrawdownPct,
        profitFactor: bt.profitFactor,
        winRatePct: bt.winRatePct,
        tradesCount: bt.tradesCount,
        passed: isBot ? (bt as BotBacktest).passed : null,
      },
      validation,
      risk,
    },
    flags: flagsFromValidation(validation),
  });
}

/** Agent Market Research sur des bougies reelles Binance. */
export async function runMarketResearchAgent(
  userId: string,
  rawSymbol: unknown,
  rawTimeframe: unknown
): Promise<AnalyticsRun> {
  const symbol = normalizeAnalyticsSymbol(rawSymbol);
  const timeframe = normalizeAnalyticsTimeframe(rawTimeframe);
  const limit = timeframe === '1d' ? 365 : timeframe === '4h' ? 500 : 400;
  const candles = await fetchKlines(symbol, timeframe, limit);
  if (!candles || candles.length < 30) {
    throw new AnalyticsInputError(
      'MARKET_DATA_UNAVAILABLE',
      'Données de marché réelles indisponibles. Aucune analyse n’est produite sans données.',
      503
    );
  }
  let benchmarkCandles: typeof candles | null = null;
  if (symbol !== 'BTC/USDT') {
    try {
      benchmarkCandles = await fetchKlines('BTC/USDT', timeframe, limit);
    } catch {
      benchmarkCandles = null;
    }
  }
  const market = await callAnalytics<Record<string, unknown>>('/v1/market', {
    symbol,
    timeframe,
    candles: candles.map((c) => ({ ...c })),
    benchmarkCandles: benchmarkCandles?.map((c) => ({ ...c })) ?? null,
  });
  const meta = envelopeMeta(market);
  const quality = (market.dataQuality ?? {}) as Record<string, unknown>;
  const flags: string[] = [];
  if (quality.isSynthetic) flags.push('SYNTHETIC_DATA');
  if (Number(quality.gaps ?? 0) > 0) flags.push('DATA_GAPS');
  if (Number(quality.duplicateTimestamps ?? 0) > 0) flags.push('DUPLICATE_TIMESTAMPS');
  if (Number(quality.nonPositivePrices ?? 0) > 0) flags.push('NON_POSITIVE_PRICES');
  if (Number(quality.bars ?? 0) < 60) flags.push('SHORT_HISTORY');
  return persistAnalyticsRun(userId, {
    kind: 'MARKET',
    title: `Recherche de marché — ${symbol} ${timeframe}`,
    symbol,
    timeframe,
    engineVersion: meta.engineVersion,
    schemaVersion: meta.schemaVersion,
    dataHash: meta.dataHash,
    inputSummary: {
      symbol,
      timeframe,
      bars: candles.length,
      source: 'BINANCE_PUBLIC',
      benchmarkUsed: Boolean(benchmarkCandles),
    },
    result: { market, risk: null, validation: null },
    flags,
  });
}

/** Agent Quantitative : compare les 6 modeles existants sur le meme jeu de bougies. */
export async function runModelComparisonAgent(
  userId: string,
  rawSymbol: unknown,
  rawTimeframe: unknown,
  rawPeriodDays: unknown,
  rawCapital: unknown
): Promise<AnalyticsRun> {
  const symbol = normalizeAnalyticsSymbol(rawSymbol);
  const timeframe = normalizeAnalyticsTimeframe(rawTimeframe);
  const periodDays = Math.max(7, Math.min(180, Math.round(Number(rawPeriodDays ?? 60) || 60)));
  const capital = Math.max(10, Math.min(1_000_000, Number(rawCapital ?? 100) || 100));
  const hours = timeframe === '1h' ? 1 : timeframe === '4h' ? 4 : timeframe === '15m' ? 0.25 : 24;
  const needed = Math.ceil((periodDays * 24) / hours) + 60;
  const limit = Math.max(100, Math.min(1000, needed));
  const candles = await fetchKlines(symbol, timeframe, limit);
  if (!candles || candles.length < 60) {
    throw new AnalyticsInputError(
      'MARKET_DATA_UNAVAILABLE',
      'Données de marché réelles indisponibles. Comparaison refusée (aucune donnée inventée).',
      503
    );
  }
  const models: Array<Record<string, unknown>> = [];
  let lastMeta = { engineVersion: '1.0.0', schemaVersion: '1.0', dataHash: '' };
  for (const model of BOT_MODEL_LIST) {
    const { backtest } = runBotBacktest({
      userId,
      model,
      symbol,
      timeframe: timeframe === '15m' ? '1h' : timeframe,
      periodDays,
      virtualCapitalUsdt: capital,
      candles,
    });
    const equityCurve = backtest.equityCurve.map((p) => ({ timestampUtc: p.timestampUtc, equity: p.equity }));
    const validation = await callAnalytics<Record<string, unknown>>('/v1/validate', {
      equityCurve,
      timeframe,
      initialCapitalUsdt: capital,
      nSimulations: 200,
      nBootstrap: 200,
      nWindows: 4,
      seed: 42,
      dataQuality: { source: 'BINANCE_PUBLIC', isSynthetic: false, provided: true },
    });
    lastMeta = envelopeMeta(validation);
    const metrics = (validation.metrics ?? {}) as Record<string, unknown>;
    models.push({
      modelId: model.id,
      modelName: model.name,
      strategyName: model.strategyName,
      gatePassed: backtest.passed,
      gateReasons: backtest.gateReasons,
      backtest: {
        netPnlPct: backtest.netPnlPct,
        maxDrawdownPct: backtest.maxDrawdownPct,
        profitFactor: backtest.profitFactor,
        winRatePct: backtest.winRatePct,
        tradesCount: backtest.tradesCount,
      },
      metrics,
      validation: {
        overfitRisk: validation.overfitRisk,
        flags: validation.flags,
        monteCarlo: validation.monteCarlo,
        bootstrap: validation.bootstrap,
        walkForward: validation.walkForward,
      },
    });
  }
  const ranked = [...models].sort((a, b) => {
    const sa = Number(((a.metrics ?? {}) as Record<string, unknown>).sharpe ?? -Infinity);
    const sb = Number(((b.metrics ?? {}) as Record<string, unknown>).sharpe ?? -Infinity);
    return (Number.isFinite(sb) ? sb : -Infinity) - (Number.isFinite(sa) ? sa : -Infinity);
  });
  const flags = [...new Set(models.flatMap((m) => {
    const v = (m.validation ?? {}) as Record<string, unknown>;
    return Array.isArray(v.flags) ? v.flags.map(String) : [];
  }))];
  return persistAnalyticsRun(userId, {
    kind: 'COMPARISON',
    title: `Comparaison des 6 modèles — ${symbol} ${timeframe} (${periodDays} j)`,
    symbol,
    timeframe,
    engineVersion: lastMeta.engineVersion,
    schemaVersion: lastMeta.schemaVersion,
    dataHash: lastMeta.dataHash,
    inputSummary: { symbol, timeframe, periodDays, virtualCapitalUsdt: capital, bars: candles.length, source: 'BINANCE_PUBLIC' },
    result: {
      comparison: {
        bestSharpeModelId: ranked[0]?.modelId ?? null,
        bestSharpeModelName: ranked[0]?.modelName ?? null,
        modelCount: models.length,
        note: 'Classement par ratio de Sharpe annualisé. Les portes d’activation existantes restent valables.',
      },
      models: ranked,
      risk: null,
    },
    flags,
  });
}

function summarizeRunForReport(run: AnalyticsRun): string[] {
  const result = run.result as Record<string, any>;
  const lines: string[] = [`Run ${run.id} (${run.kind}) — ${run.createdAtUtc}`];
  if (run.kind === 'VALIDATION') {
    const v = result.validation ?? {};
    const metrics = v.metrics ?? {};
    const risk = result.risk ?? {};
    lines.push(`Backtest source : ${JSON.stringify(run.inputSummary)}`);
    lines.push(
      `Métriques : rendement net ${metrics.netPnlPct ?? 'n/d'} %, drawdown max ${metrics.maxDrawdownPct ?? 'n/d'} %, Sharpe ${metrics.sharpe ?? 'n/d'}, Sortino ${metrics.sortino ?? 'n/d'}, volatilité ${metrics.volatilityPct ?? 'n/d'} %.`
    );
    lines.push(
      `Validation : risque de surapprentissage ${v.overfitRisk ?? 'n/d'} ; p-value Sharpe ${v.monteCarlo?.pValueSharpe ?? 'n/d'} ; IC 95 % du Sharpe [${v.bootstrap?.ciLower ?? 'n/d'} ; ${v.bootstrap?.ciUpper ?? 'n/d'}] ; cohérence des fenêtres ${v.walkForward?.consistencyRate ?? 'n/d'}.`
    );
    lines.push(`Drapeaux : ${run.flags.length ? run.flags.join(', ') : 'aucun'}.`);
    lines.push(
      `Risque : VaR 95 % ${risk.var95Pct ?? 'n/d'} %, ES 95 % ${risk.es95Pct ?? 'n/d'} %, pire barre ${risk.worstBarPct ?? 'n/d'} %, ${Array.isArray(risk.drawdowns) ? risk.drawdowns.length : 0} épisode(s) de drawdown suivi(s).`
    );
  } else if (run.kind === 'MARKET') {
    const m = result.market ?? {};
    lines.push(
      `Marché ${m.symbol ?? run.symbol} ${m.timeframe ?? run.timeframe} : ${m.bars ?? 'n/d'} bougies, rendement de période ${m.periodReturnPct ?? 'n/d'} %, volatilité annualisée ${m.annualizedVolatilityPct ?? 'n/d'} %, tendance ${m.trend ?? 'n/d'}, régime ${m.regime ?? 'n/d'}, drawdown max ${m.maxDrawdownPct ?? 'n/d'} %.`
    );
    if (m.benchmarkCorrelation !== undefined && m.benchmarkCorrelation !== null) {
      lines.push(`Corrélation avec BTC/USDT : ${m.benchmarkCorrelation}.`);
    }
    lines.push(`Drapeaux : ${run.flags.length ? run.flags.join(', ') : 'aucun'}.`);
  } else if (run.kind === 'COMPARISON') {
    lines.push(`Comparaison de ${result.comparison?.modelCount ?? 'n/d'} modèles. Meilleur Sharpe : ${result.comparison?.bestSharpeModelName ?? 'n/d'}.`);
    for (const m of Array.isArray(result.models) ? result.models : []) {
      lines.push(
        `${m.modelName} (${m.modelId}) : PnL ${m.backtest?.netPnlPct ?? 'n/d'} %, drawdown ${m.backtest?.maxDrawdownPct ?? 'n/d'} %, Sharpe ${m.metrics?.sharpe ?? 'n/d'}, surapprentissage ${m.validation?.overfitRisk ?? 'n/d'}, porte ${m.gatePassed ? 'passée' : 'refusée'}.`
      );
    }
  } else if (run.kind === 'REPORT') {
    lines.push(`Rapport composite basé sur : ${JSON.stringify(run.inputSummary.runIds ?? [])}.`);
  }
  lines.push(run.verdictNote);
  return lines;
}

/** Agent Report Generation : rapport deterministe a partir des runs stockes. */
export async function runReportAgent(userId: string, runIdsRaw: unknown): Promise<AnalyticsRun> {
  let runs: AnalyticsRun[];
  if (Array.isArray(runIdsRaw) && runIdsRaw.length > 0) {
    const ids = runIdsRaw.map(String).slice(0, 8);
    runs = ids
      .map((id) => store.analyticsRuns.find((r) => r.id === id && r.userId === userId))
      .filter((r): r is AnalyticsRun => Boolean(r));
    if (runs.length === 0) {
      throw new AnalyticsInputError('RUN_NOT_FOUND', 'Aucune analyse correspondante pour ce compte.', 404);
    }
  } else {
    runs = store.analyticsRuns.filter((r) => r.userId === userId).slice(0, 5);
    if (runs.length === 0) {
      throw new AnalyticsInputError('NO_ANALYTICS_RUN', 'Lancez d’abord au moins une analyse.', 409);
    }
  }
  const sections = runs.map((run) => ({ heading: run.title, lines: summarizeRunForReport(run) }));
  const report = await callAnalytics<Record<string, unknown>>('/v1/report', {
    title: 'Rapport analytique — USDT Growth Agent',
    sections,
    disclaimer: ANALYTICS_DISCLAIMER,
  });
  const meta = envelopeMeta(report);
  return persistAnalyticsRun(userId, {
    kind: 'REPORT',
    title: `Rapport analytique (${runs.length} analyse(s))`,
    symbol: null,
    timeframe: null,
    engineVersion: meta.engineVersion,
    schemaVersion: meta.schemaVersion,
    dataHash: meta.dataHash,
    inputSummary: { runIds: runs.map((r) => r.id) },
    result: { markdown: report.markdown ?? '', sections: sections.length, sourceRuns: runs.map((r) => r.id) },
    flags: [],
  });
}

export function listAnalyticsRunsForUser(userId: string, limit = 20): AnalyticsRun[] {
  return store.analyticsRuns.filter((r) => r.userId === userId).slice(0, Math.max(1, Math.min(50, limit)));
}

export function getAnalyticsRunForUser(userId: string, runId: string): AnalyticsRun | null {
  return store.analyticsRuns.find((r) => r.id === runId && r.userId === userId) ?? null;
}
