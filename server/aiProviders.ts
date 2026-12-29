/**
 * Fournisseurs IA de l'assistant (phases 19, 20 et 21).
 *
 * Chaîne ordonnée : Gemini, puis Groq, puis NVIDIA, puis OpenRouter, puis
 * Mistral, puis Cohere (réglable via
 * `AI_PROVIDER_ORDER`). Si un fournisseur échoue (délai dépassé, HTTP 429/5xx,
 * clé refusée), le suivant est essayé. Un fournisseur en échec est mis en
 * veille (`AI_PROVIDER_COOLDOWN_SEC`, 60 s par défaut ; 5 min pour une erreur
 * d'authentification ou de facturation) : les requêtes suivantes ne le
 * retentent pas immédiatement. Quand tous échouent, l'appelant répond en mode
 * dégradé local au lieu d'une erreur 5xx.
 *
 * Aucune clé n'est jamais journalisée ni renvoyée au client.
 */
import { GoogleGenAI } from '@google/genai';
import { consumeGlobalCap, GlobalCapError, outboundFetch, withOutboundSlot } from './outbound.ts';
import { logError } from './logSafety.ts';

export type AiProviderName = 'gemini' | 'groq' | 'nvidia' | 'openrouter' | 'mistral' | 'cohere';

export interface AiCompletionRequest {
  systemInstruction: string;
  prompt: string;
}

export interface AiCompletionResult {
  answer: string;
  model: string;
  provider: AiProviderName;
}

export interface AiAttempt {
  provider: AiProviderName;
  outcome: 'SUCCESS' | 'ERROR' | 'COOLDOWN' | 'NOT_CONFIGURED';
  detail: string;
}

export class AllAiProvidersFailedError extends Error {
  readonly attempts: AiAttempt[];
  constructor(attempts: AiAttempt[]) {
    const summary = attempts.map((a) => `${a.provider}: ${a.outcome}`).join(', ') || 'aucun fournisseur';
    super(`Aucun fournisseur IA disponible (${summary})`);
    this.name = 'AllAiProvidersFailedError';
    this.attempts = attempts;
  }
}

class AiProviderError extends Error {
  readonly provider: AiProviderName;
  readonly httpStatus: number | undefined;
  /** Erreur de clé ou de facturation : la veille dure plus longtemps. */
  readonly longCooldown: boolean;

  constructor(provider: AiProviderName, message: string, httpStatus?: number, longCooldown = false) {
    super(message);
    this.name = 'AiProviderError';
    this.provider = provider;
    this.httpStatus = httpStatus;
    this.longCooldown = longCooldown;
  }
}

const DEFAULT_ORDER: AiProviderName[] = ['gemini', 'groq', 'nvidia', 'openrouter', 'mistral', 'cohere'];

function isProviderName(value: string): value is AiProviderName {
  return (
    value === 'gemini' ||
    value === 'groq' ||
    value === 'nvidia' ||
    value === 'openrouter' ||
    value === 'mistral' ||
    value === 'cohere'
  );
}

export function getAiProviderOrder(env: NodeJS.ProcessEnv = process.env): AiProviderName[] {
  const raw = env.AI_PROVIDER_ORDER?.trim();
  if (!raw) return DEFAULT_ORDER;
  const seen = new Set<AiProviderName>();
  const order: AiProviderName[] = [];
  for (const part of raw.split(',')) {
    const name = part.trim().toLowerCase();
    if (isProviderName(name) && !seen.has(name)) {
      seen.add(name);
      order.push(name);
    }
  }
  return order.length > 0 ? order : DEFAULT_ORDER;
}

interface ProviderConfig {
  provider: AiProviderName;
  configured: boolean;
  model: string;
  apiKey: string;
  apiUrl: string;
}

export function getProviderConfig(provider: AiProviderName, env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  switch (provider) {
    case 'gemini': {
      const apiKey = env.GEMINI_API_KEY?.trim() || '';
      return {
        provider,
        configured: apiKey.length > 0,
        model: env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen',
        apiKey,
        apiUrl: 'https://generativelanguage.googleapis.com',
      };
    }
    case 'groq': {
      const apiKey = env.GROQ_API_KEY?.trim() || '';
      return {
        provider,
        configured: apiKey.length > 0,
        model: env.GROQ_MODEL?.trim() || 'openai/gpt-oss-20b',
        apiKey,
        apiUrl: (env.GROQ_API_URL?.trim() || 'https://api.groq.com/openai/v1').replace(/\/$/, ''),
      };
    }
    case 'nvidia': {
      const apiKey = env.NVIDIA_API_KEY?.trim() || '';
      return {
        provider,
        configured: apiKey.length > 0,
        model: env.NVIDIA_MODEL?.trim() || 'nvidia/nemotron-3.5-lightning-30b-a3b',
        apiKey,
        apiUrl: (env.NVIDIA_API_URL?.trim() || 'https://integrate.api.nvidia.com/v1').replace(/\/$/, ''),
      };
    }
    case 'openrouter': {
      const apiKey = env.OPENROUTER_API_KEY?.trim() || '';
      return {
        provider,
        configured: apiKey.length > 0,
        // Le compte gratuit n'a accès qu'aux modèles suffixés « :free ».
        model: env.OPENROUTER_MODEL?.trim() || 'z-ai/glm-5.3:free',
        apiKey,
        apiUrl: (env.OPENROUTER_API_URL?.trim() || 'https://openrouter.ai/api/v1').replace(/\/$/, ''),
      };
    }
    case 'mistral': {
      const apiKey = env.MISTRAL_API_KEY?.trim() || '';
      return {
        provider,
        configured: apiKey.length > 0,
        model: env.MISTRAL_MODEL?.trim() || 'mistral-small-latest',
        apiKey,
        apiUrl: (env.MISTRAL_API_URL?.trim() || 'https://api.mistral.ai/v1').replace(/\/$/, ''),
      };
    }
    case 'cohere': {
      const apiKey = env.COHERE_API_KEY?.trim() || '';
      return {
        provider,
        configured: apiKey.length > 0,
        model: env.COHERE_MODEL?.trim() || 'command-a-03-2025',
        apiKey,
        apiUrl: (env.COHERE_API_URL?.trim() || 'https://api.cohere.com').replace(/\/$/, ''),
      };
    }
  }
}

