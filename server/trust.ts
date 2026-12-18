import type {
  Opportunity,
  OpportunityVerification,
  SocialTruthReport,
  TrustProof,
  TrustRuleCategory,
  TrustRuleResult,
  TrustRuleStatus,
  TrustVerdict,
} from '../src/types/domain.ts';

/**
 * Moteur de confiance (phase 9).
 *
 * Chaque opportunité est jugée par des règles explicites. Une règle a un statut :
 * - PASS : la preuve existe et la condition est remplie ;
 * - FAIL : la condition est contredite par une preuve ou un fait déclaré ;
 * - UNKNOWN : aucune preuve n'a encore été fournie (elle ne rapporte aucun point).
 *
 * Le score de confiance est la part du poids des règles PASS sur le poids des
 * règles applicables. Le score d'arnaque combine les signaux sociaux, le texte
 * de l'offre, les faits de marché et de contrat. La pondération contrat reprend
 * celle du projet memecoin-discovery-engine (MIT) : liquidité 30 %, contrat 35 %,
 * concentration des détenteurs 20 %, historique du créateur 15 %.
 *
 * Aucune promesse de gain n'est faite : ce moteur dit seulement à quel point
 * une offre est étayée, et signale les motifs d'arnaque connus.
 */

const SCAM_TEXT_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  {
    label: 'promesse de rendement garanti',
    pattern: /(rendement\s+garanti|gain\s+garanti|profit\s+garanti|guaranteed\s+(?:profit|return|reward)|risk[- ]free|sans\s+risque|double(?:r)?\s+(?:votre|your)\s+(?:usdt|d[ée]p[ôo]t|capital|deposit)|2x\s+garanti)/i,
  },
  {
    label: 'demande de phrase de récupération ou de clé privée',
    pattern: /(seed\s*phrase|recovery\s*phrase|phrase\s+de\s+r[ée]cup[ée]ration|cl[ée]\s+priv[ée]e|private\s+key|12\s+words|24\s+words)/i,
  },
  {
    label: 'paiement immédiat contre un gain promis',
    pattern: /(envoyez\s+.{0,40}\s+recevez|send\s+.{0,40}\s+(?:to\s+)?receive|claim\s+now.{0,30}24h|urgent\s+24h)/i,
  },
];

const PHISHING_HOST = /(bit\.ly|tinyurl\.com|t\.co|rb\.gy|claim-airdrop|bonus-usdt|okx-support|binance-claim)/i;

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function hostOf(url: string): { ok: boolean; host: string; suspicious: boolean; reason: string } {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      return { ok: false, host: parsed.hostname, suspicious: false, reason: 'la source n’utilise pas HTTPS' };
    }
    const host = parsed.hostname.toLowerCase();
    if (/xn--/.test(host) || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
      return { ok: false, host, suspicious: true, reason: `hôte suspect (${host})` };
    }
    if (PHISHING_HOST.test(host + parsed.pathname)) {
      return { ok: false, host, suspicious: true, reason: 'motif de domaine à haut risque de phishing' };
    }
    return { ok: true, host, suspicious: false, reason: `source officielle sur ${host}` };
  } catch {
    return { ok: false, host: '', suspicious: false, reason: 'URL officielle invalide' };
  }
}

function explorerUrl(contract: { chain?: string; address?: string }): string | null {
  const address = contract.address?.trim();
  if (!address) return null;
  const chain = (contract.chain ?? '').toLowerCase();
  const base: Record<string, string> = {
    ethereum: 'https://etherscan.io/address/',
    eth: 'https://etherscan.io/address/',
    bsc: 'https://bscscan.com/address/',
    bnb: 'https://bscscan.com/address/',
    base: 'https://basescan.org/address/',
    arbitrum: 'https://arbiscan.io/address/',
    polygon: 'https://polygonscan.com/address/',
    optimism: 'https://optimistic.etherscan.io/address/',
    solana: 'https://solscan.io/account/',
  };
  const prefix = base[chain];
  return prefix ? `${prefix}${encodeURIComponent(address)}` : null;
}

