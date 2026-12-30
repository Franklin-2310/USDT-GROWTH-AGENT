import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  CreditCard,
  Download,
  FileText,
  LayoutDashboard,
  LineChart,
  LogOut,
  RefreshCw,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type {
  AdminAnalyticsRunsList,
  AdminAuditList,
  AdminDashboardData,
  AdminMe,
  AdminPaymentsData,
  AdminPermission,
  AdminRole,
  AdminServicesData,
  AdminSettingsData,
  AdminSubscriptionsData,
  AdminUserDetail,
  AdminUserRow,
  AnalyticsRunKind,
  PlanId,
} from '../types/domain';

const TOKEN_KEY = 'uga_admin_token';

const ROLE_LABEL: Record<AdminRole, string> = {
  SUPER_ADMIN: 'Super administrateur',
  BUSINESS: 'Business',
  SUPPORT: 'Support',
  TECHNICAL: 'Technique',
  AUDITOR: 'Auditeur',
};

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Actif',
  EXPIRED: 'Expiré',
  NONE: 'Aucun',
  PENDING: 'En attente',
  FINISHED: 'Confirmé',
  PARTIALLY_PAID: 'Partiel',
  FAILED: 'Échoué',
  REFUNDED: 'Remboursé',
  MISMATCH: 'Incohérence',
  INVOICE_FAILED: 'Facture échouée',
  SUCCESS: 'Succès',
  PARTIAL: 'Partiel',
  UP: 'Disponible',
  DOWN: 'Indisponible',
  DEGRADED: 'Dégradé',
  NOT_CONFIGURED: 'Non configuré',
  UNKNOWN: 'Inconnu',
  ACTIVATED: 'Activé',
  NOT_ACTIVATED: 'Non activé',
};

const PLAN_LABEL: Record<PlanId, string> = { FREE: 'Free', PRO: 'Pro', VIP: 'VIP' };

const ANALYTICS_KIND_LABEL: Record<AnalyticsRunKind, string> = {
  VALIDATION: 'Validation de backtest',
  RISK: 'Gestion du risque',
  MARKET: 'Recherche de marché',
  COMPARISON: 'Comparaison des modèles',
  REPORT: 'Rapport',
};

type AdminView = 'dashboard' | 'users' | 'subscriptions' | 'payments' | 'services' | 'audit' | 'analytics' | 'security' | 'settings';

const VIEW_PERMISSION: Record<AdminView, AdminPermission> = {
  dashboard: 'dashboard.view',
  users: 'users.view',
  subscriptions: 'subscriptions.view',
  payments: 'payments.view',
  services: 'services.view',
  audit: 'audit.view',
  analytics: 'audit.view',
  security: 'dashboard.view',
  settings: 'admins.manage',
};

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function adminApi<T>(path: string, opts: { method?: string; body?: unknown; token?: string | null } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await fetch(path, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    cache: 'no-store',
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const message = (json as { error?: string } | null)?.error || `Erreur HTTP ${res.status}`;
    throw new ApiError(res.status, message);
  }
  return json as T;
}

async function downloadAdminCsv(path: string, token: string, fallbackName: string): Promise<void> {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
  if (!res.ok) {
    let message = `Erreur HTTP ${res.status}`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json?.error) message = json.error;
    } catch {
      // réponse non JSON
    }
    throw new ApiError(res.status, message);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = /filename="([^"]+)"/.exec(disposition);
  const filename = match?.[1] || fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}

function fmtDay(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('fr-FR');
}

function fmtUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${value.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`;
}

function Badge({ children, tone = 'neutral' }: { children: React.ReactNode; tone?: 'neutral' | 'ok' | 'warn' | 'error' }) {
  const cls =
    tone === 'ok'
      ? 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-500/40'
      : tone === 'warn'
        ? 'bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-500/40'
        : tone === 'error'
          ? 'bg-red-50 text-red-800 border-red-300 dark:bg-red-950/40 dark:text-red-300 dark:border-red-500/40'
          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-strong)]';
  return <span className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap ${cls}`}>{children}</span>;
}

function statusTone(status: string | null | undefined): 'neutral' | 'ok' | 'warn' | 'error' {
  if (!status) return 'neutral';
  if (['ACTIVE', 'FINISHED', 'SUCCESS', 'UP', 'ACTIVATED'].includes(status)) return 'ok';
  if (['PENDING', 'PARTIAL', 'PARTIALLY_PAID', 'DEGRADED', 'UNKNOWN', 'MISMATCH'].includes(status)) return 'warn';
  if (['FAILED', 'REFUNDED', 'EXPIRED', 'DOWN', 'INVOICE_FAILED', 'NOT_ACTIVATED'].includes(status)) return 'error';
  return 'neutral';
}

function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/35 border border-red-300 dark:border-red-500/40 text-xs text-red-800 dark:text-red-300">
      {message}
    </div>
  );
}

function Notice({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="status" className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-300 dark:border-emerald-500/40 text-xs text-emerald-800 dark:text-emerald-300">
      {message}
    </div>
  );
}

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="p-4 sm:p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
      <div>
        <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-[var(--text-muted)]">{subtitle}</p>}
      </div>
      {children}
    </section>
  );
}

function Pager({ page, pageSize, total, onChange }: { page: number; pageSize: number; total: number; onChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
      <span>
        {total === 0 ? '0 résultat' : `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)} sur ${total}`}
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          className="min-h-[36px] px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] disabled:opacity-50"
        >
          Précédent
        </button>
        <span className="self-center">
          Page {page} / {pages}
        </span>
        <button
          type="button"
          disabled={page >= pages}
          onClick={() => onChange(page + 1)}
          className="min-h-[36px] px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] disabled:opacity-50"
        >
          Suivant
        </button>
      </div>
    </div>
  );
}

const inputClass =
  'w-full min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]';
const selectClass = inputClass;

function LoginScreen({ onLogin }: { onLogin: (token: string, me: AdminMe) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await adminApi<{ token: string } & AdminMe>('/api/admin/auth/login', {
        method: 'POST',
        body: { email, password, mfaCode: mfaCode.trim() || undefined },
      });
      onLogin(res.token, { admin: res.admin, permissions: res.permissions });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connexion impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[var(--bg-canvas)]">
      <main className="w-full max-w-md p-6 sm:p-8 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-[var(--accent-primary)]" aria-hidden="true" />
          <span className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">Accès privé</span>
        </div>
        <div>
          <h1 className="font-display text-2xl font-bold text-[var(--text-primary)]">Console d’administration</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Growth Agent for USDT. Réservée aux administrateurs autorisés. Aucune donnée client n’est accessible sans session administrateur.
          </p>
        </div>
        <ErrorBox message={error} />
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <label className="block text-xs space-y-1">
            <span className="text-[var(--text-secondary)] font-medium">Adresse e-mail</span>
            <input
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block text-xs space-y-1">
            <span className="text-[var(--text-secondary)] font-medium">Mot de passe</span>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="block text-xs space-y-1">
            <span className="text-[var(--text-secondary)] font-medium">Code MFA (si activée)</span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="Code 6 chiffres ou code de secours"
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value)}
              className={inputClass}
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-sm font-semibold text-white disabled:opacity-60"
          >
            {busy ? 'Connexion…' : 'Se connecter'}
          </button>
        </form>
        <p className="text-[11px] text-[var(--text-muted)]">
          Session de 12 h, stockée uniquement dans cet onglet. Les droits sont vérifiés côté serveur pour chaque opération. Aucun rôle ne permet de déplacer des fonds.
        </p>
      </main>
    </div>
  );
}

// ── Tableau de bord ──────────────────────────────────────────

