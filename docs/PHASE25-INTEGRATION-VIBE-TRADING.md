# Phase 25 — Intégration analytique inspirée de Vibe-Trading

Statut : déployée en production (Render), testée en local et en production.
Branche : `main`. Commits : `fbdf748` (code), `68a8b28` (blueprint Render). Audit préalable : `docs/PHASE25-AUDIT-VIBE-TRADING.md`.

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
| Lecture seule | historique par utilisateur, aperçu et quotas, liste admin et écran admin « Analyses quantitatives » | `GET /api/v1/analytics/runs*`, `GET /api/admin/analytics/runs` |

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
- `src/admin/AdminApp.tsx` : onglet admin « Analyses quantitatives » (lecture seule), quotas analytiques dans la fiche utilisateur et le catalogue des plans, état du service analytique.
- `.env.example`, `render.yaml`, `package.json` : variables et scripts de test.
- `tsconfig.json` : exclusion de `Vibe-Trading-audit/` (copie d'audit non suivie).

## 3. Sécurité

- Le service Python n'est jamais appelé par le frontend. Seul Express l'appelle avec un jeton.
- Le service n'a ni base de données, ni LLM, ni accès réseau sortant, ni exécution de code généré.
- Aucun courtier, aucune clé privée, aucun ordre réel. Les seuls modules Vibe adaptés sont des calculs.
- Toute lecture d'analyse filtre par `userId` (test d'isolation e2e inclus).
- Le jeton doit être différent des autres secrets. Sans jeton ou sans `ANALYTICS_ENABLED=true`, les analyses sont refusées (503).
- La fonction est **désactivée par défaut**.

## 4. Déploiement et exploitation

### État en production (28/12/2026)

| Service Render | Nom | URL publique | Plan |
| --- | --- | --- | --- |
| Backend Express | `usdt-growth-agent` | `https://usdt-growth-agent-14i3.onrender.com` | free |
| Service Python | `usdt-growth-analytics` | `https://usdt-growth-analytics.onrender.com` | free |

Variables sur le service principal :

- `ANALYTICS_ENABLED=true` ;
- `ANALYTICS_SERVICE_URL=https://usdt-growth-analytics.onrender.com` ;
- `ANALYTICS_SERVICE_TOKEN` : même jeton que le service Python (32 octets aléatoires) ;
- `ANALYTICS_TIMEOUT_MS=60000`.

Variables sur le service Python : `ANALYTICS_SERVICE_TOKEN`, `ANALYTICS_HOST=0.0.0.0`, `PYTHON_VERSION=3.12.6`.

Pourquoi l'URL publique : l'URL interne Render `http://usdt-growth-analytics:10000` ne répond pas depuis le service principal (testé en prod). Utiliser l'URL HTTPS publique. Elle est protégée par le jeton `X-Analytics-Token` ; seul `GET /health` est libre.

### Procédure de (re)déploiement

1. Déployer le service Python séparé : racine du dépôt, build `pip install -r analytics/requirements.txt`, start `python analytics/service.py`, health check `/health`. Vérifier `GET /health` = 200. Ne jamais l'appeler depuis le frontend.
2. Sur le service principal : poser les 4 variables ci-dessus, puis redéployer.
3. Vérifier `/healthz`, puis `GET /api/v1/analytics/overview` avec un compte. Lancer la recette e2e (section 5).
4. En cas de problème : repasser `ANALYTICS_ENABLED=false` sur le service principal, puis redéployer. Aucune migration destructive.

### Fiabilité du service Python gratuit (risque connu)

- Render met un service gratuit en veille après 15 minutes sans trafic. Le premier appel après la veille réveille le service et peut prendre jusqu'à ~50 secondes.
- `ANALYTICS_TIMEOUT_MS=60000` (60 s) couvre ce réveil. Le code accepte 1000 à 120000 ms.
- Si le réveil dépasse le délai, l'appel renvoie `504 ANALYTICS_TIMEOUT`. Après 3 échecs réseau, le disjoncteur coupe les appels 60 s (`ANALYTICS_CIRCUIT_OPEN`). Un nouvel essai quelques secondes plus tard réussit en général.
- Ne pas ajouter de ping permanent pour garder le service éveillé : le quota d'heures gratuites Render (750 h/mois) doit couvrir les deux services.
- Si le délai de réveil gêne les utilisateurs : passer le service Python sur un plan payant Render (toujours éveillé), ou accepter le délai.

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

Recette e2e en production (28/12/2026) :

```bash
PHASE25_BASE_URL=https://usdt-growth-agent-14i3.onrender.com node tests/phase25_analytics_e2e_check.mjs
# 31 passed, 0 failed
```

Le script crée lui-même ses comptes DEMO via `POST /api/v1/auth/demo` : aucun compte de test n'est requis. Il crée 2 comptes DEMO dans la base ciblée. En production, les supprimer après la recette (voir section 6).

## 6. Limites et travail non fait

- Aucune vérification visuelle navigateur de l'onglet « Analyses » ni de l'écran admin « Analyses quantitatives ».
- Pas de texte rédigé par un LLM dans les rapports : rapport déterministe uniquement.
- Écran admin « Analyses quantitatives » : lecture seule via `GET /api/admin/analytics/runs` (permission `audit.view`), limite 25/50/100, colonnes date, utilisateur, type, titre, marché, moteur, drapeaux, mention simulation. Aucune écriture, aucun jeton, aucun secret.
- Le backtest existant ne stocke pas les transactions détaillées : le Monte Carlo permute les rendements de la courbe d'équité, pas les PnL des transactions comme dans Vibe-Trading. C'est signalé par le drapeau `FEW_OR_MISSING_TRADES`.
- Le walk-forward est un diagnostic de cohérence, pas un entraînement hors échantillon.
- Les seuils de `overfitRisk` sont propres au service (`engine.py`) et ne modifient aucun seuil métier existant.
- Les tests e2e dépendent de l'accès Internet à Binance.
- La recette e2e crée 2 comptes DEMO `usr-demo-…` dans la base ciblée. En production, les supprimer après le test (lignes `app_records` et `audit_events` de ces `userId`, puis la ligne `users`).
