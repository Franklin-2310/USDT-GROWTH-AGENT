import React, { useEffect, useState } from 'react';
import { Download, Play, RotateCcw, ShieldCheck } from 'lucide-react';
import { apiFetch, downloadTextFile, formatDateTime } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type { BacktestRun, PaperOrder, UserProfile } from '../types/domain';

interface TradingLabViewProps {
  user: UserProfile;
}

export const TradingLabView: React.FC<TradingLabViewProps> = ({ user }) => {
  const t = getTranslations(user.language);
  const [backtests, setBacktests] = useState<BacktestRun[]>([]);
  const [paperOrders, setPaperOrders] = useState<PaperOrder[]>([]);
  const [strategyName, setStrategyName] = useState<BacktestRun['strategyName']>('EMA_CROSS_20_50');
  const [symbol, setSymbol] = useState('BTC/USDT');
  const [timeframe, setTimeframe] = useState<'1h' | '4h' | '1d'>('4h');
  const [periodDays, setPeriodDays] = useState('30');
  const [virtualCapital, setVirtualCapital] = useState('100');
  const [feePct, setFeePct] = useState('0.1');
  const [slippagePct, setSlippagePct] = useState('0.05');
  const [running, setRunning] = useState(false);

  const [paperSide, setPaperSide] = useState<'BUY' | 'SELL'>('BUY');
  const [paperQty, setPaperQty] = useState('0.005');
  const [paperPrice, setPaperPrice] = useState('94250');

  const loadLab = async () => {
    const res = await apiFetch<{ backtests: BacktestRun[]; paperOrders: PaperOrder[] }>('/api/v1/trading/lab');
    setBacktests(res.backtests);
    setPaperOrders(res.paperOrders);
  };

  useEffect(() => {
    loadLab().catch(() => {});
  }, []);

  const handleRunBacktest = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    try {
      await apiFetch('/api/v1/trading/backtests', {
        method: 'POST',
        body: JSON.stringify({
          strategyName,
          symbol,
          timeframe,
          periodDays: Number(periodDays),
          virtualCapitalUsdt: Number(virtualCapital),
          feePct: Number(feePct),
          slippagePct: Number(slippagePct),
        }),
      });
      await loadLab();
    } finally {
      setRunning(false);
    }
  };

  const handlePaperOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/v1/trading/paper-orders', {
      method: 'POST',
      body: JSON.stringify({
        symbol,
        side: paperSide,
        quantity: Number(paperQty),
        entryPrice: Number(paperPrice),
      }),
    });
    await loadLab();
  };

  const handleReset = async () => {
    await apiFetch('/api/v1/trading/lab', { method: 'DELETE' });
    await loadLab();
  };

  const handleExport = () => {
    downloadTextFile(
      'usdt-growth-trading-lab.json',
      JSON.stringify({ isSimulationOnly: true, backtests, paperOrders }, null, 2),
      'application/json'
    );
  };

  const latest = backtests[0] ?? null;

  const renderEquityCurve = (run: BacktestRun) => {
    const pts = run.equityCurve;
    if (pts.length < 2) return null;
    const vals = pts.map((p) => p.equity);
    const minV = Math.min(...vals) * 0.99;
    const maxV = Math.max(...vals) * 1.01;
    const span = maxV - minV || 1;
    const w = 640;
    const h = 160;
    const poly = pts
      .map((p, i) => {
        const x = 16 + (i / (pts.length - 1)) * (w - 32);
        const y = h - 20 - ((p.equity - minV) / span) * (h - 36);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-40">
        <line x1="16" y1={h - 20} x2={w - 16} y2={h - 20} stroke="var(--border-subtle)" />
        <polyline fill="none" stroke="var(--accent-primary)" strokeWidth="2.5" points={poly} />
      </svg>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">{t.views.tradingTitle}</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{t.views.tradingSub}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleExport}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5"
          >
            <Download className="w-4 h-4 text-[var(--accent-secondary)]" />
            <span>Exporter JSON</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Réinitialiser</span>
          </button>
        </div>
      </div>

      <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center gap-3 text-xs text-[var(--text-secondary)]">
        <ShieldCheck className="w-5 h-5 text-[var(--accent-secondary)] shrink-0" />
        <span>
          <strong>Simulation uniquement (TRD-01) :</strong> les backtests et ordres paper trading sont strictement isolés du capital confirmé et n’exécutent aucun ordre sur les exchanges.
        </span>
      </div>

      <form onSubmit={handleRunBacktest} className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Stratégie</label>
          <select
            value={strategyName}
            onChange={(e) => setStrategyName(e.target.value as BacktestRun['strategyName'])}
            className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
          >
            <option value="EMA_CROSS_20_50">Croisement EMA 20 / 50</option>
            <option value="RSI_MEAN_REVERSION">RSI Mean Reversion (42 / 62)</option>
            <option value="MACD_MOMENTUM">MACD Momentum</option>
            <option value="GRID_RANGE">Grid Range</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Paire & Timeframe</label>
          <div className="flex gap-2">
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="flex-1 min-h-[44px] px-2.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
            >
              <option value="BTC/USDT">BTC/USDT</option>
              <option value="ETH/USDT">ETH/USDT</option>
              <option value="SOL/USDT">SOL/USDT</option>
              <option value="BNB/USDT">BNB/USDT</option>
              <option value="ARB/USDT">ARB/USDT</option>
            </select>
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as '1h' | '4h' | '1d')}
              className="w-20 min-h-[44px] px-2 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
            >
              <option value="1h">1h</option>
              <option value="4h">4h</option>
              <option value="1d">1d</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Capital virtuel (USDT) & Période (j)</label>
          <div className="flex gap-2">
            <input
              type="number"
              min="10"
              value={virtualCapital}
              onChange={(e) => setVirtualCapital(e.target.value)}
              className="flex-1 min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
            />
            <input
              type="number"
              min="7"
              max="365"
              value={periodDays}
              onChange={(e) => setPeriodDays(e.target.value)}
              className="w-20 min-h-[44px] px-2.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Frais (%) & Slippage (%)</label>
          <div className="flex gap-2">
            <input
              type="number"
              step="0.01"
              value={feePct}
              onChange={(e) => setFeePct(e.target.value)}
              className="w-1/2 min-h-[44px] px-2.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
            />
            <input
              type="number"
              step="0.01"
              value={slippagePct}
              onChange={(e) => setSlippagePct(e.target.value)}
              className="w-1/2 min-h-[44px] px-2.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
            />
          </div>
        </div>
        <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
          <button
            type="submit"
            disabled={running}
            className="min-h-[44px] px-6 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-sm font-semibold text-white inline-flex items-center gap-2 transition-colors"
          >
            <Play className="w-4 h-4" />
            <span>{running ? 'Calcul en cours...' : 'Lancer le backtest'}</span>
          </button>
        </div>
      </form>

      {latest && (
        <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                Dernier résultat : {latest.strategyName} sur {latest.symbol}
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Capital virtuel {latest.virtualCapitalUsdt} USDT · Frais {latest.feePct}% + Slippage {latest.slippagePct}%
              </p>
            </div>
            <span className={`font-mono text-lg font-bold tabular-nums ${latest.netPnlUsdt >= 0 ? 'text-[var(--status-confirmed)]' : 'text-[var(--status-error)]'}`}>
              {latest.netPnlUsdt >= 0 ? '+' : ''}{latest.netPnlUsdt} USDT ({latest.netPnlPct}%)
            </span>
          </div>

          {renderEquityCurve(latest)}

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-[var(--border-subtle)] text-xs tabular-nums">
            <div>
              <span className="text-[var(--text-muted)] block">Drawdown max</span>
              <span className="font-mono text-[var(--status-error)] font-semibold">-{latest.maxDrawdownPct}%</span>
            </div>
            <div>
              <span className="text-[var(--text-muted)] block">Profit Factor</span>
              <span className="font-mono text-[var(--text-primary)] font-semibold">{latest.profitFactor}</span>
            </div>
            <div>
              <span className="text-[var(--text-muted)] block">Expectancy</span>
              <span className="font-mono text-[var(--text-primary)] font-semibold">{latest.expectancyUsdt} USDT</span>
            </div>
            <div>
              <span className="text-[var(--text-muted)] block">Win Rate</span>
              <span className="font-mono text-[var(--accent-secondary)] font-semibold">{latest.winRatePct}%</span>
            </div>
            <div>
              <span className="text-[var(--text-muted)] block">Trades simulés</span>
              <span className="font-mono text-[var(--text-primary)] font-semibold">{latest.tradesCount}</span>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Comparateur de runs ({backtests.length})</h2>
          {backtests.length === 0 ? (
            <p className="mt-3 text-xs text-[var(--text-muted)]">Lancez un premier backtest pour comparer plusieurs versions.</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2 pr-3">Stratégie</th>
                    <th className="py-2 pr-3">Paire</th>
                    <th className="py-2 pr-3 text-right">PnL %</th>
                    <th className="py-2 pr-3 text-right">DD Max</th>
                    <th className="py-2 text-right">PF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] font-mono tabular-nums">
                  {backtests.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2.5 pr-3 font-sans text-[var(--text-primary)]">{b.strategyName}</td>
                      <td className="py-2.5 pr-3 text-[var(--text-secondary)]">{b.symbol} ({b.timeframe})</td>
                      <td className={`py-2.5 pr-3 text-right font-semibold ${b.netPnlPct >= 0 ? 'text-[var(--status-confirmed)]' : 'text-[var(--status-error)]'}`}>
                        {b.netPnlPct}%
                      </td>
                      <td className="py-2.5 pr-3 text-right text-[var(--status-pending)]">-{b.maxDrawdownPct}%</td>
                      <td className="py-2.5 text-right text-[var(--text-primary)]">{b.profitFactor}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Paper Trading (portefeuille virtuel)</h2>
          <form onSubmit={handlePaperOrder} className="grid grid-cols-2 gap-3 text-xs">
            <select
              value={paperSide}
              onChange={(e) => setPaperSide(e.target.value as 'BUY' | 'SELL')}
              className="min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)]"
            >
              <option value="BUY">ACHAT VIRTUEL</option>
              <option value="SELL">VENTE VIRTUELLE</option>
            </select>
            <input
              type="number"
              step="0.0001"
              value={paperQty}
              onChange={(e) => setPaperQty(e.target.value)}
              placeholder="Quantité"
              className="min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-[var(--text-primary)]"
            />
            <input
              type="number"
              step="0.01"
              value={paperPrice}
              onChange={(e) => setPaperPrice(e.target.value)}
              placeholder="Prix"
              className="min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-[var(--text-primary)]"
            />
            <button
              type="submit"
              className="min-h-[44px] px-3 rounded-[10px] bg-[var(--accent-secondary)] text-[var(--accent-secondary-contrast)] font-semibold"
            >
              Simuler ordre
            </button>
          </form>

          <div className="divide-y divide-[var(--border-subtle)] max-h-48 overflow-y-auto text-xs">
            {paperOrders.length === 0 ? (
              <p className="text-[var(--text-muted)]">Aucun ordre virtuel enregistré.</p>
            ) : (
              paperOrders.map((po) => (
                <div key={po.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <span className={po.side === 'BUY' ? 'text-[var(--status-confirmed)] font-semibold' : 'text-[var(--status-error)] font-semibold'}>
                      {po.side}
                    </span>{' '}
                    <span className="text-[var(--text-primary)]">{po.quantity} {po.symbol}</span>
                    <p className="text-[var(--text-muted)] font-mono">{formatDateTime(po.createdAtUtc, user.timezone)}</p>
                  </div>
                  <span className="font-mono text-[var(--text-secondary)] tabular-nums">${po.entryPrice}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
