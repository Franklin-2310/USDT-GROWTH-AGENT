# Phase 23 — Capital réel délégué (agent)

Objectif : transformer « Capital & revenu simulé » en une étape réelle encadrée.
Chaque utilisateur Pro ou VIP peut déléguer une partie de son capital réel à
l'agent USDT Growth Agent. L'agent vérifie la validité des opportunités à chaque
cycle, respecte les préférences de l'utilisateur et exécute de vrais ordres au
marché sur sa connexion exchange réelle.

**Désactivé par défaut.** Il faut `REAL_CAPITAL_ENABLED=true` **et**
`REAL_TRADING_ENABLED=true` sur le serveur. En production, les deux restent à
`false` jusqu'à l'audit externe et la revue juridique.

> Aucun gain n'est garanti. Le capital réel peut perdre de la valeur. Les
> opportunités sans route réelle vérifiée restent en simulation.

## Garde-fous

| Condition | Effet |
| --- | --- |
| `REAL_CAPITAL_ENABLED` ou `REAL_TRADING_ENABLED` absent | routes réelles refusées (`403 REAL_CAPITAL_DISABLED`) |
| Plan Free | capital réel interdit (`403 PLAN_UPGRADE_REQUIRED`) |
| Plan Pro / VIP | enveloppe max 200 / 500 USDT, 3 / 10 positions |
| Compte DEMO, e-mail non vérifié, abonnement inactif | refus |
| Mandat « auto » absent, expiré ou révoqué | aucun ordre (`AUTO_MANDATE_REQUIRED`) |
| Montant > enveloppe du plan | `403 REAL_CAPITAL_QUOTA_REACHED` |
| Budget journalier réel restant insuffisant | `409 REAL_DAILY_BUDGET_EXCEEDED` |
| Clé exchange refusée | connexion `REVOKED`, mandat révoqué, alerte |
| Opportunité retirée, `FAKE`/`SUSPICIOUS`/`EXPIRED`, échéance passée, préférence modifiée ou seuil de perte atteint | vente au marché automatique (prioritaire, non bloquée par les plafonds) |
| Achat | plafonds du plan et du mandat : par ordre, par jour, nombre d'ordres |

## Préférences d'opportunités (`CapitalPreferences`)

- `categories` : liste vide = toutes (`LEARN_EARN`, `AIRDROP`, `BOUNTY`, `QUEST`,
  `STAKING_PROMO`, `EXCHANGE_EVENT`).
- `networks` : liste vide = tous les réseaux.
- `excludedPlatforms` : plateformes exclues (comparaison sans casse).
- `minTrustScore` : 0 à 100 (défaut 70).
- `minAprPct` : 0 à 300 (défaut 0).
- `maxLockDays` : entier 0 à 3650 (défaut 3650).
- `flexibleOnly` : retrait flexible uniquement.
- `autoRebalance` : réallocation automatique à chaque cycle (défaut oui).

Les préférences s'appliquent à l'entrée **et** à chaque cycle : une position qui
ne respecte plus les préférences est vendue puis le capital est réalloué.

## Route d'exécution réelle

Une opportunité ne peut entrer dans le capital réel que si son import déclare :

```json
"realExecution": { "venue": "EXCHANGE_SPOT", "symbol": "ETH/USDT" }
```

Sans ce champ, elle reste utilisable en simulation uniquement.

## Modèle et moteur

| Élément | Rôle |
| --- | --- |
| `server/capitalAgent.ts` | moteur pur : drapeaux, préférences, validité, répartition, sorties, valorisation |
| `src/types/domain.ts` | `OpportunityRealExecution`, `CapitalPreferences`, `RealCapitalAgent`, `RealCapitalPosition`, `RealCapitalSnapshot` |
| `server/store.ts` | tables persistées `capitalAgents`, `realCapitalPositions` |
| `server/plans.ts` | `realCapitalMaxUsdt`, `realCapitalMaxPositions` |
| `server/opportunityIngest.ts` | validation de `realExecution` |
| `server.ts` | routes `/api/v1/capital/real*`, cycle de l'agent, surveillance interne |
| `src/components/CapitalSimulationView.tsx` | panneau « Capital réel délégué » |

## Routes

| Méthode | Route | Accès | Rôle |
| --- | --- | --- | --- |
| GET | `/api/v1/capital/real` | session | état, plan, limites, agent, positions, mandat, connexions |
| PUT | `/api/v1/capital/real/preferences` | session | enregistrer les préférences ; applique un cycle si l'agent est actif |
| POST | `/api/v1/capital/real/start` | session + e-mail vérifié | déléguer le capital (mot de passe + phrase `DELEGUER MON CAPITAL REEL`) |
| POST | `/api/v1/capital/real/tick` | session | lancer un cycle (contrôles + rééquilibrage) |
| POST | `/api/v1/capital/real/stop` | session | arrêter l'agent et vendre les positions ouvertes |

La surveillance interne `POST /api/v1/internal/capital/monitor` (cron horaire,
secret `x-scan-secret`) exécute aussi un cycle pour chaque agent actif quand les
drapeaux réels sont actifs. Réponse ajoutée : `realAgents`, `realOpened`,
`realClosed`, `realFailed`.

## Positions

- Ouverture : achat `MARKET` du symbole déclaré ; quantité, prix d'entrée, prix
  courant, ordre lié (`realOrders`, `source: CAPITAL_AGENT`).
- Valorisation : quantité × dernier prix ; PnL latent = valeur − montant alloué ;
  PnL réalisé à la vente.
- Sorties : vente `MARKET` de toute la quantité. En cas d'échec, la position
  passe `EXITING` et la vente est retentée au cycle suivant.
- Audit : `CAPITAL_REAL_START`, `CAPITAL_REAL_PREFERENCES`, `CAPITAL_REAL_TICK`,
  `CAPITAL_REAL_STOP`, `CAPITAL_REAL_ORDER` ; alertes `CAPITAL_EVENT`.

## Vérification

- `npm run test:phase23` : contrôles unitaires du moteur (aucun serveur, aucun
  ordre réel).
- `npx tsc --noEmit` et `npm run build` : à passer après toute modification.

## Limites assumées

- Seule la route `EXCHANGE_SPOT` est exécutée (aucun transfert on-chain depuis
  l'agent). Les dépôts EVM restent hors périmètre avant audit externe.
- Le prix du dernier tick vient du ticker de la connexion ; entre deux cycles,
  la valeur affichée n'est pas mise à jour en temps réel.
- La sortie dépend d'un mandat auto valide : mandat expiré = pas de vente
  automatique, alerte affichée.
