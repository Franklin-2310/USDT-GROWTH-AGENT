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
| `SESSION_SECRET` | oui en prod | signature des sessions ; sinon clé éphémère |
| `ENVELOPE_MASTER_KEY` | oui en prod | chiffrement des clés API exchange |
| `GEMINI_API_KEY` | selon usage | appels Gemini |
| `RESEND_API_KEY` ou `BREVO_API_KEY` | pour l'e-mail | vérification d'adresse, reset |
| `EMAIL_FROM` | pour l'e-mail | expéditeur affiché |
| `APP_URL` | oui | URL publique (liens d'e-mail, canonical) |
| `PORT` | non | défaut `3000` |

Génération d'un secret :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Commandes

| Commande | Effet |
| --- | --- |
| `npm run dev` | serveur Express + Middleware Vite (HMR) |
| `npm run build` | build du SPA dans `dist/`, avec assets PWA et copie de `src/assets` |
| `npm start` | serveur Express en mode production (sert `dist/`) |
| `npm run lint` | `tsc --noEmit` |
| `npm run test:qa` | audit E2E / SEO / WCAG — **exige `dist/` et un serveur déjà lancé** |

```bash
npm run build
npm start &          # ou npm run dev
npm run test:qa
```

Il n'existe pas encore de suite de tests unitaires : `test:qa` est le seul test automatisé.
Les tests d'intégration API arrivent en phase 7.

## Vérification de l'environnement

`GET /api/v1/security/readiness` (authentifié) indique si les secrets persistants et le
fournisseur d'e-mail sont configurés, et quel est le driver de stockage actif.

## Déploiement

Cible : Render (API) + Cloudflare (SPA et planification) + Neon + Upstash + Brevo.
Voir phases 8 et 9 de [`ROADMAP.md`](./ROADMAP.md).

## Sécurité

Aucun secret ne doit être commité : `.gitignore` exclut déjà `.env*` et `data/`.
La phase 4 de la roadmap détaille le durcissement (fail-fast des secrets, CSP, sessions
révocables, RGPD).
