import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Plus, RefreshCw, ShieldAlert, ShieldCheck, Trash2, X } from 'lucide-react';
import { apiFetch, formatDateTime, formatMoney } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type { ExchangeConnection, ExchangeProviderId, UserProfile } from '../types/domain';

interface ProviderMeta {
  id: ExchangeProviderId;
  name: string;
  method: string;
  securityNote: string;
  supportsPassphrase: boolean;
}

interface ExchangesViewProps {
  user: UserProfile;
  exchanges: ExchangeConnection[];
  onChanged: () => void;
}

export const ExchangesView: React.FC<ExchangesViewProps> = ({ user, exchanges, onChanged }) => {
  const t = getTranslations(user.language);
  const [providers, setProviders] = useState<ProviderMeta[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<ProviderMeta | null>(null);
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [ipWhitelist, setIpWhitelist] = useState('');
  const [includeWithdrawTest, setIncludeWithdrawTest] = useState(false);
  const [includeTradeTest, setIncludeTradeTest] = useState(false);
  const [simulatedBalance, setSimulatedBalance] = useState('15');
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    apiFetch<{ providers: ProviderMeta[] }>('/api/v1/exchanges/providers')
      .then((res) => setProviders(res.providers))
      .catch(() => {});
  }, []);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProvider) return;
    setFeedback(null);
    setSubmitting(true);
    const requestedPermissions = ['READ_ONLY'];
    if (includeWithdrawTest) requestedPermissions.push('WITHDRAW');
    if (includeTradeTest) requestedPermissions.push('TRADE');

    try {
      await apiFetch(`/api/v1/exchanges/${selectedProvider.id}/connect`, {
        method: 'POST',
        body: JSON.stringify({
          label,
          apiKey,
          apiSecret,
          passphrase,
          ipWhitelist,
          requestedPermissions,
          simulatedDemoBalance: user.isDemo ? Number(simulatedBalance) : undefined,
        }),
      });
      setFeedback({ type: 'success', msg: `${selectedProvider.name} connecté en lecture seule avec chiffrement serveur.` });
      setSelectedProvider(null);
      setApiKey('');
      setApiSecret('');
      setPassphrase('');
      setIncludeWithdrawTest(false);
      setIncludeTradeTest(false);
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Erreur de connexion' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleTest = async (id: string, simulate?: 'PERMISSION_MISMATCH' | 'REVOKED') => {
    setFeedback(null);
    try {
      const res = await apiFetch<{ exchange: ExchangeConnection; verificationLimit: string }>(
        `/api/v1/exchanges/${id}/test`,
        {
          method: 'POST',
          body: JSON.stringify({ simulate }),
        }
      );
      setFeedback({
        type: res.exchange.status === 'CONNECTED' ? 'success' : 'error',
        msg:
          res.exchange.status === 'CONNECTED'
            ? `Permissions Read-only validées (${res.exchange.maskedAccount}). ${res.verificationLimit}`
            : res.exchange.errorMessage || 'Anomalie de permissions détectée.',
      });
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Échec du test' });
    }
  };

  const handleSync = async (id: string) => {
    setFeedback(null);
    try {
      await apiFetch(`/api/v1/exchanges/${id}/sync`, { method: 'POST' });
      setFeedback({ type: 'success', msg: 'Synchronisation lecture seule terminée et horodatée.' });
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Synchronisation bloquée' });
    }
  };

  const handleDisconnect = async (id: string) => {
    setFeedback(null);
    try {
      const res = await apiFetch<{ revocationGuide: string }>(`/api/v1/exchanges/${id}`, { method: 'DELETE' });
      setFeedback({ type: 'success', msg: res.revocationGuide });
      onChanged();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Erreur lors de la déconnexion' });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">{t.views.exchangesTitle}</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">{t.views.exchangesSub}</p>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-xs sm:text-sm flex items-start gap-3 ${
            feedback.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/50 border-red-300 dark:border-red-500/40 text-red-800 dark:text-red-200'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-500/40 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertCircle className="w-5 h-5 text-[var(--status-error)] shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-[var(--status-confirmed)] shrink-0 mt-0.5" />
          )}
          <span>{feedback.msg}</span>
        </div>
      )}

      {/* Connected Accounts */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">Comptes actifs ({exchanges.length})</h2>
        {exchanges.length === 0 ? (
          <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-muted)]">
            Aucun exchange connecté pour le moment. Sélectionnez un fournisseur ci-dessous (OKX recommandé en priorité).
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {exchanges.map((ex) => (
              <div key={ex.id} className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">{ex.label}</h3>
                      <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                        {ex.providerName} · <span className="font-mono">{ex.maskedAccount}</span> · {ex.scopes.join(', ')}
                        {ex.isDemo ? ' · CONNEXION DÉMO (capital simulé)' : ' · lecture seule validée'}
                      </p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                        ex.status === 'CONNECTED' ? 'text-[var(--status-confirmed)]' : 'text-[var(--status-error)]'
                      }`}
                    >
                      {ex.status === 'CONNECTED' ? <ShieldCheck className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
                      {ex.status}
                    </span>
                  </div>

                  {ex.errorMessage && (
                    <div className="mt-3 p-3 rounded-[10px] bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-500/40 text-xs text-red-800 dark:text-red-200">
                      {ex.errorMessage}
                    </div>
                  )}

                  <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                      <span className="text-[var(--text-muted)]">Capital synchronisé</span>
                      <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[var(--text-primary)]">
                        {formatMoney(ex.syncedCapitalUsdt, user.referenceCurrency)}
                      </p>
                    </div>
                    <div className="p-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                      <span className="text-[var(--text-muted)]">Dernière sync</span>
                      <p className="mt-1 font-mono text-xs tabular-nums text-[var(--text-secondary)]">
                        {ex.lastSyncAtUtc ? formatDateTime(ex.lastSyncAtUtc, user.timezone) : 'Jamais synchronisé'}
                      </p>
                    </div>
                  </div>

                  {ex.assets.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      {ex.assets.slice(0, 8).map((asset) => (
                        <div key={asset.asset} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-[8px] px-2.5 py-1.5">
                          <span className="font-semibold text-[var(--text-primary)]">{asset.asset}</span>
                          <span className="text-[var(--text-muted)] font-mono tabular-nums">
                            total {asset.amount} · disponible {asset.free ?? 'n/d'} · bloqué {asset.used ?? 'n/d'} · {formatDateTime(asset.priceTimestampUtc, user.timezone)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => handleSync(ex.id)}
                    className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Synchroniser</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTest(ex.id)}
                    className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] transition-colors"
                  >
                    Tester permissions
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTest(ex.id, 'PERMISSION_MISMATCH')}
                    className="min-h-[44px] px-3 rounded-[10px] bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-500/40 text-xs font-medium text-amber-800 dark:text-amber-300 transition-colors"
                    title="Test scénario EX-02 / blocage permission"
                  >
                    Simuler dérive Withdraw
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDisconnect(ex.id)}
                    className="ml-auto min-h-[44px] px-3.5 rounded-[10px] bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-900/50 border border-red-300 dark:border-red-500/30 text-xs font-medium text-red-700 dark:text-red-300 inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Déconnecter</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Provider Catalog */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">Catalogue des fournisseurs supportés</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {providers.map((p) => (
            <div key={p.id} className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">{p.name}</h3>
                  {p.id === 'okx' && (
                    <span className="text-xs font-semibold text-[var(--accent-secondary)]">Priorité V3</span>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-[var(--text-secondary)]">{p.method}</p>
                <p className="mt-2 text-xs text-[var(--text-muted)] leading-relaxed">{p.securityNote}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedProvider(p);
                  setLabel(`${p.name} Read-only`);
                  setFeedback(null);
                }}
                className="w-full min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Plus className="w-4 h-4 text-[var(--accent-secondary)]" />
                <span>Connecter {p.name}</span>
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Connect Modal */}
      {selectedProvider && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 my-auto shadow-xl">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-[var(--accent-secondary)]" />
                <h3 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                  Connecter {selectedProvider.name} (Read-only)
                </h3>
              </div>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setSelectedProvider(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConnect} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Libellé du compte</label>
                <input
                  type="text"
                  required
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">API Key (lecture seule)</label>
                <input
                  type="text"
                  required
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Ex. okx-ro-xxxxxxxx"
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">API Secret (chiffré au repos côté serveur)</label>
                <input
                  type="password"
                  required
                  value={apiSecret}
                  onChange={(e) => setApiSecret(e.target.value)}
                  placeholder="Jamais stocké en clair dans le navigateur"
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
                />
              </div>

              {selectedProvider.supportsPassphrase && (
                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Passphrase API</label>
                  <input
                    type="password"
                    required
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">IP Whitelist (recommandé)</label>
                <input
                  type="text"
                  value={ipWhitelist}
                  onChange={(e) => setIpWhitelist(e.target.value)}
                  placeholder="Optionnel — ex. 203.0.113.10"
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
                />
              </div>

              {user.isDemo && (
                <div>
                  <label className="block text-xs font-medium text-[var(--accent-secondary)] mb-1.5">
                    Solde simulé DEMO (USDT)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={simulatedBalance}
                    onChange={(e) => setSimulatedBalance(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
                  />
                </div>
              )}

              <div className="p-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2">
                <p className="text-xs font-medium text-[var(--text-secondary)]">
                  Permissions détectées sur la clé (test de sécurité EX-02) :
                </p>
                <label className="flex items-center gap-2.5 text-xs text-[var(--text-muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeWithdrawTest}
                    onChange={(e) => setIncludeWithdrawTest(e.target.checked)}
                    className="w-4 h-4 accent-red-500"
                  />
                  <span>Inclure permission Withdraw (doit être refusé)</span>
                </label>
                <label className="flex items-center gap-2.5 text-xs text-[var(--text-muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeTradeTest}
                    onChange={(e) => setIncludeTradeTest(e.target.checked)}
                    className="w-4 h-4 accent-red-500"
                  />
                  <span>Inclure permission Trade (doit être refusé)</span>
                </label>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedProvider(null)}
                  className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-5 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-sm font-semibold text-white"
                >
                  {submitting ? '...' : 'Valider et connecter'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
