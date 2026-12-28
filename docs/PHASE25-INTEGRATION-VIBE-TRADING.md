# Phase 25 — Intégration analytique inspirée de Vibe-Trading

Statut : implémentée, testée en local, **non déployée**, **non commitée**.
Branche : `feat/phase25-analytics`. Audit préalable : `docs/PHASE25-AUDIT-VIBE-TRADING.md`.

## 1. Ce qui a été construit

Un service Python interne, sans état et sans dépendance externe, expose des calculs
quantitatifs déterministes. Express l'appelle, applique les quotas et stocke les
résultats dans `analyticsRuns` (table `app_records`). Le moteur de confiance
`server/trust.ts` n'est pas modifié.

### Agents serveur (orchestrateur Express)

| Agent | Fonction | Endpoint |
| --- | --- | --- |
| Market Research | rendement, volatilité, tendance SMA, régime, anomalies, corrélation BTC, qualité des données | `POST /api/v1/analytics/market-research` |
| Model Validation | Monte Carlo (permutation), bootstrap IC Sharpe, walk-forward diagnostique, drapeaux et risque de surapprentissage | `POST /api/v1/analytics/backtests/validate` |
| Risk Management | volatilité, VaR/ES 95/99 historiques, pire barre, 5 pires drawdowns, concentration, stress -10/-20/-30 % | inclus dans `validate` (`result.risk`) |
| Quantitative Analysis | compare les 6 modèles existants sur les mêmes bougies Binance et les classe par Sharpe | `POST /api/v1/analytics/model-comparison` |
| Report Generation | rapport Markdown déterministe à partir des analyses stockées | `POST /api/v1/analytics/reports` |
| Lecture seule | historique par utilisateur, aperçu et quotas, liste admin | `GET /api/v1/analytics/runs*`, `GET /api/admin/analytics/runs` |

Aucun agent ne touche à `trust.ts`. Les résultats restent séparés (`analyticsRuns`).

### Quotas journaliers (minuit UTC)

| Plan | Validation | Recherche de marché | Comparaison | Rapport |
| --- | --- | --- | --- | --- |
| Free | 3 | 1 | 1 | 1 |
| Pro | 20 | 10 | 10 | 5 |
| VIP | 100 | 30 | 30 | 20 |

Les autres quotas existants ne changent pas. Un échec d'analyse rembourse le compteur.

## 2. Fichiers créés et modifiés

Créés :

- `analytics/engine.py` : calculs déterministes (métriques, Monte Carlo, bootstrap, walk-forward, drawdowns, risque, marché, rapport).
- `analytics/service.py` : serveur HTTP standard, jeton `X-Analytics-Token`, limite 2 Mo, aucune base, aucun LLM.
- `analytics/NOTICE.md` : attribution MIT Vibe-Trading. `analytics/README.md`, `analytics/requirements.txt`.
- `analytics/tests/test_engine.py` : 7 tests Python.
- `server/analyticsClient.ts` : client Express, délai, disjoncteur, erreurs typées.
- `server/analytics.ts` : orchestration des 5 agents, stockage, limites par utilisateur.
- `src/components/AnalyticsView.tsx` : onglet « Analyses » (validation, recherche, comparaison, rapport, historique, export).
- `tests/phase25_analytics_check.ts` : 18 contrôles unitaires.
- `tests/phase25_analytics_e2e_check.mjs` : 31 contrôles de bout en bout.
- `docs/PHASE25-INTEGRATION-VIBE-TRADING.md` : ce document.

Modifiés :

- `server.ts` : imports, routes `/api/v1/analytics/*`, lecture admin, export RGPD des analyses.
- `server/store.ts` : table `analyticsRuns`, types de compteurs analytiques.
- `server/plans.ts` : quotas analytiques par plan, compteurs étendus.
- `src/types/domain.ts` : `AnalyticsRun`, `AnalyticsRunKind`, champs `PlanLimits`.
- `src/App.tsx`, `src/components/OverviewView.tsx`, `src/lib/i18n.ts` : onglet et libellés 5 langues.
- `.env.example`, `render.yaml`, `package.json` : variables et scripts de test.

## 3. Sécurité

