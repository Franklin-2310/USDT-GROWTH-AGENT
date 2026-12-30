# Roadmap — Growth Agent for USDT

Feuille de route du projet. L'application est en production sur l'offre gratuite
(Render, Neon, Upstash, Brevo, Cloudflare, GitHub) : backend Express et service Python
d'analyses. Les phases 1 à 25 sont livrées. La section « Travail restant » en fin de
document liste ce qui reste à faire.

Chaque phase se termine par une **porte de sortie** : tant qu'elle n'est pas verte, on ne
passe pas à la suivante. Les références `fichier:ligne` pointent vers le code à modifier.

---

## 0. Décisions d'architecture à trancher avant d'écrire du code

Trois contraintes des offres gratuites dictent le reste du plan :

| Contrainte constatée | Conséquence |
| --- | --- |
| Render Free a un **filesystem éphémère** et s'endort après 15 min sans trafic | `data/usdt_growth_store.json` est perdu à chaque redéploiement et à chaque réveil → **la persistance JSON doit disparaître**, ce n'est pas une option |
| Render Free n'a **ni cron job ni background worker** (payant) | les scans planifiés passent par un **Cron Trigger Cloudflare** ou **Upstash QStash** qui appelle l'API |
| Cloudflare Workers a un `node:fs` **éphémère, propre à chaque requête** | Workers ne peut pas héberger ce serveur tel quel : le stockage doit être Neon/Upstash de toute façon |

### Répartition recommandée

- **GitHub** : dépôt, branches protégées, CI, secrets, Dependabot.
- **Render Free** : le service web `server.ts` (Express + WebSocket/long polling éventuel), 750 h/mois, 512 Mo.
- **Cloudflare Workers** : sert le SPA `dist/` en statique (build Vite) sur ton domaine, cache edge, et un Worker « scheduler » avec Cron Trigger qui appelle les routes internes de Render.
- **Neon Free** : Postgres (100 CU-hours/projet/mois, 1 Go, scale-to-zero à 5 min, pooler `-pooler`).
- **Upstash Redis Free** : sessions, rate limiting distribué, verrous de scan, cache court (250 Mo, 500 K commandes/mois, 1 base).
- **Brevo Free** : e-mails transactionnels — déjà branché en **API HTTPS** (`server/mailer.ts:199`), donc compatible Render Free qui bloque les ports SMTP 25/465/587.

### Alternative à écarter pour l'instant

Tout héberger sur Workers (Express y tourne désormais via `nodejs_compat` + `httpServerHandler`)
demanderait de réécrire la couche de persistance, les sessions et le rate limiter, et de
perdre l'usage de `node:net`/sockets. À garder comme option de coût si Render devient
limitant, pas comme première cible.

### Décisions à acter

- [ ] Domaine cible (ex. `app.mondomaine.tld`) et sous-domaine API (`api.…`) ou reverse proxy — **reporté** : adresse Render actuelle en attendant un sponsor ou un investisseur
- [ ] Un seul environnement de prod + un environnement de *preview* Neon (branche) pour les PR
- [ ] Politique de conservation des données (durée de vie des audits, des secrets exchange, des sessions)
- [x] Choix du canal de planification : **Cron Cloudflare** (Worker dans `deploy/cloudflare-cron/`, cron horaire)

---

## Phase 1 — Remise en état de la base (bloquant)

État : **terminée** (CI et build verts, dépôt GitHub et secrets configurés).

