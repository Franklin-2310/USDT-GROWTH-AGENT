import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  CheckCircle2,
  ExternalLink,
  Flag,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { apiFetch, formatDateTime, formatMoney } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type { EligibilityStatus, Opportunity, UserProfile } from '../types/domain';

interface OpportunitiesViewProps {
  user: UserProfile;
  opportunities: Opportunity[];
  onChanged: () => void;
}

function eligibilityColor(status?: EligibilityStatus): string {
  switch (status) {
    case 'CONFIRMED':
      return 'text-[var(--status-confirmed)]';
    case 'NEEDS_MANUAL_REVIEW':
    case 'UNKNOWN':
      return 'text-[var(--status-pending)]';
    case 'NOT_ELIGIBLE':
    case 'EXPIRED':
      return 'text-[var(--status-error)]';
    default:
      return 'text-[var(--text-muted)]';
  }
}

export const OpportunitiesView: React.FC<OpportunitiesViewProps> = ({ user, opportunities, onChanged }) => {
  const t = getTranslations(user.language);
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'NO_DEPOSIT' | 'ELIGIBLE' | 'FOLLOWING'>('ALL');
  const [selectedOpp, setSelectedOpp] = useState<Opportunity | null>(null);
  const [sortBy, setSortBy] = useState<'SCORE' | 'NET_VALUE' | 'DEADLINE'>('SCORE');
  const [actionBusy, setActionBusy] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return opportunities
      .filter((o) => {
        if (q && !`${o.title} ${o.protocolOrPlatform} ${o.network}`.toLowerCase().includes(q)) {
          return false;
        }
        if (filterMode === 'NO_DEPOSIT' && o.requiresDeposit) return false;
        if (filterMode === 'ELIGIBLE' && o.eligibility !== 'CONFIRMED') return false;
        if (filterMode === 'FOLLOWING' && o.userAction !== 'FOLLOWING') return false;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'NET_VALUE') return b.netEstimatedUsdt - a.netEstimatedUsdt;
        if (sortBy === 'DEADLINE') return a.deadlineUtc.localeCompare(b.deadlineUtc);
        return (b.score?.total ?? 0) - (a.score?.total ?? 0);
      });
  }, [opportunities, query, filterMode, sortBy]);

  const handleAction = async (id: string, action: 'FOLLOWING' | 'IGNORED' | 'REPORTED') => {
    setActionBusy(true);
    try {
      await apiFetch(`/api/v1/opportunities/${id}/action`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onChanged();
      if (selectedOpp?.id === id) {
        setSelectedOpp({ ...selectedOpp, userAction: action });
      }
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">{t.views.oppsTitle}</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          {t.views.oppsSub} (<strong className="text-[var(--text-primary)]">{user.country}</strong>
          {user.country === 'UNKNOWN' ? ' — UNKNOWN' : ''})
        </p>
      </div>

      {/* Search & Filters */}
      <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher protocole, réseau, campagne..."
            className="w-full min-h-[44px] pl-10 pr-4 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex p-1 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
            {([
              { id: 'ALL', label: 'Toutes' },
              { id: 'NO_DEPOSIT', label: 'Sans dépôt' },
              { id: 'ELIGIBLE', label: 'Éligibles' },
              { id: 'FOLLOWING', label: 'Suivies' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  filterMode === tab.id
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <SlidersHorizontal className="w-4 h-4 text-[var(--text-muted)]" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'SCORE' | 'NET_VALUE' | 'DEADLINE')}
              className="min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
            >
              <option value="SCORE">Tri : Score explicable</option>
              <option value="NET_VALUE">Tri : Gain net estimé</option>
              <option value="DEADLINE">Tri : Échéance proche</option>
            </select>
          </div>
        </div>
      </div>

      {/* Opportunities Grid */}
      {filtered.length === 0 ? (
        <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-muted)]">
          Aucune opportunité ne correspond à ces critères. Essayez d’élargir vos filtres ou de vérifier votre pays dans Paramètres.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filtered.map((opp) => (
            <div
              key={opp.id}
              className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] transition-colors flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-[var(--text-muted)]">
                      {opp.protocolOrPlatform} · {opp.network} · {opp.requiresDeposit ? `Dépôt ${opp.minDepositUsdt} USDT` : 'Sans dépôt'}
                    </p>
                    <h2 className="mt-1 font-display text-base font-semibold text-[var(--text-primary)]">
                      {opp.title}
                    </h2>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="font-mono text-lg font-bold tabular-nums text-[var(--accent-secondary)]">
                      {opp.score?.total ?? 0}/100
                    </span>
                    <p className={`text-xs font-semibold ${eligibilityColor(opp.eligibility)}`}>
                      {opp.eligibility}
                    </p>
                  </div>
                </div>

                <p className="mt-2.5 text-xs text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                  {opp.eligibilityReason}
                </p>

                <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] grid grid-cols-3 gap-2 text-xs tabular-nums">
                  <div>
                    <span className="text-[var(--text-muted)] block">Gain net est.</span>
                    <span className="font-mono font-semibold text-[var(--text-primary)]">
                      {formatMoney(opp.netEstimatedUsdt, user.referenceCurrency)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)] block">Effort / KYC</span>
                    <span className="text-[var(--text-secondary)]">{opp.effortMinutes} min · {opp.requiresKyc ? 'KYC requis' : 'Sans KYC'}</span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)] block">Vérifié le</span>
                    <span className="font-mono text-[var(--text-secondary)]">{opp.evidence.capturedAtUtc.slice(0, 10)}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedOpp(opp)}
                  className="flex-1 min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] transition-colors"
                >
                  Détail & Preuves
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => handleAction(opp.id, 'FOLLOWING')}
                  className={`min-h-[44px] px-4 rounded-[10px] text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                    opp.userAction === 'FOLLOWING'
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-500/40 text-emerald-800 dark:text-emerald-300'
                      : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-white'
                  }`}
                >
                  <BookmarkCheck className="w-4 h-4" />
                  <span>{opp.userAction === 'FOLLOWING' ? 'Suivie' : 'Suivre'}</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Opportunity Detail Modal */}
      {selectedOpp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 space-y-5 my-auto shadow-xl">
            <div className="flex items-start justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
              <div>
                <p className="text-xs text-[var(--text-muted)]">
                  {selectedOpp.protocolOrPlatform} · {selectedOpp.network} · Échéance : {formatDateTime(selectedOpp.deadlineUtc, user.timezone)}
                </p>
                <h2 className="mt-1 font-display text-xl font-bold text-[var(--text-primary)]">{selectedOpp.title}</h2>
              </div>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setSelectedOpp(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5 text-xs">
                <span className="text-[var(--text-muted)]">Moteur d’éligibilité</span>
                <p className={`text-sm font-semibold ${eligibilityColor(selectedOpp.eligibility)}`}>
                  {selectedOpp.eligibility}
                </p>
                <p className="text-[var(--text-secondary)] leading-relaxed">{selectedOpp.eligibilityReason}</p>
              </div>

              <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1.5 text-xs">
                <span className="text-[var(--text-muted)]">Evidence Engine (v{selectedOpp.evidence.version})</span>
                <p className="text-[var(--text-primary)] font-medium">{selectedOpp.evidence.sourceName}</p>
                <p className="text-[var(--text-muted)] italic">« {selectedOpp.evidence.excerpt} »</p>
                <a
                  href={selectedOpp.evidence.officialUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--accent-secondary)] hover:underline pt-1 font-medium"
                >
                  <span>Source officielle</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">Valeur nette estimée (Net Value Engine)</span>
                <span className="font-mono text-sm font-bold text-[var(--accent-secondary)] tabular-nums">
                  {formatMoney(selectedOpp.netEstimatedUsdt, user.referenceCurrency)}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[var(--text-secondary)] tabular-nums">
                <div>Brut : {selectedOpp.grossRewardUsdt} USDT</div>
                <div>Réseau : -{selectedOpp.estimatedNetworkFeeUsdt}</div>
                <div>Retrait : -{selectedOpp.estimatedWithdrawFeeUsdt}</div>
                <div>Conv. : -{selectedOpp.estimatedConversionCostUsdt}</div>
              </div>
              <p className="text-[var(--text-muted)]">
                Score explicable {selectedOpp.score?.total ?? 0}/100 : Éligibilité {selectedOpp.score?.eligibility}/25 · Sans dépôt {selectedOpp.score?.noDeposit}/20 · Frais {selectedOpp.score?.fees}/15 · Fiabilité {selectedOpp.score?.reliability}/15 · Gain net {selectedOpp.score?.netValue}/10 · Effort {selectedOpp.score?.effort}/10 · Échéance {selectedOpp.score?.deadline}/5. Probabilité de paiement non estimée sans données historiques.
              </p>
            </div>

            <div className="space-y-2 text-xs">
              <h3 className="font-semibold text-[var(--text-primary)] text-sm">Conditions de retrait & étapes</h3>
              <p className="text-[var(--text-secondary)]">{selectedOpp.fullConditions}</p>
              <p className="text-[var(--text-muted)]">Retrait : {selectedOpp.withdrawalConditions}</p>
              <ul className="mt-2 space-y-1.5">
                {selectedOpp.steps.map((st, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-[var(--text-secondary)]">
                    <CheckCircle2 className="w-4 h-4 text-[var(--accent-secondary)] shrink-0 mt-0.5" />
                    <span>{st}</span>
                  </li>
                ))}
              </ul>
            </div>

            {selectedOpp.riskFlags.length > 0 && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-500/40 space-y-1 text-xs text-amber-900 dark:text-amber-200">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                  <span>Points de vigilance</span>
                </div>
                {selectedOpp.riskFlags.map((rf, i) => <p key={i}>• {rf}</p>)}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)]">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => handleAction(selectedOpp.id, 'IGNORED')}
                  className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Ignorer
                </button>
                <button
                  type="button"
                  onClick={() => handleAction(selectedOpp.id, 'REPORTED')}
                  className="min-h-[44px] px-4 rounded-[10px] bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-500/30 text-xs font-medium text-red-700 dark:text-red-300 inline-flex items-center gap-1.5"
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span>Signaler</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => handleAction(selectedOpp.id, 'FOLLOWING')}
                className="min-h-[44px] px-5 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs sm:text-sm font-semibold text-white inline-flex items-center gap-2"
              >
                <span>Suivre & créer mission</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
