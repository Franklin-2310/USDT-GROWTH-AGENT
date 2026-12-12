# Sécurité — politique et chaîne logicielle

## Signaler une vulnérabilité

Ne pas ouvrir d'issue publique. Écrire à l'exploitant du service (adresse de
contact à compléter dans [PRIVACY.md](./PRIVACY.md)). Réponse visée sous 72 h.
Merci d'indiquer la version, les étapes de reproduction et l'impact estimé.

## Chaîne logicielle (phase 4.6)

| Garde-fou | Où | Bloque la fusion si… |
|---|---|---|
| Dépendances | `.github/workflows/ci.yml`, job `audit` | au moins une vulnérabilité `high` ou `critical` (`npm audit --audit-level=high`) |
| Lockfile | même job, étape « Lockfile cohérent » | `package-lock.json` est modifié par `npm ci` (fichier absent ou désynchronisé) |
| Types et build | job `build` | `tsc --noEmit` échoue, ou `vite build` échoue |
| Analyse statique | `.github/workflows/codeql.yml` | CodeQL trouve une erreur de sécurité sur la PR |
| Mises à jour | `.github/dependabot.yml` | rien : Dependabot ouvre des PR, la CI arbitre |

Installation reproductible partout : `npm ci` (jamais `npm install` en CI), avec
`package-lock.json` commité. Le fichier `package.json` contient un `overrides`
sur `ws` : la version imposée corrige la faille de mémoire de `ccxt`, et le
build vérifie que rien n'est cassé.

Les avis `moderate` restants viennent de la chaîne de build PWA
(`vite-plugin-pwa` → `workbox-build` → `glob` → `minimatch`). Ils ne concernent
que la génération du site, pas le code servi, et la seule correction proposée
serait une rétrogradation majeure. À réévaluer à chaque montée de
`vite-plugin-pwa`.

## Protection de `main` (à faire après création du dépôt distant)

Aucun dépôt distant n'est configuré à ce jour : ces réglages se posent dans
GitHub, une seule fois.

1. Settings → Branches → Add branch ruleset (ou « Add classic branch protection »).
2. Branche : `main`. Cocher :
   - Require a pull request before merging (1 approbation) ;
   - Require status checks to pass : `Dépendances (audit high/critical)`,
     `Install, typecheck, build`, `Analyse statique (javascript-typescript)` ;
   - Require branches to be up to date before merging ;
   - Block force pushes et Do not allow deleting the branch.
3. Settings → Code security : activer **Secret scanning** et **Push protection**
   (public), et vérifier que CodeQL est bien en « default setup » ou en workflow.
4. Settings → Actions : limiter `GITHUB_TOKEN` au minimum (`contents: read`, déjà
   posé dans les workflows).

## Checklist OWASP ASVS niveau 2 (revue finale)

Cocher après relecture du code, pas seulement parce que la fonctionnalité existe.

- [x] V1 Architecture : application découpée, aucune clé privée ni dépôt de fonds.
- [x] V2 Authentification : mot de passe 10+ caractères, scrypt N=2^15, blocage
      progressif, TOTP ±1 pas avec anti-rejeu.
- [x] V3 Sessions : jeton opaque 256 bits, empreinte HMAC en base, expiration
      7 jours, révocation par appareil et « tous les autres appareils ».
- [x] V4 Contrôle d'accès : routes à identifiant filtrées par `userId`, test IDOR
      automatisé (`npm run test:idor`).
- [x] V5 Validation : longueurs et types vérifiés, corps JSON limité à 100 Ko.
- [x] V6 Chiffrement : AES-256-GCM avec AAD lié au compte (secrets exchange,
      `chat_id` Telegram), TLS vers Neon.
- [x] V7 Erreurs et logs : messages neutres côté client, `server/logSafety.ts`
      masque e-mails, jetons et clés.
- [x] V8 Protection des données : export et suppression de compte, conservation
      décrite dans `PRIVACY.md`.
- [x] V9 Communications : HSTS derrière proxy HTTPS, cookies `Secure` +
      `SameSite=None` en HTTPS, CSRF par en-tête sur session cookie.
- [x] V10 Code malveillant : CSP stricte en production (`script-src 'self'`),
      `X-Frame-Options: DENY`, dépendances auditées.
- [x] V11 Logique métier : quotas par compte (10 exchanges, 50 scans/jour),
      permissions exchange limitées à la lecture.
- [x] V12 Fichiers : aucun téléversement de fichier dans l'application.
- [x] V13 API : erreurs typées (`code`), authentification requise sur `/api/v1`.
- [x] V14 Configuration : démarrage refusé en production sans
      `SESSION_SECRET` / `ENVELOPE_MASTER_KEY`, `x-powered-by` retiré.
- [ ] Reste à faire hors code : DPA Brevo/Neon/Render, politique de
      confidentialité relue par un juriste, moniteur d'uptime, sauvegarde hors
      site.

## Porte de sortie de la phase 4

- [x] Démarrage refusé sans secrets en production (`assertProductionSecrets`).
- [x] Test IDOR vert (`npm run test:idor`).
- [x] CSP présente en production.
- [x] Audit des dépendances sans `high`/`critical`.
- [x] Restauration de sauvegarde testée (`npm run restore:drill`).
- [x] Checklist ASVS L2 remplie (revue ci-dessus).