export function isAssistantConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getAiProviderOrder(env).some((provider) => getProviderConfig(provider, env).configured);
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function providerTimeoutMs(env: NodeJS.ProcessEnv): number {
  // Gemini peut dépasser 10 s sur un petit prompt (raisonnement interne) :
  // 25 s évite un faux dépassement avant de basculer vers le secours.
  return parsePositiveInt(env.AI_PROVIDER_TIMEOUT_MS, 25_000, 1_000, 60_000);
}

function providerCooldownMs(env: NodeJS.ProcessEnv): number {
  return parsePositiveInt(env.AI_PROVIDER_COOLDOWN_SEC, 60, 5, 3_600) * 1_000;
}

interface ProviderHealth {
  consecutiveFailures: number;
  openUntil: number;
  lastError: string | null;
}

const health = new Map<AiProviderName, ProviderHealth>();

/** Remet l'état des disjoncteurs à zéro — réservé aux tests. */
export function resetAiProviderState(): void {
  health.clear();
}

/** Vue de diagnostic, sans aucune clé. */
export function getAiProviderStatus(env: NodeJS.ProcessEnv = process.env): Array<{
  provider: AiProviderName;
  order: number;
  configured: boolean;
  model: string;
  cooldownUntilUtc: string | null;
}> {
  const now = Date.now();
  return getAiProviderOrder(env).map((provider, index) => {
    const config = getProviderConfig(provider, env);
    const entry = health.get(provider);
    return {
      provider,
      order: index + 1,
      configured: config.configured,
      model: config.model,
      cooldownUntilUtc: entry && entry.openUntil > now ? new Date(entry.openUntil).toISOString() : null,
    };
  });
}

function timeoutError(provider: AiProviderName, ms: number): AiProviderError {
  return new AiProviderError(provider, `délai dépassé (${ms} ms)`, undefined, false);
}

function withTimeout<T>(promise: Promise<T>, ms: number, provider: AiProviderName): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(timeoutError(provider, ms)), ms);
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function callGemini(config: ProviderConfig, request: AiCompletionRequest, env: NodeJS.ProcessEnv): Promise<AiCompletionResult> {
  const timeout = providerTimeoutMs(env);
  const ai = new GoogleGenAI({
    apiKey: config.apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  // Un seul appel Gemini à la fois, et un réessai quand le quota minute est
  // dépassé (429 / RESOURCE_EXHAUSTED) : le SDK ne le fait pas pour nous.
  const response = await withOutboundSlot('gemini', async () => {
    for (let attempt = 1; ; attempt += 1) {
      consumeGlobalCap('ai');
      try {
        return await withTimeout(
          ai.models.generateContent({
            model: config.model,
            contents: request.prompt,
            config: {
              systemInstruction: request.systemInstruction,
            },
          }),
          timeout,
          'gemini'
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const quota = /429|RESOURCE_EXHAUSTED|quota/i.test(message);
        if (!quota || attempt >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
    }
  });

  const answer = response.text?.trim();
  if (!answer) {
    throw new AiProviderError('gemini', 'réponse vide du modèle', undefined, false);
  }
  return { answer, model: config.model, provider: 'gemini' };
}

function extractChatContent(message: unknown): string {
  if (!message || typeof message !== 'object') return '';
  const content = (message as Record<string, unknown>).content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
          return (part as Record<string, unknown>).text as string;
        }
        return '';
      })
      .join('')
      .trim();
  }
  return '';
}

async function callOpenAiCompatible(
  config: ProviderConfig,
  request: AiCompletionRequest,
  env: NodeJS.ProcessEnv
): Promise<AiCompletionResult> {
  const timeout = providerTimeoutMs(env);
  const url = `${config.apiUrl}/chat/completions`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
    'Content-Type': 'application/json',
  };
  if (config.provider === 'openrouter') {
    const referer = env.APP_URL?.trim();
    if (referer) headers['HTTP-Referer'] = referer;
    headers['X-Title'] = 'USDT Growth Agent';
  }
  const body = JSON.stringify({
    model: config.model,
    messages: [
      { role: 'system', content: request.systemInstruction },
      { role: 'user', content: request.prompt },
    ],
    temperature: 0.2,
    max_tokens: 1200,
  });

  // La chaîne de secours fait office de nouvel essai : une seule tentative par
  // fournisseur, avec un délai maximal, pour ne pas bloquer la requête.
  const res = await outboundFetch(
    config.provider,
    url,
    () => ({
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(timeout),
    }),
    { maxAttempts: 1 }
  );

  if (!res.ok) {
    const longCooldown = res.status === 401 || res.status === 402 || res.status === 403;
    throw new AiProviderError(config.provider, `HTTP ${res.status}`, res.status, longCooldown);
  }

  const rawText = await res.text().catch(() => '');
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    parsed = null;
  }
  const choices = Array.isArray(parsed?.choices) ? (parsed!.choices as Array<Record<string, unknown>>) : [];
  const answer = extractChatContent(choices[0]?.message);
  if (!answer) {
    throw new AiProviderError(config.provider, 'réponse vide du modèle', undefined, false);
  }
  return { answer, model: config.model, provider: config.provider };
}

