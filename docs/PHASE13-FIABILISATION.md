# Phase 13 — Fiabilisation des transferts, du ledger et des échanges

Cette phase répond aux lacunes du diagnostic `POINT_EXCHANGE` qui n'étaient pas encore
traitées dans les phases 1 à 12. Elle ne refait pas les modules déjà livrés : confiance
et preuves (phase 9), simulation de capital (phase 10), robots (phase 11), trading réel
manuel (phase 12), sécurité et tests d'accès.

## Ce qui reste hors du périmètre non dépositaire

L'application ne construit, ne signe et n'envoie toujours aucune transaction blockchain.
Le dépôt et le retrait restent des intentions suivies. Le serveur vérifie maintenant la
transaction réelle avant tout crédit ; il ne remplace pas l'utilisateur pour signer.

## 1. Allowlist réellement appliquée

- `POST /api/v1/transfers/withdraw-intents` refuse une destination absente de
  l'allowlist du wallet sur le même réseau (`403 DESTINATION_NOT_ALLOWLISTED`).
- Le délai de sécurité de 15 minutes est contrôlé (`423 ALLOWLIST_LOCKED`).
- La confirmation d'un retrait réel vérifie de nouveau l'allowlist avant le crédit.
- L'écran « Transferts » permet d'ajouter, lister et utiliser une adresse autorisée.
- Le réseau choisi doit correspondre au réseau du wallet.

## 2. Preuve de provenance des soldes

- Un wallet porte `balanceSource` (`DEMO`, `USER_ESTIMATE`, `LEDGER_ESTIMATE`),
  un détail et une date de mise à jour. L'interface affiche « solde estimé, non vérifié
  on-chain » ou « solde démo ».
- Un transfert réel confirmé passe la source en `LEDGER_ESTIMATE`.
- Les soldes exchange conservent le détail `free` (disponible) / `used` (bloqué) quand
  l'exchange le fournit, avec la date du prix.

## 3. Vérification on-chain des transferts réels

Module `server/onchainVerify.ts` :

- EVM (Arbitrum One, Arbitrum Sepolia, Ethereum ERC20) : lecture de la transaction et du
  reçu JSON-RPC, contrôle du statut, du destinataire, de l'émetteur éventuel, du montant
  et des confirmations. Les transferts USDT/USDC sont lus dans les journaux `Transfer`.
- XRP Ledger : contrôle du destinataire, du montant, du Destination Tag si obligatoire et
  des confirmations via `tx` et `ledger_current`.
- Tron : TronGrid, contrôle du contrat TRX/TRC20, du destinataire, du montant et du bloc.
- Solana : JSON-RPC `getTransaction`, contrôle des instructions natives ou SPL, du
  propriétaire du compte token et des confirmations.

Comportement :

- hash manquant à la soumission d'un transfert réel : `400 TX_HASH_REQUIRED` ;
- hash déjà utilisé par un autre transfert du compte : `409 DUPLICATE_TX_HASH` ;
- transaction non trouvée ou confirmations insuffisantes : `202` avec état `PENDING` ;
- destinataire, montant ou statut incorrect : `422` et transfert `FAILED` ;
- nœud indisponible : `503`, état `PENDING`, aucun crédit ;
- un transfert de démonstration ou testnet reste `SIMULATED`, clairement marqué.
- Les transferts réels n'acceptent plus de faux hash généré automatiquement.

Variables facultatives pour changer de nœud : `ONCHAIN_RPC_ARBITRUM_ONE`,
`ONCHAIN_RPC_ARBITRUM_SEPOLIA`, `ONCHAIN_RPC_ETHEREUM`, `ONCHAIN_RPC_XRP`,
`ONCHAIN_RPC_TRON`, `ONCHAIN_RPC_SOLANA`. Des valeurs publiques par défaut sont prévues.

## 4. Frais réseau versionnés

- Table `networkFeeParams` persistée dans Postgres, avec un paramètre par réseau et actif.
- Chaque intention de transfert enregistre `estimatedFee`, `feeVersion`, `feeSource`
  (source + version) et `feeTimestampUtc`.