- [x] Corriger le conflit de peer deps : retirer `esbuild: ^0.25.0` de `devDependencies` (`package.json`), il est déjà tiré par `vite`/`tsx`
- [x] Vérifier que `npm ci` passe sur une machine vierge (et sur Node 22 LTS, cible Render)
- [x] Valider `start` : `tsx server.ts` (`startCommand` de `render.yaml`) tourne sur Node 22 Render
- [x] Compléter `.env.example` : `SESSION_SECRET`, `ENVELOPE_MASTER_KEY`, `PORT`, `NODE_ENV`, `DATABASE_URL`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`
- [x] Ajouter un script `test` (toutes les suites unitaires phases 9 à 25 + Python) et un `test:qa` dans `package.json`
- [x] Documenter `README.md` : prérequis, variables, `npm run dev`, `npm run lint`, `npm run build`, `node tests/qa_verify.mjs`
- [x] `git init`, premier commit, dépôt GitHub (`Franklin-2310/USDT-GROWTH-AGENT`), CI et secrets configurés ; protection de `main` bloquée par GitHub Free (voir 4.6)
- [x] CI GitHub Actions : `npm ci` → `npm run lint` → `npm run build` → upload artefact `dist`
- [x] Dependabot (npm + actions) et `npm audit` en CI

**Porte de sortie** : `npm ci && npm run lint && npm run build` verts en local **et** en CI.

---

## Phase 2 — Persistance réelle (Neon + Upstash)

État : **terminée et vérifiée sur la vraie base Neon** (chaîne poolée, `sslmode=verify-full`)
et sur le vrai Upstash : inscription → redémarrage → connexion `200`, compteur de tentatives
conservé dans Upstash (blocage `429` maintenu après redémarrage), `/readyz` → `200`.

- [x] Schéma versionné [`db/schema.sql`](./db/schema.sql) : `app_records` (entités + index
      par utilisateur), `audit_events` (colonnes réelles, append-only), `schema_migrations`
- [x] Unicité e-mail insensible à la casse garantie par un index unique en base
- [x] `server/db.ts` : pool unique `pg`, TLS hors localhost, migrations idempotentes au
      démarrage, écritures groupées en une transaction
- [x] `server/store.ts` réécrit : interface publique inchangée (`store`, `saveStore`,
      `appendAuditEvent`), persistance incrémentale par différences
- [x] Journal d'audit : une `INSERT` par événement, sans réécriture globale ; purge au-delà
      de 500 entrées
- [x] `storageDriver` expose `POSTGRES` ou `MEMORY` dans `getSecurityReadiness()`
- [x] Rate limiting `server/redis.ts` : Upstash REST en pipeline `INCR` + `EXPIRE NX`,
      repli mémoire explicite si non configuré ou en erreur (fail-open journalisé)
- [x] `GET /healthz` et `GET /readyz` (503 si Postgres ou Upstash injoignable)
- [x] Projet Neon créé et chaîne **poolée** renseignée dans `.env` (non commité)
- [ ] Branche `preview` Neon (nécessaire seulement pour les préproductions en phase 7)
- [ ] Rate limiting par **compte** en plus de l'IP (nécessite l'e-mail normalisé avant
      l'appel, donc à faire avec la refonte de l'authentification en 4.2)
- [x] Sessions : jeton opaque révocable, empreinte HMAC en base (fait en 4.2) ; la session survit au redémarrage
- [x] Script de migration des données locales : sans objet, aucun fichier `data/usdt_growth_store.json` n'était présent

**Porte de sortie** : atteinte pour la durabilité (redémarrage sans perte, vérifié :
inscription → redémarrage → connexion OK). **Non atteinte** pour le multi-instances :
le cache est par processus, il faut une seule instance serveur. Le passage à des
lectures/écritures par requête est une étape dédiée, à faire avant de monter en charge.

---

## Phase 3 — Compléter le produit

Fonctionnalités annoncées dans l'UI mais absentes du serveur.

- [x] **Alertes Telegram** : `POST /api/v1/settings/telegram` (chat_id chiffré AES-256-GCM,
      vérifié non présent en clair en base), `POST …/telegram/test`, envoi Bot API avec
      timeout, échec d'envoi journalisé sans casser le scan ; champ chat_id + bouton
      « Enregistrer et tester » côté réglages
- [x] **Scans planifiés** : `POST /api/v1/internal/run-scheduled-scans`, authentifié par
      `x-scan-secret` (comparaison à temps constant), respect de `scanFrequency` par
      `lastScheduledScanAtUtc`, verrou `lock:scheduled-scan` (409 si déjà en cours),
      un rapport et une alerte par utilisateur, notification Telegram si activée
- [ ] Confirmer le déploiement du Worker Cloudflare en production (`wrangler deploy`, secrets `APP_URL` et `SCAN_SECRET`)
- [x] **Sync exchange réelle** : `server/exchangeSync.ts` — CCXT en lecture seule (`fetchBalance`),
      identifiants déchiffrés à la volée, timeout 8 s, rate limit CCXT, circuit breaker local
      (3 échecs → 5 min), messages nettoyés des clés avant journalisation ; `POST /exchanges/:id/sync`
      remplace les soldes et l'historique d'actifs, marque la connexion `REVOKED` si la plateforme
      refuse la clé (vérifié : clé factice → HTTP 502, message nettoyé, statut REVOKED)
- [x] **Données de marché réelles** : `server/marketData.ts` — klines Binance (gratuit, 1200 req/min)
      avec cache mémoire 60 s, repli explicite sur le générateur synthétique (`isDemoFallback`,
      `source` = « Synthétique (repli) ») ; `MARKET_DATA_DISABLED=true` pour forcer le repli
- [x] **Ingestion d'opportunités** : `POST /api/v1/internal/ingest-opportunities` (secret partagé
      `x-ingest-secret` = `INGEST_SECRET` ou `SCAN_TRIGGER_SECRET`, comparaison à temps constant),
      validation stricte (`server/opportunityIngest.ts`) : preuve https obligatoire, catégorie et
      échéance ISO, 50 entrées max, net recalculé côté serveur, upsert par id, entrées importées
      jamais marquées DEMO ; audit + refus détaillés par entrée
- [x] **Rapports** : le rapport de `run-scan` est produit par le moteur (`server/scanner.ts`) —
      durée réelle, sources issues des preuves, compteurs d'éligibilité — au lieu d'un objet
      fabriqué ; `JobRunReport.userId` distingue un scan utilisateur d'un rapport système, et
      `GET /reports` ne renvoie que les rapports système + ceux du demandeur (vérifié : B ne
      voit pas le rapport de A)
- [x] **Changement d'e-mail** : double confirmation — `POST /auth/email/change-request` (mot de passe
      exigé) envoie deux codes distincts à l'ancienne et à la nouvelle adresse, `POST
      /auth/email/change-confirm` exige les deux (5 tentatives, TTL 30 min), puis met à jour
      l'adresse, révoque les autres sessions et journalise ; UI dédiée dans les réglages
      (vérifié : un seul code valide → refus, double code → succès, ancienne adresse refusée au login)
- [x] **Désactivation MFA** : mot de passe actuel exigé (fait en 4.2), champ dédié côté UI
- [x] Vérifier le modèle Gemini et prévoir un mode dégradé sans clé — `gemini-4-hydrogen` est bien
      référencé dans la documentation actuelle (remplacement recommandé des 2.5) ; identifiant
      désormais surchargeable via `GEMINI_MODEL`, et sans `GEMINI_API_KEY` la route `/assistant/query`
      renvoie une synthèse locale déterministe (`model: 'local-rules'`, `degraded: true`) au lieu
      d'une erreur 5xx (vérifié : HTTP 200, 286 caractères)

**Porte de sortie** : chaque écran de l'UI a un effet serveur réel, aucun bouton « décoratif ».

---

## Phase 4 — Haute sécurité (phase dédiée)

### 4.1 Secrets et clés

- [x] **Fail-fast en production** : `assertProductionSecrets()` (`server/crypto.ts`) refuse le
      démarrage (code retour 1) si un secret est absent, fait moins de 32 octets, vaut une
      valeur d'exemple ou est identique à l'autre clé. En développement, clés éphémères
      générées + avertissement explicite au démarrage (`warnIfEphemeralSecrets()`)
- [x] Clés de 32 octets minimum (64 caractères hexadécimaux générés), valeurs distinctes
- [~] Stockage des clés hors du dépôt : 14 secrets de production envoyés dans GitHub Actions (`gh secret set`, compte `Franklin-2310`, 22/12/2026 : `SESSION_SECRET`, `ENVELOPE_MASTER_KEY`, `DATABASE_URL`, Upstash, Brevo, Telegram, secrets internes, `APP_URL`, etc.). Les variables Render restent à saisir dans le tableau de bord Render (aucun jeton Render local) ; `.env` reste non commité et ignoré par Git
- [x] Procédure de **rotation** documentée et outillée : double clé `ENVELOPE_MASTER_KEY_PREVIOUS` (repli au déchiffrement), re-chiffrement par `npm run rotate:envelopes` (`scripts/rotate-envelopes.ts`, option `--dry-run`), clé précédente validée par `auditSecrets()` ; testé par 18 contrôles (`npm run test:phase16`)
- [x] `gitleaks` en pre-commit (`.gitleaks.toml`, `.githooks/pre-commit`, `npm run hooks:install`, `npm run secrets:scan` / `secrets:staged`) ; dépôt local : 0 fuite sur 28 commits
- [ ] *Secret scanning* et *push protection* GitHub activés — **bloqué par l'offre GitHub Free** : dépôt privé, l'API répond `422 Secret scanning is not available for this repository` et la protection de `main` répond `403 Upgrade to GitHub Pro`. À activer si le dépôt devient public ou si le compte passe à GitHub Pro
- [x] Interdire `.env` en clair (`.gitignore` : `.env*` sauf `.env.example`) ; aucun secret dans les logs (revue des `console.log`/`console.error` du serveur : journalisation via `server/logSafety.ts` avec masquage)

### 4.2 Authentification et sessions

- [x] Politique de mot de passe (`server/authPolicy.ts`) : 10 caractères minimum, refus des
      mots de passe courants et de ceux contenant l'adresse e-mail ; appliquée à
      l'inscription, au changement et à la réinitialisation
- [x] Blocage progressif : 5 échecs → 15 min, compteur Upstash par empreinte d'e-mail,
      remis à zéro à la connexion réussie, identique pour les comptes inexistants
- [x] Sessions : jeton opaque de 256 bits, empreinte HMAC seule en base, expiration 7 jours,
      `tokenHash` jamais exposé par l'API
- [x] Révocation : `POST /auth/logout`, `DELETE /auth/sessions/:id`, et suppression de toutes
      les sessions au changement ou à la réinitialisation du mot de passe
- [x] scrypt durci : N=2^15, r=8, p=1, 64 octets, format versionné `scrypt$N$r$p$salt$hash`,
      bornes de sûreté sur les paramètres relus, ancien format toujours accepté,
      comparaisons à temps constant
- [x] Bouton « désactiver tous les autres appareils » dans les réglages +
      `POST /auth/sessions/revoke-all`
- [x] TOTP : fenêtre ±1 pas, anti-rejeu partagé (clé Upstash par utilisateur et par pas),
      10 codes de secours à usage unique, désactivation protégée par mot de passe
- [x] Vérification d'e-mail obligatoire avant connecter/tester/synchroniser/supprimer un
      exchange (la liste reste lisible)

### 4.3 Autorisation

- [x] Audit des routes : les 10 routes à identifiant (`exchanges/:id/*`, `wallets/:id/allowlist`,
      `transfers/:id/*`, `missions/:id`, `alerts/:id/read`, `auth/sessions/:id`) filtrent toutes
      par `userId` ; les listes (`/exchanges`, `/wallets`, `/transfers`, `/missions`, `/ledger`,
      `/rewards`, `/sessions`) sont filtrées, `/reports` reste global par décision explicite
      (rapports d'exécution système, sans données de compte)
- [x] Correction trouvée par l'audit : le plafond de 50 backtests s'appliquait globalement et
      pouvait supprimer les essais d'un autre compte ; il est désormais par utilisateur
- [x] Test « IDOR » automatisé : `npm run test:idor` (`tests/idor_check.mjs`) — deux comptes,
      14 contrôles (exchange, portefeuille, transfert, mission, session, alerte)
- [ ] Étendre le test aux futures routes `/api/v1/*/:id` (à maintenir au fil des ajouts)

### 4.4 En-têtes, CSRF, abus

- [x] Ajouter `helmet` : CSP stricte (`default-src 'self'`, `script-src 'self'`, pas d'`unsafe-eval`), `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy` — CSP appliquée en production seulement (Vite dev exige inline + HMR), `helmet@8`
- [x] HSTS uniquement derrière `x-forwarded-proto` fiable (Render le fournit ; vérifier `isSecureRequest`) — `isSecureRequest` réduit à `req.secure`, donc au pair de confiance
- [x] CSRF : le couple `Bearer` + `X-Requested-With` est acceptable, le documenter ; sinon double-submit cookie — documenté dans `README.md`, erreur typée `403 CSRF_REQUIRED`
- [x] Quotas par compte : nombre de connexions exchange, de scans/jour, taille des payloads (`express.json({ limit: '1mb' })` déjà là → 100 Ko suffit) — 10 connexions, 50 scans/jour, corps 100 Ko (`413`)
- [x] Anti-énumération : réponses identiques sur `login`, `forgot-password`, `resend-verification` — `login` paie le coût scrypt même sur adresse inconnue, `forgot-password` toujours `200` générique

### 4.5 Données sensibles

- [x] Enveloppe de chiffrement des secrets exchange (AES-256-GCM, AAD = `userId` + `connectionId`) — vérifier que l'AAD est bien lié, sinon un ciphertext volé est rejouable sur un autre compte — format v2 (`secretEnvelopeAad`), v1 toujours lisible, testé dans `tests/phase45_check.ts`
- [x] Jamais de clé API exchange renvoyée au client, même masquée partiellement (4 derniers caractères max) — `maskKeyId` ne garde que `****xxxx`
- [x] Rédaction des logs (masquer e-mails, tokens, secrets) — `server/logSafety.ts` (`redactForLog`, `logError`) branché sur store, db, redis et les erreurs d'authentification
- [x] Sauvegardes : `pg_dump` quotidien vers un stockage objet (R2 free) via cron ; **test de restauration** obligatoire (Neon Free = 6 h de PITR seulement) — `npm run backup`, `npm run restore`, `npm run restore:drill` (sauvegarde → base de contrôle → comparaison → suppression) ; envoi hors site et cron restent à brancher
- [x] RGPD : politique de confidentialité, base légale, endpoint d'export et de suppression de compte (effacement en cascade), DPA Brevo/Neon/Render — `PRIVACY.md`, export `GET /api/v1/user/export.json`, suppression `POST /api/v1/auth/delete-account` (cascade + audit) ; signature des DPA à faire hors code

### 4.6 Chaîne logicielle

- [x] `npm audit` en CI, blocage sur `high`/`critical` — job `audit` de `ci.yml` ; faille `ws` de `ccxt` corrigée par `overrides`
- [x] Lockfile commité, `npm ci` partout — le job `audit` vérifie aussi que `npm ci` ne modifie pas `package-lock.json`
- [x] Dependabot avec regroupement, revue des montées majeures — `.github/dependabot.yml` (npm + actions, groupes hebdomadaires, majeures ignorées)
- [x] CodeQL (gratuit sur dépôt public) ou Semgrep en CI — `.github/workflows/codeql.yml` (`javascript-typescript`, build-mode none)
- [ ] Branche `main` protégée : PR obligatoire, 1 relecture, CI verte, pas de force-push — **bloqué par GitHub Free** sur dépôt privé ; procédure écrite dans `SECURITY.md`
- [x] Revue de code sécurité finale + checklist OWASP ASVS niveau 2 — `SECURITY.md`

**Porte de sortie** : démarrage refusé sans secrets, test IDOR vert, CSP présente, audit deps propre, restauration de sauvegarde testée, checklist ASVS L2 remplie.

---

## Phase 5 — Intégrations externes

- [ ] Brevo : domaine d'envoi vérifié (SPF, DKIM, DMARC), `EMAIL_FROM` sur le domaine — **bloqué** : aucune adresse sur domaine propre ; `npm run mail:preflight` mesure l'écart (3/6 aujourd'hui)
- [x] Brevo : webhooks de bounce/spam — `POST /api/v1/webhooks/brevo` (jeton `BREVO_WEBHOOK_TOKEN`), adresse marquée `emailDeliveryBlocked`
- [x] Gabarits d'e-mails (vérification, reset, alerte) avec version texte — `sendSecurityAlertEmail` ajouté, 5 langues, HTML + texte
- [x] Telegram : gestion des erreurs 429 — `retry_after` respecté, file sortante 1 message/s
- [x] Telegram : bot de prod — `usdt_growth_bot` vérifié (`getMe` OK, id `9085364810`, envoi réel vérifié) ; aucun webhook entrant n'est nécessaire, l'application n'émet que des messages
- [x] Rate limiting sortant par fournisseur (Brevo ~300 e-mails/jour en free, Gemini, CoinGecko, CCXT) avec file d'attente et backoff — `server/outbound.ts`, plafonds 250 Brevo / 90 Resend / 1 msg/s Telegram

**Porte de sortie** : e-mail réel reçu (pas en spam), alerte Telegram reçue, aucun dépassement de quota en test de 24 h.

---

## Phase 6 — Observabilité et exploitation

État : **code terminé et vérifié** (`npm run test:phase6`, 39 contrôles verts).
Le branchement du moniteur externe reste à faire au déploiement (phase 8).

- [x] Logs structurés JSON (niveau, `requestId`, route, statut, latence, `userId` pseudonymisé) — `server/telemetry.ts`, une ligne par requête, `X-Request-Id` renvoyé au client, tout masqué par `redactForLog`
- [x] Endpoint `GET /healthz` (process) et `GET /readyz` (Neon + Upstash) — déjà livrés en phase 2, conservés
- [x] Métriques minimales : latence p95, taux d'erreur, cold starts, échecs de scan — `GET /metrics` (jeton `METRICS_TOKEN`), p50/p95/p99, 2xx/3xx/4xx/5xx, routes, échecs de scan, file sortante
- [x] Suivi d'erreurs (Sentry free ou logs Render + alertes) et alerte sur 5xx — ligne `ops_alert` + Telegram si `OPS_TELEGRAM_CHAT_ID`, plafonnée à une alerte / 5 min ; erreurs de route en `500` JSON avec `requestId`
- [ ] Moniteur uptime externe (Cloudflare/cron) sur `/healthz` — procédure prête ([`docs/RUNBOOK.md`](./docs/RUNBOOK.md)) ; attention : un ping toutes les 14 min consomme ~720 h/mois sur les 750 h Render, à arbitrer avec l'acceptation du cold start (~1 min)
- [x] Runbook : incident DB, expiration de quota Render/Neon/Upstash, rotation de clé, restauration — [`docs/RUNBOOK.md`](./docs/RUNBOOK.md)
- [x] Injection de panne pour l'exercice : `POST /api/v1/internal/diagnostics/fault` (secret `x-scan-secret`)

**Porte de sortie** : une panne simulée est diagnostiquée depuis les logs en < 10 min.
Exercice reproductible : la route de panne renvoie `500`, le journal porte le même
`requestId`, `/metrics` incrémente `5xx` et `opsAlerts`.

---

## Phase 7 — Préproduction et recette

État : **recette locale faite et verte**, détail dans [`docs/PHASE7-RECETTE.md`](./docs/PHASE7-RECETTE.md).
La préproduction hébergée reste bloquée faute de dépôt distant et de service Render.

- [ ] Environnement *staging* : branche Neon dédiée + service Render secondaire (attention au partage des 750 h) ou déploiement de preview — **non fait** : procédure écrite dans la recette
- [x] `tests/qa_verify.mjs` exécuté dans la CI, avec serveur lancé et `dist/` présent — travail `qa` du fichier `.github/workflows/ci.yml`
- [x] Tests d'intégration API : auth, MFA, scan, rapports, exports, erreurs 4xx/5xx — couverts par `qa_verify.mjs` (20/20) et `tests/idor_check.mjs` (14/14)
- [x] Tests de charge légers (k6/autocannon) : le rate limiter et le pool Neon tiennent-ils 50 utilisateurs simultanés ? — `tests/phase7_load_check.mjs` : 400 requêtes, p95 412 ms, 0 erreur 5xx, limiteur vérifié (34 refus sur 40)
- [x] Tests d'accessibilité et de régression i18n (5 langues, dont RTL arabe) — `tests/phase7_i18n_check.ts` (18/18, parité des 97 clés) + contraste WCAG AA dans la QA
- [x] Vérification PWA : manifest, service worker, offline — manifeste, icônes et service worker vérifiés par `qa_verify.mjs` sur `dist/`
- [x] *Pen test* interne : OWASP Top 10, injection SQL, XSS stocké dans les opportunités/rapports, SSRF sur les URLs d'exchange, CSRF, fixation de session — revue dans [`docs/PHASE7-RECETTE.md`](./docs/PHASE7-RECETTE.md), aucun défaut critique ou haut

**Porte de sortie** : aucun défaut critique/haut ouvert (atteint en local),
QA E2E verte sur staging (après déploiement).

---

## Phase 8 — Déploiement

Ordre d'exécution :

La préparation est faite, procédure complète dans [`docs/DEPLOIEMENT.md`](./docs/DEPLOIEMENT.md).
Les cases restantes demandent les comptes (Neon, Render, Upstash, Brevo, Cloudflare).

1. [x] Neon : projet prod + branche `main`, schéma migré, `DATABASE_URL` poolée
2. [x] Upstash : base Redis, token REST, connexion depuis Render
3. [~] Brevo : clé API et envoi réel actifs ; domaine d'envoi authentifié (SPF, DKIM, DMARC), `EMAIL_FROM` sur le domaine — **reporté à l'achat du domaine**
4. [x] Render : `render.yaml` prêt — `npm ci --include=dev && npm run build`, `start: tsx server.ts`, `healthCheckPath: /healthz`, variables listées, `NODE_ENV=production`. Démarrage de production répété en local : `/healthz` 200, CSP et HSTS, `/readyz` 503 sans base, `/metrics` 401 sans jeton / 200 avec
5. [~] Cloudflare : Worker d'assets — **écarté** : Render sert le SPA avec CSP et cache ; à reprendre si le trafic le justifie
6. [x] Cloudflare Cron Trigger : Worker prêt dans `deploy/cloudflare-cron/` (cron horaire `0 * * * *`), contrôle `npm run test:cron` vert (7/7) contre un serveur local — *déploiement et secrets à confirmer*
7. [ ] DNS : `app.` → Render (CNAME) ou domaine unique — **reporté à l'achat du domaine**
8. [~] Vérifications post-déploiement : recette e2e phase 25 verte en production (31/31) ; restent les contrôles manuels (inscription, e-mail, MFA, scan, Telegram, PWA, Lighthouse) et `qa_verify.mjs` sur l'URL prod
9. [ ] Bascule finale, gel des déploiements, tag `v1.0.0`

Corrigé au passage : les liens d'e-mail utilisaient `APP_BASE_URL` alors que le reste
lit `APP_URL` ; ils tombaient sur `https://localhost`. `publicAppUrl()` lit `APP_URL`
avec `APP_BASE_URL` en alias, sans barre finale.

