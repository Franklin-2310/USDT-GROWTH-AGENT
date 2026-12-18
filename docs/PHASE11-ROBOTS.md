# Phase 11 — Robots de trading en simulation

Détail de la phase 11 : trois modèles de robots sur prix réels Binance, backtest obligatoire, puis paper trading par ticks. **Aucun ordre réel, aucune clé d'exchange.**

## Modèles

| Modèle | Unité de temps | Signal | Position | Stop | Objectif | Perte/jour max | Trades/jour max |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Prudent | 4 h | RSI < 42 achat, RSI > 58 vente | 20 % | 3 % | 5 % | 2 % | 2 |
| Équilibré | 4 h | EMA 20 > EMA 50 et RSI > 50 achat ; inverse vente | 35 % | 5 % | 8 % | 4 % | 4 |
| Agressif | 1 h | MACD haussier et RSI > 52 achat ; inverse vente | 55 % | 8 % | 14 % | 6 % | 8 |

Frais 0,1 % par ordre et glissement 0,05 % appliqués au backtest et au papier.

## Porte d'activation

Un robot ne peut démarrer que si un backtest du **même modèle, même marché et même unité de temps** est validé :

- au moins 4 trades et 2 trades gagnants,
- rendement net > 0,
- baisse maximale ≤ 15 %,
- facteur de profit ≥ 1,1.

Sinon le backtest est marqué « Refusé » avec les raisons, et `POST /api/v1/bots/runs` répond 409.

## Backtest

- Bougies publiques Binance via `fetchKlines` (aucune donnée inventée ; 503 si le marché est injoignable).
- Période 7 à 180 jours, capital virtuel 10 à 1 000 000 USDT.
- Sorties : stop-loss, take-profit, signal inverse, fin de période.
- Métriques : rendement net, baisse maximale, facteur de profit, taux de réussite, nombre de trades, courbe de valeur.
- 50 backtests conservés par utilisateur.

## Robot papier (tick)

- `POST /api/v1/bots/runs/:id/tick` lit les bougies réelles, calcule le signal, gère achats, prises de bénéfice, stop-loss, plafond de trades du jour et limite de perte journalière.
- `POST /api/v1/bots/runs/:id/stop` clôture la position au dernier prix réel connu.
- `POST /api/v1/bots/emergency-stop` arrête tous les robots de l'utilisateur et clôture leurs positions (statut `KILLED`).
- `POST /api/v1/internal/bots/tick` (secret `x-scan-secret` = `SCAN_TRIGGER_SECRET`) avance tous les robots en cours ; appelé par le Worker Cloudflare après les scans et la surveillance du capital.
- Alertes `BOT_EVENT`, journal d'audit, 500 trades et 20 robots conservés par utilisateur.

## Écran

Onglet « Robots » : paramètres (marché, unité de temps, période, capital virtuel), cartes des trois modèles avec dernier backtest, métriques, courbe et raisons de refus, boutons Backtest / Démarrer, tableau des robots (Tick, Arrêter), arrêt d'urgence, journal des ordres simulés, avertissement de simulation.

## Recette

- `npm run test:phase11` : 46 contrôles (modèles, signaux, porte, backtest, frais, tick achat/take-profit, limites journalières, arrêt/urgence, valeur).
- `npm run test:phase11:e2e` : 30 contrôles sur serveur local en mémoire et bougies Binance réelles (backtest, refus 409 sans backtest validé, démarrage, tick, tick interne cron, arrêt manuel, arrêt d'urgence, alertes).
- Smoke test Worker Cloudflare : 7/7 avec le 3e appel `bots/tick`.

## Limites

- Simulation uniquement. Aucun placement réel avant la phase 12 et un accord explicite.
- Les backtests utilisent les dernières bougies disponibles ; les marchés actuels peuvent refuser les trois modèles (le refus est alors affiché avec ses raisons).
- Le tick n'est pas un flux temps réel : il s'exécute au clic ou au passage du cron.
