/**
 * Phase 12 — Passage au réel.
 *
 * Ordres réels MANUELS uniquement, via CCXT, avec défauts sûrs :
 * - fonction désactivée tant que REAL_TRADING_ENABLED n'est pas « true » ;
 * - clé API avec droit TRADE, sans droit WITHDRAW (refus déclaratif strict) ;
 * - mandat explicite armé par mot de passe + phrase, expirant automatiquement ;
 * - plafonds par ordre, par jour et par nombre d'ordres ;
 * - chaque ordre manuel exige mot de passe + phrase et une clé d'idempotence ;
 * - Phase 14 : un mandat « auto » explicite (mot de passe + phrase) autorise les
 *   robots à passer des ordres réels automatiquement, avec les mêmes plafonds.
 */

export const REAL_PHRASES = {
  connect: 'JE COMPRENDS LES RISQUES',
  arm: 'ACTIVER LE TRADING REEL',
  order: 'CONFIRMER ORDRE REEL',
  auto: 'AUTORISER LES ROBOTS REELS',
} as const;

export const REAL_DISCLAIMER =
  'Trading réel manuel uniquement. Les ordres sont envoyés à votre exchange avec votre clé API. Aucun gain n’est garanti et vous pouvez perdre tout ou partie de votre capital. Utilisez une clé sans droit de retrait (WITHDRAW).';

export const CCXT_REAL_PROVIDERS: Record<string, string> = {
  okx: 'okx',
  binance: 'binance',
  coinbase: 'coinbaseadvanced',
  kraken: 'kraken',
  bybit: 'bybit',
  kucoin: 'kucoin',
  bitget: 'bitget',
};

export interface RealTradingConfig {
  enabled: boolean;
  maxOrderUsdt: number;
  maxDailyUsdt: number;
  maxOrdersPerDay: number;
  mandateHours: number;
  configured: boolean;
}

function envNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function getRealTradingConfig(env: NodeJS.ProcessEnv = process.env): RealTradingConfig {
  const configured = Boolean(env.REAL_TRADING_ENABLED);
  const enabled = String(env.REAL_TRADING_ENABLED ?? '').trim().toLowerCase() === 'true';
  // Plafonds serveur par défaut : calés sur le plan VIP. Les plans Pro et Free
  // sont bornés plus bas par `server/plans.ts`.
  const maxOrderUsdt = envNumber(env.REAL_MAX_ORDER_USDT, 100, 1, 100_000);
  const maxDailyUsdt = Math.max(maxOrderUsdt, envNumber(env.REAL_MAX_DAILY_USDT, 500, 1, 500_000));
  const maxOrdersPerDay = Math.round(envNumber(env.REAL_MAX_ORDERS_PER_DAY, 10, 1, 100));
  const mandateHours = Math.round(envNumber(env.REAL_MANDATE_HOURS, 8, 1, 24));
  return { enabled, maxOrderUsdt, maxDailyUsdt, maxOrdersPerDay, mandateHours, configured };
}

export function realTradingDisabledReason(config: RealTradingConfig): string {
  return 'Le trading réel est désactivé. Définissez REAL_TRADING_ENABLED=true sur le serveur pour l’activer.';
}

export function sanitizeRealError(message: string, secrets: string[] = []): string {
  let clean = message;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      clean = clean.split(secret).join('***');
    }
  }
  return clean
    .replace(/[?&](signature|api_key|apiKey|secret|password|passphrase)=[^&\s]+/gi, '$1=***')
    .replace(/(api[-_ ]?key|secret|signature)\s*[:=]\s*\S+/gi, '$1=***')
    .slice(0, 300);
}

export function isRealAuthError(message: string): boolean {
  return /invalid api|api.?key|signature|authentication|unauthori[sz]ed|forbidden|401|403|10003|10004|invalid_key/i.test(
    message
  );
}

export function normalizeRealSymbol(raw: unknown): string | null {
  const value = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  return /^[A-Z0-9]{2,12}\/[A-Z0-9]{2,12}$/.test(value) ? value : null;
}

