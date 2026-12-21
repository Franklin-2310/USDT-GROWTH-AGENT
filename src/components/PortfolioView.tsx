import React, { useEffect, useState } from 'react';
import { Download, Plus, RefreshCw, RotateCcw, Scale } from 'lucide-react';
import { apiFetch, downloadTextFile, formatDateTime, formatMoney } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type { LedgerEvent, LedgerEventType, PortfolioSummary, ReconciliationReport, RewardRecord, UserProfile } from '../types/domain';

interface PortfolioViewProps {
  user: UserProfile;
  summary: PortfolioSummary | null;
  ledger: LedgerEvent[];
  rewards: RewardRecord[];
  onChanged: () => void;
}

export const PortfolioView: React.FC<PortfolioViewProps> = ({ user, summary, ledger, rewards, onChanged }) => {
  const t = getTranslations(user.language);
  const [filterType, setFilterType] = useState<'ALL' | LedgerEventType>('ALL');
  const [showAddForm, setShowAddForm] = useState(false);
  const [evtType, setEvtType] = useState<LedgerEventType>('REWARD');
  const [grossAmount, setGrossAmount] = useState('2.5');
  const [fee, setFee] = useState('0');
  const [status, setStatus] = useState<'CONFIRMED' | 'PENDING'>('CONFIRMED');
  const [proofOrHash, setProofOrHash] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reconciliation, setReconciliation] = useState<ReconciliationReport | null>(null);
  const [reconBusy, setReconBusy] = useState(false);

  useEffect(() => {
    apiFetch<{ report: ReconciliationReport | null }>('/api/v1/portfolio/reconciliation')
      .then((res) => setReconciliation(res.report))
      .catch(() => {});
  }, [user.id]);

  const cur = user.referenceCurrency;
  const rate = summary?.conversionRateFromUsdt ?? 1;

  const filteredLedger =
    filterType === 'ALL' ? ledger : ledger.filter((l) => l.type === filterType);

  const handleAddEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await apiFetch('/api/v1/portfolio/events', {
        method: 'POST',
        body: JSON.stringify({
          type: evtType,
          asset: 'USDT',
          grossAmount: Number(grossAmount),
          fee: Number(fee),
          status,
          proofOrHash: proofOrHash || null,
          note,
        }),
      });
      setShowAddForm(false);
      setNote('');
      setProofOrHash('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur d’enregistrement');
    } finally {
      setSaving(false);
    }
  };

  const handleReconcile = async () => {
    setError(null);
    setReconBusy(true);
    try {
      const res = await apiFetch<{ report: ReconciliationReport }>('/api/v1/portfolio/reconcile', { method: 'POST' });
      setReconciliation(res.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Réconciliation impossible');
    } finally {
      setReconBusy(false);
    }
  };

  const handleReverse = async (evt: LedgerEvent) => {
    const reason = window.prompt('Motif de l’écriture compensatoire (4 caractères minimum) :', 'Correction de saisie');
    if (!reason || reason.trim().length < 4) return;
    setError(null);
    try {
      await apiFetch(`/api/v1/portfolio/events/${evt.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Compensation impossible');
    }
  };

  const handleExportCsv = async () => {
    const csv = await apiFetch<string>('/api/v1/portfolio/export.csv');
    downloadTextFile('usdt-growth-ledger.csv', csv, 'text/csv;charset=utf-8');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">{t.views.portfolioTitle}</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{t.views.portfolioSub}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs sm:text-sm font-medium text-white inline-flex items-center gap-2 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Ajouter événement / ajustement</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs sm:text-sm font-medium text-[var(--text-primary)] inline-flex items-center gap-2 transition-colors"
          >
            <Download className="w-4 h-4 text-[var(--accent-secondary)]" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Add Ledger Event / Adjustment Form */}
      {showAddForm && (
        <form onSubmit={handleAddEvent} className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="sm:col-span-2 lg:col-span-3 flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Nouvel événement ledger (append-only)</h2>
            <Scale className="w-4 h-4 text-[var(--accent-secondary)]" />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Type d’événement</label>
            <select
              value={evtType}
              onChange={(e) => setEvtType(e.target.value as LedgerEventType)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            >
              <option value="REWARD">Récompense (REWARD)</option>
              <option value="DEPOSIT">Dépôt manuel (DEPOSIT)</option>
              <option value="WITHDRAWAL">Retrait (WITHDRAWAL)</option>
              <option value="FEE">Frais / dépense (FEE)</option>
              <option value="ADJUSTMENT">Ajustement compensatoire (ADJUSTMENT)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Montant brut (USDT)</label>
            <input
              type="number"
              step="0.01"
              required
              value={grossAmount}
              onChange={(e) => setGrossAmount(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Frais (USDT)</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Statut</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as 'CONFIRMED' | 'PENDING')}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            >
              <option value="CONFIRMED">CONFIRMED (inclus capital)</option>
              <option value="PENDING">PENDING (exclu du capital confirmé)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Justificatif / Hash / URL</label>
            <input
              type="text"
              value={proofOrHash}
              onChange={(e) => setProofOrHash(e.target.value)}
              placeholder="Hash ou référence officielle"
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Note d’audit</label>
            <input
              type="text"
              required
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Justification claire"
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            />
          </div>
          {error && <p className="sm:col-span-2 lg:col-span-3 text-xs text-[var(--status-error)]">{error}</p>}
          <div className="sm:col-span-2 lg:col-span-3 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] text-sm text-[var(--text-secondary)]"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 rounded-[10px] bg-[var(--accent-secondary)] text-[var(--accent-secondary-contrast)] text-sm font-semibold"
            >
              Enregistrer dans le ledger
            </button>
          </div>
        </form>
      )}

      {/* Balances by Source & Rewards Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <span className="text-xs text-[var(--text-muted)]">Exchanges (Read-only)</span>
          <p className="mt-2 font-mono text-xl font-bold tabular-nums text-[var(--text-primary)]">
            {formatMoney(summary?.syncedExchangeCapitalUsdt ?? 0, cur, rate)}
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">Dernière sync : {formatDateTime(summary?.lastExchangeSyncUtc, user.timezone)}</p>
        </div>
        <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <span className="text-xs text-[var(--text-muted)]">Wallets non dépositaires</span>
          <p className="mt-2 font-mono text-xl font-bold tabular-nums text-[var(--text-primary)]">
            {formatMoney(summary?.walletCapitalUsdt ?? 0, cur, rate)}
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">Base manuelle : {formatMoney(summary?.manualCapitalUsdt ?? 0, cur, rate)}</p>
        </div>
        <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <span className="text-xs text-[var(--text-muted)]">Récompenses (Confirmées vs Pending)</span>
          <p className="mt-2 font-mono text-xl font-bold tabular-nums text-[var(--status-confirmed)]">
            +{formatMoney(summary?.confirmedRewardsUsdt ?? 0, cur, rate)}
          </p>
          <p className="mt-1 text-xs text-[var(--status-pending)] tabular-nums font-medium">
            En attente (hors capital) : +{formatMoney(summary?.pendingRewardsUsdt ?? 0, cur, rate)}
          </p>
        </div>
      </div>

      {/* Réconciliation ledger / soldes */}
      <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Réconciliation du capital et du ledger</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Contrôle sans modification des montants : arithmétique, idempotence, compensations, fraîcheur des soldes et transferts en attente.
            </p>
          </div>
          <button
            type="button"
            onClick={handleReconcile}
            disabled={reconBusy}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${reconBusy ? 'animate-spin' : ''}`} />
            <span>{reconBusy ? 'Réconciliation…' : 'Lancer la réconciliation'}</span>
          </button>
        </div>
        {reconciliation ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`px-2 py-0.5 rounded font-semibold ${reconciliation.status === 'OK' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' : reconciliation.status === 'GAP' ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'}`}>
                {reconciliation.status}
              </span>
              <span className="text-[var(--text-muted)]">
                {formatDateTime(reconciliation.createdAtUtc, user.timezone)} · Écart recalcul : {reconciliation.differenceUsdt} USDT · Ledger : {reconciliation.ledgerCapitalUsdt} USDT · Externe : {reconciliation.externalCapitalUsdt} USDT
              </span>
            </div>
            <ul className="space-y-1.5">
              {reconciliation.items.map((item) => (
                <li key={item.id} className="text-xs flex flex-col sm:flex-row sm:items-start justify-between gap-1 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-[10px] px-3 py-2">
                  <div>
                    <span className={`font-semibold ${item.status === 'OK' ? 'text-[var(--status-confirmed)]' : item.status === 'GAP' ? 'text-[var(--status-error)]' : 'text-[var(--status-pending)]'}`}>
                      {item.status}
                    </span>{' '}
                    <span className="text-[var(--text-primary)] font-medium">{item.label}</span>
                    <p className="text-[var(--text-muted)] mt-0.5">{item.detail}</p>
                  </div>
                  <span className="text-[var(--text-muted)] font-mono shrink-0">{item.internalValue} / {item.externalValue}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-xs text-[var(--text-muted)]">Aucune réconciliation enregistrée. Lancez-en une pour contrôler les soldes.</p>
        )}
      </div>

      {/* Rewards list */}
      {rewards.length > 0 && (
        <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Registre des récompenses</h2>
          <div className="mt-3 divide-y divide-[var(--border-subtle)]">
            {rewards.map((r) => (
              <div key={r.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-medium text-[var(--text-primary)]">{r.title}</p>
                  <p className="text-[var(--text-muted)]">
                    {r.proofHashOrUrl ? `Preuve : ${r.proofHashOrUrl}` : 'Preuve en attente'} · {r.isDemo ? 'DEMO' : 'Vérifié'}
                  </p>
                </div>
                <div className="flex items-center gap-4 tabular-nums">
                  <span className={r.status === 'CONFIRMED' ? 'text-[var(--status-confirmed)] font-semibold' : 'text-[var(--status-pending)] font-semibold'}>
                    {r.status}
                  </span>
                  <span className="font-mono text-sm font-semibold text-[var(--text-primary)]">
                    +{formatMoney(r.netAmountUsdt, cur, rate)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter Bar + Append-Only Ledger Table / Cards */}
      <div className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Mouvements du ledger ({filteredLedger.length})</h2>
          <div className="flex flex-wrap gap-1.5">
            {(['ALL', 'INITIAL_CAPITAL', 'DEPOSIT', 'WITHDRAWAL', 'REWARD', 'FEE', 'ADJUSTMENT', 'REVERSAL'] as const).map((tp) => (
              <button
                key={tp}
                type="button"
                onClick={() => setFilterType(tp)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  filterType === tp
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tp === 'ALL' ? 'Tous' : tp}
              </button>
            ))}
          </div>
        </div>

        {filteredLedger.length === 0 ? (
          <div className="p-6 text-sm text-[var(--text-muted)]">Aucun mouvement correspondant à ce filtre.</div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-3 px-4 font-medium">Date UTC</th>
                    <th className="py-3 px-4 font-medium">Type & Source</th>
                    <th className="py-3 px-4 font-medium">Référence / Preuve</th>
                    <th className="py-3 px-4 font-medium text-right">Net ({cur})</th>
                    <th className="py-3 px-4 font-medium text-right">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {filteredLedger.map((evt) => (
                    <tr key={evt.id} className="hover:bg-[var(--bg-elevated)]/70 transition-colors">
                      <td className="py-3 px-4 font-mono tabular-nums text-[var(--text-secondary)] whitespace-nowrap">
                        {formatDateTime(evt.timestampUtc, user.timezone)}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-[var(--text-primary)]">{evt.type} · {evt.source}</p>
                        <p className="text-[var(--text-muted)]">{evt.note || evt.sourceDetail}</p>
                      </td>
                      <td className="py-3 px-4 font-mono text-[var(--text-muted)]">
                        {evt.reference}{evt.proofOrHash ? ` · ${evt.proofOrHash.slice(0, 16)}...` : ''}
                      </td>
                      <td
                        className={`py-3 px-4 font-mono tabular-nums text-right font-semibold ${
                          evt.netAmount >= 0 ? 'text-[var(--status-confirmed)]' : 'text-[var(--status-error)]'
                        }`}
                      >
                        {evt.netAmount >= 0 ? '+' : ''}
                        {formatMoney(evt.netAmount, cur, rate)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <span className={evt.status === 'CONFIRMED' ? 'text-[var(--status-confirmed)] font-semibold' : 'text-[var(--status-pending)] font-semibold'}>
                          {evt.status}
                        </span>
                        {evt.source === 'MANUAL' &&
                          ['INITIAL_CAPITAL', 'DEPOSIT', 'WITHDRAWAL', 'ADJUSTMENT'].includes(evt.type) &&
                          evt.status === 'CONFIRMED' &&
                          !ledger.some((other) => other.reversesEventId === evt.id) && (
                            <button
                              type="button"
                              onClick={() => handleReverse(evt)}
                              title="Créer une écriture compensatoire sans modifier l’original"
                              className="mt-1 inline-flex items-center gap-1 text-[11px] text-[var(--accent-secondary)] hover:underline"
                            >
                              <RotateCcw className="w-3 h-3" /> Compenser
                            </button>
                          )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="md:hidden divide-y divide-[var(--border-subtle)]">
              {filteredLedger.map((evt) => (
                <div key={evt.id} className="p-4 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">{evt.type} · {evt.source}</span>
                    <span className={`font-mono tabular-nums font-bold ${evt.netAmount >= 0 ? 'text-[var(--status-confirmed)]' : 'text-[var(--status-error)]'}`}>
                      {evt.netAmount >= 0 ? '+' : ''}{formatMoney(evt.netAmount, cur, rate)}
                    </span>
                  </div>
                  <p className="text-[var(--text-muted)]">{evt.note || evt.sourceDetail}</p>
                  <div className="flex items-center justify-between text-[var(--text-muted)] font-mono">
                    <span>{formatDateTime(evt.timestampUtc, user.timezone)}</span>
                    <span className={evt.status === 'CONFIRMED' ? 'text-[var(--status-confirmed)] font-semibold' : 'text-[var(--status-pending)] font-semibold'}>{evt.status}</span>
                  </div>
                  {evt.source === 'MANUAL' &&
                    ['INITIAL_CAPITAL', 'DEPOSIT', 'WITHDRAWAL', 'ADJUSTMENT'].includes(evt.type) &&
                    evt.status === 'CONFIRMED' &&
                    !ledger.some((other) => other.reversesEventId === evt.id) && (
                      <button
                        type="button"
                        onClick={() => handleReverse(evt)}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--accent-secondary)]"
                      >
                        <RotateCcw className="w-3 h-3" /> Compenser
                      </button>
                    )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
