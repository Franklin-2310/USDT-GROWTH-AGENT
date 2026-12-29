# Avant tout fonds réel — dossier de décision go/no-go (étape 5)

Principe : **aucun fonds réel** (trading réel et garde EVM) tant que toutes les
portes ci-dessous ne sont pas vertes. Les quatre drapeaux serveur
(`REAL_TRADING_ENABLED`, `REAL_CAPITAL_ENABLED`, `CUSTODY_WALLET_ENABLED`,
`CUSTODY_EVM_ENABLED`) restent à `false` dans `render.yaml`. Les passer à `true`
est une décision explicite, tracée ici, après audit et avis juridique.

Contrôle automatique : `npm run funds:check` (vérifie les drapeaux, le blueprint
et la présence des documents ; sort en code 1 si un verrou est ouvert).

## 1. Porte technique — verrous et garde-fous

- [ ] `REAL_TRADING_ENABLED=false`, `REAL_CAPITAL_ENABLED=false`,
      `CUSTODY_WALLET_ENABLED=false`, `CUSTODY_EVM_ENABLED=false` dans Render
      → Environment **et** dans `render.yaml`. Vérifier aussi qu'aucune variable
      de même nom n'a été ajoutée à la main dans le tableau de bord Render.
- [ ] `npm run funds:check` sans FAIL.
- [ ] `npm test` vert (toutes les phases, `test:ops`, `test:phase25:engine`).
- [ ] `npm run test:phase23` (56 contrôles), `npm run test:phase17` (garde EVM)
      et `npm run test:idor` verts.
- [ ] `npm run ops:check -- https://usdt-growth-agent-14i3.onrender.com` sans
      WARN ni FAIL.
- [ ] Sauvegarde hors site opérationnelle et exercice de restauration fait
      moins de 30 jours avant (`docs/EXPLOITATION.md` §2).
- [ ] Arrêt d'urgence vérifié : les routes d'arrêt des robots et le
      désarmement du mandat fonctionnent ; procédure dans `docs/RUNBOOK.md`.
- [ ] `/metrics` consultable avec `METRICS_TOKEN` ; alerte Telegram 5xx testée.
- [ ] Plafonds du plan (Pro 200 USDT / 3 positions, VIP 500 USDT / 10 positions)
      et budgets journaliers relus ; aucune limite « illimitée ».

## 2. Porte audit externe

Commande à un auditeur indépendant (sécurité applicative + crypto). Périmètre
minimal proposé :

| Domaine | Points à faire auditer | Preuves à fournir |
|---|---|---|
| Authentification et sessions | scrypt, MFA TOTP + anti-rejeu, codes de secours, révocation, cookie/CSRF | `SECURITY.md`, `npm test`, tests IDOR |
| Paiements | signature IPN HMAC-SHA512, idempotence, contrôle montant/devise, gestion des statuts | `server/billing.ts`, `docs/PAIEMENTS-RECETTE.md`, `test:phase18` |
| Garde EVM | génération et chiffrement de la clé privée, AAD, absence d'export, suppression de compte bloquée | `docs/PHASE17-CUSTODY-EVM.md`, `SECURITY.md`, `test:phase17` |
| Trading réel | conditions d'activation, plafonds, mandats, sorties forcées, arrêt d'urgence | `docs/PHASE23-CAPITAL-REEL.md`, `server/capitalAgent.ts`, `test:phase23` |
| Console admin | rôles, permissions, journal, absence d'accès aux fonds | `docs/PHASE24-BACKOFFICE.md`, `test:phase24` |
| Infrastructure | secrets Render, accès base Neon, sauvegardes, en-têtes, CSP, limites de débit | `render.yaml`, `docs/RUNBOOK.md`, `docs/EXPLOITATION.md`, `ops:check` |
| Dépendances et CI | `npm audit`, CodeQL, Dependabot, protection de `main` | `.github/workflows/`, état GitHub |

Critères de sortie :
- [ ] Rapport d'audit reçu, aucune vulnérabilité critique ou haute ouverte.
- [ ] Correctifs déployés et retestés par l'auditeur (ou risque résiduel accepté
      par écrit).
- [ ] Le commit audité est identifié (empreinte Git) et devient la référence.

## 3. Porte clés et sauvegardes hors ligne

La perte de `ENVELOPE_MASTER_KEY` rend illisibles les clés exchange stockées et
les clés privées des wallets en garde : les fonds deviennent inaccessibles.
Sans `SESSION_SECRET`, toutes les sessions sont invalidées (sans perte de
données). Sans `DATABASE_URL`, plus d'accès à la base.

