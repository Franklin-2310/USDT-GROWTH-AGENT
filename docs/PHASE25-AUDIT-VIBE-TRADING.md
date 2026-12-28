# Phase 25 — Audit Vibe-Trading et plan d'intégration

Statut : **audit seul**. Aucun code de production n'est modifié.
Date : 2026-12-28.

Sources inspectées :

- Dépôt source : `HKUDS/Vibe-Trading`, commit `7a67074c100804d692bb666776c65bf72702bea1` (2026-12-28), version Python `vibe-trading-ai 0.1.21`.
- Clone local d'audit : `Downloads/Vibe-Trading-audit` (hors du projet).
- Projet cible : `Growth-Agent-for-USDT` (branche `main`, commit `6969175`).
- Les fichiers PDF/HTML du dossier investisseurs n'ont pas été lus ni modifiés.

Mode de vérification : lecture statique du code réel. Vibe-Trading n'a pas été installé ni exécuté. Aucun test de Vibe-Trading n'a été lancé. Seul `npm audit --package-lock-only --omit=dev` a été lancé sur `frontend/` de Vibe-Trading.

---

## 1. Synthèse

1. Vibe-Trading est une application de recherche financière autonome : agent conversationnel, équipes d'agents (« Desk »), backtests, papier trading, portefeuille et connecteurs courtiers. C'est un produit complet, pas une bibliothèque.
2. Le dépôt est gros : environ 2 927 fichiers Python, 309 fichiers TSX, 1 265 fichiers de tests Python. Les dépendances lourdes (pandas, numpy, scipy, scikit-learn, duckdb, yfinance, akshare, baostock, tushare, ccxt, FastAPI, FastMCP, LangChain) rendent l'installation complète inadaptée au service Render gratuit actuel.
3. Les briques utiles à USDT Growth Agent sont les briques **de calcul** : métriques de backtest, validation statistique (Monte Carlo, bootstrap, walk-forward diagnostique), risk x-ray (drawdowns, corrélations), régime de marché, coûts de facteurs, et la structure de rôles « Desk ».
4. Les briques à **ne pas** intégrer : exécution de code Python généré par LLM, boucle agent libre avec outils shell, connecteurs courtiers réels, trading live, comptes shadow, interface web complète de Vibe, serveur MCP exposé.
5. USDT Growth Agent possède déjà le moteur de confiance (22 règles, 5 verdicts, 2 scores) et les 6 modèles de simulation. Il manque surtout : analyse quantitative approfondie, validation hors échantillon, gestion du risque de marché, rapports analytiques structurés.
6. Le moteur de confiance juge des **opportunités crypto** (risque d'arnaque). Les backtests Vibe jugent des **stratégies de trading**. Un lien direct automatique modifierait le sens du moteur. Proposition : résultats analytiques séparés, en lecture seule, sans toucher aux règles, seuils, scores ou verdicts.
7. Architecture proposée : service Python **minimal, sans état, sans base de données, sans LLM**, appelé uniquement par Express, avec un sous-ensemble de modules Vibe sous licence MIT et attribution. Aucun accès direct du frontend.
8. Le plan se fait en 8 étapes, avec tests de non-régression sur `trust.ts` et `botEngine.ts`, activation derrière un drapeau désactivé par défaut, et retour arrière simple.

---

## 2. Rapport d'analyse Vibe-Trading

### 2.1 Identité, nature et licence

- Projet HKUDS, description : « Natural-language finance research AI agent with backtesting ».
- Python `>=3.11,<3.15`. Interface web React 19.3, Vite 8, Tailwind 3.4, Zustand, ECharts. Application desktop Electron. CLI `vibe-trading`. Docker multi-étapes (Node 22 + Python 3.11).
- Licence **MIT** (`LICENSE`). Le fichier `NOTICE` ajoute deux points :
  - les définitions de facteurs Qlib (dossier `agent/src/factors/zoo/qlib158`) sont sous Apache 2.0 et imposent de recopier NOTICE et LICENSE amont ;
  - les formules Alpha101, GTJA191 et académiques sont réimplémentées comme contenu mathématique factuel ;
  - les polices Inter et JetBrains Mono sont sous OFL 1.1 (hors périmètre).
- Réutilisation MIT permise avec mention du copyright et de la licence. Si on ne copie pas `factors/zoo`, seul le texte MIT s'applique.

### 2.2 Architecture générale

Vibe-Trading combine quatre couches dans un seul dépôt :

| Couche | Emplacement | Rôle réel |
| --- | --- | --- |
| CLI / TUI | `agent/cli`, `agent/src/agent` | boucle agent, sessions, commandes |
| API REST | `agent/api_server.py`, `agent/src/api/*` (44 modules) | assemblage FastAPI, routes par domaine |
| Moteur métier | `agent/src/*`, `agent/backtest/*` | agents, desk, mémoire, données, backtest, papier, live |
| Interface web + desktop | `frontend/`, `desktop/` | 24 pages React, chat, revues de runs |

Le serveur API est un assemblage fin. Toute l'infrastructure partagée est dans `agent/src/api/security.py`, `models.py`, `helpers.py`, `state.py`. Les routes sont enregistrées par fonction `register_*_routes(app)`.

Le runtime stocke ses données en fichiers locaux sous `~/.vibe-trading/` (sessions, runs, mémoire, projets, papier trading SQLite). **Ce n'est pas une architecture multi-utilisateur SaaS** : pas de table `user_id`, pas de cloisonnement multi-locataire, pas de facturation. L'authentification repose sur une clé API Bearer unique ou une session locale.

### 2.3 Liste des modules principaux

| Module | Fichiers | Fonction |
| --- | --- | --- |
| Agent général | `agent/src/agent/loop_*.py`, `runtime.py`, `tools.py` | boucle LLM avec outils, streaming, compactage, garde-fou budget |
| Outils | `agent/src/tools/*.py` | outils marché, recherche, documents, backtests, options, papier, fichiers |
| Compétences | `agent/src/skills/*` (86 dossiers) | instructions par domaine (crypto, onchain, options, risque, etc.) |
| Desk multi-agents | `agent/src/desk/*` | planification et exécution d'équipes : 31 presets YAML, 29 rôles YAML |
| Backtest | `agent/backtest/*` | runner, moteurs, chargeurs, métriques, validation, risk x-ray |
| Papier trading | `agent/src/paper/*` | comptes virtuels, matching, frais, règlement, réconciliation |
| Shadow account | `agent/src/shadow_account/*` | rejeu des règles personnelles de l'utilisateur |
| Live / courtiers | `agent/src/live/*`, `agent/src/trading/connectors/*` | 20 connecteurs courtiers, mandats, kill switch |
| Portefeuille | `agent/src/portfolio/*` | résumés, allocation, corrélations |
| Mémoire | `agent/src/memory/*` | notes, rappels, thèses, journal |
| Recherche labo | `agent/src/research_lab/*` | replay, validation walk-forward, études de coûts |
| Données | `agent/backtest/loaders/*` (49 fichiers), `agent/src/data_gateway` | 40+ sources (Binance, OKX, CCXT, yfinance, etc.) |
| Fournisseurs LLM | `agent/src/providers/*` | OpenRouter, OpenAI, Anthropic, DeepSeek, etc. |
| Sécurité | `agent/src/api/security.py`, `agent/src/security/*`, `agent/src/product/tool_policy.py`, `agent/src/tools/_shell_safety.py`, `agent/src/tools/landlock_exec.py` | auth, CORS, garde hôte, politique d'outils, sandbox |
| Rapports | `agent/src/reports/*`, `agent/src/tools/pdf_report.py` | artefacts de run, catalogues, vérification |
| Canaux | `agent/src/channels/*` | Telegram, Discord, Slack, etc. (extras) |
| API / MCP | `agent/api_server.py`, `agent/mcp_server.py` | REST FastAPI, serveur MCP (69 outils) |

### 2.4 Agents disponibles et responsabilités

Il n'existe pas d'agents fixes nommés « Market Research », « Risk Management », etc. Le système repose sur :

1. **Agent général unique** (`agent/src/agent/`), qui utilise 86 compétences et un registre d'outils.
2. **Desk multi-agents** (`agent/src/desk/`) :
   - un **lead** planifie, délègue, agrège et rédige (`lead.py`, 1 813 lignes) ;
   - 29 **rôles spécialistes** YAML dans `agent/src/desk/roles/` : `equity_research`, `company_fundamentals`, `valuation`, `macro_analysis`, `sector_analysis`, `sentiment_analysis`, `crypto_onchain`, `crypto_derivatives`, `defi_protocol`, `factor_research`, `statistical_research`, `strategy_backtest`, `technical_analysis`, `options_analysis`, `performance_attribution`, `portfolio_risk`, `portfolio_allocation`, `bull_bear_debate`, `chair_decision`, `independent_review`, `credit_analysis`, `commodity_analysis`, `rates_fx`, `policy_geopolitics`, `earnings_revision`, `event_research`, `execution_analysis`, `fund_selection`, `business_quality` ;
   - 31 **presets d'équipes** dans `agent/src/desk/templates/` (comité d'investissement, comité de risque, desk quant, équipe crypto, etc.).
