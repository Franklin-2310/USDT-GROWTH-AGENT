import { decryptSecretEnvelope, secretEnvelopeAad } from './crypto.ts';

/**
 * Synchronisation réelle des soldes exchange via CCXT, en lecture seule.
 *
 * Garde-fous :
 * - seuls `fetchBalance` et quelques endpoints publics de prix sont appelés ;
 * - timeout de 8 s et rate limiting CCXT activés ;
 * - circuit breaker local : 3 échecs consécutifs bloquent 5 minutes, pour ne
 *   pas marteler une plateforme qui répond mal ;
 * - les messages d'erreur sont nettoyés des identifiants avant journalisation.
 */

export interface SyncAsset {
  asset: string;
  amount: number;
  valueUsdt: number;
  priceTimestampUtc: string;
  free?: number;
  used?: number;
}

export interface SyncOutcome {
  ok: boolean;
  syncedCapitalUsdt: number;
  assets: SyncAsset[];
  error?: string;
  /** true si les identifiants sont refusés par la plateforme (clé révoquée). */
  credentialsRejected?: boolean;
}

const CCXT_PROVIDER: Record<string, string> = {
  okx: 'okx',
  binance: 'binance',
  coinbase: 'coinbaseadvanced',
  kraken: 'kraken',
  bybit: 'bybit',
  kucoin: 'kucoin',
  bitget: 'bitget',
};

const CIRCUIT_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 5 * 60_000;
const failures = new Map<string, { count: number; blockedUntil: number }>();

let ccxtModule: Record<string, unknown> | null = null;

async function getCcxt(): Promise<Record<string, unknown>> {
  if (!ccxtModule) {
    const imported = (await import('ccxt')) as unknown as { default?: Record<string, unknown> } & Record<string, unknown>;
    ccxtModule = (imported.default ?? imported) as Record<string, unknown>;
  }
  return ccxtModule;
}

function scrub(message: string, secrets: string[]): string {
  let clean = message;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      clean = clean.split(secret).join('***');
    }
  }
  // Certaines erreurs renvoient une URL signée : on coupe la partie requête.
  return clean.replace(/[?&](signature|api_key|apiKey|secret)=[^&\s]+/gi, '$1=***').slice(0, 300);
}

function isAuthError(message: string): boolean {
  return /invalid api|api.?key|signature|authentication|unauthori[sz]ed|forbidden|401|403|10003|10004|invalid_key/i.test(
    message
  );
}

function priceFor(asset: string, prices: { btcUsd: number; ethUsd: number; solUsd: number; bnbUsd: number; tonUsd: number; arbUsd: number }): number | null {
  const upper = asset.toUpperCase();
  if (['USDT', 'USDC', 'BUSD', 'DAI', 'FDUSD'].includes(upper)) return 1;
  const map: Record<string, number> = {
    BTC: prices.btcUsd,
    ETH: prices.ethUsd,
    SOL: prices.solUsd,
    BNB: prices.bnbUsd,
    TON: prices.tonUsd,
    ARB: prices.arbUsd,
  };
  return map[upper] ?? null;
}

export function isProviderSupported(provider: string): boolean {
  return Boolean(CCXT_PROVIDER[provider]);
}

export interface ReadOnlyValidationOutcome {
  ok: boolean;
  credentialsRejected?: boolean;
  forbidden?: boolean;
  error?: string;
}

/** Détecte des droits actifs d'écriture, de trading ou de retrait dans une réponse de permissions. */
function detectsForbiddenPermission(value: unknown, depth = 0): boolean {
  if (depth > 4 || value === null || value === undefined) return false;
  if (typeof value === 'string') {
    const upper = value.toUpperCase();
    return upper === 'WITHDRAW' || upper === 'TRADE' || upper === 'WRITE' || upper === 'READ_WRITE';
  }
  if (Array.isArray(value)) {
    return value.some((item) => detectsForbiddenPermission(item, depth + 1));
  }
  if (typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const lower = key.toLowerCase();
      if ((lower === 'withdraw' || lower === 'trade' || lower === 'write') && child === true) return true;
      if (detectsForbiddenPermission(child, depth + 1)) return true;
    }
  }
  return false;
}

/**
 * Teste une clé en lecture seule avant de l'enregistrer : lecture du solde
 * uniquement, puis lecture des permissions si l'exchange l'expose. Aucun ordre
 * ni retrait n'est tenté.
 */
export async function validateReadOnlyExchange(
  provider: string,
  credentials: { apiKey: string; apiSecret: string; passphrase?: string }
): Promise<ReadOnlyValidationOutcome> {
  const ccxtId = CCXT_PROVIDER[provider];
  if (!ccxtId) return { ok: false, error: `Fournisseur non pris en charge (${provider}).` };
  const ccxt = await getCcxt();
  const ExchangeClass = ccxt[ccxtId] as (new (config: Record<string, unknown>) => {
    fetchBalance: () => Promise<unknown>;
    fetchPermissions?: () => Promise<unknown>;
    close?: () => void;
  }) | undefined;
  if (typeof ExchangeClass !== 'function') {
    return { ok: false, error: `Connecteur CCXT indisponible pour ${provider}.` };
  }
  const client = new ExchangeClass({
    apiKey: credentials.apiKey,
    secret: credentials.apiSecret,
    ...(credentials.passphrase ? { password: credentials.passphrase } : {}),
    enableRateLimit: true,
    timeout: 8_000,
  });
  const secrets = [credentials.apiKey, credentials.apiSecret, credentials.passphrase ?? ''];
  try {
    await client.fetchBalance();
    if (typeof client.fetchPermissions === 'function') {
      try {
        const permissions = await client.fetchPermissions();
        if (detectsForbiddenPermission(permissions)) {
          return {
            ok: false,
            forbidden: true,
            error: 'Clé refusée : des permissions Trade, Write ou Withdraw sont actives. Créez une clé en lecture seule uniquement.',
          };
        }
      } catch {
        // Certains exchanges n'exposent pas les permissions : la lecture du solde reste la preuve minimale.
      }
    }
    return { ok: true };
  } catch (error) {
    const message = scrub(error instanceof Error ? error.message : String(error), secrets);
    return {
      ok: false,
      credentialsRejected: isAuthError(message),
      error: 'Validation lecture seule échouée : clé, secret ou passphrase refusés par l’exchange (ou accès réseau impossible).',
    };
  } finally {
    try {
      client.close?.();
    } catch {
      // fermeture best-effort
    }
  }
}

