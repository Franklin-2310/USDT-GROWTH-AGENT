import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, CheckCircle2, ChevronDown, ChevronUp, FileText, ShieldCheck } from 'lucide-react';
import { apiFetch, downloadTextFile, formatDateTime } from '../lib/api';
import type { AnalyticsRun, BotBacktest, BacktestRun, UserProfile } from '../types/domain';

interface AnalyticsViewProps {
  user: UserProfile;
}

interface OverviewResponse {
  enabled: boolean;
  reason: string | null;
  plan: string;
  disclaimer: string;
  trustEngineUnchanged: boolean;
  limits: { validationPerDay: number; marketPerDay: number; comparisonPerDay: number; reportPerDay: number };
  usage: { validationUsed: number; marketUsed: number; comparisonUsed: number; reportUsed: number };
}

const KIND_LABELS: Record<AnalyticsRun['kind'], string> = {
  VALIDATION: 'Validation de backtest',
  MARKET: 'Recherche de marché',
  RISK: 'Analyse de risque',
  COMPARISON: 'Comparaison des modèles',
  REPORT: 'Rapport',
};

function flagLabel(flag: string): string {
  const labels: Record<string, string> = {
    INSUFFICIENT_DATA: 'Historique insuffisant',
    SYNTHETIC_DATA: 'Données synthétiques',
    FEW_OR_MISSING_TRADES: 'Peu ou pas de transactions détaillées',
    LOW_STATISTICAL_SIGNIFICANCE: 'Significativité statistique faible',
    SHARPE_CI_INCLUDES_ZERO: 'Intervalle de confiance du Sharpe inclut zéro',
    INCONSISTENT_WINDOWS: 'Fenêtres de performance incohérentes',
    DATA_GAPS: 'Trous dans les données',
    DUPLICATE_TIMESTAMPS: 'Horodatages en double',
    NON_POSITIVE_PRICES: 'Prix non positifs',
    SHORT_HISTORY: 'Historique court',
  };
  return labels[flag] ?? flag;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({ user }) => {
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [runs, setRuns] = useState<AnalyticsRun[]>([]);
  const [botBacktests, setBotBacktests] = useState<BotBacktest[]>([]);
  const [labBacktests, setLabBacktests] = useState<BacktestRun[]>([]);
  const [selectedBacktest, setSelectedBacktest] = useState('');
  const [symbol, setSymbol] = useState('BTC/USDT');
  const [timeframe, setTimeframe] = useState<'15m' | '1h' | '4h' | '1d'>('4h');
  const [periodDays, setPeriodDays] = useState('60');
  const [capital, setCapital] = useState('100');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const loadAll = async () => {
    const [ov, runRes, lab, bots] = await Promise.all([
      apiFetch<OverviewResponse>('/api/v1/analytics/overview'),
      apiFetch<{ runs: AnalyticsRun[] }>('/api/v1/analytics/runs?limit=30'),
      apiFetch<{ backtests: BacktestRun[] }>('/api/v1/trading/lab'),
      apiFetch<{ backtests: BotBacktest[] }>('/api/v1/bots'),
    ]);
    setOverview(ov);
    setRuns(runRes.runs);
    setLabBacktests(lab.backtests);
    setBotBacktests(bots.backtests);
  };

  useEffect(() => {
    loadAll().catch(() => {});
  }, []);

  const backtestOptions = useMemo(
    () => [
      ...botBacktests.map((b) => ({
        id: `${b.id}|BOT`,
        label: `[Robot] ${b.modelName} · ${b.symbol} ${b.timeframe} · ${formatDateTime(b.createdAtUtc)}`,
      })),
      ...labBacktests.map((b) => ({
        id: `${b.id}|LAB`,
        label: `[Trading Lab] ${b.strategyName} · ${b.symbol} ${b.timeframe} · ${formatDateTime(b.createdAtUtc)}`,
      })),
    ],
    [botBacktests, labBacktests]
  );

  const runAction = async (key: string, action: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await action();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur pendant l’analyse.');
    } finally {
      setBusy(null);
    }
  };

  const handleValidate = () => {
    if (!selectedBacktest) {
      setError('Choisissez d’abord un backtest existant.');
      return;
    }
    const [backtestId, source] = selectedBacktest.split('|');
    void runAction('validate', () =>
      apiFetch('/api/v1/analytics/backtests/validate', {
        method: 'POST',
        body: JSON.stringify({ backtestId, source }),
      })
    );
  };

  const handleMarket = () =>
    runAction('market', () =>
      apiFetch('/api/v1/analytics/market-research', {
        method: 'POST',
        body: JSON.stringify({ symbol, timeframe }),
      })
    );

  const handleCompare = () =>
    runAction('compare', () =>
      apiFetch('/api/v1/analytics/model-comparison', {
        method: 'POST',
        body: JSON.stringify({ symbol, timeframe, periodDays: Number(periodDays), virtualCapitalUsdt: Number(capital) }),
      })
    );

  const handleReport = () =>
    runAction('report', () =>
      apiFetch('/api/v1/analytics/reports', {
        method: 'POST',
        body: JSON.stringify({ runIds: runs.slice(0, 5).map((r) => r.id) }),
      })
    );

  const exportRun = (run: AnalyticsRun) => {
    if (run.kind === 'REPORT' && typeof run.result.markdown === 'string') {
      downloadTextFile(`rapport-analytique-${run.id}.md`, run.result.markdown, 'text/markdown');
      return;
    }
    downloadTextFile(`analyse-${run.id}.json`, JSON.stringify(run, null, 2), 'application/json');
  };

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-bold flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[var(--accent-primary)]" />
              Analyses quantitatives
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Backtesting, validation statistique, risque et recherche de marché. Simulation uniquement, aucun ordre réel.
            </p>
          </div>
          {overview && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] px-3 py-1 text-xs font-medium">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              Moteur de confiance inchangé
            </span>
          )}
        </div>
        {overview && !overview.enabled && (
          <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            Service d’analyse désactivé sur ce serveur. {overview.reason}
          </div>
        )}
        {overview && (
          <div className="mt-4 grid grid-cols-2 gap-2 text-xs text-[var(--text-secondary)] sm:grid-cols-4">
            <div className="rounded-xl border border-[var(--border-subtle)] p-2.5">
              Validations : <strong>{overview.usage.validationUsed}/{overview.limits.validationPerDay}</strong>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] p-2.5">
              Marché : <strong>{overview.usage.marketUsed}/{overview.limits.marketPerDay}</strong>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] p-2.5">
              Comparaisons : <strong>{overview.usage.comparisonUsed}/{overview.limits.comparisonPerDay}</strong>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] p-2.5">
              Rapports : <strong>{overview.usage.reportUsed}/{overview.limits.reportPerDay}</strong>
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-400">{error}</div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-3">
          <h2 className="font-semibold text-sm">1. Valider un backtest existant</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            Vérifie la significativité statistique, la cohérence des fenêtres et le risque de surapprentissage.
          </p>
          <select
            value={selectedBacktest}
            onChange={(e) => setSelectedBacktest(e.target.value)}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
          >
            <option value="">— Choisir un backtest —</option>
            {backtestOptions.map((b) => (
              <option key={b.id} value={b.id}>{b.label}</option>
            ))}
          </select>
          {backtestOptions.length === 0 && (
            <p className="text-xs text-[var(--text-secondary)]">
              Aucun backtest. Créez-en un dans Trading Lab ou Robots.
            </p>
          )}
          <button
            type="button"
            onClick={handleValidate}
            disabled={busy !== null || !overview?.enabled}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            {busy === 'validate' ? 'Analyse en cours…' : 'Valider ce backtest'}
          </button>
        </section>

        <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-3">
          <h2 className="font-semibold text-sm">2. Recherche de marché et comparaison</h2>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-[var(--text-secondary)]">
              Paire
              <input
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs text-[var(--text-secondary)]">
              Unité de temps
              <select
                value={timeframe}
                onChange={(e) => setTimeframe(e.target.value as '15m' | '1h' | '4h' | '1d')}
                className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              >
                <option value="15m">15 minutes</option>
                <option value="1h">1 heure</option>
                <option value="4h">4 heures</option>
                <option value="1d">1 jour</option>
              </select>
            </label>
            <label className="text-xs text-[var(--text-secondary)]">
              Période (jours)
              <input
                type="number"
                min={7}
                max={180}
                value={periodDays}
                onChange={(e) => setPeriodDays(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs text-[var(--text-secondary)]">
              Capital virtuel (USDT)
              <input
                type="number"
                min={10}
                value={capital}
                onChange={(e) => setCapital(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleMarket}
              disabled={busy !== null || !overview?.enabled}
              className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              {busy === 'market' ? 'Analyse…' : 'Recherche de marché'}
            </button>
            <button
              type="button"
              onClick={handleCompare}
              disabled={busy !== null || !overview?.enabled}
              className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              {busy === 'compare' ? 'Comparaison…' : 'Comparer les 6 modèles'}
            </button>
            <button
              type="button"
              onClick={handleReport}
              disabled={busy !== null || !overview?.enabled || runs.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-sm font-semibold disabled:opacity-50"
            >
              <FileText className="w-4 h-4" />
              {busy === 'report' ? 'Rédaction…' : 'Générer un rapport'}
            </button>
          </div>
        </section>
      </div>

      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
        <h2 className="font-semibold text-sm mb-3">Historique des analyses ({runs.length})</h2>
        {runs.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">Aucune analyse pour le moment.</p>
        ) : (
          <div className="space-y-2">
            {runs.map((run) => {
              const open = expanded === run.id;
              return (
                <div key={run.id} className="rounded-xl border border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : run.id)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{run.title}</p>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {KIND_LABELS[run.kind]} · {formatDateTime(run.createdAtUtc)} · empreinte {run.dataHash.slice(0, 10)}…
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {run.flags.length > 0 && (
                        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-500">
                          {run.flags.length} alerte(s)
                        </span>
                      )}
                      {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </div>
                  </button>
                  {open && (
                    <div className="border-t border-[var(--border-subtle)] p-4 space-y-3 text-xs">
                      {run.kind === 'REPORT' && typeof run.result.markdown === 'string' ? (
                        <pre className="whitespace-pre-wrap break-words font-sans text-[var(--text-primary)]">{run.result.markdown}</pre>
                      ) : (
                        <>
                          {run.flags.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {run.flags.map((f) => (
                                <span key={f} className="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-500">
                                  {flagLabel(f)}
                                </span>
                              ))}
                            </div>
                          )}
                          <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--bg-canvas)] p-3 font-mono text-[11px]">
                            {JSON.stringify(run.result, null, 2)}
                          </pre>
                        </>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[var(--text-secondary)]">{run.verdictNote}</p>
                        <button
                          type="button"
                          onClick={() => exportRun(run)}
                          className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 font-semibold"
                        >
                          {run.kind === 'REPORT' ? 'Télécharger le rapport' : 'Exporter JSON'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <p className="text-xs text-[var(--text-secondary)]">
        Utilisateur : {user.email} · Les analyses sont séparées du moteur de confiance (22 règles, 5 verdicts, 2 scores).
      </p>
    </div>
  );
};