export function computeBaseQuantity(amountUsdt: number, price: number): number | null {
  if (!Number.isFinite(amountUsdt) || amountUsdt <= 0) return null;
  if (!Number.isFinite(price) || price <= 0) return null;
  const qty = amountUsdt / price;
  if (!Number.isFinite(qty) || qty <= 0) return null;
  return Number(qty.toFixed(8));
}

export interface RealOrderInput {
  symbol: string;
  side: 'BUY' | 'SELL';
  type: 'MARKET' | 'LIMIT';
  amountUsdt: number;
  limitPrice: number | null;
  confirmText: string;
}

export function validateRealOrderInput(body: unknown): { ok: true; value: RealOrderInput } | { ok: false; error: string } {
  const data = (body ?? {}) as Record<string, unknown>;
  const symbol = normalizeRealSymbol(data.symbol);
  if (!symbol) return { ok: false, error: 'Marché invalide (format attendu : BTC/USDT).' };
  if (data.side !== 'BUY' && data.side !== 'SELL') return { ok: false, error: 'Sens invalide (BUY ou SELL).' };
  if (data.type !== 'MARKET' && data.type !== 'LIMIT') return { ok: false, error: 'Type d’ordre invalide (MARKET ou LIMIT).' };
  const amountUsdt = Number(data.amountUsdt);
  if (!Number.isFinite(amountUsdt) || amountUsdt <= 0) {
    return { ok: false, error: 'Montant en USDT invalide.' };
  }
  let limitPrice: number | null = null;
  if (data.type === 'LIMIT') {
    limitPrice = Number(data.limitPrice);
    if (!Number.isFinite(limitPrice) || limitPrice <= 0) {
      return { ok: false, error: 'Prix limite obligatoire et positif pour un ordre LIMIT.' };
    }
  }
  if (typeof data.confirmText !== 'string' || data.confirmText.trim() !== REAL_PHRASES.order) {
    return { ok: false, error: `Phrase de confirmation exigée : « ${REAL_PHRASES.order} ».` };
  }
  return { ok: true, value: { symbol, side: data.side, type: data.type, amountUsdt, limitPrice, confirmText: data.confirmText.trim() } };
}

export interface MandateLimits {
  active: boolean;
  expiresAtUtc: string;
  maxOrderUsdt: number;
  maxDailyUsdt: number;
  maxOrdersPerDay: number;
  autoAllowed?: boolean;
}

export interface MandateLimitsInput {
  maxOrderUsdt: unknown;
  maxDailyUsdt: unknown;
  maxOrdersPerDay: unknown;
}

/** Valide les plafonds d'un mandat contre les maxima serveur. */
export function validateMandateLimits(
  input: MandateLimitsInput,
  config: RealTradingConfig
): { ok: true; value: { maxOrderUsdt: number; maxDailyUsdt: number; maxOrdersPerDay: number } } | { ok: false; error: string } {
  const maxOrderUsdt = Number(input.maxOrderUsdt ?? config.maxOrderUsdt);
  const maxDailyUsdt = Number(input.maxDailyUsdt ?? config.maxDailyUsdt);
  const maxOrdersPerDay = Math.round(Number(input.maxOrdersPerDay ?? config.maxOrdersPerDay));
  if (!Number.isFinite(maxOrderUsdt) || maxOrderUsdt <= 0 || maxOrderUsdt > config.maxOrderUsdt) {
    return { ok: false, error: `Plafond par ordre invalide (maximum serveur : ${config.maxOrderUsdt} USDT).` };
  }
  if (!Number.isFinite(maxDailyUsdt) || maxDailyUsdt < maxOrderUsdt || maxDailyUsdt > config.maxDailyUsdt) {
    return { ok: false, error: `Plafond journalier invalide (entre le plafond par ordre et ${config.maxDailyUsdt} USDT).` };
  }
  if (!Number.isFinite(maxOrdersPerDay) || maxOrdersPerDay < 1 || maxOrdersPerDay > config.maxOrdersPerDay) {
    return { ok: false, error: `Nombre d’ordres par jour invalide (1 à ${config.maxOrdersPerDay}).` };
  }
  return { ok: true, value: { maxOrderUsdt, maxDailyUsdt, maxOrdersPerDay } };
}

