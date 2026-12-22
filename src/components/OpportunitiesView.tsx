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
import type { EligibilityStatus, Opportunity, TrustRuleStatus, TrustVerdict, UserProfile } from '../types/domain';

interface OpportunitiesViewProps {
  user: UserProfile;
  opportunities: Opportunity[];
  onChanged: () => void;
}

function trustLabel(verdict?: TrustVerdict): string {
  switch (verdict) {
    case 'VERIFIED':
      return 'Vérifiée';
    case 'TO_VERIFY':
      return 'À vérifier';
    case 'SUSPICIOUS':
      return 'Douteuse';
    case 'FAKE':
      return 'Fausse';
    case 'EXPIRED':
      return 'Expirée';
    default:
      return 'Non évaluée';
  }
}

function trustColor(verdict?: TrustVerdict): string {
  switch (verdict) {
    case 'VERIFIED':
      return 'text-[var(--status-confirmed)] border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/40';
    case 'TO_VERIFY':
      return 'text-[var(--status-pending)] border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/30';
    case 'SUSPICIOUS':
      return 'text-orange-700 dark:text-orange-300 border-orange-300 dark:border-orange-500/40 bg-orange-50 dark:bg-orange-950/30';
    case 'FAKE':
      return 'text-[var(--status-error)] border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-950/30';
    default:
      return 'text-[var(--text-muted)] border-[var(--border-subtle)] bg-[var(--bg-elevated)]';
  }
}

function ruleStatusColor(status: TrustRuleStatus): string {
  if (status === 'PASS') return 'text-emerald-700 dark:text-emerald-400';
  if (status === 'FAIL') return 'text-red-700 dark:text-red-400';
  return 'text-amber-700 dark:text-amber-400';
}

