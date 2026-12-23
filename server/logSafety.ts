/**
 * Rédaction des journaux (phase 4.5).
 *
 * Tout ce qui part dans `console.*` passe par `redactForLog` : e-mails, jetons,
 * clés API et valeurs des secrets d'environnement sont masqués. Une erreur
 * Postgres, par exemple, cite parfois la valeur en conflit dans son message
 * (« Key (lower(payload->>'email'))=(jean@exemple.fr) already exists »), ce qui
 * suffirait à écrire un e-mail en clair dans les logs Render.
 */

const EMAIL_RE = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KNOWN_KEY_RE = /\b(xkeysib|xkeyssib|xsmtpsib|re_|sk-or-|gsk_|sk_|pk_|ghp_|whsec_|mstrl_|nvapi-|api_live_|pub_)[A-Za-z0-9_-]{6,}/gi;
const LONG_HEX_RE = /\b[a-f0-9]{32,}\b/gi;
const LONG_B64_RE = /\b[A-Za-z0-9+/_-]{40,}={0,2}\b/g;

// Secrets d'environnement : remplacés littéralement, quelle que soit leur forme.
const ENV_SECRET_NAMES = [
  'DATABASE_URL',
  'UPSTASH_REDIS_REST_TOKEN',
  'UPSTASH_REDIS_REST_URL',
  'RESEND_API_KEY',
  'BREVO_API_KEY',
  'TELEGRAM_BOT_TOKEN',
  'GEMINI_API_KEY',
  'GROQ_API_KEY',
  'NVIDIA_API_KEY',
  'OPENROUTER_API_KEY',
  'MISTRAL_API_KEY',
  'COHERE_API_KEY',
  'NEWSDATA_API_KEY',
  'APITUBE_API_KEY',
  'CURRENTS_API_KEY',
  'THENEWSAPI_API_KEY',
  'NEWSAPI_KEY',
  'FINNHUB_API_KEY',
  'SESSION_SECRET',
  'ENVELOPE_MASTER_KEY',
  'SCAN_TRIGGER_SECRET',
  'INGEST_SECRET',
];

export function redactForLog(input: unknown): string {
  let text: string;
  if (typeof input === 'string') {
    text = input;
  } else if (input instanceof Error) {
    text = `${input.name}: ${input.message}`;
  } else {
    try {
      text = JSON.stringify(input) ?? String(input);
    } catch {
      text = String(input);
    }
  }

  for (const name of ENV_SECRET_NAMES) {
    const value = process.env[name];
    // Les URL de base et les chaînes très courtes ne sont pas des secrets
    // utiles à masquer (et masquer 3 caractères casserait le message).
    if (value && value.length >= 12) {
      text = text.split(value).join(`[${name}]`);
    }
  }

  return text
    .replace(BEARER_RE, (_m, scheme: string) => `${scheme} [jeton]`)
    .replace(KNOWN_KEY_RE, '[_cle]')
    .replace(EMAIL_RE, (match) => {
      const [local, domain] = match.split('@');
      const head = local.slice(0, 1);
      return `${head}***@${domain}`;
    })
    .replace(LONG_HEX_RE, '[hex]')
    .replace(LONG_B64_RE, '[base64]');
}

/** Journalise une erreur sans secret. À utiliser à la place de `console.error`. */
export function logError(scope: string, error: unknown): void {
  console.error(`[${scope}]`, redactForLog(error));
}