3. **Sous-agents** : le lead peut composer un plan (phase `compose.py`), déléguer via `_DelegateTool`, fixer des budgets par rôle, imposer des tours de débat (2 par défaut) et des revues indépendantes.

Rôles utiles pour la mission :

| Rôle Vibe | Usage possible |
| --- | --- |
| `equity_research`, `macro_analysis`, `sector_analysis`, `sentiment_analysis`, `crypto_onchain` | inspiration pour Market Research Agent |
| `factor_research`, `statistical_research`, `strategy_backtest`, `technical_analysis`, `performance_attribution` | inspiration pour Quantitative Analysis Agent |
| `portfolio_risk`, `independent_review`, `crypto_derivatives`, `credit_analysis` | inspiration pour Risk Management et Model Validation |
| lead, `chair_decision`, `markdown.py`, `figures.py`, `reports/*` | inspiration pour Report Generation Agent |

### 2.5 Technologies utilisées

- **Backend** : Python 3.11+, FastAPI, Uvicorn, Pydantic 2, SSE (`sse-starlette`), WebSockets.
- **Calcul** : pandas, numpy, scipy, scikit-learn, bottleneck, duckdb, exchange-calendars.
- **Marché** : yfinance, ccxt, akshare, baostock, tushare, requests, aiohttp, httpx.
- **Agents / LLM** : LangChain Core + LangChain OpenAI, `fastmcp`, `mcp`, connecteurs OpenAI-compatible.
- **Documents** : pypdf, pypdfium2, python-docx, python-pptx, openpyxl, Pillow, weasyprint (rapports PDF), matplotlib, mistune, nh3.
- **Frontend** : React 19.3, Vite 8, TypeScript 5.7, Tailwind 3.4, Zustand, ECharts, i18next, react-markdown, KaTeX.
- **Infra** : Docker, docker-compose, Electron, CI GitHub Actions, 1 265 tests Python, 166 tests frontend.

