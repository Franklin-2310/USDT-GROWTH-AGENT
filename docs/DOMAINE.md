# Intégration du domaine — kit prêt à l'emploi

État : **préparé, domaine non acheté**. Reporté jusqu'à l'arrivée d'un sponsor ou
d'un investisseur. Rien à coder le jour J : l'application lit déjà une seule
variable, `APP_URL`, pour toutes ses adresses publiques.

## Choix recommandé

- **Un seul domaine** : `https://app.<domaine>` sert le SPA et l'API (même
  origine). Aucun CORS à ouvrir, cookies et protection CSRF inchangés.
- **Apex et `www`** redirigés vers `app.<domaine>` (règle de redirection
  Cloudflare), pour un seul nom public et une seule session.
- **Registrar** : Cloudflare Registrar (prix coûtant, DNS inclus, ~11 USD/an).
- **TLS** : certificat Render sur le domaine personnalisé. Si le proxy
  Cloudflare est activé, choisir SSL/TLS → **Full (strict)**.

## Ce qui suit déjà `APP_URL`

| Usage | Source | Remarque |
|---|---|---|
| Liens des e-mails (vérification, réinitialisation) | `server.ts` | lu à l'exécution |
| `GET /robots.txt` et `GET /sitemap.xml` | `server.ts` | lus à l'exécution |
| Canonical, hreflang, `og:url`, `og:image` | `vite.config.ts` + `index.html` | **au build** : `APP_URL` doit être posée avant le redéploiement |
| IPN, retour paiement, retour annulation NOWPayments | `server/billing.ts` | construits par paiement, les paiements en cours gardent l'ancienne URL |
| Worker Cloudflare (scans planifiés) | `deploy/cloudflare-cron/worker.mjs` | secret `APP_URL` à changer avec `wrangler` |
| En-tête `HTTP-Referer` OpenRouter | `server/aiProviders.ts` | facultatif |

Aucune autre occurrence de l'adresse Render n'est codée en dur dans le code
applicatif. Les anciennes URL restent valides après le basculement (le service
Render répond toujours sur `.onrender.com`).

## Procédure du jour J (30 à 45 minutes)

1. **Acheter** le domaine chez Cloudflare Registrar.
2. **Render → Settings → Custom Domains** : ajouter `app.<domaine>`. Chez
   Cloudflare, créer l'enregistrement `CNAME` demandé (`app` →
   `usdt-growth-agent-14i3.onrender.com`, mode « DNS only » ou proxy avec
   Full (strict)). Attendre l'état **Certificate Ready**.
3. **Render → Environment** : `APP_URL=https://app.<domaine>` (sans barre
   finale). Enregistrer et redéployer (**necessaire pour le canonical et les
   images de partage**, car le build les fige).
4. **Worker Cloudflare** : `cd deploy/cloudflare-cron` puis
   `npx wrangler secret put APP_URL` (même valeur), garder `SCAN_SECRET`.
5. **Brevo → Senders & Domains** : ajouter le domaine, puis créer les
   enregistrements fournis (DKIM, SPF `include:spf.sendinblue.com`, DMARC
   `_dmarc`). Mettre `EMAIL_FROM` sur `USDT Growth Agent <no-reply@<domaine>>`
   dans Render, puis redéployer.
6. **Brevo → Webhooks** : remplacer l'hôte de l'URL du webhook par le nouveau
   domaine (`https://app.<domaine>/api/v1/webhooks/brevo?token=...`). Le jeton
   ne change pas.
7. **NOWPayments** : rien à régler dans le tableau de bord (l'URL IPN est
   envoyée à chaque paiement). Vérifier un paiement test après basculement.
8. **Redirections Cloudflare** : `http://<domaine>/*` et
   `http://www.<domaine>/*` → `https://app.<domaine>/$1` en 301.
9. **Vérifier**, dans cet ordre :
   ```bash
   npm run domain:preflight -- https://app.<domaine>   # 14 contrôles
   npm run mail:preflight                              # SPF, DKIM, DMARC, sender Brevo
   ```
   Puis à la main : inscription + e-mail reçu avec liens sur le domaine,
   connexion, ajout d'un exchange, un scan manuel, une alerte Telegram.
10. **Optionnel** : Cloudflare Email Routing pour `support@<domaine>`.

## Enregistrements DNS attendus

| Type | Nom | Valeur |
|---|---|---|
| CNAME | `app` | `usdt-growth-agent-14i3.onrender.com` |
| TXT | `@` (SPF) | `v=spf1 include:spf.sendinblue.com ~all` (+ autres fournisseurs existants) |
| TXT | `mail._domainkey` (DKIM) | valeur fournie par Brevo |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@<domaine>` (resserrer vers `p=quarantine` après 2 semaines sans incident) |
| Redirect Rule | apex + `www` | → `https://app.<domaine>/$1` (301) |

## Retour arrière

1. Render → Environment : remettre `APP_URL` sur
   `https://usdt-growth-agent-14i3.onrender.com`, puis redéployer.
2. Worker Cloudflare : `npx wrangler secret put APP_URL` avec l'ancienne valeur.
3. Brevo : remettre l'ancienne URL de webhook et l'ancien `EMAIL_FROM` si besoin.
4. Le domaine et son CNAME peuvent rester en place ; aucune donnée n'est
   touchée. Les liens déjà envoyés vers le domaine continuent de fonctionner
   tant que le domaine personnalisé reste branché.

## Checklist variables

- [ ] `APP_URL` Render = `https://app.<domaine>`
- [ ] `EMAIL_FROM` Render = `no-reply@<domaine>`
- [ ] Worker : `APP_URL` = `https://app.<domaine>`
- [ ] Brevo : webhook sur le nouveau domaine, expéditeur validé
- [ ] `npm run domain:preflight` : 14/14
- [ ] `npm run mail:preflight` : 6/6
- [ ] Parcours réel : inscription, e-mail, connexion, scan, alerte Telegram