function ruleStatusLabel(status: TrustRuleStatus): string {
  if (status === 'PASS') return 'PASS';
  if (status === 'FAIL') return 'FAIL';
  return 'INCONNU';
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
  const [filterMode, setFilterMode] = useState<'ALL' | 'NO_DEPOSIT' | 'ELIGIBLE' | 'TRUSTED' | 'FOLLOWING'>('ALL');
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
        if (filterMode === 'TRUSTED' && o.verification?.verdict !== 'VERIFIED') return false;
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
              { id: 'TRUSTED', label: 'Vérifiées' },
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
                    <span
                      className={`mt-1 inline-block px-2 py-0.5 rounded-full border text-[10px] font-semibold ${trustColor(opp.verification?.verdict)}`}
                    >
                      {trustLabel(opp.verification?.verdict)} · {opp.verification?.trustScore ?? 0}/100
                    </span>
                    {(opp.verification?.scamRisk ?? 0) > 0 && (
                      <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                        Risque arnaque {opp.verification?.scamRisk}/100
                      </p>
                    )}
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
                    <span className="text-[var(--text-muted)] block">Confiance / preuves</span>
                    <span className="font-mono text-[var(--text-secondary)]">
                      {opp.verification ? `${opp.verification.rules.filter((r) => r.status === 'PASS').length}/${opp.verification.rules.length} règles` : 'à calculer'}
                      {opp.verification?.social ? ` · ${opp.verification.social.mentions} mention(s)` : ''}
                    </span>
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

            {selectedOpp.verification && (
              <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">Confiance et preuves (phase 9)</span>
                  <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${trustColor(selectedOpp.verification.verdict)}`}>
                    {trustLabel(selectedOpp.verification.verdict)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 tabular-nums text-[var(--text-secondary)]">
                  <div>
                    <span className="text-[var(--text-muted)] block">Score de confiance</span>
                    <span className="font-mono font-semibold text-[var(--text-primary)]">{selectedOpp.verification.trustScore}/100</span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)] block">Risque d’arnaque</span>
                    <span className="font-mono font-semibold text-[var(--text-primary)]">{selectedOpp.verification.scamRisk}/100</span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)] block">Dernière vérification</span>
                    <span className="font-mono text-[var(--text-secondary)]">{selectedOpp.verification.verifiedAtUtc.slice(0, 16).replace('T', ' ')}</span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="font-semibold text-[var(--text-primary)]">Règles</p>
                  {selectedOpp.verification.rules.map((rule) => (
                    <div key={rule.id} className="flex items-start justify-between gap-2 border-t border-[var(--border-subtle)] pt-1.5">
                      <div>
                        <span className="text-[var(--text-primary)]">{rule.label}</span>
                        <p className="text-[var(--text-muted)]">{rule.detail}</p>
                      </div>
                      <span className={`font-mono text-[10px] font-bold shrink-0 ${ruleStatusColor(rule.status)}`}>{ruleStatusLabel(rule.status)}</span>
                    </div>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <p className="font-semibold text-[var(--text-primary)]">Preuves ({selectedOpp.verification.proofs.length})</p>
                  {selectedOpp.verification.proofs.map((proof) => (
                    <div key={proof.id} className="border-t border-[var(--border-subtle)] pt-1.5">
                      <p className="text-[var(--text-primary)] font-medium">{proof.title}</p>
                      {proof.url && (
                        <a
                          href={proof.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[var(--accent-secondary)] hover:underline"
                        >
                          <span>{proof.url.slice(0, 70)}{proof.url.length > 70 ? '…' : ''}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {proof.excerpt && <p className="text-[var(--text-muted)] italic line-clamp-2">« {proof.excerpt} »</p>}
                    </div>
                  ))}
                </div>

                {selectedOpp.verification.social && (
                  <div className="space-y-1.5">
                    <p className="font-semibold text-[var(--text-primary)]">Vérité sociale — « {selectedOpp.verification.social.query} »</p>
                    <p className="text-[var(--text-secondary)]">
                      {selectedOpp.verification.social.mentions} mention(s), {selectedOpp.verification.social.uniqueAuthors} auteur(s), indice de vérité {selectedOpp.verification.social.truthScore}/100, risque d’arnaque {selectedOpp.verification.social.scamRisk}/100.
                    </p>
                    <div className="space-y-1">
                      {selectedOpp.verification.social.signals.map((sig) => (
                        <div key={sig.id} className="flex items-start justify-between gap-2">
                          <span className="text-[var(--text-secondary)]">{sig.label} : {sig.value} — <span className="text-[var(--text-muted)]">{sig.detail}</span></span>
                          <span className={`font-mono text-[10px] font-bold shrink-0 ${sig.risk === 'HIGH' ? 'text-red-600 dark:text-red-400' : sig.risk === 'MEDIUM' ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>{sig.risk}</span>
                        </div>
                      ))}
                    </div>
                    <div className="space-y-1">
                      {selectedOpp.verification.social.sources.map((src) => (
                        <span key={src.source} className={`inline-block mr-2 text-[10px] ${src.ok ? 'text-[var(--text-muted)]' : 'text-amber-700 dark:text-amber-400'}`}>
                          {src.source} : {src.ok ? `${src.count} résultat(s)` : `indisponible (${src.error ?? 'erreur'})`}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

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
                Score explicable {selectedOpp.score?.total ?? 0}/100 (version {selectedOpp.score?.version ?? 'inconnue'}) : Éligibilité {selectedOpp.score?.eligibility}/25 · Sans dépôt {selectedOpp.score?.noDeposit}/20 · Frais {selectedOpp.score?.fees}/15 · Fiabilité {selectedOpp.score?.reliability}/15 · Gain net {selectedOpp.score?.netValue}/10 · Effort {selectedOpp.score?.effort}/10 · Échéance {selectedOpp.score?.deadline}/5. Probabilité de paiement non estimée sans données historiques.
              </p>
              {(selectedOpp.score?.vetoes?.length ?? 0) > 0 && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-500/40 text-red-800 dark:text-red-200 space-y-1">
                  <p className="font-semibold">Règle éliminatoire : score ramené à 0.</p>
                  {(selectedOpp.score?.vetoes ?? []).map((v, idx) => (
                    <p key={idx}>• {v}</p>
                  ))}
                </div>
              )}
              {(selectedOpp.score?.reasons?.length ?? 0) > 0 && (
                <ul className="text-[var(--text-muted)] space-y-0.5">
                  {(selectedOpp.score?.reasons ?? []).map((r, idx) => (
                    <li key={idx}>• {r}</li>
                  ))}
                </ul>
              )}
              {(selectedOpp.score?.missing?.length ?? 0) > 0 && (
                <p className="text-[var(--status-pending)]">
                  Éléments manquants : {(selectedOpp.score?.missing ?? []).join(' ')}
                </p>
              )}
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

            <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]">
              Exécution manuelle uniquement : cette opportunité ne déclenche aucun ordre automatique. Le mode réel automatique est limité aux robots (mandat auto-réel). Toute action sur une opportunité (« Suivre & créer mission ») reste à votre main.
            </div>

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
