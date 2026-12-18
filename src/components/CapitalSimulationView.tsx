import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Calculator, Play, RefreshCw, Square, TrendingUp } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type { CapitalSimulationSummary, UserProfile } from '../types/domain';

interface CapitalSimulationViewProps {
  user: UserProfile;
}

function fmt(value: number, decimals = 2): string {
  return `${value.toLocaleString('fr-FR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} USDT`;
}

const STATUS_LABEL: Record<string, string> = {
  TARGET_REACHED: 'Objectif couvert',
  PARTIAL: 'Objectif partiel',
  NOT_FUNDABLE: 'Non finançable',
};

const POSITION_LABEL: Record<string, string> = {
  ACTIVE: 'Active',
  MATURED: 'Échéance atteinte',
  STOPPED: 'Clôturée',
};

export const CapitalSimulationView: React.FC<CapitalSimulationViewProps> = ({ user }) => {
  const t = getTranslations(user.language);
  const [snapshot, setSnapshot] = useState<CapitalSimulationSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [initialCapital, setInitialCapital] = useState('1000');
  const [targetMonthly, setTargetMonthly] = useState('10');
  const [horizonMonths, setHorizonMonths] = useState('12');
  const [reservePct, setReservePct] = useState('15');
  const [maxPerOppPct, setMaxPerOppPct] = useState('30');
  const [stopLossPct, setStopLossPct] = useState('10');

  const applySnapshot = useCallback((data: CapitalSimulationSummary) => {
    setSnapshot(data);
    if (data.plan) {
      setInitialCapital(String(data.plan.initialCapitalUsdt));
      setTargetMonthly(String(data.plan.targetMonthlyIncomeUsdt));
      setHorizonMonths(String(data.plan.horizonMonths));
      setReservePct(String(data.plan.reservePct));
      setMaxPerOppPct(String(data.plan.maxPerOpportunityPct));
      setStopLossPct(String(data.plan.stopLossPct));
    } else {
      setInitialCapital(String(user.initialCapital > 0 ? user.initialCapital : 1000));
    }
  }, [user.initialCapital]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<CapitalSimulationSummary>('/api/v1/capital');
      applySnapshot(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, [applySnapshot]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<CapitalSimulationSummary>, successMessage: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const data = await action();
      applySnapshot(data);
      setMessage(successMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action impossible.');
    } finally {
      setBusy(false);
    }
  };

  const savePlan = () =>
    run(
      () =>
        apiFetch<CapitalSimulationSummary>('/api/v1/capital/plan', {
          method: 'PUT',
          body: JSON.stringify({
            initialCapitalUsdt: Number(initialCapital),
            targetMonthlyIncomeUsdt: Number(targetMonthly),
            horizonMonths: Number(horizonMonths),
            reservePct: Number(reservePct),
            maxPerOpportunityPct: Number(maxPerOppPct),
            stopLossPct: Number(stopLossPct),
          }),
        }),
      'Plan enregistré et projeté.'
    );

  const startSimulation = () =>
    run(
      () => apiFetch<CapitalSimulationSummary>('/api/v1/capital/simulate/start', { method: 'POST', body: '{}' }),
      'Simulation démarrée. Aucun argent réel n’est engagé.'
    );

  const accrue = () =>
    run(
      () => apiFetch<CapitalSimulationSummary>('/api/v1/capital/simulate/accrue', { method: 'POST', body: '{}' }),
      'Intérêts simulés mis à jour.'
    );

  const exitPosition = (id: string) =>
    run(
      () => apiFetch<CapitalSimulationSummary>(`/api/v1/capital/positions/${id}/exit`, { method: 'POST', body: '{}' }),
      'Position simulée clôturée.'
    );

  const projection = snapshot?.projection ?? null;
  const positions = snapshot?.positions ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
          {t.nav.capital} — objectif de revenu
        </h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Place un capital fictif sur les opportunités vérifiées, calcule les intérêts et protège le capital par des garde-fous. Aucun argent réel.
        </p>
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

      {/* Plan form */}
      <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
        <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Mon objectif et mes garde-fous</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[
            { label: 'Capital initial (USDT)', value: initialCapital, set: setInitialCapital, hint: 'Montant fictif de départ' },
            { label: 'Revenu mensuel visé (USDT)', value: targetMonthly, set: setTargetMonthly, hint: 'Ce que le capital doit produire par mois' },
            { label: 'Horizon (mois)', value: horizonMonths, set: setHorizonMonths, hint: 'Durée de l’objectif' },
            { label: 'Réserve de sécurité (%)', value: reservePct, set: setReservePct, hint: 'Part jamais placée (0 à 90)' },
            { label: 'Plafond par opportunité (%)', value: maxPerOppPct, set: setMaxPerOppPct, hint: 'Part maximale sur une seule offre' },
            { label: 'Seuil de perte (%)', value: stopLossPct, set: setStopLossPct, hint: 'Sortie automatique si la perte atteint ce seuil' },
          ].map((field) => (
            <label key={field.label} className="block text-xs space-y-1">
              <span className="text-[var(--text-secondary)] font-medium">{field.label}</span>
              <input
                type="number"
                min="0"
                step="any"
                value={field.value}
                onChange={(e) => field.set(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
              />
              <span className="block text-[var(--text-muted)]">{field.hint}</span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy || loading}
            onClick={() => void savePlan()}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white inline-flex items-center gap-2 disabled:opacity-60"
          >
            <Calculator className="w-4 h-4" />
            <span>Enregistrer et calculer</span>
          </button>
          <button
            type="button"
            disabled={busy || !snapshot?.plan}
            onClick={() => void startSimulation()}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-2 disabled:opacity-60"
          >
            <Play className="w-4 h-4" />
            <span>Démarrer la simulation</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void accrue()}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-2 disabled:opacity-60"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Mettre à jour les intérêts</span>
          </button>
        </div>
      </div>

      {loading && !snapshot ? (
        <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-muted)]">
          Chargement de la simulation…
        </div>
      ) : !projection ? (
        <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-muted)]">
          Renseigne ton capital et ton revenu visé, puis clique « Enregistrer et calculer ».
        </div>
      ) : (
        <>
          {/* Projection cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
              <span className="text-xs text-[var(--text-muted)]">Revenu mensuel projeté</span>
              <p className="mt-1 font-mono text-xl font-bold text-[var(--accent-secondary)] tabular-nums">
                {fmt(projection.expectedMonthlyIncomeUsdt)}
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                Scénarios : {fmt(projection.lowMonthlyIncomeUsdt)} à {fmt(projection.highMonthlyIncomeUsdt)}
              </p>
            </div>
            <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
              <span className="text-xs text-[var(--text-muted)]">Objectif mensuel</span>
              <p className="mt-1 font-mono text-xl font-bold text-[var(--text-primary)] tabular-nums">
                {fmt(projection.targetMonthlyIncomeUsdt)}
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                {projection.status === 'TARGET_REACHED'
                  ? 'Couvert dans l’hypothèse retenue'
                  : projection.status === 'PARTIAL'
                    ? `Manque ${fmt(projection.monthlyGapUsdt)}/mois`
                    : 'Non finançable avec ce capital'}
              </p>
            </div>
            <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
              <span className="text-xs text-[var(--text-muted)]">Couverture de l’objectif</span>
              <p className="mt-1 font-mono text-xl font-bold text-[var(--text-primary)] tabular-nums">{projection.coveragePct} %</p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                Rendement moyen pondéré : {projection.weightedAprPct} % / an
              </p>
            </div>
            <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
              <span className="text-xs text-[var(--text-muted)]">Capital requis pour l’objectif</span>
              <p className="mt-1 font-mono text-xl font-bold text-[var(--text-primary)] tabular-nums">
                {projection.requiredCapitalUsdt !== null ? fmt(projection.requiredCapitalUsdt) : '—'}
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                Réserve {fmt(projection.reserveUsdt)} · Non alloué {fmt(projection.unallocatedUsdt)}
              </p>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-start gap-2 text-xs text-[var(--text-secondary)]">
            <TrendingUp className="w-4 h-4 text-[var(--accent-secondary)] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-[var(--text-primary)]">
                Statut : {STATUS_LABEL[projection.status] ?? projection.status}
              </p>
              {projection.notes.map((note, index) => (
                <p key={index} className="text-[var(--text-muted)]">• {note}</p>
              ))}
            </div>
          </div>

          {/* Allocation */}
          <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              Répartition simulée ({projection.allocations.length} opportunité{projection.allocations.length > 1 ? 's' : ''} vérifiée{projection.allocations.length > 1 ? 's' : ''})
            </h2>
            {projection.allocations.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                Aucune opportunité VÉRIFIÉE avec un profil de rendement et une échéance future. Importe une offre avec ses preuves et son APR pour alimenter la simulation.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Opportunité</th>
                      <th className="py-2 pr-3">APR</th>
                      <th className="py-2 pr-3">Montant simulé</th>
                      <th className="py-2 pr-3">Poids</th>
                      <th className="py-2 pr-3">Revenu / mois</th>
                      <th className="py-2 pr-3">Confiance</th>
                      <th className="py-2">Retrait</th>
                    </tr>
                  </thead>
                  <tbody>
                    {projection.allocations.map((alloc) => (
                      <tr key={alloc.opportunityId} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <td className="py-2 pr-3 text-[var(--text-primary)]">
                          {alloc.title}
                          <span className="block text-[10px] text-[var(--text-muted)]">{alloc.platform}</span>
                        </td>
                        <td className="py-2 pr-3 font-mono">{alloc.aprPct} %</td>
                        <td className="py-2 pr-3 font-mono">{fmt(alloc.amountUsdt)}</td>
                        <td className="py-2 pr-3 font-mono">{alloc.weightPct} %</td>
                        <td className="py-2 pr-3 font-mono">{fmt(alloc.expectedMonthlyUsdt)}</td>
                        <td className="py-2 pr-3 font-mono">{alloc.trustScore}/100</td>
                        <td className="py-2">{alloc.flexible ? 'Flexible' : `Bloqué ${alloc.lockDays} j`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Positions */}
          <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Positions simulées ({positions.length})
              </h2>
              <span className="text-xs text-[var(--text-muted)]">
                Capital simulé : {fmt(snapshot?.totalPrincipalUsdt ?? 0)} · Intérêts : {fmt(snapshot?.totalAccruedUsdt ?? 0)} · Valeur : {fmt(snapshot?.totalValueUsdt ?? 0)}
              </span>
            </div>
            {positions.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                Aucune position. Clique « Démarrer la simulation » pour placer le capital fictif selon la répartition ci-dessus.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Opportunité</th>
                      <th className="py-2 pr-3">Principal</th>
                      <th className="py-2 pr-3">APR</th>
                      <th className="py-2 pr-3">Intérêts courus</th>
                      <th className="py-2 pr-3">Valeur</th>
                      <th className="py-2 pr-3">Statut</th>
                      <th className="py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {positions.map((pos) => {
                      const value = pos.exitValueUsdt !== null ? pos.exitValueUsdt : pos.principalUsdt + pos.accruedUsdt;
                      return (
                        <tr key={pos.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                          <td className="py-2 pr-3 text-[var(--text-primary)]">
                            {pos.title}
                            {pos.exitReason && <span className="block text-[10px] text-amber-700 dark:text-amber-400">{pos.exitReason}</span>}
                          </td>
                          <td className="py-2 pr-3 font-mono">{fmt(pos.principalUsdt)}</td>
                          <td className="py-2 pr-3 font-mono">{pos.aprPct} %</td>
                          <td className="py-2 pr-3 font-mono">{fmt(pos.accruedUsdt)}</td>
                          <td className="py-2 pr-3 font-mono">{fmt(value)}</td>
                          <td className="py-2 pr-3">{POSITION_LABEL[pos.status] ?? pos.status}</td>
                          <td className="py-2">
                            {pos.status !== 'STOPPED' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void exitPosition(pos.id)}
                                className="min-h-[36px] px-3 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 disabled:opacity-60"
                              >
                                <Square className="w-3.5 h-3.5" />
                                <span>Arrêter</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-500/40 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <p>{snapshot?.disclaimer ?? 'Simulation uniquement : aucun argent réel n’est placé. Les rendements sont des hypothèses et ne constituent pas une promesse de gain.'}</p>
      </div>
    </div>
  );
};
