# Phase 7 — Recette et durcissement

État au 13 décembre 2026. La phase 7 a deux moitiés : la recette **locale**
(faite) et la préproduction **hébergée** (bloquée, elle demande Render et une
branche Neon).

---

## 1. Ce qui est vérifié, et comment

Tous les chiffres ci-dessous viennent d'exécutions réelles du 13 décembre 2026,
serveur lancé localement, sans fournisseur d'e-mail (le code de vérification est
donc renvoyé dans la réponse).

| Suite | Commande | Résultat |
| --- | --- | --- |
| QA de bout en bout | `npm run test:qa` | **20/20** |
| Accès horizontal (IDOR) | `npm run test:idor` | **14/14** |
| Traductions et RTL | `npm run test:i18n` | **18/18** |
| Charge légère (50 simultanés) | `npm run test:load` | **12/12** |
| Observabilité | `npm run test:phase6` | **39/39** |
| Intégrations externes | `npm run test:phase5` | **24/24** |

### 1.1 Ce que couvre la QA de bout en bout

Inscription, vérification d'adresse, verrou d'accès sans vérification,
onboarding (1 USDT / objectif 50, origine MANUAL), persistance de la langue
(en → pt → ar → fr), exchanges en lecture seule, refus des retraits, transferts
idempotents, réseaux incompatibles, récompenses en attente exclues du capital
confirmé, opportunités non éligibles, export CSV, backtest simulé uniquement,
données de marché périmées neutralisées, manifeste PWA, contraste WCAG AA,
absence de secret dans l'audit, cookie de session et défense CSRF, réinitialisation
de mot de passe avec révocation, suppression de compte.

### 1.2 Ce que couvre le test de charge

- 200 requêtes sur `/healthz`, 50 en parallèle : p95 **412 ms**, 0 erreur 5xx.
- 200 requêtes authentifiées sur `/api/v1/reports` : p95 **281 ms**, aucun 401,
  ce qui montre que la session tient sous concurrence.
- 40 tentatives de connexion d'affilée : **34 refus 429**, 6 réponses 401, aucune 5xx.
  Le limiteur de débit fait son travail.

Réserve : la machine de test est un portable Windows avec un serveur de
développement. Les chiffres serviront de référence, pas de garantie de production.
Le pool Neon est monté à 5 connexions (`DATABASE_POOL_MAX`).

### 1.3 Traductions

97 clés, cinq langues, aucune clé manquante ou en trop, aucun libellé vide,
96 des 97 textes arabes contiennent bien des caractères arabes, seul l'arabe est
en écriture de droite à gauche, et une langue inconnue retombe sur le français.

---

## 2. Revue de sécurité interne (OWASP Top 10)

Revue par lecture du code et tests ciblés. Aucun défaut critique ou haut ouvert.

| Risque | Vérification | Résultat |
| --- | --- | --- |
| Injection SQL | Toutes les requêtes passent par `pg` avec paramètres (`$1`, `$2`). Aucune concaténation de valeur utilisateur. Le seul SQL non paramétré est `db/schema.sql`, un fichier du dépôt. | OK |
| XSS stocké | Aucun `dangerouslySetInnerHTML` dans `src/`. React échappe le texte. Les champs importés passent par une validation stricte (`opportunityIngest`). | OK |
| SSRF | Les appels sortants visent des hôtes fixes (Binance, Telegram, Brevo, Gemini, plateformes CCXT). L'import d'opportunités n'appelle aucune URL fournie : la preuve doit être en `https` mais n'est jamais requêtée. | OK |
| CSRF | En-tête de protection exigé sur les mutations, cookie `SameSite`, vérifié par la QA (« missing CSRF header rejected 403 »). | OK |
| Fixation de session | Jeton opaque de 256 bits émis à la connexion, empreinte HMAC seule en base, révocation au changement de mot de passe. | OK |
| Contrôle d'accès | 14 contrôles IDOR : un compte ne lit ni ne modifie les ressources d'un autre, et l'état de la victime reste intact. | OK |
| Authentification | Blocage progressif (5 échecs → 15 min), comparaison à temps constant, anti-énumération par chronométrage, TOTP avec anti-rejeu. | OK |
| Secrets | Aucun secret dans les exports ni dans l'audit ; journaux masqués (`redactForLog`) ; `.env` non versionné. | OK |
| Déni de service | Limiteur 25/min sur l'authentification, quotas de scans (50/jour), plafonds sortants, corps JSON limité à 100 ko. | OK |
| Composants vulnérables | `npm audit --audit-level=high` en CI, Dependabot, CodeQL. | OK |

Points d'attention, non bloquants :

- Le cache applicatif est par processus : une seule instance serveur. Documenté
  en phase 2, à traiter avant toute montée en charge.
- La CSP est stricte en production seulement. En développement, Vite a besoin de
  code en ligne ; c'est sans effet sur les utilisateurs.
- Aucun test de charge avec de vraies écritures simultanées sur Neon. À faire sur
  la préproduction.

---

## 3. Ce qui reste bloqué : la préproduction

La feuille de route demande un environnement *staging* : branche Neon dédiée et
service Render secondaire, avec `qa_verify.mjs` lancé dessus.

**Pourquoi c'est bloqué** : il n'y a ni dépôt GitHub distant, ni projet Render,
ni branche Neon de préproduction. Deux services Render gratuits partageraient de
toute façon les 750 heures du mois.

**Procédure quand les comptes existeront**

1. Neon : créer une branche `staging` depuis `main`, copier la chaîne poolée.
2. Render : second service, branche `staging`, mêmes variables sauf
   `DATABASE_URL`, `BREVO_API_KEY` vide, `NODE_ENV=production`.
3. Ajouter `STAGING_BASE_URL` et lancer :
   ```bash
   QA_BASE_URL=https://<service-staging>.onrender.com npm run test:qa
   QA_BASE_URL=https://<service-staging>.onrender.com npm run test:load
   ```
4. Ne garder le service de préproduction que le temps de la recette, puis le
   suspendre : chaque heure compte dans le quota.

**Porte de sortie de la phase 7** : aucun défaut critique ou haut ouvert (atteint
en local), QA verte sur staging (à faire après déploiement).

---

## 4. Rejouer la recette en local

```bash
# 1. Construire le front (manifeste PWA, icônes, HTML)
npm run build

# 2. Démarrer un serveur de recette sans envoi d'e-mail
PORT=4338 BREVO_API_KEY= RESEND_API_KEY= DISABLE_HMR=true npx tsx --env-file=.env server.ts

# 3. Dans un autre terminal
QA_BASE_URL=http://127.0.0.1:4338 npm run test:qa
QA_BASE_URL=http://127.0.0.1:4338 npm run test:idor
npm run test:i18n
QA_BASE_URL=http://127.0.0.1:4338 npm run test:load
npm run test:phase6
```

La CI exécute les quatre premières suites à chaque push (travail `qa`), sur un
serveur en mémoire, sans base ni clé externe.