- `GET /api/v1/transfers/network-params` expose le barème et son statut de secours.
- `POST /api/v1/internal/network-fees` (secret d'ingestion `x-ingest-secret`) publie une
  nouvelle version depuis une source externe ou un contrôle administratif.
- Les valeurs par défaut restent un barème de secours explicite, jamais présenté comme
  un prix live.

## 5. Ledger append-only, compensations et réconciliation

- `POST /api/v1/portfolio/events/:id/reverse` crée une écriture `REVERSAL` de signe
  opposé. L'écriture originale n'est jamais modifiée. Le motif est obligatoire (4 à 200
  caractères) ; une seule compensation par écriture ; les écritures wallet/exchange ne
  sont pas compensables par cette route.
- `POST /api/v1/portfolio/reconcile` produit un rapport sans modifier les montants :
  arithmétique du capital confirmé, unicité des clés d'idempotence, cohérence des
  compensations, fraîcheur des synchronisations exchange, provenance des wallets,
  transferts en attente et fraîcheur des prix. Statuts : `OK`, `PARTIAL`, `GAP`.
- `GET /api/v1/portfolio/reconciliation` renvoie le dernier rapport.
- `POST /api/v1/internal/reconcile` (secret de scan `x-scan-secret`) lance le contrôle
  pour tous les comptes réels. Le Worker Cloudflare appelle cette route en plus des scans,
  de la surveillance du capital et du tick des robots.

## 6. Connexion exchange en lecture seule

- `POST /api/v1/exchanges/:provider/connect` teste désormais une clé réelle avant de
  l'enregistrer : lecture du solde uniquement via CCXT, puis lecture des permissions
  lorsque l'exchange l'expose. Une permission `WITHDRAW`, `TRADE` ou `WRITE` active est
  refusée. Aucune tentative d'ordre ou de retrait n'est faite.
- Les messages d'erreur sont nettoyés des clés et secrets.
- Une connexion DEMO explicite reste simulée et porte `isDemo` + le scope `DEMO`.
- La route `POST /api/v1/exchanges/:id/test` refait ce contrôle réel pour une connexion
  non démo.
- `syncExchangeBalances` conserve `free` et `used` quand CCXT les fournit.

## 7. Score d'opportunité versionné

- Chaque score porte `version: opportunity-score-v1-2026-12`.
- Règles éliminatoires : campagne expirée, pays exclu, verdict `FAKE` → score `0` et
  `vetoes[]` lisible.
- `reasons[]` et `missing[]` expliquent les points et les preuves absentes.
- Le détail affiche la version, les veto et les raisons. Les poids existants ne changent
  pas sans calibration sur cas réels.

## Recette

- `npm run test:phase13` : 20 contrôles (frais versionnés, validation, vérification EVM
  native/ERC20, XRP, Solana, confirmations, montant, panne RPC, hash invalide).
- `npm run test:phase13:e2e` : 39 contrôles sur serveur local en mémoire avec un nœud
  EVM simulé (frais, provenance wallet, dépôt réel vérifié, idempotence, allowlist et
  délai, réseau différent, compensation, double compensation, réconciliation, route
  interne, score versionné et veto, suppression du compte).
- Recettes existantes rejouées : `test:phase3` 31/31, `test:qa` 20/20,
  `test:phase12` 50/50, `test:i18n` 18/18, smoke Worker OK avec le 4e appel.

## Limites restantes

- Aucun test avec une vraie clé OKX n'a été fait ici : la validation à la connexion est
  couverte par le code et par le refus d'une clé factice, pas par un compte réel.
- Les frais restent des estimations versionnées : aucun flux de marché live n'est
  branché par défaut, et le prix de l'exchange reste la référence au moment de signer.
- Les soldes des wallets restent estimés : lire le solde on-chain d'une adresse publique
  n'est pas encore fait. Le statut est désormais affiché explicitement partout.
- La vérification Tron n'a pas de test unitaire dédié (formats TronGrid variables) ;
  en cas de réponse inattendue elle reste en attente ou indisponible, sans crédit.
- Les notes de frais, le P&L réalisé/non réalisé et la lecture des ordres exchange ne
  sont pas ajoutés dans cette phase.
