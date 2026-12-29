# Runbook d'exploitation

Procédures à suivre quand quelque chose casse en production. Chaque section dit
quoi regarder, quoi faire, et comment vérifier que c'est réparé.

Dernière mise à jour : 12 décembre 2026 (phase 6).

---

## 0. Les trois outils

| Outil | Adresse | À quoi il sert |
| --- | --- | --- |
| Journaux JSON | Render → *Logs* | Une ligne par requête, plus les erreurs. |
| Métriques | `GET /metrics` avec l'en-tête `x-metrics-token: $METRICS_TOKEN` | Latence, erreurs, échecs de scan, file sortante. |
| Disponibilité | `GET /readyz` | PostgreSQL et Upstash réellement joignables. |

Une ligne de journal ressemble à ceci :

```json
{"ts":"2026-12-12T20:00:00.000Z","level":"info","event":"http_request","requestId":"a1d0fd95-...","method":"GET","route":"/api/v1/reports","status":200,"durationMs":14,"user":"3f9a1c02b7de"}
```

Le champ `user` est un pseudonyme de 12 caractères. Il ne permet pas de retrouver
la personne sans la base. `requestId` est le fil à tirer : le même identifiant
apparaît dans la réponse HTTP (en-tête `X-Request-Id`) et dans la ligne d'erreur.

---

## 1. Réflexe de départ : une erreur 5xx

1. Relever le `requestId` : en-tête `X-Request-Id` de la réponse, ou champ
   `requestId` du corps JSON.
2. Chercher ce `requestId` dans les journaux Render.
3. Lire la ligne `request_failed` : le message d'erreur est déjà masqué.
4. Vérifier `GET /readyz` : le problème vient-il de la base, d'Upstash, ou du code ?

Si plusieurs 5xx arrivent, une alerte `ops_alert` part sur Telegram (destinataire
`OPS_TELEGRAM_CHAT_ID`), au plus une toutes les 5 minutes. Le compteur
`opsAlerts` de `/metrics` indique combien d'alertes ont été envoyées ou retenues.

Exercice à refaire une fois par trimestre : la route de panne simulée.

```bash
curl -i -X POST "https://<service>.onrender.com/api/v1/internal/diagnostics/fault" \
  -H "x-scan-secret: $SCAN_TRIGGER_SECRET"
# attendu : HTTP 500, {"error":"Erreur interne du serveur.","requestId":"..."}
```

Puis retrouver la ligne `request_failed` et `ops_alert` dans les journaux.
Objectif de la phase 6 : moins de 10 minutes entre la panne et le diagnostic.

---

## 2. Base de données injoignable (Neon)

**Symptômes** : `/readyz` répond `503` avec `database: "down"` ; les requêtes
authentifiées échouent ; le journal montre `ECONNREFUSED`, `timeout` ou
`password authentication failed`.

**Causes probables, par ordre de fréquence**

1. Quota Neon atteint (100 CU-hours/mois) ou projet suspendu.
2. `DATABASE_URL` erronée après une rotation de mot de passe.
3. Coupure réseau temporaire : Neon sort de veille, ajoute environ 300 ms.

**Actions**

1. Ouvrir la console Neon : état du projet, consommation, éventuelle suspension.
2. Si suspendu pour quota : attendre la remise à zéro mensuelle, ou passer au
   plan payant. Prévenir les utilisateurs par la page de statut.
3. Vérifier `DATABASE_URL` dans Render (chaîne poolée, `sslmode=require`).
4. Redéployer le service (`Manual Deploy → Deploy latest commit`).
5. Contrôler `/readyz` : il doit repasser à `200` avec `database: "up"`.

**Vérification finale** : connexion à un compte réel, chargement du tableau de
bord, un scan manuel.

---

## 3. Upstash indisponible (limitation de débit)

**Symptômes** : `/readyz` répond `rateLimit: "degraded"` ; le journal signale un
repli mémoire ; les compteurs de tentatives ne survivent plus au redémarrage.

**Actions**

1. Console Upstash : base active, quota de commandes (500 K/mois).
2. Vérifier `UPSTASH_REDIS_REST_URL` et `UPSTASH_REDIS_REST_TOKEN`.
3. Si le quota est atteint : les limites restent locales à chaque instance.
   Acceptable en attendant ; noter le risque de contournement par multi-instance.
4. Redémarrer le service après correction.

**Attention** : sans Upstash, le blocage progressif après 5 échecs de connexion
redevient local. Ne pas laisser durer plus de 24 h.

---

## 4. Quota Render (750 heures) et suspension

