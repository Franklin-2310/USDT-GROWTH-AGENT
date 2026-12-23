/**
 * Phase 19 — contrôles unitaires de la chaîne de secours IA.
 * Aucun service externe : deux serveurs HTTP locaux simulent OpenRouter et
 * Mistral.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  getAiProviderOrder,
  getAiProviderStatus,
  isAssistantConfigured,
  resetAiProviderState,
  runAssistantCompletion,
  AllAiProvidersFailedError,
} from '../server/aiProviders.ts';
import { runResearchAssistant } from '../server/gemini.ts';
import { redactForLog } from '../server/logSafety.ts';
import type { PortfolioSummary } from '../src/types/domain.ts';

let passed = 0;
let failed = 0;
const failures: string[] = [];

function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    passed += 1;
    console.log(`OK   ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

interface MockServer {
  url: string;
  calls: () => number;
  authorizations: () => string[];
  close: () => Promise<void>;
}

async function startMock(status: number, content: string, format: 'openai' | 'cohere' = 'openai'): Promise<MockServer> {
  let calls = 0;
  const authorizations: string[] = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      calls += 1;
      authorizations.push(String(req.headers.authorization ?? ''));
      res.writeHead(status, { 'Content-Type': 'application/json' });
      if (status !== 200) {
        res.end(JSON.stringify({ error: { message: 'simulated failure' } }));
      } else if (format === 'cohere') {
        res.end(JSON.stringify({ message: { role: 'assistant', content: [{ type: 'text', text: content }] } }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    calls: () => calls,
    authorizations: () => authorizations,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const ENV_KEYS = [
  'AI_PROVIDER_ORDER',
  'AI_PROVIDER_COOLDOWN_SEC',
  'AI_PROVIDER_TIMEOUT_MS',
  'GEMINI_API_KEY',
  'GEMINI_MODEL',
  'GROQ_API_KEY',
  'GROQ_MODEL',
  'GROQ_API_URL',
  'NVIDIA_API_KEY',
  'NVIDIA_MODEL',
  'NVIDIA_API_URL',
  'OPENROUTER_API_KEY',
  'OPENROUTER_MODEL',
  'OPENROUTER_API_URL',
  'MISTRAL_API_KEY',
  'MISTRAL_MODEL',
  'MISTRAL_API_URL',
  'COHERE_API_KEY',
  'COHERE_MODEL',
  'COHERE_API_URL',
];
const envBackup = new Map<string, string | undefined>();
for (const key of ENV_KEYS) envBackup.set(key, process.env[key]);

const request = { systemInstruction: 'Réponds brièvement.', prompt: 'Question de test' };

function minimalPortfolio(): PortfolioSummary {
  return {
    confirmedCapitalUsdt: 100,
    initialCapitalUsdt: 100,
    targetCapitalUsdt: 200,
    pendingRewardsUsdt: 0,
    pendingTransfersNetUsdt: 0,
    priceStale: false,
  } as unknown as PortfolioSummary;
}

async function main(): Promise<void> {
  console.log('== Configuration de la chaîne ==');

  for (const key of ENV_KEYS) delete process.env[key];
  check('ordre par défaut', getAiProviderOrder().join(',') === 'gemini,groq,nvidia,openrouter,mistral,cohere');
  check('aucun fournisseur configuré', !isAssistantConfigured());

  process.env.AI_PROVIDER_ORDER = 'mistral, inconnu, openrouter,mistral';
  check('ordre personnalisé filtré et dédoublonné', getAiProviderOrder().join(',') === 'mistral,openrouter');
  process.env.AI_PROVIDER_ORDER = 'inexistant';
  check('ordre invalide → ordre par défaut', getAiProviderOrder().join(',') === 'gemini,groq,nvidia,openrouter,mistral,cohere');
  delete process.env.AI_PROVIDER_ORDER;

  console.log('\n== Bascule vers le fournisseur de secours ==');

  const openrouterDown = await startMock(500, '');
  const mistralUp = await startMock(200, 'Réponse de secours Mistral');
  process.env.GEMINI_API_KEY = '';
  process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
  process.env.MISTRAL_API_KEY = 'test-mistral-key';
  process.env.OPENROUTER_API_URL = openrouterDown.url;
  process.env.MISTRAL_API_URL = mistralUp.url;
  process.env.AI_PROVIDER_ORDER = 'openrouter,mistral';

  resetAiProviderState();
  const first = await runAssistantCompletion(request);
  check('OpenRouter en échec → Mistral répond', first.result.provider === 'mistral' && first.result.answer === 'Réponse de secours Mistral');
  check(
    'tentatives tracées dans l’ordre',
    first.attempts.length === 2 && first.attempts[0].outcome === 'ERROR' && first.attempts[1].outcome === 'SUCCESS'
  );
  check('clé OpenRouter envoyée en Bearer', openrouterDown.authorizations()[0] === 'Bearer test-openrouter-key');
  check('clé Mistral envoyée en Bearer', mistralUp.authorizations()[0] === 'Bearer test-mistral-key');
  check('OpenRouter appelé une fois, Mistral une fois', openrouterDown.calls() === 1 && mistralUp.calls() === 1);

  console.log('\n== Disjoncteur (veille temporaire) ==');

  const second = await runAssistantCompletion(request);
  check('fournisseur en échec ignoré au 2e appel', openrouterDown.calls() === 1 && second.attempts[0].outcome === 'COOLDOWN');
  check('Mistral répond encore', second.result.provider === 'mistral' && mistralUp.calls() === 2);
  const status = getAiProviderStatus();
  const openrouterStatus = status.find((p) => p.provider === 'openrouter');
  check('veille visible dans le diagnostic', Boolean(openrouterStatus?.cooldownUntilUtc));
  check('diagnostic sans clé', !JSON.stringify(status).includes('test-openrouter-key'));

  console.log('\n== Tous les fournisseurs en échec → mode dégradé ==');

  const openrouterFail = await startMock(500, '');
  const mistralFail = await startMock(503, '');
  process.env.OPENROUTER_API_URL = openrouterFail.url;
  process.env.MISTRAL_API_URL = mistralFail.url;
  resetAiProviderState();

  const degraded = await runResearchAssistant({
    question: 'Quelles opportunités ?',
    language: 'fr',
    userCountry: 'FR',
    portfolio: minimalPortfolio(),
    opportunities: [],
    reports: [],
  });
  check('réponse dégradée sans erreur', degraded.degraded === true && degraded.model === 'local-rules');
  check('réponse dégradée non vide', degraded.answer.length > 20 && degraded.provider === 'local-rules');
  check(
    'deux échecs tracés',
    Array.isArray(degraded.attempts) &&
      degraded.attempts.length === 2 &&
      degraded.attempts.every((a) => a.outcome === 'ERROR')
  );
  check('premier fournisseur essayé puis second', openrouterFail.calls() === 1 && mistralFail.calls() === 1);

  let threw = false;
  try {
    await runAssistantCompletion(request);
  } catch (error) {
    threw = error instanceof AllAiProvidersFailedError;
  }
  check('3e appel : erreur sans requête réseau', threw && openrouterFail.calls() === 1 && mistralFail.calls() === 1);

  console.log('\n== Fournisseur non configuré ignoré ==');

  process.env.AI_PROVIDER_ORDER = 'gemini,mistral';
  process.env.OPENROUTER_API_URL = openrouterDown.url;
  process.env.MISTRAL_API_URL = mistralUp.url;
  resetAiProviderState();
  const skipped = await runAssistantCompletion(request);
  check('Gemini sans clé ignoré', skipped.attempts[0].outcome === 'NOT_CONFIGURED');
  check('Mistral prend le relais', skipped.result.provider === 'mistral');

  console.log('\n== Cohere en dernier secours ==');

  const mistralStillDown = await startMock(503, '');
  const cohereUp = await startMock(200, 'Réponse de secours Cohere', 'cohere');
  process.env.AI_PROVIDER_ORDER = 'openrouter,mistral,cohere';
  process.env.OPENROUTER_API_URL = openrouterDown.url;
  process.env.MISTRAL_API_URL = mistralStillDown.url;
  process.env.COHERE_API_KEY = 'test-cohere-key';
  process.env.COHERE_API_URL = cohereUp.url;
  resetAiProviderState();
  const withCohere = await runAssistantCompletion(request);
  check('OpenRouter et Mistral en échec → Cohere répond', withCohere.result.provider === 'cohere' && withCohere.result.answer === 'Réponse de secours Cohere');
  check(
    'tentatives OpenRouter, Mistral puis Cohere',
    withCohere.attempts.map((a) => a.outcome).join(',') === 'ERROR,ERROR,SUCCESS'
  );
  check('clé Cohere envoyée en Bearer', cohereUp.authorizations()[0] === 'Bearer test-cohere-key');

  console.log('\n== Groq et NVIDIA comme secours ==');

  const groqDown = await startMock(503, '');
  const nvidiaUp = await startMock(200, 'Réponse de secours NVIDIA');
  const groqUp = await startMock(200, 'Réponse de secours Groq');
  process.env.AI_PROVIDER_ORDER = 'groq,nvidia';
  process.env.GROQ_API_KEY = 'test-groq-key';
  process.env.GROQ_API_URL = groqDown.url;
  process.env.NVIDIA_API_KEY = 'test-nvidia-key';
  process.env.NVIDIA_API_URL = nvidiaUp.url;
  resetAiProviderState();
  const viaNvidia = await runAssistantCompletion(request);
  check(
    'Groq en échec → NVIDIA répond',
    viaNvidia.result.provider === 'nvidia' && viaNvidia.result.answer === 'Réponse de secours NVIDIA'
  );
  check('clé NVIDIA envoyée en Bearer', nvidiaUp.authorizations()[0] === 'Bearer test-nvidia-key');
  check('clé Groq envoyée en Bearer', groqDown.authorizations()[0] === 'Bearer test-groq-key');
  check('NVIDIA appelé une fois', nvidiaUp.calls() === 1);

  process.env.AI_PROVIDER_ORDER = 'gemini,groq,nvidia';
  process.env.GROQ_API_KEY = 'test-groq-key';
  process.env.GROQ_API_URL = groqUp.url;
  resetAiProviderState();
  const viaGroq = await runAssistantCompletion(request);
  check(
    'Gemini sans clé puis Groq répond',
    viaGroq.result.provider === 'groq' && viaGroq.attempts[0].outcome === 'NOT_CONFIGURED'
  );
  check('modèle Groq par défaut', viaGroq.result.model === 'openai/gpt-oss-20b');
  check('modèle NVIDIA par défaut', viaNvidia.result.model === 'nvidia/nemotron-3.5-lightning-30b-a3b');
  delete process.env.GROQ_API_URL;
  delete process.env.NVIDIA_API_URL;

  console.log('\n== Rédaction des journaux ==');

  delete process.env.OPENROUTER_API_KEY;
  delete process.env.MISTRAL_API_KEY;
  check('clé OpenRouter masquée', redactForLog('sk-or-v1-abcdefgh12345678').includes('[_cle]'));
  check('clé Mistral masquée', redactForLog('mstrl_abcdefgh12345678').includes('[_cle]'));
  check('clé Groq masquée', redactForLog('gsk_abcdefgh12345678').includes('[_cle]'));
  check('clé NVIDIA masquée', redactForLog('nvapi-abcdefgh12345678').includes('[_cle]'));
  process.env.GROQ_API_KEY = 'groq-test-secret-value-1234';
  check('clé Groq masquée par nom', redactForLog('groq-test-secret-value-1234').includes('[GROQ_API_KEY]'));
  process.env.NVIDIA_API_KEY = 'nvidia-test-secret-value-1234';
  check('clé NVIDIA masquée par nom', redactForLog('nvidia-test-secret-value-1234').includes('[NVIDIA_API_KEY]'));
  delete process.env.GROQ_API_KEY;
  delete process.env.NVIDIA_API_KEY;
  process.env.COHERE_API_KEY = 'cohere-test-secret-value-1234';
  check('clé Cohere masquée', redactForLog('cohere-test-secret-value-1234').includes('[COHERE_API_KEY]'));
  check('diagnostic Cohere sans clé', !JSON.stringify(getAiProviderStatus()).includes('test-cohere-key'));
  delete process.env.COHERE_API_KEY;

  await Promise.all([
    openrouterDown.close(),
    mistralUp.close(),
    openrouterFail.close(),
    mistralFail.close(),
    mistralStillDown.close(),
    cohereUp.close(),
    groqDown.close(),
    nvidiaUp.close(),
    groqUp.close(),
  ]);

  for (const key of ENV_KEYS) {
    const value = envBackup.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  console.log(`\nRésultat : ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.error('Échecs :', failures.join(' | '));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error('Erreur inattendue :', error);
  process.exit(1);
});
