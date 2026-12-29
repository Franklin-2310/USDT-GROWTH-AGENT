import crypto from 'node:crypto';
import type {
  BacktestRun,
  EligibilityStatus,
  LedgerEvent,
  MarketAssetData,
  MarketCandle,
  Opportunity,
  OpportunityScoreBreakdown,
  PortfolioSummary,
  RewardRecord,
  RiskScanResult,
  TransferIntent,
  UserProfile,
} from '../src/types/domain.ts';
import { fetchKlines } from './marketData.ts';
import { store } from './store.ts';

export function evaluateEligibility(
  opp: Opportunity,
  user: UserProfile
): { status: EligibilityStatus; reason: string } {
  const nowMs = Date.now();
  const deadlineMs = new Date(opp.deadlineUtc).getTime();
  if (!Number.isFinite(deadlineMs) || deadlineMs < nowMs) {
    return {
      status: 'EXPIRED',
      reason: 'Date limite dépassée — campagne clôturée.',
    };
  }
  if (!user.country || user.country.toUpperCase() === 'UNKNOWN') {
    return {
      status: 'UNKNOWN',
      reason: 'Pays/région non renseigné (UNKNOWN) : jamais éligible par défaut.',
    };
  }
  if (opp.excludedCountries.includes(user.country.toUpperCase())) {
    return {
      status: 'NOT_ELIGIBLE',
      reason: `Votre pays (${user.country}) figure dans la liste d'exclusion de la source officielle.`,
    };
  }
  if (opp.requiresKyc && !user.kycVerified) {
    return {
      status: 'NEEDS_MANUAL_REVIEW',
      reason: 'KYC requis par la plateforme ; statut KYC non confirmé dans votre profil.',
    };
  }
  return {
    status: 'CONFIRMED',
    reason: `Conditions vérifiées pour ${user.country} d'après l'extrait officiel horodaté.`,
  };
}

export const OPPORTUNITY_SCORING_VERSION = 'opportunity-score-v1-2026-12';

export function computeOpportunityScore(
  opp: Opportunity,
  eligibility: EligibilityStatus
): OpportunityScoreBreakdown {
  const vetoes: string[] = [];
  const reasons: string[] = [];
  const missing: string[] = [];

  if (eligibility === 'EXPIRED') vetoes.push('Campagne expirée : jamais recommandée comme active.');
  if (eligibility === 'NOT_ELIGIBLE') vetoes.push('Pays exclu par la source officielle.');
  if (opp.verification?.verdict === 'FAKE') {
    vetoes.push('Risque critique : opportunité classée FAKE par le moteur de confiance.');
  }

  if (vetoes.length > 0) {
    return {
      version: OPPORTUNITY_SCORING_VERSION,
      total: 0,
      eligibility: 0,
      noDeposit: 0,
      fees: 0,
      reliability: 0,
      netValue: 0,
      effort: 0,
      deadline: 0,
      vetoes,
      reasons,
      missing,
    };
  }

  const eligibilityPts =
    eligibility === 'CONFIRMED'
      ? 25
      : eligibility === 'NEEDS_MANUAL_REVIEW'
        ? 12
        : eligibility === 'UNKNOWN'
          ? 5
          : 0;

  const noDepositPts = !opp.requiresDeposit ? 20 : opp.minDepositUsdt <= 10 ? 10 : 3;

  const totalFees = opp.estimatedNetworkFeeUsdt + opp.estimatedWithdrawFeeUsdt + opp.estimatedConversionCostUsdt;
  const feeRatio = opp.grossRewardUsdt > 0 ? totalFees / opp.grossRewardUsdt : 1;
  const feesPts = feeRatio <= 0.05 ? 15 : feeRatio <= 0.15 ? 11 : feeRatio <= 0.35 ? 6 : 2;

  const reliabilityPts = opp.evidence.distributionProof ? 15 : opp.evidence.changeDetected ? 9 : 12;

  const netValuePts =
    opp.netEstimatedUsdt >= 15 ? 10 : opp.netEstimatedUsdt >= 6 ? 8 : opp.netEstimatedUsdt >= 2 ? 5 : 2;

  const effortPts = opp.effortLevel === 'LOW' ? 10 : opp.effortLevel === 'MEDIUM' ? 6 : 3;

  const daysLeft = (new Date(opp.deadlineUtc).getTime() - Date.now()) / 86400_000;
  const deadlinePts = daysLeft <= 0 ? 0 : daysLeft >= 7 ? 5 : daysLeft >= 3 ? 4 : 2;

  if (!opp.evidence?.distributionProof) missing.push('Preuve de paiement antérieur non fournie.');
  if (opp.evidence?.changeDetected) {
    reasons.push('Les conditions ont changé depuis la capture : fiabilité réduite.');
  }
  if (opp.requiresDeposit) reasons.push(`Dépôt requis (${opp.minDepositUsdt} USDT) : pénalité de score.`);
  if (totalFees > 0) reasons.push(`Frais estimés totaux : ${totalFees.toFixed(4)} USDT.`);
  if (opp.evidence?.changeDetected) {
    missing.push('Confirmation des nouvelles conditions après changement.');
  }

  const total = eligibilityPts + noDepositPts + feesPts + reliabilityPts + netValuePts + effortPts + deadlinePts;
  return {
    version: OPPORTUNITY_SCORING_VERSION,
    total,
    eligibility: eligibilityPts,
    noDeposit: noDepositPts,
    fees: feesPts,
    reliability: reliabilityPts,
    netValue: netValuePts,
    effort: effortPts,
    deadline: deadlinePts,
    vetoes,
    reasons,
    missing,
  };
}

