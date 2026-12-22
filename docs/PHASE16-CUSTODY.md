# Phase 16 — Wallet en garde interne (étape 1, sans blockchain)

Cette phase ajoute le premier wallet dont la plateforme tient le solde : le
**wallet en garde interne**. C'est l'étape 1 du chantier « fonds en garde ».
Périmètre choisi avec l'utilisateur : **sans blockchain d'abord**, puis
**dépôt + virement vers l'exchange**.

## Ce qui est livré

- **Wallet en garde interne** : `POST /api/v1/custody/wallet`. Crée (ou renvoie)
  un seul wallet `connectorType: "CUSTODY"` par compte. Adresse interne
  `custody:CUST-XXXXXXXXXX`, sans clé privée, sans adresse EVM, sans transaction
  on-chain. Le solde est tenu par le registre applicatif (ledger).
- **Activation par flag** : `CUSTODY_WALLET_ENABLED=true` (désactivé par
  défaut). Sans ce flag, la route renvoie `403 CUSTODY_DISABLED`.
- **Compte vérifié requis** : la route exige une adresse e-mail vérifiée
  (`EMAIL_NOT_VERIFIED` sinon). Un seul wallet en garde par compte.
- **Dépôt déclaré** : `POST /api/v1/transfers/deposit-intents` accepte le wallet
  en garde. Le transfert est créé avec `ledgerOnly: true`,
  `verificationProvider: "CUSTODY_LEDGER"`, sans validation d'adresse on-chain.
  L'utilisateur soumet le transfert (`/transfers/:id/submit`) sans hash réel :
  un hash interne `CUSTODY-...` est généré.
- **Confirmation opérateur** : l'utilisateur ne peut pas confirmer lui-même un
  transfert en garde (`403 OPERATOR_CONFIRMATION_REQUIRED`). La confirmation se
  fait par la route interne protégée par `x-scan-secret` :
  - `GET /api/v1/internal/custody/transfers` : liste des transferts en attente ;
  - `POST /api/v1/internal/custody/transfers/:id/confirm` : confirme le
    transfert, met à jour le solde du wallet et écrit une entrée de ledger
    idempotente (`trf-confirmed:<id>`), sans double crédit.
- **Virement vers l'exchange** : `POST /api/v1/transfers/withdraw-intents`
  accepte le wallet en garde avec les mêmes règles que les autres wallets :
  adresse exchange dans l'allowlist, délai de sécurité de 15 minutes, actif et
  réseau valides, solde suffisant. La confirmation opérateur refait le contrôle
  allowlist/délai et le contrôle de solde avant tout débit.
- **UI** : bouton « Ouvrir un wallet en garde interne » (si le flag est actif),
  bandeau « registre interne, sans blockchain », textes de dépôt et de virement
  adaptés, badge « GARDE INTERNE » dans l'historique, boutons de confirmation
  utilisateur masqués pour ces transferts.
- **Portefeuille** : le solde du wallet en garde est compté dans le capital
  (`walletCapitalUsdt`) comme les autres wallets.

## Garde-fous

- Aucune clé privée n'est générée, stockée ou utilisée à cette étape.
- Aucun mouvement on-chain n'est envoyé ni vérifié. Les hash `CUSTODY-...` ne
  sont pas des transactions blockchain.
- Les routes internes exigent `x-scan-secret` (`SCAN_TRIGGER_SECRET`, 16
  caractères minimum) avec comparaison à temps constant. Le middleware
  d'authentification laisse passer `/internal/*` : chaque route interne vérifie
  elle-même le secret.
- Un transfert `FAILED` ou `REJECTED` ne peut plus être confirmé.
- Un virement hors allowlist est marqué `REJECTED` avant tout débit.
- Toute écriture est auditée (`CUSTODY_WALLET_OPENED`,
  `CUSTODY_TRANSFER_CONFIRMED`).

## Procédure opérateur

1. Définir `CUSTODY_WALLET_ENABLED=true` sur le serveur.
2. L'utilisateur ouvre son wallet en garde et déclare un dépôt.
3. L'opérateur consulte les transferts en attente :

   ```bash
   curl -H "x-scan-secret: $SCAN_TRIGGER_SECRET" \
     https://<app>/api/v1/internal/custody/transfers
   ```

4. Après vérification hors ligne (réception réelle, KYC, etc.), l'opérateur
   confirme :

   ```bash
   curl -X POST -H "x-scan-secret: $SCAN_TRIGGER_SECRET" \
     https://<app>/api/v1/internal/custody/transfers/<id>/confirm
   ```

5. Pour un virement, l'utilisateur ajoute l'adresse de dépôt exchange à
   l'allowlist, attend 15 minutes, prépare le virement, puis l'opérateur
   confirme de la même façon. Le débit n'est appliqué qu'à cette confirmation.

## Limites connues

- **Étape 1 seulement** : pas de clés privées, pas de blockchain. Les fonds
  réels ne sont pas encore détenus par l'application ; le solde est une
  comptabilité interne.
- La confirmation opérateur est manuelle. Aucune interface d'administration
  dédiée n'est livrée : les routes internes suffisent pour cette étape.
- Le virement positif (allowlist débloquée) n'est pas testé automatiquement à
  cause du délai de 15 minutes ; le blocage `ALLOWLIST_LOCKED` est testé. La
  logique de débit/confirmation est la même que pour le dépôt testé.
- La recette E2E est faite avec des comptes non-DEMO vérifiés par e-mail en
  mode aperçu.
- L'étape 2 (EVM on-chain avec `@noble/curves` et `@noble/hashes`) est
  livrée dans [`PHASE17-CUSTODY-EVM.md`](./PHASE17-CUSTODY-EVM.md), derrière le
  flag `CUSTODY_EVM_ENABLED`.

## Vérifier

- `npm run test:phase16` : 18 contrôles unitaires de rotation d'enveloppe.
- `npm run test:phase16:e2e` : 28 contrôles HTTP du wallet en garde interne.
  Prérequis :

  ```bash
  PORT=4366 DATABASE_URL= BREVO_API_KEY= RESEND_API_KEY= NODE_ENV=production \
    CUSTODY_WALLET_ENABLED=true \
    SCAN_TRIGGER_SECRET=test-scan-secret-1234567890 npx tsx server.ts
  PHASE16_BASE_URL=http://127.0.0.1:4366 node tests/phase16_custody_e2e_check.mjs
  ```

- Recette IDOR étendue : `IDOR_BASE_URL=http://127.0.0.1:4366 npm run test:idor`.
