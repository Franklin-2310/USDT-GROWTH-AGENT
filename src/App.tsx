import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Bot,
  Compass,
  DollarSign,
  FileBarChart2,
  FlaskConical,
  Globe,
  LayoutDashboard,
  Link2,
  ListChecks,
  LogOut,
  Menu,
  Moon,
  Settings,
  Sun,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { apiFetch, setAuthToken } from './lib/api';
import {
  applyDocumentLocale,
  applyThemeMode,
  getTranslations,
  SUPPORTED_LANGUAGES,
  type ThemeMode,
} from './lib/i18n';
import { OfflineIndicator, PWAInstallButton } from './hooks/usePWAInstall';
import {
  AuthView,
  OnboardingView,
  VerifyEmailView,
  type EmailDeliveryInfo,
} from './components/AuthOnboarding';
import { OverviewView, type NavTabId } from './components/OverviewView';
import { ExchangesView } from './components/ExchangesView';
import { TransfersView } from './components/TransfersView';
import { PortfolioView } from './components/PortfolioView';
import { OpportunitiesView } from './components/OpportunitiesView';
import { CapitalSimulationView } from './components/CapitalSimulationView';
import { BotTradingView } from './components/BotTradingView';
import { RealTradingView } from './components/RealTradingView';
import { MissionsView } from './components/MissionsView';
import { MarketScannerView } from './components/MarketScannerView';
import { TradingLabView } from './components/TradingLabView';
import { AnalyticsView } from './components/AnalyticsView';
import { ReportsAssistantView } from './components/ReportsAssistantView';
import { SettingsView } from './components/SettingsView';
import type {
  AlertItem,
  AuditEvent,
  ExchangeConnection,
  JobRunReport,
  LanguageCode,
  LedgerEvent,
  MissionTask,
  Opportunity,
  PortfolioSummary,
  RewardRecord,
  TransferIntent,
  UserProfile,
  WalletConnection,
} from './types/domain';

const VALID_LANGS: LanguageCode[] = ['fr', 'en', 'es', 'pt', 'ar'];

function getInitialLanguage(): LanguageCode {
  if (typeof window === 'undefined') return 'fr';
  const params = new URLSearchParams(window.location.search);
  const queryLang = params.get('lang') as LanguageCode | null;
  if (queryLang && VALID_LANGS.includes(queryLang)) return queryLang;
  const saved = window.localStorage.getItem('usdt_lang') as LanguageCode | null;
  if (saved && VALID_LANGS.includes(saved)) return saved;
  return 'fr';
}

function getInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  const saved = window.localStorage.getItem('usdt_theme');
  return saved === 'dark' ? 'dark' : 'light';
}

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [bootingSession, setBootingSession] = useState(true);
  const [verificationDelivery, setVerificationDelivery] = useState<EmailDeliveryInfo | null>(null);
  const [urlResetToken, setUrlResetToken] = useState<string | null>(null);
  const [authBanner, setAuthBanner] = useState<string | null>(null);
  const [guestLanguage, setGuestLanguage] = useState<LanguageCode>(getInitialLanguage);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [activeTab, setActiveTab] = useState<NavTabId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [loadingData, setLoadingData] = useState(false);
  const [summary, setSummary] = useState<PortfolioSummary | null>(null);
  const [ledger, setLedger] = useState<LedgerEvent[]>([]);
  const [rewards, setRewards] = useState<RewardRecord[]>([]);
  const [exchanges, setExchanges] = useState<ExchangeConnection[]>([]);
  const [wallets, setWallets] = useState<WalletConnection[]>([]);
  const [transfers, setTransfers] = useState<TransferIntent[]>([]);
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [missions, setMissions] = useState<MissionTask[]>([]);
  const [reports, setReports] = useState<JobRunReport[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

  const activeLanguage: LanguageCode = user?.language ?? guestLanguage;
  const t = getTranslations(activeLanguage);

  useEffect(() => {
    applyDocumentLocale(activeLanguage);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('usdt_lang', activeLanguage);
    }
  }, [activeLanguage]);

  useEffect(() => {
    applyThemeMode(theme);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('usdt_theme', theme);
    }
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  const handleLanguageSwitch = async (nextLang: LanguageCode) => {
    setGuestLanguage(nextLang);
    if (user) {
      const prevUser = user;
      setUser({ ...user, language: nextLang });
      try {
        const res = await apiFetch<{ user: UserProfile }>('/api/v1/settings', {
          method: 'PATCH',
          body: JSON.stringify({ language: nextLang }),
        });
        setUser(res.user);
      } catch {
        setUser(prevUser);
      }
    }
  };

  const loadWorkspaceData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [portRes, exRes, walRes, trfRes, oppRes, misRes, repRes] = await Promise.all([
        apiFetch<{ summary: PortfolioSummary; ledger: LedgerEvent[]; rewards: RewardRecord[] }>('/api/v1/portfolio/summary'),
        apiFetch<{ exchanges: ExchangeConnection[] }>('/api/v1/exchanges'),
        apiFetch<{ wallets: WalletConnection[] }>('/api/v1/wallets'),
        apiFetch<{ transfers: TransferIntent[] }>('/api/v1/transfers'),
        apiFetch<{ opportunities: Opportunity[] }>('/api/v1/opportunities'),
        apiFetch<{ missions: MissionTask[] }>('/api/v1/missions'),
        apiFetch<{ reports: JobRunReport[]; alerts: AlertItem[]; auditEvents: AuditEvent[] }>('/api/v1/reports'),
      ]);
      setSummary(portRes.summary);
      setLedger(portRes.ledger);
      setRewards(portRes.rewards);
      setExchanges(exRes.exchanges);
      setWallets(walRes.wallets);
      setTransfers(trfRes.transfers);
      setOpportunities(oppRes.opportunities);
      setMissions(misRes.missions);
      setReports(repRes.reports);
      setAlerts(repRes.alerts);
      setAuditEvents(repRes.auditEvents);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function bootstrapAuth() {
      const params = new URLSearchParams(window.location.search);
      const verifyToken = params.get('verifyToken');
      const resetToken = params.get('resetToken');

      if (verifyToken) {
        params.delete('verifyToken');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
        try {
          const res = await apiFetch<{ token: string; user: UserProfile }>('/api/v1/auth/verify-email-link', {
            method: 'POST',
            body: JSON.stringify({ token: verifyToken }),
          });
          if (!cancelled) {
            setAuthToken(res.token);
            setUser(res.user);
            setGuestLanguage(res.user.language);
          }
          return;
        } catch (err) {
          if (!cancelled) {
            setAuthBanner(err instanceof Error ? err.message : 'Lien de vérification invalide.');
          }
        }
      }

      if (resetToken) {
        params.delete('resetToken');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
        if (!cancelled) {
          setUrlResetToken(resetToken);
          setBootingSession(false);
        }
        return;
      }

      try {
        const res = await apiFetch<{ user: UserProfile }>('/api/v1/auth/me');
        if (!cancelled && res.user) {
          setUser(res.user);
          setGuestLanguage(res.user.language);
        }
      } catch {
        // No active cookie session
      } finally {
        if (!cancelled) setBootingSession(false);
      }
    }

    bootstrapAuth().finally(() => {
      if (!cancelled) setBootingSession(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (user && (user.isDemo || user.emailVerified) && user.onboardingCompleted) {
      loadWorkspaceData().catch(() => {});
    }
  }, [user, loadWorkspaceData]);

  const handleLogout = async () => {
    await apiFetch('/api/v1/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setVerificationDelivery(null);
    setUser(null);
    setActiveTab('overview');
  };

  if (bootingSession) {
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex items-center justify-center p-6">
        <div className="w-8 h-8 rounded-full border-2 border-[var(--accent-primary)] border-t-transparent animate-spin" aria-label="Chargement" />
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthView
          language={guestLanguage}
          onLanguageChange={(lang) => setGuestLanguage(lang)}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          initialResetToken={urlResetToken}
          initialBanner={authBanner}
          onAuthenticated={(u, delivery) => {
            setUser(u);
            setGuestLanguage(u.language);
            setVerificationDelivery(delivery ?? null);
            setUrlResetToken(null);
            setAuthBanner(null);
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!user.isDemo && !user.emailVerified) {
    return (
      <>
        <VerifyEmailView
          user={user}
          delivery={verificationDelivery}
          onDeliveryUpdated={(info) => setVerificationDelivery(info)}
          onVerified={(u) => {
            setUser(u);
            setVerificationDelivery(null);
          }}
          onLogout={handleLogout}
        />
        <OfflineIndicator />
      </>
    );
  }

  if (!user.onboardingCompleted) {
    return (
      <>
        <OnboardingView
          user={user}
          onCompleted={(u) => {
            setUser(u);
            setGuestLanguage(u.language);
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  const navItems: Array<{
    id: NavTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'overview', label: t.nav.overview, icon: LayoutDashboard },
    { id: 'opportunities', label: t.nav.opportunities, icon: Compass },
    { id: 'missions', label: t.nav.missions, icon: ListChecks },
    { id: 'exchanges', label: t.nav.exchanges, icon: Link2 },
    { id: 'transfers', label: t.nav.transfers, icon: ArrowLeftRight },
    { id: 'portfolio', label: t.nav.portfolio, icon: Wallet },
    { id: 'capital', label: t.nav.capital, icon: TrendingUp },
    { id: 'market', label: t.nav.market, icon: Activity },
    { id: 'trading', label: t.nav.trading, icon: FlaskConical },
    { id: 'analytics', label: t.nav.analytics, icon: Activity },
    { id: 'bots', label: t.nav.bots, icon: Bot },
    { id: 'real', label: t.nav.real, icon: DollarSign },
    { id: 'reports', label: t.nav.reports, icon: FileBarChart2 },
    { id: 'settings', label: t.nav.settings, icon: Settings },
  ];

  const mobilePrimaryTabs: Array<{
    id: NavTabId;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'overview', shortLabel: t.nav.shortOverview, icon: LayoutDashboard },
    { id: 'opportunities', shortLabel: t.nav.shortOpps, icon: Compass },
    { id: 'transfers', shortLabel: t.nav.shortTransfers, icon: ArrowLeftRight },
    { id: 'market', shortLabel: t.nav.shortMarket, icon: Activity },
  ];

  const unreadAlerts = alerts.filter((a) => !a.read).length;

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col lg:flex-row">
      {/* Desktop Sidebar (260px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[260px] lg:fixed lg:inset-y-0 bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)]">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-[var(--border-subtle)]">
          <img
            src="/assets/aistudio/file_000000004f688210a76d5866688091b7_2994a4fd.png"
            alt="USDT Growth Agent"
            className="w-9 h-9 rounded-xl bg-black object-contain shrink-0 ring-1 ring-[var(--border-subtle)]"
          />
          <span className="font-display text-base font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap truncate">
            {t.brand}
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Navigation principale">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[44px] px-3.5 rounded-[10px] flex items-center justify-between gap-2 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-strong)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'reports' && unreadAlerts > 0 && (
                  <span className="font-mono text-xs font-semibold text-[var(--accent-secondary)] tabular-nums">
                    {unreadAlerts}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-[var(--border-subtle)] space-y-3">
          <div className="text-xs text-[var(--text-muted)] truncate">
            <p className="font-semibold text-[var(--text-primary)] truncate">{user.displayName}</p>
            <p className="truncate">{user.isDemo ? t.topBar.demoMode : user.email}</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>{t.topBar.signOut}</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 lg:pl-[260px] flex flex-col min-w-0">
        {/* Top Bar (3 clean zones, compact 56px on mobile) */}
        <header className="sticky top-0 z-30 h-14 lg:h-16 px-4 sm:px-6 lg:px-8 bg-[var(--bg-canvas)]/90 backdrop-blur-md border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/file_000000004f688210a76d5866688091b7_2994a4fd.png"
              alt=""
              className="w-8 h-8 rounded-lg bg-black object-contain lg:hidden shrink-0"
            />
            <span className="font-display text-sm sm:text-base font-semibold text-[var(--text-primary)] truncate">
              {navItems.find((i) => i.id === activeTab)?.label}
            </span>
          </div>

          <div className="hidden xl:flex items-center gap-3 text-xs text-[var(--text-muted)] whitespace-nowrap">
            <span>{user.isDemo ? t.topBar.demoMode : t.topBar.verifiedAccount}</span>
            <span aria-hidden="true">·</span>
            <span>{user.referenceCurrency}</span>
            <span aria-hidden="true">·</span>
            <span>{user.country}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="topbar-lang" className="sr-only">
              {t.languageLabel}
            </label>
            <div className="inline-flex items-center gap-1 px-2 min-h-[44px] rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
              <Globe className="w-3.5 h-3.5 text-[var(--accent-secondary)] shrink-0" />
              <select
                id="topbar-lang"
                aria-label={t.languageLabel}
                value={activeLanguage}
                onChange={(e) => handleLanguageSwitch(e.target.value as LanguageCode)}
                className="bg-transparent text-xs font-medium text-[var(--text-primary)] focus:outline-none cursor-pointer"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code} className="bg-[var(--bg-surface)] text-[var(--text-primary)]">
                    {l.code.toUpperCase()} · {l.nativeName}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={theme === 'dark' ? t.themeLight : t.themeDark}
              title={theme === 'dark' ? t.themeLight : t.themeDark}
              className="min-w-[44px] min-h-[44px] px-2.5 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-[var(--accent-primary)]" />
              )}
              <span className="hidden md:inline">{theme === 'dark' ? t.themeLight : t.themeDark}</span>
            </button>

            <PWAInstallButton installLabel={t.topBar.installApp} mobileLabel={t.topBar.mobileApp} />

            <button
              type="button"
              onClick={() => setActiveTab('transfers')}
              className="hidden sm:inline-flex items-center min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white whitespace-nowrap transition-colors"
            >
              {t.topBar.newTransfer}
            </button>
          </div>
        </header>

        {/* Scrollable Content Viewport */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10 max-w-[1440px] w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewView
              user={user}
              summary={summary}
              ledger={ledger}
              exchanges={exchanges}
              wallets={wallets}
              missions={missions}
              latestReport={reports[0] ?? null}
              loading={loadingData}
              onNavigate={(tab) => setActiveTab(tab)}
              onRefresh={() => loadWorkspaceData().catch(() => {})}
            />
          )}
          {activeTab === 'exchanges' && (
            <ExchangesView
              user={user}
              exchanges={exchanges}
              onChanged={() => loadWorkspaceData().catch(() => {})}
            />
          )}
          {activeTab === 'transfers' && (
            <TransfersView
              user={user}
              wallets={wallets}
              transfers={transfers}
              onChanged={() => loadWorkspaceData().catch(() => {})}
            />
          )}
          {activeTab === 'portfolio' && (
            <PortfolioView
              user={user}
              summary={summary}
              ledger={ledger}
              rewards={rewards}
              onChanged={() => loadWorkspaceData().catch(() => {})}
            />
          )}
          {activeTab === 'capital' && <CapitalSimulationView user={user} />}
          {activeTab === 'opportunities' && (
            <OpportunitiesView
              user={user}
              opportunities={opportunities}
              onChanged={() => loadWorkspaceData().catch(() => {})}
            />
          )}
          {activeTab === 'missions' && (
            <MissionsView
              user={user}
              missions={missions}
              onChanged={() => loadWorkspaceData().catch(() => {})}
            />
          )}
          {activeTab === 'market' && <MarketScannerView user={user} />}
          {activeTab === 'trading' && <TradingLabView user={user} />}
          {activeTab === 'analytics' && <AnalyticsView user={user} />}
          {activeTab === 'bots' && <BotTradingView user={user} />}
          {activeTab === 'real' && <RealTradingView user={user} />}
          {activeTab === 'reports' && (
            <ReportsAssistantView
              user={user}
              reports={reports}
              alerts={alerts}
              onChanged={() => loadWorkspaceData().catch(() => {})}
            />
          )}
          {activeTab === 'settings' && (
            <SettingsView
              user={user}
              theme={theme}
              onThemeChange={(m) => setTheme(m)}
              auditEvents={auditEvents}
              onUpdated={(u) => setUser(u)}
              onLoggedOut={() => setUser(null)}
            />
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Thumb-Zone Navigation Bar */}
      <nav
        aria-label="Navigation mobile"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[var(--bg-surface)]/95 backdrop-blur-md border-t border-[var(--border-subtle)] pb-safe"
      >
        <div className="grid grid-cols-5 h-16 items-center">
          {mobilePrimaryTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setMobileMenuOpen(false);
                }}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-1 ${
                  active ? 'text-[var(--accent-primary)] font-semibold' : 'text-[var(--text-muted)]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-medium tracking-tight">{tab.shortLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 ${
              mobileMenuOpen ? 'text-[var(--accent-primary)] font-semibold' : 'text-[var(--text-muted)]'
            }`}
          >
            <Menu className="w-5 h-5" />
            <span className="text-[10px] font-medium tracking-tight">{t.nav.more}</span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" Bottom Sheet Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end">
          <div className="w-full rounded-t-3xl bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] p-5 pb-safe space-y-4 max-h-[82vh] overflow-y-auto shadow-2xl">
            <div className="w-10 h-1.5 bg-[var(--border-strong)] rounded-full mx-auto" />
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">{t.topBar.allModules}</h2>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setMobileMenuOpen(false)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`min-h-[48px] px-3.5 rounded-xl border flex items-center gap-2.5 text-left text-xs font-medium ${
                      active
                        ? 'bg-[var(--bg-elevated)] border-[var(--accent-primary)] text-[var(--text-primary)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <Icon className="w-4 h-4 text-[var(--accent-secondary)] shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full min-h-[44px] rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-500/40 text-xs font-medium text-red-800 dark:text-red-200 flex items-center justify-center gap-2"
            >
              <LogOut className="w-4 h-4" />
              <span>{t.topBar.signOut}</span>
            </button>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