Procédure de sauvegarde hors ligne (à faire par l'exploitant, jamais dans le
dépôt, le chat ou un fichier non chiffré) :

1. Créer un coffre-fort de mots de passe (Bitwarden, 1Password, KeePass) avec
   double authentification et y enregistrer : `ENVELOPE_MASTER_KEY`,
   `SESSION_SECRET`, `DATABASE_URL`, `BREVO_API_KEY`,
   `NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_IPN_SECRET`, `METRICS_TOKEN`,
   `SCAN_TRIGGER_SECRET`, `INGEST_SECRET`, `TELEGRAM_BOT_TOKEN`,
   `ANALYTICS_SERVICE_TOKEN`.
2. Faire une copie de secours **chiffrée** sur un support hors ligne (clé USB
   chiffrée ou disque au coffre), conservée dans un autre lieu que l'ordinateur
   de travail. Ne jamais imprimer ni envoyer les clés en clair.
3. Noter la date et la personne qui détient chaque copie (tableau ci-dessous).
4. Tester la restauration sur un environnement de test : repartir des seules
   sauvegardes (base + `ENVELOPE_MASTER_KEY`) et vérifier qu'une enveloppe
   chiffrée se déchiffre (`npm run rotate:envelopes -- --dry-run` relit les
   enveloppes sans les modifier).
5. Faire cet exercice une fois par trimestre et à chaque rotation de
   `ENVELOPE_MASTER_KEY` (`SECURITY.md`, `docs/RUNBOOK.md` §6.1).

- [ ] Coffre-fort créé, 2FA active.
- [ ] Copie chiffrée hors ligne dans un second lieu.
- [ ] Test de restauration réussi et daté.

| Rôle | Détenteur | Date | Lieu / support | Prochain test |
|---|---|---|---|---|
| Coffre principal | | | | |
| Copie hors ligne | | | | |

## 4. Porte juridique et conformité

- [ ] `PRIVACY.md` : identité, adresse et contact du responsable du traitement
      complétés (remplacer les mentions « à compléter »).
- [ ] `TERMS.md` relu et validé par un juriste ; droit applicable et juridiction
      choisis ; politique de remboursement des abonnements fixée.
- [ ] DPA Brevo, Neon, Render, Cloudflare, Upstash téléchargés et conservés
      hors du dépôt (`docs/EXPLOITATION.md` §4).
- [ ] Qualification juridique du service confirmée (non dépositaire, pas de
      conseil en investissement, pas de gestion de fonds pour autrui) et
      obligations éventuelles liées aux paiements en crypto-actifs vérifiées.
- [ ] Assurance (responsabilité civile professionnelle et cyber) demandée et
      activée si jugée nécessaire.
- [ ] `npm run funds:check` ne signale plus aucune mention à compléter.

## 5. Porte opérationnelle

- [ ] Contact de support public actif (e-mail, à défaut page de support).
- [ ] Procédure d'incident relue (`docs/RUNBOOK.md`) : panne base, panne
      Upstash, fuite de secret, litige de paiement, clé compromise.
- [ ] Sauvegarde quotidienne vérifiée et restauration mensuelle planifiée.
- [ ] Moniteur d'uptime actif sur `/healthz`.
- [ ] Journal de bord des paiements réels (données du §6 de
      `docs/PAIEMENTS-RECETTE.md`) tenu.

## 6. Activation progressive (quand tout est vert)

1. Tracer la décision ci-dessous (qui décide, quand, sur quelles preuves).
2. Activer d'abord **une seule** des deux briques réelles, avec les plafonds les
   plus bas possibles : soit le trading réel (`REAL_TRADING_ENABLED=true`
   seulement, puis `REAL_CAPITAL_ENABLED=true`), soit la garde registre avant
   `CUSTODY_EVM_ENABLED=true`. Ne jamais activer les quatre d'un coup.
3. Redéployer, vérifier `/readyz`, les journaux, et faire un premier ordre de
   montant minimal sur un compte de test avec un moyen d'arrêt immédiat.
4. Surveillance renforcée les premiers jours ; retour arrière = remettre le
   drapeau à `false` et redéployer.

## 7. Décision go/no-go

| Date | Décideur | Décision (GO / NO-GO) | Drapeaux activés | Preuves / références | Signature |
|---|---|---|---|---|---|
| | | | | | |
