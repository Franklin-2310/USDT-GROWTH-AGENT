# Phase 24 — Console d'administration (maquette V1)

Back-office privé pour le cahier des charges V2.0. Console séparée du site client,
servie par le même dépôt et le même serveur.

## 1. Choix de mise en œuvre

- **Deux entrées front** : `index.html` (client) et `admin.html` (console).
  Le build Vite produit `dist/index.html` et `dist/admin.html`.
- **Routes** : page `/admin` (et `/admin.html`, `/admin/*`) ; API `/api/admin/*`.
  L'API admin est hors du préfixe client `/api/v1` et hors de son middleware
  d'authentification.
- **Session admin séparée** : jeton Bearer stocké haché dans `adminSessions`,
  TTL 12 h, conservé en `sessionStorage` de l'onglet. Un jeton client n'ouvre
  aucune route admin (401). Un jeton admin n'ouvre aucune route client.
- **Aucun compte par défaut** : le premier super administrateur est créé au
  démarrage seulement si aucun admin n'existe et si `ADMIN_BOOTSTRAP_EMAIL` et
  `ADMIN_BOOTSTRAP_PASSWORD` sont valides. La politique de mot de passe client
  s'applique (12 caractères minimum, complexité, sans le début de l'e-mail).
- **Invisibilité** : aucun lien, aucune entrée de menu, aucune donnée admin sans
  session admin. Autorisations vérifiées côté serveur sur chaque route.

## 2. Rôles et permissions

Permissions : `dashboard.view`, `users.view`, `users.act`, `subscriptions.view`,
`subscriptions.grant`, `payments.view`, `services.view`, `audit.view`,
`admins.manage`.

| Rôle | Dashboard | Utilisateurs (voir / agir) | Abonnements (voir / offrir) | Paiements | Services | Journal | Analyses | Paramètres admins |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Super administrateur | oui | oui / oui | oui / oui | oui | oui | oui | oui | oui |
| Business | oui | oui / non | oui / oui | oui | non | non | non | non |
| Support | oui | oui / oui | oui / non | oui | non | non | non | non |
| Technique | oui | non / non | non / non | non | oui | non | non | non |
| Auditeur | oui | oui / non | oui / non | oui | non | oui | oui | non |

- Les actions sensibles exigent un motif (5 à 300 caractères) et une case de
  confirmation. Chaque action est journalisée (acteur masqué, date, action,
  objet, motif, résultat).
- Un accès refusé par permission est journalisé (`ADMIN_ACCESS_DENIED`).
- Le dernier super administrateur actif ne peut pas être désactivé.
- **Aucune permission de fonds** : pas de déplacement de fonds, pas de clés
  privées, pas d'activation du trading réel ou de la garde, pas d'ordre pour un
  client. `REAL_TRADING_ENABLED` et `CUSTODY_EVM_ENABLED` ne sont pas modifiables
  depuis la console.

## 3. Fonctionnalités livrées

- **Tableau de bord** : inscrits réels (comptes DEMO séparés), abonnés payants
  actifs, MRR normalisé sur 30 jours, encaissements, conversion, série MRR,
  notes méthodologiques (remises, DEMO exclus, accès offerts exclus, « inconnu »
  si aucune mesure).
- **Utilisateurs** : recherche, filtres (plan effectif, statut ACTIVE /
  SUSPENDED / DEMO), pagination, fiche (plan, limites, consommation), suspension
  (sessions révoquées, connexion refusée `403 ACCOUNT_SUSPENDED`), réactivation,
  attribution d'accès offert (Pro ou VIP, durée bornée à 366 jours). La fiche
  affiche aussi les 4 quotas analytiques du jour (validation, marché,
  comparaison, rapport).
- **Abonnements** : abonnements enregistrés avec plan effectif et nombre de
  renouvellements, accès offerts listés séparément, catalogue des plans
  versionné (prix, durée 30 jours, quotas analytiques compris).
- **Paiements** : rapport d'encaissements, en attente, remboursés, échecs,
  anomalies (MISMATCH, montant différent du catalogue), rapprochement avec
  l'activation, filtres date / plan / statut, pagination. Les accès offerts ne
  comptent jamais comme encaissements.
- **État des services** : Neon et Upstash réellement sondés s'ils sont
  configurés ; les autres services sont `NOT_CONFIGURED` ou `UNKNOWN`, jamais
  « disponible » par défaut. Tâches planifiées : exécutions enregistrées
  uniquement, aucun déclenchement depuis la console. Le service analytique
  Python (phase 25) apparaît aussi : `NOT_CONFIGURED` s'il est désactivé ou
  mal configuré, `DEGRADED` si son disjoncteur est ouvert, `UNKNOWN` sinon. La
  console ne l'appelle pas.