export function buildVerification(
  opp: Opportunity,
  social: SocialTruthReport | null = null,
  now: Date = new Date()
): OpportunityVerification {
  const rules: TrustRuleResult[] = [];
  const proofs: TrustProof[] = [];
  const nowIso = now.toISOString();

  const add = (
    id: string,
    label: string,
    category: TrustRuleCategory,
    status: TrustRuleStatus,
    weight: number,
    critical: boolean,
    detail: string,
    proofUrl: string | null = null
  ) => {
    rules.push({ id, label, category, status, weight, critical, detail, proofUrl });
  };

  // --- Source officielle ---
  const source = hostOf(opp.evidence?.officialUrl ?? '');
  add(
    'source_https',
    'Source officielle HTTPS de confiance',
    'SOURCE',
    source.ok ? 'PASS' : 'FAIL',
    12,
    true,
    source.reason,
    opp.evidence?.officialUrl ?? null
  );

  const capturedMs = new Date(opp.evidence?.capturedAtUtc ?? '').getTime();
  if (!Number.isFinite(capturedMs)) {
    add('source_fresh', 'Preuve source récente', 'SOURCE', 'UNKNOWN', 8, false, 'Date de capture de la preuve illisible.');
  } else {
    const ageDays = (now.getTime() - capturedMs) / 86400_000;
    const status: TrustRuleStatus = ageDays <= 14 ? 'PASS' : ageDays <= 45 ? 'UNKNOWN' : 'FAIL';
    add(
      'source_fresh',
      'Preuve source récente',
      'SOURCE',
      status,
      8,
      false,
      status === 'PASS'
        ? `Preuve capturée il y a ${Math.max(0, Math.floor(ageDays))} jour(s).`
        : status === 'UNKNOWN'
          ? `Preuve ancienne (${Math.floor(ageDays)} jours) : à rafraîchir avant de conclure.`
          : `Preuve trop ancienne (${Math.floor(ageDays)} jours) : elle ne prouve plus l’offre actuelle.`,
      opp.evidence?.officialUrl ?? null
    );
  }

  const complete = Boolean(opp.evidence?.sourceName && opp.evidence?.excerpt && opp.evidence.excerpt.length >= 20);
  add(
    'source_complete',
    'Preuve source complète (nom + extrait)',
    'SOURCE',
    complete ? 'PASS' : 'FAIL',
    8,
    false,
    complete ? `Source « ${opp.evidence.sourceName} » avec extrait daté.` : 'Nom de source ou extrait sourcé manquant.',
    opp.evidence?.officialUrl ?? null
  );

  // --- Échéance ---
  const deadlineMs = new Date(opp.deadlineUtc).getTime();
  const deadlineFuture = Number.isFinite(deadlineMs) && deadlineMs > now.getTime();
  add(
    'deadline',
    'Échéance encore ouverte',
    'DEADLINE',
    deadlineFuture ? 'PASS' : 'FAIL',
    10,
    false,
    deadlineFuture ? `Ouverte jusqu’au ${opp.deadlineUtc.slice(0, 10)}.` : 'La date limite est dépassée ou invalide.',
    opp.evidence?.officialUrl ?? null
  );

  // --- Gain et dépôt ---
  if (!isNumber(opp.grossRewardUsdt) || opp.grossRewardUsdt <= 0) {
    add('reward_net_positive', 'Gain net positif', 'REWARD', 'UNKNOWN', 10, false, 'Gain brut non fourni par la source.');
  } else if (!isNumber(opp.netEstimatedUsdt) || opp.netEstimatedUsdt <= 0) {
    add('reward_net_positive', 'Gain net positif', 'REWARD', 'FAIL', 10, false, 'Le gain net estimé après frais est nul ou négatif.');
  } else {
    add(
      'reward_net_positive',
      'Gain net positif',
      'REWARD',
      'PASS',
      10,
      false,
      `Gain net estimé : ${opp.netEstimatedUsdt.toFixed(2)} USDT après frais.`
    );
  }

  if (!opp.requiresDeposit) {
    add('deposit_guard', 'Aucun dépôt requis', 'DEPOSIT', 'PASS', 10, false, 'La campagne ne demande pas de capital bloqué.');
  } else if (isNumber(opp.minDepositUsdt) && opp.minDepositUsdt <= 50) {
    add(
      'deposit_guard',
      'Dépôt limité',
      'DEPOSIT',
      'PASS',
      10,
      false,
      `Dépôt possible de ${opp.minDepositUsdt} USDT : risque plafonné, retrait à vérifier.`
    );
  } else {
    add(
      'deposit_guard',
      'Dépôt requis élevé',
      'DEPOSIT',
      'FAIL',
      10,
      false,
      `Dépôt requis de ${isNumber(opp.minDepositUsdt) ? opp.minDepositUsdt : '?'} USDT : capital exposé.`
    );
  }

  // --- Texte : motifs d'arnaque connus ---
  const combinedText = [
    opp.title,
    opp.fullConditions,
    opp.withdrawalConditions,
    ...(Array.isArray(opp.steps) ? opp.steps : []),
  ].join(' \n ');
  const textHits = SCAM_TEXT_PATTERNS.filter((entry) => entry.pattern.test(combinedText)).map((entry) => entry.label);
  add(
    'text_scam_scan',
    'Aucun motif d’arnaque dans le texte',
    'SOURCE',
    textHits.length === 0 ? 'PASS' : 'FAIL',
    10,
    true,
    textHits.length === 0
      ? 'Aucune promesse de rendement garanti, demande de clé privée ou paiement immédiat détecté.'
      : `Motifs détectés : ${textHits.join(', ')}.`,
    opp.evidence?.officialUrl ?? null
  );

  add(
    'countries_defined',
    'Pays exclus documentés',
    'SOURCE',
    Array.isArray(opp.excludedCountries) && opp.excludedCountries.length > 0 ? 'PASS' : 'UNKNOWN',
    4,
    false,
    Array.isArray(opp.excludedCountries) && opp.excludedCountries.length > 0
      ? `${opp.excludedCountries.length} pays exclu(s) indiqué(s) par la source.`
      : 'Aucune liste de pays exclus fournie.'
  );

  add(
    'risk_flags',
    'Aucun point de vigilance déclaré',
    'SOURCE',
    Array.isArray(opp.riskFlags) && opp.riskFlags.length === 0 ? 'PASS' : 'FAIL',
    4,
    false,
    Array.isArray(opp.riskFlags) && opp.riskFlags.length === 0
      ? 'Aucun point de vigilance signalé.'
      : `${opp.riskFlags.length} point(s) de vigilance : ${opp.riskFlags.slice(0, 2).join(' ; ')}.`
  );

  add(
    'evidence_distribution',
    'Preuve de distribution des gains',
    'SOURCE',
    opp.evidence?.distributionProof ? 'PASS' : 'UNKNOWN',
    4,
    false,
    opp.evidence?.distributionProof
      ? `Preuve fournie : ${String(opp.evidence.distributionProof).slice(0, 120)}`
      : 'Aucune preuve de paiement antérieur fournie.',
    opp.evidence?.officialUrl ?? null
  );

  // --- Marché ---
  const market = opp.trustInputs?.market;
  let marketRuleRisk = 0;
  if (market) {
    if (!isNumber(market.liquidityUsd)) {
      add('market_liquidity', 'Liquidité suffisante', 'MARKET', 'UNKNOWN', 10, false, 'Liquidité non fournie.');
    } else if (market.liquidityUsd >= 100_000) {
      add('market_liquidity', 'Liquidité suffisante', 'MARKET', 'PASS', 10, false, `Liquidité : ${Math.round(market.liquidityUsd).toLocaleString('fr-FR')} USD.`);
    } else if (market.liquidityUsd >= 25_000) {
      add('market_liquidity', 'Liquidité suffisante', 'MARKET', 'UNKNOWN', 10, false, `Liquidité moyenne (${Math.round(market.liquidityUsd).toLocaleString('fr-FR')} USD), sous le seuil de 100 000 USD.`);
    } else {
      marketRuleRisk = Math.max(marketRuleRisk, 40);
      add('market_liquidity', 'Liquidité suffisante', 'MARKET', 'FAIL', 10, false, `Liquidité trop faible (${Math.round(market.liquidityUsd).toLocaleString('fr-FR')} USD) : sortie difficile.`);
    }

    if (market.liquidityLocked === true) {
      add('market_liquidity_locked', 'Liquidité verrouillée', 'MARKET', 'PASS', 10, true, 'La liquidité est déclarée verrouillée.');
    } else if (market.liquidityLocked === false) {
      marketRuleRisk = Math.max(marketRuleRisk, 35);
      add('market_liquidity_locked', 'Liquidité verrouillée', 'MARKET', 'FAIL', 10, true, 'Liquidité non verrouillée : retrait brutal possible par le créateur.');
    } else {
      add('market_liquidity_locked', 'Liquidité verrouillée', 'MARKET', 'UNKNOWN', 10, true, 'Verrouillage de la liquidité non fourni.');
    }

    if (!isNumber(market.liquidityChange5mPct)) {
      add('market_liquidity_change', 'Liquidité stable (5 min)', 'MARKET', 'UNKNOWN', 8, true, 'Variation de liquidité non fournie.');
    } else if (market.liquidityChange5mPct > -20) {
      add('market_liquidity_change', 'Liquidité stable (5 min)', 'MARKET', 'PASS', 8, true, `Variation sur 5 min : ${market.liquidityChange5mPct.toFixed(1)} %.`);
    } else if (market.liquidityChange5mPct >= -50) {
      add('market_liquidity_change', 'Liquidité stable (5 min)', 'MARKET', 'UNKNOWN', 8, true, `Baisse notable (${market.liquidityChange5mPct.toFixed(1)} % sur 5 min) : à surveiller.`);
    } else {
      marketRuleRisk = Math.max(marketRuleRisk, 45);
      add('market_liquidity_change', 'Liquidité stable (5 min)', 'MARKET', 'FAIL', 8, true, `Retrait soudain de liquidité (${market.liquidityChange5mPct.toFixed(1)} % sur 5 min).`);
    }

    if (!isNumber(market.volume24hUsd)) {
      add('market_volume', 'Volume réel suffisant', 'MARKET', 'UNKNOWN', 8, false, 'Volume 24 h non fourni.');
    } else if (market.volume24hUsd >= 50_000) {
      add('market_volume', 'Volume réel suffisant', 'MARKET', 'PASS', 8, false, `Volume 24 h : ${Math.round(market.volume24hUsd).toLocaleString('fr-FR')} USD.`);
    } else if (market.volume24hUsd >= 10_000) {
      add('market_volume', 'Volume réel suffisant', 'MARKET', 'UNKNOWN', 8, false, `Volume modéré (${Math.round(market.volume24hUsd).toLocaleString('fr-FR')} USD).`);
    } else {
      marketRuleRisk = Math.max(marketRuleRisk, 20);
      add('market_volume', 'Volume réel suffisant', 'MARKET', 'FAIL', 8, false, `Volume trop faible (${Math.round(market.volume24hUsd).toLocaleString('fr-FR')} USD).`);
    }

    const marketUrl = market.sourceUrl && /^https:\/\//i.test(market.sourceUrl) ? market.sourceUrl : null;
    proofs.push({
      id: `proof-market-${opp.id}`,
      type: 'MARKET_DATA',
      title: market.sourceName ? `Données de marché : ${market.sourceName}` : 'Données de marché déclarées',
      url: marketUrl,
      capturedAtUtc: nowIso,
      excerpt: `Liquidité ${isNumber(market.liquidityUsd) ? Math.round(market.liquidityUsd).toLocaleString('fr-FR') + ' USD' : 'n/d'}, volume 24 h ${isNumber(market.volume24hUsd) ? Math.round(market.volume24hUsd).toLocaleString('fr-FR') + ' USD' : 'n/d'}.`,
    });
  }

  // --- Contrat ---
  const contract = opp.trustInputs?.contract;
  let contractRuleRisk = 0;
  let holderRuleRisk = 0;
  let creatorRuleRisk = 0;
  let contractRisk = 0;
  let holderRisk = 0;
  let creatorRisk = 0;
  if (contract) {
    if (contract.verified === true) {
      add('contract_verified', 'Contrat vérifié', 'CONTRACT', 'PASS', 10, true, 'Code source du contrat vérifié.');
    } else if (contract.verified === false) {
      contractRuleRisk = Math.max(contractRuleRisk, 30);
      contractRisk += 0.3;
      add('contract_verified', 'Contrat vérifié', 'CONTRACT', 'FAIL', 10, true, 'Contrat non vérifié : code illisible.');
    } else {
      add('contract_verified', 'Contrat vérifié', 'CONTRACT', 'UNKNOWN', 10, true, 'Vérification du contrat non fournie.');
    }

    if (contract.mintable === false) {
      add('contract_no_mint', 'Pas de création de tokens', 'CONTRACT', 'PASS', 8, true, 'Fonction de création (mint) absente.');
    } else if (contract.mintable === true) {
      contractRuleRisk = Math.max(contractRuleRisk, 35);
      contractRisk += 0.35;
      add('contract_no_mint', 'Pas de création de tokens', 'CONTRACT', 'FAIL', 8, true, 'Le contrat peut créer des tokens sans limite (dilution).');
    } else {
      add('contract_no_mint', 'Pas de création de tokens', 'CONTRACT', 'UNKNOWN', 8, true, 'Permission de création (mint) non fournie.');
    }

    if (contract.blacklist === false) {
      add('contract_no_blacklist', 'Pas de liste noire', 'CONTRACT', 'PASS', 8, true, 'Aucune fonction de blocage des ventes.');
    } else if (contract.blacklist === true) {
      contractRuleRisk = Math.max(contractRuleRisk, 30);
      contractRisk += 0.35;
      add('contract_no_blacklist', 'Pas de liste noire', 'CONTRACT', 'FAIL', 8, true, 'Le contrat peut bloquer certains porteurs (liste noire).');
    } else {
      add('contract_no_blacklist', 'Pas de liste noire', 'CONTRACT', 'UNKNOWN', 8, true, 'Permission de liste noire non fournie.');
    }

    if (contract.proxy === false) {
      add('contract_not_proxy', 'Contrat non modifiable', 'CONTRACT', 'PASS', 4, false, 'Le contrat n’est pas un proxy.');
    } else if (contract.proxy === true) {
      contractRuleRisk = Math.max(contractRuleRisk, 15);
      contractRisk += 0.15;
      add('contract_not_proxy', 'Contrat non modifiable', 'CONTRACT', 'FAIL', 4, false, 'Contrat proxy : les règles peuvent changer après achat.');
    } else {
      add('contract_not_proxy', 'Contrat non modifiable', 'CONTRACT', 'UNKNOWN', 4, false, 'Statut proxy non fourni.');
    }

    const taxSum = (isNumber(contract.buyTaxPct) ? contract.buyTaxPct : 0) + (isNumber(contract.sellTaxPct) ? contract.sellTaxPct : 0);
    if (!isNumber(contract.buyTaxPct) && !isNumber(contract.sellTaxPct)) {
      add('contract_tax', 'Frais d’achat et de vente faibles', 'CONTRACT', 'UNKNOWN', 4, false, 'Taxes d’achat et de vente non fournies.');
    } else if (taxSum <= 10) {
      add('contract_tax', 'Frais d’achat et de vente faibles', 'CONTRACT', 'PASS', 4, false, `Taxes combinées : ${taxSum} %.`);
    } else if (taxSum <= 20) {
      add('contract_tax', 'Frais d’achat et de vente faibles', 'CONTRACT', 'UNKNOWN', 4, false, `Taxes élevées (${taxSum} % combinés).`);
    } else {
      contractRuleRisk = Math.max(contractRuleRisk, 20);
      add('contract_tax', 'Frais d’achat et de vente faibles', 'CONTRACT', 'FAIL', 4, false, `Taxes très élevées (${taxSum} % combinés).`);
    }

    if (!isNumber(contract.top10HoldersPct)) {
      add('contract_holders', 'Détention concentrée limitée', 'CONTRACT', 'UNKNOWN', 8, true, 'Concentration des 10 premiers porteurs non fournie.');
      holderRisk += 0.05;
    } else if (contract.top10HoldersPct <= 30) {
      add('contract_holders', 'Détention concentrée limitée', 'CONTRACT', 'PASS', 8, true, `Les 10 premiers porteurs détiennent ${contract.top10HoldersPct.toFixed(1)} % de l’offre.`);
    } else if (contract.top10HoldersPct <= 50) {
      add('contract_holders', 'Détention concentrée limitée', 'CONTRACT', 'UNKNOWN', 8, true, `Concentration moyenne : ${contract.top10HoldersPct.toFixed(1)} %.`);
      holderRisk += 0.15;
    } else {
      holderRuleRisk = Math.max(holderRuleRisk, 25);
      holderRisk += 0.35;
      add('contract_holders', 'Détention concentrée limitée', 'CONTRACT', 'FAIL', 8, true, `Détention très concentrée : ${contract.top10HoldersPct.toFixed(1)} % pour 10 porteurs (vente en masse possible).`);
    }

    if (isNumber(contract.creatorPrevRugCount) && contract.creatorPrevRugCount > 0) {
      creatorRuleRisk = Math.max(creatorRuleRisk, 40);
      creatorRisk += 0.5;
      add('creator_history', 'Créateur sans antécédent d’arnaque', 'CONTRACT', 'FAIL', 4, true, `Le créateur est associé à ${contract.creatorPrevRugCount} arnaque(s) précédente(s).`);
    } else if (contract.creatorPrevRugCount === 0 && isNumber(contract.creatorAgeDays) && contract.creatorAgeDays >= 7) {
      add('creator_history', 'Créateur sans antécédent d’arnaque', 'CONTRACT', 'PASS', 4, true, `Créateur actif depuis ${Math.floor(contract.creatorAgeDays)} jours, aucun antécédent déclaré.`);
    } else if (contract.creatorPrevRugCount === 0) {
      creatorRisk += 0.1;
      add('creator_history', 'Créateur sans antécédent d’arnaque', 'CONTRACT', 'UNKNOWN', 4, true, 'Ancienneté du créateur non fournie ou inférieure à 7 jours.');
    } else {
      add('creator_history', 'Créateur sans antécédent d’arnaque', 'CONTRACT', 'UNKNOWN', 4, true, 'Historique du créateur non fourni.');
    }

    const url = explorerUrl(contract);
    proofs.push({
      id: `proof-onchain-${opp.id}`,
      type: 'ONCHAIN',
      title: `Contrat ${contract.chain ?? 'blockchain'} ${contract.address ? contract.address.slice(0, 10) + '…' : ''}`.trim(),
      url,
      capturedAtUtc: nowIso,
      excerpt:
        [
          contract.verified === true ? 'contrat vérifié' : contract.verified === false ? 'contrat non vérifié' : null,
          contract.mintable === true ? 'création de tokens possible' : contract.mintable === false ? 'pas de création de tokens' : null,
          contract.blacklist === true ? 'liste noire présente' : contract.blacklist === false ? 'pas de liste noire' : null,
          contract.address ? `adresse : ${contract.address}` : null,
        ]
          .filter(Boolean)
          .join(' · ') || 'Faits de contrat non fournis.',
    });
  }

  const liquidity = market;
  let liquidityRisk = 0;
  if (market || contract) {
    if (!liquidity || !isNumber(liquidity.liquidityUsd)) liquidityRisk += 0.1;
    else if (liquidity.liquidityUsd < 20_000) liquidityRisk += 0.4;
    if (!liquidity || liquidity.liquidityLocked === false) liquidityRisk += 0.3;
    else if (liquidity.liquidityLocked === undefined) liquidityRisk += 0.1;
    if (liquidity && isNumber(liquidity.liquidityChange5mPct) && liquidity.liquidityChange5mPct < -50) liquidityRisk += 0.3;
  }
  const rugRiskPct = clampPct(
    100 *
      (0.3 * Math.min(1, liquidityRisk) +
        0.35 * Math.min(1, contractRisk) +
        0.2 * Math.min(1, holderRisk) +
        0.15 * Math.min(1, creatorRisk))
  );

  // --- Social ---
  let socialRisk = 0;
  if (social) {
    const socialRuleStatus: TrustRuleStatus =
      social.verdict === 'REAL' ? 'PASS' : social.verdict === 'LIKELY_SCAM' ? 'FAIL' : 'UNKNOWN';
    socialRisk = social.scamRisk;
    add(
      'social_truth',
      'Vérité sociale (mentions publiques)',
      'SOCIAL',
      socialRuleStatus,
      14,
      true,
      social.verdict === 'REAL'
        ? `${social.mentions} mention(s), ${social.uniqueAuthors} auteur(s), indice de vérité ${social.truthScore}/100.`
        : social.verdict === 'LIKELY_SCAM'
          ? `Signal d’arnaque : ${Math.round(social.suspiciousRatio * 100)} % de messages suspects, risque ${social.scamRisk}/100.`
          : `Signal incertain : ${social.mentions} mention(s), ${social.uniqueAuthors} auteur(s), indice de vérité ${social.truthScore}/100.`,
      social.samples[0]?.url ?? null
    );
    for (const sample of social.samples.slice(0, 3)) {
      proofs.push({
        id: `proof-social-${sample.source}-${sample.author}-${sample.createdAtUtc}`.slice(0, 160),
        type: 'SOCIAL_MENTION',
        title: `${sample.source} · ${sample.author}`,
        url: sample.url,
        capturedAtUtc: sample.createdAtUtc,
        excerpt: sample.text,
      });
    }
  }

  // --- Preuve officielle toujours en tête ---
  proofs.unshift({
    id: `proof-official-${opp.id}`,
    type: 'OFFICIAL_SOURCE',
    title: opp.evidence?.sourceName ? `Source officielle : ${opp.evidence.sourceName}` : 'Source officielle',
    url: opp.evidence?.officialUrl ?? null,
    capturedAtUtc: opp.evidence?.capturedAtUtc ?? nowIso,
    excerpt: (opp.evidence?.excerpt ?? '').slice(0, 300),
  });

  // --- Synthèse ---
  const applicable = rules.reduce((acc, rule) => acc + rule.weight, 0);
  const passed = rules.reduce((acc, rule) => acc + (rule.status === 'PASS' ? rule.weight : 0), 0);
  const trustScore = applicable > 0 ? clampPct((passed / applicable) * 100) : 0;

  const anyCriticalFail = rules.some((rule) => rule.status === 'FAIL' && rule.critical);
  const anyFail = rules.some((rule) => rule.status === 'FAIL');
  const textFailed = rules.find((rule) => rule.id === 'text_scam_scan')?.status === 'FAIL';
  const deadlineFailed = rules.find((rule) => rule.id === 'deadline')?.status === 'FAIL';
  const depositFailed = rules.find((rule) => rule.id === 'deposit_guard')?.status === 'FAIL';
  const sourceFailed = rules.find((rule) => rule.id === 'source_https')?.status === 'FAIL';
  const riskFlagFailed = rules.find((rule) => rule.id === 'risk_flags')?.status === 'FAIL';

  const scamRisk = clampPct(
    Math.max(
      socialRisk,
      textFailed ? 70 : 0,
      sourceFailed ? 55 : 0,
      depositFailed ? 25 : 0,
      riskFlagFailed ? 15 : 0,
      marketRuleRisk,
      contractRuleRisk,
      holderRuleRisk,
      creatorRuleRisk,
      rugRiskPct
    )
  );

  let verdict: TrustVerdict;
  if (anyCriticalFail) {
    verdict = scamRisk >= 50 ? 'FAKE' : 'SUSPICIOUS';
  } else if (scamRisk >= 65) {
    verdict = 'FAKE';
  } else if (deadlineFailed) {
    verdict = 'EXPIRED';
  } else if (anyFail && trustScore < 75) {
    verdict = 'SUSPICIOUS';
  } else if (trustScore >= 80 && !anyFail) {
    verdict = 'VERIFIED';
  } else {
    verdict = 'TO_VERIFY';
  }

  return {
    verdict,
    trustScore,
    scamRisk,
    verifiedAtUtc: nowIso,
    rules,
    proofs,
    social,
  };
}
