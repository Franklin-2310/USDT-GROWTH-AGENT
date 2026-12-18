import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Globe, Lock, Mail, Moon, RefreshCw, ShieldCheck, Sparkles, Sun } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { getTranslations, SUPPORTED_LANGUAGES, type ThemeMode } from '../lib/i18n';
import type {
  CapitalProvenance,
  LanguageCode,
  ReferenceCurrency,
  ScanFrequency,
  UserProfile,
  WalletMode,
} from '../types/domain';

export interface EmailDeliveryInfo {
  provider: 'RESEND' | 'BREVO' | 'PREVIEW_OUTBOX';
  delivered: boolean;
  previewCode?: string;
}

interface AuthViewProps {
  language: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  initialResetToken?: string | null;
  initialBanner?: string | null;
  onAuthenticated: (user: UserProfile, verificationDelivery?: EmailDeliveryInfo) => void;
}

export const AuthView: React.FC<AuthViewProps> = ({
  language,
  onLanguageChange,
  theme,
  onToggleTheme,
  initialResetToken = null,
  initialBanner = null,
  onAuthenticated,
}) => {
  const t = getTranslations(language);
  const [mode, setMode] = useState<'LOGIN' | 'REGISTER' | 'FORGOT' | 'RESET'>(
    initialResetToken ? 'RESET' : 'LOGIN'
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [mfaPrompt, setMfaPrompt] = useState(false);
  const [resetCode, setResetCode] = useState('');
  const [resetToken, setResetToken] = useState(initialResetToken || '');
  const [newPassword, setNewPassword] = useState('');
  const [resetPreviewCode, setResetPreviewCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(initialBanner);

  useEffect(() => {
    if (initialResetToken) {
      setResetToken(initialResetToken);
      setMode('RESET');
    }
  }, [initialResetToken]);

  useEffect(() => {
    if (initialBanner) setNotice(initialBanner);
  }, [initialBanner]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      if (mode === 'FORGOT') {
        const res = await apiFetch<{ ok: boolean; message: string; delivery?: EmailDeliveryInfo }>(
          '/api/v1/auth/forgot-password',
          {
            method: 'POST',
            body: JSON.stringify({ email, language }),
          }
        );
        setResetPreviewCode(res.delivery?.previewCode || null);
        setNotice(res.message);
        setMode('RESET');
        return;
      }

      if (mode === 'RESET') {
        await apiFetch<{ ok: boolean }>('/api/v1/auth/reset-password', {
          method: 'POST',
          body: JSON.stringify(
            resetToken
              ? { token: resetToken, newPassword }
              : { email, code: resetCode, newPassword }
          ),
        });
        setResetToken('');
        setResetCode('');
        setNewPassword('');
        setResetPreviewCode(null);
        setNotice(t.resetSuccessMsg);
        setMode('LOGIN');
        return;
      }

      const endpoint = mode === 'LOGIN' ? '/api/v1/auth/login' : '/api/v1/auth/register';
      const res = await apiFetch<{
        token: string;
        user: UserProfile;
        verificationDelivery?: EmailDeliveryInfo;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          displayName: mode === 'REGISTER' ? displayName : undefined,
          totpCode: mfaPrompt && !useBackupCode ? totpCode : undefined,
          backupCode: mfaPrompt && useBackupCode ? totpCode : undefined,
          language,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.verificationDelivery);
    } catch (err) {
      const e2 = err as Error & { mfaRequired?: boolean };
      if (e2.mfaRequired) setMfaPrompt(true);
      setError(e2.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDemoStart = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/v1/auth/demo', {
        method: 'POST',
        body: JSON.stringify({ language }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur DEMO');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col lg:flex-row">
      {/* Left Narrative Column */}
      <div className="lg:w-7/12 p-6 sm:p-10 lg:p-16 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)]">
        <div>
          <header className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <img
                src="/assets/aistudio/file_000000004f688210a76d5866688091b7_2994a4fd.png"
                alt="USDT Growth Agent"
                className="w-10 h-10 rounded-xl bg-black object-contain shrink-0 ring-1 ring-[var(--border-subtle)]"
              />
              <span className="font-display text-lg font-bold tracking-tight text-[var(--text-primary)]">
                {t.brand}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="auth-lang" className="sr-only">{t.languageLabel}</label>
              <div className="inline-flex items-center gap-1.5 px-2.5 min-h-[44px] rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                <Globe className="w-4 h-4 text-[var(--accent-secondary)] shrink-0" />
                <select
                  id="auth-lang"
                  aria-label={t.languageLabel}
                  value={language}
                  onChange={(e) => onLanguageChange(e.target.value as LanguageCode)}
                  className="bg-transparent text-xs font-medium text-[var(--text-primary)] focus:outline-none cursor-pointer"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code} className="bg-[var(--bg-surface)] text-[var(--text-primary)]">
                      {l.nativeName}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'dark' ? t.themeLight : t.themeDark}
                className="min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-[var(--accent-primary)]" />}
                <span>{theme === 'dark' ? t.themeLight : t.themeDark}</span>
              </button>
            </div>
          </header>

          <main>
            <h1 className="mt-10 font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-[var(--text-primary)] max-w-2xl leading-[1.12]">
              {t.authHeroTitle}
            </h1>
            <p className="mt-5 text-base text-[var(--text-secondary)] max-w-xl leading-relaxed">
              {t.authHeroDesc}
            </p>

            <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-2xl">
              <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                <ShieldCheck className="w-5 h-5 text-[var(--accent-secondary)]" />
                <h2 className="mt-3 font-display text-sm font-semibold text-[var(--text-primary)]">
                  {t.authReadOnlyTitle}
                </h2>
                <p className="mt-1.5 text-xs text-[var(--text-muted)] leading-relaxed">
                  {t.authReadOnlyDesc}
                </p>
              </div>
              <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                <Lock className="w-5 h-5 text-[var(--accent-primary)]" />
                <h2 className="mt-3 font-display text-sm font-semibold text-[var(--text-primary)]">
                  {t.authNoCustodyTitle}
                </h2>
                <p className="mt-1.5 text-xs text-[var(--text-muted)] leading-relaxed">
                  {t.authNoCustodyDesc}
                </p>
              </div>
            </div>
          </main>
        </div>

        <footer className="mt-10 text-xs text-[var(--text-muted)]">
          USDT Growth Agent · Non-Custodial · Africa/Porto-Novo
        </footer>
      </div>

      {/* Right Auth Card Column */}
      <div className="lg:w-5/12 p-6 sm:p-10 lg:p-16 flex items-center justify-center">
        <div className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 sm:p-8 shadow-sm">
          {mode === 'LOGIN' || mode === 'REGISTER' ? (
            <div className="flex p-1 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => {
                  setMode('LOGIN');
                  setError(null);
                  setNotice(null);
                }}
                className={`flex-1 min-h-[44px] rounded-lg text-sm font-medium transition-colors ${
                  mode === 'LOGIN'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.loginTab}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('REGISTER');
                  setError(null);
                  setNotice(null);
                  setMfaPrompt(false);
                }}
                className={`flex-1 min-h-[44px] rounded-lg text-sm font-medium transition-colors ${
                  mode === 'REGISTER'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.registerTab}
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-[var(--border-subtle)]">
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                {mode === 'FORGOT' ? t.forgotTitle : t.resetTitle}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setMode('LOGIN');
                  setResetToken('');
                  setResetPreviewCode(null);
                  setError(null);
                }}
                className="min-h-[40px] px-2.5 text-xs font-medium text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t.backToLogin}</span>
              </button>
            </div>
          )}

          {notice && (
            <div className="mt-4 p-3 rounded-[10px] bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-500/40 text-xs text-emerald-900 dark:text-emerald-200">
              {notice}
            </div>
          )}
          {(mode === 'FORGOT' || mode === 'RESET') && (
            <p className="mt-2 text-xs text-[var(--text-muted)]">{t.checkSpamHint}</p>
          )}

          {resetPreviewCode && mode === 'RESET' && (
            <div className="mt-3 p-3 rounded-[10px] bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-500/40 text-xs text-amber-900 dark:text-amber-200">
              {t.previewMailNotice} <strong className="font-mono text-sm tracking-widest">{resetPreviewCode}</strong>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {mode === 'FORGOT' && (
              <p className="text-xs text-[var(--text-muted)]">{t.forgotDesc}</p>
            )}

            {mode === 'REGISTER' && (
              <div>
                <label htmlFor="auth-name" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  {t.nameLabel}
                </label>
                <input
                  id="auth-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Franklin A."
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
            )}

            {!(mode === 'RESET' && resetToken) && (
              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  {t.emailLabel}
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nom@domaine.com"
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
            )}

            {(mode === 'LOGIN' || mode === 'REGISTER') && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="auth-password" className="block text-xs font-medium text-[var(--text-secondary)]">
                    {t.passwordLabel}
                  </label>
                  {mode === 'LOGIN' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('FORGOT');
                        setError(null);
                        setNotice(null);
                      }}
                      className="text-xs font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      {t.forgotPasswordLink}
                    </button>
                  )}
                </div>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
            )}

            {mode === 'RESET' && !resetToken && (
              <div>
                <label htmlFor="reset-code" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  {t.verifyCodeLabel}
                </label>
                <input
                  id="reset-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  placeholder="123456"
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-sm text-[var(--text-primary)] tracking-widest"
                />
              </div>
            )}

            {mode === 'RESET' && (
              <div>
                <label htmlFor="reset-new-password" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  {t.resetNewPassLabel}
                </label>
                <input
                  id="reset-new-password"
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>
            )}

            {mfaPrompt && mode === 'LOGIN' && (
              <div>
                <label htmlFor="auth-totp" className="block text-xs font-medium text-[var(--status-pending)] mb-1.5">
                  {useBackupCode ? 'Code de secours' : t.mfaLabel}
                </label>
                <input
                  id="auth-totp"
                  type="text"
                  inputMode={useBackupCode ? 'text' : 'numeric'}
                  maxLength={useBackupCode ? 9 : 6}
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder={useBackupCode ? 'AAAA-BBBB' : '123456'}
                  className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-amber-500 font-mono text-sm text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    setUseBackupCode((prev) => !prev);
                    setTotpCode('');
                  }}
                  className="mt-1.5 text-xs text-[var(--accent-secondary)] underline"
                >
                  {useBackupCode ? 'Utiliser un code TOTP' : 'Utiliser un code de secours'}
                </button>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-[10px] bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-500/40 text-xs text-red-800 dark:text-red-200">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-60 text-sm font-semibold text-white flex items-center justify-center gap-2 transition-colors"
            >
              <span>
                {loading
                  ? '...'
                  : mode === 'LOGIN'
                    ? t.signInBtn
                    : mode === 'REGISTER'
                      ? t.signUpBtn
                      : mode === 'FORGOT'
                        ? t.sendResetCodeBtn
                        : t.resetSubmitBtn}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="mt-6 pt-6 border-t border-[var(--border-subtle)]">
            <button
              type="button"
              disabled={loading}
              onClick={handleDemoStart}
              className="w-full min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--accent-secondary)]/50 text-sm font-medium text-[var(--accent-secondary)] flex items-center justify-center gap-2 transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              <span>{t.demoBtn}</span>
            </button>
            <p className="mt-2.5 text-xs text-[var(--text-muted)] text-center">
              {t.demoHint}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

