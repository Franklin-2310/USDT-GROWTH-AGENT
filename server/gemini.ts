import { GoogleGenAI } from '@google/genai';
import type { JobRunReport, Opportunity, PortfolioSummary } from '../src/types/domain.ts';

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

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Contexte persisté vérifié :\n${JSON.stringify(groundedContext, null, 2)}\n\nQuestion utilisateur :\n${params.question}`,
    config: {
      systemInstruction,
    },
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
    model: 'gemini-4-hydrogen',
  };
}