export interface GuardrailInput {
  config: RealTradingConfig;
  mandate: MandateLimits | null;
  amountUsdt: number;
  dayOrdersCount: number;
  dayNotionalUsdt: number;
  now?: Date;
  /** Vrai pour un ordre de robot : exige un mandat auto explicitement armé. */
  requireAuto?: boolean;
}

export function evaluateRealOrderGuardrails(input: GuardrailInput): { ok: true } | { ok: false; error: string } {
  const { config, mandate, amountUsdt, dayOrdersCount, dayNotionalUsdt } = input;
  const now = input.now ?? new Date();
  if (!config.enabled) return { ok: false, error: realTradingDisabledReason(config) };
  if (!Number.isFinite(amountUsdt) || amountUsdt <= 0) return { ok: false, error: 'Montant invalide.' };
  if (!mandate || !mandate.active) {
    return { ok: false, error: 'Trading réel non activé. Armez le mandat réel avant de passer un ordre.' };
  }
  if (input.requireAuto && mandate.autoAllowed !== true) {
    return { ok: false, error: 'Robots réels non autorisés. Armez le mandat auto (mot de passe + phrase) avant de démarrer un robot réel.' };
  }
  if (new Date(mandate.expiresAtUtc).getTime() <= now.getTime()) {
    return { ok: false, error: 'Mandat réel expiré. Réarmez-le avant de passer un ordre.' };
  }
  const orderCap = Math.min(config.maxOrderUsdt, mandate.maxOrderUsdt);
  if (amountUsdt > orderCap) {
    return { ok: false, error: `Montant supérieur au plafond par ordre (${orderCap} USDT).` };
  }
  const dailyCap = Math.min(config.maxDailyUsdt, mandate.maxDailyUsdt);
  if (dayNotionalUsdt + amountUsdt > dailyCap + 1e-9) {
    return { ok: false, error: `Plafond journalier dépassé (${dailyCap} USDT). Déjà engagé : ${dayNotionalUsdt.toFixed(2)} USDT.` };
  }
  const ordersCap = Math.min(config.maxOrdersPerDay, mandate.maxOrdersPerDay);
  if (dayOrdersCount >= ordersCap) {
    return { ok: false, error: `Nombre maximal d’ordres réels du jour atteint (${ordersCap}).` };
  }
  return { ok: true };
}

export interface CcxtRealClient {
  loadMarkets?: () => Promise<unknown>;
  market?: (symbol: string) => { active?: boolean; limits?: { amount?: { min?: number }; cost?: { min?: number } } } | undefined;
  fetchBalance: () => Promise<{ free?: Record<string, unknown>; total?: Record<string, unknown> }>;
  fetchTicker?: (symbol: string) => Promise<{ last?: unknown; close?: unknown; ask?: unknown; bid?: unknown }>;
  createOrder: (
    symbol: string,
    type: string,
    side: string,
    amount: number,
    price?: number
  ) => Promise<{
    id?: unknown;
    status?: unknown;
    filled?: unknown;
    remaining?: unknown;
    average?: unknown;
    price?: unknown;
    cost?: unknown;
    fee?: { cost?: unknown } | null;
  }>;
  cancelOrder?: (id: string, symbol: string) => Promise<unknown>;
  amountToPrecision?: (symbol: string, amount: number) => number | string;
  priceToPrecision?: (symbol: string, price: number) => number | string;
  close?: () => void;
}

export interface RealCredentials {
  apiKey: string;
  apiSecret: string;
  passphrase?: string;
}

export async function createRealExchangeClient(
  provider: string,
  credentials: RealCredentials
): Promise<CcxtRealClient> {
  const ccxtId = CCXT_REAL_PROVIDERS[provider];
  if (!ccxtId) throw new Error(`Fournisseur non pris en charge pour le réel (${provider}).`);
  const imported = (await import('ccxt')) as unknown as { default?: Record<string, unknown> } & Record<string, unknown>;
  const ccxt = (imported.default ?? imported) as Record<string, unknown>;
  const ExchangeClass = ccxt[ccxtId] as (new (config: Record<string, unknown>) => CcxtRealClient) | undefined;
  if (typeof ExchangeClass !== 'function') {
    throw new Error(`Connecteur CCXT indisponible pour ${provider}.`);
  }
  return new ExchangeClass({
    apiKey: credentials.apiKey,
    secret: credentials.apiSecret,
    ...(credentials.passphrase ? { password: credentials.passphrase } : {}),
    enableRateLimit: true,
    timeout: 10_000,
  });
}

