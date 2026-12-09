import React, { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { apiFetch, formatDateTime } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type { MarketAssetData, UserProfile } from '../types/domain';

interface MarketScannerViewProps {
  user: UserProfile;
}

export const MarketScannerView: React.FC<MarketScannerViewProps> = ({ user }) => {
  const t = getTranslations(user.language);
  const [timeframe, setTimeframe] = useState<'15m' | '1h' | '4h' | '1d'>('4h');
  const [simulateStale, setSimulateStale] = useState(false);
  const [assets, setAssets] = useState<MarketAssetData[]>([]);
  const [selectedSymbol, setSelectedSymbol] = useState('BTC/USDT');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMarket = async (tf = timeframe, stale = simulateStale) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ assets: MarketAssetData[] }>(
        `/api/v1/market/scanner?timeframe=${tf}&stale=${stale ? '1' : '0'}`
      );
      setAssets(res.assets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger les données de marché');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMarket(timeframe, simulateStale);
  }, [timeframe, simulateStale]);

  const active = assets.find((a) => a.symbol === selectedSymbol) ?? assets[0] ?? null;

  const renderChart = (asset: MarketAssetData) => {
    const candles = asset.candles.slice(-50);
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    const minP = Math.min(...lows);
    const maxP = Math.max(...highs);
    const span = maxP - minP || 1;
    const w = 720;
    const h = 240;
    const colW = (w - 32) / candles.length;

    const yFor = (price: number) => h - 24 - ((price - minP) / span) * (h - 44);

    return (
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-56 sm:h-64" role="img" aria-label={`Graphique ${asset.symbol}`}>
        <line x1="16" y1="30" x2={w - 16} y2="30" stroke="var(--border-subtle)" strokeDasharray="3 3" />
        <line x1="16" y1={h / 2} x2={w - 16} y2={h / 2} stroke="var(--border-subtle)" strokeDasharray="3 3" />
        <line x1="16" y1={h - 24} x2={w - 16} y2={h - 24} stroke="var(--border-subtle)" />
        {candles.map((c, idx) => {
          const x = 16 + idx * colW + colW / 2;
          const bull = c.close >= c.open;
          const color = asset.isStale
            ? '#94A3B8'
            : bull
              ? 'var(--accent-secondary)'
              : 'var(--status-error)';
          const yTop = yFor(Math.max(c.open, c.close));
          const yBot = yFor(Math.min(c.open, c.close));
          const bodyH = Math.max(2, yBot - yTop);
          return (
            <g key={c.timestampUtc}>
              <line x1={x} y1={yFor(c.high)} x2={x} y2={yFor(c.low)} stroke={color} strokeWidth="1.2" />
              <rect
                x={x - Math.max(2, colW * 0.34)}
                y={yTop}
                width={Math.max(4, colW * 0.68)}
                height={bodyH}
                fill={color}
                rx="1"
              />
            </g>
          );
        })}
      </svg>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">{t.views.marketTitle}</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{t.views.marketSub}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex p-1 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            {(['15m', '1h', '4h', '1d'] as const).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-mono font-medium transition-colors ${
                  timeframe === tf
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setSimulateStale((s) => !s)}
            className={`min-h-[44px] px-3.5 rounded-[10px] border text-xs font-medium transition-colors ${
              simulateStale
                ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-400 dark:border-amber-500/50 text-amber-900 dark:text-amber-200'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            {simulateStale ? 'Mode périmé actif (DATA-01)' : 'Tester données périmées'}
          </button>

          <button
            type="button"
            onClick={() => loadMarket()}
            className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-4 h-4 text-[var(--accent-secondary)] ${loading ? 'animate-spin' : ''}`} />
            <span>Rafraîchir</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-500/40 text-xs text-red-800 dark:text-red-200">
          {error}
        </div>
      )}

      {active?.isStale && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/45 border border-amber-300 dark:border-amber-500/40 flex items-start gap-3 text-xs sm:text-sm text-amber-900 dark:text-amber-100">
          <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <strong>Données périmées / hors ligne ({active.source})</strong> — Dernière mise à jour :{' '}
            <span className="font-mono">{formatDateTime(active.fetchedAtUtc, user.timezone)}</span>. Tous les signaux sont neutralisés par sécurité (DATA-01).
          </div>
        </div>
      )}

      {/* Watchlist Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        {assets.map((asset) => {
          const isSelected = active?.symbol === asset.symbol;
          return (
            <button
              key={asset.symbol}
              type="button"
              onClick={() => setSelectedSymbol(asset.symbol)}
              className={`p-3.5 rounded-2xl border text-left transition-colors min-h-[44px] ${
                isSelected
                  ? 'bg-[var(--bg-elevated)] border-[var(--accent-primary)] shadow-xs'
                  : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-xs">
                <span className="font-semibold text-[var(--text-primary)]">{asset.symbol}</span>
                <span className={`font-mono tabular-nums font-medium ${asset.change24hPct >= 0 ? 'text-[var(--status-confirmed)]' : 'text-[var(--status-error)]'}`}>
                  {asset.change24hPct >= 0 ? '+' : ''}{asset.change24hPct.toFixed(2)}%
                </span>
              </div>
              <p className="mt-1.5 font-mono text-sm font-bold tabular-nums text-[var(--text-primary)]">
                ${asset.priceUsdt.toLocaleString('fr-FR', { maximumFractionDigits: 4 })}
              </p>
            </button>
          );
        })}
      </div>

      {/* Main Chart & Indicators */}
      {active && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
              <div>
                <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
                  {active.symbol} · {active.name} ({timeframe})
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Source : {active.source} · Mesure : {formatDateTime(active.fetchedAtUtc, user.timezone)}
                </p>
              </div>
              <div className="text-right font-mono tabular-nums">
                <span className="text-xl font-bold text-[var(--text-primary)]">
                  ${active.priceUsdt.toLocaleString('fr-FR', { maximumFractionDigits: 4 })}
                </span>
              </div>
            </div>

            <div className="mt-4">{renderChart(active)}</div>

            <div className="mt-4 pt-4 border-t border-[var(--border-subtle)] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
              <div>
                <span className="text-[var(--text-muted)] block">EMA 20 / 50 / 200</span>
                <span className="font-mono font-medium text-[var(--text-primary)]">
                  {active.indicators.ema20.toFixed(2)} / {active.indicators.ema50.toFixed(2)} / {active.indicators.ema200.toFixed(2)}
                </span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">RSI (14) & ATR</span>
                <span className="font-mono font-medium text-[var(--text-primary)]">
                  {active.indicators.rsi14} · ATR {active.indicators.atr14.toFixed(2)}
                </span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">VWAP & Vol. relatif</span>
                <span className="font-mono font-medium text-[var(--text-primary)]">
                  {active.indicators.vwap.toFixed(2)} · {active.indicators.relativeVolume}x
                </span>
              </div>
              <div>
                <span className="text-[var(--text-muted)] block">Support / Résistance</span>
                <span className="font-mono font-semibold text-[var(--accent-secondary)]">
                  {active.indicators.support.toFixed(2)} / {active.indicators.resistance.toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Signaux techniques expliqués</h2>
            <div className="space-y-3">
              {active.indicators.signals.map((sig, idx) => (
                <div key={idx} className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[var(--text-primary)]">{sig.name}</span>
                    <span
                      className={`font-mono font-semibold ${
                        sig.bias === 'BULLISH'
                          ? 'text-[var(--status-confirmed)]'
                          : sig.bias === 'BEARISH'
                            ? 'text-[var(--status-error)]'
                            : 'text-[var(--status-pending)]'
                      }`}
                    >
                      {sig.bias}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] leading-relaxed">{sig.explanation}</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Indicateurs de recherche uniquement : aucun ordre réel ni conseil d’investissement.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
