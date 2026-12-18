# Phase 9 — Confiance et preuves

Objectif : aucune opportunité n'est présentée comme fiable sans **règles explicites**
et **preuves datées**. Chaque offre reçoit un verdict, un score de confiance sur 100,
un risque d'arnaque sur 100, et un rapport de vérité sociale.

La logique reprend les principes du projet `memecoin-discovery-engine` (licence MIT) :
pondération contrat/liquidité/détenteurs/créateur et analyse des mentions publiques.
Le code est réécrit en TypeScript, sans copie de code Python.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `src/types/domain.ts` | types `OpportunityTrustInputs`, `TrustRuleResult`, `TrustProof`, `SocialTruthReport`, `OpportunityVerification` |
| `server/trust.ts` | moteur de règles pur : verdict, score, risque, preuves |
| `server/socialTruth.ts` | analyse pure des mentions (volume, auteurs, spam, mots-clés, pic) |
| `server/socialCollect.ts` | collecte Bluesky, Mastodon, Lemmy (gratuit, sans clé) avec cache 10 min |
| `server/opportunityIngest.ts` | validation des faits déclarés `trustInputs` |
| `server.ts` | rapport calculé pour chaque opportunité + route interne de rafraîchissement |
| `src/components/OpportunitiesView.tsx` | badge de confiance, filtre « Vérifiées », panneau règles/preuves dans le détail |
| `tests/phase9_trust_check.ts` | 43 contrôles unitaires |
| `tests/phase9_e2e_check.mjs` | 18 contrôles de bout en bout sur serveur local |

## Statuts

| Verdict | Signification |
| --- | --- |
| `VERIFIED` | score ≥ 80, aucune règle en échec |
| `TO_VERIFY` | preuves incomplètes ou insuffisantes |
| `SUSPICIOUS` | au moins une règle en échec, sans preuve d'arnaque directe |
| `FAKE` | règle critique en échec (texte d'arnaque, contrat malveillant, liquidité retirable, signal social d'arnaque) |
| `EXPIRED` | échéance dépassée |

## Scoring

- **Score de confiance** = poids des règles `PASS` / poids total des règles applicables × 100.
  Une règle `UNKNOWN` ne rapporte **aucun** point : pas de preuve, pas de confiance.
- **Risque d'arnaque** = maximum des composantes :
  texte d'arnaque (70), source non fiable (55), dépôt élevé (25), points de vigilance (15),
  marché (jusqu'à 45), contrat/détenteurs/créateur (jusqu'à 40), vérité sociale (0–100),
  et le score rug pull pondéré : liquidité 30 %, contrat 35 %, détenteurs 20 %, créateur 15 %.

## Règles

| ID | Poids | Critique | Condition `PASS` |
| --- | --- | --- | --- |
| `source_https` | 12 | oui | URL officielle HTTPS, sans hôte suspect ni raccourcisseur |
| `source_fresh` | 8 | non | preuve capturée il y a ≤ 14 jours |
| `source_complete` | 8 | non | nom de source + extrait d'au moins 20 caractères |
| `deadline` | 10 | non | échéance dans le futur |
| `reward_net_positive` | 10 | non | gain net estimé > 0 |
| `deposit_guard` | 10 | non | aucun dépôt, ou dépôt ≤ 50 USDT |
| `text_scam_scan` | 10 | oui | aucun motif : rendement garanti, clé privée, paiement immédiat |
| `countries_defined` | 4 | non | au moins un pays exclu documenté |
| `risk_flags` | 4 | non | aucun point de vigilance déclaré |
| `evidence_distribution` | 4 | non | preuve de paiement antérieur fournie |
| `market_liquidity` | 10 | non | liquidité ≥ 100 000 USD |
| `market_liquidity_locked` | 10 | oui | liquidité verrouillée |
| `market_liquidity_change` | 8 | oui | variation sur 5 min > −20 % |
| `market_volume` | 8 | non | volume 24 h ≥ 50 000 USD |
| `contract_verified` | 10 | oui | contrat vérifié |
| `contract_no_mint` | 8 | oui | création de tokens (mint) impossible |
| `contract_no_blacklist` | 8 | oui | pas de liste noire |
| `contract_not_proxy` | 4 | non | contrat non proxy |
| `contract_tax` | 4 | non | taxes achat + vente ≤ 10 % |
| `contract_holders` | 8 | oui | 10 premiers porteurs ≤ 30 % |
| `creator_history` | 4 | oui | aucun antécédent d'arnaque, créateur ≥ 7 jours |
| `social_truth` | 14 | oui | verdict social `REAL` |

Les règles `market_*` ne s'appliquent que si `trustInputs.market` est fourni ; les règles
`contract_*` que si `trustInputs.contract` est fourni ; `social_truth` que si une collecte
sociale a été faite. Sinon elles sont absentes du calcul.