- **Journal** : filtres acteur / action / période, pagination, aucun secret.
- **Analyses** (phase 25, lecture seule) : dernières analyses du service
  analytique (`GET /api/admin/analytics/runs`), limite 25/50/100, date,
  utilisateur, type, titre, marché, moteur, drapeaux, mention simulation.
  Permission `audit.view` (Super administrateur, Auditeur). Aucune écriture,
  aucun secret, aucun jeton. Les analyses restent séparées du moteur de confiance.
- **Paramètres** : création d'administrateurs (rôle, mot de passe), activation
  / désactivation, changement de rôle, réinitialisation de la MFA d'un
  administrateur, colonne MFA.
- **Ma sécurité (2FA)** : MFA TOTP optionnelle par administrateur (setup avec
  secret et lien `otpauth`, activation avec code à 6 chiffres, 10 codes de
  secours à usage unique affichés une seule fois, désactivation avec mot de
  passe et code). Le secret et les empreintes des codes ne sont jamais renvoyés
  par l'API ni journalisés. À la connexion, si la MFA est activée, un code TOTP
  (anti-rejeu par pas de temps) ou un code de secours est exigé ; sinon `403`
  avec `mfaRequired: true`. Un super administrateur peut réinitialiser la MFA
  d'un autre administrateur (`ADMIN_MFA_RESET`), ce qui révoque ses sessions.
- **Exports CSV** : boutons « Exporter en CSV » dans Utilisateurs et Paiements.
  `GET /api/admin/export/users.csv` (permission `users.view`) et
  `GET /api/admin/export/payments.csv` (permission `payments.view`). Mêmes
  filtres que les listes ; toutes les pages sont parcourues (100 lignes par
  page). Format : séparateur `;`, BOM UTF-8, en-tête et fins de ligne CRLF,
  échappement RFC 4180, neutralisation des formules tableur (`=`, `+`, `-`,
  `@`, tabulation, retour chariot). En-têtes `Content-Disposition:
  attachment` et `Cache-Control: no-store`. Chaque export est journalisé
  (`ADMIN_EXPORT_CSV`).

### Routes API admin

`POST /api/admin/auth/login`, `GET /api/admin/auth/me`, `POST /api/admin/auth/logout`,
`POST /api/admin/auth/mfa/setup`, `POST /api/admin/auth/mfa/enable`,
`POST /api/admin/auth/mfa/disable`, `GET /api/admin/dashboard`,
`GET /api/admin/users`, `GET /api/admin/users/:id`,
`GET /api/admin/export/users.csv`, `GET /api/admin/export/payments.csv`,
`POST /api/admin/users/:id/suspend`, `POST /api/admin/users/:id/reactivate`,
`POST /api/admin/users/:id/grant-plan`, `POST /api/admin/grants/:id/revoke`,
`GET /api/admin/subscriptions`, `GET /api/admin/payments`,
`GET /api/admin/services`, `GET /api/admin/audit`, `GET /api/admin/settings`,
`POST /api/admin/admins`, `PATCH /api/admin/admins/:id`,
`POST /api/admin/admins/:id/reset-mfa`.

## 4. Fichiers

- `admin.html`, `src/admin/main.tsx`, `src/admin/AdminApp.tsx`
- `server/admin.ts` (moteur pur : rôles, MRR, filtres, rapports)
- `server/store.ts` (tables `adminUsers`, `adminSessions`, `adminAuditEvents`,
  `planGrants`, champs de suspension), `server/plans.ts` (plan effectif avec
  accès offerts), `src/types/domain.ts`
- `server.ts` (routes `/api/admin/*`, `requireAdmin`, bootstrap, service de
  `/admin`, `robots.txt`)
- `vite.config.ts` (entrée `admin`, exclusion du cache PWA et du repli SPA)
- `tests/phase24_admin_check.ts`, `tests/phase24_admin_e2e_check.mjs`

## 5. Tests exécutés

- `npx tsc --noEmit` : OK.
- `npm run build` : OK, `dist/admin.html` produit ; le service worker client ne
  précache ni `admin.html` ni `assets/admin-*`.
- `npm run test:phase24` : **78/78** (rôles, permissions, motifs, MRR, plan
  effectif, accès offerts, filtres, rapports, anomalies, journal, échappement
  CSV et neutralisation des formules).