**Porte de sortie** : parcours complet réalisé par deux comptes distincts sur l'URL publique, sans erreur console ni 5xx.

---

## Phase 9 (produit) — Confiance et preuves (faite)

Détail complet : [`docs/PHASE9-CONFIANCE.md`](./docs/PHASE9-CONFIANCE.md).

- [x] Modèle de données : opportunité, preuve, règle (PASS/FAIL/UNKNOWN), verdict (VERIFIED / TO_VERIFY / SUSPICIOUS / FAKE / EXPIRED)
- [x] Moteur de règles : source, échéance, gain, dépôt, texte anti-arnaque, marché, contrat, créateur, preuve de distribution
- [x] Score de vérité sociale + risque d'arnaque (logique MIT du projet memecoin-discovery-engine, réécrite en TypeScript)
- [x] Collecte réelle Bluesky + Mastodon + Lemmy, cache 10 min, échec d'une source isolé
- [x] Ingestion étendue (`trustInputs`) et route interne `POST /api/v1/internal/verification/refresh`
- [x] Interface : badge, filtre « Vérifiées », panneau règles / preuves / vérité sociale
- [x] Recette : 43 contrôles unitaires, 18 contrôles de bout en bout, collecte réelle vérifiée

---

## Phase 10 (produit) — Objectif de revenu et capital en simulation (faite)

