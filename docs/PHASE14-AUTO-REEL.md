# Phase 14 — Auto-réel : robots automatiques sur l'exchange

Cette phase rend concrets les robots et le trading réel de la phase 12 : un
robot en mode **RÉEL** passe ses ordres **automatiquement** sur la connexion
exchange de l'utilisateur, sans confirmation à chaque ordre. La simulation
reste le mode par défaut.

## Choix de garde des fonds

Deux voies possibles, décidées avec l'utilisateur :

1. **Exchange de l'utilisateur (livrée ici)** : l'utilisateur dépose ses USDT
   sur son exchange (OKX, Binance, Bybit…), puis connecte une clé API lecture +
   TRADE, **sans droit de retrait**. L'application n'a jamais la garde des fonds
   et ne peut pas les retirer. Elle envoie seulement des ordres dans les
   plafonds du mandat.
2. **Wallet détenu par l'utilisateur, clés détenues par l'app (étape 2 livrée)** :
   vrais fonds en garde par la plateforme (clés privées chiffrées, hot wallet
   EVM). Voir [`PHASE17-CUSTODY-EVM.md`](./PHASE17-CUSTODY-EVM.md). Un audit
   externe et une revue juridique restent nécessaires avant des montants
   importants.

## Ce qui est livré

- **Mandat « auto »** : `POST /api/v1/real/arm-auto` avec mot de passe + phrase
  `AUTORISER LES ROBOTS REELS`. Mêmes plafonds que le mandat manuel (par ordre,
  par jour, nombre d'ordres par jour), expire automatiquement. Le mandat manuel
  (`/real/arm`) remet `autoAllowed` à faux.
- **Robots réels** : `POST /api/v1/bots/runs` accepte `executionMode: "REAL"`.
  Exige : compte réel vérifié, `REAL_TRADING_ENABLED=true`, mot de passe, phrase
  auto, connexion réelle connectée, mandat auto actif, backtest validé, et un
  montant par position (`capital × positionPct`) sous le plafond par ordre.
- **Exécution** (`server/autoBot.ts`) : chaque tick calcule le signal sur les
  bougies réelles, puis envoie les ordres voulus au marché via CCXT. Chaque ordre
  passe les garde-fous du trading réel. L'état du robot n'avance que pour les
  ordres réellement exécutés ; un refus ou une erreur exchange laisse le robot
  en place et déclenche une alerte. Les ordres sont enregistrés dans
  `realOrders` (`source: "BOT_AUTO"`, `runId`) et le journal des trades.
- **Clôture** : l'arrêt manuel vend la position réelle au marché avant d'arrêter
  le robot (si la vente échoue, le robot reste en cours et l'utilisateur est
  prévenu). L'arrêt d'urgence tente la vente puis force l'arrêt, avec une
  alerte si la position n'a pas pu être vendue. Une vente de clôture reste
  autorisée même si le mandat a expiré, tant que le trading réel est actif.
- **Tick planifié** : `POST /api/v1/internal/bots/tick` (cron) traite les robots
  papier et réels, avec un maximum de 5 robots réels par appel.
- **UI** : dans « Robots », choix Simulation / Réel, champs connexion, mot de
  passe et phrase, badge RÉEL sur les robots et les ordres. Dans « Trading
  réel », section « Robots automatiques » pour armer le mandat auto.

## Limites connues

- Aucune vraie clé exchange n'a été testée de bout en bout. Les appels exchange
  sont vérifiés avec un client simulé ; les refus HTTP sont vérifiés sur un
  serveur local.
- Un robot réel n'est pas notifié quand le mandat expire : ses ordres sont
  refusés par les garde-fous (alerte à chaque tentative).
- **Décision actée** : l'auto-réel est limité aux robots. Les opportunités
  restent en exécution manuelle : elles ne déclenchent aucun ordre automatique.
  Ce point est indiqué dans l'écran Opportunités (« Exécution manuelle
  uniquement »). Aucune action automatique n'est possible via une API
  d'exchange pour ces tâches externes (quiz, quêtes, airdrops).
- Le wallet en garde a commencé par une **étape 1 sans blockchain** : wallet
  en garde interne, registre applicatif, sans clé privée ni transaction
  on-chain (voir [`PHASE16-CUSTODY.md`](./PHASE16-CUSTODY.md)). L'étape 2
  (clés privées et EVM on-chain) est livrée dans
  [`PHASE17-CUSTODY-EVM.md`](./PHASE17-CUSTODY-EVM.md), derrière le flag
  `CUSTODY_EVM_ENABLED`.

## Vérifier

- `npm run test:phase14` : 37 contrôles unitaires avec client exchange simulé.
- `npm run test:phase14:e2e` : 18 contrôles HTTP sur serveur local
  (`REAL_TRADING_ENABLED=true`, aucun ordre réel envoyé).
- Recettes rejouées : phases 11, 12, 13 et i18n.