- `npm run test:phase24:e2e` : **99/99** sur serveur local en mode production
  mémoire (port 4362), scénarios : refus anonyme et client, connexion super
  administrateur, suspension / réactivation avec effet réel sur la session
  client, accès offert VIP sans encaissement puis révocation, matrice des rôles
  (Support, Auditeur, Technique), protection du dernier super administrateur,
  journal, services, en-têtes SEO, séparation des bundles, exports CSV
  (permissions, en-tête, BOM, filtres, journalisation), 2FA administrateur
  (setup, activation, connexion TOTP, anti-rejeu, code de secours à usage
  unique, désactivation, réinitialisation par le super administrateur),
  déconnexion. Lancer le serveur local avec `UPSTASH_REDIS_REST_URL=` et
  `UPSTASH_REDIS_REST_TOKEN=` vides pour obtenir le statut `NOT_CONFIGURED`
  attendu par le contrôle des services.

Commande e2e (serveur local) :

```bash
npm run build
PORT=4362 DATABASE_URL= BREVO_API_KEY= RESEND_API_KEY= NODE_ENV=production \
  ADMIN_BOOTSTRAP_EMAIL=admin@example.test \
  ADMIN_BOOTSTRAP_PASSWORD='Bootstrap#2026xSecure' npx tsx server.ts
# autre terminal :
PHASE24_BASE_URL=http://127.0.0.1:4362 \
  PHASE24_ADMIN_EMAIL=admin@example.test \
  PHASE24_ADMIN_PASSWORD='Bootstrap#2026xSecure' \
  npm run test:phase24:e2e
```

## 6. Audit SEO

Vérifié par la recette e2e et le build :

| Point | Résultat |
| --- | --- |
| `GET /admin` | 200, HTML avec `meta robots="noindex, nofollow, noarchive"`, en-tête `X-Robots-Tag: noindex, ...`, `Cache-Control: no-store` |
| `GET /admin.html` | 200, même en-tête `X-Robots-Tag` |
| `robots.txt` | `Disallow: /admin` et `Disallow: /api/admin/` |
| `sitemap.xml` | aucune URL admin |
| Page client `/` | aucun contenu ni lien admin ; balises `index, follow` et données structurées conservées |
| Service worker PWA | `admin.html` et `assets/admin-*` hors pré-cache ; repli de navigation bloqué pour `/^\/admin/` |
| Bundle client | aucun écran admin, aucune route `/api/admin/` |
| Page admin | aucune donnée structurée, aucun lien vers le site client |

Limite : l'indexation réelle n'a pas été observée sur les moteurs de recherche
(audit statique et HTTP local uniquement). Les en-têtes sont posés par le
serveur pour toutes ses réponses `/admin`.

## 7. Audit UX/UI (revue statique du code)

Points présents dans `src/admin/AdminApp.tsx` :

- États explicites : chargement, vide (« Aucun compte ne correspond aux
  filtres », « Aucun paiement sur ce filtre »…), erreur avec `role="alert"`.
- Navigation limitée aux permissions du rôle ; bouton de déconnexion ; mention
  « Session de 12 h, stockée uniquement dans cet onglet ».
- Actions sensibles : motif obligatoire, case « Je confirme », bouton désactivé
  tant que les conditions ne sont pas remplies. Accès offert : mention « aucun
  paiement créé ».
- Formulaires : libellés associés (`<label>`), `autocomplete` adapté
  (`username`, `current-password`, `new-password`), `type="password"`.
- Cibles tactiles `min-h-[44px]`, grilles responsive (`sm:`, `lg:`), tableaux
  dans conteneurs `overflow-x-auto`.
- Libellés en français, vocabulaire du cahier des charges (« Accès offerts »,
  « MRR », « Encaissements confirmés », « Inconnu »).

Limites et points à vérifier manuellement (non vérifiés dans un navigateur) :

- Aucune capture ni parcours visuel : rendu réel des contrastes, des couleurs
  sombres/claires, des tableaux larges sur mobile (360 px) et de la page de
  connexion non observés.
- Ordre de tabulation, focus visible et lecteur d'écran non testés ; les
  attributs ARIA restent limités (erreurs, dialogues implicites).
- Test sur appareil mobile physique non fait.

## 8. Limites connues

- Maquette V1 : pas d'interface de gestion fine des rôles au-delà de
  création / activation / rôle (2FA et export CSV livrés en étape 6,
  améliorations produit).
- La sonde des services dépend des variables d'environnement ; sans clés, les
  services restent `NOT_CONFIGURED` ou `UNKNOWN` (comportement voulu).
- Les paiements affichés sont ceux de NOWPayments enregistrés localement ; les
  rapprochements manuels restent à faire hors console (premier paiement réel à
  valider humainement).
- Aucune opération sur les fonds ni sur le trading réel n'est exposée.
- Aucun commit ni push demandé pour cette phase ; le dossier investisseurs
  reste non suivi.