// Conversion rates cache (USDT -> USD / EUR)
interface PriceCacheEntry {
  rates: { USDT: number; USD: number; EUR: number };
  btcUsd: number;
  ethUsd: number;
  solUsd: number;
  bnbUsd: number;
  tonUsd: number;
  arbUsd: number;
  source: string;
  fetchedAtUtc: string;
  isStale: boolean;
}

let cachedFx: PriceCacheEntry = {
  rates: { USDT: 1, USD: 1, EUR: 0.92 },
  btcUsd: 94250,
  ethUsd: 3380,
  solUsd: 214.5,
  bnbUsd: 642.0,
  tonUsd: 5.84,
  arbUsd: 0.98,
  source: 'Cache local DEMO (hors ligne)',
  fetchedAtUtc: new Date(Date.now() - 1000 * 60 * 45).toISOString(),
  isStale: true,
};

let lastFetchAttemptMs = 0;

/** Cache CoinGecko : 300 s par défaut (réglable via COINGECKO_CACHE_TTL_SEC). */
const COINGECKO_CACHE_TTL_MS_DEFAULT = 300_000;

function coingeckoCacheTtlMs(): number {
  const raw = Number(process.env.COINGECKO_CACHE_TTL_SEC);
  if (Number.isFinite(raw) && raw >= 30 && raw <= 3600) return raw * 1_000;
  return COINGECKO_CACHE_TTL_MS_DEFAULT;
}

/** Remet le cache à zéro — réservé aux tests. */
export function resetMarketPricesCacheForTests(): void {
  lastFetchAttemptMs = 0;
  cachedFx = { ...cachedFx, isStale: true };
}

export async function getMarketPricesSnapshot(): Promise<PriceCacheEntry> {
  const now = Date.now();
  // L'intervalle s'applique aussi après un échec : une API indisponible n'est
  // pas rappelée à chaque requête (un seul essai par fenêtre de 300 s).
  if (now - lastFetchAttemptMs < coingeckoCacheTtlMs()) {
    return cachedFx;
  }
  lastFetchAttemptMs = now;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=tether,bitcoin,ethereum,solana,binancecoin,the-open-network,arbitrum&vs_currencies=usd,eur',
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as Record<string, { usd?: number; eur?: number }>;
    const usdtUsd = data.tether?.usd ?? 1;
    const usdtEur = data.tether?.eur ?? 0.92;
    cachedFx = {
      rates: {
        USDT: 1,
        USD: usdtUsd,
        EUR: usdtEur,
      },
      btcUsd: data.bitcoin?.usd ?? cachedFx.btcUsd,
      ethUsd: data.ethereum?.usd ?? cachedFx.ethUsd,
      solUsd: data.solana?.usd ?? cachedFx.solUsd,
      bnbUsd: data.binancecoin?.usd ?? cachedFx.bnbUsd,
      tonUsd: data['the-open-network']?.usd ?? cachedFx.tonUsd,
      arbUsd: data.arbitrum?.usd ?? cachedFx.arbUsd,
      source: 'CoinGecko Public API',
      fetchedAtUtc: new Date().toISOString(),
      isStale: false,
    };
    return cachedFx;
  } catch {
    return {
      ...cachedFx,
      isStale: true,
    };
  }
}