function DashboardView({ token }: { token: string }) {
  const [months, setMonths] = useState(12);
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await adminApi<AdminDashboardData>(`/api/admin/dashboard?months=${months}`, { token }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, [months, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const maxMrr = Math.max(1, ...(data?.mrrSeries.map((p) => p.mrrUsd) ?? [0]));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">Vue générale</h1>
          <p className="text-xs text-[var(--text-muted)]">
            {data ? `Données au ${fmtDate(data.generatedAtUtc)} · ${data.currency} · fuseau ${data.timezone}` : 'Chargement…'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-[var(--text-secondary)]">
            Période{' '}
            <select
              value={months}
              onChange={(e) => setMonths(Number(e.target.value))}
              className="ml-1 min-h-[36px] px-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
            >
              <option value={3}>3 mois</option>
              <option value={6}>6 mois</option>
              <option value={12}>12 mois</option>
              <option value={24}>24 mois</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="min-h-[36px] px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Actualiser
          </button>
        </div>
      </div>
      <ErrorBox message={error} />
      {loading && !data ? (
        <p className="text-sm text-[var(--text-muted)]">Chargement des indicateurs…</p>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'MRR', value: fmtUsd(data.mrrUsd), hint: 'Abonnements payants actifs, hors accès offerts' },
              { label: 'Abonnés payants actifs', value: String(data.activePaidSubscribers), hint: 'Comptes réels distincts' },
              {
                label: 'Utilisateurs inscrits',
                value: String(data.registeredUsers),
                hint: `${data.demoAccounts} compte(s) DEMO séparé(s)`,
              },
              {
                label: 'Conversion payante',
                value: data.paidConversionPct === null ? 'Non disponible' : `${data.paidConversionPct} %`,
                hint: 'Abonnés actifs / inscrits réels',
              },
            ].map((card) => (
              <div key={card.label} className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                <p className="text-xs text-[var(--text-muted)]">{card.label}</p>
                <p className="mt-1 font-mono text-xl font-bold text-[var(--text-primary)] tabular-nums">{card.value}</p>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">{card.hint}</p>
              </div>
            ))}
          </div>

          <Panel title="Évolution mensuelle du MRR" subtitle="Reconstruction depuis les périodes d’abonnement conservées (UTC).">
            <div className="overflow-x-auto">
              <svg
                viewBox="0 0 640 200"
                role="img"
                aria-label={`Courbe du MRR sur ${data.periodMonths} mois. Dernière valeur : ${data.mrrUsd} USD.`}
                className="w-full min-w-[520px] h-48"
              >
                <line x1="36" y1="170" x2="630" y2="170" stroke="var(--border-strong)" strokeWidth="1" />
                {data.mrrSeries.map((point, index) => {
                  const count = data.mrrSeries.length;
                  const slot = 580 / Math.max(1, count);
                  const barW = Math.max(8, Math.min(38, slot - 8));
                  const x = 42 + index * slot + (slot - barW) / 2;
                  const h = Math.max(1, (point.mrrUsd / maxMrr) * 140);
                  return (
                    <g key={point.month}>
                      <rect x={x} y={170 - h} width={barW} height={h} rx="3" fill="var(--accent-primary)" opacity="0.85">
                        <title>{`${point.month} : ${point.mrrUsd} USD`}</title>
                      </rect>
                      {(index === 0 || index === count - 1 || index % Math.ceil(count / 6) === 0) && (
                        <text x={x + barW / 2} y="188" textAnchor="middle" fontSize="9" fill="var(--text-muted)">
                          {point.month.slice(2)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
            <details className="text-xs text-[var(--text-secondary)]">
              <summary className="cursor-pointer">Détail par mois</summary>
              <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {data.mrrSeries.map((point) => (
                  <div key={point.month} className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <span className="text-[var(--text-muted)]">{point.month}</span>
                    <span className="block font-mono text-[var(--text-primary)]">{fmtUsd(point.mrrUsd)}</span>
                  </div>
                ))}
              </div>
            </details>
          </Panel>

          <Panel title="Événements récents" subtitle="Dernières actions administratives journalisées.">
            {data.recentEvents.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Aucun événement administratif pour le moment.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Acteur</th>
                      <th className="py-2 pr-3">Action</th>
                      <th className="py-2 pr-3">Objet</th>
                      <th className="py-2 pr-3">Résultat</th>
                      <th className="py-2">Motif</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentEvents.map((event) => (
                      <tr key={event.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(event.createdAtUtc)}</td>
                        <td className="py-2 pr-3">{event.actorEmailMasked}</td>
                        <td className="py-2 pr-3 font-mono">{event.action}</td>
                        <td className="py-2 pr-3 font-mono">
                          {event.objectType}
                          {event.objectId ? ` · ${event.objectId.slice(0, 14)}` : ''}
                        </td>
                        <td className="py-2 pr-3">
                          <Badge tone={event.result === 'SUCCESS' ? 'ok' : 'error'}>{event.result}</Badge>
                        </td>
                        <td className="py-2 text-[var(--text-muted)]">{event.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <ul className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] space-y-1 list-disc pl-6">
            {data.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

// ── Utilisateurs ─────────────────────────────────────────────

function UsersView({ token, me }: { token: string; me: AdminMe }) {
  const canAct = me.permissions.includes('users.act');
  const canGrant = me.permissions.includes('subscriptions.grant');
  const [rows, setRows] = useState<AdminUserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [plan, setPlan] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [grantPlan, setGrantPlan] = useState<'PRO' | 'VIP'>('PRO');
  const [grantEnd, setGrantEnd] = useState('');
  const [grantReason, setGrantReason] = useState('');
  const [grantConfirm, setGrantConfirm] = useState(false);

  const pageSize = 20;

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (appliedQ) params.set('q', appliedQ);
      if (plan !== 'ALL') params.set('plan', plan);
      if (status !== 'ALL') params.set('status', status);
      const res = await adminApi<{ rows: AdminUserRow[]; total: number }>(`/api/admin/users?${params.toString()}`, { token });
      setRows(res.rows);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, [appliedQ, page, plan, status, token]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const loadDetail = useCallback(
    async (id: string) => {
      setDetailId(id);
      setDetail(null);
      setDetailError(null);
      setActionErr(null);
      setActionMsg(null);
      try {
        setDetail(await adminApi<AdminUserDetail>(`/api/admin/users/${encodeURIComponent(id)}`, { token }));
      } catch (err) {
        setDetailError(err instanceof Error ? err.message : 'Détail indisponible.');
      }
    },
    [token]
  );

  const runAction = async (path: string, body: unknown, success: string) => {
    if (!detailId) return;
    setBusy(true);
    setActionErr(null);
    setActionMsg(null);
    try {
      await adminApi(path, { method: 'POST', body, token });
      setActionMsg(success);
      setReason('');
      setConfirm(false);
      setGrantReason('');
      setGrantConfirm(false);
      setGrantEnd('');
      await loadUsers();
      await loadDetail(detailId);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Action impossible.');
      setActionMsg(null);
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (appliedQ) params.set('q', appliedQ);
      if (plan !== 'ALL') params.set('plan', plan);
      if (status !== 'ALL') params.set('status', status);
      const qs = params.toString();
      await downloadAdminCsv(`/api/admin/export/users.csv${qs ? `?${qs}` : ''}`, token, 'utilisateurs.csv');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export impossible.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">Utilisateurs</h1>
          <p className="text-xs text-[var(--text-muted)]">Recherche par identifiant ou e-mail, filtres par plan et statut. Actions soumises à votre rôle et journalisées.</p>
        </div>
        <button
          type="button"
          onClick={() => void exportCsv()}
          disabled={exporting}
          className="min-h-[36px] px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          {exporting ? 'Export…' : 'Exporter en CSV'}
        </button>
      </div>
      <ErrorBox message={error} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setAppliedQ(q.trim());
        }}
        className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
      >
        <label className="block text-xs space-y-1">
          <span className="text-[var(--text-secondary)] font-medium">Recherche</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Identifiant ou e-mail" className={inputClass} />
        </label>
        <label className="block text-xs space-y-1">
          <span className="text-[var(--text-secondary)] font-medium">Plan</span>
          <select value={plan} onChange={(e) => { setPage(1); setPlan(e.target.value); }} className={selectClass}>
            <option value="ALL">Tous</option>
            <option value="FREE">Free</option>
            <option value="PRO">Pro</option>
            <option value="VIP">VIP</option>
          </select>
        </label>
        <label className="block text-xs space-y-1">
          <span className="text-[var(--text-secondary)] font-medium">Statut</span>
          <select value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }} className={selectClass}>
            <option value="ALL">Tous</option>
            <option value="ACTIVE">Abonnement actif</option>
            <option value="EXPIRED">Abonnement expiré</option>
            <option value="FREE">Free sans abonnement</option>
            <option value="SUSPENDED">Suspendu</option>
            <option value="DEMO">Démo</option>
          </select>
        </label>
        <button
          type="submit"
          className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white"
        >
          Appliquer les filtres
        </button>
      </form>

      <Panel title={`Comptes (${total})`}>
        {loading ? (
          <p className="text-xs text-[var(--text-muted)]">Chargement des comptes…</p>
        ) : rows.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">Aucun compte ne correspond aux filtres.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[var(--text-muted)]">
                  <th className="py-2 pr-3">Identifiant</th>
                  <th className="py-2 pr-3">E-mail</th>
                  <th className="py-2 pr-3">Plan</th>
                  <th className="py-2 pr-3">Statut</th>
                  <th className="py-2 pr-3">Inscription</th>
                  <th className="py-2 pr-3">Expiration</th>
                  <th className="py-2 pr-3">Dernière activité</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <td className="py-2 pr-3 font-mono text-[10px]">{row.id.slice(0, 14)}…</td>
                    <td className="py-2 pr-3 text-[var(--text-primary)]">
                      {row.email}
                      {row.isDemo && <span className="ml-1.5 align-middle"><Badge>DEMO</Badge></span>}
                    </td>
                    <td className="py-2 pr-3">
                      <Badge tone={row.plan === 'VIP' ? 'ok' : row.plan === 'PRO' ? 'neutral' : 'neutral'}>{PLAN_LABEL[row.plan]}</Badge>
                    </td>
                    <td className="py-2 pr-3">
                      {row.suspended ? (
                        <Badge tone="error">Suspendu</Badge>
                      ) : (
                        <Badge tone={statusTone(row.subscriptionStatus)}>{STATUS_LABEL[row.subscriptionStatus] ?? row.subscriptionStatus}</Badge>
                      )}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDay(row.createdAtUtc)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDay(row.currentPeriodEndUtc)}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(row.lastActiveAtUtc)}</td>
                    <td className="py-2">
                      <button
                        type="button"
                        onClick={() => void loadDetail(row.id)}
                        className="min-h-[36px] px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                      >
                        Détail
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} pageSize={pageSize} total={total} onChange={setPage} />
      </Panel>

      {detailId && (
        <Panel title="Fiche utilisateur" subtitle="Abonnement, paiements, accès offerts, consommation des quotas et événements de support.">
          <ErrorBox message={detailError} />
          {!detail ? (
            !detailError && <p className="text-xs text-[var(--text-muted)]">Chargement de la fiche…</p>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                  <span className="text-[var(--text-muted)]">Compte</span>
                  <p className="font-medium text-[var(--text-primary)] break-all">{detail.user.email}</p>
                  <p className="font-mono text-[10px] text-[var(--text-muted)] break-all">{detail.user.id}</p>
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                    {detail.user.isDemo ? 'Compte DEMO' : 'Compte réel'} · e-mail {detail.user.emailVerified ? 'vérifié' : 'non vérifié'}
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                  <span className="text-[var(--text-muted)]">Plan effectif</span>
                  <p className="font-medium text-[var(--text-primary)]">{PLAN_LABEL[detail.plan]}</p>
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                    Abonnement : {STATUS_LABEL[detail.subscriptionStatus] ?? detail.subscriptionStatus}
                    {detail.subscription ? ` · fin ${fmtDay(detail.subscription.currentPeriodEndUtc)}` : ''}
                  </p>
                  {detail.activeGrant && (
                    <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                      Accès offert {detail.activeGrant.plan} jusqu’au {fmtDay(detail.activeGrant.endUtc)}
                    </p>
                  )}
                </div>
                <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                  <span className="text-[var(--text-muted)]">Suspension</span>
                  <p className="font-medium text-[var(--text-primary)]">{detail.suspended ? 'Suspendu' : 'Actif'}</p>
                  {detail.suspended && (
                    <p className="mt-1 text-[11px] text-red-700 dark:text-red-400">
                      {fmtDate(detail.suspendedAtUtc)} · {detail.suspensionReason}
                    </p>
                  )}
                </div>
                <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                  <span className="text-[var(--text-muted)]">Quotas du jour ({detail.usage.dayKey})</span>
                  <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                    Scans {detail.usage.scansUsed}/{detail.limits.scansPerDay} · Backtests {detail.usage.backtestsUsed}/{detail.limits.backtestsPerDay} · IA {detail.usage.aiUsed}/{detail.limits.aiQuestionsPerDay} · News {detail.usage.newsUsed}/{detail.limits.newsSearchesPerDay}
                  </p>
                  <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                    Analyses : validation {detail.usage.analyticsValidationUsed}/{detail.limits.analyticsValidationPerDay} · marché {detail.usage.analyticsMarketUsed}/{detail.limits.analyticsMarketPerDay} · comparaison {detail.usage.analyticsComparisonUsed}/{detail.limits.analyticsComparisonPerDay} · rapport {detail.usage.analyticsReportUsed}/{detail.limits.analyticsReportPerDay}
                  </p>
                </div>
              </div>

              <Notice message={actionMsg} />
              <ErrorBox message={actionErr} />

              {canAct && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2 text-xs">
                    <h3 className="font-semibold text-[var(--text-primary)]">{detail.suspended ? 'Réactiver le compte' : 'Suspendre le compte'}</h3>
                    <label className="block space-y-1">
                      <span className="text-[var(--text-secondary)]">Motif obligatoire</span>
                      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. Fraude signalée, demande support…" className={inputClass} />
                    </label>
                    <label className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                      <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
                      Je confirme cette action (journalisée)
                    </label>
                    <button
                      type="button"
                      disabled={busy || reason.trim().length < 5 || !confirm}
                      onClick={() =>
                        void runAction(
                          `/api/admin/users/${encodeURIComponent(detail.user.id)}/${detail.suspended ? 'reactivate' : 'suspend'}`,
                          { reason, confirm },
                          detail.suspended ? 'Compte réactivé.' : 'Compte suspendu et sessions révoquées.'
                        )
                      }
                      className={`min-h-[44px] px-4 rounded-[10px] text-xs font-semibold text-white disabled:opacity-60 ${detail.suspended ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-red-600 hover:bg-red-700'}`}
                    >
                      {detail.suspended ? 'Réactiver' : 'Suspendre'}
                    </button>
                  </div>

                  {canGrant && !detail.user.isDemo && (
                    <div className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2 text-xs">
                      <h3 className="font-semibold text-[var(--text-primary)]">Attribuer un accès offert (hors encaissement)</h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="block space-y-1">
                          <span className="text-[var(--text-secondary)]">Plan</span>
                          <select value={grantPlan} onChange={(e) => setGrantPlan(e.target.value as 'PRO' | 'VIP')} className={selectClass}>
                            <option value="PRO">Pro</option>
                            <option value="VIP">VIP</option>
                          </select>
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[var(--text-secondary)]">Fin (date)</span>
                          <input type="date" value={grantEnd} onChange={(e) => setGrantEnd(e.target.value)} className={inputClass} />
                        </label>
                      </div>
                      <label className="block space-y-1">
                        <span className="text-[var(--text-secondary)]">Motif obligatoire</span>
                        <input value={grantReason} onChange={(e) => setGrantReason(e.target.value)} placeholder="Ex. Geste commercial, partenariat…" className={inputClass} />
                      </label>
                      <label className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                        <input type="checkbox" checked={grantConfirm} onChange={(e) => setGrantConfirm(e.target.checked)} />
                        Je confirme : accès offert, aucun paiement créé
                      </label>
                      <button
                        type="button"
                        disabled={busy || !grantEnd || grantReason.trim().length < 5 || !grantConfirm}
                        onClick={() =>
                          void runAction(
                            `/api/admin/users/${encodeURIComponent(detail.user.id)}/grant-plan`,
                            {
                              plan: grantPlan,
                              endUtc: new Date(`${grantEnd}T23:59:59.999Z`).toISOString(),
                              reason: grantReason,
                              confirm: grantConfirm,
                            },
                            'Accès offert enregistré (hors encaissement).'
                          )
                        }
                        className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white disabled:opacity-60"
                      >
                        Attribuer l’accès offert
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div className="space-y-2 text-xs">
                  <h3 className="font-semibold text-[var(--text-primary)]">Paiements commerciaux ({detail.payments.length})</h3>
                  {detail.payments.length === 0 ? (
                    <p className="text-[var(--text-muted)]">Aucun paiement enregistré.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="text-left text-[var(--text-muted)]">
                            <th className="py-1.5 pr-2">Date</th>
                            <th className="py-1.5 pr-2">Plan</th>
                            <th className="py-1.5 pr-2">Montant</th>
                            <th className="py-1.5">Statut</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.payments.map((p) => (
                            <tr key={p.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                              <td className="py-1.5 pr-2">{fmtDay(p.createdAtUtc)}</td>
                              <td className="py-1.5 pr-2">{p.plan}</td>
                              <td className="py-1.5 pr-2 font-mono">{fmtUsd(p.amountUsd)}</td>
                              <td className="py-1.5"><Badge tone={statusTone(p.status)}>{STATUS_LABEL[p.status] ?? p.status}</Badge></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
                <div className="space-y-2 text-xs">
                  <h3 className="font-semibold text-[var(--text-primary)]">Accès offerts ({detail.grants.length})</h3>
                  {detail.grants.length === 0 ? (
                    <p className="text-[var(--text-muted)]">Aucun accès offert.</p>
                  ) : (
                    <ul className="space-y-1.5 text-[var(--text-secondary)]">
                      {detail.grants.map((g) => (
                        <li key={g.id} className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                          <Badge tone={g.revokedAtUtc ? 'error' : 'warn'}>{g.plan}</Badge>{' '}
                          {fmtDay(g.startUtc)} → {fmtDay(g.endUtc)} · {g.reason}
                          {g.revokedAtUtc && <span className="block text-[10px] text-red-700 dark:text-red-400">Révoqué : {g.revokeReason}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <h3 className="font-semibold text-[var(--text-primary)]">Événements du compte ({detail.auditEvents.length})</h3>
                {detail.auditEvents.length === 0 ? (
                  <p className="text-[var(--text-muted)]">Aucun événement.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-[var(--text-muted)]">
                          <th className="py-1.5 pr-2">Date</th>
                          <th className="py-1.5 pr-2">Action</th>
                          <th className="py-1.5 pr-2">Résultat</th>
                          <th className="py-1.5">Détail</th>
                        </tr>
                      </thead>
                      <tbody>
                        {detail.auditEvents.map((e) => (
                          <tr key={e.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                            <td className="py-1.5 pr-2 whitespace-nowrap">{fmtDate(e.timestampUtc)}</td>
                            <td className="py-1.5 pr-2 font-mono">{e.action}</td>
                            <td className="py-1.5 pr-2">{e.result}</td>
                            <td className="py-1.5 text-[var(--text-muted)]">{e.detail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}

// ── Abonnements ──────────────────────────────────────────────

function SubscriptionsView({ token, me }: { token: string; me: AdminMe }) {
  const canGrant = me.permissions.includes('subscriptions.grant');
  const [data, setData] = useState<AdminSubscriptionsData | null>(null);
  const [plan, setPlan] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pageSize = 20;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (plan !== 'ALL') params.set('plan', plan);
      if (status !== 'ALL') params.set('status', status);
      setData(await adminApi<AdminSubscriptionsData>(`/api/admin/subscriptions?${params.toString()}`, { token }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, [page, plan, status, token]);

  useEffect(() => {
    void load();
  }, [load]);

  const revokeGrant = async (id: string) => {
    const reason = window.prompt('Motif de révocation de l’accès offert (5 caractères minimum) :');
    if (!reason || reason.trim().length < 5) return;
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await adminApi(`/api/admin/grants/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: { reason }, token });
      setMsg('Accès offert révoqué.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Révocation impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">Abonnements</h1>
        <p className="text-xs text-[var(--text-muted)]">Plans et quotas réellement définis dans le produit. Périodes de 30 jours, sans prélèvement automatique supposé.</p>
      </div>
      <ErrorBox message={error} />
      <Notice message={msg} />
      {data && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {data.plans.map((p) => (
              <div key={p.plan} className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">{p.label}</h2>
                  <Badge>{p.version}</Badge>
                </div>
                <p className="font-mono text-lg text-[var(--text-primary)]">{p.plan === 'FREE' ? '0 USD' : `${p.priceUsd} USD / ${p.periodDays} j`}</p>
                <p className="text-[var(--text-muted)]">
                  Exchanges {p.limits.exchanges} · Robots sim. {p.limits.simulationRobots} · Robots réels {p.limits.realRobots} · Scans {p.limits.scansPerDay}/j · Backtests {p.limits.backtestsPerDay}/j
                </p>
                <p className="text-[var(--text-muted)]">
                  IA {p.limits.aiQuestionsPerDay}/j · News {p.limits.newsSearchesPerDay}/j · Capital réel {p.limits.realCapitalMaxUsdt} USDT ({p.limits.realCapitalMaxPositions} pos.)
                </p>
                <p className="text-[var(--text-muted)]">
                  Analyses : validation {p.limits.analyticsValidationPerDay}/j · marché {p.limits.analyticsMarketPerDay}/j · comparaison {p.limits.analyticsComparisonPerDay}/j · rapport {p.limits.analyticsReportPerDay}/j
                </p>
              </div>
            ))}
          </div>

          <Panel title="Abonnements enregistrés" subtitle="Un enregistrement par compte, prolongé à chaque paiement confirmé (idempotent).">
            <div className="flex flex-wrap gap-3 items-end text-xs">
              <label className="space-y-1">
                <span className="block text-[var(--text-secondary)]">Plan</span>
                <select value={plan} onChange={(e) => { setPage(1); setPlan(e.target.value); }} className={selectClass}>
                  <option value="ALL">Tous</option>
                  <option value="PRO">Pro</option>
                  <option value="VIP">VIP</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-[var(--text-secondary)]">Statut</span>
                <select value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }} className={selectClass}>
                  <option value="ALL">Tous</option>
                  <option value="ACTIVE">Actif</option>
                  <option value="EXPIRED">Expiré</option>
                </select>
              </label>
            </div>
            {loading ? (
              <p className="text-xs text-[var(--text-muted)]">Chargement des abonnements…</p>
            ) : data.rows.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Aucun abonnement enregistré.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Compte</th>
                      <th className="py-2 pr-3">Plan</th>
                      <th className="py-2 pr-3">Statut</th>
                      <th className="py-2 pr-3">Début</th>
                      <th className="py-2 pr-3">Fin</th>
                      <th className="py-2 pr-3">Dernier paiement</th>
                      <th className="py-2 pr-3">Renouvellements</th>
                      <th className="py-2">Mise à jour</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr key={row.userId} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <td className="py-2 pr-3 text-[var(--text-primary)]">
                          {row.email}
                          {row.isDemo && <span className="ml-1.5"><Badge>DEMO</Badge></span>}
                        </td>
                        <td className="py-2 pr-3">{row.plan}</td>
                        <td className="py-2 pr-3"><Badge tone={statusTone(row.status)}>{STATUS_LABEL[row.status] ?? row.status}</Badge></td>
                        <td className="py-2 pr-3 whitespace-nowrap">{fmtDay(row.currentPeriodStartUtc)}</td>
                        <td className="py-2 pr-3 whitespace-nowrap">{fmtDay(row.currentPeriodEndUtc)}</td>
                        <td className="py-2 pr-3">{row.lastPaymentStatus ? STATUS_LABEL[row.lastPaymentStatus] ?? row.lastPaymentStatus : '—'}</td>
                        <td className="py-2 pr-3">{row.renewalCount}</td>
                        <td className="py-2 whitespace-nowrap">{fmtDay(row.updatedAtUtc)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pager page={page} pageSize={pageSize} total={data.total} onChange={setPage} />
          </Panel>

          <Panel title={`Accès offerts (${data.grants.length})`} subtitle="Attributions gratuites : jamais comptées comme encaissements.">
            {data.grants.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Aucun accès offert.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Compte</th>
                      <th className="py-2 pr-3">Plan</th>
                      <th className="py-2 pr-3">Début</th>
                      <th className="py-2 pr-3">Fin</th>
                      <th className="py-2 pr-3">Motif</th>
                      <th className="py-2 pr-3">Auteur</th>
                      <th className="py-2">Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.grants.map((g) => {
                      const expired = Date.parse(g.endUtc) <= Date.now();
                      return (
                        <tr key={g.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                          <td className="py-2 pr-3 text-[var(--text-primary)]">{g.userEmail}</td>
                          <td className="py-2 pr-3">{g.plan}</td>
                          <td className="py-2 pr-3">{fmtDay(g.startUtc)}</td>
                          <td className="py-2 pr-3">{fmtDay(g.endUtc)}</td>
                          <td className="py-2 pr-3">{g.reason}</td>
                          <td className="py-2 pr-3">{g.grantedByEmailMasked}</td>
                          <td className="py-2 pr-3">
                            {g.revokedAtUtc ? (
                              <Badge tone="error">Révoqué</Badge>
                            ) : expired ? (
                              <Badge>Terminé</Badge>
                            ) : (
                              <Badge tone="ok">Actif</Badge>
                            )}
                            {canGrant && !g.revokedAtUtc && !expired && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void revokeGrant(g.id)}
                                className="ml-2 min-h-[32px] px-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[11px] text-[var(--text-primary)] disabled:opacity-60"
                              >
                                Révoquer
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
          </Panel>

          <ul className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] space-y-1 list-disc pl-6">
            {data.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// ── Paiements ────────────────────────────────────────────────

function PaymentsView({ token }: { token: string }) {
  const [data, setData] = useState<AdminPaymentsData | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [plan, setPlan] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const pageSize = 20;

  const exportCsv = async () => {
    setExporting(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (from) params.set('from', `${from}T00:00:00.000Z`);
      if (to) params.set('to', `${to}T23:59:59.999Z`);
      if (plan !== 'ALL') params.set('plan', plan);
      if (status !== 'ALL') params.set('status', status);
      const qs = params.toString();
      await downloadAdminCsv(`/api/admin/export/payments.csv${qs ? `?${qs}` : ''}`, token, 'paiements.csv');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export impossible.');
    } finally {
      setExporting(false);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (from) params.set('from', `${from}T00:00:00.000Z`);
      if (to) params.set('to', `${to}T23:59:59.999Z`);
      if (plan !== 'ALL') params.set('plan', plan);
      if (status !== 'ALL') params.set('status', status);
      setData(await adminApi<AdminPaymentsData>(`/api/admin/payments?${params.toString()}`, { token }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, [from, page, plan, status, to, token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">Paiements et rapprochement</h1>
          <p className="text-xs text-[var(--text-muted)]">Suivi des paiements commerciaux NOWPayments. Les accès offerts sont exclus. Le premier paiement réel reste à valider humainement.</p>
        </div>
        <button
          type="button"
          onClick={() => void exportCsv()}
          disabled={exporting}
          className="min-h-[36px] px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          {exporting ? 'Export…' : 'Exporter en CSV'}
        </button>
      </div>
      <ErrorBox message={error} />
      <div className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end text-xs">
        {[
          { label: 'Du', node: <input type="date" value={from} onChange={(e) => { setPage(1); setFrom(e.target.value); }} className={inputClass} /> },
          { label: 'Au', node: <input type="date" value={to} onChange={(e) => { setPage(1); setTo(e.target.value); }} className={inputClass} /> },
          {
            label: 'Plan',
            node: (
              <select value={plan} onChange={(e) => { setPage(1); setPlan(e.target.value); }} className={selectClass}>
                <option value="ALL">Tous</option>
                <option value="PRO">Pro</option>
                <option value="VIP">VIP</option>
              </select>
            ),
          },
          {
            label: 'Statut',
            node: (
              <select value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }} className={selectClass}>
                <option value="ALL">Tous</option>
                {['PENDING', 'FINISHED', 'PARTIALLY_PAID', 'FAILED', 'REFUNDED', 'EXPIRED', 'INVOICE_FAILED', 'MISMATCH'].map((s) => (
                  <option key={s} value={s}>{STATUS_LABEL[s] ?? s}</option>
                ))}
              </select>
            ),
          },
        ].map((f) => (
          <label key={f.label} className="block space-y-1">
            <span className="text-[var(--text-secondary)] font-medium">{f.label}</span>
            {f.node}
          </label>
        ))}
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="min-h-[44px] px-4 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-primary)] disabled:opacity-60"
        >
          Actualiser
        </button>
      </div>

      {data && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Encaissements confirmés', value: fmtUsd(data.report.confirmedUsd), hint: `${data.report.confirmedCount} paiement(s) confirmé(s)` },
              { label: 'En attente', value: fmtUsd(data.report.pendingUsd), hint: `${data.report.pendingCount} paiement(s) en attente` },
              { label: 'Remboursés', value: fmtUsd(data.report.refundedUsd), hint: `${data.report.refundedCount} remboursement(s) enregistré(s)` },
              { label: 'Anomalies / échecs', value: `${data.report.mismatchCount} / ${data.report.failedCount}`, hint: 'À examiner humainement' },
            ].map((c) => (
              <div key={c.label} className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                <p className="text-xs text-[var(--text-muted)]">{c.label}</p>
                <p className="mt-1 font-mono text-lg font-bold text-[var(--text-primary)] tabular-nums">{c.value}</p>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">{c.hint}</p>
              </div>
            ))}
          </div>

          <Panel title={`Paiements (${data.total})`}>
            {loading ? (
              <p className="text-xs text-[var(--text-muted)]">Chargement des paiements…</p>
            ) : data.rows.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Aucun paiement sur ce filtre.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Référence</th>
                      <th className="py-2 pr-3">Compte</th>
                      <th className="py-2 pr-3">Plan</th>
                      <th className="py-2 pr-3">Attendu</th>
                      <th className="py-2 pr-3">Reçu</th>
                      <th className="py-2 pr-3">Devise</th>
                      <th className="py-2 pr-3">Statut</th>
                      <th className="py-2 pr-3">Activation</th>
                      <th className="py-2">Anomalie</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr key={row.payment.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(row.payment.createdAtUtc)}</td>
                        <td className="py-2 pr-3 font-mono text-[10px]">{row.payment.id.slice(0, 16)}</td>
                        <td className="py-2 pr-3">{row.userEmail}</td>
                        <td className="py-2 pr-3">{row.payment.plan}</td>
                        <td className="py-2 pr-3 font-mono">{fmtUsd(row.expectedAmountUsd)}</td>
                        <td className="py-2 pr-3 font-mono">{fmtUsd(row.payment.amountUsd)}</td>
                        <td className="py-2 pr-3">{row.payment.payCurrency ?? 'USD'}</td>
                        <td className="py-2 pr-3"><Badge tone={statusTone(row.payment.status)}>{STATUS_LABEL[row.payment.status] ?? row.payment.status}</Badge></td>
                        <td className="py-2 pr-3"><Badge tone={row.activation === 'ACTIVATED' ? 'ok' : 'neutral'}>{STATUS_LABEL[row.activation]}</Badge></td>
                        <td className="py-2 text-amber-700 dark:text-amber-400">{row.anomaly ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pager page={page} pageSize={pageSize} total={data.total} onChange={setPage} />
          </Panel>

          <Panel title="Répartition par devise de paiement" subtitle="Montants facturés en USD ; aucune conversion crypto documentée.">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[var(--text-muted)]">
                    <th className="py-2 pr-3">Devise</th>
                    <th className="py-2 pr-3">Nombre</th>
                    <th className="py-2">Montant facturé (USD)</th>
                  </tr>
                </thead>
                <tbody>
                  {data.report.byPayCurrency.map((row) => (
                    <tr key={row.currency} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <td className="py-2 pr-3">{row.currency}</td>
                      <td className="py-2 pr-3">{row.count}</td>
                      <td className="py-2 font-mono">{fmtUsd(row.amountUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <ul className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] space-y-1 list-disc pl-6">
            {data.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// ── État des services ────────────────────────────────────────

function ServicesView({ token }: { token: string }) {
  const [data, setData] = useState<AdminServicesData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await adminApi<AdminServicesData>('/api/admin/services', { token }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">État des services</h1>
          <p className="text-xs text-[var(--text-muted)]">
            {data ? `Vérifié le ${fmtDate(data.generatedAtUtc)}. « Inconnu » si aucune mesure n’existe.` : 'Chargement…'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="min-h-[36px] px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Actualiser
        </button>
      </div>
      <ErrorBox message={error} />
      {loading && !data ? (
        <p className="text-sm text-[var(--text-muted)]">Chargement de l’état des services…</p>
      ) : data ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.services.map((svc) => (
              <div key={svc.id} className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-1 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-semibold text-[var(--text-primary)]">{svc.name}</h2>
                    <p className="text-[11px] text-[var(--text-muted)]">{svc.category}</p>
                  </div>
                  <Badge tone={statusTone(svc.status === 'UNKNOWN' ? null : svc.status)}>{STATUS_LABEL[svc.status] ?? svc.status}</Badge>
                </div>
                <p className="text-[var(--text-secondary)]">{svc.detail}</p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Dernière vérification : {svc.lastCheckedAtUtc ? fmtDate(svc.lastCheckedAtUtc) : 'aucune mesure'}
                  {svc.reference ? ` · Référence : ${svc.reference}` : ''}
                </p>
              </div>
            ))}
          </div>

          <Panel title="Tâches planifiées" subtitle="Uniquement les exécutions enregistrées (rapports de scan). Aucune tâche n’est déclenchée depuis la console.">
            {data.jobs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Aucune exécution planifiée enregistrée.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[var(--text-muted)]">
                      <th className="py-2 pr-3">Tâche</th>
                      <th className="py-2 pr-3">Dernière exécution</th>
                      <th className="py-2 pr-3">Durée</th>
                      <th className="py-2 pr-3">Résultat</th>
                      <th className="py-2 pr-3">Échecs</th>
                      <th className="py-2">Prochaine échéance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.jobs.map((job) => (
                      <tr key={job.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <td className="py-2 pr-3 text-[var(--text-primary)]">{job.name}</td>
                        <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(job.lastRunAtUtc)}</td>
                        <td className="py-2 pr-3 font-mono">{job.durationMs} ms</td>
                        <td className="py-2 pr-3"><Badge tone={statusTone(job.status)}>{STATUS_LABEL[job.status] ?? job.status}</Badge></td>
                        <td className="py-2 pr-3">{job.failures}</td>
                        <td className="py-2">{job.nextDueAtUtc ? fmtDate(job.nextDueAtUtc) : 'inconnue'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <ul className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] space-y-1 list-disc pl-6">
            {data.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

// ── Journal d'activité ───────────────────────────────────────

function AuditView({ token }: { token: string }) {
  const [data, setData] = useState<AdminAuditList | null>(null);
  const [action, setAction] = useState('');
  const [appliedAction, setAppliedAction] = useState('');
  const [actor, setActor] = useState('');
  const [appliedActor, setAppliedActor] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pageSize = 25;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (appliedAction) params.set('action', appliedAction);
      if (appliedActor) params.set('actor', appliedActor);
      setData(await adminApi<AdminAuditList>(`/api/admin/audit?${params.toString()}`, { token }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, [appliedAction, appliedActor, page, token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">Journal d’activité</h1>
        <p className="text-xs text-[var(--text-muted)]">Actions administratives significatives : acteur, date, action, objet, motif, résultat, référence. Aucun secret n’est journalisé.</p>
      </div>
      <ErrorBox message={error} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setAppliedAction(action.trim());
          setAppliedActor(actor.trim());
        }}
        className="p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs"
      >
        <label className="block space-y-1">
          <span className="text-[var(--text-secondary)] font-medium">Action contient</span>
          <input value={action} onChange={(e) => setAction(e.target.value)} placeholder="Ex. ADMIN_USER" className={inputClass} />
        </label>
        <label className="block space-y-1">
          <span className="text-[var(--text-secondary)] font-medium">Acteur (masqué) contient</span>
          <input value={actor} onChange={(e) => setActor(e.target.value)} placeholder="Ex. f***@gmail.com" className={inputClass} />
        </label>
        <button type="submit" className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white">
          Filtrer
        </button>
      </form>
      <Panel title={`Événements (${data?.total ?? 0})`}>
        {loading ? (
          <p className="text-xs text-[var(--text-muted)]">Chargement du journal…</p>
        ) : !data || data.events.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">Aucun événement sur ce filtre.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[var(--text-muted)]">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Acteur</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Objet</th>
                  <th className="py-2 pr-3">Motif</th>
                  <th className="py-2 pr-3">Résultat</th>
                  <th className="py-2">Référence</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((e) => (
                  <tr key={e.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(e.createdAtUtc)}</td>
                    <td className="py-2 pr-3">{e.actorEmailMasked}</td>
                    <td className="py-2 pr-3 font-mono">{e.action}</td>
                    <td className="py-2 pr-3 font-mono text-[10px]">{e.objectType}{e.objectId ? ` · ${e.objectId.slice(0, 14)}` : ''}</td>
                    <td className="py-2 pr-3">{e.reason}</td>
                    <td className="py-2 pr-3"><Badge tone={e.result === 'SUCCESS' ? 'ok' : 'error'}>{e.result}</Badge></td>
                    <td className="py-2 font-mono text-[10px]">{e.reference ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} pageSize={pageSize} total={data?.total ?? 0} onChange={setPage} />
      </Panel>
    </div>
  );
}

// ── Analyses quantitatives (lecture seule) ───────────────────

function AnalyticsAdminView({ token }: { token: string }) {
  const [limit, setLimit] = useState(25);
  const [data, setData] = useState<AdminAnalyticsRunsList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await adminApi<AdminAnalyticsRunsList>(`/api/admin/analytics/runs?limit=${limit}`, { token }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, [limit, token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">Analyses quantitatives</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Lecture seule : dernières analyses du service analytique. Retouche impossible. Les analyses restent séparées du moteur de confiance (22 règles).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-[var(--text-secondary)]">
            Limite{' '}
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="ml-1 min-h-[36px] px-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="min-h-[36px] px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Actualiser
          </button>
        </div>
      </div>
      <ErrorBox message={error} />
      <Panel title={`Analyses (${data?.runs.length ?? 0} sur ${data?.total ?? 0})`} subtitle={data?.note}>
        {loading && !data ? (
          <p className="text-xs text-[var(--text-muted)]">Chargement des analyses…</p>
        ) : !data || data.runs.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">Aucune analyse enregistrée.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[var(--text-muted)]">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Utilisateur</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Titre</th>
                  <th className="py-2 pr-3">Marché</th>
                  <th className="py-2 pr-3">Moteur</th>
                  <th className="py-2 pr-3">Drapeaux</th>
                  <th className="py-2">Simulation</th>
                </tr>
              </thead>
              <tbody>
                {data.runs.map((r) => (
                  <tr key={r.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(r.createdAtUtc)}</td>
                    <td className="py-2 pr-3 font-mono text-[10px]" title={r.userId}>{r.userId.slice(0, 14)}…</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{ANALYTICS_KIND_LABEL[r.kind] ?? r.kind}</td>
                    <td className="py-2 pr-3">{r.title}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{r.symbol ? `${r.symbol}${r.timeframe ? ` · ${r.timeframe}` : ''}` : '—'}</td>
                    <td className="py-2 pr-3 font-mono text-[10px]">{r.engineVersion}</td>
                    <td className="py-2 pr-3">
                      {r.flags.length === 0 ? '—' : (
                        <span className="inline-flex flex-wrap gap-1">
                          {r.flags.map((f) => (
                            <Badge key={f} tone="warn">{f}</Badge>
                          ))}
                        </span>
                      )}
                    </td>
                    <td className="py-2"><Badge tone={r.isSimulationOnly ? 'ok' : 'warn'}>{r.isSimulationOnly ? 'Oui' : 'Non'}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

// ── Ma sécurité (2FA) ────────────────────────────────────────

function SecurityView({ token, me }: { token: string; me: AdminMe }) {
  const [enabled, setEnabled] = useState(Boolean(me.admin.mfaEnabled));
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const startSetup = async () => {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await adminApi<{ secret: string; otpauthUrl: string }>('/api/admin/auth/mfa/setup', { method: 'POST', token });
      setSetup(res);
      setBackupCodes(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Configuration impossible.');
    } finally {
      setBusy(false);
    }
  };

  const enableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await adminApi<{ backupCodes: string[] }>('/api/admin/auth/mfa/enable', {
        method: 'POST',
        body: { code: code.trim() },
        token,
      });
      setEnabled(true);
      setSetup(null);
      setCode('');
      setBackupCodes(res.backupCodes);
      setMsg('MFA activée. Conservez les codes de secours : ils ne sont affichés qu’une seule fois.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Activation impossible.');
    } finally {
      setBusy(false);
    }
  };

  const disableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await adminApi('/api/admin/auth/mfa/disable', {
        method: 'POST',
        body: { password, code: disableCode.trim() },
        token,
      });
      setEnabled(false);
      setPassword('');
      setDisableCode('');
      setSetup(null);
      setBackupCodes(null);
      setMsg('MFA désactivée.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Désactivation impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">Ma sécurité (2FA)</h1>
        <p className="text-xs text-[var(--text-muted)]">Double authentification par application TOTP et codes de secours à usage unique. Optionnelle par administrateur.</p>
      </div>
      <ErrorBox message={error} />
      <Notice message={msg} />

      <Panel title="État de la MFA">
        <p className="text-xs text-[var(--text-secondary)]">
          Statut : <Badge tone={enabled ? 'ok' : 'warn'}>{enabled ? 'Activée' : 'Inactive'}</Badge>
        </p>
        {!enabled && !setup && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void startSetup()}
            className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white disabled:opacity-60"
          >
            Configurer la MFA
          </button>
        )}
      </Panel>

      {setup && !enabled && (
        <Panel title="1. Ajouter la clé à votre application" subtitle="Application d’authentification compatible TOTP (Google Authenticator, Authy, etc.).">
          <div className="space-y-2 text-xs">
            <p className="text-[var(--text-secondary)]">Clé secrète (à saisir manuellement si le QR n’est pas possible) :</p>
            <p className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono text-sm text-[var(--text-primary)] break-all select-all">{setup.secret}</p>
            <p className="text-[var(--text-secondary)]">Lien otpauth :</p>
            <p className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono text-[10px] text-[var(--text-muted)] break-all select-all">{setup.otpauthUrl}</p>
          </div>
          <form onSubmit={(e) => void enableMfa(e)} className="flex flex-wrap items-end gap-2 text-xs">
            <label className="block space-y-1 flex-1 min-w-[200px]">
              <span className="text-[var(--text-secondary)] font-medium">2. Code à 6 chiffres affiché par l’application</span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className={inputClass}
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white disabled:opacity-60"
            >
              Activer la MFA
            </button>
          </form>
        </Panel>
      )}

      {backupCodes && (
        <Panel title="Codes de secours" subtitle="Chaque code ne sert qu’une seule fois. Conservez-les hors ligne, en lieu sûr.">
          <ul className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-xs text-[var(--text-primary)]">
            {backupCodes.map((c) => (
              <li key={c} className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] select-all">{c}</li>
            ))}
          </ul>
        </Panel>
      )}

      {enabled && (
        <Panel title="Désactiver la MFA" subtitle="Mot de passe et code TOTP (ou code de secours) requis.">
          <form onSubmit={(e) => void disableMfa(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
            <label className="block space-y-1">
              <span className="text-[var(--text-secondary)] font-medium">Mot de passe</span>
              <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
            </label>
            <label className="block space-y-1">
              <span className="text-[var(--text-secondary)] font-medium">Code MFA ou code de secours</span>
              <input type="text" required autoComplete="one-time-code" value={disableCode} onChange={(e) => setDisableCode(e.target.value)} className={inputClass} />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] px-4 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-xs font-semibold text-[var(--text-primary)] disabled:opacity-60"
            >
              Désactiver la MFA
            </button>
          </form>
        </Panel>
      )}
    </div>
  );
}

// ── Paramètres administratifs ────────────────────────────────

function SettingsView({ token }: { token: string }) {
  const [data, setData] = useState<AdminSettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<AdminRole>('SUPPORT');
  const [password, setPassword] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await adminApi<AdminSettingsData>('/api/admin/settings', { token }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement impossible.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const createAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await adminApi('/api/admin/admins', { method: 'POST', body: { email, displayName, role, password }, token });
      setMsg('Administrateur créé.');
      setEmail('');
      setDisplayName('');
      setPassword('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Création impossible.');
    } finally {
      setBusy(false);
    }
  };

  const updateAdmin = async (id: string, patch: { role?: AdminRole; active?: boolean }) => {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await adminApi(`/api/admin/admins/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch, token });
      setMsg('Administrateur mis à jour.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mise à jour impossible.');
    } finally {
      setBusy(false);
    }
  };

  const resetMfa = async (id: string) => {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await adminApi(`/api/admin/admins/${encodeURIComponent(id)}/reset-mfa`, { method: 'POST', body: {}, token });
      setMsg('MFA réinitialisée. Les sessions de cet administrateur sont révoquées.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Réinitialisation impossible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-[var(--text-primary)]">Paramètres administratifs</h1>
        <p className="text-xs text-[var(--text-muted)]">Comptes administrateurs, rôles et matrice des permissions. Réservé aux super administrateurs.</p>
      </div>
      <ErrorBox message={error} />
      <Notice message={msg} />
      {loading && !data ? (
        <p className="text-sm text-[var(--text-muted)]">Chargement des paramètres…</p>
      ) : data ? (
        <>
          <Panel title={`Administrateurs (${data.admins.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[var(--text-muted)]">
                    <th className="py-2 pr-3">E-mail</th>
                    <th className="py-2 pr-3">Nom</th>
                    <th className="py-2 pr-3">Rôle</th>
                    <th className="py-2 pr-3">Statut</th>
                    <th className="py-2 pr-3">MFA</th>
                    <th className="py-2 pr-3">Dernière connexion</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data.admins.map((admin) => (
                    <tr key={admin.id} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <td className="py-2 pr-3 text-[var(--text-primary)] break-all">{admin.email}</td>
                      <td className="py-2 pr-3">{admin.displayName}</td>
                      <td className="py-2 pr-3">
                        <label className="sr-only" htmlFor={`role-${admin.id}`}>Rôle de {admin.email}</label>
                        <select
                          id={`role-${admin.id}`}
                          value={admin.role}
                          disabled={busy}
                          onChange={(e) => void updateAdmin(admin.id, { role: e.target.value as AdminRole })}
                          className="min-h-[36px] px-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                        >
                          {data.roles.map((r) => (
                            <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 pr-3"><Badge tone={admin.active ? 'ok' : 'error'}>{admin.active ? 'Actif' : 'Désactivé'}</Badge></td>
                      <td className="py-2 pr-3"><Badge tone={admin.mfaEnabled ? 'ok' : 'neutral'}>{admin.mfaEnabled ? 'Activée' : 'Inactive'}</Badge></td>
                      <td className="py-2 pr-3 whitespace-nowrap">{fmtDate(admin.lastLoginAtUtc)}</td>
                      <td className="py-2">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void updateAdmin(admin.id, { active: !admin.active })}
                            className="min-h-[36px] px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] disabled:opacity-60"
                          >
                            {admin.active ? 'Désactiver' : 'Réactiver'}
                          </button>
                          {admin.mfaEnabled && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void resetMfa(admin.id)}
                              className="min-h-[36px] px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] disabled:opacity-60"
                            >
                              Réinitialiser MFA
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title="Créer un administrateur" subtitle="Mot de passe conforme à la politique de sécurité (12 caractères minimum).">
            <form onSubmit={(e) => void createAdmin(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end text-xs">
              <label className="block space-y-1">
                <span className="text-[var(--text-secondary)] font-medium">E-mail</span>
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} />
              </label>
              <label className="block space-y-1">
                <span className="text-[var(--text-secondary)] font-medium">Nom affiché</span>
                <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} className={inputClass} />
              </label>
              <label className="block space-y-1">
                <span className="text-[var(--text-secondary)] font-medium">Rôle</span>
                <select value={role} onChange={(e) => setRole(e.target.value as AdminRole)} className={selectClass}>
                  {data.roles.map((r) => (
                    <option key={r} value={r}>{ROLE_LABEL[r]}</option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[var(--text-secondary)] font-medium">Mot de passe temporaire</span>
                <input type="password" required minLength={12} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs font-semibold text-white disabled:opacity-60 sm:col-span-2 lg:col-span-4 lg:w-fit"
              >
                Créer le compte administrateur
              </button>
            </form>
          </Panel>

          <Panel title="Matrice des permissions" subtitle="Appliquée côté serveur pour chaque route. L’interface masque seulement les écrans non autorisés.">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[var(--text-muted)]">
                    <th className="py-2 pr-3">Permission</th>
                    {data.roles.map((r) => (
                      <th key={r} className="py-2 pr-3 text-center">{ROLE_LABEL[r]}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.permissions.map((perm) => (
                    <tr key={perm} className="border-t border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <td className="py-2 pr-3 font-mono">{perm}</td>
                      {data.roles.map((r) => (
                        <td key={r} className="py-2 pr-3 text-center">
                          {data.matrix[r]?.includes(perm) ? <span aria-label="autorisé" className="text-emerald-700 dark:text-emerald-400">✓</span> : <span aria-label="refusé" className="text-[var(--text-muted)]">—</span>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <ul className="p-4 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] space-y-1 list-disc pl-6">
            {data.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

// ── Application ──────────────────────────────────────────────

const NAV_ITEMS: Array<{ id: AdminView; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Vue générale', icon: LayoutDashboard },
  { id: 'users', label: 'Utilisateurs', icon: Users },
  { id: 'subscriptions', label: 'Abonnements', icon: CreditCard },
  { id: 'payments', label: 'Paiements', icon: BarChart3 },
  { id: 'services', label: 'État des services', icon: Activity },
  { id: 'audit', label: 'Journal d’activité', icon: FileText },
  { id: 'analytics', label: 'Analyses quantitatives', icon: LineChart },
  { id: 'security', label: 'Ma sécurité (2FA)', icon: ShieldCheck },
  { id: 'settings', label: 'Paramètres', icon: Settings },
];

export function AdminApp() {
  const [token, setToken] = useState<string | null>(() => {
    try {
      return window.sessionStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  });
  const [me, setMe] = useState<AdminMe | null>(null);
  const [checking, setChecking] = useState(Boolean(token));
  const [view, setView] = useState<AdminView>('dashboard');
  const [menuOpen, setMenuOpen] = useState(false);

  const logout = useCallback(() => {
    if (token) {
      void adminApi('/api/admin/auth/logout', { method: 'POST', token }).catch(() => undefined);
    }
    try {
      window.sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      // stockage indisponible
    }
    setToken(null);
    setMe(null);
    setView('dashboard');
  }, [token]);

  useEffect(() => {
    if (!token) {
      setChecking(false);
      return;
    }
    let cancelled = false;
    setChecking(true);
    adminApi<AdminMe>('/api/admin/auth/me', { token })
      .then((res) => {
        if (cancelled) return;
        setMe(res);
        const firstAllowed = NAV_ITEMS.find((item) => res.permissions.includes(VIEW_PERMISSION[item.id]));
        if (firstAllowed) setView(firstAllowed.id);
      })
      .catch(() => {
        if (cancelled) return;
        try {
          window.sessionStorage.removeItem(TOKEN_KEY);
        } catch {
          // stockage indisponible
        }
        setToken(null);
        setMe(null);
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleLogin = (nextToken: string, nextMe: AdminMe) => {
    try {
      window.sessionStorage.setItem(TOKEN_KEY, nextToken);
    } catch {
      // stockage indisponible : session en mémoire seulement
    }
    setToken(nextToken);
    setMe(nextMe);
    const firstAllowed = NAV_ITEMS.find((item) => nextMe.permissions.includes(VIEW_PERMISSION[item.id]));
    if (firstAllowed) setView(firstAllowed.id);
  };

  if (checking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-muted)]">
        Vérification de la session administrateur…
      </div>
    );
  }

  if (!token || !me) {
    return <LoginScreen onLogin={handleLogin} />;
  }

  const allowedNav = NAV_ITEMS.filter((item) => me.permissions.includes(VIEW_PERMISSION[item.id]));
  const activeView = allowedNav.some((i) => i.id === view) ? view : allowedNav[0]?.id ?? 'dashboard';

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="mx-auto max-w-[1400px] flex flex-col lg:flex-row min-h-screen">
        <aside className="lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[var(--accent-primary)]" aria-hidden="true" />
              <span className="font-display font-bold text-sm">Console admin</span>
            </div>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              className="lg:hidden min-h-[40px] px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
              aria-expanded={menuOpen}
              aria-controls="admin-nav"
            >
              Menu
            </button>
          </div>
          <div className={`${menuOpen ? 'block' : 'hidden'} lg:block space-y-1`} id="admin-nav">
            <nav aria-label="Navigation administrateur" className="space-y-1">
              {allowedNav.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setView(item.id);
                      setMenuOpen(false);
                    }}
                    aria-current={active ? 'page' : undefined}
                    className={`w-full min-h-[44px] px-3 rounded-[10px] text-left text-xs font-medium inline-flex items-center gap-2 transition-colors ${active ? 'bg-[var(--accent-primary)] text-white' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'}`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <div className="pt-3 mt-3 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] space-y-1">
              <p className="font-medium text-[var(--text-primary)] break-all">{me.admin.email}</p>
              <p>{ROLE_LABEL[me.admin.role]}</p>
              <button
                type="button"
                onClick={logout}
                className="mt-2 w-full min-h-[40px] px-3 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center justify-center gap-2 hover:bg-[var(--bg-hover)]"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                Se déconnecter
              </button>
            </div>
          </div>
        </aside>

        <main className="flex-1 min-w-0 p-4 sm:p-6 space-y-4">
          {activeView === 'dashboard' && <DashboardView token={token} />}
          {activeView === 'users' && <UsersView token={token} me={me} />}
          {activeView === 'subscriptions' && <SubscriptionsView token={token} me={me} />}
          {activeView === 'payments' && <PaymentsView token={token} />}
          {activeView === 'services' && <ServicesView token={token} />}
          {activeView === 'audit' && <AuditView token={token} />}
          {activeView === 'analytics' && <AnalyticsAdminView token={token} />}
          {activeView === 'security' && <SecurityView token={token} me={me} />}
          {activeView === 'settings' && <SettingsView token={token} />}

          <footer className="pt-4 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] space-y-1">
            <p>Console privée Growth Agent for USDT — {me.admin.email} ({ROLE_LABEL[me.admin.role]}).</p>
            <p>Supervision uniquement : aucune opération sur les fonds, aucune clé privée, aucun ordre réel. Montants affichés en USD, dates en heure locale du navigateur, période MRR en UTC.</p>
          </footer>
        </main>
      </div>
    </div>
  );
}
