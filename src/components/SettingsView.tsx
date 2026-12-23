import React, { useEffect, useState } from 'react';
import { CheckCircle2, CreditCard, Download, Key, LogOut, Moon, RefreshCw, Shield, Sun, Trash2 } from 'lucide-react';
import { apiFetch, downloadTextFile, formatDateTime, setAuthToken } from '../lib/api';
import { getTranslations, SUPPORTED_LANGUAGES, type ThemeMode } from '../lib/i18n';
import type {
  AuditEvent,
  LanguageCode,
  PaidPlanId,
  ReferenceCurrency,
  ScanFrequency,
  SessionInfo,
  SubscriptionPaymentStatus,
  SubscriptionView,
  UserProfile,
} from '../types/domain';

interface SettingsViewProps {
  user: UserProfile;
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  auditEvents: AuditEvent[];
  onUpdated: (user: UserProfile) => void;
  onLoggedOut: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  theme,
  onThemeChange,
  auditEvents,
  onUpdated,
  onLoggedOut,
}) => {
  const t = getTranslations(user.language);

  const [displayName, setDisplayName] = useState(user.displayName);
  const [country, setCountry] = useState(user.country);
  const [kycVerified, setKycVerified] = useState(user.kycVerified);
  const [referenceCurrency, setReferenceCurrency] = useState<ReferenceCurrency>(user.referenceCurrency);
  const [initialCapital, setInitialCapital] = useState(String(user.initialCapital));
  const [targetCapital, setTargetCapital] = useState(String(user.targetCapital));
  const [timezone, setTimezone] = useState(user.timezone);
  const [scanFrequency, setScanFrequency] = useState<ScanFrequency>(user.scanFrequency);
  const [language, setLanguage] = useState<LanguageCode>(user.language);
  const [telegramHandle, setTelegramHandle] = useState(user.telegramHandle);
  const [telegramEnabled, setTelegramEnabled] = useState(user.telegramEnabled);

  const [billing, setBilling] = useState<SubscriptionView | null>(null);
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingError, setBillingError] = useState<string | null>(null);
  const [billingNotice, setBillingNotice] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const flag = new URLSearchParams(window.location.search).get('billing');
    if (flag === 'success') return 'Paiement revenu de NOWPayments. La confirmation peut prendre quelques secondes ; cliquez sur Actualiser si le statut n’est pas encore à jour.';
    if (flag === 'cancel') return 'Paiement annulé. Aucun montant n’a été débité.';
    return null;
  });

  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [securityStatus, setSecurityStatus] = useState<{
    persistentSessionSecret: boolean;
    persistentEnvelopeKey: boolean;
    mailProvider: string;
    mailConfigured: boolean;
    storageDriver: string;
  } | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; currentTestCode: string } | null>(null);
  const [mfaCodeInput, setMfaCodeInput] = useState('');
  const [mfaPasswordInput, setMfaPasswordInput] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [mfaBackupCodes, setMfaBackupCodes] = useState<string[]>([]);
  const [emailChangePassword, setEmailChangePassword] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [emailChangeRequest, setEmailChangeRequest] = useState<{
    requestId: string;
    expiresAtUtc: string;
    previewCurrentCode?: string;
    previewNewCode?: string;
  } | null>(null);
  const [currentAddressCode, setCurrentAddressCode] = useState('');
  const [newAddressCode, setNewAddressCode] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'error' | 'success'; msg: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setLanguage(user.language);
  }, [user.language]);

  const loadSessions = async () => {
    const res = await apiFetch<{ sessions: SessionInfo[] }>('/api/v1/auth/sessions');
    setSessions(res.sessions);
  };

  const loadBilling = async () => {
    try {
      const res = await apiFetch<SubscriptionView>('/api/v1/billing');
      setBilling(res);
      setBillingError(null);
    } catch (err) {
      setBillingError(err instanceof Error ? err.message : 'Chargement de l’abonnement impossible.');
    }
  };

  const handleSubscribe = async (plan: PaidPlanId) => {
    setBillingBusy(true);
    setBillingError(null);
    try {
      const res = await apiFetch<{ invoiceUrl?: string }>('/api/v1/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ plan }),
      });
      if (res.invoiceUrl) {
        window.location.assign(res.invoiceUrl);
        return;
      }
      setBillingError('Lien de paiement absent dans la réponse.');
    } catch (err) {
      setBillingError(err instanceof Error ? err.message : 'Création de la facture impossible.');
    } finally {
      setBillingBusy(false);
    }
  };

  useEffect(() => {
    loadBilling().catch(() => {});
    loadSessions().catch(() => {});
    apiFetch<{ securityStatus?: typeof securityStatus }>('/api/v1/auth/me')
      .then((res) => {
        if (res.securityStatus) setSecurityStatus(res.securityStatus);
      })
      .catch(() => {});
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/v1/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          country,
          kycVerified,
          referenceCurrency,
          initialCapital: Number(initialCapital),
          targetCapital: Number(targetCapital),
          timezone,
          scanFrequency,
          language,
          telegramHandle,
          telegramEnabled,
        }),
      });
      onUpdated(res.user);
      setFeedback({
        type: 'success',
        msg: 'Paramètres enregistrés. Les modifications de capital créent un événement d’audit.',
      });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Erreur de sauvegarde' });
    } finally {
      setSaving(false);
    }
  };

  const handleRequestEmailChange = async () => {
    setFeedback(null);
    setEmailBusy(true);
    try {
      const res = await apiFetch<{
        requestId: string;
        expiresAtUtc: string;
        previewCurrentCode?: string;
        previewNewCode?: string;
      }>('/api/v1/auth/email/change-request', {
        method: 'POST',
        body: JSON.stringify({ password: emailChangePassword, newEmail }),
      });
      setEmailChangeRequest(res);
      setFeedback({
        type: 'success',
        msg: `Deux codes envoyés (adresse actuelle et ${newEmail}). Les deux sont requis, valables 30 minutes.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Demande impossible' });
    } finally {
      setEmailBusy(false);
    }
  };

  const handleConfirmEmailChange = async () => {
    if (!emailChangeRequest) return;
    setFeedback(null);
    setEmailBusy(true);
    try {
      const res = await apiFetch<{ email: string }>('/api/v1/auth/email/change-confirm', {
        method: 'POST',
        body: JSON.stringify({
          requestId: emailChangeRequest.requestId,
          currentCode: currentAddressCode,
          newCode: newAddressCode,
        }),
      });
      onUpdated({ ...user, email: res.email, emailVerified: true });
      setEmailChangeRequest(null);
      setNewEmail('');
      setEmailChangePassword('');
      setCurrentAddressCode('');
      setNewAddressCode('');
      setFeedback({
        type: 'success',
        msg: 'Adresse e-mail mise à jour. Vos autres sessions ont été déconnectées.',
      });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Confirmation impossible' });
    } finally {
      setEmailBusy(false);
    }
  };

  const handleSetupMfa = async () => {
    const res = await apiFetch<{ secret: string; currentTestCode: string }>('/api/v1/auth/mfa/setup', {
      method: 'POST',
    });
    setMfaSetup(res);
  };

  const handleEnableMfa = async () => {
    setFeedback(null);
    try {
      const res = await apiFetch<{ user: UserProfile; backupCodes?: string[] }>('/api/v1/auth/mfa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: mfaCodeInput }),
      });
      setMfaSetup(null);
      setMfaCodeInput('');
      setMfaBackupCodes(Array.isArray(res.backupCodes) ? res.backupCodes : []);
      onUpdated(res.user);
      setFeedback({ type: 'success', msg: 'MFA TOTP activée. Conservez vos codes de secours.' });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Code TOTP invalide' });
    }
  };

  const handleTelegramSetup = async () => {
    setTelegramBusy(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/v1/settings/telegram', {
        method: 'POST',
        body: JSON.stringify({ chatId: telegramChatId, enabled: true }),
      });
      onUpdated(res.user);
      const test = await apiFetch<{ ok: boolean }>('/api/v1/settings/telegram/test', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setFeedback({
        type: 'success',
        msg: test.ok
          ? 'chat_id enregistré (chiffré) et message de test envoyé.'
          : 'chat_id enregistré, mais le message de test a échoué.',
      });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Enregistrement Telegram impossible.' });
    } finally {
      setTelegramBusy(false);
    }
  };

  const handleDisableMfa = async () => {
    setFeedback(null);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/v1/auth/mfa/disable', {
        method: 'POST',
        body: JSON.stringify({ password: mfaPasswordInput }),
      });
      setMfaPasswordInput('');
      setMfaBackupCodes([]);
      onUpdated(res.user);
      setFeedback({ type: 'success', msg: 'MFA TOTP désactivée.' });
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Mot de passe requis.' });
    }
  };

  const handleRevokeSession = async (id: string) => {
    await apiFetch(`/api/v1/auth/sessions/${id}`, { method: 'DELETE' });
    await loadSessions();
  };

  const handleRevokeAllSessions = async () => {
    try {
      const res = await apiFetch<{ revoked: number }>('/api/v1/auth/sessions/revoke-all', { method: 'POST' });
      setFeedback({
        type: 'success',
        msg: res.revoked > 0 ? `${res.revoked} autre(s) session(s) révoquée(s).` : 'Aucune autre session active.',
      });
      await loadSessions();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Révocation impossible.' });
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setFeedback({ type: 'success', msg: 'Mot de passe mis à jour. Les autres sessions ont été révoquées.' });
      await loadSessions();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Modification impossible' });
    }
  };

  const handleExportAll = async () => {
    const json = await apiFetch<string>('/api/v1/user/export.json');
    downloadTextFile(
      'usdt-growth-agent-export.json',
      typeof json === 'string' ? json : JSON.stringify(json, null, 2),
      'application/json'
    );
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/v1/auth/delete-account', {
        method: 'POST',
        body: JSON.stringify({ password: deletePassword, confirmationText: deleteConfirmText }),
      });
      setAuthToken(null);
      onLoggedOut();
    } catch (err) {
      setFeedback({ type: 'error', msg: err instanceof Error ? err.message : 'Suppression refusée' });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">{t.settings.title}</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{t.settings.subtitle}</p>
        </div>
        <button
          type="button"
          onClick={handleExportAll}
          className="self-start sm:self-auto min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-2 transition-colors"
        >
          <Download className="w-4 h-4 text-[var(--accent-secondary)]" />
          <span>{t.settings.exportJson}</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-xs sm:text-sm ${
            feedback.type === 'error'
              ? 'bg-red-50 dark:bg-red-950/50 border-red-300 dark:border-red-500/40 text-red-800 dark:text-red-200'
              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-500/40 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* Abonnement mensuel */}
      <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[var(--accent-secondary)]" />
              <span>Abonnement Free / Pro / VIP</span>
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Free : simulation, 2 exchanges, 5 scans et 10 backtests par jour. Pro et VIP ouvrent le trading réel, les robots réels, les wallets en garde, l’IA et les news personnalisées. La consultation, la simulation et la sortie des fonds restent accessibles.
            </p>
          </div>
          {billing && (
            <span
              className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${
                billing.status === 'ACTIVE'
                  ? 'text-[var(--status-confirmed)] border-[var(--status-confirmed)]'
                  : billing.status === 'EXPIRED'
                    ? 'text-[var(--status-pending)] border-[var(--status-pending)]'
                    : 'text-[var(--text-muted)] border-[var(--border-subtle)]'
              }`}
            >
                            {billing.plan} · {billing.status === 'ACTIVE' ? 'ACTIF' : billing.status === 'EXPIRED' ? 'EXPIRÉ' : 'FREE'} 
            </span>
          )}
        </div>

        {billingNotice && (
          <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-secondary)]">
            {billingNotice}
          </div>
        )}
        {billingError && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-500/40 text-xs text-red-800 dark:text-red-200">
            {billingError}
          </div>
        )}

        {billing ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <p className="text-[var(--text-muted)]">Plan actuel</p>
                <p className="mt-1 font-semibold text-[var(--text-primary)]">
                  {billing.plan === 'FREE' ? 'Free (0 USD)' : `${billing.plan} · ${billing.priceUsd} USD / ${billing.periodDays} jours`}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <p className="text-[var(--text-muted)]">Fin de période</p>
                <p className="mt-1 font-semibold text-[var(--text-primary)]">
                  {billing.currentPeriodEndUtc ? formatDateTime(billing.currentPeriodEndUtc, user.timezone) : '—'}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <p className="text-[var(--text-muted)]">Jours restants</p>
                <p className="mt-1 font-semibold text-[var(--text-primary)]">{billing.active ? billing.daysRemaining : 0}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <p className="font-semibold text-[var(--text-primary)]">Free · 0 USD</p>
                <p className="mt-1 text-[var(--text-muted)]">2 exchanges · 2 robots simulation · 5 scans/j · 10 backtests/j · news crypto · IA locale</p>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <p className="font-semibold text-[var(--text-primary)]">Pro · {billing.plans.find((p) => p.plan === 'PRO')?.priceUsd ?? 19} USD / {billing.periodDays} j</p>
                <p className="mt-1 text-[var(--text-muted)]">5 exchanges · 3 robots sim + 1 réel · 1 wallet en garde · 20 scans/j · 20 backtests/j · 4 IA/j · 3 news/j</p>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <p className="font-semibold text-[var(--text-primary)]">VIP · {billing.plans.find((p) => p.plan === 'VIP')?.priceUsd ?? 59} USD / {billing.periodDays} j</p>
                <p className="mt-1 text-[var(--text-muted)]">10 exchanges · 10 robots sim + 5 réels · 3 wallets dont EVM · 50 scans/j · 100 backtests/j · 12 IA/j · 12 news/j</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {billing.plans.map((offer) => (
                <button
                  key={offer.plan}
                  type="button"
                  onClick={() => handleSubscribe(offer.plan)}
                  disabled={billingBusy || !billing.billingConfigured || user.isDemo}
                  className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>
                    {billingBusy
                      ? 'Redirection…'
                      : billing.plan === offer.plan && billing.active
                        ? `Renouveler ${offer.label} · ${offer.priceUsd} USD`
                        : `Payer ${offer.label} · ${offer.priceUsd} USD`}
                  </span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => loadBilling()}
                disabled={billingBusy}
                className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Actualiser</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-[var(--text-secondary)]">
              <p>Scans aujourd’hui : {billing.usage.scansUsed}/{billing.limits.scansPerDay}</p>
              <p>Backtests aujourd’hui : {billing.usage.backtestsUsed}/{billing.limits.backtestsPerDay}</p>
              <p>News aujourd’hui : {billing.usage.newsUsed}/{billing.limits.newsSearchesPerDay}</p>
              <p>IA aujourd’hui : {billing.usage.aiUsed}/{billing.limits.aiQuestionsPerDay}</p>
            </div>

            {!billing.billingConfigured && (
              <p className="text-xs text-[var(--status-pending)]">
                Paiement indisponible : NOWPayments n’est pas encore configuré (NOWPAYMENTS_API_KEY et NOWPAYMENTS_IPN_SECRET).
              </p>
            )}
            {user.isDemo && (
              <p className="text-xs text-[var(--text-muted)]">Compte DEMO : l’abonnement est réservé aux comptes réels vérifiés.</p>
            )}

            {billing.payments.length > 0 && (
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-[var(--text-primary)]">Paiements récents</p>
                <div className="divide-y divide-[var(--border-subtle)]">
                  {billing.payments.map((p) => {
                    const labels: Record<SubscriptionPaymentStatus, string> = {
                      PENDING: 'En attente',
                      FINISHED: 'Payé',
                      PARTIALLY_PAID: 'Montant partiel',
                      FAILED: 'Échoué',
                      REFUNDED: 'Remboursé',
                      EXPIRED: 'Expiré',
                      INVOICE_FAILED: 'Facture échouée',
                      MISMATCH: 'À vérifier',
                    };
                    return (
                      <div key={p.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[var(--text-secondary)]">
                          <span>{formatDateTime(p.createdAtUtc, user.timezone)}</span>
                          <span> · {p.amountUsd} USD · {p.periodDays} j</span>
                          {p.creditedUntilUtc && (
                            <span className="text-[var(--text-muted)]"> · actif jusqu’au {p.creditedUntilUtc.slice(0, 10)}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[var(--text-muted)]">{labels[p.status] ?? p.status}</span>
                          {p.status === 'PENDING' && p.invoiceUrl && (
                            <a
                              href={p.invoiceUrl}
                              className="text-[var(--accent-secondary)] underline"
                            >
                              Ouvrir la facture
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-[var(--text-muted)]">{billingError ? '' : 'Chargement…'}</p>
        )}
      </div>

      {/* Profile, Language, Theme & Preferences Form */}
      <form
        onSubmit={handleSaveSettings}
        className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
      >
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Nom affiché</label>
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Pays d’éligibilité (ISO / UNKNOWN)</label>
          <select
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
          >
            <option value="BJ">Bénin (BJ)</option>
            <option value="FR">France (FR)</option>
            <option value="CI">Côte d&apos;Ivoire (CI)</option>
            <option value="SN">Sénégal (SN)</option>
            <option value="US">États-Unis (US)</option>
            <option value="UNKNOWN">UNKNOWN</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Devise de référence</label>
          <select
            value={referenceCurrency}
            onChange={(e) => setReferenceCurrency(e.target.value as ReferenceCurrency)}
            className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
          >
            <option value="USDT">USDT</option>
            <option value="USD">USD</option>
            <option value="EUR">EUR</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Capital initial (USDT)</label>
          <input
            type="number"
            step="0.01"
            min="0.01"
            value={initialCapital}
            onChange={(e) => setInitialCapital(e.target.value)}
            className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Objectif (USDT)</label>
          <input
            type="number"
            step="0.01"
            min="0.02"
            value={targetCapital}
            onChange={(e) => setTargetCapital(e.target.value)}
            className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t.settings.languageField}</label>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as LanguageCode)}
            className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.nativeName} ({l.name})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Fuseau horaire & Fréquence</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="flex-1 min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
            />
            <select
              value={scanFrequency}
              onChange={(e) => setScanFrequency(e.target.value as ScanFrequency)}
              className="w-28 min-h-[44px] px-2 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
            >
              <option value="DAILY">Quotidien</option>
              <option value="EVERY_12H">12h</option>
              <option value="EVERY_6H">6h</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">{t.settings.themeField}</label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onThemeChange('light')}
              className={`min-h-[44px] px-3 rounded-[10px] border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                theme === 'light'
                  ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-white'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              <Sun className="w-4 h-4" />
              <span>{t.themeLight}</span>
            </button>
            <button
              type="button"
              onClick={() => onThemeChange('dark')}
              className={`min-h-[44px] px-3 rounded-[10px] border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                theme === 'dark'
                  ? 'bg-[var(--accent-primary)] border-[var(--accent-primary)] text-white'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              <Moon className="w-4 h-4" />
              <span>{t.themeDark}</span>
            </button>
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Telegram (@handle)</label>
          <input
            type="text"
            value={telegramHandle}
            onChange={(e) => setTelegramHandle(e.target.value)}
            placeholder="@mon_handle"
            className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">chat_id Telegram</label>
          <div className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
              placeholder="123456789"
              className="flex-1 min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)]"
            />
            <button
              type="button"
              onClick={handleTelegramSetup}
              disabled={telegramBusy || !/^-?\d{5,20}$/.test(telegramChatId.trim())}
              className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] disabled:opacity-60 shrink-0"
            >
              Enregistrer et tester
            </button>
          </div>
          <p className="text-[11px] text-[var(--text-muted)] mt-1">
            Obtenez-le via @userinfobot. Stocké chiffré, jamais renvoyé en clair.
          </p>
        </div>

        <div className="md:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[var(--border-subtle)]">
          <div className="flex flex-wrap gap-5">
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={kycVerified}
                onChange={(e) => setKycVerified(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent-primary)]"
              />
              <span>KYC 1+ vérifié</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={telegramEnabled}
                onChange={(e) => setTelegramEnabled(e.target.checked)}
                className="w-4 h-4 accent-[var(--accent-secondary)]"
              />
              <span>Alertes Telegram</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-6 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-sm font-semibold text-white inline-flex items-center gap-2 transition-colors"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{saving ? '...' : t.settings.saveBtn}</span>
          </button>
        </div>
      </form>

      {/* MFA & Sessions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Key className="w-4 h-4 text-[var(--accent-secondary)]" />
              <span>{t.settings.mfaTitle}</span>
            </h2>
            <span className={user.mfaEnabled ? 'text-xs text-[var(--status-confirmed)] font-semibold' : 'text-xs text-[var(--status-pending)] font-semibold'}>
              {user.mfaEnabled ? 'ACTIVE' : 'INACTIVE'}
            </span>
          </div>

          {user.mfaEnabled ? (
            <div className="space-y-2">
              <input
                type="password"
                value={mfaPasswordInput}
                onChange={(e) => setMfaPasswordInput(e.target.value)}
                placeholder="Mot de passe pour désactiver"
                autoComplete="current-password"
                className="w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
              <button
                type="button"
                onClick={handleDisableMfa}
                disabled={mfaPasswordInput.length === 0}
                className="min-h-[44px] px-4 rounded-[10px] bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-500/40 text-xs font-medium text-red-800 dark:text-red-200 disabled:opacity-60"
              >
                Désactiver MFA TOTP
              </button>
            </div>
          ) : mfaSetup ? (
            <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-3 text-xs">
              <p className="text-[var(--text-secondary)]">
                Clé TOTP (Base32) : <strong className="font-mono text-[var(--accent-secondary)]">{mfaSetup.secret}</strong>
              </p>
              <p className="text-[var(--text-muted)]">
                Code TOTP actuel : <span className="font-mono text-[var(--text-primary)]">{mfaSetup.currentTestCode}</span>
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={mfaCodeInput}
                  onChange={(e) => setMfaCodeInput(e.target.value)}
                  placeholder="Code 6 chiffres"
                  className="flex-1 min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] font-mono text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={handleEnableMfa}
                  className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-secondary)] text-[var(--accent-secondary-contrast)] font-semibold"
                >
                  Activer
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleSetupMfa}
              className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)]"
            >
              Configurer MFA TOTP
            </button>
          )}

          {mfaBackupCodes.length > 0 && (
            <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] space-y-2 text-xs">
              <p className="font-semibold text-[var(--text-primary)]">Codes de secours — affichés une seule fois</p>
              <div className="grid grid-cols-2 gap-1 font-mono text-[var(--text-secondary)]">
                {mfaBackupCodes.map((code) => (
                  <span key={code}>{code}</span>
                ))}
              </div>
              <p className="text-[var(--text-muted)]">
                Chaque code remplace un code TOTP une fois, si vous perdez l’application d’authentification.
              </p>
            </div>
          )}
        </div>

        <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Shield className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>{t.settings.sessionsTitle} ({sessions.length})</span>
          </h2>
          <div className="divide-y divide-[var(--border-subtle)] text-xs">
            {sessions.map((s) => (
              <div key={s.id} className="py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[var(--text-primary)] truncate">{s.userAgent}</p>
                  <p className="text-[var(--text-muted)] font-mono">
                    {formatDateTime(s.lastActiveAtUtc, user.timezone)} {s.isCurrent ? '· Session actuelle' : ''}
                  </p>
                </div>
                {!s.isCurrent && (
                  <button
                    type="button"
                    onClick={() => handleRevokeSession(s.id)}
                    className="min-h-[40px] px-3 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 shrink-0"
                  >
                    Révoquer
                  </button>
                )}
              </div>
            ))}
          </div>
          {sessions.length > 1 && (
            <button
              type="button"
              onClick={handleRevokeAllSessions}
              className="w-full min-h-[40px] mt-1 rounded-lg border border-red-300 text-red-700 dark:text-red-300 text-xs font-semibold"
            >
              Déconnecter tous les autres appareils
            </button>
          )}
        </div>
      </div>

      {/* Email Verification Status, Password Change & Production Readiness */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleChangePassword}
          className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              E-mail & Mot de passe
            </h2>
            <span className="text-xs font-semibold text-[var(--status-confirmed)]">
              {user.isDemo ? 'DEMO' : user.emailVerified ? 'E-mail vérifié' : 'Non vérifié'}
            </span>
          </div>
          <p className="font-mono text-xs text-[var(--text-muted)] break-all">{user.email}</p>

          {!user.isDemo && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Mot de passe actuel"
                className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Nouveau mot de passe (min. 8)"
                className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
              <button
                type="submit"
                className="sm:col-span-2 min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-primary)] transition-colors"
              >
                Mettre à jour le mot de passe
              </button>
            </div>
          )}

          {!user.isDemo && (
            <div className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
              <p className="text-xs font-semibold text-[var(--text-primary)]">Changer d’adresse e-mail</p>
              {!emailChangeRequest ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="Nouvelle adresse e-mail"
                    autoComplete="email"
                    className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  />
                  <input
                    type="password"
                    value={emailChangePassword}
                    onChange={(e) => setEmailChangePassword(e.target.value)}
                    placeholder="Mot de passe actuel"
                    autoComplete="current-password"
                    className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                  />
                  <button
                    type="button"
                    onClick={handleRequestEmailChange}
                    disabled={emailBusy || !newEmail || emailChangePassword.length === 0}
                    className="sm:col-span-2 min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-primary)] disabled:opacity-60"
                  >
                    Recevoir les deux codes de confirmation
                  </button>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] space-y-3">
                  <p className="text-[var(--text-muted)]">
                    Saisissez le code reçu sur <span className="font-mono">{user.email}</span> et celui reçu sur{' '}
                    <span className="font-mono">{newEmail}</span>.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      maxLength={6}
                      value={currentAddressCode}
                      onChange={(e) => setCurrentAddressCode(e.target.value)}
                      placeholder="Code adresse actuelle"
                      className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
                    />
                    <input
                      type="text"
                      maxLength={6}
                      value={newAddressCode}
                      onChange={(e) => setNewAddressCode(e.target.value)}
                      placeholder="Code nouvelle adresse"
                      className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  {(emailChangeRequest.previewCurrentCode || emailChangeRequest.previewNewCode) && (
                    <p className="text-[11px] font-mono text-[var(--status-pending)]">
                      Mode PREVIEW_OUTBOX : {emailChangeRequest.previewCurrentCode ?? '—'} /{' '}
                      {emailChangeRequest.previewNewCode ?? '—'}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={handleConfirmEmailChange}
                    disabled={emailBusy || currentAddressCode.length === 0 || newAddressCode.length === 0}
                    className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white disabled:opacity-60"
                  >
                    Confirmer le changement d’adresse
                  </button>
                </div>
              )}
            </div>
          )}
        </form>

        <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3 text-xs">
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
            État de durcissement serveur
          </h2>
          {securityStatus ? (
            <ul className="space-y-2 text-[var(--text-secondary)]">
              <li className="flex items-center justify-between">
                <span>Fournisseur e-mail (Resend / Brevo)</span>
                <span className={securityStatus.mailConfigured ? 'font-mono font-semibold text-[var(--status-confirmed)]' : 'font-mono font-semibold text-[var(--status-pending)]'}>
                  {securityStatus.mailProvider}
                </span>
              </li>
              <li className="flex items-center justify-between">
                <span>Clé de session persistante (env)</span>
                <span className={securityStatus.persistentSessionSecret ? 'font-mono font-semibold text-[var(--status-confirmed)]' : 'font-mono font-semibold text-[var(--status-pending)]'}>
                  {securityStatus.persistentSessionSecret ? 'CONFIGURÉE' : 'ÉPHÉMÈRE (DEV)'}
                </span>
              </li>
              <li className="flex items-center justify-between">
                <span>Clé maîtresse AES-256-GCM (env)</span>
                <span className={securityStatus.persistentEnvelopeKey ? 'font-mono font-semibold text-[var(--status-confirmed)]' : 'font-mono font-semibold text-[var(--status-pending)]'}>
                  {securityStatus.persistentEnvelopeKey ? 'CONFIGURÉE' : 'ÉPHÉMÈRE (DEV)'}
                </span>
              </li>
              <li className="flex items-center justify-between">
                <span>Stockage</span>
                <span className="font-mono font-semibold text-[var(--status-pending)]">
                  {securityStatus.storageDriver}
                </span>
              </li>
            </ul>
          ) : (
            <p className="text-[var(--text-muted)]">Chargement…</p>
          )}
        </div>
      </div>

      {/* Audit Log */}
      <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
        <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
          {t.settings.auditTitle}
        </h2>
        <div className="max-h-56 overflow-y-auto divide-y divide-[var(--border-subtle)] text-xs">
          {auditEvents.length === 0 ? (
            <p className="text-[var(--text-muted)]">—</p>
          ) : (
            auditEvents.map((ae) => (
              <div key={ae.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <div>
                  <span className="font-mono font-semibold text-[var(--accent-secondary)]">{ae.action}</span>
                  <span aria-hidden="true"> · </span>
                  <span className="text-[var(--text-secondary)]">{ae.detail}</span>
                </div>
                <div className="font-mono text-[var(--text-muted)] shrink-0">
                  {ae.actorMasked} ·{' '}
                  <span className={ae.result === 'SUCCESS' ? 'text-[var(--status-confirmed)]' : 'text-[var(--status-error)]'}>
                    {ae.result}
                  </span>{' '}
                  · {formatDateTime(ae.timestampUtc, user.timezone)}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Account Deletion */}
      <form onSubmit={handleDeleteAccount} className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-red-300 dark:border-red-500/35 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-red-700 dark:text-red-300 flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              <span>{t.settings.deleteTitle}</span>
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Réauthentification et confirmation explicite requises. Toutes vos données persistées seront effacées.
            </p>
          </div>
          <button
            type="button"
            onClick={async () => {
              await apiFetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => {});
              setAuthToken(null);
              onLoggedOut();
            }}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5"
          >
            <LogOut className="w-4 h-4" />
            <span>{t.topBar.signOut}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {!user.isDemo && (
            <input
              type="password"
              required
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              placeholder="Mot de passe actuel"
              className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
            />
          )}
          <input
            type="text"
            required
            value={deleteConfirmText}
            onChange={(e) => setDeleteConfirmText(e.target.value)}
            placeholder="Tapez SUPPRIMER"
            className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
          />
          <button
            type="submit"
            className="min-h-[44px] px-4 rounded-[10px] bg-red-600 hover:bg-red-700 text-xs font-semibold text-white transition-colors"
          >
            Supprimer définitivement
          </button>
        </div>
      </form>
    </div>
  );
};
