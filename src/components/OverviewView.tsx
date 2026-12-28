import React from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Link2,
  ListChecks,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { formatDateTime, formatMoney } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type {
  ExchangeConnection,
  JobRunReport,
  LedgerEvent,
  MissionTask,
  PortfolioSummary,
  UserProfile,
  WalletConnection,
} from '../types/domain';

export type NavTabId =
  | 'overview'
  | 'exchanges'
  | 'transfers'
  | 'portfolio'
  | 'capital'
  | 'opportunities'
  | 'missions'
  | 'market'
  | 'trading'
  | 'analytics'
  | 'bots'
  | 'real'
  | 'reports'
  | 'settings';

interface OverviewViewProps {
  user: UserProfile;
  summary: PortfolioSummary | null;
  ledger: LedgerEvent[];
  exchanges: ExchangeConnection[];
  wallets: WalletConnection[];
  missions: MissionTask[];
  latestReport: JobRunReport | null;
  loading: boolean;
  onNavigate: (tab: NavTabId) => void;
  onRefresh: () => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  user,
  summary,
  ledger,
  exchanges,
  wallets,
  missions,
  latestReport,
  loading,
  onNavigate,
  onRefresh,
}) => {
  const t = getTranslations(user.language);

  if (loading && !summary) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] animate-pulse" />
          ))}
        </div>
        <div className="h-72 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] animate-pulse" />
      </div>
    );
  }

  const rate = summary?.conversionRateFromUsdt ?? 1;
  const cur = user.referenceCurrency;
  const confirmed = summary?.confirmedCapitalUsdt ?? user.initialCapital;
  const pendingRewards = summary?.pendingRewardsUsdt ?? 0;
  const pendingTransfers = summary?.pendingTransfersNetUsdt ?? 0;
  const progressPct = summary?.progressPercentClamped ?? 0;

  const chronological = [...ledger]
    .filter((l) => l.status === 'CONFIRMED')
    .sort((a, b) => a.timestampUtc.localeCompare(b.timestampUtc));

  let running = 0;
  const chartPoints = chronological.map((evt, idx) => {
    running += evt.netAmount;
    return {
      idx,
      label: evt.timestampUtc.slice(5, 10),
      val: Number((running + (summary?.syncedExchangeCapitalUsdt ?? 0) + (summary?.walletCapitalUsdt ?? 0)).toFixed(2)),
    };
  });
  if (chartPoints.length === 0) {
    chartPoints.push(
      { idx: 0, label: 'Start', val: user.initialCapital },
      { idx: 1, label: 'Now', val: confirmed }
    );
  } else if (chartPoints.length === 1) {
    chartPoints.push({ idx: 1, label: 'Now', val: confirmed });
  }

  const vals = chartPoints.map((p) => p.val);
  const minVal = Math.min(...vals, user.initialCapital) * 0.92;
  const maxVal = Math.max(...vals, user.targetCapital * 0.25, confirmed * 1.1, 1);
  const span = maxVal - minVal || 1;
  const svgWidth = 640;
  const svgHeight = 190;
  const polyPoints = chartPoints
    .map((p, i) => {
      const x = (i / (chartPoints.length - 1)) * (svgWidth - 32) + 16;
      const y = svgHeight - 24 - ((p.val - minVal) / span) * (svgHeight - 44);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const activeMissions = missions.filter((m) => m.status === 'IN_PROGRESS' || m.status === 'OVERDUE');
  const overdueMissions = missions.filter((m) => m.status === 'OVERDUE');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
            {t.overview.title} {user.isDemo ? '(DEMO)' : ''}
          </h1>
          <p className="mt-1 text-xs sm:text-sm text-[var(--text-muted)]">
            <span className="text-[var(--text-secondary)] font-medium">{user.country}</span>
            <span aria-hidden="true"> · </span>
            <span>{user.timezone}</span>
            <span aria-hidden="true"> · </span>
            <span>{user.initialCapitalProvenance}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="self-start sm:self-auto inline-flex items-center gap-2 min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-4 h-4 text-[var(--accent-secondary)] ${loading ? 'animate-spin' : ''}`} />
          <span>{t.overview.refresh}</span>
        </button>
      </div>

      {summary?.priceStale && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-500/40 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm text-amber-900 dark:text-amber-100">
            <span className="font-semibold">{summary.priceSource}</span> —{' '}
            {formatDateTime(summary.priceTimestampUtc, user.timezone)}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>{t.overview.confirmedCapital}</span>
            <span className="inline-flex items-center gap-1 text-[var(--status-confirmed)] font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {t.overview.confirmedBadge}
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {formatMoney(confirmed, cur, rate)}
          </p>
          <p className="mt-1.5 text-xs text-[var(--text-muted)] tabular-nums">
            Initial : {formatMoney(user.initialCapital, cur, rate)}
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>{t.overview.goalProgress}</span>
            <span className="font-mono font-semibold text-[var(--accent-secondary)] tabular-nums">{progressPct.toFixed(1)}%</span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {formatMoney(user.targetCapital, cur, rate)}
          </p>
          <div className="mt-3 h-2 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[var(--accent-primary)] to-[var(--accent-secondary)] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>{t.overview.pendingOutside}</span>
            <span className="inline-flex items-center gap-1 text-[var(--status-pending)] font-semibold">
              <Clock className="w-3.5 h-3.5" />
              {t.overview.pendingBadge}
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[var(--status-pending)]">
            +{formatMoney(pendingRewards + pendingTransfers, cur, rate)}
          </p>
          <p className="mt-1.5 text-xs text-[var(--text-muted)] tabular-nums">
            Rewards : {formatMoney(pendingRewards, cur, rate)} · Transferts : {formatMoney(pendingTransfers, cur, rate)}
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span>{t.overview.missionsAndScan}</span>
            <span className="text-[var(--text-secondary)] font-semibold">
              {latestReport?.status ?? 'READY'}
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[var(--text-primary)]">
            {activeMissions.length}
          </p>
          <p className="mt-1.5 text-xs text-[var(--text-muted)]">
            {overdueMissions.length > 0 ? (
              <span className="text-[var(--status-error)] font-medium">{overdueMissions.length} overdue</span>
            ) : (
              <span>{formatDateTime(latestReport?.finishedAtUtc, user.timezone)}</span>
            )}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                {t.overview.trajectoryTitle}
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                {t.overview.trajectorySub}
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-[var(--accent-secondary)] tabular-nums">
              {chartPoints.length} pts
            </span>
          </div>

          <div className="mt-5 w-full overflow-hidden">
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="w-full h-48 sm:h-56"
              role="img"
              aria-label={t.overview.trajectoryTitle}
            >
              <defs>
                <linearGradient id="capGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent-primary)" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="var(--accent-secondary)" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              <line x1="16" y1="30" x2={svgWidth - 16} y2="30" stroke="var(--border-subtle)" strokeDasharray="4 4" />
              <line x1="16" y1="100" x2={svgWidth - 16} y2="100" stroke="var(--border-subtle)" strokeDasharray="4 4" />
              <line x1="16" y1={svgHeight - 24} x2={svgWidth - 16} y2={svgHeight - 24} stroke="var(--border-subtle)" />
              <polygon
                fill="url(#capGrad)"
                points={`16,${svgHeight - 24} ${polyPoints} ${svgWidth - 16},${svgHeight - 24}`}
              />
              <polyline
                fill="none"
                stroke="var(--accent-secondary)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polyPoints}
              />
            </svg>
          </div>

          <div className="mt-4 pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-6 text-xs text-[var(--text-muted)] tabular-nums">
            <span>Exchanges : <strong className="text-[var(--text-primary)]">{formatMoney(summary?.syncedExchangeCapitalUsdt ?? 0, cur, rate)}</strong></span>
            <span>Wallets : <strong className="text-[var(--text-primary)]">{formatMoney(summary?.walletCapitalUsdt ?? 0, cur, rate)}</strong></span>
            <span>Manual : <strong className="text-[var(--text-primary)]">{formatMoney(summary?.manualCapitalUsdt ?? 0, cur, rate)}</strong></span>
          </div>
        </div>

        <div className="lg:col-span-4 space-y-4">
          <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">{t.overview.exchangesAndWallets}</h2>
              <ShieldCheck className="w-4 h-4 text-[var(--accent-secondary)]" />
            </div>

            <div className="mt-4 space-y-3">
              {exchanges.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">—</p>
              ) : (
                exchanges.map((ex) => (
                  <div key={ex.id} className="flex items-center justify-between gap-2 text-xs py-2 border-b border-[var(--border-subtle)] last:border-0">
                    <div className="min-w-0">
                      <p className="font-medium text-[var(--text-primary)] truncate">{ex.label}</p>
                      <p className="text-[var(--text-muted)]">{ex.maskedAccount} · Read-only</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono tabular-nums text-[var(--text-primary)]">{formatMoney(ex.syncedCapitalUsdt, cur, rate)}</p>
                      <p className={ex.status === 'CONNECTED' ? 'text-[var(--status-confirmed)] font-medium' : 'text-[var(--status-error)] font-medium'}>{ex.status}</p>
                    </div>
                  </div>
                ))
              )}

              {wallets.map((w) => (
                <div key={w.id} className="flex items-center justify-between gap-2 text-xs py-2 border-t border-[var(--border-subtle)]">
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--text-primary)] truncate">{w.label}</p>
                    <p className="font-mono text-[var(--text-muted)]">
                      {w.address.slice(0, 6)}...{w.address.slice(-4)} · {w.network}
                    </p>
                  </div>
                  <p className="font-mono tabular-nums font-semibold text-[var(--accent-secondary)] shrink-0">
                    {formatMoney(w.balanceUsdt, cur, rate)}
                  </p>
                </div>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate('exchanges')}
                className="min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] flex items-center justify-center gap-1.5 transition-colors"
              >
                <Link2 className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>Exchanges</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('transfers')}
                className="min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] flex items-center justify-center gap-1.5 transition-colors"
              >
                <Wallet className="w-3.5 h-3.5 text-[var(--accent-secondary)]" />
                <span>{t.nav.shortTransfers}</span>
              </button>
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">{t.overview.quickShortcuts}</h2>
            <div className="mt-3 space-y-2.5">
              <button
                type="button"
                onClick={() => onNavigate('opportunities')}
                className="w-full min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-sm font-medium text-white flex items-center justify-between transition-colors"
              >
                <span>{t.overview.exploreOpps}</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('missions')}
                className="w-full min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-sm font-medium text-[var(--text-primary)] flex items-center justify-between transition-colors"
              >
                <span>{t.overview.trackMissions} ({activeMissions.length})</span>
                <ListChecks className="w-4 h-4 text-[var(--accent-secondary)]" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