export type MapOrderStatus = 'SUBMITTED' | 'PARTIALLY_FILLED' | 'FILLED' | 'CANCELED' | 'REJECTED';

export function mapCcxtOrderStatus(rawStatus: unknown, filled: number, remaining: number): MapOrderStatus {
  const status = String(rawStatus ?? '').toLowerCase();
  if (status === 'canceled' || status === 'cancelled' || status === 'expired' || status === 'void') return 'CANCELED';
  if (status === 'rejected') return 'REJECTED';
  if (status === 'closed' || status === 'filled') return 'FILLED';
  if (filled > 0 && remaining > 0) return 'PARTIALLY_FILLED';
  if (status === 'open' || status === 'new') return 'SUBMITTED';
  return filled > 0 ? 'FILLED' : 'SUBMITTED';
}

export interface OrderExecutionResult {
  ok: boolean;
  baseQuantity: number;
  referencePrice: number | null;
  exchangeOrderId?: string | null;
  status?: MapOrderStatus;
  filledQuantity?: number;
  averagePrice?: number | null;
  feeUsdt?: number | null;
  error?: string;
  credentialsRejected?: boolean;
}

function priceFromTicker(ticker: { last?: unknown; close?: unknown; ask?: unknown; bid?: unknown }): number | null {
  for (const candidate of [ticker.last, ticker.close, ticker.ask, ticker.bid]) {
    const value = Number(candidate);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

/**
 * Exécute un ordre réel avec un client CCXT (ou un client de test).
 * Aucun identifiant n'est journalisé. Le client doit être fermé par l'appelant.
 */
export async function executeRealOrder(
  client: CcxtRealClient,
  order: {
    symbol: string;
    side: 'BUY' | 'SELL';
    type: 'MARKET' | 'LIMIT';
    amountUsdt: number;
    limitPrice: number | null;
    /** Quantité de base imposée (vente d'une position existante). */
    baseQuantity?: number;
  }
): Promise<OrderExecutionResult> {
  const [baseAsset, quoteAsset] = order.symbol.split('/');
  if (!baseAsset || !quoteAsset) {
    return { ok: false, baseQuantity: 0, referencePrice: null, error: 'Marché invalide.' };
  }

  try {
    let marketLoaded = false;
    if (typeof client.loadMarkets === 'function') {
      await client.loadMarkets();
      marketLoaded = true;
    }
    const market = typeof client.market === 'function' ? client.market(order.symbol) : undefined;
    if (marketLoaded && typeof client.market === 'function' && !market) {
      return { ok: false, baseQuantity: 0, referencePrice: null, error: `Marché ${order.symbol} introuvable chez cet exchange.` };
    }
    if (market && market.active === false) {
      return { ok: false, baseQuantity: 0, referencePrice: null, error: `Marché ${order.symbol} inactif.` };
    }

    let referencePrice: number | null = null;
    if (order.type === 'LIMIT') {
      referencePrice = order.limitPrice;
      if (typeof client.priceToPrecision === 'function' && referencePrice !== null) {
        referencePrice = Number(client.priceToPrecision(order.symbol, referencePrice));
      }
    } else {
      if (typeof client.fetchTicker !== 'function') {
        return { ok: false, baseQuantity: 0, referencePrice: null, error: 'Prix indisponible pour un ordre au marché.' };
      }
      const ticker = await client.fetchTicker(order.symbol);
      referencePrice = priceFromTicker(ticker);
    }
    if (referencePrice === null || !Number.isFinite(referencePrice) || referencePrice <= 0) {
      return { ok: false, baseQuantity: 0, referencePrice: null, error: 'Prix de référence invalide.' };
    }

    let baseQuantity: number | null;
    if (typeof order.baseQuantity === 'number' && Number.isFinite(order.baseQuantity) && order.baseQuantity > 0) {
      baseQuantity = order.baseQuantity;
    } else {
      baseQuantity = computeBaseQuantity(order.amountUsdt, referencePrice);
    }
    if (baseQuantity === null) {
      return { ok: false, baseQuantity: 0, referencePrice, error: 'Quantité calculée invalide.' };
    }
    if (typeof client.amountToPrecision === 'function') {
      baseQuantity = Number(client.amountToPrecision(order.symbol, baseQuantity));
    }
    if (!Number.isFinite(baseQuantity) || baseQuantity <= 0) {
      return { ok: false, baseQuantity: 0, referencePrice, error: 'Quantité inférieure à la précision minimale de l’exchange.' };
    }
    const minAmount = Number(market?.limits?.amount?.min);
    if (Number.isFinite(minAmount) && minAmount > 0 && baseQuantity < minAmount) {
      return { ok: false, baseQuantity, referencePrice, error: `Quantité ${baseQuantity} inférieure au minimum de l’exchange (${minAmount}).` };
    }
    const minCost = Number(market?.limits?.cost?.min);
    if (Number.isFinite(minCost) && minCost > 0 && order.amountUsdt < minCost) {
      return { ok: false, baseQuantity, referencePrice, error: `Montant inférieur au minimum de l’exchange (${minCost} ${quoteAsset}).` };
    }

    const balance = await client.fetchBalance();
    if (order.side === 'BUY') {
      const available = Number(balance.free?.[quoteAsset] ?? balance.total?.[quoteAsset] ?? 0);
      if (!Number.isFinite(available) || available < order.amountUsdt) {
        return {
          ok: false,
          baseQuantity,
          referencePrice,
          error: `Solde ${quoteAsset} insuffisant (disponible : ${Number.isFinite(available) ? available : 0} ${quoteAsset}).`,
        };
      }
    } else {
      const available = Number(balance.free?.[baseAsset] ?? balance.total?.[baseAsset] ?? 0);
      if (!Number.isFinite(available) || available < baseQuantity) {
        return {
          ok: false,
          baseQuantity,
          referencePrice,
          error: `Solde ${baseAsset} insuffisant pour vendre ${baseQuantity} ${baseAsset}.`,
        };
      }
    }

    const created = await client.createOrder(
      order.symbol,
      order.type.toLowerCase(),
      order.side.toLowerCase(),
      baseQuantity,
      order.type === 'LIMIT' ? referencePrice : undefined
    );

    const filled = Number(created?.filled ?? 0);
    const remainingRaw = created?.remaining;
    const remaining = Number.isFinite(Number(remainingRaw))
      ? Number(remainingRaw)
      : filled > 0
        ? 0
        : baseQuantity;
    const average = Number(created?.average ?? created?.price);
    const feeCost = Number(created?.fee?.cost);
    return {
      ok: true,
      baseQuantity,
      referencePrice,
      exchangeOrderId: created?.id !== undefined && created?.id !== null ? String(created.id) : null,
      status: mapCcxtOrderStatus(created?.status, Number.isFinite(filled) ? filled : 0, Math.max(0, remaining)),
      filledQuantity: Number.isFinite(filled) && filled >= 0 ? filled : 0,
      averagePrice: Number.isFinite(average) && average > 0 ? average : null,
      feeUsdt: Number.isFinite(feeCost) && feeCost >= 0 ? feeCost : null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      baseQuantity: 0,
      referencePrice: null,
      error: message || 'Échec de l’ordre réel.',
      credentialsRejected: isRealAuthError(message),
    };
  }
}

export async function cancelRealOrderWithClient(
  client: CcxtRealClient,
  exchangeOrderId: string,
  symbol: string
): Promise<{ ok: boolean; error?: string }> {
  if (typeof client.cancelOrder !== 'function') {
    return { ok: false, error: 'Annulation non prise en charge par ce connecteur.' };
  }
  try {
    await client.cancelOrder(exchangeOrderId, symbol);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