Détail complet : [`docs/PHASE10-CAPITAL.md`](./docs/PHASE10-CAPITAL.md).

- [x] Profil de rendement `simulation` validé à l'ingestion (APR, fréquence, verrou, flexibilité)
- [x] Plan de capital : capital initial, revenu mensuel visé, horizon, réserve, plafond par opportunité, seuil de perte
- [x] Moteur de répartition et de projection : uniquement les opportunités `VERIFIED`, plafonds respectés, scénarios bas/base/haut, capital requis, couverture de l'objectif
- [x] Positions simulées, intérêts au prorata (365 jours), échéance des verrous, arrêt manuel
- [x] Garde-fous : sortie automatique si la confiance se dégrade, seuil de perte sur choc simulé, alertes `CAPITAL_EVENT`, journal d'audit
- [x] Routes `/api/v1/capital*` + surveillance interne `POST /api/v1/internal/capital/monitor` appelée par le Worker Cloudflare
- [x] Écran « Capital & Revenu » (5 langues pour la navigation)
- [x] Recette : 48 contrôles unitaires, 30 contrôles de bout en bout, smoke test Worker 7/7

---

## Phase 11 (produit) — Robots de trading en simulation (faite)

Détail complet : [`docs/PHASE11-ROBOTS.md`](./docs/PHASE11-ROBOTS.md).