export async function computePortfolioSummary(user: UserProfile): Promise<PortfolioSummary> {
  const fx = await getMarketPricesSnapshot();
  const userExchanges = store.exchanges.filter((e) => e.userId === user.id && e.status === 'CONNECTED');
  const userWallets = store.wallets.filter((w) => w.userId === user.id);
  const userLedger = store.ledger.filter((l) => l.userId === user.id);
  const userRewards = store.rewards.filter((r) => r.userId === user.id);
  const userTransfers = store.transfers.filter((t) => t.userId === user.id);

  // Manual confirmed capital from ledger (excluding PENDING, PAPER_PNL_IGNORED, INTERNAL_TRANSFER, REWARD, FEE)
  const manualLedgerDelta = userLedger
    .filter(
      (l) =>
        l.status === 'CONFIRMED' &&
        l.source === 'MANUAL' &&
        (l.type === 'INITIAL_CAPITAL' || l.type === 'DEPOSIT' || l.type === 'WITHDRAWAL' || l.type === 'ADJUSTMENT' || l.type === 'REVERSAL')
    )
    .reduce((acc, item) => acc + item.netAmount, 0);

  const syncedExchangeCapitalUsdt = userExchanges.reduce((acc, ex) => acc + ex.syncedCapitalUsdt, 0);
  const walletCapitalUsdt = userWallets.reduce((acc, w) => acc + w.balanceUsdt, 0);

  // Wallet confirmed net ledger events (deposits/withdrawals already reflected on wallet, plus adjustments)
  const confirmedAssetsUsdt = Number(
    (manualLedgerDelta + syncedExchangeCapitalUsdt + walletCapitalUsdt).toFixed(4)
  );

  // Confirmed rewards strictly separated from PENDING rewards (NET-01)
  const confirmedRewardsUsdt = Number(
    userRewards
      .filter((r) => r.status === 'CONFIRMED')
      .reduce((acc, r) => acc + r.netAmountUsdt, 0)
      .toFixed(4)
  );

  const pendingRewardsUsdt = Number(
    userRewards
      .filter((r) => r.status === 'PENDING')
      .reduce((acc, r) => acc + r.netAmountUsdt, 0)
      .toFixed(4)
  );

  const accountableFeesUsdt = Number(
    userLedger
      .filter((l) => l.status === 'CONFIRMED' && l.type === 'FEE')
      .reduce((acc, l) => acc + Math.abs(l.fee || l.netAmount), 0)
      .toFixed(4)
  );

  // Pending transfers NEVER counted in confirmed capital (TRF-04)
  const pendingTransfersNetUsdt = Number(
    userTransfers
      .filter((t) => t.state === 'SUBMITTED' || t.state === 'PENDING')
      .reduce((acc, t) => acc + t.netAmount, 0)
      .toFixed(4)
  );

  // Section 9.1 formula: Capital net confirmé = valeur des actifs confirmés + récompenses reçues - frais/dépenses comptabilisables
  const confirmedCapitalUsdt = Number(
    (confirmedAssetsUsdt + confirmedRewardsUsdt - accountableFeesUsdt).toFixed(4)
  );

  const denom = user.targetCapital - user.initialCapital;
  const progressRatio = denom > 0 ? (confirmedCapitalUsdt - user.initialCapital) / denom : 0;
  const progressPercentClamped = Math.max(0, Math.min(100, Number((progressRatio * 100).toFixed(2))));

  const latestSync = userExchanges
    .map((e) => e.lastSyncAtUtc)
    .filter((d): d is string => Boolean(d))
    .sort()
    .pop() ?? null;

  return {
    referenceCurrency: user.referenceCurrency,
    conversionRateFromUsdt: fx.rates[user.referenceCurrency] ?? 1,
    priceSource: fx.source,
    priceTimestampUtc: fx.fetchedAtUtc,
    priceStale: fx.isStale,
    initialCapitalUsdt: user.initialCapital,
    initialCapitalProvenance: user.initialCapitalProvenance,
    targetCapitalUsdt: user.targetCapital,
    confirmedCapitalUsdt,
    confirmedAssetsUsdt,
    confirmedRewardsUsdt,
    accountableFeesUsdt,
    pendingRewardsUsdt,
    pendingTransfersNetUsdt,
    progressRatio: Number(progressRatio.toFixed(4)),
    progressPercentClamped,
    syncedExchangeCapitalUsdt: Number(syncedExchangeCapitalUsdt.toFixed(4)),
    walletCapitalUsdt: Number(walletCapitalUsdt.toFixed(4)),
    manualCapitalUsdt: Number(manualLedgerDelta.toFixed(4)),
    lastExchangeSyncUtc: latestSync,
  };
}

