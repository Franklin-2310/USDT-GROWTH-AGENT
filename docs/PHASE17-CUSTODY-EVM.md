# Phase 17 — Wallet en garde EVM (étape 2 : clés privées et on-chain)

Cette phase livre l'étape 2 du chantier « fonds en garde » : le wallet en garde
détient une vraie clé privée EVM, reçoit des jetons ERC-20 et signe des
transferts on-chain vers l'exchange. L'étape 1 (registre interne sans
blockchain) reste disponible quand le flag EVM est désactivé.

## Activation

Deux flags, désactivés par défaut :

- `CUSTODY_WALLET_ENABLED=true` : active le wallet en garde.
- `CUSTODY_EVM_ENABLED=true` : bascule l'ouverture vers le wallet EVM on-chain
  (étape 2). Sans ce flag, l'ouverture crée le wallet de l'étape 1 (`ledger`).

Variables de configuration :

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `ONCHAIN_RPC_ARBITRUM_ONE` | Nœud JSON-RPC Arbitrum One | `https://arb1.arbitrum.io/rpc` |
| `ONCHAIN_RPC_ETHEREUM` | Nœud JSON-RPC Ethereum | `https://ethereum-rpc.publicnode.com` |
| `ONCHAIN_RPC_ARBITRUM_SEPOLIA` | Nœud JSON-RPC Arbitrum Sepolia | `https://sepolia-rollup.arbitrum.io/rpc` |
| `CUSTODY_EVM_SEPOLIA_USDT_ADDRESS` | Contrat USDT optionnel sur Sepolia | vide (réseau non proposé sans ce jeton) |
| `CUSTODY_EVM_DEPOSIT_LOOKBACK_BLOCKS` | Blocs relus au premier scan des dépôts | `5000` |
| `CUSTODY_ALLOWLIST_DELAY_MS` | Délai de sécurité de l'allowlist | `900000` (15 min) |

## Ce qui est livré

- **Clé et adresse EVM** : `POST /api/v1/custody/wallet` avec les deux flags
  crée un wallet `connectorType: "CUSTODY"`, `custodyMode: "EVM"`, une adresse
  `0x...` et une clé privée secp256k1 tirée par `crypto.randomBytes`.
- **Clé privée chiffrée** : chiffrement AES-256-GCM avec l'enveloppe existante
  (`ENVELOPE_MASTER_KEY`) et une AAD liée au compte et au wallet
  (`custody:evm:<walletId>`). La clé chiffrée est stockée dans la table
  `custodyKeys`, jamais dans `wallets`. Elle n'est jamais renvoyée au client,
  exportée en RGPD ni journalisée.
- **Jeton** : `@noble/curves` (secp256k1) et `@noble/hashes` (keccak-256) en
  dépendances directes.
- **Réseaux EVM** : Arbitrum One, ERC20 (Ethereum), et Arbitrum Sepolia si un
  contrat USDT est configuré. Jetons acceptés : USDT et USDC (6 décimales).
- **Adresse de dépôt** : l'adresse `0x...` du wallet est renvoyée au client
  (`depositAddress`). L'utilisateur envoie des USDT/USDC sur le même réseau.
- **Dépôts automatiques** : `POST /api/v1/internal/custody/evm/scan-deposits`
  (protégé par `x-scan-secret`) lit les logs `Transfer` ERC-20 reçus par chaque
  wallet, crédite chaque dépôt une seule fois (clé d'idempotence
  `custody-evm-deposit:<txHash>:<logIndex>:<asset>`), crée un transfert
  `CONFIRMED` et une écriture ledger `DEPOSIT`. Le curseur
  `custodyLastScannedBlock` évite de relire les mêmes blocs.
- **Synchronisation utilisateur** : `POST /api/v1/custody/evm/sync` scanne les
  dépôts du compte puis relit les soldes USDT/USDC et le gaz natif via RPC.
  Le solde passe en `ONCHAIN_VERIFIED`.
- **Dépôt déclaré** : `POST /api/v1/transfers/deposit-intents` crée un
  transfert réel (pas `ledgerOnly`, frais 0). L'utilisateur soumet le hash de
  sa transaction (`/transfers/:id/submit`) puis la confirmation vérifie le
  hash on-chain (`/transfers/:id/confirm`) avant tout crédit. Le solde est
  relu on-chain après confirmation.
- **Virement vers l'exchange** : `POST /api/v1/transfers/withdraw-intents`
  vérifie l'allowlist, le délai de sécurité, le solde et le jeton. Le transfert
  reste `AWAITING_SIGNATURE`. L'utilisateur ne fournit pas de hash.
- **Signature opérateur** : `POST /api/v1/internal/custody/transfers/:id/confirm`
  (protégé par `x-scan-secret`) refait les contrôles allowlist/délai/solde,
  vérifie le solde on-chain, signe une transaction **EIP-1559 type 2** de
  transfert ERC-20 et la diffuse avec `eth_sendRawTransaction`. Le transfert
  passe en `PENDING` avec le hash ; le solde n'est pas encore débité.
- **Confirmation on-chain** : l'utilisateur (ou le cron) appelle
  `/api/v1/transfers/:id/confirm`. Le serveur vérifie la transaction, le
  destinataire, le montant et les confirmations, puis débite le ledger et
  relit le solde on-chain. L'opérateur peut rappeler sa route : elle est
  idempotente et ne signe pas une seconde transaction.
