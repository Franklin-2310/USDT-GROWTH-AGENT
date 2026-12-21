import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Bot, RefreshCw, ShieldAlert, Square } from 'lucide-react';
import { apiFetch, formatDateTime } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type { BotBacktest, BotModelSpec, BotRun, BotWorkspaceSnapshot, UserProfile } from '../types/domain';

interface BotTradingViewProps {
  user: UserProfile;
}

const SYMBOLS = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'BNB/USDT', 'XRP/USDT'];

function fmt(value: number, decimals = 2): string {
  return value.toLocaleString('fr-FR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function runEquity(run: BotRun): number {
  const price = run.lastPriceUsdt ?? run.entryPrice ?? 0;
  return run.cashUsdt + run.quantity * price;
}

function pct(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(2)} %`;
}

const FALLBACK_DISCLAIMER =
  'Simulation uniquement : backtests et robots papier n’exécutent aucun ordre réel et n’utilisent aucune clé d’exchange. Les performances passées ne garantissent pas les résultats futurs.';

// Accepte uniquement une réponse complète du serveur ; sinon l’écran affiche une erreur claire.
function normalizeSnapshot(raw: unknown): BotWorkspaceSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Partial<BotWorkspaceSnapshot>;
  if (!Array.isArray(data.models) || !Array.isArray(data.backtests) || !Array.isArray(data.runs) || !Array.isArray(data.trades)) {
    return null;
  }
  return {
    models: data.models,
    backtests: data.backtests,
    runs: data.runs,
    trades: data.trades,
    disclaimer: typeof data.disclaimer === 'string' && data.disclaimer ? data.disclaimer : FALLBACK_DISCLAIMER,
    isSimulationOnly: data.isSimulationOnly !== false,
    realAuto: data.realAuto && typeof data.realAuto === 'object' ? data.realAuto : undefined,
  };
}

const SNAPSHOT_ERROR = 'Réponse incomplète du serveur pour les robots. Redémarrez le serveur (routes /api/v1/bots) puis rechargez la page.';

export const BotTradingView: React.FC<BotTradingViewProps> = ({ user }) => {
  const t = getTranslations(user.language);
  const [snapshot, setSnapshot] = useState<BotWorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [symbol, setSymbol] = useState('BTC/USDT');
  const [timeframe, setTimeframe] = useState<'auto' | '1h' | '4h' | '1d'>('auto');
  const [periodDays, setPeriodDays] = useState('60');
  const [capital, setCapital] = useState('100');
  const [executionMode, setExecutionMode] = useState<'PAPER' | 'REAL'>('PAPER');
  const [realConnectionId, setRealConnectionId] = useState('');
  const [realPassword, setRealPassword] = useState('');
  const [realConfirm, setRealConfirm] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = normalizeSnapshot(await apiFetch<unknown>('/api/v1/bots'));
      if (!next) throw new Error(SNAPSHOT_ERROR);
      setSnapshot(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runAction = async (action: () => Promise<BotWorkspaceSnapshot | { snapshot: BotWorkspaceSnapshot }>, success: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await action();
      const next = normalizeSnapshot('snapshot' in result ? result.snapshot : result);
      if (!next) throw new Error(SNAPSHOT_ERROR);
      setSnapshot(next);
      setMessage(success);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action impossible.');
    } finally {
      setBusy(false);
    }
  };

  const tfFor = (model: BotModelSpec): '1h' | '4h' | '1d' => (timeframe === 'auto' ? model.timeframe : timeframe);

  const backtestFor = (model: BotModelSpec): BotBacktest | null =>
    snapshot?.backtests.find(
      (b) => b.modelId === model.id && b.symbol === symbol && b.timeframe === tfFor(model)
    ) ?? null;

  const canStart = (model: BotModelSpec): boolean => {
    const bt = backtestFor(model);
    return Boolean(bt?.passed);
  };

  const runBacktest = (model: BotModelSpec) =>
    runAction(
      async () => {
        const res = await apiFetch<{ backtest: BotBacktest; snapshot: BotWorkspaceSnapshot }>('/api/v1/bots/backtests', {
          method: 'POST',
          body: JSON.stringify({
            modelId: model.id,
            symbol,
            timeframe: tfFor(model),
            periodDays: Number(periodDays),
            virtualCapitalUsdt: Number(capital),
          }),
        });
        return res;
      },
      `Backtest ${model.name} terminé.`
    );

  const startRun = (model: BotModelSpec) =>
    runAction(
      async () => {
        const payload: Record<string, unknown> = {
          modelId: model.id,
          symbol,
          timeframe: tfFor(model),
          virtualCapitalUsdt: Number(capital),
          executionMode,
        };
        if (executionMode === 'REAL') {
          payload.connectionId = realConnectionId || snapshot?.realAuto?.connections[0]?.id || '';
          payload.password = realPassword;
          payload.confirmText = realConfirm;
        }
        const res = await apiFetch<{ run: BotRun; snapshot: BotWorkspaceSnapshot }>('/api/v1/bots/runs', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        return res;
      },
      executionMode === 'REAL'
        ? `Robot ${model.name} démarré en RÉEL : les ordres partent sur l’exchange dans les plafonds du mandat.`
        : `Robot ${model.name} démarré en simulation.`
    );

  const tickRun = (run: BotRun) =>
    runAction(
      async () => {
        const res = await apiFetch<{ snapshot: BotWorkspaceSnapshot; signal: { reason: string }; price: number; trades: unknown[] }>(
          `/api/v1/bots/runs/${run.id}/tick`,
          { method: 'POST', body: '{}' }
        );
        const real = run.executionMode === 'REAL';
        if (res.trades.length === 0) {
          setMessage(`Tick effectué : prix ${fmt(res.price)} USDT · ${res.signal.reason} Aucun ordre ${real ? 'réel' : 'simulé'}.`);
        } else {
          setMessage(`Tick effectué : ${res.trades.length} ordre(s) ${real ? 'réel(s)' : 'simulé(s)'} sur ${run.symbol}.`);
        }
        return res;
      },
      'Tick effectué.'
    );

  const stopRun = (run: BotRun) =>
    runAction(
      async () => apiFetch<{ snapshot: BotWorkspaceSnapshot }>(`/api/v1/bots/runs/${run.id}/stop`, { method: 'POST', body: '{}' }),
      `Robot ${run.modelName} arrêté.`
    );

  const emergencyStop = () =>
    runAction(
      async () => apiFetch<{ snapshot: BotWorkspaceSnapshot }>('/api/v1/bots/emergency-stop', { method: 'POST', body: '{}' }),
      'Arrêt d’urgence effectué.'
    );

  const runs = snapshot?.runs ?? [];
  const trades = useMemo(() => (snapshot?.trades ?? []).slice(0, 30), [snapshot]);
  const activeRuns = runs.filter((r) => r.status === 'RUNNING').length;

  const renderCurve = (bt: BotBacktest) => {
    const pts = Array.isArray(bt.equityCurve) ? bt.equityCurve : [];
    if (pts.length < 2) return null;
    const vals = pts.map((p) => p.equity);
    const minV = Math.min(...vals) * 0.99;
    const maxV = Math.max(...vals) * 1.01;
    const span = maxV - minV || 1;
    const w = 560;
    const h = 120;
    const poly = pts
      .map((p, i) => {
        const x = 10 + (i / (pts.length - 1)) * (w - 20);
        const y = h - 14 - ((p.equity - minV) / span) * (h - 28);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-28">
        <line x1="10" y1={h - 14} x2={w - 10} y2={h - 14} stroke="var(--border-subtle)" />
        <polyline fill="none" stroke="var(--accent-primary)" strokeWidth="2.5" points={poly} />
      </svg>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Bot className="w-7 h-7 text-[var(--accent-secondary)]" />
            <span>{t.nav.bots}</span>
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Trois modèles de robots sur de vrais prix Binance. Backtest obligatoire avant démarrage. Simulation par défaut ; le mode réel envoie des ordres automatiques sur votre exchange dans les plafonds du mandat auto.
          </p>
        </div>
        <button
          type="button"
          disabled={busy || activeRuns === 0}
          onClick={() => void emergencyStop()}
          className="min-h-[44px] px-4 rounded-[10px] bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-500/40 text-xs font-semibold text-red-700 dark:text-red-300 inline-flex items-center gap-2 disabled:opacity-50"
        >
          <ShieldAlert className="w-4 h-4" />
          <span>Arrêt d’urgence ({activeRuns})</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/35 border border-red-300 dark:border-red-500/40 text-xs text-red-800 dark:text-red-300">
          {error}
        </div>
      )}
      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-300 dark:border-emerald-500/40 text-xs text-emerald-800 dark:text-emerald-300">
          {message}
        </div>
      )}

      {/* Paramètres communs */}
      <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
        <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Paramètres du test</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)] font-medium">Marché</span>
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            >
              {SYMBOLS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)] font-medium">Unité de temps</span>
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as typeof timeframe)}
              className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            >
              <option value="auto">Auto (selon le modèle)</option>
              <option value="1h">1 heure</option>
              <option value="4h">4 heures</option>
              <option value="1d">1 jour</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)] font-medium">Période du backtest (jours)</span>
            <input
              type="number"
              min="7"
              max="180"
              value={periodDays}
              onChange={(e) => setPeriodDays(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[var(--text-secondary)] font-medium">
              {executionMode === 'REAL' ? 'Capital alloué (USDT)' : 'Capital virtuel (USDT)'}
            </span>
            <input
              type="number"
              min="10"
              value={capital}
              onChange={(e) => setCapital(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            />
          </label>
        </div>

        <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[var(--text-secondary)] font-medium">Mode d’exécution</span>
            <span
              className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${
                executionMode === 'REAL'
                  ? 'text-red-700 dark:text-red-400 border-red-300 dark:border-red-500/40'
                  : 'text-[var(--text-muted)] border-[var(--border-subtle)]'
              }`}
            >
              {executionMode === 'REAL' ? 'RÉEL — argent de l’utilisateur' : 'Simulation'}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setExecutionMode('PAPER')}
              className={`min-h-[40px] px-3 rounded-[10px] border text-xs font-medium ${
                executionMode === 'PAPER'
                  ? 'bg-[var(--accent-primary)] text-white border-transparent'
                  : 'bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--text-primary)]'
              }`}
            >
              Simulation
            </button>
            <button
              type="button"
              disabled={!snapshot?.realAuto?.available}
              onClick={() => setExecutionMode('REAL')}
              className={`min-h-[40px] px-3 rounded-[10px] border text-xs font-semibold disabled:opacity-50 ${
                executionMode === 'REAL'
                  ? 'bg-red-600 text-white border-transparent'
                  : 'bg-[var(--bg-surface)] border-[var(--border-strong)] text-[var(--text-primary)]'
              }`}
            >
              Réel (exchange)
            </button>
          </div>
          {executionMode === 'REAL' ? (
            snapshot?.realAuto?.available ? (
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Connexion exchange</span>
                    <select
                      value={realConnectionId || snapshot.realAuto.connections[0]?.id || ''}
                      onChange={(e) => setRealConnectionId(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
                    >
                      {snapshot.realAuto.connections.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.providerName} — {c.maskedAccount}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Mot de passe</span>
                    <input
                      type="password"
                      value={realPassword}
                      onChange={(e) => setRealPassword(e.target.value)}
                      autoComplete="current-password"
                      className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Phrase de confirmation</span>
                    <input
                      type="text"
                      value={realConfirm}
                      onChange={(e) => setRealConfirm(e.target.value)}
                      placeholder={snapshot.realAuto.phrase}
                      className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
                    />
                  </label>
                </div>
                <p className="text-[11px] text-amber-800 dark:text-amber-300">
                  Saisissez la phrase « {snapshot.realAuto.phrase} ». Les ordres sont envoyés automatiquement à chaque tick, sans autre confirmation, avec une clé sans retrait et dans les plafonds du mandat.
                </p>
              </div>
            ) : (
              <p className="text-[11px] text-amber-800 dark:text-amber-300">{snapshot?.realAuto?.reason ?? 'Mode réel indisponible.'}</p>
            )
          ) : (
            <p className="text-[11px] text-[var(--text-muted)]">
              Simulation : aucun ordre réel. {snapshot?.realAuto?.available ? 'Le mode réel est disponible pour vos clés connectées.' : snapshot?.realAuto?.reason ?? ''}
            </p>
          )}
        </div>
      </div>

      {loading && !snapshot ? (
        <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-muted)]">
          Chargement des robots…
        </div>
      ) : (
        <>
          {/* Cartes des modèles */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {(snapshot?.models ?? []).map((model) => {
              const bt = backtestFor(model);
              return (
                <div key={model.id} className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">{model.name}</h2>
                      <span className="text-[10px] font-mono text-[var(--text-muted)]">{tfFor(model)}</span>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">{model.subtitle}</p>
                    <p className="mt-1.5 text-[11px] text-[var(--text-muted)] leading-relaxed">{model.description}</p>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px] text-[var(--text-secondary)]">
                    <span>Position : <strong>{model.positionPct} %</strong></span>
                    <span>Stop : <strong>{model.stopLossPct} %</strong></span>
                    <span>Objectif : <strong>{model.takeProfitPct} %</strong></span>
                    <span>Perte/jour : <strong>{model.dailyLossLimitPct} %</strong></span>
                    <span>Trades/jour : <strong>{model.maxTradesPerDay}</strong></span>
                    <span>Frais : <strong>{model.feePct} %</strong></span>
                    {model.trailingStopPct ? (
                      <span>Stop suiveur : <strong>{model.trailingStopPct} %</strong></span>
                    ) : null}
                    {model.dcaLevels ? (
                      <span>Niveaux grille : <strong>{model.dcaLevels} × {model.dcaStepPct} %</strong></span>
                    ) : null}
                  </div>

                  {bt ? (
                    <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[var(--text-muted)]">Dernier backtest ({bt.periodDays} j)</span>
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${bt.passed ? 'text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-500/40' : 'text-red-700 dark:text-red-400 border-red-300 dark:border-red-500/40'}`}>
                          {bt.passed ? 'Validé' : 'Refusé'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1 text-[var(--text-secondary)] tabular-nums">
                        <span>Rendement : <strong className={bt.netPnlPct >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>{pct(bt.netPnlPct)}</strong></span>
                        <span>Baisse max : <strong>{bt.maxDrawdownPct} %</strong></span>
                        <span>Trades : <strong>{bt.tradesCount}</strong></span>
                        <span>Profit factor : <strong>{bt.profitFactor}</strong></span>
                        <span>Réussite : <strong>{bt.winRatePct} %</strong></span>
                        <span>Final : <strong>{fmt(bt.finalEquityUsdt)}</strong></span>
                      </div>
                      {renderCurve(bt)}
                      {!bt.passed && bt.gateReasons.length > 0 && (
                        <ul className="text-[10px] text-amber-700 dark:text-amber-400 space-y-0.5">
                          {bt.gateReasons.map((reason, i) => <li key={i}>• {reason}</li>)}
                        </ul>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Aucun backtest pour {symbol} en {tfFor(model)}. Lance-le pour autoriser le démarrage.
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2 mt-auto">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runBacktest(model)}
                      className="flex-1 min-h-[40px] px-3 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Backtest</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy || !canStart(model)}
                      onClick={() => void startRun(model)}
                      className="flex-1 min-h-[40px] px-3 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Bot className="w-3.5 h-3.5" />
                      <span>Démarrer</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Robots en cours */}
          <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              Robots ({runs.length})
            </h2>
            {runs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                Aucun robot. Lance un backtest validé puis clique sur « Démarrer ».
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Modèle</th>
                      <th className="py-2 pr-3">Marché</th>
                      <th className="py-2 pr-3">Statut</th>
                      <th className="py-2 pr-3">Liquidités</th>
                      <th className="py-2 pr-3">Position</th>
                      <th className="py-2 pr-3">Dernier prix</th>
                      <th className="py-2 pr-3">Valeur</th>
                      <th className="py-2 pr-3">P&L réalisé</th>
                      <th className="py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.map((run) => (
                      <tr key={run.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <td className="py-2 pr-3 text-[var(--text-primary)]">
                          <span className="inline-flex items-center gap-1.5">
                            {run.modelName}
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold ${
                                run.executionMode === 'REAL'
                                  ? 'text-red-700 dark:text-red-400 border-red-300 dark:border-red-500/40'
                                  : 'text-[var(--text-muted)] border-[var(--border-subtle)]'
                              }`}
                            >
                              {run.executionMode === 'REAL' ? 'RÉEL' : 'Simulé'}
                            </span>
                          </span>
                          {run.stopReason && <span className="block text-[10px] text-[var(--text-muted)]">{run.stopReason}</span>}
                        </td>
                        <td className="py-2 pr-3 font-mono">{run.symbol} <span className="text-[var(--text-muted)]">{run.timeframe}</span></td>
                        <td className="py-2 pr-3">
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${run.status === 'RUNNING' ? 'text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-500/40' : 'text-[var(--text-muted)] border-[var(--border-subtle)]'}`}>
                            {run.status === 'RUNNING' ? 'En cours' : run.status === 'KILLED' ? 'Urgence' : 'Arrêté'}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono">{fmt(run.cashUsdt)}</td>
                        <td className="py-2 pr-3 font-mono">
                          {run.quantity > 0 && run.entryPrice !== null ? `${run.quantity} @ ${fmt(run.entryPrice)}` : '—'}
                        </td>
                        <td className="py-2 pr-3 font-mono">{run.lastPriceUsdt !== null ? fmt(run.lastPriceUsdt) : '—'}</td>
                        <td className="py-2 pr-3 font-mono">{fmt(runEquity(run))}</td>
                        <td className={`py-2 pr-3 font-mono ${run.realizedPnlUsdt >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                          {pct((run.realizedPnlUsdt / Math.max(1, run.virtualCapitalUsdt)) * 100)}
                        </td>
                        <td className="py-2">
                          {run.status === 'RUNNING' && (
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void tickRun(run)}
                                className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[11px] font-medium text-[var(--text-primary)] disabled:opacity-60"
                              >
                                Tick
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void stopRun(run)}
                                className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[11px] font-medium text-[var(--text-primary)] inline-flex items-center gap-1 disabled:opacity-60"
                              >
                                <Square className="w-3 h-3" />
                                <span>Arrêter</span>
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Journal des ordres simulés */}
          <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              Journal des ordres ({snapshot?.trades?.length ?? 0})
            </h2>
            {trades.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Aucun ordre simulé pour l’instant. Clique sur « Tick » sur un robot en cours : le signal est calculé sur les dernières bougies réelles.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Marché</th>
                      <th className="py-2 pr-3">Sens</th>
                      <th className="py-2 pr-3">Quantité</th>
                      <th className="py-2 pr-3">Prix</th>
                      <th className="py-2 pr-3">Frais</th>
                      <th className="py-2 pr-3">P&L</th>
                      <th className="py-2">Motif</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trades.map((trade) => (
                      <tr key={trade.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <td className="py-2 pr-3 font-mono whitespace-nowrap">{formatDateTime(trade.executedAtUtc, user.timezone)}</td>
                        <td className="py-2 pr-3 font-mono">{trade.symbol}</td>
                        <td className={`py-2 pr-3 font-semibold ${trade.side === 'BUY' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                          {trade.side}
                          {trade.executionMode === 'REAL' && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded border text-[9px] font-semibold text-red-700 dark:text-red-400 border-red-300 dark:border-red-500/40">RÉEL</span>
                          )}
                        </td>
                        <td className="py-2 pr-3 font-mono">{trade.quantity}</td>
                        <td className="py-2 pr-3 font-mono">{fmt(trade.price)}</td>
                        <td className="py-2 pr-3 font-mono">{fmt(trade.feeUsdt)}</td>
                        <td className={`py-2 pr-3 font-mono ${trade.pnlUsdt !== null && trade.pnlUsdt >= 0 ? 'text-emerald-700 dark:text-emerald-400' : trade.pnlUsdt !== null ? 'text-red-700 dark:text-red-400' : ''}`}>
                          {trade.pnlUsdt !== null ? fmt(trade.pnlUsdt) : '—'}
                        </td>
                        <td className="py-2 text-[var(--text-muted)]">{trade.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-500/40 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <p>{snapshot?.disclaimer ?? FALLBACK_DISCLAIMER}</p>
      </div>
    </div>
  );
};