interface VerifyEmailViewProps {
  user: UserProfile;
  delivery: EmailDeliveryInfo | null;
  onDeliveryUpdated: (info: EmailDeliveryInfo | null) => void;
  onVerified: (user: UserProfile) => void;
  onLogout: () => void;
}

export const VerifyEmailView: React.FC<VerifyEmailViewProps> = ({
  user,
  delivery,
  onDeliveryUpdated,
  onVerified,
  onLogout,
}) => {
  const t = getTranslations(user.language);
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearInterval(id);
  }, [cooldown]);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/v1/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      onVerified(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Code invalide');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setError(null);
    setNotice(null);
    setResending(true);
    try {
      const res = await apiFetch<{ ok: boolean; verificationDelivery?: EmailDeliveryInfo }>(
        '/api/v1/auth/resend-verification',
        { method: 'POST' }
      );
      if (res.verificationDelivery) {
        onDeliveryUpdated(res.verificationDelivery);
      }
      setCooldown(30);
      setNotice('Nouveau code envoyé.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec du renvoi');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] p-4 sm:p-8 flex items-center justify-center">
      <div className="w-full max-w-md rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-[var(--accent-primary)]/10 text-[var(--accent-primary)] flex items-center justify-center">
          <Mail className="w-6 h-6" />
        </div>

        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--text-primary)]">
            {t.verifyEmailTitle}
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            {t.verifyEmailDesc}
          </p>
          <p className="mt-2 font-mono text-xs font-semibold text-[var(--accent-primary)] break-all">
            {user.email}
          </p>
        </div>

        {delivery?.previewCode && (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-500/40 text-xs text-amber-900 dark:text-amber-200">
            {t.previewMailNotice}{' '}
            <strong className="font-mono text-sm tracking-widest">{delivery.previewCode}</strong>
          </div>
        )}

        {notice && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-500/40 text-xs text-emerald-900 dark:text-emerald-200">
            {notice}
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-500/40 text-xs text-red-800 dark:text-red-200">
            {error}
          </div>
        )}

        <p className="text-xs text-[var(--text-muted)]">{t.checkSpamHint}</p>

        <form onSubmit={handleVerify} className="space-y-4">
          <div>
            <label htmlFor="verify-otp" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              {t.verifyCodeLabel}
            </label>
            <input
              id="verify-otp"
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              className="w-full min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-lg text-center tracking-[0.35em] text-[var(--text-primary)]"
            />
          </div>

          <button
            type="submit"
            disabled={loading || code.length < 6}
            className="w-full min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-60 text-sm font-semibold text-white flex items-center justify-center gap-2 transition-colors"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{loading ? '...' : t.verifySubmitBtn}</span>
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            disabled={resending || cooldown > 0}
            onClick={handleResend}
            className="min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] disabled:opacity-50 border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} />
            <span>{cooldown > 0 ? `${t.resendCodeBtn} (${cooldown}s)` : t.resendCodeBtn}</span>
          </button>

          <button
            type="button"
            onClick={onLogout}
            className="min-h-[44px] px-3.5 rounded-[10px] text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            {t.topBar.signOut}
          </button>
        </div>
      </div>
    </div>
  );
};