- Le service Python n'est jamais appelé par le frontend. Seul Express l'appelle avec un jeton.
- Le service n'a ni base de données, ni LLM, ni accès réseau sortant, ni exécution de code généré.
- Aucun courtier, aucune clé privée, aucun ordre réel. Les seuls modules Vibe adaptés sont des calculs.
- Toute lecture d'analyse filtre par `userId` (test d'isolation e2e inclus).
- Le jeton doit être différent des autres secrets. Sans jeton ou sans `ANALYTICS_ENABLED=true`, les analyses sont refusées (503).
- La fonction est **désactivée par défaut**.

## 4. Déploiement

1. Déployer le service Python séparé (Render Web Service ou Private Service) :
   - racine du dépôt, commande de démarrage : `python analytics/service.py` ;
   - variables : `ANALYTICS_SERVICE_TOKEN` (32 octets aléatoires), `ANALYTICS_HOST=0.0.0.0`, `ANALYTICS_PORT` fourni par Render (`PORT` accepté) ;
   - vérifier `GET /health` = 200 ;
   - ne pas exposer ce service dans le frontend ; idéalement réseau privé Render.
2. Sur le service web principal : ajouter `ANALYTICS_ENABLED=true`, `ANALYTICS_SERVICE_URL` (URL interne du service Python), `ANALYTICS_SERVICE_TOKEN` (même jeton), `ANALYTICS_TIMEOUT_MS=20000`.
3. Redéployer le service principal. Vérifier `/healthz` puis `GET /api/v1/analytics/overview` avec un compte.
4. En cas de problème : repasser `ANALYTICS_ENABLED=false`, puis redéployer. Aucune migration destructive.

Note : le service Python se déploie sur l'offre Render gratuite (Python standard, sans pandas/numpy). Le temps de démarrage est court. Un service endormi peut ajouter un délai au premier appel ; `ANALYTICS_TIMEOUT_MS` peut être porté à 30000 si besoin.

## 5. Tests exécutés

```bash
npm run test:phase25                 # 18/18
npm run test:phase25:engine          # 7/7 (unittest Python)
npm run test:phase25:e2e             # 31/31 (serveur + service Python + Binance public)
npm run lint                         # tsc OK
npm run build                        # build OK
npm run test:phase9                  # 43/43 (moteur de confiance : 22 règles, 5 verdicts, 2 scores)
npm run test:phase11                 # 46/46 (6 modèles robots)
npm run test:phase15                 # 47/47
npm run test:phase22                 # 18/18 (plans)
npm run test:i18n                    # 18/18
```

Recette e2e locale : service Python `ANALYTICS_SERVICE_TOKEN=phase25-test-token ANALYTICS_PORT=8791 python analytics/service.py` ; serveur `PORT=4370 DATABASE_URL= NODE_ENV=development ANALYTICS_ENABLED=true ANALYTICS_SERVICE_URL=http://127.0.0.1:8791 ANALYTICS_SERVICE_TOKEN=phase25-test-token npx tsx server.ts` ; puis `PHASE25_BASE_URL=http://127.0.0.1:4370 node tests/phase25_analytics_e2e_check.mjs`.

## 6. Limites et travail non fait

- Aucune vérification visuelle navigateur de l'onglet « Analyses ».
- Pas de texte rédigé par un LLM dans les rapports : rapport déterministe uniquement.
- L'onglet admin « Analyses » n'a pas de composant dédié : seul l'endpoint `GET /api/admin/analytics/runs` existe (lecture seule, protégé par `audit.view`).
- Le backtest existant ne stocke pas les transactions détaillées : le Monte Carlo permute les rendements de la courbe d'équité, pas les PnL des transactions comme dans Vibe-Trading. C'est signalé par le drapeau `FEW_OR_MISSING_TRADES`.
- Le walk-forward est un diagnostic de cohérence, pas un entraînement hors échantillon.
- Les seuils de `overfitRisk` sont propres au service (`engine.py`) et ne modifient aucun seuil métier existant.
- Commit `fbdf748` poussé sur `feat/phase25-analytics`. Le blueprint `render.yaml` décrit le service Python `usdt-growth-analytics`. Déploiement Render à faire depuis le tableau de bord (compte Render requis), puis fusion sur `main`.
- Les tests e2e dépendent de l'accès Internet à Binance.
