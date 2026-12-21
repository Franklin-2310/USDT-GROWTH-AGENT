# Phase 15 — Trois nouveaux modèles de robots (inspirés des projets open source)

Cette phase ajoute **trois modèles** aux trois robots de la phase 11, en
reprenant les idées fortes des projets open source fournis par l'utilisateur.
Aucun code de ces projets n'est copié (plusieurs sont sous licence GPL-3.0 ou
similaire) : seules les idées de stratégie et de gestion du risque sont
réécrites en TypeScript dans le moteur existant.

## Ce que les projets apportent

| Projet | Idée retenue | Usage dans cette app |
| --- | --- | --- |
| freqtrade | protections, stop suiveur, backtest obligatoire avant réel | stop suiveur de la Tortue, porte de validation inchangée |
| nautilus_trader | moteur événementiel, même chemin backtest / live | même fonction de tick pour le papier et le réel (déjà en place), état mis à jour seulement par les ordres exécutés |
| QuantConnect Lean | indicateurs et gestion du risque empilés | filtres de tendance longue EMA 200 + filtre de momentum/volatilité |
| hummingbot | tenue de marché et haute fréquence | **non retenu** : incompatible avec une app spot sans carnet d'ordres ni latence basse |
| jesse | optimisation, plusieurs scénarios, métriques de risque | classement sur 5 marchés × 2 unités de temps, baisse maximale et facteur de profit |
| OctoBot | modes grille / DCA, évaluateurs techniques | modèle Grille : achats étagés et vente du lot moyen |
| Superalgos | stratégie par étapes (déclenchement, entrée, gestion, sortie) | séparation signal d'entrée, paliers, stop et sortie dans le moteur |
| passivbot | grille DCA récursive plafonnée, prix moyen, exposition limitée | Grille limitée à 3 achats et 45 % du capital au maximum |

## Les trois nouveaux modèles

| Modèle | Unité de temps | Signal d'entrée | Sortie | Stop | Objectif | Position | Perte/jour | Trades/jour |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Tortue** (`TURTLE`) | 4 h | clôture au-dessus du plus haut 20 bougies + EMA 50 > EMA 200 + RSI < 80 | clôture sous le plus bas 10 bougies ou sous l'EMA 200 | 5 % | 25 % | 30 % | 3 % | 2 |
| **Grille** (`GRID_DCA`) | 4 h | repli en tendance longue : RSI < 45 et prix > EMA 200 ; puis jusqu'à 3 achats espacés de 2,5 % sous le dernier achat | vente du lot moyen à +4 %, stop à −8 %, ou RSI > 68 | 8 % (sur prix moyen) | 4 % (sur prix moyen) | 15 % par palier (45 % max) | 4 % | 4 |
| **Sentinelle** (`SENTINEL`) | 4 h | tendance longue (EMA 50 > EMA 200) + repli RSI < 40 sous la bande basse de Bollinger | retour vers la SMA 20, RSI > 60, stop ou objectif | 5 % | 10 % | 35 % | 3 % | 2 |

Frais 0,1 % par ordre et glissement 0,05 à 0,1 % appliqués au backtest et au
papier, comme en phase 11.

### Nouveaux états du moteur

- `BotModelSpec.trailingStopPct` : stop suiveur optionnel (plus haut depuis
  l'entrée moins un pourcentage). Sortie `TRAILING_STOP`.
- `BotModelSpec.dcaLevels` / `dcaStepPct` : grille DCA bornée.
- `BotRun.trailingHighPrice`, `gridEntries`, `lastEntryPrice` : suivis dans le
  papier et dans l'auto-réel ; le prix d'entrée devient le prix moyen pondéré
  des achats. Une clôture remet ces champs à zéro.
- Les nouveaux modèles exigent l'historique long (200 bougies) pour le filtre
  EMA 200 ; en dessous, le signal reste « attente ».
- L'écran « Robots » affiche 6 modèles et les paramètres propres (stop suiveur,
  niveaux de grille). Le mode réel automatique de la phase 14 fonctionne sans
  autre changement : chaque achat/vente désiré est envoyé au marché et l'état
  n'avance que pour les ordres exécutés.

