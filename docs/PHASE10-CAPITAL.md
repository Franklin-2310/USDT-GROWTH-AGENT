# Phase 10 — Objectif de revenu et capital en simulation

Objectif : transformer un capital fictif en plan de revenu mensuel, le placer sur
les opportunités VÉRIFIÉES, calculer les intérêts et protéger le capital par des
garde-fous. **Aucun argent réel n'est placé, aucun ordre n'est passé, aucune clé
d'exchange n'est utilisée.**

> Les projections sont des hypothèses (APR constant, sans variation de prix ni
> frais). Elles ne constituent pas une promesse de gain. Un rendement n'est jamais
> garanti.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `src/types/domain.ts` | `OpportunitySimulationProfile`, `CapitalPlan`, `CapitalAllocation`, `CapitalProjection`, `SimulatedPosition`, `CapitalSimulationSummary` |
| `server/capitalSim.ts` | moteur pur : validation du plan, répartition, projection, intérêts, garde-fous |
| `server/opportunityIngest.ts` | validation du profil de rendement `simulation` |
| `server/store.ts` | deux nouvelles tables persistées : `capitalPlans`, `simPositions` |
| `server.ts` | routes `/api/v1/capital*` + surveillance interne `/api/v1/internal/capital/monitor` |
| `src/components/CapitalSimulationView.tsx` | écran « Capital & Revenu » |
| `src/App.tsx`, `src/lib/i18n.ts` | navigation (5 langues) |
| `deploy/cloudflare-cron/worker.mjs` | le cron horaire appelle aussi la surveillance du capital |
| `tests/phase10_capital_check.ts` | 48 contrôles unitaires |
| `tests/phase10_e2e_check.mjs` | 30 contrôles de bout en bout |

## Modèle

### Profil de rendement d'une opportunité (`simulation`)

Ajouté à l'ingestion (facultatif) :

```json
"simulation": {
  "aprPct": 8.5,
  "payoutFrequency": "DAILY",
  "lockDays": 30,
  "flexible": false,
  "capitalProtected": false
}
```

- `aprPct` : rendement annualisé déclaré, > 0 et ≤ 300.
- `payoutFrequency` : `DAILY`, `MONTHLY` ou `AT_MATURITY`.
- `lockDays` : 0 à 3650 ; `flexible` vaut `true` par défaut si `lockDays = 0`.
- Une opportunité sans `simulation` n'entre jamais dans la simulation.

### Plan de capital (`CapitalPlan`)

| Champ | Bornes | Défaut |
| --- | --- | --- |
| `initialCapitalUsdt` | 1 à 1 000 000 000 | requis |
| `targetMonthlyIncomeUsdt` | 0 à 10 000 000 | requis |
| `horizonMonths` | 1 à 600 | 12 |
| `reservePct` | 0 à 90 | 15 |
| `maxPerOpportunityPct` | 1 à 100 | 30 |
| `stopLossPct` | 0,5 à 90 | 10 |

Un seul plan par utilisateur. Le capital initial et le capital cible du profil
sont synchronisés avec le plan.

## Répartition simulée

1. Seules les opportunités au verdict `VERIFIED` (phase 9), avec `simulation.aprPct > 0`
   et une échéance future, sont retenues.
2. Tri : score de confiance décroissant, risque d'arnaque croissant, APR décroissant.
3. Jusqu'à 5 opportunités. Chaque montant = minimum(plafond par opportunité, capital
   restant à placer). Le capital non placé reste en réserve implicite.
4. Réserve de sécurité = `initialCapital × reservePct`.
5. Le total vérifie toujours : `réserve + placements + non alloué = capital initial`.

## Projection

- `expectedMonthlyIncomeUsdt` = somme des `montant × APR / 12`.
- Scénario prudent = 50 % de cette valeur ; scénario favorable = 120 %.
- Rendement moyen pondéré = moyenne des APR pondérée par les montants placés.
- Capital requis = `objectif mensuel × 12 / rendement pondéré` (si le rendement > 0).
- Couverture = revenu attendu / objectif mensuel × 100.
- Statuts : `TARGET_REACHED` (objectif couvert), `PARTIAL` (partiel), `NOT_FUNDABLE`
  (aucun rendement ou objectif nul).

## Positions simulées et intérêts

- Démarrage (`POST /api/v1/capital/simulate/start`) : crée une position par
  allocation (statut `ACTIVE`). Les positions actives précédentes sont clôturées.
