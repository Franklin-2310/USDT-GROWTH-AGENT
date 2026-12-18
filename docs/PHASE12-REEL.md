# Phase 12 — Passage au réel

Détail de la phase 12 : envoi d'**ordres réels manuels** via CCXT avec défauts sûrs, mandat temporaire et plafonds. Aucun robot automatique n'envoie d'ordre réel. La fonction est **désactivée par défaut**.

## Activation (serveur)

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `REAL_TRADING_ENABLED` | absent (désactivé) | Seule la valeur exacte `true` active le trading réel. |
| `REAL_MAX_ORDER_USDT` | `50` | Plafond serveur par ordre (1 à 100 000 USDT). |
| `REAL_MAX_DAILY_USDT` | `200` | Plafond serveur par jour (au moins égal au plafond par ordre). |
| `REAL_MAX_ORDERS_PER_DAY` | `5` | Nombre maximal d'ordres réels par jour. |
| `REAL_MANDATE_HOURS` | `8` | Durée de vie d'un mandat armé (1 à 24 h). |

Sans `REAL_TRADING_ENABLED=true`, toutes les routes d'action répondent 403 et l'écran affiche « Trading réel désactivé ». Les comptes DEMO sont toujours refusés.

## Garde-fous

1. **Clé API** : permission lecture + `TRADE` obligatoire, `WITHDRAW` strictement refusée. Les clés sont validées en direct par CCXT (`fetchBalance`) avant enregistrement, chiffrées AES-256-GCM (AAD lié au compte et à la connexion) et jamais renvoyées au navigateur.
2. **Consentement** : mot de passe du compte + phrase `JE COMPRENDS LES RISQUES` + case d'acceptation à la connexion.
3. **Mandat** : armement avec mot de passe + phrase `ACTIVER LE TRADING REEL`, plafonds choisis dans la limite des plafonds serveur, expiration automatique. Désarmement immédiat et arrêt d'urgence révoquent le mandat ; l'arrêt d'urgence bloque tout nouvel ordre.
4. **Ordre** : mot de passe + phrase `CONFIRMER ORDRE REEL`, montant ≤ plafond par ordre, total du jour ≤ plafond journalier, nombre d'ordres ≤ plafond. Clé d'idempotence pour éviter un double envoi.
5. **Exécution** : CCXT `fetchBalance`, `fetchTicker`, `loadMarkets`, `createOrder` (marché ou limite), avec contrôle du solde disponible (USDT à l'achat, actif de base à la vente), précision et minimums de l'exchange. En cas de refus d'authentification, la connexion passe en `REVOKED`, le mandat est révoqué et tout est audité.
6. **Journal** : ordres réels (`realOrders`), connexions (`realConnections`), mandats (`realMandates`), alertes `REAL_TRADING_EVENT` et audit `REAL_*`. Détails d'erreur nettoyés des secrets.

## Routes

- `GET /api/v1/real` : état (drapeau, plafonds, connexions masquées, mandat, 100 derniers ordres, phrases, avertissement).
- `POST /api/v1/real/connections/:provider/connect` : ajoute une clé réelle après validation en direct.
- `DELETE /api/v1/real/connections/:id` : purge les identifiants et révoque le mandat si plus aucune connexion.
- `POST /api/v1/real/arm` / `POST /api/v1/real/disarm` / `POST /api/v1/real/halt` : mandat, désarmement, arrêt d'urgence.
- `POST /api/v1/real/orders` : envoie un ordre réel manuel.
- `POST /api/v1/real/orders/:id/cancel` : annule un ordre ouvert (`SUBMITTED` / `PARTIALLY_FILLED`).

## Écran « Trading réel »

Statut du drapeau et plafonds serveur, mandat (armer/désarmer, arrêt d'urgence), connexions réelles (ajout/suppression), formulaire d'ordre réel (connexion, marché, sens, type, montant, prix limite, mot de passe, phrase), tableau des ordres réels avec annulation. Navigation traduite dans les 5 langues.

## Recette

- `npm run test:phase12` : 50 contrôles (défauts sûrs, plafonds, validation, garde-fous, nettoyage des erreurs, statuts CCXT, exécution avec client simulé : achat/vente/limite, soldes, minimums, marché inactif/inconnu, annulation).
- `npm run test:phase12:e2e` : 23 contrôles sur serveur local en mémoire avec `REAL_TRADING_ENABLED=true` (accès refusé, plafonds, refus de `WITHDRAW`, refus des clés factices, mandat impossible sans connexion, validations mot de passe/phrase, compte DEMO refusé, aucune connexion ni ordre enregistré après échec).
- Les tests n'envoient **aucun ordre réel** et n'utilisent aucune clé d'exchange valide.

## Limites et précautions

- Aucun test avec une vraie clé et un vrai ordre n'a été exécuté : la première utilisation réelle doit se faire avec un montant minimal, sur un exchange et un marché vérifiés à la main.
- La permission `WITHDRAW` est contrôlée sur déclaration et par la configuration de la clé chez l'exchange ; beaucoup d'exchanges n'exposent pas les scopes via CCXT. Créez la clé sans retrait, avec IP autorisées si possible.
- Les ordres `MARKET` utilisent le dernier prix (`last`/`close`/`ask`/`bid`) pour convertir le montant USDT en quantité ; un écart de prix ou de précision peut faire échouer l'ordre ou modifier le montant réel.
- Les plafonds journaliers sont comptés en UTC et enregistrés en mémoire puis Postgres ; un échec réseau peut laisser un ordre `PENDING`/`FAILED` à vérifier chez l'exchange.
- L'arrêt d'urgence révoque le mandat et bloque les nouveaux ordres ; il n'annule pas automatiquement les ordres déjà ouverts (bouton « Annuler » par ordre).
- Les bots de la phase 11 restent en simulation uniquement.
