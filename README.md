# Growth Agent for USDT

Plateforme personnelle d'intelligence des opportunités crypto, d'analyse de marché et de
suivi du capital **non dépositaire**.

- **Front** : React 19 + Vite 8 + Tailwind 4, PWA (`vite-plugin-pwa`), 5 langues (`src/lib/i18n.ts`).
- **API** : Express 4 dans `server.ts` (~2 200 lignes), modules dans `server/`.
- **Stockage actuel** : fichier JSON local `data/usdt_growth_store.json` — **preview uniquement**,
  perdu à chaque redéploiement (voir `ROADMAP.md`, phase 2).
- **IA** : Gemini via `server/gemini.ts`.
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
| `SCAN_TRIGGER_SECRET` | pour les scans planifiés | secret partagé de `POST /api/v1/internal/run-scheduled-scans` |
| `APP_URL` | oui | URL publique (liens d'e-mail, canonical) |
| `DATABASE_URL` | oui en prod | PostgreSQL (Neon) ; sans elle, mode mémoire volatile |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | recommandé | rate limiting distribué ; sinon compteur mémoire local |
| `DATABASE_POOL_MAX` | non | défaut `5` |
| `PORT` | non | défaut `3000` |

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

```bash
npm run build
npm start &          # ou npm run dev
npm run test:qa
```

Il n'existe pas encore de suite de tests unitaires : `test:qa` est le seul test automatisé.
Les tests d'intégration API arrivent en phase 7.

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

## Vérification de l'environnement

- `GET /healthz` — le processus répond (sonde de vie Render).
- `GET /readyz` — PostgreSQL et Upstash réellement joignables ; `503` sinon (sonde de
  disponibilité).
- `GET /api/v1/security/readiness` (authentifié) — secrets persistants, fournisseur
  d'e-mail, drivers de stockage et de rate limiting.

## Déploiement

Cible : Render (API) + Cloudflare (SPA et planification) + Neon + Upstash + Brevo.
Voir phases 8 et 9 de [`ROADMAP.md`](./ROADMAP.md).

## Sécurité

Aucun secret ne doit être commité : `.gitignore` exclut déjà `.env*` et `data/`.
L'unicité des e-mails (insensible à la casse) est garantie par un index unique en base,
pas seulement par la logique applicative.
La phase 4 de la roadmap détaille le durcissement (fail-fast des secrets, CSP, sessions
révocables, RGPD).