- **UI** : bouton « Ouvrir un wallet en garde EVM », adresse on-chain et copie,
  bouton « Synchroniser dépôts & solde on-chain », textes adaptés, badge
  « GARDE EVM », attente de signature opérateur dans l'historique.

## Garde-fous

- Un seul wallet en garde par compte. Un wallet créé en étape 1 reste en mode
  `ledger` (pas de migration automatique).
- Compte DEMO refusé pour l'ouverture EVM (`CUSTODY_EVM_REAL_ACCOUNT_REQUIRED`).
- Le jeton natif (ETH) doit être présent sur l'adresse pour payer le gaz. Sans
  gaz, la diffusion est refusée avant signature (`CUSTODY_EVM_GAS_REQUIRED`).
- Le `chainId` renvoyé par le nœud RPC doit correspondre au réseau configuré
  (`CUSTODY_EVM_CHAIN_ID_MISMATCH`).
- La clé précédente d'enveloppe reste utilisable pendant une rotation ; le
  script `npm run rotate:envelopes` inclut désormais `custodyKeys`.
- La suppression du compte est refusée tant qu'un wallet EVM a un solde ou un
  transfert en attente (`CUSTODY_EVM_FUNDS_PRESENT`) : détruire la clé
  rendrait les fonds inaccessibles.
- Le montant est encodé en unités du jeton (6 décimales pour USDT/USDC). Le
  virement débite le montant brut envoyé ; les frais de gaz sont payés en ETH
  natif et ne réduisent pas le montant ERC-20.
- Toute écriture est auditée (`CUSTODY_WALLET_OPENED`,
  `CUSTODY_EVM_DEPOSIT_CREDITED`, `CUSTODY_EVM_SYNC`,
  `CUSTODY_EVM_WITHDRAWAL_BROADCAST`, `CUSTODY_EVM_DEPOSIT_SCAN`).
- Les routes internes exigent `x-scan-secret` (comparaison à temps constant).

## Procédure opérateur (virement)

1. Définir `CUSTODY_WALLET_ENABLED=true` et `CUSTODY_EVM_ENABLED=true` sur le
   serveur, ainsi qu'un nœud RPC fiable.
2. L'utilisateur ouvre son wallet EVM, dépose des USDT/USDC, ajoute l'adresse
   de dépôt exchange à l'allowlist et attend le délai de 15 minutes.
3. L'utilisateur prépare le virement depuis l'interface.
4. L'opérateur liste les transferts en attente :

   ```bash
   curl -H "x-scan-secret: $SCAN_TRIGGER_SECRET" \
     https://<app>/api/v1/internal/custody/transfers
   ```

5. L'opérateur vérifie la destination, le montant et le gaz natif, puis
   déclenche la signature et la diffusion :

   ```bash
   curl -X POST -H "x-scan-secret: $SCAN_TRIGGER_SECRET" \
     https://<app>/api/v1/internal/custody/transfers/<id>/confirm
   ```

6. L'utilisateur confirme on-chain depuis l'historique (ou le cron vérifie)
   après les confirmations requises. Le débit n'est appliqué qu'à ce moment.

## Vérifier

- `npm run test:phase17` : 28 contrôles unitaires (adresse dérivée, clé
  chiffrée, AAD, RLP, calldata ERC-20, signature EIP-1559 et récupération de
  l'émetteur, envoi et décodage des logs via un RPC simulé).
- `npm run test:phase17:e2e` : 29 contrôles HTTP du wallet en garde EVM.
  Prérequis :

  ```bash
  PORT=4367 DATABASE_URL= BREVO_API_KEY= RESEND_API_KEY= NODE_ENV=production \
    CUSTODY_WALLET_ENABLED=true CUSTODY_EVM_ENABLED=true \
    CUSTODY_ALLOWLIST_DELAY_MS=0 \
    SCAN_TRIGGER_SECRET=test-scan-secret-1234567890 \
    ONCHAIN_RPC_ARBITRUM_ONE=http://127.0.0.1:4368 npx tsx server.ts
  PHASE17_BASE_URL=http://127.0.0.1:4367 node tests/phase17_custody_evm_e2e_check.mjs
  ```

  La recette démarre elle-même le nœud RPC simulé sur le port 4368.

## Limites connues et avertissement

- **Garde réelle de fonds** : la plateforme détient la clé privée. Une perte de
  la base, de la clé maîtresse ou de l'enveloppe rend les fonds inaccessibles.
  Il n'existe ni export de clé ni sauvegarde hors ligne de la clé dans cette
  étape.
- Aucun audit de sécurité externe ni cadre légal validé n'accompagne cette
  phase. À utiliser avec des montants limités, ou après audit et revue
  juridique, assurance et procédure de sauvegarde des clés.
- Un seul jeton de gaz par réseau (ETH natif). Une adresse sans ETH ne peut pas
  signer de virement, même avec un solde USDT suffisant.
- Les dépôts antérieurs au curseur de scan ne sont pas relus : sur un premier
  scan, la fenêtre est de `CUSTODY_EVM_DEPOSIT_LOOKBACK_BLOCKS` blocs.
- La recette E2E utilise un RPC simulé et des comptes vérifiés par e-mail en
  mode aperçu ; aucun virement réel n'est envoyé.
- La recette phase 16 (étape 1) reste la référence quand
  `CUSTODY_EVM_ENABLED` est absent.
