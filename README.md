# Growth Agent for USDT

Plateforme personnelle d'intelligence des opportunités crypto, d'analyse de marché et de
suivi du capital **non dépositaire**.

- **Front** : React 19 + Vite 8 + Tailwind 4, PWA (`vite-plugin-pwa`), 5 langues (`src/lib/i18n.ts`).
- **API** : Express 4 dans `server.ts` (~8 200 lignes), modules dans `server/`.
- **Stockage** : PostgreSQL (Neon) via `server/db.ts`, cache mémoire du processus et écritures
  par lots ; sans `DATABASE_URL`, le serveur démarre en mode mémoire volatile (développement).
- **IA** : chaîne Gemini → Groq → NVIDIA → OpenRouter → Mistral → Cohere via `server/aiProviders.ts`,
  avec synthèse locale déterministe si aucun fournisseur n'est joignable.
- **Analytique** : service Python sans état dans `analytics/` (phase 25), appelé uniquement par Express.
- **E-mail** : Resend ou Brevo, tous deux en API HTTPS (`server/mailer.ts`).

La feuille de route complète jusqu'au déploiement est dans [`ROADMAP.md`](./ROADMAP.md).

## Prérequis

- Node.js **22 LTS** ou plus récent (développé sous Node 25)
- npm 10+

## Installation

```bash
npm ci            # ou npm install si package-lock.json est absent
cp .env.example .env
```

> **Windows** — si l'installation s'arrête sur `node install.js` dans `node_modules/esbuild`
> (code `0xC0000142`), relancer avec `npm ci --ignore-scripts`. Le binaire esbuild provient du
> paquet optionnel `@esbuild/win32-x64`, le postinstall n'est pas nécessaire ; c'est la
> commande utilisée par la CI et par le build de ce dépôt.

Renseigner ensuite `.env` :