## Vérité sociale

Sources publiques, sans clé et sans compte : **Bluesky** (recherche de posts), **Mastodon**
(chronologie publique du mot-dièse principal), **Lemmy** (recherche de posts).
X/Twitter est exclu (recherche payante) ; Santiment n'est pas utilisé (payant).

Indicateurs : nombre de mentions, auteurs uniques, part de messages répétés (spam),
part de messages contenant arnaque/retrait bloqué/piratage, part publiée dans la dernière
heure (pic), concentration sur un seul auteur. Verdict : `REAL` (≥ 3 mentions, indice ≥ 65,
≤ 10 % de messages suspects), `LIKELY_SCAM` (≥ 25 % de messages suspects ou risque ≥ 60),
sinon `UNCERTAIN`. Zéro mention donne `UNCERTAIN` (absence de preuve, pas preuve d'arnaque).

Chaque rapport garde jusqu'à 8 extraits avec leur lien public et leur date. Les textes
sont nettoyés (caractères de contrôle retirés, 240 caractères max).

## Ingestion avec preuves

L'import existant (`POST /api/v1/internal/ingest-opportunities`, en-tête `x-ingest-secret`)
accepte désormais `trustInputs` (facultatif) :

```json
{
  "id": "opp-exemple-01",
  "title": "Campagne de staking",
  "...": "champs existants inchangés",
  "trustInputs": {
    "socialQuery": "nom du protocole",
    "market": {
      "liquidityUsd": 250000,
      "liquidityLocked": true,
      "liquidityChange5mPct": -2.5,
      "volume24hUsd": 80000,
      "sourceName": "DexScreener",
      "sourceUrl": "https://dexscreener.com/..."
    },
    "contract": {
      "chain": "ethereum",
      "address": "0x...",
      "verified": true,
      "mintable": false,
      "blacklist": false,
      "proxy": false,
      "buyTaxPct": 1,
      "sellTaxPct": 1,
      "top10HoldersPct": 22,
      "creatorAgeDays": 200,
      "creatorPrevRugCount": 0
    }
  }
}
```

Valeurs hors bornes, types incorrects, URL non HTTPS : l'entrée est rejetée avec un motif.

## Rafraîchissement interne

`POST /api/v1/internal/verification/refresh` — en-tête `x-ingest-secret`
(= `INGEST_SECRET`, sinon `SCAN_TRIGGER_SECRET`). Réponse 401 sans secret valide,
503 si le secret n'est pas configuré.

Corps (facultatif) : `{ "ids": ["opp-..."], "social": true, "bypassCache": false }`.
Sans `ids`, 5 premières opportunités du catalogue (15 maximum avec `ids`).
Pour chaque opportunité : collecte sociale (sauf `social: false`), calcul des règles et
preuves, enregistrement dans l'opportunité, audit `OPPORTUNITY_VERIFICATION_REFRESH`.

## Interface

- Carte d'opportunité : badge de verdict + score /100, risque d'arnaque, nombre de règles
  en `PASS` et nombre de mentions sociales.
- Filtre « Vérifiées » : n'affiche que les offres au verdict `VERIFIED`.
- Détail : panneau « Confiance et preuves » avec score, risque, date, liste des règles
  (`PASS` / `FAIL` / `INCONNU`) et de leurs explications, preuves cliquables (source
  officielle, marché, on-chain, mentions sociales), détail de la vérité sociale.

## Résultats vérifiés (18 décembre 2026)

- `npx tsc --noEmit` : OK.
- `npm run build` : OK.
- `npm run test:phase9` : **43 / 43**.
- Collecte sociale réelle : `bitcoin` → 3 sources OK, 40 mentions, 33 auteurs, indice 76,
  risque 9, verdict `REAL` ; `ethereum staking` → 40 mentions, 25 auteurs, indice 83,
  risque 2, verdict `REAL`.
- `npm run test:phase9:e2e` contre un serveur local en mémoire : **18 / 18**
  (ingestion avec preuves, opportunité piège classée `FAKE`, refus 401 sans secret,
  rafraîchissement social réel, persistance du rapport).

## Limites assumées

- Ce n'est ni un audit de contrat ni une certification de sécurité.
- Les faits `market` et `contract` sont **déclarés** par l'import : la preuve de leur
  exactitude doit venir de la source. Sans eux, les règles correspondantes restent
  `UNKNOWN` et ne rapportent aucun point.
- La collecte sociale mesure ce que disent les sources publiques interrogées, pas la
  vérité absolue. Une offre sans mention obtient `UNCERTAIN`, jamais `REAL`.
- Aucune donnée privée ni aucun jeton d'accès n'est utilisé pour la collecte.
