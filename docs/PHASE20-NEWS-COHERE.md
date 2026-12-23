# Phase 20 — Veille crypto et secours Cohere

## Chaîne de news

Les fournisseurs de news sont essayés dans l'ordre de `NEWS_PROVIDER_ORDER`
(défaut : `newsdata,apitube,currents,thenews,newsapi,finnhub`).

1. Un fournisseur sans clé est ignoré (`NOT_CONFIGURED`).
2. Le premier qui renvoie au moins un article valide sert la requête.
3. Un fournisseur vide (`EMPTY`) ou en échec (`ERROR`) passe la main au suivant.
4. Un fournisseur en échec est mis en veille (`NEWS_PROVIDER_COOLDOWN_SEC`,
   défaut 60 s ; 5 min pour HTTP 401, 402, 403 ou 429).
5. Chaque appel a un délai maximal (`NEWS_PROVIDER_TIMEOUT_MS`, défaut 6 s).
   La collecte a aussi un budget total (`NEWS_TOTAL_BUDGET_MS`, défaut 15 s).
6. Les résultats sont cachés 10 min par requête (`NEWS_CACHE_TTL_SEC`), 50 entrées
   au maximum. Les articles sont normalisés (titre, description, URL https,
   source, date UTC), dédoublonnés par URL et triés du plus récent au plus ancien.
7. Si tous les fournisseurs échouent, la collecte renvoie une liste vide avec les
   tentatives. Aucune erreur 5xx n'est propagée.

### Utilisation

- `GET /api/v1/news?q=crypto` (session requise, lecture gratuite) : renvoie
  `query`, `collectedAtUtc`, `provider`, `articles`, `sources` (état de chaque
  fournisseur, sans détail sensible).
- Contexte de l'assistant (`POST /api/v1/assistant/query`) : jusqu'à 6 titres
  récents sont ajoutés au contexte vérifié, avec règle explicite « information
  non vérifiée, citer source et date ». La collecte est bornée à 4 s et ne bloque
  jamais la réponse. Le mode dégradé local fonctionne sans news.

### Fournisseurs et particularités

| Fournisseur | Variable | Remarque |
| --- | --- | --- |
| NewsData.io | `NEWSDATA_API_KEY` | endpoint `latest`, filtre `language=en` |
| APITube | `APITUBE_API_KEY` | paramètre de recherche `query` (pas `q`), filtre anglais |
| Currents | `CURRENTS_API_KEY` | endpoint `search`, source tirée du domaine |
| TheNewsAPI | `THENEWSAPI_API_KEY` | endpoint `top`, `locale=us`, 3 articles max (offre gratuite) |
| NewsAPI | `NEWSAPI_KEY` | endpoint `everything`, tri par date |
| Finnhub | `FINNHUB_API_KEY` | actualités `category=crypto`, filtre local sur la requête |

Les URL de base sont surchargeables (`NEWSDATA_API_URL`, `APITUBE_API_URL`, etc.)
pour les tests locaux.

## Secours Cohere

Cohere est ajouté en dernier secours de la chaîne IA (`AI_PROVIDER_ORDER`,
défaut `gemini,openrouter,mistral,cohere`) :

- endpoint `POST https://api.cohere.com/v2/chat` ;
- modèle par défaut `command-a-03-2025` (`COHERE_MODEL`) ;
- message système + message utilisateur dans `messages` ;
- même délai (25 s), même disjoncteur et même mode dégradé que les autres
  fournisseurs ;
- statut exposé dans `aiProviders` sans clé.

## Diagnostic

`GET /api/v1/health` expose `newsConfigured`, `newsProviders` (ordre, clé
présente, fin de veille) et `aiProviders` avec Cohere. Aucune clé n'est exposée.
Les journaux masquent `COHERE_API_KEY`, les clés de news et les motifs
`api_live_...` / `pub_...`.

## Contrôles

- `npm run test:phase19` — chaîne IA, dont Cohere.
- `npm run test:phase20` — chaîne news : ordre, secours, cache, disjoncteur,
  fournisseur vide, échec total sans erreur, rédaction des journaux.