### 2.6 API et outils disponibles

- **API REST** : environ 198 déclarations de routes dans les modules `agent/src/api/*` (107 GET, 86 POST, 12 PUT, 7 DELETE, 6 PATCH ; le compte inclut les routes montées dynamiquement). Domaines : auth, runs, sessions, desk, marché, alpha, options, papier, portefeuille, projets, recherche labo, planifié, notifications, uploads, réglages, système.
- Endpoints clés : `GET /runs`, `GET /runs/{run_id}`, `POST /sessions`, `POST /sessions/{id}/messages`, `GET /sessions/{id}/events`, `/api/desk/*`, `/api/paper-accounts*`, `/api/market/*`.
- **MCP** : `agent/mcp_server.py`, 69 outils décorés `@mcp.tool` (skills, backtest, alpha zoo, options, papier, desk, trading, fichiers, marché, etc.). Transport stdio ou HTTP, avec authentification et liste d'hôtes autorisés.
- **Sécurité API** : Bearer token, CORS explicite (loopback par défaut), garde contre le DNS rebinding, docs OpenAPI protégées, en-têtes de sécurité, rédaction des secrets dans les logs.
- **CLI** : `vibe-trading run`, `serve`, `desk run`, `alpha bench`, `paper`, `project`, `provider doctor`, etc.

### 2.7 Mécanismes de communication entre agents

- Le **lead** crée un plan à partir d'un preset ou d'une définition (`compose.py`, `playbook.py`, `definitions.py`).
- Chaque rôle reçoit un **contrat immuable** : ports d'entrée, champs de sortie (`input_ports`, `output_fields`), exigences de données, compétences, modes (`contracts.py`).
- Les échanges passent par des **fichiers** et un **registre de handoffs** avec empreintes SHA-256 (`handoffs.py`), un **ledger de preuves** (`ledger.py`, `evidence_capture.py`), des checkpoints (`checkpoint.py`) et un budget par rôle (`lead_budget.py`).
- Les débats (bull/bear) et la décision du président sont des étapes explicites. Les sorties non vérifiées sont marquées comme telles.
- Le frontend écoute les événements de session via SSE.

### 2.8 Systèmes de mémoire

