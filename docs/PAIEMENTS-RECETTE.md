# Paiement et parcours réel — recette (étape 3)

But : valider un premier paiement réel Pro, un premier paiement réel VIP, la
notification IPN, le rapprochement dans la console admin, puis faire les tests
terrain sur un vrai navigateur, un Android et un iPhone.

Ce qui est **déjà vérifié automatiquement** :

- `npm run test:phase18` : 31 contrôles unitaires (prix, facture, signature
  IPN, idempotence, montant incorrect, DEMO refusé).
- `npm run payments:preflight -- https://usdt-growth-agent-14i3.onrender.com` :
  8/8 le 29/12/2026 (clé API acceptée, IPN actif, routes protégées).

Ce qui reste **à faire par une personne** : les paiements réels et les appareils
physiques.

## 1. Avant de payer (5 min)

1. **Render → Environment** : vérifier que `NOWPAYMENTS_API_KEY`,
   `NOWPAYMENTS_IPN_SECRET` et `APP_URL` sont bien présents (les contrôles
   production ci-dessus le confirment dès que l'IPN répond `401`).
2. **NOWPayments → Settings → Payments / IP whitelist** : la liste blanche d'IP
   est activée par défaut et bloque surtout les **retraits** ; créer une facture
   et recevoir un IPN fonctionnent sans elle. Si un appel API renvoie
   `Access denied | Invalid IP` : ouvrir dans Render le service
   `usdt-growth-agent` → **Connect → Outbound** et copier les plages IP
   partagées de la région `frankfurt`, puis les ajouter dans NOWPayments
   (Settings → Whitelist → IP addresses). Sur l'offre gratuite Render, ces
   plages sont partagées et peuvent servir à d'autres services ; une IP dédiée
   Render est payante. Ne pas désactiver 2FA ni la liste blanche.
3. **Appairage des secrets** : si `NOWPAYMENTS_IPN_SECRET` est régénéré côté
   Render, le remettre à l'identique dans NOWPayments (Settings → IPN), sinon
   les IPN sont refusés (journal : `billing_ipn_bad_signature`).
4. **Compte de test réel** : un compte vérifié (non DEMO), idéalement le compte
   propriétaire `franklinamoussou5@gmail.com`. Les comptes DEMO ne peuvent pas
   s'abonner (refus `403 DEMO_SUBSCRIPTION_NOT_ALLOWED`, voulu).
5. Lancer :
   ```bash
   npm run payments:preflight -- https://usdt-growth-agent-14i3.onrender.com
   ```
   Attendu : 8/8. Puis ouvrir l'application → **Paramètres → Abonnement** :
   `billingConfigured` doit être vrai, tarifs 19 USD (Pro) et 59 USD (VIP).

## 2. Test A — premier paiement Pro (19 USD)

| # | Action | Attendu |
|---|---|---|
| 1 | Compte réel vérifié → Abonnement → **Pro** → payer | `POST /api/v1/billing/checkout` → `201`, `invoiceUrl` HTTPS NOWPayments, audit `BILLING_INVOICE_CREATE` |
| 2 | Sur la page NOWPayments : choisir USDT (TRC20 pour des frais faibles) et payer le montant exact | Page de paiement, statut « Waiting for payment » |
| 3 | Attendre la confirmation réseau (≈ 1 min TRC20) | NOWPayments passe « Finished » et envoie l'IPN |
| 4 | Côté application : recharger Abonnement | Statut **ACTIVE**, plan **PRO**, 30 jours restants, limites Pro (5 exchanges, 3 robots sim + 1 réel, etc.) |
| 5 | Console admin → **Paiements** puis **Abonnements** | Paiement `FINISHED`, 19 USD confirmés, aucune anomalie ; abonnement PRO actif avec fin de période cohérente |
| 6 | Console admin → **Tableau de bord** | Encaissements confirmés +19 USD, MRR mis à jour |
| 7 | Console admin → **Journal** | Ligne `BILLING_SUBSCRIPTION_ACTIVATED` pour ce compte |

## 3. Test B — premier paiement VIP (59 USD)

Même parcours avec le plan **VIP**. Points particuliers :

- Si l'abonnement Pro est encore actif, l'activation VIP **ajoute 30 jours à la
  date de fin existante** et fait passer le plan à VIP (60 jours restants au
  total). C'est le comportement prévu pour un renouvellement anticipé.
- Vérifier dans la console : 59 USD confirmés en plus, plan VIP actif, limites
  VIP (10 exchanges, 10 robots sim + 5 réels, 3 wallets dont EVM, etc.).

## 4. Cas à contrôler sans dépenser

- **Facture abandonnée** : créer une facture puis ne pas payer (ou annuler sur
  NOWPayments). Le paiement reste `PENDING` localement et n'active rien. Il
  apparaît dans « En attente » dans la console admin.
- **Renvoi IPN / doublon** : si NOWPayments renvoie la même notification, la
  réponse est `ALREADY_ACTIVATED` ; aucun jour ajouté, aucun second audit
  d'activation. (NOWPayments → paiement → bouton de renvoi IPN.)
- **Mauvaise signature** : refusée en `401` (déjà vérifié).
- **Rapprochement manuel** : comparer ligne à ligne NOWPayments (liste des
  paiements : identifiant, montant USD, statut) et console admin → Paiements
  (même plan, même montant, `FINISHED`, `providerPaymentId` renseigné).

## 5. Cas anormaux et conduite à tenir

| Cas | Effet dans l'appli | Action |
|---|---|---|
| Paiement `MISMATCH` (montant ou devise différente) | Aucun jour ajouté, audit `BILLING_IPN_MISMATCH` | Vérifier dans NOWPayments. Si le paiement est valable, offrir l'accès depuis la console (Accès offert) puis noter le motif |
| Remboursement | L'IPN `refunded` passe le paiement en `REFUNDED` ; l'abonnement n'est pas raccourci automatiquement | Décider au cas par cas ; tracer dans le journal |
| IPN jamais reçu (statut bloqué `PENDING`) | Aucune activation | Vérifier les journaux Render (`billing_ipn_bad_signature`), l'URL IPN dans la facture NOWPayments, puis renvoyer l'IPN depuis NOWPayments |
| `502 PAYMENT_PROVIDER_ERROR` | Facture `INVOICE_FAILED` | Vérifier la clé API et la liste blanche d'IP NOWPayments |
| Accès offert (support) | Plan actif sans paiement | Utiliser **Accès offert** ; jamais compté dans les encaissements |

## 6. Tests terrain (vrais appareils)

À faire **après** le paiement de test, sur l'adresse publique
`https://usdt-growth-agent-14i3.onrender.com` (ou le domaine plus tard) :

- [ ] **Ordinateur, Chrome / Firefox / Edge** : accueil, inscription,
      connexion, vérification d'e-mail (lien et code), bascule des 5 langues,
      clair/sombre, tableau de bord, Opportunités, Robots (simulation),
      Simulateur, Backtests, **onglet Analyses** (rapport avec mention
      simulation), Abonnement (ouverture de la page NOWPayments), déconnexion.
- [ ] **Android, Chrome** : mêmes écrans, largeur 360 px, tableaux lisibles,
      installation PWA (« Ajouter à l'écran d'accueil »).
- [ ] **iPhone, Safari** : mêmes écrans, installation PWA, clavier et champs de
      formulaire, téléversement éventuel.
- [ ] **Console admin** (`/admin`) sur ordinateur : connexion séparée,
      Utilisateurs, Abonnements, Paiements, Services, Journal, **écran
      Analyses quantitatives** (lecture seule), déconnexion.
- [ ] **Alertes Telegram** : provoquer une erreur 5xx de test
      (`POST /api/v1/internal/diagnostics/fault` avec `x-scan-secret`) et
      vérifier le message reçu.

Noter les résultats ci-dessous (date, appareil, résultat, remarque) :

| Date | Test | Appareil | Résultat | Remarque |
|---|---|---|---|---|
| | Paiement Pro 19 USD | | | |
| | Paiement VIP 59 USD | | | |
| | Parcours client | Ordinateur | | |
| | Parcours client | Android | | |
| | Parcours client | iPhone | | |
| | Console admin + Analyses | Ordinateur | | |