async function callCohere(
  config: ProviderConfig,
  request: AiCompletionRequest,
  env: NodeJS.ProcessEnv
): Promise<AiCompletionResult> {
  const timeout = providerTimeoutMs(env);
  const url = `${config.apiUrl}/v2/chat`;
  const res = await outboundFetch(
    'cohere',
    url,
    () => ({
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: request.systemInstruction },
          { role: 'user', content: request.prompt },
        ],
        temperature: 0.2,
        max_tokens: 1200,
      }),
      signal: AbortSignal.timeout(timeout),
    }),
    { maxAttempts: 1 }
  );

  if (!res.ok) {
    const longCooldown = res.status === 401 || res.status === 402 || res.status === 403;
    throw new AiProviderError('cohere', `HTTP ${res.status}`, res.status, longCooldown);
  }

  const rawText = await res.text().catch(() => '');
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    parsed = null;
  }
  // Réponse v2 : { message: { role: 'assistant', content: [{ type: 'text', text }] } }.
  const answer = extractChatContent(parsed?.message);
  if (!answer) {
    throw new AiProviderError('cohere', 'réponse vide du modèle', undefined, false);
  }
  return { answer, model: config.model, provider: 'cohere' };
}

/**
 * Interroge les fournisseurs dans l'ordre configuré jusqu'au premier succès.
 * Lève `AllAiProvidersFailedError` quand aucun n'aboutit.
 */
export async function runAssistantCompletion(
  request: AiCompletionRequest,
  env: NodeJS.ProcessEnv = process.env
): Promise<{ result: AiCompletionResult; attempts: AiAttempt[] }> {
  const attempts: AiAttempt[] = [];
  const now = Date.now();

  for (const provider of getAiProviderOrder(env)) {
    const config = getProviderConfig(provider, env);
    if (!config.configured) {
      attempts.push({ provider, outcome: 'NOT_CONFIGURED', detail: 'clé absente' });
      continue;
    }
    const entry = health.get(provider);
    if (entry && entry.openUntil > now) {
      attempts.push({
        provider,
        outcome: 'COOLDOWN',
        detail: `en veille jusqu’à ${new Date(entry.openUntil).toISOString()}`,
      });
      continue;
    }

    try {
      const result =
        provider === 'gemini'
          ? await callGemini(config, request, env)
          : provider === 'cohere'
            ? await callCohere(config, request, env)
            : await callOpenAiCompatible(config, request, env);
      health.set(provider, { consecutiveFailures: 0, openUntil: 0, lastError: null });
      attempts.push({ provider, outcome: 'SUCCESS', detail: `modèle ${result.model}` });
      return { result, attempts };
    } catch (error) {
      // Plafond global IA atteint : pas de nouvel appel réseau, pas de veille
      // de santé journalisée, on passe au fournisseur suivant (qui sera borné
      // par le même plafond) puis l'appelant répond en mode dégradé local.
      if (error instanceof GlobalCapError) {
        attempts.push({ provider, outcome: 'COOLDOWN', detail: error.message });
        continue;
      }
      const failure =
        error instanceof AiProviderError
          ? error
          : new AiProviderError(provider, error instanceof Error ? error.message : String(error), undefined, false);
      const previous = health.get(provider) ?? { consecutiveFailures: 0, openUntil: 0, lastError: null };
      const base = providerCooldownMs(env);
      const wait = failure.longCooldown ? Math.max(base, 300_000) : base;
      health.set(provider, {
        consecutiveFailures: previous.consecutiveFailures + 1,
        openUntil: Date.now() + wait,
        lastError: failure.message,
      });
      logError(`ai:${provider}`, new Error(failure.httpStatus ? `HTTP ${failure.httpStatus}` : failure.message));
      attempts.push({ provider, outcome: 'ERROR', detail: failure.message });
    }
  }

  throw new AllAiProvidersFailedError(attempts);
}