interface OnboardingViewProps {
  user: UserProfile;
  onCompleted: (user: UserProfile) => void;
}

const COUNTRY_OPTIONS = [
  { code: 'BJ', label: 'Bénin (BJ)' },
  { code: 'FR', label: 'France (FR)' },
  { code: 'CI', label: "Côte d'Ivoire (CI)" },
  { code: 'SN', label: 'Sénégal (SN)' },
  { code: 'TG', label: 'Togo (TG)' },
  { code: 'CM', label: 'Cameroun (CM)' },
  { code: 'MA', label: 'Maroc (MA)' },
  { code: 'BE', label: 'Belgique (BE)' },
  { code: 'CA', label: 'Canada (CA)' },
  { code: 'US', label: 'États-Unis (US)' },
  { code: 'UNKNOWN', label: 'UNKNOWN' },
];

export const OnboardingView: React.FC<OnboardingViewProps> = ({ user, onCompleted }) => {
  const [language, setLanguage] = useState<LanguageCode>(user.language || 'fr');
  const [referenceCurrency, setReferenceCurrency] = useState<ReferenceCurrency>(user.referenceCurrency);
  const [initialCapital, setInitialCapital] = useState(String(user.initialCapital || 1));
  const [provenance, setProvenance] = useState<CapitalProvenance>(user.initialCapitalProvenance);
  const [targetCapital, setTargetCapital] = useState(String(user.targetCapital || 50));
  const [country, setCountry] = useState(user.country || 'BJ');
  const [kycVerified, setKycVerified] = useState(user.kycVerified);
  const [walletMode, setWalletMode] = useState<WalletMode>(user.walletMode);
  const [timezone, setTimezone] = useState(user.timezone || 'Africa/Porto-Novo');
  const [scanFrequency, setScanFrequency] = useState<ScanFrequency>(user.scanFrequency || 'DAILY');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/v1/onboarding', {
        method: 'POST',
        body: JSON.stringify({
          language,
          referenceCurrency,
          initialCapital: Number(initialCapital),
          initialCapitalProvenance: provenance,
          targetCapital: Number(targetCapital),
          country,
          kycVerified,
          walletMode,
          timezone,
          scanFrequency,
        }),
      });
      onCompleted(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] py-8 px-4 sm:px-6 lg:px-8 flex items-center justify-center">
      <div className="w-full max-w-3xl rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between gap-4 pb-5 border-b border-[var(--border-subtle)]">
          <div>
            <h1 className="font-display text-2xl font-bold text-[var(--text-primary)]">
              Configuration initiale du suivi
            </h1>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              Le capital déclaré sert uniquement de référence de suivi et ne constitue pas une preuve de fonds.
            </p>
          </div>
          <span className="text-xs text-[var(--accent-secondary)] font-semibold whitespace-nowrap">
            1 / 1
          </span>
        </div>

        <form onSubmit={handleSave} className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label htmlFor="onb-lang" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Langue préférée
            </label>
            <select
              id="onb-lang"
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
            <label htmlFor="onb-currency" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Devise de référence
            </label>
            <select
              id="onb-currency"
              value={referenceCurrency}
              onChange={(e) => setReferenceCurrency(e.target.value as ReferenceCurrency)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            >
              <option value="USDT">USDT (par défaut)</option>
              <option value="USD">USD</option>
              <option value="EUR">EUR</option>
            </select>
          </div>

          <div>
            <label htmlFor="onb-provenance" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Provenance du capital initial
            </label>
            <select
              id="onb-provenance"
              value={provenance}
              onChange={(e) => setProvenance(e.target.value as CapitalProvenance)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            >
              <option value="MANUAL">MANUAL</option>
              <option value="EXCHANGE">EXCHANGE</option>
              <option value="IMPORT">IMPORT</option>
            </select>
          </div>

          <div>
            <label htmlFor="onb-init" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Capital initial libre (1 USDT par défaut)
            </label>
            <input
              id="onb-init"
              type="number"
              step="0.01"
              min="0.01"
              required
              value={initialCapital}
              onChange={(e) => setInitialCapital(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono tabular-nums text-sm text-[var(--text-primary)]"
            />
          </div>

          <div>
            <label htmlFor="onb-target" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Objectif de capital (&gt; capital initial)
            </label>
            <input
              id="onb-target"
              type="number"
              step="0.01"
              min="0.02"
              required
              value={targetCapital}
              onChange={(e) => setTargetCapital(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono tabular-nums text-sm text-[var(--text-primary)]"
            />
          </div>

          <div>
            <label htmlFor="onb-country" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Pays / région (moteur d’éligibilité)
            </label>
            <select
              id="onb-country"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            >
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="onb-wallet-mode" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Mode de portefeuille
            </label>
            <select
              id="onb-wallet-mode"
              value={walletMode}
              onChange={(e) => setWalletMode(e.target.value as WalletMode)}
              className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            >
              <option value="MANUAL">Manuel</option>
              <option value="EXCHANGE">Exchange connecté (Read-only)</option>
              <option value="NON_CUSTODIAL_WALLET">Wallet non dépositaire</option>
              <option value="HYBRID">Combinaison (Exchange + Wallet)</option>
            </select>
          </div>

          <div>
            <label htmlFor="onb-tz" className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Fuseau horaire & Fréquence
            </label>
            <div className="flex gap-2">
              <input
                id="onb-tz"
                type="text"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="flex-1 min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
              <select
                value={scanFrequency}
                onChange={(e) => setScanFrequency(e.target.value as ScanFrequency)}
                className="w-32 min-h-[44px] px-2 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              >
                <option value="DAILY">Quotidien</option>
                <option value="EVERY_12H">12h</option>
                <option value="EVERY_6H">6h</option>
              </select>
            </div>
          </div>

          <div className="md:col-span-2 flex items-center gap-3 p-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
            <input
              id="onb-kyc"
              type="checkbox"
              checked={kycVerified}
              onChange={(e) => setKycVerified(e.target.checked)}
              className="w-5 h-5 accent-[var(--accent-primary)]"
            />
            <label htmlFor="onb-kyc" className="text-sm text-[var(--text-secondary)] cursor-pointer">
              Compte exchange vérifié (KYC niveau 1+) pour les campagnes qui l’exigent.
            </label>
          </div>

          {error && (
            <div className="md:col-span-2 p-3 rounded-[10px] bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-500/40 text-xs text-red-800 dark:text-red-200">
              {error}
            </div>
          )}

          <div className="md:col-span-2 flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-6 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-sm font-semibold text-white flex items-center gap-2 transition-colors"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{saving ? '...' : 'Valider et accéder au tableau de bord'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
