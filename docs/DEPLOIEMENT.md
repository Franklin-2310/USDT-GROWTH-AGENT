# Déploiement — phase 8

Objectif : l'application tourne sur Internet, sans PC allumé, sans dépense.

```
Navigateur ──HTTPS──> Render (Express + React) ──> Neon (PostgreSQL)
                             │  │  └──> Upstash (compteurs de débit)
                             │  └─────> Brevo (e-mails par API HTTPS)
                             └────────> Binance (bougies publiques)

Cloudflare Worker (cron horaire) ──POST──> Render : run-scheduled-scans
```

| Service | Rôle | Offre gratuite |
| --- | --- | --- |
| Render | serveur web | 750 h/mois, veille après 15 min sans trafic |
| Neon | base PostgreSQL | 0,5 Go, mise en veille après 5 min |
| Upstash | Redis REST | 10 000 commandes/jour |
| Brevo | e-mails | 300 messages/jour |
| Cloudflare Workers | cron des scans | 100 000 requêtes/jour |

Un seul service Render suffit : les 750 h couvrent un mois de 31 jours (744 h).
Un second service (préproduction) ferait dépasser le quota — voir la phase 7.

---

## Étape 1 — Générer les secrets

Quatre valeurs différentes, jamais réutilisées :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # SESSION_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # ENVELOPE_MASTER_KEY
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"   # SCAN_TRIGGER_SECRET
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"   # INGEST_SECRET
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"   # METRICS_TOKEN
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"   # BREVO_WEBHOOK_TOKEN
```

Notez-les dans un gestionnaire de mots de passe. Une clé perdue ne se
reconstruit pas : `ENVELOPE_MASTER_KEY` ouvre les clés d'exchange chiffrées.

## Étape 2 — Neon

1. Créer un projet, région proche de Render (Francfort).
2. **Connect** → copier la chaîne **poolée** (l'hôte contient `-pooler`).
3. Ajouter `?sslmode=verify-full` à la fin.

Le schéma s'applique tout seul au premier démarrage (`db/schema.sql`).

## Étape 3 — Upstash

1. Créer une base Redis, région proche de Render.
2. Onglet **REST API** : copier `UPSTASH_REDIS_REST_URL` et `..._TOKEN`.

Sans Upstash, le serveur démarre quand même, avec un compteur local : les
limites deviennent approximatives dès qu'il y a plusieurs instances.

## Étape 4 — Brevo

1. Créer un compte, puis **SMTP & API → API Keys** → copier la clé.
2. **Senders** : ajouter l'adresse d'envoi (`EMAIL_FROM`, par exemple
   `USDT Growth Agent <no-reply@mondomaine.com>`).
3. Sans domaine vérifié, gardez l'adresse de test Brevo : les envois partent,
   mais la délivrabilité reste faible et `npm run mail:preflight` échouera sur
   DKIM/DMARC. Le domaine est traité à l'étape 10.

## Étape 5 — Render

1. **New → Blueprint**, choisir le dépôt `USDT-GROWTH-AGENT`.
2. Render lit `render.yaml` et demande les variables marquées `sync: false`.
   Remplir avec les valeurs des étapes 1 à 4.
3. Laisser `APP_URL` vide pour l'instant.
4. **Apply**. Premier build : environ 5 minutes.
5. Dans **Logs**, attendre `server_started`. Si le serveur refuse de démarrer,
   la raison exacte s'affiche (secret absent, trop court ou identique à un autre).

## Étape 6 — Adresse publique

1. Copier l'adresse du service, du type `https://usdt-growth-agent.onrender.com`.
2. **Environment** → `APP_URL` = cette adresse, sans barre finale.
3. **Manual Deploy → Deploy latest commit** (les liens d'e-mail en dépendent).

Vérification :

```bash
BASE=https://usdt-growth-agent.onrender.com
curl -s -o /dev/null -w "%{http_code}\n" $BASE/healthz          # 200
curl -s -o /dev/null -w "%{http_code}\n" $BASE/readyz           # 200 : base joignable
curl -s -o /dev/null -w "%{http_code}\n" $BASE/metrics          # 401 sans jeton
curl -sI $BASE | grep -i strict-transport-security              # HSTS présent
```

Le premier appel après une veille prend 30 à 50 secondes : Render réveille le
service. C'est normal sur l'offre gratuite.

## Étape 7 — Worker Cloudflare (scans planifiés)

Le plan gratuit de Render n'a pas de Cron Job. Le Worker s'en charge.

```bash
cd deploy/cloudflare-cron
npx wrangler login
npx wrangler deploy
npx wrangler secret put APP_URL       # https://usdt-growth-agent.onrender.com
npx wrangler secret put SCAN_SECRET   # = SCAN_TRIGGER_SECRET de Render
```

Planification : `0 * * * *`, chaque heure. Le serveur décide lui-même quels
comptes sont dus (6 h, 12 h ou 24 h) et ignore les autres : un appel horaire ne
provoque pas de scans en trop.

Contrôle manuel :

```bash
curl -s -X POST "https://usdt-growth-agent-cron.<compte>.workers.dev/?token=<SCAN_SECRET>"
# {"ok":true,"scanned":…,"skipped":…}
```

Journal : `npx wrangler tail`. Un échec y apparaît en `scan_cron_failed`.

## Étape 8 — Webhook Brevo

1. Brevo → **Transactional → Settings → Webhooks**.
2. URL : `https://usdt-growth-agent.onrender.com/api/v1/webhooks/brevo?token=<BREVO_WEBHOOK_TOKEN>`.
3. Événements : délivré, ouvert, clic, rebond, plainte, blocage.

Sans jeton, la route répond 401 : c'est voulu.

## Étape 9 — Recette sur l'adresse publique

```bash
BASE=https://usdt-growth-agent.onrender.com
QA_BASE_URL=$BASE npm run test:qa
QA_BASE_URL=$BASE npm run test:load
BASE_URL=$BASE node tests/idor_check.mjs   # ou IDOR_BASE_URL=$BASE
```

Attention : `test:qa` a besoin du code de vérification dans la réponse. Il ne
fonctionne que sans fournisseur d'e-mail. Sur la production Render, Brevo est
configuré : la QA s'arrête à la vérification d'adresse. Faites-la plutôt sur un
service temporaire sans `BREVO_API_KEY`, ou créez un compte à la main et lisez
le code dans la boîte mail.

Contrôles manuels, à faire une fois :

- Inscription réelle, e-mail reçu, lien et code corrects.
- Connexion, navigation dans les cinq langues, bascule clair/sombre.
- Ajout d'un exchange en lecture seule, refus d'une clé avec droit de retrait.
- `/metrics` avec `x-metrics-token`, puis injection de panne
  (`POST /api/v1/internal/diagnostics/fault`) pour voir l'alerte Telegram.
- Coupure d'un scan : l'erreur doit apparaître dans les journaux.

## Étape 10 — Domaine et e-mail (optionnel mais recommandé)

Kit complet, ordre exact et retour arrière : [`DOMAINE.md`](./DOMAINE.md).
Résumé :

1. Acheter le domaine chez Cloudflare Registrar (prix coûtant, DNS inclus).
2. Render → **Settings → Custom Domains** → ajouter `app.mondomaine.com`.
   Render donne l'enregistrement CNAME à créer chez Cloudflare (mode « DNS only »).
3. Brevo → **Senders → Domains** → ajouter le domaine, puis créer chez
   Cloudflare les enregistrements DKIM, SPF et DMARC fournis.
4. `APP_URL` = `https://app.mondomaine.com`, puis redéployer.
5. `npm run mail:preflight` doit passer : DKIM, SPF et DMARC présents.
6. `npm run domain:preflight -- https://app.mondomaine.com` doit passer : 14/14.

Sans domaine, tout fonctionne : le lien reste en `.onrender.com` et certains
messages finissent en indésirables.

---

## Ce qui peut casser, et quoi faire

| Symptôme | Cause probable | Action |
| --- | --- | --- |
| Démarrage refusé, code 1 | secret absent, court ou dupliqué | lire le message, régénérer, redéployer |
| `/readyz` en 503 | `DATABASE_URL` faux ou base en veille | vérifier la chaîne poolée, réveiller Neon |
| Site lent au premier clic | veille Render | attendre 50 s, ou passer au plan payant |
| E-mails absents | quota Brevo, expéditeur non validé | voir `/metrics`, section `outbound` |
| Scans non exécutés | Worker non déployé, secret différent | `npx wrangler tail`, comparer les secrets |
| Alertes Telegram muettes | `OPS_TELEGRAM_CHAT_ID` vide | renseigner la variable, redéployer |

Retour arrière : Render → **Deploys** → choisir un déploiement antérieur →
**Redeploy**. Le code est versionné sur GitHub ; un `git revert` puis un push
suffit pour un retour propre.

Sauvegardes : `npm run backup` (dump PostgreSQL), procédure complète dans
[`RUNBOOK.md`](./RUNBOOK.md).

## Après la mise en ligne

- Régénérer tous les secrets qui ont circulé en clair pendant le développement
  (Telegram, Brevo, Neon, Upstash) : ils sont dans l'historique du chat.
- Brancher le moniteur d'uptime externe (case ouverte de `ROADMAP.md`).
- Surveiller `/metrics` une fois par semaine : erreurs 5xx, latence, quota Brevo.
- Laisser la veille Render active : elle protège le quota de 750 h.

## Variables, en un tableau

| Variable | Obligatoire | Où la trouver |
| --- | --- | --- |
| `NODE_ENV` | oui (`production`) | fixée par `render.yaml` |
| `APP_URL` | oui | adresse Render, ou domaine |
| `SESSION_SECRET` | oui | étape 1 |
| `ENVELOPE_MASTER_KEY` | oui | étape 1, différente de la précédente |
| `DATABASE_URL` | oui | Neon, chaîne poolée + `sslmode=verify-full` |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` | non | étape 3 |
| `BREVO_API_KEY` | oui pour les e-mails | étape 4 |
| `EMAIL_FROM` | oui pour les e-mails | étape 4 |
| `BREVO_WEBHOOK_TOKEN` | oui pour le webhook | étape 1 |
| `SCAN_TRIGGER_SECRET` | oui pour les scans | étape 1, identique dans le Worker |
| `INGEST_SECRET` | non | étape 1 |
| `METRICS_TOKEN` | oui pour `/metrics` | étape 1 |
| `OPS_TELEGRAM_CHAT_ID` | non | identifiant de conversation |
| `TELEGRAM_BOT_TOKEN` | non | @BotFather |
| `GEMINI_API_KEY` | non | Google AI Studio |