// Deterministic OHLCV generator anchored around real current spot price for technical analysis & backtesting
function computeEMA(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  let ema = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) {
    ema = i === 0 ? values[i] : values[i] * k + ema * (1 - k);
    out.push(ema);
  }
  return out;
}

function computeRSI(values: number[], period = 14): number {
  if (values.length < period + 1) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  if (losses === 0) return 100;
  const rs = gains / period / (losses / period);
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

export async function getMarketScannerData(
  timeframe: '15m' | '1h' | '4h' | '1d' = '4h',
  simulateStale = false
): Promise<MarketAssetData[]> {
  const fx = await getMarketPricesSnapshot();
  const isStale = simulateStale || fx.isStale;

  const specs = [
    { symbol: 'BTC/USDT', name: 'Bitcoin', id: 'bitcoin', spot: fx.btcUsd, vol: 28_400_000_000, chg: 2.14, seed: 11 },
    { symbol: 'ETH/USDT', name: 'Ethereum', id: 'ethereum', spot: fx.ethUsd, vol: 14_200_000_000, chg: 1.48, seed: 23 },
    { symbol: 'SOL/USDT', name: 'Solana', id: 'solana', spot: fx.solUsd, vol: 4_850_000_000, chg: 4.12, seed: 37 },
    { symbol: 'BNB/USDT', name: 'BNB', id: 'binancecoin', spot: fx.bnbUsd, vol: 1_920_000_000, chg: -0.64, seed: 41 },
    { symbol: 'TON/USDT', name: 'Toncoin', id: 'the-open-network', spot: fx.tonUsd, vol: 420_000_000, chg: 3.05, seed: 53 },
    { symbol: 'ARB/USDT', name: 'Arbitrum', id: 'arbitrum', spot: fx.arbUsd, vol: 315_000_000, chg: -1.22, seed: 67 },
  ];

  const stepMs =
    timeframe === '15m' ? 900_000 : timeframe === '1h' ? 3_600_000 : timeframe === '4h' ? 14_400_000 : 86_400_000;
  const count = 90;
  const anchorTime = isStale ? Date.now() - 1000 * 60 * 95 : Date.now();

  return Promise.all(
    specs.map(async (spec) => {
      // Bougies réelles en priorité ; le générateur synthétique ne sert plus que
      // de repli explicite (réseau indisponible, données périmées demandées).
      const liveCandles = isStale ? null : await fetchKlines(spec.symbol, timeframe, count);
      const candles: MarketCandle[] = liveCandles ?? buildSyntheticCandles(spec, stepMs, count, anchorTime);
      const candleSource = liveCandles ? 'Binance Public API (OHLCV)' : 'Synthétique (repli)';

    const closes = candles.map((c) => c.close);
    const ema20Arr = computeEMA(closes, 20);
    const ema50Arr = computeEMA(closes, 50);
    const ema200Arr = computeEMA(closes, 200);
    const ema12Arr = computeEMA(closes, 12);
    const ema26Arr = computeEMA(closes, 26);

    const ema20 = Number(ema20Arr[ema20Arr.length - 1].toFixed(4));
    const ema50 = Number(ema50Arr[ema50Arr.length - 1].toFixed(4));
    const ema200 = Number(ema200Arr[ema200Arr.length - 1].toFixed(4));
    const rsi14 = computeRSI(closes, 14);
    const macdSeries = ema12Arr.map((v, i) => v - ema26Arr[i]);
    const macdSigArr = computeEMA(macdSeries, 9);
    const macd = Number(macdSeries[macdSeries.length - 1].toFixed(4));
    const macdSignal = Number(macdSigArr[macdSigArr.length - 1].toFixed(4));
    const macdHistogram = Number((macd - macdSignal).toFixed(4));

    const trValues = candles.slice(-14).map((c) => c.high - c.low);
    const atr14 = Number((trValues.reduce((a, b) => a + b, 0) / trValues.length).toFixed(4));

    let pvSum = 0;
    let vSum = 0;
    for (const c of candles.slice(-24)) {
      const typical = (c.high + c.low + c.close) / 3;
      pvSum += typical * c.volume;
      vSum += c.volume;
    }
    const vwap = Number((vSum > 0 ? pvSum / vSum : spec.spot).toFixed(4));
    const avgVol = candles.slice(-20).reduce((a, c) => a + c.volume, 0) / 20;
    const relativeVolume = Number((candles[candles.length - 1].volume / (avgVol || 1)).toFixed(2));
    const recentLows = candles.slice(-20).map((c) => c.low);
    const recentHighs = candles.slice(-20).map((c) => c.high);
    const support = Math.min(...recentLows);
    const resistance = Math.max(...recentHighs);

    // DATA-01: When stale, neutralize signals explicitly
    const signals = isStale
      ? [
          {
            name: 'Fraîcheur des données',
            bias: 'NEUTRALIZED_STALE' as const,
            explanation: `Données périmées (${fx.fetchedAtUtc}). Signaux neutralisés jusqu'au prochain rafraîchissement.`,
          },
        ]
      : [
          {
            name: 'Tendance EMA 20/50',
            bias: ema20 > ema50 ? ('BULLISH' as const) : ('BEARISH' as const),
            explanation:
              ema20 > ema50
                ? `EMA20 (${ema20}) au-dessus de EMA50 (${ema50}) — dynamique haussière de court terme (non prescriptif).`
                : `EMA20 (${ema20}) sous EMA50 (${ema50}) — repli technique observé.`,
          },
          {
            name: 'Momentum RSI (14)',
            bias: rsi14 > 65 ? ('BEARISH' as const) : rsi14 < 38 ? ('BULLISH' as const) : ('NEUTRAL' as const),
            explanation: `RSI à ${rsi14} (${rsi14 > 65 ? 'zone de surchauffe' : rsi14 < 38 ? 'zone basse' : 'zone neutre'}).`,
          },
          {
            name: 'Histogramme MACD',
            bias: macdHistogram >= 0 ? ('BULLISH' as const) : ('BEARISH' as const),
            explanation: `MACD ${macd >= macdSignal ? 'au-dessus' : 'en dessous'} de la ligne signal (hist: ${macdHistogram}).`,
          },
        ];

    return {
      symbol: spec.symbol,
      name: spec.name,
      coingeckoId: spec.id,
      priceUsdt: spec.spot,
      change24hPct: spec.chg,
      volume24hUsdt: spec.vol,
      high24h: resistance,
      low24h: support,
      source: liveCandles ? `${fx.source} + ${candleSource}` : `${fx.source} · bougies ${candleSource}`,
      fetchedAtUtc: fx.fetchedAtUtc,
      isStale,
      isDemoFallback: !liveCandles || fx.isStale,
      candles,
      indicators: {
        ema20,
        ema50,
        ema200,
        rsi14,
        macd,
        macdSignal,
        macdHistogram,
        atr14,
        vwap,
        relativeVolume,
        support,
        resistance,
        signals,
      },
    };
    })
  );
}

/** Générateur synthétique de repli, ancré sur le prix spot réel. */
function buildSyntheticCandles(
  spec: { spot: number; seed: number; vol: number },
  stepMs: number,
  count: number,
  anchorTime: number
): MarketCandle[] {
  const candles: MarketCandle[] = [];
  let price = spec.spot * (0.91 + ((spec.seed % 7) * 0.01));
  for (let i = count - 1; i >= 0; i--) {
    const idx = count - i;
    const wave =
      Math.sin((idx + spec.seed) * 0.24) * 0.014 +
      Math.cos((idx + spec.seed * 2) * 0.11) * 0.009 +
      0.0012;
    const open = price;
    const close = i === 0 ? spec.spot : Number((open * (1 + wave)).toFixed(spec.spot > 20 ? 2 : 4));
    const spread = Math.abs(close - open) + open * 0.006;
    const high = Number((Math.max(open, close) + spread * 0.6).toFixed(spec.spot > 20 ? 2 : 4));
    const low = Number((Math.min(open, close) - spread * 0.55).toFixed(spec.spot > 20 ? 2 : 4));
    const volume = Math.round((spec.vol / 24) * (0.6 + Math.abs(Math.sin(idx * 0.7)) * 0.8));
    candles.push({
      timestampUtc: new Date(anchorTime - i * stepMs).toISOString(),
      open: Number(open.toFixed(spec.spot > 20 ? 2 : 4)),
      high,
      low,
      close,
      volume,
    });
    price = close;
  }
  return candles;
}

export async function runChronologicalBacktest(params: {
  userId: string;
  strategyName: BacktestRun['strategyName'];
  symbol: string;
  timeframe: '1h' | '4h' | '1d';
  periodDays: number;
  virtualCapitalUsdt: number;
  feePct: number;
  slippagePct: number;
}): Promise<BacktestRun> {
  const assets = await getMarketScannerData(params.timeframe, false);
  const asset = assets.find((a) => a.symbol === params.symbol) ?? assets[0];
  const candles = asset.candles;
  const closes = candles.map((c) => c.close);
  const ema20 = computeEMA(closes, 20);
  const ema50 = computeEMA(closes, 50);

  let cash = params.virtualCapitalUsdt;
  let positionQty = 0;
  let entryPrice = 0;
  let peakEquity = cash;
  let maxDd = 0;
  let grossWins = 0;
  let grossLosses = 0;
  let wins = 0;
  let losses = 0;
  const costRate = (params.feePct + params.slippagePct) / 100;

  const equityCurve: Array<{ index: number; timestampUtc: string; equity: number }> = [];

  for (let i = 15; i < candles.length; i++) {
    const price = candles[i].close;
    const prevEmaDiff = ema20[i - 1] - ema50[i - 1];
    const currEmaDiff = ema20[i] - ema50[i];
    const localRsi = computeRSI(closes.slice(0, i + 1), 14);

    let wantLong = false;
    let wantExit = false;

    if (params.strategyName === 'EMA_CROSS_20_50') {
      wantLong = prevEmaDiff <= 0 && currEmaDiff > 0;
      wantExit = prevEmaDiff >= 0 && currEmaDiff < 0;
    } else if (params.strategyName === 'RSI_MEAN_REVERSION') {
      wantLong = localRsi < 42;
      wantExit = localRsi > 62;
    } else if (params.strategyName === 'MACD_MOMENTUM') {
      wantLong = currEmaDiff > 0 && candles[i].close > candles[i - 1].close;
      wantExit = currEmaDiff < 0;
    } else {
      const mean = (candles[i - 1].high + candles[i - 1].low) / 2;
      wantLong = price < mean * 0.992;
      wantExit = price > mean * 1.01;
    }

    if (positionQty === 0 && wantLong) {
      const effectiveBuy = price * (1 + costRate);
      positionQty = cash / effectiveBuy;
      entryPrice = effectiveBuy;
      cash = 0;
    } else if (positionQty > 0 && (wantExit || i === candles.length - 1)) {
      const effectiveSell = price * (1 - costRate);
      const proceeds = positionQty * effectiveSell;
      const tradePnl = proceeds - positionQty * entryPrice;
      if (tradePnl >= 0) {
        grossWins += tradePnl;
        wins++;
      } else {
        grossLosses += Math.abs(tradePnl);
        losses++;
      }
      cash = proceeds;
      positionQty = 0;
      entryPrice = 0;
    }

    const equity = Number((cash + positionQty * price).toFixed(4));
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDd) maxDd = dd;

    equityCurve.push({
      index: i,
      timestampUtc: candles[i].timestampUtc,
      equity,
    });
  }

  const finalEquityUsdt = equityCurve[equityCurve.length - 1]?.equity ?? params.virtualCapitalUsdt;
  const netPnlUsdt = Number((finalEquityUsdt - params.virtualCapitalUsdt).toFixed(4));
  const netPnlPct = Number(((netPnlUsdt / params.virtualCapitalUsdt) * 100).toFixed(2));
  const tradesCount = wins + losses;
  const profitFactor =
    grossLosses > 0 ? Number((grossWins / grossLosses).toFixed(2)) : grossWins > 0 ? 9.99 : 1.0;
  const expectancyUsdt = tradesCount > 0 ? Number((netPnlUsdt / tradesCount).toFixed(4)) : 0;
  const winRatePct = tradesCount > 0 ? Number(((wins / tradesCount) * 100).toFixed(1)) : 0;

  return {
    id: `bt-${crypto.randomUUID()}`,
    userId: params.userId,
    strategyName: params.strategyName,
    symbol: asset.symbol,
    timeframe: params.timeframe,
    periodDays: params.periodDays,
    virtualCapitalUsdt: params.virtualCapitalUsdt,
    feePct: params.feePct,
    slippagePct: params.slippagePct,
    finalEquityUsdt,
    netPnlUsdt,
    netPnlPct,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    profitFactor,
    expectancyUsdt,
    winRatePct,
    tradesCount,
    equityCurve,
    createdAtUtc: new Date().toISOString(),
    isSimulationOnly: true,
  };
}

