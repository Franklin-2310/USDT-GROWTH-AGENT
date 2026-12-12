import { GoogleGenAI } from '@google/genai';
import type { JobRunReport, Opportunity, PortfolioSummary } from '../src/types/domain.ts';
import { withOutboundSlot } from './outbound.ts';

/** Modèle par défaut, surchargeable sans redéploiement de code. */
const DEFAULT_MODEL = 'gemini-4-hydrogen';

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function runResearchAssistant(params: {
  question: string;
  language: 'fr' | 'en' | 'es' | 'pt' | 'ar';
  userCountry: string;
  portfolio: PortfolioSummary;
  opportunities: Opportunity[];
  reports: JobRunReport[];
}): Promise<{ answer: string; citations: string[]; generatedAtUtc: string; model: string }> {
  const ai = getClient();

  const groundedContext = {
    referenceDateUtc: new Date().toISOString(),
    userCountry: params.userCountry,
    portfolio: {
      confirmedCapitalUsdt: params.portfolio.confirmedCapitalUsdt,
      initialCapitalUsdt: params.portfolio.initialCapitalUsdt,
      targetCapitalUsdt: params.portfolio.targetCapitalUsdt,
      pendingRewardsUsdt: params.portfolio.pendingRewardsUsdt,
      pendingTransfersNetUsdt: params.portfolio.pendingTransfersNetUsdt,
      priceStale: params.portfolio.priceStale,
    },
    opportunities: params.opportunities.map((o) => ({
      id: o.id,
      title: o.title,
      platform: o.protocolOrPlatform,
      network: o.network,
      eligibility: o.eligibility,
      eligibilityReason: o.eligibilityReason,
      scoreTotal: o.score?.total,
      requiresDeposit: o.requiresDeposit,
      minDepositUsdt: o.minDepositUsdt,
      requiresKyc: o.requiresKyc,
      netEstimatedUsdt: o.netEstimatedUsdt,
      deadlineUtc: o.deadlineUtc,
      officialUrl: o.evidence.officialUrl,
      sourceName: o.evidence.sourceName,
      capturedAtUtc: o.evidence.capturedAtUtc,
      excerpt: o.evidence.excerpt,
      riskFlags: o.riskFlags,
      isDemo: o.isDemo,
    })),
    recentReports: params.reports.slice(0, 3).map((r) => ({
      id: r.id,
      jobName: r.jobName,
      status: r.status,
      finishedAtUtc: r.finishedAtUtc,
      sourcesSucceeded: r.sourcesSucceeded,
      sourcesFailed: r.sourcesFailed,
      summaryText: r.summaryText,
    })),
  };

  const langNames: Record<'fr' | 'en' | 'es' | 'pt' | 'ar', string> = {
    fr: 'French (français)',
    en: 'English',
    es: 'Spanish (español)',
    pt: 'Portuguese (português)',
    ar: 'Arabic (العربية)',
  };

  const systemInstruction = `You are the Sourced Research Assistant for USDT Growth Agent.
Strict rules:
1. Answer ONLY using the opportunity sheets, evidence snapshots, and reports in the JSON context.
2. Explicitly cite sources (sourceName, officialUrl, capturedAtUtc) and state when entries are DEMO.
3. Highlight uncertainties, KYC/country conditions, and NEVER state assumptions as facts.
4. Make no yield promises and remind that transfers are non-custodial.
5. Respond concisely and clearly in ${langNames[params.language] || 'French'}.`;

  const model = getGeminiModel();
  // Un seul appel Gemini à la fois, et un réessai quand le quota minute est
  // dépassé (429 / RESOURCE_EXHAUSTED) : le SDK ne le fait pas pour nous.
  const response = await withOutboundSlot('gemini', async () => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await ai.models.generateContent({
          model,
          contents: `Contexte persisté vérifié :\n${JSON.stringify(groundedContext, null, 2)}\n\nQuestion utilisateur :\n${params.question}`,
          config: {
            systemInstruction,
          },
        });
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
    throw new Error('EMPTY_MODEL_RESPONSE');
  }

  const citations = params.opportunities
    .filter((o) => answer.toLowerCase().includes(o.protocolOrPlatform.toLowerCase()) || answer.includes(o.evidence.officialUrl))
    .map((o) => `${o.evidence.sourceName} (${o.evidence.capturedAtUtc.slice(0, 10)}) — ${o.evidence.officialUrl}`);

  return {
    answer,
    citations,
    generatedAtUtc: new Date().toISOString(),
    model,
  };
}

/**
 * Mode dégradé sans clé API : réponse déterministe construite à partir des
 * mêmes données vérifiées, clairement étiquetée comme non générée par un modèle.
 * Le produit reste utilisable sans dépendre d'un service externe.
 */
export function buildDegradedAnswer(params: {
  question: string;
  language: 'fr' | 'en' | 'es' | 'pt' | 'ar';
  portfolio: PortfolioSummary;
  opportunities: Opportunity[];
}): { answer: string; citations: string[]; generatedAtUtc: string; model: string; degraded: true } {
  const eligible = params.opportunities
    .filter((o) => o.eligibility === 'CONFIRMED')
    .slice(0, 3);

  const lines: string[] = [];
  if (params.language === 'fr') {
    lines.push('Réponse hors ligne : aucune clé Gemini n’est configurée sur ce serveur.');
    lines.push(
      `Capital confirmé : ${params.portfolio.confirmedCapitalUsdt} USDT · objectif : ${params.portfolio.targetCapitalUsdt} USDT.`
    );
    lines.push(
      eligible.length > 0
        ? `Opportunités éligibles confirmées : ${eligible.map((o) => `${o.title} (${o.network}, ${o.netEstimatedUsdt} USDT net estimé)`).join(' ; ')}.`
        : 'Aucune opportunité confirmée éligible pour votre profil à cet instant.'
    );
    lines.push('Cette synthèse est calculée localement à partir des données persistées, sans modèle de langage.');
  } else {
    lines.push('Offline answer: no Gemini key is configured on this server.');
    lines.push(
      `Confirmed capital: ${params.portfolio.confirmedCapitalUsdt} USDT · target: ${params.portfolio.targetCapitalUsdt} USDT.`
    );
    lines.push(
      eligible.length > 0
        ? `Confirmed eligible opportunities: ${eligible.map((o) => `${o.title} (${o.network}, ~${o.netEstimatedUsdt} USDT net)`).join('; ')}.`
        : 'No confirmed eligible opportunity for your profile right now.'
    );
    lines.push('This summary is computed locally from persisted data, without any language model.');
  }

  return {
    answer: lines.join('\n'),
    citations: eligible.map((o) => `${o.evidence.sourceName} (${o.evidence.capturedAtUtc.slice(0, 10)}) — ${o.evidence.officialUrl}`),
    generatedAtUtc: new Date().toISOString(),
    model: 'local-rules',
    degraded: true,
  };
}