- [x] Moteur autonome `server/botEngine.ts` : trois modèles (`PRUDENT`, `BALANCED`, `AGGRESSIVE`), signaux RSI / EMA / MACD, frais et glissement
- [x] Backtest sur bougies réelles Binance : stop-loss, take-profit, signal inverse, courbe de valeur, métriques
- [x] Porte d'activation : un backtest validé (même modèle, marché, unité de temps) est exigé avant tout démarrage
- [x] Paper trading par ticks : achat, prise de bénéfice, stop-loss, plafond de trades du jour, limite de perte journalière
- [x] Arrêt manuel et arrêt d'urgence, alertes `BOT_EVENT`, journal d'audit, tables `botBacktests` / `botRuns` / `botTrades`
- [x] Routes `/api/v1/bots*` + tick interne `POST /api/v1/internal/bots/tick` appelé par le Worker Cloudflare
- [x] Écran « Robots » (5 langues pour la navigation)
- [x] Recette : 46 contrôles unitaires, 30 contrôles de bout en bout, smoke test Worker 7/7

---

## Phase 12 (produit) — Passage au réel (faite)

Détail complet : [`docs/PHASE12-REEL.md`](./docs/PHASE12-REEL.md).

- [x] Drapeau `REAL_TRADING_ENABLED` désactivé par défaut et plafonds serveur (`REAL_MAX_ORDER_USDT`, `REAL_MAX_DAILY_USDT`, `REAL_MAX_ORDERS_PER_DAY`, `REAL_MANDATE_HOURS`)
- [x] Connexions réelles chiffrées AES-256-GCM, clé lecture + `TRADE` obligatoire, `WITHDRAW` strictement refusée, validation en direct par CCXT
- [x] Mandat temporaire armé par mot de passe + phrase, plafonds par ordre / jour / nombre d'ordres, désarmement et arrêt d'urgence
- [x] Ordres réels manuels via CCXT (marché ou limite) : contrôle du solde, précision et minimums exchange, clé anti-doublon, annulation des ordres ouverts
- [x] Alertes `REAL_TRADING_EVENT`, audit `REAL_*`, tables `realConnections` / `realMandates` / `realOrders`, nettoyage à la suppression de compte
- [x] Écran « Trading réel » (5 langues pour la navigation)
- [x] Recette : 50 contrôles unitaires, 23 contrôles de bout en bout, aucun ordre réel envoyé

---

## Phase 13 (fiabilisation) — Transferts, ledger et exchanges (faite)

Détail complet : [`docs/PHASE13-FIABILISATION.md`](./docs/PHASE13-FIABILISATION.md).

