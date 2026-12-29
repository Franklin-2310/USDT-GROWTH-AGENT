# Données personnelles et confidentialité

Document de travail, à faire relire par un juriste avant mise en production. Il
décrit ce que l'application stocke réellement, où, combien de temps, et comment
un utilisateur exerce ses droits.

## Responsable du traitement

L'exploitant du service (à compléter : nom, adresse, contact). Hébergeurs et
sous-traitants : Neon (base Postgres, UE), Upstash (compteurs de débit), Brevo
(e-mails transactionnels), Render (application), Cloudflare (front et
planification), Telegram (alertes, uniquement si l'utilisateur active le canal).

## Données traitées

| Donnée | Finalité | Base légale | Conservation |
|---|---|---|---|
| E-mail, nom affiché, langue, fuseau, devise de référence | Compte, affichage, e-mails de service | Exécution du contrat | Jusqu'à la suppression du compte |
| Empreinte du mot de passe (scrypt), secret TOTP | Authentification | Exécution du contrat | Idem |
| Empreinte HMAC des sessions | Session révocable | Intérêt légitime (sécurité) | 7 jours, ou révocation |
| `chat_id` Telegram (chiffré AES-256-GCM) | Alertes demandées | Consentement (case « Alertes Telegram ») | Jusqu'à désactivation ou suppression |
| Clés API exchange en lecture seule (chiffrées AES-256-GCM, AAD lié au compte) | Synchronisation des soldes | Exécution du contrat | Jusqu'à la déconnexion de l'exchange |
| Journal d'audit (e-mail masqué, action, résultat) | Traçabilité sécurité | Intérêt légitime | 500 derniers événements par compte |
| Rapports de scan, alertes, backtests, ordres papier | Fonctionnement du produit | Exécution du contrat | Jusqu'à la suppression du compte |

Aucune donnée bancaire, aucune clé privée de portefeuille, aucun secret
d'échange en clair n'est stocké. L'application est non dépositaire : elle ne
détient jamais de fonds.

## Sous-traitants et transferts

Neon, Upstash, Brevo, Render et Cloudflare hébergent ou transportent les
données. Vérifier la région choisie et signer les DPA (accords de traitement)
fournis par chacun avant l'ouverture au public. Un transfert hors UE doit être
couvert par les clauses contractuelles types.

## Rebonds et plaintes (webhook Brevo)

Brevo nous transmet l'événement de livraison (rebond dur, plainte spam, blocage)
et l'adresse concernée. Nous ne conservons que trois éléments sur le compte
visé : un indicateur « adresse bloquée », le type d'événement et la date. Le
contenu du message d'erreur du fournisseur n'est pas stocké. Les alertes e-mail
cessent dès que l'adresse est marquée bloquée.

## Droits de la personne

- **Accès et portabilité** : `GET /api/v1/user/export.json` (bouton
  « Exporter mes données » dans Réglages) renvoie un JSON complet : profil,
  exchanges (sans secret), portefeuilles, transferts, registre, récompenses,
  missions, backtests, ordres papier, alertes, rapports, audit et sessions.
- **Effacement** : `POST /api/v1/auth/delete-account` (bouton « Supprimer
  définitivement ») exige le mot de passe et la saisie `SUPPRIMER`, puis efface
  toutes les lignes liées au compte, journal d'audit compris.
- **Rectification** : modifiable dans Réglages (nom, langue, fuseau, devise).
- **Opposition** : désactiver les alertes Telegram dans Réglages.

Réponse attendue sous 30 jours. Les sauvegardes de base conservent les données
effacées jusqu'à leur expiration (voir la politique de rétention des
sauvegardes) : elles ne servent qu'à la reprise après incident.

## Mesures techniques

- Mots de passe : scrypt (N=2^15, r=8, p=1), 10 caractères minimum.
- Sessions : jeton opaque de 256 bits, seule son empreinte HMAC est stockée.
- Secrets exchange et `chat_id` : AES-256-GCM, AAD lié au compte et à l'objet,
  donc une enveloppe copiée ailleurs ne se déchiffre pas.
- Journaux : e-mails, jetons et clés masqués avant écriture (`server/logSafety.ts`).
- Sauvegardes : `npm run backup` (pg_dump compressé + SHA-256), restauration
  vérifiée par `npm run restore:drill` sur une base de contrôle.

## Conditions générales

Les conditions d'utilisation du service sont décrites dans le brouillon
`TERMS.md`, à faire relire par un juriste avant la mise en ligne.