- **Mémoire croisée des sessions** : `agent/src/memory/store.py` (609 lignes), `recall.py`, `theses.py`, `journal.py`, configurée par `memory.yaml`.
- Types de notes : préférence, règle, contexte, fait, vue. Chaque type a une durée de péremption (affichée « STALE », rien n'est supprimé).
- **Thèses** : ouverture, revues à 1, 3 et 6 mois (`theses.py`).
- **Journal** : questions/réponses et activité récente.
- **Projets** : `agent/src/projects` et routes `project_routes.py` : idées, notes datées, runs liés, révisions, export JSON/Markdown.
- **Sessions et runs** : stockage fichier + `run_store`. Ce n'est pas PostgreSQL et il n'y a pas d'isolation par utilisateur.

### 2.9 Backtesting et simulation

Implémentation réelle vérifiée :

- `agent/backtest/runner.py` (2 675 lignes) : exécute une stratégie Python générée. Il analyse l'AST de la stratégie et rejette des modules et appels dangereux (os, subprocess, fichiers, etc.). Un sous-processus limité est créé.
- 19 fichiers dans `agent/backtest/engines/` (moteurs crypto, actions mondiales, options, futures, etc.). Le moteur crypto gère frais maker/taker, financement 8 h, liquidation et levier.
- 49 fichiers de chargeurs (Binance, OKX, CCXT, yfinance, MT5, etc.), avec chaînes de repli par marché.
- `metrics.py` : rendement annualisé, volatilité, Sharpe, Sortino, Calmar, max drawdown, profit factor, win rate, etc.
- `validation.py` :
  - `monte_carlo_test` : p-value Sharpe et p-value max drawdown par simulations ;
  - `bootstrap_sharpe_ci` : intervalle de confiance du Sharpe ;
  - `walk_forward_analysis` : découpage en fenêtres séquentielles comme **diagnostic de cohérence**, pas comme entraînement hors échantillon. Le code le dit explicitement.
- `risk_xray.py` : 5 pires drawdowns (pic, creux, récupération, durée), corrélations estimables, modèle à poids constants. Ce n'est pas une NAV de compte.
- `perpetual_risk.py`, `constraints.py`, `regime.py`, `correlation.py`, `options_payoff.py`, `factor_costs.py`, `benchmark.py`, `paper_replay.py`, `strategy_replay.py`.
- **Papier trading** : `agent/src/paper/` avec base SQLite locale, matching, frais, calendriers, règlement quotidien, réconciliation. Aucun courtier ne reçoit d'ordre.
- **Shadow account** : rejoue les règles personnelles de l'utilisateur sur des exports de trades.
- **Live** : 20 connecteurs courtiers (Alpaca, Binance, OKX, IBKR, MT5, Robinhood, etc.) avec mandats et kill switch. Hors périmètre pour nous.

### 2.10 Dépendances et vulnérabilités éventuelles

- Le dépôt verrouille les dépendances Python par hash (`requirements-lock.txt`, `requirements-channels-lock.txt`) et fixe des planchers de sécurité (par exemple `mcp>=1.30.0` pour un CVE de sessions Streamable HTTP, `cryptography>=50`, `urllib3>=2.8.0`).
- `npm audit --package-lock-only --omit=dev` sur `frontend/` : **2 vulnérabilités élevées** (`parse5` via `hast-util-from-html`, GHSA-wp8c-jm64-5g84). Elles concernent le rendu Markdown de l'interface Vibe. Non pertinentes si on n'intègre pas cette interface.
- **Audit Python non exécuté** : `pip-audit` n'est pas installé et les dépendances ne sont pas installées. Je ne peux donc pas affirmer que les versions verrouillées sont sans CVE.
- Risques de chaîne d'approvisionnement : un service Python minimal réduit fortement la surface.

### 2.11 Limitations techniques identifiées

1. **Monolithe** : l'agent, l'API, le web, le papier trading et les courtiers vivent dans le même paquet. Importer « juste le backtest » demande de découper.
2. **Exécution de code généré** : le runner exécute des stratégies Python dans un sous-processus. La doc de sécurité précise que ce sous-processus garde l'accès réseau et qu'il ne faut pas exécuter de stratégies non fiables dans un environnement sensible.
3. **Runtime fichier mono-utilisateur** : pas de multi-locataire, pas de `user_id`, pas de quotas par plan.
4. **Dépendances lourdes** : dizaines de paquets scientifiques et de sources de données. Difficile sur Render gratuit (512 Mo de RAM, disque éphémère).
5. **Sessions et runs sur disque local** : incompatibles avec un déploiement sans disque persistant.
6. **Walk-forward** : c'est un diagnostic de cohérence, pas une vraie validation hors échantillon. L'agent `independent_review` le rappelle lui-même.
7. **Sources de données hétérogènes** : biais de survivance signalé pour certains univers (NIFTY 100), calibres de prix variables.
8. **Pas de gestion de risque sophistiquée native dans le cœur** : les rôles appellent des outils de calcul (quantlib, portfolio_risk), la logique est dans des prompts et des outils, pas dans un moteur unique.

### 2.12 Conditions de licence et de réutilisation

- Code du dépôt : MIT. On peut copier, modifier et redistribuer en conservant copyright et licence.
- Si on copie `agent/src/factors/zoo/qlib158`, il faut respecter Apache 2.0 et recopier `NOTICE` et `LICENSE.md` amont.
- Les formules Alpha101/GTJA191/académiques sont reprises comme formules factuelles ; pas de texte d'article copié.
- Polices OFL non concernées si on ne copie pas le frontend.

---

## 3. Audit de USDT Growth Agent

### 3.1 Architecture réelle

| Couche | Réalité vérifiée |
| --- | --- |
| Frontend | React 19.0, Vite 8, Tailwind 4, PWA, `src/App.tsx` (656 lignes), `src/admin/AdminApp.tsx` (1 837 lignes), 5 langues |
| Backend | Express 4 dans `server.ts` (8 235 lignes), modules dans `server/` (31 fichiers), TypeScript via `tsx` |
| Persistance | Neon PostgreSQL. Une table `app_records (store_name, id, user_id, payload jsonb)` + `audit_events`. `server/store.ts` garde l'état en mémoire et écrit des lots par `server/db.ts` |
| Redis | Upstash REST dans `server/redis.ts` : limitation de débit, verrouillage des scans, verrouillage des échecs d'auth, anti-rejeu TOTP. **Ce n'est pas une file de tâches.** |
| Hébergement | Render (service web gratuit, Francfort), `render.yaml`, autoDeploy sur `main`. Cron scans par Worker Cloudflare |
| LLM | Chaîne `server/aiProviders.ts` : Gemini, Groq, NVIDIA, OpenRouter, Mistral, Cohere, avec mise en veille et mode dégradé local |
| News | Chaîne de 6 fournisseurs, cache, budget de temps |
| Marché | Binance Public API pour les bougies (`fetchKlines`, 15m/1h/4h/1d, 90 bougies par défaut), CoinGecko pour les prix spot |
| Paiement | NOWPayments (IPN signé) |
| Admin | `/admin`, `admin.html`, API `/api/admin/*`, rôles et permissions serveur |

La persistance est une base clé-valeur JSONB, pas un schéma relationnel par entité. C'est suffisant pour stocker des résumés d'analyses, pas pour de gros historiques de ticks.

### 3.2 Moteur de confiance (phase 9)

Vérifié dans `server/trust.ts` :

- **22 règles** uniques (comptées par extraction des identifiants `add('...')`) : `source_https`, `source_fresh`, `source_complete`, `deadline`, `reward_net_positive`, `deposit_guard`, `text_scam_scan`, `countries_defined`, `risk_flags`, `evidence_distribution`, `market_liquidity`, `market_liquidity_locked`, `market_liquidity_change`, `market_volume`, `contract_verified`, `contract_no_mint`, `contract_no_blacklist`, `contract_not_proxy`, `contract_tax`, `contract_holders`, `creator_history`, `social_truth`.
- **5 verdicts** : `VERIFIED`, `TO_VERIFY`, `SUSPICIOUS`, `FAKE`, `EXPIRED`.
- **2 scores** : `trustScore` (poids PASS / poids applicables) et `scamRisk` (maximum pondéré : social, texte, source, dépôt, règles marché/contrat, risque rug).
- Le moteur est **déterministe** : aucune entrée LLM, aucune pondération dynamique.
- Il existe aussi un score d'opportunité séparé (`computeOpportunityScore` dans `server/engines.ts`) avec des vetoes. À ne pas confondre avec les 2 scores de confiance.

### 3.3 Simulation et backtesting existants

- **6 modèles de robots** dans `server/botEngine.ts` : `PRUDENT` (RSI retour à la moyenne), `BALANCED` (EMA 20/50), `AGGRESSIVE` (momentum MACD), `TURTLE` (Donchian 20/10 + EMA 200 + stop suiveur), `GRID_DCA` (grille DCA 3 niveaux), `SENTINEL` (Bollinger + RSI en tendance longue). Chacun a ses paramètres et sa porte d'activation.
- `server/engines.ts` : `runChronologicalBacktest` sur les bougies Binance (90 bougies), 4 stratégies reconnues (`EMA_CROSS_20_50`, `RSI_MEAN_REVERSION`, `MACD_MOMENTUM`, sinon repli grille). Calcule équité, PnL, drawdown max, profit factor, win rate, espérance.
- `server/capitalSim.ts` : allocation virtuelle sur opportunités vérifiées, APR constant, intérêts au prorata, plafonds, réserve, stop loss. Aucun ordre réel.
- `server/capitalAgent.ts` : capital réel délégué, désactivé par défaut (`REAL_CAPITAL_ENABLED` + `REAL_TRADING_ENABLED`).
- **Limites du backtest actuel** :
  - 90 bougies seulement, soit environ 15 jours en 4 h ;
  - pas de partage entraînement / hors échantillon ;
  - pas de test Monte Carlo ni d'intervalle de confiance ;
  - pas de walk-forward ;
  - pas de détection de surapprentissage ;
  - pas de volatilité, Sortino, Calmar, turnover ni épisodes de drawdown ;
  - pas de comparaison statistique entre les 6 modèles ;
  - le repli synthétique (`isDemoFallback`) n'est pas refusé par un backtest.
- `server/trust.ts` et `server/engines.ts` sont couverts par les tests `tests/phase9_trust_check.ts`, `tests/phase11_bots_check.ts`, `tests/phase15_modeles_check.ts`.

### 3.4 Authentification, plans et administration

- Auth complète : inscription, connexion, MFA, e-mail, réinitialisation, sessions révocables, verrouillage des échecs.
- Plans `FREE`, `PRO`, `VIP` dans `server/plans.ts` avec quotas : connexions, robots, trading réel, portefeuilles, scans/jour, backtests/jour, news/jour, questions IA/jour. La simulation et les backtests sont déjà comptés.
- Back-office `/admin` : dashboard, utilisateurs, suspension, attribution de plans, abonnements, paiements, état des services, audit, gestion des admins. Accès refusé sans permission.
- Aucun agent IA n'existe aujourd'hui. L'assistant (`POST /api/v1/assistant/query`) est un appel LLM contextuel unique, sans outils, avec mode dégradé.

### 3.5 Écarts utiles pour la mission

| Besoin de la mission | État actuel | Écart |
| --- | --- | --- |
| Market Research Agent | indicateurs techniques, news, prix spot | pas d'analyse historique longue, pas de régime ni corrélation |
| Quantitative Analysis Agent | 6 modèles, backtest simple | pas de comparaison statistique ni walk-forward |
| Risk Management Agent | drawdown max, stop loss | pas de volatilité, pas de distribution de pertes, pas de stress |
| Model Validation Agent | porte d'activation par seuils | pas de hors échantillon, pas de surapprentissage, pas de qualité de données |
| Report Generation Agent | rapports de scan texte | pas de rapport analytique structuré |
| Multi-agents | aucun | tout est dans Express |

---

## 4. Cartographie de réutilisation

Décision : réutiliser des **modules de calcul** Python, pas l'agent Vibe, pas l'interface, pas les courtiers.

| Priorité | Composant Vibe | Emplacement | Fonction réelle | Dépendances | Modification nécessaire | Usage cible | Conflit |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `metrics.py` | `agent/backtest/metrics.py` | Sharpe, Sortino, Calmar, drawdown, profit factor | numpy, pandas | extraire en module autonome, accepter equity/trades | socle métriques communs | aucun |
| 2 | `validation.py` | `agent/backtest/validation.py` | Monte Carlo, bootstrap Sharpe, walk-forward diagnostique | numpy, pandas | supprimer l'accès disque (`run_dir`), entrées en mémoire | Validation Agent | aucun |
| 3 | `risk_xray.py`, `risk_xray_drawdowns.py`, `correlation.py` | `agent/backtest/` | épisodes de drawdown, corrélation, risque de portefeuille | numpy, pandas | isoler le calcul, supprimer l'écriture d'artefacts | Risk Agent | aucun |
| 4 | `regime.py` | `agent/backtest/regime.py` | détection de régime de marché | numpy, pandas | idem | Market Research | aucun |
| 5 | `factor_costs.py`, `constraints.py`, `benchmark.py` | `agent/backtest/` | coûts, contraintes, benchmark | numpy, pandas | idem | Quant Agent | aucun |
| 6 | `perpetual_risk.py` | `agent/backtest/perpetual_risk.py` | liquidation, marge croisée | numpy | optionnel, seulement si stratégies perp | Risk Agent | hors périmètre spot aujourd'hui |
| 7 | idées de rôles YAML | `agent/src/desk/roles/strategy_backtest.yaml`, `independent_review.yaml`, `portfolio_risk.yaml`, `factor_research.yaml` | méthodes et critères d'analyse | aucune (texte) | réécrire en prompts serveur et en contrôles déterministes | agents B, C, D, E | aucun |
| 8 | idées de contracts / handoffs / ledger | `agent/src/desk/contracts.py`, `handoffs.py`, `ledger.py` | structure des échanges d'agents | interne Vibe | réimplémenter en JSON simple côté Express | orchestrateur | aucun |
| 9 | idées de mémoire | `agent/src/memory/*` | notes, thèses, péremption | fichiers locaux | réimplémenter comme enregistrements `app_records` par `userId` | historique des analyses | aucun |

Non réutilisé :

- boucle agent et outils shell, exécution de code Python généré, `runner.py` dans son ensemble ;
- `live/`, `trading/connectors/`, `shadow_account/`, courtiers, mandats, kill switch ;
- interface `frontend/`, `desktop/`, serveur MCP, canaux Telegram/Discord ;
- `factors/zoo` (évite l'obligation Apache 2.0 et 478 facteurs hors besoin) ;
- papier trading SQLite (on garde le stockage PostgreSQL existant) ;
- chaîne LLM Vibe (on garde `server/aiProviders.ts`).

---

## 5. Architecture cible

```
USDT GROWTH AGENT
│
├── Frontend React 19 (existant)
│   └── Appelle uniquement Express
│
├── Backend Express / TypeScript (existant)
│   ├── Auth, utilisateurs, plans, paiements, admin
│   ├── Confidence Engine (trust.ts) — inchangé
│   ├── Simulation Engine (botEngine.ts, engines.ts, capitalSim.ts) — inchangé
│   ├── Orchestrateur d'agents (nouveau, serveur)
│   │   └── 5 agents : Market, Quant, Risk, Validation, Report
│   ├── Client Analytics (nouveau server/analyticsClient.ts)
│   │   ├── jeton partagé, délai max, disjoncteur, journal d'audit
│   │   └── appel HTTP interne uniquement
│   └── Stockage analyses dans app_records + audit_events
│
├── Service Python Analytics (nouveau, sans état)
│   ├── FastAPI minimal, aucune base, aucun accès utilisateur
│   ├── Endpoints /v1/backtest, /v1/validate, /v1/risk, /v1/market, /v1/report
│   └── Sous-ensemble Vibe (metrics, validation, risk_xray, regime, correlation)
│
├── Neon PostgreSQL (existant)
└── Upstash Redis (existant : débit et verrous)
```

Principes :

1. Le frontend ne parle jamais au service Python.
2. Le service Python ne connaît ni utilisateur, ni jeton d'auth, ni abonnement. Express vérifie le plan, les quotas et l'identité.
3. Le service Python reçoit les données en JSON. Il peut aussi recevoir un jeu de bougies déjà récupéré par Express (`fetchKlines`). Aucun secret d'exchange ne transite.
4. Le service Python n'a **aucun accès LLM**. Les textes sont produits par Express avec la chaîne existante, à partir de faits calculés. En cas d'échec LLM, un rapport déterministe est produit.
5. Pas de Python généré à la volée. Les stratégies analysées viennent d'un catalogue fixe existant.
6. Les résultats sont des enregistrements immuables liés à `userId`, avec version de schéma et empreinte SHA-256 des données d'entrée.
7. Le service expose `/health` et refuse toute requête sans `X-Analytics-Token`.

Options de communication évaluées :

| Option | Verdict |
| --- | --- |
| REST JSON interne | retenue pour la phase 1 |
| Files de tâches asynchrones | plus tard si les calculs dépassent le délai HTTP ; Upstash Redis n'est pas une file, il faudrait un worker dédié |
| MCP | non retenu : surface d'outils inutile ici, risque d'injection et permissions |
| Échange de fichiers | non retenu : Render n'a pas de disque persistant partagé |

---

## 6. Nouveaux agents et responsabilités

Les agents sont des fonctions d'orchestration dans Express. Ils ne tournent pas en autonome et n'écrivent jamais dans `trust.ts`.

| Agent | Entrées | Appels | Sortie | Interdits |
| --- | --- | --- | --- | --- |
| Market Research Agent | bougies OHLCV, source, timeframe | Python `/v1/market` (régime, volatilité, corrélations, tendance) ; news existantes | faits structurés + synthèse LLM sourcée | inventer une données manquante |
| Quantitative Analysis Agent | catalogue des 6 modèles, résultats des backtests existants | Python `/v1/backtest` et `/v1/validate` pour métriques communes | tableau comparatif des 6 modèles, classement, écarts | modifier les modèles ou leurs règles |
| Risk Management Agent | courbe d'équité, trades, allocations | Python `/v1/risk` | volatilité, drawdowns détaillés, pires pertes, stress simple, note de risque | ordres réels, levier, liquidation |
| Model Validation Agent | courbe, trades, paramètres, drapeaux de qualité | Python `/v1/validate` | drapeaux : données incomplètes, repli synthétique, surapprentissage suspecté, fenêtres incohérentes | changer un seuil métier |
| Report Generation Agent | sorties des 4 agents | assemblage déterministe + LLM existant si disponible | JSON structuré + Markdown ; version lisible | décider d'un verdict de confiance |

---

## 7. Contrats API et formats de données

### 7.1 Service Python (interne)

En-tête obligatoire : `X-Analytics-Token`. Content-Type JSON. Taille max d'entrée à borner (par exemple 2 Mo, 5 000 bougies).

| Endpoint | Requête (résumé) | Réponse (résumé) |
| --- | --- | --- |
| `GET /health` | — | `{status, version, modules}` |
| `POST /v1/backtest` | `{schemaVersion, candles[{timestampUtc,open,high,low,close,volume}], decisions/trades[{entryUtc,exitUtc,entryPrice,exitPrice,size,pnl}], initialCapitalUsdt, feePct, slippagePct, strategy{id,params}}` | `{schemaVersion, engineVersion, dataHash, metrics{netPnlPct,maxDrawdownPct,volatilityPct,sharpe,sortino,calmar,profitFactor,winRatePct,tradesCount,expectancyUsdt}, equityCurve, warnings[], isSimulationOnly:true}` |
| `POST /v1/validate` | `{schemaVersion, equityCurve[{timestampUtc,equity}], trades, initialCapitalUsdt, validation{nWindows, nSimulations, seed, inSamplePct}, dataQuality{source,isSynthetic,gaps,duplicates,nonPositivePrices}}` | `{monteCarlo{pValueSharpe,pValueMaxDrawdown}, bootstrap{ciLower,ciUpper}, walkForward{windows[],consistent}, overfitRisk, flags[], warnings[], reproducible:true}` |
| `POST /v1/risk` | `{schemaVersion, equityCurve, trades, allocations[{symbol,weightPct}], returns?}` | `{volatilityPct, drawdowns[{peakUtc,troughUtc,recoveryUtc,depthPct,durationBars}], worstTrades, stressScenarios[], concentration[], correlationAvailable}` |
| `POST /v1/market` | `{schemaVersion, symbol, timeframe, candles[], benchmark?}` | `{returns{periodPct,annualizedPct}, volatilityPct, regime, trend, correlations, anomalies[], dataQuality{...}}` |
| `POST /v1/report` | sorties normalisées des agents | `{reportId, markdown, sections[], factsOnly:true}` |

Règles de contrat :

- Toute réponse contient `schemaVersion`, `engineVersion`, `computedAtUtc`.
- Codes d'erreur normalisés : `VALIDATION_ERROR` (422), `UNAUTHORIZED` (401), `PAYLOAD_TOO_LARGE` (413), `INTERNAL_ERROR` (500).
- Aucune trace de pile, aucun secret dans les réponses.
- Timestamps UTC ISO 8601. Montants en USDT. Pourcentages en points (par exemple `12.5` pour 12,5 %).
- Toute réponse est accompagnée de `isSimulationOnly: true`.

### 7.2 Endpoints Express (publics authentifiés)

| Endpoint | Plan minimum | Rôle |
| --- | --- | --- |
| `POST /api/v1/analytics/backtests/validate` | Free (quota) | valider un backtest existant |
| `GET /api/v1/analytics/runs` | Free (ses propres runs) | historique |
| `GET /api/v1/analytics/runs/:id` | Free (propriétaire) | détail |
| `POST /api/v1/analytics/market-research` | Pro / VIP | analyse de marché |
| `POST /api/v1/analytics/model-comparison` | Pro / VIP | comparer les 6 modèles |
| `POST /api/v1/analytics/reports` | Pro / VIP | rapport complet |
| `GET /api/v1/analytics/reports/:id` | propriétaire | rapport |
| `GET /api/admin/analytics/runs` | `audit.view` ou permission analytics | lecture seule back-office |

Chaque création consomme un quota journalier par plan. Le compteur réutilise le mécanisme `usageCounters` existant. Le quota précis est une décision à valider.

---

## 8. Confidence Engine : garde-fous

1. `server/trust.ts` n'est pas modifié pendant l'intégration. Les 22 règles, les 5 verdicts et les 2 scores restent identiques.
2. Les résultats analytiques sont stockés dans un espace séparé (`analyticsRuns`), pas dans `Opportunity.verification`.
3. Aucun agent ne peut écrire dans le verdict, les seuils ou les pondérations.
4. Le premier lien autorisé est **documentaire** : un rapport analytique peut être attaché à une opportunité ou à un modèle et affiché à côté. Il ne contribue pas au calcul.
5. Toute contribution future d'une analyse à une règle existante exigerait : une règle inchangée, une source de preuve acceptée, une version de score, et votre accord préalable.
6. Les analyses portent sur des stratégies ; le moteur juge des opportunités. Un lien automatique serait sémantiquement faux.

---

## 9. Sécurité et restrictions

| Risque | Mesure |
| --- | --- |
| Ordre réel ou accès courtier | aucun module `live`, `trading/connectors`, `shadow_account` importé ; pas de clé d'exchange dans le service Python |
| Conservation de clés privées | hors périmètre ; aucun module custody copié |
| Exécution de code non fiable | aucune stratégie Python générée ; catalogue fixe ; le runner Vibe n'est pas utilisé |
| Outils MCP | MCP non déployé, non exposé aux agents |
| Injection de prompt | news et textes externes traités comme données ; pas d'outils attachés au LLM ; sortie LLM jamais exécutée ni utilisée pour fixer un seuil |
| Accès base de données | le service Python n'a pas d'identifiant base ; Express seul lit et écrit |
| Secrets | jeton `ANALYTICS_SERVICE_TOKEN` côté serveur seulement ; jamais dans le frontend, les logs ou les réponses |
| Isolation utilisateur | chaque enregistrement porte `userId` ; lecture filtrée par propriétaire ; admin en lecture seule ; aucune jointure de type IDOR |
| Exposition du service | service non lié au frontend ; idéalement réseau privé Render ; sinon jeton obligatoire et pare-feu |
| Déni de service | limites de taille, de bougies, de simulations et de temps ; disjoncteur Express ; quotas par plan |
| Chaîne d'approvisionnement | dépendances Python minimales, versions épinglées, audit à faire avant mise en production |
| Biais de résultats | drapeau `isSynthetic` ; une série synthétique produit un rapport mais avec `dataQuality` invalide |

Interdictions reprises dans le code et la doc : aucun ordre réel, aucun accès à un compte de courtage, aucune signature de transaction, aucun contournement des autorisations Express.

---

## 10. Plan d'intégration progressif

État initial : branche `main`, commit `6969175`. Les deux fichiers du dossier investisseurs restent non suivis et ne sont jamais ajoutés.

| Étape | Contenu | Tests de sortie |
| --- | --- | --- |
| 0 | Validation de cet audit par vous | aucune modification |
| 1 | Branche `feat/phase25-analytics`, documentation des contrats | `git status`, revue |
| 2 | Service Python isolé dans `analytics/` : FastAPI minimal, code Vibe sélectionné avec `LICENSE` et `NOTICE`, tests pytest sur jeux de données de référence | tests Python unitaires et de non-régression |
| 3 | Client Express `server/analyticsClient.ts` : URL, jeton, délais, disjoncteur, mode désactivé | `tsc --noEmit` |
| 4 | Contrats de stockage `analyticsRuns` dans `server/store.ts` + audit | tests unitaires |
| 5 | Routes Express avec auth, quotas et propriété | tests d'API et IDOR |
| 6 | Agent Validation sur les backtests existants (le plus sûr, aucune nouvelle logique de stratégie) | tests de non-régression phase9, phase11, phase15 |
| 7 | Agents Risk et Quant (métriques communes aux 6 modèles, rapport comparatif) | tests unitaires + e2e |
| 8 | Agent Market Research et rapport complet ; branchement LLM existante | tests e2e, mode dégradé |
| 9 | Interface dashboard et vues back-office en lecture seule | build, `tsc`, `npm run build`, vérification visuelle par vous |
| 10 | Déploiement : service Render + variables, drapeau activé étape par étape | vérification `/health`, `/healthz`, endpoints, logs |

Tests de non-régression obligatoires à chaque étape :

- `npm run test:phase9` : 22 règles, 5 verdicts, 2 scores.
- `npm run test:phase11` et `npm run test:phase15` : 6 modèles de robots.
- `npm run test:phase10` : simulation de capital.
- `npm run test:phase24` : console admin.
- `npm run lint` (`tsc --noEmit`).
- `npm run build`.

Déploiement :

- Nouvelles variables : `ANALYTICS_ENABLED` (`false` par défaut), `ANALYTICS_SERVICE_URL`, `ANALYTICS_SERVICE_TOKEN`, `ANALYTICS_TIMEOUT_MS`.
- Service Python séparé. Le service web gratuit Render risque d'être trop limité en mémoire pour Python + pandas. Option recommandée : service dédié ou conteneur privé. À défaut, le service Python reste désactivé ou limité.
- Retour arrière : repasser `ANALYTICS_ENABLED=false`, retirer les routes des menus. Aucune migration destructive : les enregistrements `analyticsRuns` sont ignorés.
- Ne jamais mettre le jeton dans le dépôt ni dans les logs.

---

## 11. Tableau comparatif

Les colonnes « Après intégration » décrivent la **cible**. Rien n'est encore mesuré.

| Fonctionnalité | Avant intégration | Après intégration (cible) |
| --- | --- | --- |
| Analyse quantitative | 6 modèles, backtest sur 90 bougies, métriques simples | métriques communes, comparaison statistique des 6 modèles, analyse de régime |
| Backtesting | 90 bougies, aucune séparation hors échantillon | validation Monte Carlo, bootstrap Sharpe, walk-forward diagnostique |
| Gestion des risques | drawdown max, stop loss | épisodes de drawdown détaillés, volatilité, stress, concentration |
| Validation des modèles | porte d'activation par seuils | drapeaux qualité des données, risque de surapprentissage, cohérence des fenêtres |
| Agents IA | 1 assistant contextuel sans outils | orchestrateur serveur à 5 rôles, appels calculatoires Python, LLM existant pour le texte |
| Génération de rapports | résumés de scan en texte | rapports JSON + Markdown structurés, liens vers preuves |
| Simulation | capital virtuel APR, robots papier | conservée telle quelle ; analyses ajoutées autour |

---

## 12. Points non vérifiés et décisions demandées

Non vérifiés :

- aucune installation ni exécution de Vibe-Trading ; pas de test Python Vibe ;
- pas de `pip-audit` sur les dépendances Python Vibe ;
- pas de test de charge ni de mesure mémoire du futur service Python ;
- pas de vérification visuelle d'écran ;
- le service Python sur Render gratuit n'a pas été testé.

Décisions demandées avant l'étape 1 :

1. Validez-vous l'approche « sous-ensemble Python minimal sans LLM ni exécution de code » ?

2. Validez-vous que le Confidence Engine reste strictement inchangé, avec les résultats analytiques stockés à part et affichés à côté ?

3. Validez-vous les quotas par plan et les rôles autorisés (`Free` : validation de backtest ; `Pro/VIP` : recherche de marché, comparaison, rapports) ou préférez-vous d'autres bornes ?

4. Validez-vous de garder le service Python désactivé par défaut (`ANALYTICS_ENABLED=false`) et de prévoir un service Render séparé en plan adapté ?