## Classement mesuré (du moins performant au plus robuste et performant)

Méthode reproductible (`npm run rank:bots`) : bougies publiques Binance du
2026-12-21, 5 marchés (BTC, ETH, SOL, BNB, XRP / USDT), 4 h sur 2 000 bougies
(environ 333 jours) et 1 jour sur 1 000 bougies (environ 2,7 ans), soit
10 scénarios par modèle, capital virtuel 100 USDT, frais et glissement inclus.
Score sur 100 : validation de la porte 35 %, baisse maximale 30 %, facteur de
profit moyen 20 %, rendement moyen 15 %.

| Rang | Modèle | Score | Rendement moyen | Pire scénario | Baisse max | PF moyen | Validés | Trades |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Prudent (phase 11) | 7,2 | −16,46 % | −33,78 % | 36,5 % | 0,72 | 0/10 | 1 289 |
| 2 | Équilibré (phase 11) | 11,9 | −11,92 % | −34,70 % | 42,8 % | 0,84 | 1/10 | 563 |
| 3 | Agressif (phase 11) | 30,1 | −6,23 % | −34,84 % | 44,43 % | 0,98 | 5/10 | 268 |
| 4 | **Grille** (nouveau) | 49,0 | −1,69 % | −11,43 % | 12,4 % | 1,11 | 4/10 | 153 |
| 5 | **Tortue** (nouveau) | 62,1 | +0,86 % | −6,69 % | 10,4 % | 1,34 | 6/10 | 100 |
| 6 | **Sentinelle** (nouveau) | 63,1 | +0,38 % | −6,51 % | 6,69 % | 1,45 | 5/10 | 78 |

**Classement des trois nouveaux modèles** : Grille < Tortue < Sentinelle.

- **Sentinelle** est le plus robuste : plus faible baisse maximale (6,69 %) et
  meilleur facteur de profit moyen (1,45). La Tortue gagne un peu plus en
  moyenne (+0,86 %) et valide plus souvent (6/10), mais avec une baisse
  maximale plus forte. Les deux sont très proches (62,1 contre 63,1).
- **Tortue** suit la tendance : elle gagne sur les marchés en hausse et limite
  les pertes en marché baissier, mais elle est peu active sur 1 jour.
- **Grille** gagne sur 4 h (4/5 marchés validés) grâce aux replis en tendance
  haussière, mais elle perd sur les longues baisses en 1 jour : ses achats
  étagés sont plafonnés (3 niveaux, stop 8 % sur le prix moyen) sans short.
- Les trois modèles de la phase 11 sont plus exposés : le marché mesuré est
  baissier (BTC d'environ 92 000 à 45 600 USDT sur la période), et ils n'ont
  pas de filtre de tendance longue.

Le classement dépend de la période et des réglages. Il est **indicatif** et ne
garantit aucun résultat futur.

## Vérifier

- `npm run test:phase15` : 47 contrôles unitaires (modèles, signaux, porte,
  backtests, stop suiveur, grille DCA, auto-réel simulé).
- `npm run test:phase15:e2e` : 17 contrôles HTTP sur serveur local avec
  bougies Binance réelles (aucun ordre réel envoyé).
- `npm run rank:bots` : classement sur données réelles (Internet requis).
- Recettes rejouées : phase 11 (46/46), phase 12 (50/50), phase 13 (20/20),
  phase 14 (37/37), i18n (18/18), `npm run lint`, `npm run build`.

## Limites connues

- Spot uniquement, sans vente à découvert ni levier : les idées de hummingbot
  et de passivbot sur futures ne sont pas transposées.
- Aucun ordre réel n'a été envoyé avec une vraie clé exchange pour ces
  nouveaux modèles ; l'auto-réel est vérifié avec un client exchange simulé et
  un serveur local.
- Les nouveaux modèles demandent au moins 200 bougies : un backtest de moins
  de 200 bougies ne produit aucun signal (porte refusée avec motif).
- Le classement ne couvre que 5 marchés et 2 unités de temps, sur un marché
  baissier.