/**
 * @param exchange connexion stockée (identifiants chiffrés)
 * @param prices instantané de prix pour valoriser les actifs
 */
export async function syncExchangeBalances(
  exchange: { id: string; userId: string; provider: string; encryptedCredentialsRef: string },
  prices: { btcUsd: number; ethUsd: number; solUsd: number; bnbUsd: number; tonUsd: number; arbUsd: number }
): Promise<SyncOutcome> {
  const now = Date.now();
  const circuit = failures.get(exchange.id);
  if (circuit && circuit.blockedUntil > now) {
    return {
      ok: false,
      syncedCapitalUsdt: 0,
      assets: [],
      error: 'Synchronisation temporairement suspendue après plusieurs échecs (réessai automatique dans quelques minutes).',
    };
  }

  const ccxtId = CCXT_PROVIDER[exchange.provider];
  if (!ccxtId) {
    return { ok: false, syncedCapitalUsdt: 0, assets: [], error: `Fournisseur non pris en charge par la synchronisation (${exchange.provider}).` };
  }

  // L'AAD lie l'enveloppe au compte et à la connexion : une copie de ligne
  // (autre utilisateur, autre id) ne peut pas être rejouée ici.
  const plaintext = decryptSecretEnvelope(
    exchange.encryptedCredentialsRef,
    secretEnvelopeAad(exchange.userId, `exchange:${exchange.id}`)
  );
  if (!plaintext) {
    return { ok: false, syncedCapitalUsdt: 0, assets: [], error: 'Identifiants illisibles : la clé maîtresse a changé ou l’enveloppe est corrompue.' };
  }

  let credentials: { apiKey?: string; apiSecret?: string; passphrase?: string };
  try {
    credentials = JSON.parse(plaintext) as { apiKey?: string; apiSecret?: string; passphrase?: string };
  } catch {
    return { ok: false, syncedCapitalUsdt: 0, assets: [], error: 'Identifiants stockés dans un format inattendu.' };
  }

  if (!credentials.apiKey || !credentials.apiSecret) {
    return { ok: false, syncedCapitalUsdt: 0, assets: [], error: 'Clé API ou secret manquant.' };
  }

  const secrets = [credentials.apiKey, credentials.apiSecret, credentials.passphrase ?? ''];
  const ccxt = await getCcxt();
  const ExchangeClass = ccxt[ccxtId] as (new (config: Record<string, unknown>) => {
    fetchBalance: () => Promise<unknown>;
    close?: () => void;
  }) | undefined;

  if (typeof ExchangeClass !== 'function') {
    return { ok: false, syncedCapitalUsdt: 0, assets: [], error: `Connecteur CCXT indisponible pour ${exchange.provider}.` };
  }

  const client = new ExchangeClass({
    apiKey: credentials.apiKey,
    secret: credentials.apiSecret,
    ...(credentials.passphrase ? { password: credentials.passphrase } : {}),
    enableRateLimit: true,
    timeout: 8_000,
  });

  try {
    const balance = (await client.fetchBalance()) as {
      total?: Record<string, unknown>;
      free?: Record<string, unknown>;
      used?: Record<string, unknown>;
    };
    const totals = balance?.total ?? {};
    const freeMap = balance?.free ?? {};
    const usedMap = balance?.used ?? {};
    const priceTimestampUtc = new Date().toISOString();

    const assets: SyncAsset[] = [];
    for (const [asset, rawAmount] of Object.entries(totals)) {
      const amount = Number(rawAmount);
      if (!Number.isFinite(amount) || amount <= 0) continue;
      const price = priceFor(asset, prices);
      if (price === null) continue;
      const valueUsdt = Number((amount * price).toFixed(4));
      if (valueUsdt < 0.01) continue;
      const free = Number(freeMap[asset]);
      const used = Number(usedMap[asset]);
      assets.push({
        asset,
        amount,
        valueUsdt,
        priceTimestampUtc,
        ...(Number.isFinite(free) ? { free } : {}),
        ...(Number.isFinite(used) ? { used } : {}),
      });
    }

    assets.sort((a, b) => b.valueUsdt - a.valueUsdt);
    const syncedCapitalUsdt = Number(assets.reduce((sum, item) => sum + item.valueUsdt, 0).toFixed(4));

    failures.delete(exchange.id);
    return { ok: true, syncedCapitalUsdt, assets };
  } catch (error) {
    const message = scrub(error instanceof Error ? error.message : String(error), secrets);
    const current = failures.get(exchange.id);
    const count = (current?.count ?? 0) + 1;
    failures.set(exchange.id, {
      count,
      blockedUntil: count >= CIRCUIT_THRESHOLD ? Date.now() + CIRCUIT_COOLDOWN_MS : 0,
    });
    return {
      ok: false,
      syncedCapitalUsdt: 0,
      assets: [],
      error: message || 'Échec de synchronisation.',
      credentialsRejected: isAuthError(message),
    };
  } finally {
    try {
      client.close?.();
    } catch {
      // fermeture best-effort
    }
  }
}
