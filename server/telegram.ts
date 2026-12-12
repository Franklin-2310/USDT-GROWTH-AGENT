/**
 * Envoi de messages via l'API HTTP Bot Telegram.
 *
 * Le `chat_id` est stocké chiffré (enveloppe AES-256-GCM) côté utilisateur ;
 * il n'est déchiffré qu'au moment de l'envoi. Aucune donnée n'est journalisée.
 *
 * Les envois passent par la file sortante (phase 5) : un message à la fois, un
 * par seconde, avec réessai qui respecte le `retry_after` renvoyé par Telegram
 * quand le quota est dépassé (429).
 */

import { outboundFetch, parseRetryAfterHeader } from './outbound.ts';

export interface TelegramSendResult {
  ok: boolean;
  error?: string;
  /** Renseigné sur 429 : délai demandé par Telegram avant de réessayer. */
  retryAfterSec?: number;
}

export function telegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN);
}

/** Un chat_id Telegram est un entier, négatif pour les groupes/canaux. */
export function isValidTelegramChatId(value: unknown): value is string {
  return typeof value === 'string' && /^-?\d{5,20}$/.test(value.trim());
}

/** Extrait le délai d'attente d'une réponse 429 Telegram (`parameters.retry_after`). */
export function parseTelegramRetryAfter(payload: unknown): number | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const parameters = (payload as { parameters?: unknown }).parameters;
  if (typeof parameters !== 'object' || parameters === null) return null;
  const value = Number((parameters as { retry_after?: unknown }).retry_after);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export async function sendTelegramMessage(chatId: string, text: string): Promise<TelegramSendResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    return { ok: false, error: 'TELEGRAM_BOT_TOKEN non configuré' };
  }
  try {
    const res = await outboundFetch(
      'telegram',
      `https://api.telegram.org/bot${token}/sendMessage`,
      () => ({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: text.slice(0, 4000),
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(5_000),
      }),
      { retryAfterJsonPath: ['parameters', 'retry_after'] }
    );

    const payload = (await res.json().catch(() => null)) as
      | { ok?: boolean; description?: string; parameters?: { retry_after?: number } }
      | null;

    if (!res.ok || !payload?.ok) {
      const retryAfterSec =
        res.status === 429 ? parseTelegramRetryAfter(payload) ?? parseRetryAfterHeader(res.headers.get('retry-after')) : null;
      return {
        ok: false,
        error: payload?.description ?? `HTTP ${res.status}`,
        ...(retryAfterSec !== null ? { retryAfterSec } : {}),
      };
    }
    return { ok: true };
  } catch (error) {
    // Le message d'erreur de fetch peut contenir l'URL du bot, donc le jeton :
    // on journalise côté appelant via logSafety, jamais ici.
    return { ok: false, error: error instanceof Error ? error.name : String(error) };
  }
}
