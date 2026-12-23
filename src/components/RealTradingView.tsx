import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, Send, ShieldAlert, Square, Trash2 } from 'lucide-react';
import { apiFetch, formatDateTime } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type {
  ExchangeProviderId,
  RealOrder,
  RealTradingSnapshot,
  UserProfile,
} from '../types/domain';

interface RealTradingViewProps {
  user: UserProfile;
}

interface ProviderMeta {
  id: ExchangeProviderId;
  name: string;
  supportsPassphrase: boolean;
}

const SYMBOLS = ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'BNB/USDT', 'XRP/USDT'];

function fmt(value: number, decimals = 2): string {
  return value.toLocaleString('fr-FR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function normalizeRealSnapshot(raw: unknown): RealTradingSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Partial<RealTradingSnapshot>;
  if (!Array.isArray(data.connections) || !Array.isArray(data.orders) || !data.limits || !data.phrases) return null;
  return {
    enabled: Boolean(data.enabled),
    disabledReason: typeof data.disabledReason === 'string' ? data.disabledReason : null,
    subscriptionActive: Boolean(data.subscriptionActive),
    limits: data.limits,
    connections: data.connections,
    mandate: data.mandate ?? null,
    orders: data.orders,
    phrases: data.phrases,
    disclaimer: typeof data.disclaimer === 'string' ? data.disclaimer : '',
  };
}

const SNAPSHOT_ERROR = 'Réponse serveur incomplète pour le trading réel. Redémarrez le serveur puis rechargez la page.';

export const RealTradingView: React.FC<RealTradingViewProps> = ({ user }) => {
  const t = getTranslations(user.language);
  const [snapshot, setSnapshot] = useState<RealTradingSnapshot | null>(null);
  const [providers, setProviders] = useState<ProviderMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Connexion réelle
  const [providerId, setProviderId] = useState<ExchangeProviderId>('binance');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [ipWhitelist, setIpWhitelist] = useState('');
  const [connectPassword, setConnectPassword] = useState('');
  const [acceptRisk, setAcceptRisk] = useState(false);
  const [connectPhrase, setConnectPhrase] = useState('');

  // Mandat
  const [armPassword, setArmPassword] = useState('');
  const [armPhrase, setArmPhrase] = useState('');
  const [autoPassword, setAutoPassword] = useState('');
  const [autoPhrase, setAutoPhrase] = useState('');
  const [maxOrder, setMaxOrder] = useState('25');
  const [maxDaily, setMaxDaily] = useState('50');
  const [maxOrders, setMaxOrders] = useState('3');

  // Ordre réel
  const [connectionId, setConnectionId] = useState('');
  const [symbol, setSymbol] = useState('BTC/USDT');
  const [side, setSide] = useState<'BUY' | 'SELL'>('BUY');
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [amountUsdt, setAmountUsdt] = useState('10');
  const [limitPrice, setLimitPrice] = useState('');
  const [orderPassword, setOrderPassword] = useState('');
  const [orderPhrase, setOrderPhrase] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');

  const newKey = () =>
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `order-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = normalizeRealSnapshot(await apiFetch<unknown>('/api/v1/real'));
      if (!next) throw new Error(SNAPSHOT_ERROR);
      setSnapshot(next);
      setConnectionId((prev) => prev || next.connections.find((c) => c.status === 'CONNECTED')?.id || '');
      setMaxOrder(String(Math.min(next.limits.maxOrderUsdt, 25)));
      setMaxDaily(String(Math.min(next.limits.maxDailyUsdt, 50)));
      setMaxOrders(String(Math.min(next.limits.maxOrdersPerDay, 3)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    setIdempotencyKey(newKey());
    apiFetch<{ providers: ProviderMeta[] }>('/api/v1/exchanges/providers')
      .then((res) => setProviders(res.providers))
      .catch(() => {});
  }, [load]);

  const act = async (fn: () => Promise<{ snapshot?: unknown; message?: string }>, fallback: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fn();
      const next = normalizeRealSnapshot(res.snapshot);
      if (next) {
        setSnapshot(next);
        if (!next.connections.some((c) => c.id === connectionId && c.status === 'CONNECTED')) {
          setConnectionId(next.connections.find((c) => c.status === 'CONNECTED')?.id || '');
        }
      } else {
        await load();
      }
      setMessage(res.message || fallback);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action impossible.');
    } finally {
      setBusy(false);
    }
  };

  const handleConnect = (e: React.FormEvent) => {
    e.preventDefault();
    void act(
      () =>
        apiFetch<{ snapshot: RealTradingSnapshot }>(`/api/v1/real/connections/${providerId}/connect`, {
          method: 'POST',
          body: JSON.stringify({
            label,
            apiKey,
            apiSecret,
            passphrase,
            ipWhitelist,
            requestedPermissions: ['READ', 'TRADE'],
            acceptRisk,
            confirmText: connectPhrase,
            password: connectPassword,
          }),
        }),
      'Connexion réelle ajoutée.'
    ).then(() => {
      setApiKey('');
      setApiSecret('');
      setPassphrase('');
      setConnectPassword('');
      setAcceptRisk(false);
      setConnectPhrase('');
    });
  };

  const handleDisconnect = (id: string) => {
    void act(
      () => apiFetch<{ snapshot: RealTradingSnapshot }>(`/api/v1/real/connections/${id}`, { method: 'DELETE' }),
      'Connexion réelle supprimée.'
    );
  };

  const handleArm = (e: React.FormEvent) => {
    e.preventDefault();
    void act(
      () =>
        apiFetch<{ snapshot: RealTradingSnapshot }>('/api/v1/real/arm', {
          method: 'POST',
          body: JSON.stringify({
            password: armPassword,
            confirmText: armPhrase,
            maxOrderUsdt: Number(maxOrder),
            maxDailyUsdt: Number(maxDaily),
            maxOrdersPerDay: Number(maxOrders),
          }),
        }),
      'Mandat réel armé.'
    ).then(() => {
      setArmPassword('');
      setArmPhrase('');
    });
  };

  const handleArmAuto = (e: React.FormEvent) => {
    e.preventDefault();
    void act(
      () =>
        apiFetch<{ snapshot: RealTradingSnapshot }>('/api/v1/real/arm-auto', {
          method: 'POST',
          body: JSON.stringify({
            password: autoPassword,
            confirmText: autoPhrase,
            maxOrderUsdt: Number(maxOrder),
            maxDailyUsdt: Number(maxDaily),
            maxOrdersPerDay: Number(maxOrders),
          }),
        }),
      'Mandat auto armé : les robots réels peuvent trader dans les plafonds.'
    ).then(() => {
      setAutoPassword('');
      setAutoPhrase('');
    });
  };

  const handleDisarm = () =>
    void act(
      () => apiFetch<{ snapshot: RealTradingSnapshot }>('/api/v1/real/disarm', { method: 'POST', body: '{}' }),
      'Mandat réel désarmé.'
    );

  const handleHalt = () =>
    void act(
      () => apiFetch<{ snapshot: RealTradingSnapshot }>('/api/v1/real/halt', { method: 'POST', body: '{}' }),
      'Arrêt d’urgence exécuté : aucun nouvel ordre réel.'
    );

  const handleOrder = (e: React.FormEvent) => {
    e.preventDefault();
    void act(
      () =>
        apiFetch<{ snapshot: RealTradingSnapshot; order: RealOrder; duplicate?: boolean }>('/api/v1/real/orders', {
          method: 'POST',
          body: JSON.stringify({
            connectionId,
            symbol,
            side,
            type: orderType,
            amountUsdt: Number(amountUsdt),
            limitPrice: orderType === 'LIMIT' ? Number(limitPrice) : undefined,
            password: orderPassword,
            confirmText: orderPhrase,
            idempotencyKey,
          }),
        }),
      'Ordre réel envoyé à l’exchange.'
    ).then(() => {
      setOrderPassword('');
      setOrderPhrase('');
      setIdempotencyKey(newKey());
    });
  };

  const handleCancel = (order: RealOrder) => {
    void act(
      () => apiFetch<{ snapshot: RealTradingSnapshot }>(`/api/v1/real/orders/${order.id}/cancel`, { method: 'POST', body: '{}' }),
      'Ordre réel annulé.'
    );
  };

  const mandate = snapshot?.mandate ?? null;
  const mandateActive = Boolean(mandate?.active && new Date(mandate.expiresAtUtc).getTime() > Date.now());
  const connected = (snapshot?.connections ?? []).filter((c) => c.status === 'CONNECTED');
  const canTrade = Boolean(snapshot?.enabled && !user.isDemo && mandateActive && connected.length > 0);
  const selectedProvider = providers.find((p) => p.id === providerId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)] flex items-center gap-2">
            <ShieldAlert className="w-7 h-7 text-red-500" />
            <span>{t.nav.real}</span>
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Ordres réels manuels via CCXT. Fonction désactivée par défaut, mandat temporaire, plafonds et confirmation mot de passe + phrase.
          </p>
        </div>
        {mandateActive && (
          <button
            type="button"
            disabled={busy}
            onClick={handleHalt}
            className="min-h-[44px] px-4 rounded-[10px] bg-red-600 hover:bg-red-700 text-xs font-semibold text-white inline-flex items-center gap-2 disabled:opacity-50"
          >
            <ShieldAlert className="w-4 h-4" />
            <span>Arrêt d’urgence</span>
          </button>
        )}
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

      {snapshot && !snapshot.enabled && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-500/40 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Trading réel désactivé</p>
            <p>{snapshot.disabledReason || 'Définissez REAL_TRADING_ENABLED=true sur le serveur.'}</p>
            {!user.isDemo && (
              <p className="mt-1">
                Variables utiles : REAL_TRADING_ENABLED=true, REAL_MAX_ORDER_USDT, REAL_MAX_DAILY_USDT, REAL_MAX_ORDERS_PER_DAY, REAL_MANDATE_HOURS.
              </p>
            )}
          </div>
        </div>
      )}

      <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-300 dark:border-red-500/40 flex items-start gap-2 text-xs text-red-800 dark:text-red-200">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <p>{snapshot?.disclaimer || 'Trading réel risqué : vous pouvez perdre votre capital. Utilisez une clé API sans retrait (WITHDRAW).'}</p>
      </div>

      {loading && !snapshot ? (
        <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-muted)]">
          Chargement du trading réel…
        </div>
      ) : snapshot ? (
        <>
          {/* Mandat */}
          <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Mandat de trading réel</h2>
              <span className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold ${mandateActive ? 'text-amber-800 dark:text-amber-300 border-amber-400' : 'text-[var(--text-muted)] border-[var(--border-subtle)]'}`}>
                {mandateActive ? 'ARMÉ' : 'DÉSARMÉ'}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-[var(--text-secondary)]">
              <span>Serveur : <strong>{snapshot.limits.maxOrderUsdt} USDT/ordre</strong></span>
              <span>Serveur : <strong>{snapshot.limits.maxDailyUsdt} USDT/jour</strong></span>
              <span>Serveur : <strong>{snapshot.limits.maxOrdersPerDay} ordres/jour</strong></span>
              <span>Durée mandat : <strong>{snapshot.limits.mandateHours} h</strong></span>
            </div>
            {mandate && (
              <p className="text-xs text-[var(--text-secondary)]">
                {mandateActive
                  ? `Actif jusqu’au ${formatDateTime(mandate.expiresAtUtc, user.timezone)} · plafond ${mandate.maxOrderUsdt} USDT/ordre, ${mandate.maxDailyUsdt} USDT/jour, ${mandate.maxOrdersPerDay} ordres/jour.`
                  : `Dernier mandat clôturé${mandate.revokeReason ? ` (${mandate.revokeReason})` : ''}.`}
              </p>
            )}
            {!mandateActive && snapshot.enabled ? (
              <form onSubmit={handleArm} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <label className="block space-y-1">
                  <span className="text-[var(--text-secondary)] font-medium">Plafond par ordre (USDT)</span>
                  <input type="number" min="1" max={snapshot.limits.maxOrderUsdt} step="1" value={maxOrder} onChange={(e) => setMaxOrder(e.target.value)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                </label>
                <label className="block space-y-1">
                  <span className="text-[var(--text-secondary)] font-medium">Plafond par jour (USDT)</span>
                  <input type="number" min="1" max={snapshot.limits.maxDailyUsdt} step="1" value={maxDaily} onChange={(e) => setMaxDaily(e.target.value)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                </label>
                <label className="block space-y-1">
                  <span className="text-[var(--text-secondary)] font-medium">Ordres maximum par jour</span>
                  <input type="number" min="1" max={snapshot.limits.maxOrdersPerDay} step="1" value={maxOrders} onChange={(e) => setMaxOrders(e.target.value)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                </label>
                <label className="block space-y-1">
                  <span className="text-[var(--text-secondary)] font-medium">Mot de passe du compte</span>
                  <input type="password" required value={armPassword} onChange={(e) => setArmPassword(e.target.value)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                </label>
                <label className="block space-y-1 sm:col-span-2">
                  <span className="text-[var(--text-secondary)] font-medium">Phrase : {snapshot.phrases.arm}</span>
                  <input type="text" required value={armPhrase} onChange={(e) => setArmPhrase(e.target.value)} placeholder={snapshot.phrases.arm} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                </label>
                <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap gap-2">
                  <button type="submit" disabled={busy || connected.length === 0} className="min-h-[44px] px-4 rounded-[10px] bg-amber-600 hover:bg-amber-700 text-xs font-semibold text-white disabled:opacity-50">
                    Armer le mandat réel ({snapshot.limits.mandateHours} h)
                  </button>
                  {connected.length === 0 && <span className="text-[11px] text-[var(--text-muted)] self-center">Connectez d’abord une clé réelle ci-dessous.</span>}
                </div>
              </form>
            ) : mandateActive ? (
              <button type="button" disabled={busy} onClick={handleDisarm} className="min-h-[40px] px-4 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-semibold text-[var(--text-primary)] disabled:opacity-50">
                Désarmer le mandat
              </button>
            ) : null}

            {snapshot.enabled && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-300 dark:border-red-500/40 space-y-2 text-xs">
                <p className="font-semibold text-red-800 dark:text-red-300">
                  Robots automatiques — ordres réels sans confirmation
                </p>
                <p className="text-[11px] text-red-800 dark:text-red-300">
                  {mandateActive && mandate?.autoAllowed
                    ? 'Mandat auto actif : les robots réels peuvent passer des ordres automatiquement dans les plafonds ci-dessus.'
                    : 'Armez le mandat auto pour laisser les robots passer des ordres réels automatiquement (mêmes plafonds, clé sans retrait, arrêt d’urgence disponible dans l’onglet Robots).'}
                </p>
                {!(mandateActive && mandate?.autoAllowed) && (
                  <form onSubmit={handleArmAuto} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[var(--text-secondary)] font-medium">Mot de passe du compte</span>
                      <input type="password" required value={autoPassword} onChange={(e) => setAutoPassword(e.target.value)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                    </label>
                    <label className="block space-y-1 sm:col-span-2">
                      <span className="text-[var(--text-secondary)] font-medium">Phrase : {snapshot.phrases.auto}</span>
                      <input type="text" required value={autoPhrase} onChange={(e) => setAutoPhrase(e.target.value)} placeholder={snapshot.phrases.auto} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                    </label>
                    <div className="sm:col-span-3">
                      <button type="submit" disabled={busy || connected.length === 0} className="min-h-[44px] px-4 rounded-[10px] bg-red-600 hover:bg-red-700 text-xs font-semibold text-white disabled:opacity-50">
                        Armer le mandat auto ({snapshot.limits.mandateHours} h)
                      </button>
                      {connected.length === 0 && <span className="ml-2 text-[11px] text-[var(--text-muted)]">Connectez d’abord une clé réelle ci-dessous.</span>}
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>

          {/* Connexions réelles */}
          <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Connexions réelles ({snapshot.connections.length})</h2>
            {snapshot.connections.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Aucune connexion réelle. Ajoutez une clé API avec lecture + TRADE, sans WITHDRAW.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Exchange</th>
                      <th className="py-2 pr-3">Compte</th>
                      <th className="py-2 pr-3">Statut</th>
                      <th className="py-2 pr-3">Solde USDT/USDC</th>
                      <th className="py-2 pr-3">Validée</th>
                      <th className="py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.connections.map((conn) => (
                      <tr key={conn.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <td className="py-2 pr-3 text-[var(--text-primary)]">{conn.providerName} <span className="text-[10px] text-[var(--text-muted)]">({conn.label})</span></td>
                        <td className="py-2 pr-3 font-mono">{conn.maskedAccount}</td>
                        <td className="py-2 pr-3">
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${conn.status === 'CONNECTED' ? 'text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-500/40' : 'text-red-700 dark:text-red-400 border-red-300 dark:border-red-500/40'}`}>
                            {conn.status}
                          </span>
                          {conn.errorMessage && <span className="block text-[10px] text-red-600 dark:text-red-400">{conn.errorMessage}</span>}
                        </td>
                        <td className="py-2 pr-3 font-mono">{conn.lastBalanceUsdt !== null ? fmt(conn.lastBalanceUsdt) : '—'}</td>
                        <td className="py-2 pr-3 font-mono whitespace-nowrap">{conn.lastValidatedAtUtc ? formatDateTime(conn.lastValidatedAtUtc, user.timezone) : '—'}</td>
                        <td className="py-2">
                          <button type="button" disabled={busy} onClick={() => handleDisconnect(conn.id)} className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[11px] text-red-700 dark:text-red-400 inline-flex items-center gap-1 disabled:opacity-50">
                            <Trash2 className="w-3 h-3" />
                            <span>Supprimer</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {snapshot.enabled && user.emailVerified && (
              <form onSubmit={handleConnect} className="border-t border-[var(--border-subtle)] pt-4 space-y-3 text-xs">
                <h3 className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5"><KeyRound className="w-4 h-4" /><span>Ajouter une clé réelle (lecture + TRADE, sans WITHDRAW)</span></h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Exchange</span>
                    <select value={providerId} onChange={(e) => setProviderId(e.target.value as ExchangeProviderId)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]">
                      {(providers.length > 0 ? providers : [{ id: 'binance' as ExchangeProviderId, name: 'Binance', supportsPassphrase: false }]).map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Libellé</span>
                    <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Compte principal" className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Clé API</span>
                    <input type="password" required value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Secret API</span>
                    <input type="password" required value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} autoComplete="off" className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                  </label>
                  {selectedProvider?.supportsPassphrase && (
                    <label className="block space-y-1">
                      <span className="text-[var(--text-secondary)] font-medium">Passphrase</span>
                      <input type="password" required value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="off" className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                    </label>
                  )}
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">IP autorisées (facultatif)</span>
                    <input type="text" value={ipWhitelist} onChange={(e) => setIpWhitelist(e.target.value)} placeholder="IP whitelist côté exchange" className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Mot de passe du compte</span>
                    <input type="password" required value={connectPassword} onChange={(e) => setConnectPassword(e.target.value)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                  </label>
                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-[var(--text-secondary)] font-medium">Phrase : {snapshot.phrases.connect}</span>
                    <input type="text" required value={connectPhrase} onChange={(e) => setConnectPhrase(e.target.value)} placeholder={snapshot.phrases.connect} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                  </label>
                </div>
                <label className="flex items-start gap-2 text-[11px] text-[var(--text-secondary)]">
                  <input type="checkbox" checked={acceptRisk} onChange={(e) => setAcceptRisk(e.target.checked)} className="mt-0.5" />
                  <span>Je confirme que cette clé API est configurée avec lecture + trading uniquement, sans droit de retrait (WITHDRAW), et que le trading réel peut entraîner une perte de capital.</span>
                </label>
                <button type="submit" disabled={busy || !acceptRisk} className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-semibold text-[var(--text-primary)] disabled:opacity-50">
                  Connecter la clé réelle
                </button>
              </form>
            )}
          </div>

          {/* Nouvel ordre réel */}
          <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Nouvel ordre réel (manuel)</h2>
            {!canTrade ? (
              <p className="text-xs text-[var(--text-muted)]">
                {!snapshot.enabled
                  ? 'Trading réel désactivé sur le serveur.'
                  : !mandateActive
                    ? 'Armez le mandat réel pour envoyer un ordre.'
                    : 'Connectez une clé réelle valide pour envoyer un ordre.'}
              </p>
            ) : (
              <form onSubmit={handleOrder} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <label className="block space-y-1">
                  <span className="text-[var(--text-secondary)] font-medium">Connexion</span>
                  <select value={connectionId} onChange={(e) => setConnectionId(e.target.value)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]">
                    {connected.map((c) => (
                      <option key={c.id} value={c.id}>{c.providerName} ({c.maskedAccount})</option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[var(--text-secondary)] font-medium">Marché</span>
                  <select value={symbol} onChange={(e) => setSymbol(e.target.value)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]">
                    {SYMBOLS.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[var(--text-secondary)] font-medium">Sens</span>
                  <select value={side} onChange={(e) => setSide(e.target.value as 'BUY' | 'SELL')} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]">
                    <option value="BUY">Acheter (BUY)</option>
                    <option value="SELL">Vendre (SELL)</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[var(--text-secondary)] font-medium">Type</span>
                  <select value={orderType} onChange={(e) => setOrderType(e.target.value as 'MARKET' | 'LIMIT')} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]">
                    <option value="MARKET">Au marché (MARKET)</option>
                    <option value="LIMIT">Limite (LIMIT)</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[var(--text-secondary)] font-medium">Montant (USDT) — max {Math.min(snapshot.limits.maxOrderUsdt, mandate?.maxOrderUsdt ?? snapshot.limits.maxOrderUsdt)}</span>
                  <input type="number" min="1" step="1" required value={amountUsdt} onChange={(e) => setAmountUsdt(e.target.value)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                </label>
                {orderType === 'LIMIT' && (
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)] font-medium">Prix limite</span>
                    <input type="number" min="0" step="any" required value={limitPrice} onChange={(e) => setLimitPrice(e.target.value)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                  </label>
                )}
                <label className="block space-y-1">
                  <span className="text-[var(--text-secondary)] font-medium">Mot de passe du compte</span>
                  <input type="password" required value={orderPassword} onChange={(e) => setOrderPassword(e.target.value)} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                </label>
                <label className="block space-y-1">
                  <span className="text-[var(--text-secondary)] font-medium">Phrase : {snapshot.phrases.order}</span>
                  <input type="text" required value={orderPhrase} onChange={(e) => setOrderPhrase(e.target.value)} placeholder={snapshot.phrases.order} className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]" />
                </label>
                <div className="sm:col-span-2 lg:col-span-4 flex items-center gap-3">
                  <button type="submit" disabled={busy} className="min-h-[44px] px-4 rounded-[10px] bg-red-600 hover:bg-red-700 text-xs font-semibold text-white inline-flex items-center gap-2 disabled:opacity-50">
                    <Send className="w-4 h-4" />
                    <span>Envoyer l’ordre réel</span>
                  </button>
                  <span className="text-[10px] font-mono text-[var(--text-muted)]">clé anti-doublon : {idempotencyKey.slice(0, 8)}…</span>
                </div>
              </form>
            )}
          </div>

          {/* Ordres réels */}
          <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">Ordres réels ({snapshot.orders.length})</h2>
            {snapshot.orders.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Aucun ordre réel. Chaque ordre envoyé est journalisé ici et dans l’audit.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Exchange</th>
                      <th className="py-2 pr-3">Marché</th>
                      <th className="py-2 pr-3">Sens / Type</th>
                      <th className="py-2 pr-3">Montant</th>
                      <th className="py-2 pr-3">Quantité</th>
                      <th className="py-2 pr-3">Prix moyen</th>
                      <th className="py-2 pr-3">Statut</th>
                      <th className="py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.orders.map((order) => (
                      <tr key={order.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <td className="py-2 pr-3 font-mono whitespace-nowrap">{formatDateTime(order.createdAtUtc, user.timezone)}</td>
                        <td className="py-2 pr-3">{order.provider}</td>
                        <td className="py-2 pr-3 font-mono">{order.symbol}</td>
                        <td className="py-2 pr-3">
                          <span className={order.side === 'BUY' ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-red-700 dark:text-red-400 font-semibold'}>{order.side}</span>
                          <span className="text-[var(--text-muted)]"> · {order.type}{order.limitPrice !== null ? ` @ ${fmt(order.limitPrice)}` : ''}</span>
                        </td>
                        <td className="py-2 pr-3 font-mono">{fmt(order.amountUsdt)} USDT</td>
                        <td className="py-2 pr-3 font-mono">{order.baseQuantity > 0 ? order.baseQuantity : '—'}</td>
                        <td className="py-2 pr-3 font-mono">{order.averagePrice !== null ? fmt(order.averagePrice) : '—'}</td>
                        <td className="py-2 pr-3">
                          <span className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${order.status === 'FILLED' ? 'text-emerald-700 dark:text-emerald-400 border-emerald-300 dark:border-emerald-500/40' : ['FAILED', 'REJECTED'].includes(order.status) ? 'text-red-700 dark:text-red-400 border-red-300 dark:border-red-500/40' : 'text-[var(--text-primary)] border-[var(--border-subtle)]'}`}>
                            {order.status}
                          </span>
                          {order.errorMessage && <span className="block text-[10px] text-red-600 dark:text-red-400">{order.errorMessage}</span>}
                        </td>
                        <td className="py-2">
                          {['SUBMITTED', 'PARTIALLY_FILLED'].includes(order.status) && order.exchangeOrderId && (
                            <button type="button" disabled={busy} onClick={() => handleCancel(order)} className="min-h-[36px] px-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[11px] text-[var(--text-primary)] inline-flex items-center gap-1 disabled:opacity-50">
                              <Square className="w-3 h-3" />
                              <span>Annuler</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}

      <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-start gap-2 text-xs text-[var(--text-secondary)]">
        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
        <p>
          Aucun robot ni placement automatique n’envoie d’ordre réel. Chaque ordre réel exige un mandat armé, un mot de passe, la phrase de confirmation et respecte vos plafonds. Les clés sont chiffrées côté serveur (AES-256-GCM) et jamais renvoyées au navigateur.
        </p>
      </div>
    </div>
  );
};