export function analyzeRiskAndScam(input: {
  url?: string;
  message?: string;
  contractOrSignature?: string;
}): RiskScanResult {
  const findings: RiskScanResult['findings'] = [];
  const combined = `${input.url ?? ''} ${input.message ?? ''} ${input.contractOrSignature ?? ''}`.toLowerCase();

  if (/\b(seed\s*phrase|recovery\s*phrase|mnemonic|12\s*words|24\s*words|private\s*key|clé\s*privée)\b/i.test(combined)) {
    findings.push({
      code: 'SEED_OR_KEY_REQUEST',
      severity: 'CRITICAL',
      title: 'Demande de seed phrase ou clé privée détectée',
      detail: 'Aucune plateforme légitime ni USDT Growth Agent ne demande jamais votre phrase de récupération ou clé privée.',
    });
  }

  if (/ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff|unlimited\s*approv|setapprovalforall|permit2/i.test(combined)) {
    findings.push({
      code: 'UNLIMITED_APPROVAL_OR_BLIND_SIG',
      severity: 'CRITICAL',
      title: 'Signature ou approbation token illimitée suspectée',
      detail: 'L’approbation illimitée (MAX_UINT256 / setApprovalForAll) expose l’ensemble des soldes de ce token sur le wallet.',
    });
  }

  if (input.url) {
    try {
      const parsed = new URL(input.url.trim());
      if (parsed.protocol !== 'https:') {
        findings.push({
          code: 'INSECURE_SCHEME',
          severity: 'WARNING',
          title: 'Protocole non chiffré (non-HTTPS)',
          detail: 'Le lien n’utilise pas HTTPS.',
        });
      }
      if (/xn--/.test(parsed.hostname) || /\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(parsed.hostname)) {
        findings.push({
          code: 'SUSPICIOUS_HOST',
          severity: 'CRITICAL',
          title: 'Nom de domaine punycode ou adresse IP directe',
          detail: `Hôte suspect (${parsed.hostname}) fréquemment utilisé pour le typosquatting.`,
        });
      }
      if (/(bit\.ly|tinyurl\.com|t\.co|rb\.gy|claim-airdrop|bonus-usdt|okx-support|binance-claim)/i.test(parsed.hostname + parsed.pathname)) {
        findings.push({
          code: 'PHISHING_PATTERN',
          severity: 'CRITICAL',
          title: 'Motif de domaine/raccourcisseur à haut risque de phishing',
          detail: 'Vérifiez manuellement le domaine officiel racine avant toute interaction.',
        });
      }
    } catch {
      findings.push({
        code: 'INVALID_URL',
        severity: 'WARNING',
        title: 'Format URL invalide',
        detail: 'Impossible d’analyser la structure DNS de l’URL fournie.',
      });
    }
  }

  if (/(guaranteed\s*profit|100%\s*return|double\s*your\s*usdt|send\s*.*\s*receive\s*2x|rendement\s*garanti)/i.test(combined)) {
    findings.push({
      code: 'GUARANTEED_RETURN_BAIT',
      severity: 'CRITICAL',
      title: 'Promesse de rendement garanti ou multiplicateur',
      detail: 'Les offres promettant un gain garanti ou un doublement de dépôt sont des schémas frauduleux connus.',
    });
  }

  if (/(dust|unexpected\s*token|claim\s*reward\s*now|urgent\s*24h)/i.test(combined)) {
    findings.push({
      code: 'URGENCY_OR_DUST',
      severity: 'WARNING',
      title: 'Dépôt inattendu ou sentiment d’urgence artificiel',
      detail: 'Ne pas interagir avec des tokens reçus sans sollicitation dans votre wallet.',
    });
  }

  if (findings.length === 0) {
    findings.push({
      code: 'NO_OBVIOUS_HEURISTIC_HIT',
      severity: 'INFO',
      title: 'Aucun motif critique détecté par l’analyse heuristique',
      detail: 'Vérifiez toujours l’URL officielle, les permissions demandées par votre wallet et les conditions sur testnet.',
    });
  }

  const hasCritical = findings.some((f) => f.severity === 'CRITICAL');
  const hasWarning = findings.some((f) => f.severity === 'WARNING');

  return {
    riskLevel: hasCritical ? 'CRITICAL' : hasWarning ? 'HIGH' : 'LOW',
    findings,
    disclaimer:
      'Avertissement : cet outil applique des règles heuristiques locales et ne constitue jamais une certification de sécurité ni un audit de contrat.',
    analyzedAtUtc: new Date().toISOString(),
  };
}

