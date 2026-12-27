import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Calculator, Play, RefreshCw, ShieldAlert, Square, TrendingUp } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type {
  CapitalPreferences,
  CapitalSimulationSummary,
  Opportunity,
  RealCapitalSnapshot,
  UserProfile,
} from '../types/domain';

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

const REAL_POSITION_LABEL: Record<string, string> = {
  OPEN: 'Ouverte',
  EXITING: 'Sortie en attente',
  CLOSED: 'Fermée',
  FAILED: 'Échouée',
};

const CATEGORY_OPTIONS: Array<{ id: Opportunity['category']; label: string }> = [
  { id: 'LEARN_EARN', label: 'Learn & Earn' },
  { id: 'AIRDROP', label: 'Airdrop' },
  { id: 'BOUNTY', label: 'Prime' },
  { id: 'QUEST', label: 'Quête' },
  { id: 'STAKING_PROMO', label: 'Staking' },
  { id: 'EXCHANGE_EVENT', label: 'Événement exchange' },
];

const DEFAULT_PREFS: CapitalPreferences = {
  categories: [],
  networks: [],
  excludedPlatforms: [],
  minTrustScore: 70,
  minAprPct: 0,
  maxLockDays: 3650,
  flexibleOnly: false,
  autoRebalance: true,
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

  // ----- Capital réel délégué (phase 23) -----
  const [realSnapshot, setRealSnapshot] = useState<RealCapitalSnapshot | null>(null);
  const [realBusy, setRealBusy] = useState(false);
  const [realError, setRealError] = useState<string | null>(null);
  const [realMessage, setRealMessage] = useState<string | null>(null);
  const [prefCategories, setPrefCategories] = useState<Opportunity['category'][]>([]);
  const [prefNetworks, setPrefNetworks] = useState('');
  const [prefExcluded, setPrefExcluded] = useState('');
  const [prefMinTrust, setPrefMinTrust] = useState('70');
  const [prefMinApr, setPrefMinApr] = useState('0');
  const [prefMaxLock, setPrefMaxLock] = useState('3650');
  const [prefFlexibleOnly, setPrefFlexibleOnly] = useState(false);
  const [prefAutoRebalance, setPrefAutoRebalance] = useState(true);
  const [realCapital, setRealCapital] = useState('100');
  const [realConnectionId, setRealConnectionId] = useState('');
  const [realPassword, setRealPassword] = useState('');
  const [realPhrase, setRealPhrase] = useState('');

  const applyRealPreferences = useCallback((prefs: CapitalPreferences) => {
    setPrefCategories(prefs.categories);
    setPrefNetworks(prefs.networks.join(', '));
    setPrefExcluded(prefs.excludedPlatforms.join(', '));
    setPrefMinTrust(String(prefs.minTrustScore));
    setPrefMinApr(String(prefs.minAprPct));
    setPrefMaxLock(String(prefs.maxLockDays));
    setPrefFlexibleOnly(prefs.flexibleOnly);
    setPrefAutoRebalance(prefs.autoRebalance);
  }, []);

  const loadReal = useCallback(async () => {
    setRealError(null);
    try {
      const data = await apiFetch<RealCapitalSnapshot>('/api/v1/capital/real');
      setRealSnapshot(data);
      applyRealPreferences(data.preferences ?? DEFAULT_PREFS);
      if (data.connections.length > 0) {
        setRealConnectionId((prev) => prev || data.connections.find((c) => c.status === 'CONNECTED')?.id || data.connections[0].id);
      }
      if (!data.agent?.capitalUsdt) setRealCapital(String(Math.min(100, data.limits.realCapitalMaxUsdt || 100)));
    } catch (err) {
      setRealError(err instanceof Error ? err.message : 'Chargement du capital réel impossible.');
    }
  }, [applyRealPreferences]);

  useEffect(() => {
    void loadReal();
  }, [loadReal]);

  const buildPreferences = (): CapitalPreferences => ({
    categories: prefCategories,
    networks: prefNetworks.split(',').map((s) => s.trim()).filter(Boolean),
    excludedPlatforms: prefExcluded.split(',').map((s) => s.trim()).filter(Boolean),
    minTrustScore: Number(prefMinTrust),
    minAprPct: Number(prefMinApr),
    maxLockDays: Math.round(Number(prefMaxLock)),
    flexibleOnly: prefFlexibleOnly,
    autoRebalance: prefAutoRebalance,
  });

  const runReal = async (action: () => Promise<RealCapitalSnapshot>, successMessage: string) => {
    setRealBusy(true);
    setRealError(null);
    setRealMessage(null);
    try {
      const data = await action();
      setRealSnapshot(data);
      if (data.preferences) applyRealPreferences(data.preferences);
      setRealMessage(successMessage);
      void load();
    } catch (err) {
      setRealError(err instanceof Error ? err.message : 'Action impossible.');
    } finally {
      setRealBusy(false);
    }
  };

  const saveRealPreferences = () =>
    runReal(
      () => apiFetch<RealCapitalSnapshot>('/api/v1/capital/real/preferences', {
        method: 'PUT',
        body: JSON.stringify({ preferences: buildPreferences() }),
      }),
      'Préférences enregistrées et appliquées.'
    );

  const startRealAgent = () =>
    runReal(
      async () => {
        const res = await apiFetch<{ snapshot: RealCapitalSnapshot }>('/api/v1/capital/real/start', {
          method: 'POST',
          body: JSON.stringify({
            capitalUsdt: Number(realCapital),
            connectionId: realConnectionId,
            password: realPassword,
            confirmText: realPhrase,
            preferences: buildPreferences(),
          }),
        });
        setRealPassword('');
        setRealPhrase('');
        return res.snapshot;
      },
      'Agent de capital réel démarré. Les ordres sont réels.'
    );

  const tickRealAgent = () =>
    runReal(
      async () => {
        const res = await apiFetch<{ snapshot: RealCapitalSnapshot }>('/api/v1/capital/real/tick', {
          method: 'POST',
          body: '{}',
        });
        return res.snapshot;
      },
      'Cycle de surveillance terminé.'
    );

  const stopRealAgent = () =>
    runReal(
      async () => {
        const res = await apiFetch<{ snapshot: RealCapitalSnapshot }>('/api/v1/capital/real/stop', {
          method: 'POST',
          body: '{}',
        });
        return res.snapshot;
      },
      'Agent arrêté.'
    );

  const projection = snapshot?.projection ?? null;
  const positions = snapshot?.positions ?? [];
  const realPositions = realSnapshot?.positions ?? [];
  const realAgent = realSnapshot?.agent ?? null;
  const realOpenCount = realPositions.filter((p) => p.status === 'OPEN' || p.status === 'EXITING').length;
  const realActive = realAgent?.status === 'ACTIVE';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
          {t.nav.capital} — simulation et capital réel délégué
        </h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Simule un capital, puis délègue une partie de ton capital réel à l’agent selon ton plan. L’agent vérifie la validité des opportunités à chaque cycle et suit tes préférences.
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

      {/* ========================================== */}
      {/* CAPITAL RÉEL DÉLÉGUÉ (phase 23)            */}
      {/* ========================================== */}
      <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span>Capital réel délégué</span>
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Délègue une partie de ton capital réel à l’agent. Il contrôle la validité des opportunités à chaque cycle, respecte tes préférences et sort automatiquement si la confiance baisse.
            </p>
          </div>
          {realSnapshot && (
            <span className="text-[11px] px-2.5 py-1 rounded-full border border-[var(--border-strong)] text-[var(--text-secondary)]">
              Plan {realSnapshot.plan} · max {realSnapshot.limits.realCapitalMaxUsdt} USDT · {realSnapshot.limits.maxPositions} position(s)
            </span>
          )}
        </div>

        {realError && (
          <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/35 border border-red-300 dark:border-red-500/40 text-xs text-red-800 dark:text-red-300">
            {realError}
          </div>
        )}
        {realMessage && (
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-300 dark:border-emerald-500/40 text-xs text-emerald-800 dark:text-emerald-300">
            {realMessage}
          </div>
        )}
        {realSnapshot && !realSnapshot.enabled && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-500/40 text-xs text-amber-900 dark:text-amber-200">
            Capital réel indisponible : {realSnapshot.disabledReason}
          </div>
        )}
        {realSnapshot?.enabled && !realSnapshot.autoMandateValid && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-500/40 text-xs text-amber-900 dark:text-amber-200">
            Mandat auto requis : armez-le dans l’onglet Trading réel (mot de passe + phrase « AUTORISER LES ROBOTS REELS ») avant de déléguer du capital.
          </div>
        )}

        {/* Préférences d'opportunités */}
        <div className="space-y-3 p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Préférences des opportunités</h3>
            {realSnapshot && (
              <span className="text-[11px] text-[var(--text-muted)]">
                {realSnapshot.eligibleCount} opportunité(s) éligible(s) avec ces préférences
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="text-xs space-y-1 sm:col-span-2 lg:col-span-3">
              <span className="text-[var(--text-secondary)] font-medium">Catégories (aucune cochée = toutes)</span>
              <div className="flex flex-wrap gap-2">
                {CATEGORY_OPTIONS.map((cat) => {
                  const checked = prefCategories.includes(cat.id);
                  return (
                    <label
                      key={cat.id}
                      className={`inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-lg border text-[11px] cursor-pointer ${checked ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10 text-[var(--text-primary)]' : 'border-[var(--border-strong)] text-[var(--text-secondary)]'}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setPrefCategories((prev) =>
                            e.target.checked ? [...prev, cat.id] : prev.filter((c) => c !== cat.id)
                          )
                        }
                      />
                      {cat.label}
                    </label>
                  );
                })}
              </div>
            </div>
            {[
              { label: 'Réseaux acceptés (séparés par des virgules)', value: prefNetworks, set: setPrefNetworks, hint: 'Vide = tous les réseaux', type: 'text' },
              { label: 'Plateformes exclues (virgules)', value: prefExcluded, set: setPrefExcluded, hint: 'Ex. Binance, OKX', type: 'text' },
              { label: 'Confiance minimale (0 à 100)', value: prefMinTrust, set: setPrefMinTrust, hint: 'Score de vérification minimal', type: 'number' },
              { label: 'APR minimal (%)', value: prefMinApr, set: setPrefMinApr, hint: 'Rendement déclaré minimal', type: 'number' },
              { label: 'Verrou maximal (jours)', value: prefMaxLock, set: setPrefMaxLock, hint: '0 à 3 650', type: 'number' },
            ].map((field) => (
              <label key={field.label} className="block text-xs space-y-1">
                <span className="text-[var(--text-secondary)] font-medium">{field.label}</span>
                <input
                  type={field.type}
                  min="0"
                  step={field.type === 'number' ? '1' : undefined}
                  value={field.value}
                  onChange={(e) => field.set(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
                />
                <span className="block text-[var(--text-muted)]">{field.hint}</span>
              </label>
            ))}
            <div className="flex flex-col gap-2 text-xs">
              <label className="inline-flex items-center gap-2 min-h-[36px] text-[var(--text-secondary)]">
                <input type="checkbox" checked={prefFlexibleOnly} onChange={(e) => setPrefFlexibleOnly(e.target.checked)} />
                Retrait flexible uniquement
              </label>
              <label className="inline-flex items-center gap-2 min-h-[36px] text-[var(--text-secondary)]">
                <input type="checkbox" checked={prefAutoRebalance} onChange={(e) => setPrefAutoRebalance(e.target.checked)} />
                Rééquilibrage automatique à chaque cycle
              </label>
            </div>
          </div>
          <button
            type="button"
            disabled={realBusy}
            onClick={() => void saveRealPreferences()}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white inline-flex items-center gap-2 disabled:opacity-60"
          >
            <Calculator className="w-4 h-4" />
            <span>Enregistrer les préférences</span>
          </button>
        </div>

        {/* Agent actif */}
        {realAgent && realAgent.status !== 'DRAFT' && (
          <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Agent {realAgent.status === 'ACTIVE' ? 'actif' : 'arrêté'}
                {realAgent.providerName ? ` · ${realAgent.providerName}` : ''}
              </h3>
              {realActive && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={realBusy}
                    onClick={() => void tickRealAgent()}
                    className="min-h-[36px] px-3 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Lancer un cycle</span>
                  </button>
                  <button
                    type="button"
                    disabled={realBusy}
                    onClick={() => void stopRealAgent()}
                    className="min-h-[36px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Arrêter l’agent</span>
                  </button>
                </div>
              )}
            </div>
            <p className="text-[var(--text-secondary)]">
              Enveloppe déléguée : <strong>{fmt(realAgent.capitalUsdt)}</strong> · Positions ouvertes : <strong>{realOpenCount}</strong>
              {realAgent.startedAtUtc ? ` · Démarré le ${new Date(realAgent.startedAtUtc).toLocaleString('fr-FR')}` : ''}
            </p>
            {realAgent.lastTickSummary && (
              <p className="text-[var(--text-muted)]">Dernier cycle : {realAgent.lastTickSummary}</p>
            )}
          </div>
        )}

        {/* Démarrage */}
        {realSnapshot?.enabled && realSnapshot.autoMandateValid && (!realActive || realOpenCount === 0) && (
          <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-3">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">Déléguer du capital réel</h3>
            {realSnapshot.connections.filter((c) => c.status === 'CONNECTED').length === 0 ? (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Connectez d’abord une clé réelle (lecture + TRADE, sans retrait) dans l’onglet Trading réel.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="block text-xs space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Capital délégué (USDT)</span>
                    <input
                      type="number"
                      min="1"
                      max={realSnapshot.limits.realCapitalMaxUsdt}
                      step="1"
                      value={realCapital}
                      onChange={(e) => setRealCapital(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
                    />
                    <span className="block text-[var(--text-muted)]">Maximum {realSnapshot.limits.realCapitalMaxUsdt} USDT (plan {realSnapshot.plan})</span>
                  </label>
                  <label className="block text-xs space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Connexion réelle</span>
                    <select
                      value={realConnectionId}
                      onChange={(e) => setRealConnectionId(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
                    >
                      {realSnapshot.connections.filter((c) => c.status === 'CONNECTED').map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.providerName} · {c.maskedAccount}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Mot de passe</span>
                    <input
                      type="password"
                      value={realPassword}
                      onChange={(e) => setRealPassword(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
                    />
                  </label>
                  <label className="block text-xs space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Phrase : {realSnapshot.phrases.start}</span>
                    <input
                      type="text"
                      value={realPhrase}
                      onChange={(e) => setRealPhrase(e.target.value)}
                      placeholder={realSnapshot.phrases.start}
                      className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  disabled={realBusy || !realPassword || realPhrase.trim() !== realSnapshot.phrases.start}
                  onClick={() => void startRealAgent()}
                  className="min-h-[44px] px-4 rounded-[10px] bg-amber-600 hover:bg-amber-700 text-xs font-semibold text-white inline-flex items-center gap-2 disabled:opacity-60"
                >
                  <Play className="w-4 h-4" />
                  <span>Démarrer l’agent réel</span>
                </button>
                <p className="text-[11px] text-[var(--text-muted)]">
                  L’agent passe de vrais ordres au marché sur la connexion choisie, dans les plafonds du plan et du mandat. Tu peux perdre tout ou partie du capital.
                </p>
              </>
            )}
          </div>
        )}

        {/* Positions réelles */}
        {realSnapshot && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Positions de capital réel ({realPositions.length})</h3>
              <span className="text-[11px] text-[var(--text-muted)]">
                Investi : {fmt(realSnapshot.totalInvestedUsdt)} · Valeur : {fmt(realSnapshot.totalValueUsdt)} · PnL latent : {fmt(realSnapshot.unrealizedPnlUsdt)} · PnL réalisé : {fmt(realSnapshot.realizedPnlUsdt)} · Revenu mensuel projeté : {fmt(realSnapshot.monthlyIncomeProjectionUsdt)}
              </span>
            </div>
            {realPositions.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                Aucune position réelle. Configure tes préférences puis démarre l’agent.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Opportunité</th>
                      <th className="py-2 pr-3">Marché</th>
                      <th className="py-2 pr-3">Alloué</th>
                      <th className="py-2 pr-3">Entrée</th>
                      <th className="py-2 pr-3">Dernier prix</th>
                      <th className="py-2 pr-3">Valeur</th>
                      <th className="py-2 pr-3">PnL</th>
                      <th className="py-2 pr-3">Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    {realPositions.map((pos) => {
                      const value = pos.status === 'CLOSED' ? pos.exitProceedsUsdt ?? 0 : pos.quantity * pos.lastPrice;
                      const pnl = pos.status === 'CLOSED' ? pos.realizedPnlUsdt ?? 0 : value - pos.allocatedUsdt;
                      return (
                        <tr key={pos.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                          <td className="py-2 pr-3 text-[var(--text-primary)]">
                            {pos.title}
                            <span className="block text-[10px] text-[var(--text-muted)]">{pos.platform} · {pos.network}</span>
                            {pos.exitReason && <span className="block text-[10px] text-amber-700 dark:text-amber-400">{pos.exitReason}</span>}
                            {pos.lastError && <span className="block text-[10px] text-red-700 dark:text-red-400">{pos.lastError}</span>}
                          </td>
                          <td className="py-2 pr-3 font-mono">{pos.symbol}</td>
                          <td className="py-2 pr-3 font-mono">{fmt(pos.allocatedUsdt)}</td>
                          <td className="py-2 pr-3 font-mono">{pos.entryPrice}</td>
                          <td className="py-2 pr-3 font-mono">{pos.lastPrice}</td>
                          <td className="py-2 pr-3 font-mono">{fmt(value)}</td>
                          <td className={`py-2 pr-3 font-mono ${pnl < 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                            {fmt(pnl)}
                          </td>
                          <td className="py-2 pr-3">{REAL_POSITION_LABEL[pos.status] ?? pos.status}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {realSnapshot && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-500/40 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <p>{realSnapshot.disclaimer}</p>
          </div>
        )}
      </div>

      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-500/40 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <p>{snapshot?.disclaimer ?? 'Simulation uniquement : aucun argent réel n’est placé. Les rendements sont des hypothèses et ne constituent pas une promesse de gain.'}</p>
      </div>
    </div>
  );
};
