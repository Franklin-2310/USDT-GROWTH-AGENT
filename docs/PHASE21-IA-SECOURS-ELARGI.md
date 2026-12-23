# Phase 21 — Secours IA élargi (Groq + NVIDIA)

Deux fournisseurs IA de plus dans la chaîne de secours de l'assistant :
Groq et NVIDIA. Tous deux utilisent une API OpenAI-compatible ; le code
existant `callOpenAiCompatible` les gère sans nouveau client.

## Chaîne par défaut

`gemini,groq,nvidia,openrouter,mistral,cohere` (réglable via `AI_PROVIDER_ORDER`).

1. Gemini : fournisseur principal.
2. Groq : rapide et gratuit (quota par minute).
3. NVIDIA : API compatible OpenAI (crédits gratuits).
4. OpenRouter : modèle `:free` ; peut renvoyer 429 quand le fournisseur amont
   est saturé.
5. Mistral : nécessite un budget API actif.
6. Cohere : essai gratuit (API v2/chat).

Chaque fournisseur en échec est mis en veille (`AI_PROVIDER_COOLDOWN_SEC`,
60 s ; 5 min pour 401/402/403). Si tous échouent, l'assistant répond en mode
dégradé local (200, `model: "local-rules"`).

## Variables

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `GROQ_API_KEY` / `GROQ_MODEL` | vide / `openai/gpt-oss-20b` | secours Groq |
| `GROQ_API_URL` | `https://api.groq.com/openai/v1` | base d'API (surcharge possible) |
| `NVIDIA_API_KEY` / `NVIDIA_MODEL` | vide / `nvidia/nemotron-3.5-lightning-30b-a3b` | secours NVIDIA |
| `NVIDIA_API_URL` | `https://integrate.api.nvidia.com/v1` | base d'API (surcharge possible) |
| `AI_PROVIDER_ORDER` | `gemini,groq,nvidia,openrouter,mistral,cohere` | ordre d'essai |

Remarque NVIDIA : les modèles Llama 3.3 ne sont plus servis (HTTP 410). Garder
un modèle présent dans `GET /v1/models` (défaut : `nvidia/nemotron-3.5-lightning-30b-a3b`).

## Fichiers

- `server/aiProviders.ts` : types `groq` et `nvidia`, configuration, ordre par défaut.
- `server/outbound.ts` : files et politiques `groq` et `nvidia`.
- `server/logSafety.ts` : masquage `GROQ_API_KEY`, `NVIDIA_API_KEY` et motifs
  `gsk_`, `nvapi-`.
- `tests/phase19_ai_fallback_check.ts` : contrôles Groq/NVIDIA et rédaction.

## Contrôles

`npm run test:phase19` — serveurs HTTP locaux : ordre par défaut à 6
fournisseurs, bascule Groq → NVIDIA, clés envoyées en Bearer, modèles par défaut,
masquage des clés dans les journaux.

## Essais réels

- Groq `openai/gpt-oss-20b` : HTTP 200 en ~1 s.
- Groq `openai/gpt-oss-120b` : HTTP 200 en ~1,2 s.
- NVIDIA `nvidia/nemotron-3.5-lightning-30b-a3b` : HTTP 200 en ~3 s.
- OpenRouter `z-ai/glm-5.3:free` : HTTP 429 (limite amont du fournisseur gratuit),
  la clé elle-même est valide (`/api/v1/key` → 200, quota 50 requêtes/jour).
