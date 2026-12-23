# Phase 18 — Abonnements Free / Pro / VIP et paiement NOWPayments

Trois plans (proposition 2 « Progression ») :

| Plan | Prix | Accès principal |
| --- | --- | --- |
| Free | 0 USD | simulation, 2 exchanges, 2 robots simulation, 5 scans/j, 10 backtests/j, news `crypto` seule, IA locale |
| Pro | 19 USD / 30 j | 5 exchanges, 3 robots sim + 1 réel, 1 connexion réelle (50/200/5 USDT), 1 wallet en garde (registre), 20 scans/j, 20 backtests/j, 4 IA/j, 3 news/j |
| VIP | 59 USD / 30 j | 10 exchanges, 10 robots sim + 5 réels, 3 connexions réelles (100/500/10 USDT), 3 wallets en garde dont EVM, 50 scans/j, 100 backtests/j, 12 IA/j, 12 news/j |

Le plan effectif vient de l'abonnement actif. Sans abonnement actif : Free. Les anciens
enregistrements `MONTHLY` sont lus comme Pro. Un compte DEMO reste en Free et ne peut pas
s'abonner. Les compteurs IA et news sont journaliers (UTC) et persistés ; les scans et
backtests sont comptés depuis les rapports et backtests stockés.

## Fonctionnalités payantes (Pro ou VIP)

Un abonnement actif est requis pour :

- le trading réel : connecter une clé réelle, armer un mandat (manuel ou auto), envoyer un ordre réel ;
- les robots en mode `REAL` ;
- l'ouverture d'un wallet en garde : 1 wallet registre en Pro, jusqu'à 3 wallets dont EVM en VIP ;
- l'IA avec fournisseur (Pro : 4/j, VIP : 12/j) et les recherches news personnalisées (Pro : 3/j, VIP : 12/j).

Restent toujours accessibles : consultation, opportunités, simulateur de capital,
backtests (dans la limite du plan), robots en simulation (dans la limite du plan), transferts,
retrait des fonds d'un wallet en garde existant, désarmement et arrêt d'urgence du trading réel.

## Configuration (Render)

| Variable | Rôle |
| --- | --- |
| `SUBSCRIPTION_PRICE_USD` | prix du plan Pro en USD (défaut `19`) |
| `SUBSCRIPTION_PRICE_VIP_USD` | prix du plan VIP en USD (défaut `59`) |
| `SUBSCRIPTION_DAYS` | durée d'une période en jours (défaut `30`) |
| `NOWPAYMENTS_API_KEY` | clé API NOWPayments (Settings → API keys) |
| `NOWPAYMENTS_IPN_SECRET` | secret IPN (Settings → IPN) |
| `NOWPAYMENTS_PAY_CURRENCY` | facultatif : forcer une crypto (ex. `usdttrc20`) |
| `NOWPAYMENTS_API_URL` | facultatif : défaut `https://api.nowpayments.io/v1` |

Sans `NOWPAYMENTS_API_KEY` et `NOWPAYMENTS_IPN_SECRET`, l'écran Abonnement affiche
« paiement indisponible » et la route de paiement répond `503 BILLING_NOT_CONFIGURED`.
Les autres fonctionnalités ne changent pas.

## Routes

| Méthode | Route | Accès | Rôle |
| --- | --- | --- | --- |
| GET | `/api/v1/billing` | session | statut, tarif, fin de période, 12 derniers paiements |
| POST | `/api/v1/billing/checkout` | session | corps `{ "plan": "PRO" \| "VIP" }` (défaut `PRO`) ; crée (ou réutilise 15 min) une facture NOWPayments et renvoie `invoiceUrl` |
| POST | `/api/v1/billing/nowpayments/ipn` | signature HMAC | notification de paiement NOWPayments |

L'URL de retour (callback IPN) envoyée à NOWPayments est
`https://usdt-growth-agent-14i3.onrender.com/api/v1/billing/nowpayments/ipn`.
Elle est construite à partir de `APP_URL`.

## Sécurité et fiabilité

- Montant, durée et compte viennent du serveur ; le client ne choisit que la crypto sur la page NOWPayments.
- Signature IPN vérifiée en HMAC-SHA512, en temps constant (corps trié ou corps brut).
- Activation uniquement sur `payment_status = finished`, avec contrôle de `price_amount` et `price_currency = usd`.
- Idempotence : chaque paiement active une seule fois ; un renouvellement anticipé ajoute 30 jours à la date de fin existante.
- Statut `partially_paid`, `failed`, `expired` ou `refunded` : aucun jour ajouté.
- Un écart de montant ou de devise passe le paiement en `MISMATCH` et écrit un audit `BILLING_IPN_MISMATCH`.
- Le compte DEMO ne peut pas s'abonner.
- Suppression de compte et export RGPD incluent l'abonnement et les paiements.

## Recette

1. Sans clés NOWPayments : `GET /api/v1/billing` → `billingConfigured: false` ; `POST /checkout` → `503`.
2. Avec clés : `POST /checkout` → `invoiceUrl` HTTPS.
3. Envoyer une notification signée `finished` → abonnement actif, `daysRemaining` ≈ 30.
4. Renvoyer la même notification → `ALREADY_ACTIVATED`, aucun jour ajouté.
5. Sans abonnement actif : `POST /api/v1/real/orders` → `403 SUBSCRIPTION_REQUIRED`.