**Symptômes** : le service est arrêté en fin de mois, ou répond très lentement
(réveil d'environ une minute).

**Actions**

1. Render → *Billing* : heures consommées sur 750.
2. Un service gardé éveillé 24 h/24 consomme environ 744 h : la marge est mince.
   Réduire les pings du moniteur, ou accepter le réveil.
3. En cas de suspension : attendre le 1er du mois suivant, ou passer au plan payant
   (7 $/mois). Aucune donnée n'est perdue : la base est sur Neon.

---

## 5. Quotas des fournisseurs

| Fournisseur | Limite gratuite | Signe de saturation | Action |
| --- | --- | --- | --- |
| Brevo | 300 e-mails/jour | `429` répétés, file d'attente qui grossit | Les envois reprennent le lendemain ; les alertes de sécurité restent prioritaires. |
| Gemini | Quota par minute | `429` puis réessai automatique | Attendre ; la file lisse déjà les appels. |
| Binance | 1200 requêtes/minute | `429`, repli synthétique affiché | Attendre ; les données restent disponibles en cache 60 s. |
| Telegram | 1 message/seconde par conversation | `retry_after` dans la réponse | Automatique, rien à faire. |
| Upstash | 500 K commandes/mois | `/readyz` en `degraded` | Voir section 3. |

Le détail par fournisseur est dans `outbound` de `/metrics` : `usedToday`,
`dailyLimit`, `calls`, `retries`, `failures`.

---

## 6. Rotation des clés

À faire tous les trois mois, et immédiatement si une clé a circulé en clair.

1. **Clés d'API** (Brevo, Telegram, Gemini) : régénérer chez le fournisseur.
2. **Jetons partagés** (`SCAN_TRIGGER_SECRET`, `INGEST_SECRET`,
   `BREVO_WEBHOOK_TOKEN`, `METRICS_TOKEN`) : générer 32 octets aléatoires.
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
3. Mettre à jour Render *et* le service qui appelle (Worker Cloudflare, webhook
   Brevo, moniteur).
4. **`SESSION_SECRET`** : change la signature des sessions ; tous les
   utilisateurs sont déconnectés. Acceptable en préproduction, à annoncer sinon.
5. **`ENVELOPE_MASTER_KEY`** : ne pas la changer sans re-chiffrer les données.
   Voir la procédure de double clé dans `SECURITY.md`.
6. Redéployer, puis vérifier `/readyz`, une connexion, un scan, une alerte.

### 6.1 Rotation initiale (secrets exposés pendant le développement)

À faire une fois, dans cet ordre, en mettant à jour Render et le service concerné :

1. **Telegram** : révoquer l'ancien jeton dans BotFather, créer le nouveau, mettre
   `TELEGRAM_BOT_TOKEN` dans Render.
2. **Brevo** : supprimer l'ancienne clé API, en créer une nouvelle, mettre
   `BREVO_API_KEY` dans Render. Générer un nouveau `BREVO_WEBHOOK_TOKEN` et mettre
   à jour l'URL du webhook dans Brevo (`?token=...`).
3. **Neon** : réinitialiser le mot de passe du rôle, mettre la nouvelle chaîne poolée
   avec `sslmode=verify-full` dans `DATABASE_URL` (Render et `.env` local).
4. **Upstash** : réinitialiser le jeton REST, mettre
   `UPSTASH_REDIS_REST_TOKEN` dans Render et `.env` local.
5. **Jetons partagés** : générer de nouvelles valeurs pour `SCAN_TRIGGER_SECRET`,
   `INGEST_SECRET` et `METRICS_TOKEN` ; mettre à jour Render, le Worker Cloudflare
   (`SCAN_SECRET`) et les appels internes.
6. **`SESSION_SECRET`** : générer une nouvelle valeur, mettre à jour Render. Tous les
   utilisateurs sont déconnectés.
7. **`ENVELOPE_MASTER_KEY`** : suivre la procédure de double clé de `SECURITY.md`
   (`ENVELOPE_MASTER_KEY_PREVIOUS`, `npm run rotate:envelopes`, puis retrait de
   l'ancienne clé).
8. Mettre à jour les secrets GitHub Actions si la CI les utilise (`gh secret set`).
9. Redéployer et vérifier `/readyz`, une connexion, un scan et une alerte Telegram.

---

## 7. Restauration de la base

```bash
# Sauvegarde du jour
npm run backup

# Restauration (écrase la base cible : demander confirmation)
npm run restore

# Exercice de restauration sur une base de test
npm run restore:drill
```

Sous Windows, `PG_BIN="/c/Program Files/PostgreSQL/18/bin"` doit être défini.
Faire l'exercice une fois par mois et noter la durée réelle.

---

## 8. Après chaque incident

1. Écrire trois lignes : cause, correction, prévention.
2. Ajouter une alerte ou un test si le même incident peut revenir.
3. Vérifier que le moniteur externe a bien vu la panne. S'il ne l'a pas vue, le
   moniteur est mal réglé.

---

## 9. Ce qui n'est pas encore couvert

- Pas de service de suivi d'erreurs tiers : les journaux Render et les alertes
  5xx suffisent pour un usage personnel. Sentry reste possible sans changer le code.
- Pas de page de statut publique : à faire si des utilisateurs extérieurs arrivent.
- Pas de SLA : les offres gratuites n'en offrent aucun. Le produit doit rester
  annoncé comme « bêta ».
