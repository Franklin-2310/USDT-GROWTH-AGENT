import type { ReferenceCurrency } from '../types/domain';

// In-memory Bearer token (never stored in localStorage/sessionStorage per security rules)
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(path, {
    ...options,
    credentials: 'include',
    headers,
  });

  if (res.headers.get('content-type')?.includes('text/csv') || res.headers.get('content-disposition')?.includes('attachment')) {
    if (!res.ok) {
      throw new Error(`Erreur HTTP ${res.status}`);
    }
    return (await res.text()) as unknown as T;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Erreur serveur (${res.status})`) as Error & {
      status?: number;
      code?: string;
      mfaRequired?: boolean;
    };
    err.status = res.status;
    err.code = data.code;
    err.mfaRequired = data.mfaRequired;
    throw err;
  }
  return data as T;
}

export function formatMoney(
  amountUsdt: number,
  currency: ReferenceCurrency = 'USDT',
  rate = 1,
  decimals = 2
): string {
  const val = amountUsdt * rate;
  const formatted = val.toLocaleString('fr-FR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${formatted} ${currency}`;
}

export function formatDateTime(iso: string | null | undefined, tz = 'Africa/Porto-Novo'): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: tz,
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