- Intérêts simples calculés au prorata : `principal × APR / 100 × jours / 365`.
  Pour une position non flexible, les intérêts s'arrêtent à la fin du verrou et
  la position passe `MATURED`.
- L'affichage (`GET /api/v1/capital`) montre les intérêts courus sans modifier la
  base ; l'enregistrement se fait par `POST /api/v1/capital/simulate/accrue` ou
  par la surveillance interne.
- Arrêt manuel : `POST /api/v1/capital/positions/:id/exit` → statut `STOPPED`,
  valeur de sortie = capital + intérêts courus.

## Garde-fous

| Garde-fou | Déclencheur | Effet |
| --- | --- | --- |
| Confiance dégradée | l'opportunité passe `FAKE`, `SUSPICIOUS` ou `EXPIRED`, ou disparaît du catalogue | sortie automatique au capital + intérêts, alerte `CAPITAL_EVENT` |
| Seuil de perte | choc de marché simulé ≥ `stopLossPct` du plan | sortie automatique à `principal × (1 − choc) + intérêts`, alerte `ERROR` |
| Échéance | fin du verrou d'une position non flexible | statut `MATURED`, alerte `INFO` |

Chaque événement crée une alerte (`type: 'CAPITAL_EVENT'`) visible dans
« Rapports & IA » et une ligne dans le journal d'audit.

## Routes

| Méthode | Route | Accès | Rôle |
| --- | --- | --- | --- |
| GET | `/api/v1/capital` | session | plan, projection, positions, totaux, avertissement |
| PUT | `/api/v1/capital/plan` | session | enregistrer le plan et recalculer la projection |
| POST | `/api/v1/capital/simulate/start` | session | créer les positions simulées depuis la projection |
| POST | `/api/v1/capital/simulate/accrue` | session | mettre à jour les intérêts et appliquer les garde-fous |
| POST | `/api/v1/capital/positions/:id/exit` | session | arrêter une position manuellement |
| POST | `/api/v1/internal/capital/monitor` | `x-scan-secret` (`SCAN_TRIGGER_SECRET`) | surveillance de toutes les positions, appelée par le cron |

Corps facultatif de la surveillance interne :

- `asOfUtc` : date ISO (entre hier et +10 ans) pour tester l'écoulement du temps.
- `shockPct` : 0 à 100, choc de baisse simulé pour vérifier le seuil de perte.

Réponse : `{ processed, accrued, exitedTrust, exitedShock, matured }`.

Le Worker Cloudflare (`deploy/cloudflare-cron/worker.mjs`) appelle désormais les
scans planifiés **et** la surveillance du capital à chaque passage horaire.

## Interface

Nouvel onglet **Capital & Revenu** :

- formulaire du plan (capital, objectif mensuel, horizon, réserve, plafond, seuil) ;
- cartes de projection : revenu attendu (fourchette basse/haute), objectif, couverture,
  capital requis, réserve, non alloué ;
- tableau de répartition simulée (APR, montant, poids, revenu/mois, confiance, retrait) ;
- tableau des positions simulées (principal, intérêts, valeur, statut, motif de sortie,
  bouton Arrêter) ;
- boutons « Enregistrer et calculer », « Démarrer la simulation », « Mettre à jour
  les intérêts » ;
- avertissement de simulation permanent.

## Résultats vérifiés (18 décembre 2026)

- `npx tsc --noEmit` : OK. `npm run build` : OK.
- `npm run test:phase10` : **48 / 48**.
- `npm run test:phase10:e2e` sur serveur local en mémoire : **30 / 30**
  (plan, répartition 300 + 300 + 250, revenu 5 USDT/mois, démarrage, intérêts sur
  31 jours, échéance d'un verrou de 30 jours, choc 15 % → sortie automatique,
  arrêt manuel, double arrêt refusé 409, alertes `CAPITAL_EVENT`).
- Smoke test du Worker (`deploy/cloudflare-cron/smoke.mjs`) : **7 / 7** avec le
  double appel scans + surveillance du capital.

## Limites assumées

- Aucun rendement réel n'est promis : l'APR est un profil déclaré dans l'import.
- Le prix du capital placé n'est pas suivi en continu : seule la perte simulée
  (choc `shockPct`) déclenche le seuil de perte en phase 10. Le suivi de marché
  réel relève de la phase 12.
- Les placements réels (Earn, ordres) ne sont pas dans cette phase.