// Network & address validation for non-custodial Transfer Center (TRF-02, TRF-03)
export const SUPPORTED_NETWORKS: Record<
  string,
  {
    label: string;
    assets: string[];
    addressRegex: RegExp;
    memoRequiredAssets: string[];
    estimatedFeeUsdt: number;
    requiredConfirmations: number;
  }
> = {
  'Arbitrum One': {
    label: 'Arbitrum One',
    assets: ['USDT', 'USDC', 'ETH'],
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    memoRequiredAssets: [],
    estimatedFeeUsdt: 0.08,
    requiredConfirmations: 12,
  },
  'Arbitrum Sepolia (Testnet)': {
    label: 'Arbitrum Sepolia (Testnet)',
    assets: ['USDT', 'ETH'],
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    memoRequiredAssets: [],
    estimatedFeeUsdt: 0.01,
    requiredConfirmations: 3,
  },
  'ERC20 (Ethereum)': {
    label: 'ERC20 (Ethereum)',
    assets: ['USDT', 'USDC', 'ETH'],
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    memoRequiredAssets: [],
    estimatedFeeUsdt: 4.5,
    requiredConfirmations: 12,
  },
  'TRC20 (Tron)': {
    label: 'TRC20 (Tron)',
    assets: ['USDT', 'TRX'],
    addressRegex: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
    memoRequiredAssets: [],
    estimatedFeeUsdt: 1.0,
    requiredConfirmations: 19,
  },
  'Solana': {
    label: 'Solana',
    assets: ['USDT', 'USDC', 'SOL'],
    addressRegex: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
    memoRequiredAssets: [],
    estimatedFeeUsdt: 0.02,
    requiredConfirmations: 32,
  },
  'XRP Ledger': {
    label: 'XRP Ledger',
    assets: ['XRP'],
    addressRegex: /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/,
    memoRequiredAssets: ['XRP'],
    estimatedFeeUsdt: 0.01,
    requiredConfirmations: 1,
  },
};

export function validateTransferParams(input: {
  asset: string;
  network: string;
  address: string;
  memoTag?: string | null;
  amount: number;
}): { ok: true; networkSpec: (typeof SUPPORTED_NETWORKS)[string] } | { ok: false; error: string } {
  const spec = SUPPORTED_NETWORKS[input.network];
  if (!spec) {
    return { ok: false, error: `Réseau non supporté : ${input.network}.` };
  }
  if (!spec.assets.includes(input.asset)) {
    return {
      ok: false,
      error: `Incompatibilité réseau/actif (TRF-03) : ${input.asset} n'est pas supporté sur ${input.network}.`,
    };
  }
  if (!spec.addressRegex.test(input.address.trim())) {
    return {
      ok: false,
      error: `Format d'adresse invalide pour le réseau ${input.network}.`,
    };
  }
  if (spec.memoRequiredAssets.includes(input.asset) && (!input.memoTag || input.memoTag.trim().length === 0)) {
    return {
      ok: false,
      error: `Memo / Destination Tag obligatoire pour ${input.asset} sur ${input.network} vers un exchange.`,
    };
  }
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return { ok: false, error: 'Le montant doit être strictement positif.' };
  }
  return { ok: true, networkSpec: spec };
}
