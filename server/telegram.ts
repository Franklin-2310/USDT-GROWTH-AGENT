/**
 * Envoi de messages via l'API HTTP Bot Telegram.
 *
 * Le `chat_id` est stocké chiffré (enveloppe AES-256-GCM) côté utilisateur ;
 * il n'est déchiffré qu'au moment de l'envoi. Aucune donnée n'est journalisée.
 */

export interface TelegramSendResult {
  ok: boolean;
  error?: string;
}

export function telegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN);
}

/** Un chat_id Telegram est un entier, négatif pour les groupes/canaux. */
export function isValidTelegramChatId(value: unknown): value is string {
  return typeof value === 'string' && /^-?\d{5,20}$/.test(value.trim());
}

export async function sendTelegramMessage(chatId: string, text: string): Promise<TelegramSendResult> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    return { ok: false, error: 'TELEGRAM_BOT_TOKEN non configuré' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.slice(0, 4000),
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    const payload = (await res.json().catch(() => null)) as
      | { ok?: boolean; description?: string }
      | null;
    if (!res.ok || !payload?.ok) {
      return { ok: false, error: payload?.description ?? `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
