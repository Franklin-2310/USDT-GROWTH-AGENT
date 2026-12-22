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

## Rotation de la clé d'enveloppe

Les secrets exchange et le `chat_id` Telegram sont chiffrés avec
`ENVELOPE_MASTER_KEY` (AES-256-GCM, AAD lié au compte). La rotation utilise une
double clé :

1. Générer une nouvelle clé de 32 octets (64 caractères hexadécimaux).
2. Dans Render (ou `.env` en local) : mettre l'ancienne valeur dans
   `ENVELOPE_MASTER_KEY_PREVIOUS` et la nouvelle dans `ENVELOPE_MASTER_KEY`.
   La clé précédente doit être valide et différente des autres clés
   (`auditSecrets()` refuse une clé trop courte ou identique).
3. Redémarrer le serveur : les anciennes enveloppes restent lisibles grâce au
   repli sur la clé précédente.
4. Re-chiffrer les données stockées : `npm run rotate:envelopes` (ajouter
   `--dry-run` pour compter sans écrire). Le script re-chiffre les enveloppes
   des tables `users` (`telegramChatIdEncrypted`), `exchanges`,
   `realConnections` (`encryptedCredentialsRef`) et `custodyKeys`
   (`encryptedPrivateKey`, phase 17). Il signale toute enveloppe illisible et
   sort en code 1 si sa clé précédente ne correspond pas.
5. Vérifier qu'aucune enveloppe n'est illisible, puis **retirer**
   `ENVELOPE_MASTER_KEY_PREVIOUS` et redémarrer.

Sans `DATABASE_URL` (mode mémoire), il n'y a rien à re-chiffrer. Ne jamais
retirer l'ancienne clé avant d'avoir exécuté l'étape 4.

## Clés privées du wallet en garde EVM (phase 17)

- Clé secp256k1 de 32 octets tirée par `crypto.randomBytes`, adresse dérivée
  par keccak-256 (`@noble/curves`, `@noble/hashes`).
- Clé chiffrée avec `ENVELOPE_MASTER_KEY` (AES-256-GCM) et une AAD liée au
  compte et au wallet (`custody:evm:<walletId>`), stockée dans `custodyKeys`.
- Jamais renvoyée au client, jamais exportée en RGPD, jamais journalisée.
- Suppression de compte refusée tant qu'un wallet EVM a un solde ou un
  transfert en attente : détruire la clé rendrait les fonds inaccessibles.
- Aucun export de clé ni sauvegarde hors ligne dans cette étape : la perte de
  la base ou de la clé maîtresse entraîne la perte des fonds. Un audit externe
  et une revue juridique restent nécessaires avant des montants importants.

## Détection de secrets (gitleaks)

Le dépôt contient `.gitleaks.toml` (règles par défaut + règle maison pour les
variables applicatives) et un hook pré-commit `.githooks/pre-commit`.

- Installer le hook dans le clone local : `npm run hooks:install`
  (`git config core.hooksPath .githooks`).
- Contrôler les fichiers indexés : `npm run secrets:staged`.
- Scanner tout le dépôt (28 commits contrôlés, 0 fuite au 22/12/2026) :
  `npm run secrets:scan`.
- Les chemins `.env.example`, `docs/`, `tests/`, `qa/` et le smoke cron sont
  autorisés par allowlist (valeurs factices uniquement). Le fichier `.env`
  n'est jamais suivi (`.gitignore`).
- Le binaire `gitleaks` est cherché dans le `PATH`, puis dans
  `~/gitleaks-bin/gitleaks.exe` sous Windows.

**État GitHub au 22/12/2026** : le jeton `gh` fonctionne pour le compte
`Franklin-2310` (droits admin sur le dépôt privé). 14 secrets de production
sont enregistrés dans GitHub Actions (`gh secret list`). Les permissions par
defaut de `GITHUB_TOKEN` sont déjà en lecture (`read`). En revanche, le dépôt
est privé sur l'offre GitHub Free : l'API refuse le *secret scanning*
(`422 Secret scanning is not available for this repository`) et la protection
de `main` (`403 Upgrade to GitHub Pro or make this repository public`).

## Protection de `main` (bloquée par GitHub Free)

Le dépôt distant `Franklin-2310/USDT-GROWTH-AGENT` est privé et rattaché à une
offre GitHub gratuite. Pour activer ces réglages, passer le compte à GitHub Pro
ou rendre le dépôt public, puis appliquer :

1. Settings → Branches → Add branch ruleset (ou « Add classic branch protection »).
2. Branche : `main`. Cocher :
   - Require a pull request before merging (1 approbation) ;
   - Require status checks to pass : `Dépendances (audit high/critical)`,
     `Install, typecheck, build`, `Analyse statique (javascript-typescript)` ;
   - Require branches to be up to date before merging ;
   - Block force pushes et Do not allow deleting the branch.
3. Settings → Code security : activer **Secret scanning** et **Push protection**,
   et vérifier que CodeQL est bien en « default setup » ou en workflow.
4. Settings → Actions : déjà limité (`default_workflow_permissions: read`,
   `can_approve_pull_request_reviews: false`).

## Checklist OWASP ASVS niveau 2 (revue finale)

Cocher après relecture du code, pas seulement parce que la fonctionnalité existe.

- [x] V1 Architecture : application découpée ; wallet en garde EVM avec clé privée chiffrée AES-256-GCM (AAD) et aucun dépôt hors wallet en garde.
- [x] V2 Authentification : mot de passe 10+ caractères, scrypt N=2^15, blocage
      progressif, TOTP ±1 pas avec anti-rejeu.
- [x] V3 Sessions : jeton opaque 256 bits, empreinte HMAC en base, expiration
      7 jours, révocation par appareil et « tous les autres appareils ».
- [x] V4 Contrôle d'accès : routes à identifiant filtrées par `userId`, test IDOR
      automatisé (`npm run test:idor`, 21 contrôles). Les routes robots, ordres
      réels, connexions réelles et positions simulées n'ont pas de ressource
      DEMO de B : elles sont couvertes par un contrôle d'identifiant inconnu et
      par le filtre `userId` dans le code ; à compléter avec un compte réel
      quand une connexion réelle de test existera.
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
