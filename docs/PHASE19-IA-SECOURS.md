# Phase 19 — Secours IA (Gemini → OpenRouter → Mistral → Cohere)

L'assistant `/api/v1/assistant/query` ne dépend plus d'un seul fournisseur.

## Chaîne

1. Les fournisseurs sont essayés dans l'ordre de `AI_PROVIDER_ORDER`
   (défaut : `gemini,openrouter,mistral,cohere`). Cohere a été ajouté en phase 20.
2. Un fournisseur sans clé est ignoré.
3. Chaque appel a un délai maximal (`AI_PROVIDER_TIMEOUT_MS`, défaut 25 s).
4. Si un fournisseur échoue (délai, HTTP 429/5xx, clé refusée), le suivant est essayé.
5. Le fournisseur en échec est mis en veille (`AI_PROVIDER_COOLDOWN_SEC`, défaut 60 s ;
   5 min pour HTTP 401/402/403). Les requêtes suivantes ne le retentent pas pendant la veille.
6. Si tous échouent, la route répond `200` avec la synthèse locale déterministe
   (`model: "local-rules"`, `degraded: true`). Le client ne reçoit jamais d'erreur 5xx
   pour une panne de fournisseur IA.

## Variables

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | clé vide / `gemini-4-hydrogen` | fournisseur principal |
| `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | vide / `z-ai/glm-5.3:free` | secours 1 ; le compte gratuit n'a accès qu'aux modèles `:free` |
| `MISTRAL_API_KEY` / `MISTRAL_MODEL` | vide / `mistral-small-latest` | secours 2 ; le compte Mistral doit avoir un budget API actif |
| `COHERE_API_KEY` / `COHERE_MODEL` | vide / `command-a-03-2025` | secours 3 (API v2/chat) |
| `AI_PROVIDER_ORDER` | `gemini,openrouter,mistral,cohere` | ordre d'essai |
| `AI_PROVIDER_TIMEOUT_MS` | `25000` | délai maximal par fournisseur (1 000 à 60 000) |
| `AI_PROVIDER_COOLDOWN_SEC` | `60` | veille après échec (5 à 3 600) |

## Diagnostic

- `GET /api/v1/health` et `GET /api/v1/security/readiness` exposent
  `assistantConfigured` et `aiProviders` (ordre, clé présente, modèle, fin de veille).
  Aucune clé n'est exposée.
- Les échecs sont journalisés via `logError` (`ai:<fournisseur>`), avec rédaction
  des clés `sk-or-...` et `mstrl_...` par `server/logSafety.ts`.

## Contrôles

`npm run test:phase19` — contrôles avec des serveurs HTTP locaux : configuration de
l'ordre, bascule vers le secours, disjoncteur, mode dégradé, fournisseur sans clé
ignoré, secours Cohere, rédaction des journaux.