| Variable | Requis | Rôle |
| --- | --- | --- |
| `SESSION_SECRET` | oui en prod | signature des sessions ; démarrage refusé si absent |
| `ENVELOPE_MASTER_KEY` | oui en prod | chiffrement des clés API exchange ; doit différer de `SESSION_SECRET` |
| `GEMINI_API_KEY` | selon usage | appels Gemini |
| `RESEND_API_KEY` ou `BREVO_API_KEY` | pour l'e-mail | vérification d'adresse, reset |
| `EMAIL_FROM` | pour l'e-mail | expéditeur affiché |
| `TELEGRAM_BOT_TOKEN` | pour Telegram | alertes et message de test (sans lui : 503) |
| `INGEST_SECRET` | import d'opportunités | en-tête `x-ingest-secret` (défaut : `SCAN_TRIGGER_SECRET`) |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | facultatif | assistant IA (fournisseur principal) |
| `GROQ_API_KEY` / `GROQ_MODEL` | facultatif | secours IA (API OpenAI-compatible Groq) |
| `NVIDIA_API_KEY` / `NVIDIA_MODEL` | facultatif | secours IA (API OpenAI-compatible NVIDIA) |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | facultatif | secours IA (compte gratuit : modèle `:free`) |
| `MISTRAL_API_KEY` / `MISTRAL_MODEL` | facultatif | secours IA (budget API requis) |
| `COHERE_API_KEY` / `COHERE_MODEL` | facultatif | secours IA (essai gratuit Cohere) |
| `AI_PROVIDER_ORDER` | facultatif | ordre d'essai (défaut `gemini,groq,nvidia,openrouter,mistral,cohere`) |
| `NEWSDATA_API_KEY` / `APITUBE_API_KEY` / `CURRENTS_API_KEY` / `THENEWSAPI_API_KEY` / `NEWSAPI_KEY` / `FINNHUB_API_KEY` | facultatif | veille crypto (`GET /api/v1/news` et contexte de l'assistant), chaîne de secours |
| `NEWS_PROVIDER_ORDER` | facultatif | ordre d'essai des fournisseurs de news (défaut `newsdata,apitube,currents,thenews,newsapi,finnhub`) |
| `MARKET_DATA_DISABLED` | facultatif | `true` force le repli synthétique des bougies |
| `SCAN_TRIGGER_SECRET` | pour les scans planifiés | secret partagé de `POST /api/v1/internal/run-scheduled-scans` |
| `REAL_TRADING_ENABLED` | non | `true` active les ordres réels : manuels et robots automatiques autorisés par un mandat auto (désactivé par défaut) |
| `REAL_MAX_ORDER_USDT` / `REAL_MAX_DAILY_USDT` | non | plafonds serveur par ordre (défaut 100) et par jour (défaut 500) ; bornés par le plan (Pro 50/200, VIP 100/500) |
| `REAL_MAX_ORDERS_PER_DAY` / `REAL_MANDATE_HOURS` | non | ordres réels max par jour (défaut 10, bornés par le plan) et durée du mandat (défaut 8 h) |
| `APP_URL` | oui | URL publique (liens d'e-mail, canonical) |
| `DATABASE_URL` | oui en prod | PostgreSQL (Neon) ; sans elle, mode mémoire volatile |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | recommandé | rate limiting distribué ; sinon compteur mémoire local |
| `DATABASE_POOL_MAX` | non | défaut `5` |
| `ADMIN_BOOTSTRAP_EMAIL` / `ADMIN_BOOTSTRAP_PASSWORD` | au premier démarrage | création unique du premier super administrateur de `/admin` (aucun compte par défaut ; mot de passe 12 caractères min.) |
| `PORT` | non | défaut `3000` |
| `SUBSCRIPTION_PRICE_USD` / `SUBSCRIPTION_PRICE_VIP_USD` / `SUBSCRIPTION_DAYS` | non | prix des plans Pro (défaut 19 USD) et VIP (défaut 59 USD), durée d'une période (défaut 30 jours) |
| `NOWPAYMENTS_API_KEY` | pour les paiements | clé API NOWPayments (création des factures) |
| `NOWPAYMENTS_IPN_SECRET` | pour les paiements | secret de signature des notifications IPN NOWPayments |
| `NOWPAYMENTS_PAY_CURRENCY` | non | crypto imposée (ex. `usdttrc20`) ; vide = choix par le client |
| `NOWPAYMENTS_API_URL` | non | défaut `https://api.nowpayments.io/v1` |

Génération d'un secret (une valeur différente par variable) :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Avec `NODE_ENV=production`, le serveur **refuse de démarrer** si `SESSION_SECRET` ou
`ENVELOPE_MASTER_KEY` est absent, fait moins de 32 octets, vaut une valeur d'exemple,
ou est identique à l'autre clé. Le message d'erreur liste les variables fautives.
En développement, des clés éphémères sont générées et un avertissement explicite
rappelé au démarrage.

## Commandes

| Commande | Effet |
| --- | --- |
| `npm run dev` | serveur Express + Middleware Vite (HMR) |
| `npm run build` | build du SPA dans `dist/`, avec assets PWA et copie de `src/assets` |
| `npm start` | serveur Express en mode production (sert `dist/`) |
| `npm run lint` | `tsc --noEmit` |
| `npm run test:idor` | contrôle des accès horizontaux entre deux comptes — **exige un serveur lancé** |
| `npm run test:qa` | audit E2E / SEO / WCAG — **exige `dist/` et un serveur déjà lancé** |
| `npm run test:phase3` | 30 contrôles : bougies réelles, ingestion sourcée, double confirmation e-mail, assistant sans clé, sync CCXT — **exige un serveur lancé sans fournisseur e-mail ni clé Gemini** |
| `npm run test:i18n` | parité des cinq langues et sens d'écriture (aucun serveur requis) |
| `npm run test:load` | charge légère : 50 requêtes simultanées, p95 et limiteur de débit — **exige un serveur lancé** |
| `npm run test:phase9` | confiance et preuves : règles, scores, vérité sociale, validation des faits (aucun serveur requis) |
| `npm run test:phase9:e2e` | recette de bout en bout de la phase 9 — **exige un serveur local lancé** et `INGEST_SECRET` |
| `npm run test:phase10` | simulation de capital : plan, répartition, projection, intérêts, garde-fous (aucun serveur requis) |
| `npm run test:phase10:e2e` | recette de bout en bout de la phase 10 — **exige un serveur local lancé** et `SCAN_TRIGGER_SECRET` |
| `npm run test:phase11` | robots simulés : modèles, signaux, backtest, porte, tick papier, limites, arrêt d'urgence (aucun serveur requis) |
| `npm run test:phase11:e2e` | recette de bout en bout de la phase 11 sur bougies réelles — **exige un serveur local lancé**, `SCAN_TRIGGER_SECRET` et Internet |
| `npm run test:phase12` | passage au réel : défauts sûrs, plafonds, garde-fous, exécution CCXT avec client simulé (aucun serveur requis, aucun ordre réel) |
| `npm run test:phase12:e2e` | recette de bout en bout de la phase 12 — **exige un serveur local lancé** avec `REAL_TRADING_ENABLED=true` (aucun ordre réel envoyé) |
| `npm run test:phase13` | fiabilisation : frais versionnés, vérification on-chain EVM/XRP/Solana simulée (aucun serveur requis) |
| `npm run test:phase13:e2e` | recette de bout en bout de la phase 13 : allowlist, dépôt réel vérifié, compensations, réconciliation — **exige un serveur local lancé** et un nœud RPC simulé (voir `docs/PHASE13-FIABILISATION.md`) |
| `npm run test:phase14` | robots réels automatiques : mandat auto, plafonds, achat/vente réels avec client exchange simulé, clôture, clé refusée (aucun serveur requis, aucun ordre réel) |
| `npm run test:phase14:e2e` | recette de bout en bout de la phase 14 : refus avant connexion, mandat auto et robots réels — **exige un serveur local lancé** avec `REAL_TRADING_ENABLED=true` (aucun ordre réel envoyé) |
| `npm run test:phase15` | nouveaux modèles Tortue, Grille et Sentinelle : signaux, stop suiveur, grille DCA, backtests, auto-réel simulé (aucun serveur requis, aucun ordre réel) |
| `npm run test:phase15:e2e` | recette de bout en bout des nouveaux modèles sur bougies réelles — **exige un serveur local lancé** et Internet |
| `npm run rank:bots` | classement des 6 modèles sur bougies réelles Binance (5 marchés, 4 h et 1 j) — Internet requis |
| `npm run test:phase16` | rotation de l'enveloppe à double clé (`ENVELOPE_MASTER_KEY_PREVIOUS`), re-chiffrement, audit (aucun serveur requis) |
| `npm run test:phase16:e2e` | recette HTTP du wallet en garde interne (étape 1 sans blockchain) — **exige un serveur local lancé** avec `CUSTODY_WALLET_ENABLED=true` et `SCAN_TRIGGER_SECRET` (voir `docs/PHASE16-CUSTODY.md`) |
| `npm run test:phase17` | wallet en garde EVM : clé chiffrée, adresse, RLP, calldata ERC-20, signature EIP-1559, envoi et dépôts via RPC simulé (aucun serveur requis) |
| `npm run test:phase17:e2e` | recette HTTP du wallet en garde EVM (étape 2, clés privées + on-chain) — **exige un serveur local lancé** avec `CUSTODY_WALLET_ENABLED=true`, `CUSTODY_EVM_ENABLED=true` et `SCAN_TRIGGER_SECRET` (voir `docs/PHASE17-CUSTODY-EVM.md`) |
| `npm run test:phase23` | capital réel délégué : drapeaux, préférences, validité dynamique, répartition, sorties, valorisation, ingestion de route réelle (aucun serveur requis, aucun ordre réel) |
| `npm run secrets:scan` | scan gitleaks du dépôt (`.gitleaks.toml`) ; `npm run secrets:staged` pour les fichiers indexés |

```bash
npm run build
npm start &          # ou npm run dev
npm run test:qa
```

Les suites de recette sont décrites dans [`docs/PHASE7-RECETTE.md`](./docs/PHASE7-RECETTE.md) :
QA de bout en bout (20/20), accès horizontaux (14/14), traductions (18/18), charge
(12/12). La CI les rejoue à chaque push sur un serveur en mémoire.

## Console d'administration (phase 24)

Back-office privé dans le même dépôt : page `/admin` (entrée Vite `admin.html`) et API
`/api/admin/*`. Il est invisible pour les clients : aucun lien dans l'application, page
`noindex` avec en-tête `X-Robots-Tag`, `robots.txt` et service worker client sans admin.
Les autorisations sont vérifiées côté serveur pour chaque route. Aucun rôle ne peut
déplacer des fonds ni activer le trading réel.

- **Premier accès** : définir `ADMIN_BOOTSTRAP_EMAIL` et `ADMIN_BOOTSTRAP_PASSWORD`
  (12 caractères minimum) puis démarrer le serveur. Aucun identifiant par défaut.
- **Rôles** : Super administrateur, Business, Support, Technique, Auditeur.
- **Sections** : tableau de bord, utilisateurs (suspension, accès offerts), abonnements
  (MRR distinct des encaissements), paiements, état des services, journal, paramètres.
- **Tests** : `npm run test:phase24` (unitaire) et `npm run test:phase24:e2e`
  (serveur local, voir [`docs/PHASE24-BACKOFFICE.md`](./docs/PHASE24-BACKOFFICE.md)).

## Persistance

Les données vivent dans PostgreSQL (Neon). Le serveur charge l'état en mémoire au
démarrage, sert les requêtes depuis ce cache, puis persiste les changements par lots
(150 ms de regroupement) dans une transaction : table `app_records` pour les entités,
table `audit_events` pour le journal d'audit (append-only, indexé par utilisateur).

Le schéma est appliqué automatiquement au démarrage depuis [`db/schema.sql`](./db/schema.sql)
(script idempotent, versionné dans `schema_migrations`). Les données de démonstration
sont insérées à la première initialisation d'une base vide.

Limite assumée de cette étape : le cache est par processus. Une seule instance serveur
à la fois ; le passage multi-instances (lecture/écriture par requête) fera l'objet d'une
étape ultérieure. Sans `DATABASE_URL`, le serveur démarre en mode mémoire et le signale.

## Authentification

**Sessions** — le client reçoit un jeton opaque de 256 bits (aucune donnée lisible, aucune
signature stateless). La table `sessions` conserve seulement l'empreinte HMAC du jeton et
une date d'expiration (7 jours). Conséquence : supprimer la ligne révoque réellement le
jeton, et `tokenHash` n'est jamais renvoyé par l'API.

**Mot de passe** — 10 caractères minimum, refus des mots de passe courants et des mots de
passe contenant l'adresse e-mail (`server/authPolicy.ts`). La règle s'applique à
l'inscription, au changement et à la réinitialisation. Hachage scrypt N=2¹⁵, r=8, p=1,
64 octets, avec un format versionné (`scrypt$N$r$p$salt$hash`) : les paramètres peuvent
évoluer sans invalider les comptes existants, et l'ancien format reste accepté.

**Second facteur** — TOTP avec fenêtre ±1 pas, anti-rejeu partagé via Upstash (un code
ne peut pas resservir, même sur une autre instance) et 10 codes de secours à usage
unique affichés une seule fois. Désactiver la MFA exige le mot de passe.

**Vérification d'e-mail** — connecter, tester, synchroniser ou supprimer un exchange
exige une adresse confirmée (`code: EMAIL_NOT_VERIFIED`). La liste des exchanges reste
lisible.

**Révocation** — `POST /auth/sessions/revoke-all` ferme toutes les autres sessions et
conserve la session courante ; un bouton « Déconnecter tous les autres appareils » est
présent dans les réglages.

**Verrouillage progressif** — 5 échecs consécutifs sur un compte bloquent la connexion
15 minutes, compteur stocké dans Upstash sous l'empreinte de l'e-mail (pas d'adresse en
clair). Le verrou s'applique aussi aux adresses inexistantes, donc il ne révèle pas
l'existence d'un compte ; une connexion réussie remet le compteur à zéro.

## Scans et alertes

Le scan (`POST /api/v1/reports/run-scan`) et le scan planifié
(`POST /api/v1/internal/run-scheduled-scans`) passent par le même moteur
(`server/scanner.ts`) : il applique le moteur d'éligibilité aux opportunités réelles et
produit un rapport à partir de ces résultats, sans durée ni source inventée.

La route interne s'authentifie par l'en-tête `x-scan-secret` (variable
`SCAN_TRIGGER_SECRET`, 16 caractères minimum), hors session utilisateur, et prend un verrou
Upstash pour éviter deux exécutions concurrentes. Sans secret configuré elle répond `503`.

Les alertes Telegram utilisent le champ `chat_id` enregistré dans les réglages ; il est
chiffré comme les identifiants exchange et jamais renvoyé en clair. Un échec d'envoi est
journalisé mais ne fait pas échouer le scan.

### Créer le bot Telegram (10 minutes)

1. Dans Telegram, ouvrir une conversation avec **@BotFather** (compte officiel, coche bleue).
2. Envoyer `/newbot`. BotFather demande successivement :
   - **un nom d'affichage** : libre, par exemple `USDT Growth Agent` ;
   - **un identifiant unique** terminé par `bot` : par exemple `usdt_growth_agent_bot`.
     S'il est déjà pris, BotFather redemande — ajouter un suffixe.
3. BotFather répond avec une ligne du type
   `Use this token to access the HTTP API: 123456789:AAH...` :
   c'est le **`TELEGRAM_BOT_TOKEN`**. À coller dans `.env` (et dans les variables
   d'environnement Render), jamais dans le code ni dans un commit.
4. Ouvrir un salon avec le bot et lui envoyer `/start` : un bot ne peut pas écrire le
   premier à un utilisateur qui ne l'a jamais contacté.
5. Récupérer le **`chat_id`** :
   - ouvrir `https://api.telegram.org/bot<TOKEN>/getUpdates` dans un navigateur ;
   - dans la réponse JSON, lire `result[0].message.chat.id` (un nombre, négatif pour un
     groupe ou un canal).
   - en ligne de commande :
     `curl -s "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getUpdates" | grep -o '"chat":{[^}]*' | head`
6. Coller ce nombre dans **Réglages → Alertes Telegram → chat_id**, puis cliquer
   « Enregistrer et tester » : le serveur envoie un message réel et renvoie l'erreur
   Telegram telle quelle en cas d'échec.

Format du `chat_id` accepté : `123456789` (utilisateur), `-1001234567890` (groupe ou canal,
le bot doit être membre et administrateur pour un canal).

Sans `TELEGRAM_BOT_TOKEN`, la route `/api/v1/settings/telegram/test` répond `503` : c'est
le comportement attendu, pas une panne.

Le bot de ce projet existe déjà : **@usdt_growth_bot** (nom affiché « USDT Growth Agent »),
identifiant `9085364810`. Seul le jeton doit être fourni au serveur, via
`TELEGRAM_BOT_TOKEN` ; il n'est jamais écrit dans le code.

Les comptes DEMO ne peuvent pas configurer Telegram : les routes `/api/v1/settings/telegram`
et `/api/v1/settings/telegram/test` répondent `400` (`Action indisponible en mode DEMO.`).
Un compte de démonstration se crée sans mot de passe ; sans cette règle, n'importe quel
visiteur pourrait faire envoyer des messages par le bot réel.

## Synchronisation exchange et données de marché

- **Soldes exchange** : `POST /api/v1/exchanges/:id/sync` appelle CCXT en lecture seule
  (`fetchBalance`) avec un timeout de 8 s, le rate limiting CCXT et un circuit breaker local
  (3 échecs consécutifs → suspension 5 minutes). Les identifiants sont déchiffrés juste
  avant l'appel et jamais journalisés ; les messages d'erreur sont nettoyés. Une clé refusée
  par la plateforme passe la connexion en `REVOKED`. Les connexions de démonstration
  conservent le comportement simulé.
- **Bougies** : `server/marketData.ts` lit les klines publiques Binance (aucune clé, cache
  60 s). En cas d'échec réseau ou de blocage régional, le générateur synthétique prend le
  relais et l'UI l'indique (`isDemoFallback`, source « Synthétique (repli) »).
  `MARKET_DATA_DISABLED=true` force ce repli.
- **Ingestion d'opportunités** : `POST /api/v1/internal/ingest-opportunities` avec l'en-tête
  `x-ingest-secret` (`INGEST_SECRET`, à défaut `SCAN_TRIGGER_SECRET`) et un corps
  `{ "opportunities": [ … ] }`. Chaque entrée exige une preuve (`sourceName`, `officialUrl`
  en https, `capturedAtUtc`, `excerpt`) ; le net est recalculé serveur ; 50 entrées maximum.
  Les entrées importées ne sont jamais marquées DEMO. Les rejets sont détaillés par index.

## Changement d'adresse e-mail

Deux codes distincts sont envoyés, l'un à l'adresse actuelle, l'autre à la nouvelle.
`POST /api/v1/auth/email/change-confirm` exige les deux (5 tentatives, 30 minutes), puis
met à jour l'adresse, révoque les autres sessions et journalise l'opération.

## Assistant IA

`/api/v1/assistant/query` interroge les fournisseurs IA dans l'ordre défini par
`AI_PROVIDER_ORDER` (défaut : Gemini, puis Groq, puis NVIDIA, puis OpenRouter, puis
Mistral, puis Cohere) en leur
fournissant uniquement les données persistées. Si un fournisseur échoue (délai
maximal `AI_PROVIDER_TIMEOUT_MS`, HTTP 429/5xx, clé refusée), le suivant est
essayé et le fournisseur en échec est mis en veille `AI_PROVIDER_COOLDOWN_SEC`
(60 s ; 5 min pour une erreur d'authentification ou de facturation).
Sans fournisseur joignable, la route répond `200` avec une synthèse locale
déterministe (`model: "local-rules"`, `degraded: true`) au lieu d'une erreur :
le produit reste utilisable hors ligne. Les clés absentes ou les échecs sont
visibles dans `GET /api/v1/security/readiness` (`assistantConfigured`,
`aiProviders`) sans aucune valeur secrète.

## Vérification de l'environnement

- `GET /healthz` — le processus répond (sonde de vie Render).
- `GET /readyz` — PostgreSQL et Upstash réellement joignables ; `503` sinon (sonde de
  disponibilité).
- `GET /api/v1/security/readiness` (authentifié) — secrets persistants, fournisseur
  d'e-mail, drivers de stockage et de rate limiting.
- `GET /metrics` — métriques JSON (en-tête `x-metrics-token: $METRICS_TOKEN`, `503`
  si le jeton n'est pas configuré).

## Observabilité (phase 6)

**Journaux.** Une ligne JSON par requête sur la sortie standard :

```json
{"ts":"2026-12-12T20:00:00.000Z","level":"info","event":"http_request","requestId":"a1d0fd95-...","method":"GET","route":"/api/v1/reports","status":200,"durationMs":14,"user":"3f9a1c02b7de"}
```

`requestId` est repris dans l'en-tête `X-Request-Id` (ou fourni par l'appelant),
`user` est un pseudonyme de 12 caractères, et tout passe par `redactForLog` :
ni e-mail, ni jeton, ni clé API en clair.

**Métriques** (`GET /metrics`) : total de requêtes, répartition 2xx/3xx/4xx/5xx,
taux d'erreur, latence p50/p95/p99, requêtes lentes, 25 routes les plus
sollicitées, échecs de scan, compteurs d'alertes, et état de la file sortante par
fournisseur.

**Alertes.** Une erreur 5xx écrit une ligne `ops_alert`. Si
`OPS_TELEGRAM_CHAT_ID` est configuré, un message Telegram part, au plus un toutes
les 5 minutes. Sans destinataire, l'alerte reste dans les journaux et le compteur
`opsAlerts.suppressed` l'indique.

**Filet de sécurité.** Toute erreur passée à `next(err)` sort en `500` JSON avec
son `requestId`. Les promesses rejetées et les exceptions non rattrapées sont
journalisées.

**Panne simulée.** `POST /api/v1/internal/diagnostics/fault` (en-tête
`x-scan-secret`) renvoie toujours `500` : elle sert à répéter l'exercice du
runbook. Les procédures d'incident sont dans [`docs/RUNBOOK.md`](./docs/RUNBOOK.md).

```bash
npm run test:phase6   # 39 contrôles, démarre son propre serveur
```

## Déploiement

Render (Express + SPA) + Neon + Upstash + Brevo, avec un Worker Cloudflare pour
les scans planifiés. Tout tient dans les offres gratuites.

- [`render.yaml`](./render.yaml) : blueprint Render, variables listées.
- [`deploy/cloudflare-cron/`](./deploy/cloudflare-cron/) : Worker du cron horaire et son contrôle (`npm run test:cron`).
- [`docs/DEPLOIEMENT.md`](./docs/DEPLOIEMENT.md) : procédure pas à pas, de la génération des secrets au domaine.
- [`docs/DOMAINE.md`](./docs/DOMAINE.md) : kit d'intégration du domaine (reporté à l'achat) et script `npm run domain:preflight -- https://<url>` (14 contrôles).
- [`docs/PAIEMENTS-RECETTE.md`](./docs/PAIEMENTS-RECETTE.md) : recette du premier paiement Pro/VIP, rapprochement admin et tests terrain, avec `npm run payments:preflight -- https://<url>` (8 contrôles).
- [`docs/EXPLOITATION.md`](./docs/EXPLOITATION.md) : coûts et exploitation (plafonds globaux IA/news, cache CoinGecko, sauvegarde hors site, surveillance et quotas à 70 %, DPA), avec `npm run ops:check -- https://<url>`.
- [`TERMS.md`](./TERMS.md) : brouillon des conditions générales d'utilisation (à relire par un juriste).
- [`docs/FONDS-REELS-GO-NOGO.md`](./docs/FONDS-REELS-GO-NOGO.md) : dossier de décision avant tout fonds réel (verrous, audit externe, clés hors ligne, juridique, assurance), avec `npm run funds:check`.

`APP_URL` est l'URL publique (liens des e-mails, balise canonical).

## Intégration continue (phase 4.6)

Trois workflows dans `.github/workflows/` :

| Workflow | Rôle | Bloque une PR si… |
|---|---|---|
| `ci.yml` (job `audit`) | `npm ci` puis `npm audit --audit-level=high`, lockfile inchangé après installation | une faille `high`/`critical`, ou `package-lock.json` désynchronisé |
| `ci.yml` (job `build`) | `npm ci --ignore-scripts`, `npm run lint`, `npm run build`, artefact `dist` | erreur de type ou de build |
| `codeql.yml` | analyse statique `javascript-typescript` | CodeQL signale une erreur de sécurité |

`npm run audit` localement équivaut au contrôle de dépendances.
`package.json` contient `overrides: { "ws": "^8.23.2" }` : `ccxt` tirait une
version de `ws` vulnérable à un déni de service mémoire. Les avis `moderate`
qui restent viennent de la chaîne de build PWA ; détail et justification dans
[`SECURITY.md`](./SECURITY.md), avec la checklist OWASP ASVS niveau 2 et les
réglages de protection de `main` à appliquer après création du dépôt distant.

## Intégrations externes (phase 5)

### File sortante par fournisseur

Tous les appels sortants passent par `server/outbound.ts` : un seul appel en
vol par fournisseur, un intervalle minimal, un réessai avec délai croissant sur
`429`/`5xx` (le `Retry-After` du fournisseur est respecté) et un plafond
quotidien applicatif.

| Fournisseur | Intervalle | Plafond/jour UTC | Tentatives |
|---|---|---|---|
| Brevo | 150 ms | 250 (offre gratuite : 300) | 3 |
| Resend | 150 ms | 90 (offre gratuite : 100) | 3 |
| Telegram | 1 s | — | 3 |
| Gemini | 250 ms | — | 2 |
| OpenRouter | 400 ms | — | 1 (relais par la chaîne) |
| Mistral | 300 ms | — | 1 (relais par la chaîne) |
| Binance (bougies) | 120 ms | — | 2 |

Un dépassement du plafond lève `OUTBOUND_DAILY_LIMIT` : l'action métier aboutit
quand même, seul l'envoi est refusé (l'alerte e-mail est alors auditée en
`ERROR`).

### Webhook Brevo (rebonds et plaintes)

`POST /api/v1/webhooks/brevo`, jeton partagé `BREVO_WEBHOOK_TOKEN` (16
caractères minimum) en en-tête `x-brevo-webhook-token` ou en query `?token=`.
Sans jeton configuré la route répond `503`, avec un mauvais jeton `401`.

Événements traités : `hard_bounce`, `spam`, `blocked`, `invalid_email`,
`unsubscribed`. L'adresse correspondante est marquée (`emailDeliveryBlocked`) et
les alertes e-mail cessent ; un événement d'audit `EMAIL_DELIVERY_BLOCKED` est
écrit. Les autres événements (`delivered`, `opened`…) sont ignorés.

Configuration dans Brevo : *Transactional → Settings → Webhooks → Add a new
webhook*, URL `https://<domaine>/api/v1/webhooks/brevo?token=<jeton>`, cocher
les événements ci-dessus.

### Alertes e-mail

Un e-mail part après un changement de mot de passe et après un changement
d'adresse (vers la nouvelle adresse). Une panne d'envoi ne bloque jamais
l'action : elle est journalisée et auditée.

### Contrôle du domaine d'envoi

`npm run mail:preflight` vérifie SPF, DMARC, DKIM Brevo et la liste des
expéditeurs validés du compte Brevo. Il sort en code 1 si un contrôle échoue.

État actuel : `EMAIL_FROM` pointe sur une adresse `gmail.com`. Gmail ne permet
ni DKIM ni DMARC personnalisés, donc le contrôle échoue volontairement. Pour
passer la porte de sortie de la phase 5, il faut un domaine (par exemple chez
Cloudflare Registrar) authentifié dans Brevo, puis `EMAIL_FROM` sur ce domaine.

## Données sensibles (phase 4.5)

**Chiffrement lié au compte.** Les clés API exchange et le `chat_id` Telegram
sont chiffrés en AES-256-GCM avec une donnée associée (AAD) qui contient
l'identifiant du compte et de l'objet (`exchange:<id>`, `telegram:chat_id`). Un
chiffré copié sur la ligne d'un autre compte — ou d'une autre connexion — ne se
déchiffre plus : la vérification du tag GCM échoue. Les enveloppes écrites avant
cette phase (format v1, sans AAD) restent lisibles, puis migrent en v2 à la
prochaine écriture.

**Aucune clé en retour.** `maskKeyId` ne conserve que les 4 derniers caractères
(`****94f2`) et `stripExchangeSecret` retire l'enveloppe chiffrée de toute
réponse API.

**Journaux rédigés.** `server/logSafety.ts` masque e-mails, jetons `Bearer`, clés
(`xkeysib-`, `xsmtpsib-`, `re_`, …), hex et base64 longs, et remplace
littéralement la valeur des secrets d'environnement. À utiliser via
`logError(scope, err)` au lieu de `console.error`.

**Droits des personnes** (détail dans [`PRIVACY.md`](./PRIVACY.md)) :

| Route | Effet |
|---|---|
| `GET /api/v1/user/export.json` | export JSON complet (profil, exchanges sans secret, alertes, rapports, sessions, audit) |
| `POST /api/v1/auth/delete-account` | suppression en cascade : mot de passe + saisie `SUPPRIMER` |

Les deux boutons sont dans Réglages (« Exporter mes données », « Supprimer
definitivement »).

**Sauvegardes.** Neon Free ne garde que 6 h de PITR.

```bash
npm run backup          # pg_dump compressé + empreinte SHA-256 dans backups/
npm run restore -- backups/<fichier>.sql.gz --yes
npm run restore:drill   # crée une base de contrôle, restaure, compare les comptes, supprime
```

`pg_dump` et `psql` doivent être installés ; sur Windows, indiquer leur dossier :
`PG_BIN="/c/Program Files/PostgreSQL/18/bin" npm run backup`. Le script utilise
`sslmode=require` (trafic chiffré, certificat non vérifié) ; pour une
vérification stricte, poser `DATABASE_SSLROOTCERT` (bundle CA) ou
`DATABASE_SSLMODE=verify-full`.

Planifier une sauvegarde par jour et une copie hors Neon (R2, `rclone` ou
`wrangler r2 object put`) reste à faire : la copie hors site est la seule
protection contre la perte du projet Neon. Procédure pas à pas dans
[`docs/EXPLOITATION.md`](./docs/EXPLOITATION.md) §2.

## Sécurité

Aucun secret ne doit être commité : `.gitignore` exclut déjà `.env*` et `data/`.
L'unicité des e-mails (insensible à la casse) est garantie par un index unique en base,
pas seulement par la logique applicative.
La phase 4 de la roadmap détaille le durcissement (fail-fast des secrets, CSP, sessions
révocables, RGPD).

### En-têtes, CSRF, abus (phase 4.4)

`helmet` pose les en-têtes suivants sur chaque réponse :

- `Content-Security-Policy` stricte **en production seulement** : `default-src 'self'`,
  `script-src 'self'` (aucun script inline, aucun `eval`), `frame-ancestors 'none'`.
  Seuls les styles acceptent `'unsafe-inline'` (attributs `style` de React et Tailwind)
  et les polices viennent de `fonts.googleapis.com` / `fonts.gstatic.com`.
  En développement, la CSP est désactivée : Vite injecte du code inline et un WebSocket
  de rechargement à chaud, qui seraient bloqués.
- `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`,
  `Cross-Origin-Resource-Policy: same-origin`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`.
- `Strict-Transport-Security: max-age=31536000; includeSubDomains` uniquement quand la
  requête est réputée HTTPS (`req.secure`, donc derrière le proxy Render qui annonce
  `x-forwarded-proto: https`). Jamais sur une réponse en clair.

**Contrat CSRF.** Une requête qui change l'état (`POST`, `PUT`, `PATCH`, `DELETE`) et qui
s'authentifie par le **cookie** `uga_session` doit envoyer l'en-tête
`X-Requested-With: XMLHttpRequest` et une `Origin` identique à l'hôte de la requête.
Sinon le serveur répond `403 {"code":"CSRF_REQUIRED"}`. Une requête authentifiée par
`Authorization: Bearer <jeton>` en est dispensée : un autre site ne peut pas poser cet
en-tête sans passer par un préflight CORS, que le serveur n'autorise pas.

**Quotas par compte.**

| Limite | Valeur | Réponse quand la limite est atteinte |
|---|---|---|
| Connexions exchange | 10 par compte | `409 EXCHANGE_QUOTA_REACHED` |
| Scans manuels | 50 par jour (UTC) | `429 SCAN_QUOTA_REACHED` + `Retry-After` |
| Taille d'un corps JSON | 100 Ko | `413` (réponse d'Express) |

Les deux quotas sont aussi inscrits dans le journal d'audit (`REJECTED`).

**Anti-énumération.** `POST /auth/login`, `POST /auth/forgot-password` et
`POST /auth/resend-verification` ne permettent pas de savoir si une adresse possède un
compte :

- `login` renvoie toujours `401 E-mail ou mot de passe incorrect.` et paie le même coût
  scrypt (empreinte factice) quand l'adresse est inconnue, pour que la durée de réponse
  ne trahisse rien ;
- `forgot-password` renvoie toujours `200` avec `Si un compte correspond à cet e-mail…`,
  y compris pour une demande trop rapprochée (30 s) ou si l'envoi Brevo échoue. Le détail
  d'une panne d'e-mail part dans `console.error` et l'audit `AUTH_PASSWORD_RESET_REQUEST`
  (`ERROR`), jamais dans la réponse HTTP.