- [x] Allowlist imposée côté serveur pour tout retrait, avec délai de 15 minutes
- [x] Provenance des soldes wallet affichée : estimé, démo ou ledger ; détail `free`/`used` des exchanges
- [x] Vérification on-chain serveur avant crédit réel : EVM (ETH/USDT/USDC), XRP, Tron, Solana ; hash obligatoire, idempotence, aucun crédit si nœud indisponible
- [x] Frais réseau versionnés par réseau et actif, source et horodatage enregistrés ; route interne de mise à jour
- [x] Écritures compensatoires `REVERSAL` sans modifier l'original + réconciliation du capital et du ledger
- [x] Validation réelle des clés exchange en lecture seule à la connexion (CCXT, aucune tentative d'ordre ou de retrait)
- [x] Score d'opportunité versionné, règles éliminatoires et raisons lisibles
- [x] Worker Cloudflare : 4e appel de réconciliation périodique
- [x] Recette : 20 contrôles unitaires, 39 contrôles E2E, recettes existantes rejouées

## Phase 14 (auto-réel) — Robots automatiques sur l'exchange (faite, wallet en garde étape 1 faite)

Détail complet : [`docs/PHASE14-AUTO-REEL.md`](./docs/PHASE14-AUTO-REEL.md).

- [x] Mandat « auto » explicite (mot de passe + phrase « AUTORISER LES ROBOTS REELS »), mêmes plafonds que le mandat manuel, expirant automatiquement
- [x] Robot en mode RÉEL : les ordres du moteur partent au marché sur la connexion exchange (clé sans retrait), sans confirmation par ordre
- [x] Garde-fous par ordre, par jour et par nombre d'ordres ; état du robot mis à jour seulement pour les ordres exécutés
- [x] Arrêt manuel et arrêt d'urgence : vente réelle de la position au marché ; alerte si la vente échoue
- [x] Tick planifié (cron) étendu aux robots réels, 5 robots réels traités au maximum par appel
- [x] UI : choix Simulation / Réel, badge RÉEL sur robots et ordres, section « mandat auto » dans Trading réel
- [x] Recette : 37 contrôles unitaires, 18 contrôles HTTP, recettes phases 11 à 13 rejouées
- [x] Décision opportunités en réel : auto-réel limité aux robots ; opportunités en exécution manuelle (mention dans l'écran Opportunités, aucun ordre déclenché)
- [x] Wallet en garde **étape 1 sans blockchain** : wallet interne `CUSTODY`, dépôt déclaré + virement vers l'exchange, confirmation opérateur via route interne `x-scan-secret`, ledger idempotent, flag `CUSTODY_WALLET_ENABLED` — [`docs/PHASE16-CUSTODY.md`](./docs/PHASE16-CUSTODY.md) ; 18 contrôles unitaires + 28 contrôles HTTP
- [x] Wallet en garde **étape 2 on-chain** (clés privées, EVM avec `@noble/curves` / `@noble/hashes`) : flag `CUSTODY_EVM_ENABLED`, clé privée chiffrée AES-256-GCM, dépôts ERC-20 scannés, virements signés EIP-1559 et diffusés par l'opérateur — [`docs/PHASE17-CUSTODY-EVM.md`](./docs/PHASE17-CUSTODY-EVM.md) ; 28 contrôles unitaires + 29 contrôles HTTP

## Phase 15 (modèles) — Trois nouveaux modèles de robots (faite)

Détail complet : [`docs/PHASE15-NOUVEAUX-MODELES.md`](./docs/PHASE15-NOUVEAUX-MODELES.md).

- [x] Analyse des 8 projets open source fournis (idées retenues, aucun code GPL copié)
- [x] Modèle **Tortue** : cassure Donchian 20/10 avec filtre EMA 200, stop suiveur 6 % et sortie sous l'EMA 200
- [x] Modèle **Grille** : DCA borné à 3 achats espacés de 2,5 %, prix moyen pondéré, vente à +4 % ou stop à −8 %
- [x] Modèle **Sentinelle** : repli RSI sous la bande basse de Bollinger en tendance longue, sortie vers la SMA 20
- [x] Moteur : stop suiveur (`TRAILING_STOP`), grille DCA, filtre EMA 200 ; états suivis en papier et en auto-réel
- [x] Écran « Robots » : 6 modèles, paramètres stop suiveur et niveaux de grille affichés
- [x] Classement mesuré sur données réelles Binance : Prudent < Équilibré < Agressif < Grille < Tortue < Sentinelle
- [x] Recette : 47 contrôles unitaires, 17 contrôles HTTP, `npm run rank:bots`, recettes phases 11 à 14 et i18n rejouées

## Phase 16 (garde interne) — Wallet en garde étape 1, sans blockchain (faite)

Détail complet : [`docs/PHASE16-CUSTODY.md`](./docs/PHASE16-CUSTODY.md).

- [x] Wallet interne `CUSTODY` par compte (compte vérifié requis, flag `CUSTODY_WALLET_ENABLED`, aucune clé privée, aucune adresse on-chain)
- [x] Dépôt déclaré (`ledgerOnly`) + confirmation opérateur via route interne protégée par `x-scan-secret`, crédit ledger idempotent
- [x] Virement vers l'exchange avec allowlist, délai de 15 minutes et contrôle de solde avant débit
- [x] UI adaptée (ouverture du wallet en garde, bandeaux, historique « GARDE INTERNE »)
- [x] Recette : 18 contrôles unitaires (rotation d'enveloppe) + 28 contrôles HTTP + IDOR étendu (21 contrôles)

## Phase 17 (garde EVM) — Wallet en garde étape 2, clés privées et on-chain (faite)

Détail complet : [`docs/PHASE17-CUSTODY-EVM.md`](./docs/PHASE17-CUSTODY-EVM.md).

- [x] Clé privée secp256k1 tirée par `crypto.randomBytes`, adresse EVM `0x...`, clé chiffrée AES-256-GCM avec AAD liée au compte et au wallet (table `custodyKeys`, jamais renvoyée au client)
- [x] Dépendances directes `@noble/curves` et `@noble/hashes` ; signature locale des transactions EIP-1559 type 2 et calldata ERC-20
- [x] Dépôts ERC-20 automatiques par scan des logs `Transfer` (`/api/v1/internal/custody/evm/scan-deposits`, curseur par wallet, ledger idempotent) et synchronisation du solde on-chain (`/api/v1/custody/evm/sync`)
- [x] Virements : allowlist + délai de 15 min, signature et diffusion par l'opérateur (`/api/v1/internal/custody/transfers/:id/confirm`), débit seulement après vérification on-chain des confirmations
- [x] Garde-fous : compte DEMO refusé, contrôle du `chainId` RPC, gaz natif requis, suppression du compte bloquée si fonds, rotation d'enveloppe étendue à `custodyKeys`
- [x] UI adaptée (ouverture EVM, adresse on-chain, synchronisation, badge « GARDE EVM », attente opérateur)
- [x] Recette : 28 contrôles unitaires, 29 contrôles HTTP avec RPC simulé, phase 16 rejouée (18 + 28)

## Phase 18 (abonnement) — Abonnement mensuel et paiement NOWPayments (faite)

Détail complet : [`docs/PHASE18-ABONNEMENT.md`](./docs/PHASE18-ABONNEMENT.md).

- [x] Module `server/billing.ts` : tarif et durée configurables (défaut 19 USD / 30 jours), factures NOWPayments, vérification HMAC-SHA512 des IPN, activation idempotente après `finished`, contrôle montant/devise
- [x] Routes `/api/v1/billing`, `/api/v1/billing/checkout`, `/api/v1/billing/nowpayments/ipn` (hors session, signature vérifiée)
- [x] Fonctionnalités payantes : trading réel (connexion, mandat, ordres), robots en mode REAL (démarrage, tick manuel et cron), ouverture d’un wallet en garde
- [x] Écran « Abonnement mensuel » dans Paramètres : statut, tarif, fin de période, paiements récents, bouton de paiement
- [x] Export RGPD et suppression de compte étendus aux abonnements et paiements
- [x] Recette : 31 contrôles unitaires (`npm run test:phase18`)

## Phase 19 (IA) — Secours IA multi-fournisseurs (faite)

Détail complet : [`docs/PHASE19-IA-SECOURS.md`](./docs/PHASE19-IA-SECOURS.md) et [`docs/PHASE21-IA-SECOURS-ELARGI.md`](./docs/PHASE21-IA-SECOURS-ELARGI.md).

- [x] Chaîne `gemini,groq,nvidia,openrouter,mistral,cohere` configurable par `AI_PROVIDER_ORDER`
- [x] Délai par fournisseur, mise en veille après échec, mode dégradé local (`local-rules`, HTTP 200)
- [x] Rédaction des clés dans les journaux, diagnostic exposé dans `/api/v1/health`
- [x] Recette : `npm run test:phase19` (38 contrôles)

## Phase 20 — Veille crypto multi-fournisseurs et secours Cohere (faite)

Détail complet : [`docs/PHASE20-NEWS-COHERE.md`](./docs/PHASE20-NEWS-COHERE.md).

- [x] Chaîne de 6 fournisseurs de news configurable par `NEWS_PROVIDER_ORDER`
- [x] Cache 10 min, disjoncteur par fournisseur, budget total de temps, dédoublonnage
- [x] Contexte de l'assistant enrichi avec les titres récents, sans erreur 5xx si échec total
- [x] Recette : `npm run test:phase20` (29 contrôles)

## Phase 21 — Secours IA élargi Groq et NVIDIA (faite)

Détail complet : [`docs/PHASE21-IA-SECOURS-ELARGI.md`](./docs/PHASE21-IA-SECOURS-ELARGI.md).

- [x] Fournisseurs OpenAI-compatibles Groq et NVIDIA ajoutés à la chaîne IA
- [x] Files et politiques sortantes dédiées, masquage des clés `gsk_` et `nvapi-`
- [x] Essais réels Groq et NVIDIA OK ; OpenRouter `:free` limité par le fournisseur amont
- [x] Recette : couverte par `npm run test:phase19`

## Phase 22 — Plans Free, Pro et VIP (faite)

Détail complet : tests `tests/phase22_plans_check.ts`.

- [x] Limites, quotas et prix par plan (`server/plans.ts`), plan effectif avec accès offerts
- [x] Application des quotas et des accès dans l'API (scans, backtests, robots, réel, garde, news, IA)
- [x] Écran des plans dans les paramètres (5 langues)
- [x] Recette : `npm run test:phase22` (18 contrôles)

## Phase 23 — Capital réel délégué (faite, désactivée par défaut)

Détail complet : [`docs/PHASE23-CAPITAL-REEL.md`](./docs/PHASE23-CAPITAL-REEL.md).

- [x] Préférences d'opportunités, validité dynamique, répartition, sorties et valorisation
- [x] Exécution réelle `EXCHANGE_SPOT` encadrée par `REAL_CAPITAL_ENABLED` + `REAL_TRADING_ENABLED`
- [x] Garde-fous par plan (Pro 200 USDT / 3 positions, VIP 500 USDT / 10 positions), audit et alertes
- [x] Recette : `npm run test:phase23` (56 contrôles unitaires)

## Phase 24 — Console d'administration (faite)

Détail complet : [`docs/PHASE24-BACKOFFICE.md`](./docs/PHASE24-BACKOFFICE.md).

- [x] Console `/admin` séparée, sessions admin 12 h, rôles et permissions serveur
- [x] Tableau de bord (MRR, encaissements, conversion), utilisateurs, abonnements, paiements, services, journal
- [x] Actions sensibles avec motif et confirmation, audit `ADMIN_ACCESS_DENIED`, aucun accès aux fonds
- [x] Recette : `npm run test:phase24` (68 contrôles) et `npm run test:phase24:e2e` (65 contrôles)

## Phase 25 — Intégration analytique inspirée de Vibe-Trading (faite, déployée)

Détail complet : [`docs/PHASE25-AUDIT-VIBE-TRADING.md`](./docs/PHASE25-AUDIT-VIBE-TRADING.md) et [`docs/PHASE25-INTEGRATION-VIBE-TRADING.md`](./docs/PHASE25-INTEGRATION-VIBE-TRADING.md).

- [x] Audit Vibe-Trading, sélection des modules de calcul MIT, aucun code d'exécution généré ni courtier repris
- [x] Service Python sans état `analytics/` (moteur déterministe, jeton `X-Analytics-Token`, aucune base ni LLM)
- [x] 5 agents Express : Market Research, Model Validation, Risk Management, Quantitative Analysis, Report Generation
- [x] Quotas analytiques par plan, stockage `analyticsRuns`, lecture admin en lecture seule, export RGPD
- [x] Service déployé sur Render (`usdt-growth-analytics`), `ANALYTICS_ENABLED=true`, timeout 60 s
- [x] Recette : `npm run test:phase25` (18), `npm run test:phase25:engine` (7), `npm run test:phase25:e2e` (31 en local et en production)
- [x] Nettoyer les comptes DEMO créés en production par la recette e2e (5 anciens comptes supprimés le 29/12/2026, sauvegarde JSON dans `backups/`, script `scripts/delete-demo-accounts.mjs`)

## Travail restant (état décembre 2026)

### À faire maintenant (sans domaine)

1. [x] Supprimer les comptes DEMO créés en production par la recette phase 25 — 5 comptes supprimés le 29/12/2026 (base Neon accessible).
2. [ ] Régénérer les secrets exposés pendant le développement (Telegram, Brevo, Neon, Upstash) — procédure prête dans `docs/RUNBOOK.md` §6.1.
3. [ ] Confirmer le déploiement du Worker Cloudflare et ses secrets (`APP_URL`, `SCAN_SECRET`).
4. [ ] NOWPayments : valider un premier paiement Pro et VIP, vérifier l'IPN et le rapprochement manuel — kit prêt : `docs/PAIEMENTS-RECETTE.md`, `npm run payments:preflight` (8/8 le 29/12/2026).
5. [ ] Tests terrain : navigateur, Android et iPhone réels ; vérification visuelle de l'onglet « Analyses » et de l'écran admin — checklist dans `docs/PAIEMENTS-RECETTE.md` §6.
6. [x] Durcissement des coûts : cache CoinGecko 300 s (un seul essai par fenêtre, même en échec), plafonds globaux IA (200/j) et news (300/j) réglables par env, limite de requêtes sur l'authentification (25/min/IP, déjà présente) — `server/engines.ts`, `server/outbound.ts`, tests `npm run test:ops` (20/20), visibles dans `/metrics` (`globalCaps`).
7. [ ] Sauvegarde quotidienne hors site (R2 ou équivalent) et exercice de restauration mensuel — sauvegarde locale et drill existants ; procédure R2 et tableau de suivi dans `docs/EXPLOITATION.md` §2 (compte R2 à créer).
8. [ ] Moniteur uptime externe sur `/healthz`, alertes de quota à 70 %, suivi hebdomadaire de `/metrics` — `npm run ops:check -- https://<url>` prêt (seuil 70 %, 9/9 sur la prod le 29/12/2026) et procédure dans `docs/EXPLOITATION.md` §3 ; moniteur externe à créer.
9. [ ] DPA Brevo/Neon/Render, politique de confidentialité et CGU finalisées — `PRIVACY.md` existant, brouillon `TERMS.md` prêt ; identité du responsable, DPA à conserver et relecture juriste à faire (`docs/EXPLOITATION.md` §4).
10. [x] Protection de `main` et secret scanning GitHub — vérifié le 29/12/2026 : dépôt public, protection de `main` active (push forcé et suppression refusés, appliquée aux admins), secret scanning + push protection + Dependabot actifs ; option : exiger PR et jobs CI (`audit`, `build`, `unit`).
11. [ ] Audit externe, sauvegarde hors ligne des clés, revue juridique et assurance avant d'activer le trading réel et la garde EVM — dossier go/no-go prêt : `docs/FONDS-REELS-GO-NOGO.md`, verrous `false` dans `render.yaml`, contrôle `npm run funds:check` ; audit, copies de clés, juriste et assurance à faire (décision tracée en §7 du dossier).
12. [~] Console admin : 2FA administrateur (TOTP + codes de secours) et exports CSV (utilisateurs, paiements) livrés le 29/12/2026 ; gestion fine des rôles restante.
13. [ ] Analyses : rapports LLM, Monte Carlo basé sur les transactions.
14. [ ] Test de charge avec écritures simultanées sur Neon ; passage multi-instances si la charge le justifie.
15. [ ] Backlog V2 : WebSockets temps réel, exports fiscaux, marketplace de stratégies.

### Reporté à l'achat du domaine

Kit prêt : [`docs/DOMAINE.md`](./docs/DOMAINE.md) et `npm run domain:preflight -- https://<url>` (14 contrôles).

- [ ] Domaine cible, CNAME Render, DNS.
- [ ] Authentification Brevo (SPF, DKIM, DMARC) et `EMAIL_FROM` sur le domaine.
- [ ] `APP_URL` sur le domaine, `npm run mail:preflight` à 6/6, `npm run domain:preflight` à 14/14.
- [ ] Cloudflare Email Routing pour l'adresse de support.

## Après la mise en ligne (exploitation)

- [ ] Suivi quotidien 1re semaine : logs, quotas Neon (CU-hours), Upstash (commandes), Brevo (envois), Render (heures)
- [ ] Alertes de quota à 70 %
- [ ] Sauvegarde restaurée une fois par mois
- [ ] Rotation des clés trimestrielle
- [ ] Backlog V2 : tout-Workers, websockets temps réel, backtesting, exports fiscaux

---

## Risques à surveiller (offre gratuite)

| Risque | Impact | Parade |
| --- | --- | --- |
| Render : 15 min d'inactivité → cold start ~1 min | première visite lente | accepter, ou ping 14 min (720 h/750 h) |
| Render : 750 h partagées | suspension en fin de mois si plusieurs services | un seul service web, pas de staging permanent |
| Neon : 5 min d'inactivité → scale-to-zero | +300 ms sur la 1re requête | pooler + requêtes groupées |
| Neon : 100 CU-hours/mois | suspension si compute 24/7 à 0,25 CU (≈400 h) | usage sporadique, surveiller |
| Upstash : 500 K commandes/mois | rate limiting cassé silencieusement | compteurs agrégés, pas un hit par requête |
| Brevo : ~300 e-mails/jour | vérifications bloquées | file d'attente + renvoi différé |
| Cloudflare Workers : `node:fs` éphémère | perte de données si l'on y déplace le serveur | garder Render pour l'API |
| Aucun SLA sur les offres gratuites | indisponibilité | statut « beta », page de statut, plan de montée chiffré |

## Ordre recommandé

Phases 1 → 2 → 4.1/4.2 (sécurité minimale avant toute donnée réelle) → 3 (produit) →
4.3–4.6 (durcissement) → 5 → 6 → 7 → 8 → 9 → 19 à 25 (faites).
La suite est décrite dans « Travail restant (état décembre 2026) » : d'abord les
tâches sans domaine, puis le domaine à l'arrivée d'un sponsor ou investisseur.

La sécurité n'est pas un lot final : les points 4.1 et 4.2 doivent être faits **avant**
d'accepter le premier compte réel, les autres avant l'ouverture publique.
