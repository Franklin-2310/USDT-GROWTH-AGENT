# Phase 18 — Abonnement mensuel et paiement NOWPayments

Accès payant : abonnement mensuel de 30 jours (prix configurable, défaut 19 USD).
Les paiements sont reçus en cryptomonnaies via NOWPayments.

## Fonctionnalités payantes

Un abonnement actif est requis pour :

- le trading réel : connecter une clé réelle, armer un mandat (manuel ou auto), envoyer un ordre réel ;
- les robots en mode `REAL` : démarrage, ticks manuels et ticks du cron ;
- l'ouverture d'un nouveau wallet en garde (interne ou EVM).

Restent toujours accessibles sans abonnement : consultation, opportunités, simulateur de
capital, backtests, robots en simulation, transferts, retrait des fonds d'un wallet en garde
existant, désarmement et arrêt d'urgence du trading réel.

## Configuration (Render)

| Variable | Rôle |
| --- | --- |
| `SUBSCRIPTION_PRICE_USD` | prix en USD (défaut `19`) |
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
| POST | `/api/v1/billing/checkout` | session | crée (ou réutilise 15 min) une facture NOWPayments et renvoie `invoiceUrl` |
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
