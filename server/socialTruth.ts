import type {
  SocialSample,
  SocialSignal,
  SocialSourceStatus,
  SocialTruthReport,
} from '../src/types/domain.ts';

/**
 * Analyse pure des mentions sociales publiques (phase 9).
 *
 * Objectif : estimer si une opportunité est réelle ou probablement une arnaque
 * à partir de ce que les gens en disent publiquement. La logique reprend les
 * principes du projet memecoin-discovery-engine (MIT) : volume de mentions,
 * diversité des auteurs, spam, mots-clés d'alerte, concentration.
 *
 * Aucune donnée privée n'est utilisée et aucune mention n'est publiée sans
 * preuve : chaque échantillon garde son lien public et sa date.
 */

const SUSPICIOUS_PATTERN =
  /\b(scam(?:mer|med|s)?|rug\s?pull(?:ed)?|rugpull(?:ed)?|ponzi|fraud(?:ulent)?|fake|honeypot|phishing|arnaque|escroquer(?:ie)?|faux|fraude|pirat(?:age|é)|impossible\s+de\s+retirer|retrait\s+bloqu[ée]|can'?t\s+withdraw|withdraw(?:al)?\s+(?:blocked|stuck|disabled)|funds?\s+stolen|perdu\s+mes\s+fonds)\b/i;

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function cleanText(value: string, max = 240): string {
  const text = String(value ?? '').replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalizeForDuplicate(text: string): string {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' http ')
    .replace(/[@#][\w.-]+/g, ' ')
    .replace(/[^a-z0-9à-ÿ ]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function authorKey(sample: SocialSample): string {
  return `${sample.source}:${sample.author.trim().toLowerCase()}`;
}

function validIso(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString();
}

/**
 * Construit le rapport de vérité sociale à partir des mentions collectées.
 * Fonction pure : `now` et les échantillons sont fournis par l'appelant.
 */
export function analyzeSocialTruth(input: {
  query: string;
  samples: SocialSample[];
  sources: SocialSourceStatus[];
  now?: Date;
}): SocialTruthReport {
  const now = input.now ?? new Date();
  const query = input.query.trim().slice(0, 120);
  const samples = input.samples
    .filter((s) => s && typeof s.text === 'string' && s.text.trim().length > 0)
    .map((s) => ({
      source: s.source,
      author: cleanText(s.author || 'inconnu', 80),
      url: /^https:\/\//i.test(s.url ?? '') ? s.url : '',
      createdAtUtc: validIso(s.createdAtUtc),
      text: cleanText(s.text, 240),
    }))
    .filter((s) => s.url.length > 0)
    .sort((a, b) => b.createdAtUtc.localeCompare(a.createdAtUtc));

  const mentions = samples.length;
  const uniqueAuthors = new Set(samples.map(authorKey)).size;

  const textCounts = new Map<string, number>();
  for (const sample of samples) {
    const key = normalizeForDuplicate(sample.text);
    if (key.length < 12) continue;
    textCounts.set(key, (textCounts.get(key) ?? 0) + 1);
  }
  const duplicateCount = Array.from(textCounts.values()).reduce((acc, count) => acc + (count > 1 ? count : 0), 0);
  const spamRatio = mentions > 0 ? duplicateCount / mentions : 0;

  const authorCounts = new Map<string, number>();
  for (const sample of samples) {
    const key = authorKey(sample);
    authorCounts.set(key, (authorCounts.get(key) ?? 0) + 1);
  }
  const topAuthorCount = Math.max(0, ...Array.from(authorCounts.values()));
  const topAuthorShare = mentions > 0 ? topAuthorCount / mentions : 0;

  const suspiciousCount = samples.filter((s) => SUSPICIOUS_PATTERN.test(s.text)).length;
  const suspiciousRatio = mentions > 0 ? suspiciousCount / mentions : 0;

  const oneHourAgo = now.getTime() - 3600_000;
  const recentCount = samples.filter((s) => new Date(s.createdAtUtc).getTime() >= oneHourAgo).length;
  const burstRatio = mentions > 0 ? recentCount / mentions : 0;

  const signals: SocialSignal[] = [];
  signals.push({
    id: 'volume',
    label: 'Mentions publiques',
    value: String(mentions),
    risk: mentions === 0 ? 'MEDIUM' : mentions < 3 ? 'MEDIUM' : 'LOW',
    detail:
      mentions === 0
        ? 'Aucune mention trouvée sur les sources publiques interrogées. Absence de preuve, pas preuve d’arnaque.'
        : `${mentions} mention(s) sur ${uniqueAuthors} auteur(s) distinct(s).`,
  });

  if (mentions > 0) {
    signals.push({
      id: 'authors',
      label: 'Diversité des auteurs',
      value: `${uniqueAuthors}/${mentions}`,
      risk: uniqueAuthors <= 1 && mentions >= 3 ? 'HIGH' : uniqueAuthors * 2 < mentions ? 'MEDIUM' : 'LOW',
      detail:
        uniqueAuthors <= 1 && mentions >= 3
          ? 'Toutes les mentions viennent d’un seul compte : signal de message coordonné.'
          : 'Plus les auteurs sont distincts, plus le signal est crédible.',
    });
    signals.push({
      id: 'spam',
      label: 'Répétition / spam',
      value: `${clampPct(spamRatio * 100)} %`,
      risk: spamRatio >= 0.5 ? 'HIGH' : spamRatio >= 0.25 ? 'MEDIUM' : 'LOW',
      detail: 'Part des messages dont le texte est identique ou quasi identique.',
    });
    signals.push({
      id: 'suspicion',
      label: 'Mots-clés d’alerte',
      value: `${clampPct(suspiciousRatio * 100)} %`,
      risk: suspiciousRatio >= 0.25 ? 'HIGH' : suspiciousRatio > 0 ? 'MEDIUM' : 'LOW',
      detail:
        suspiciousCount > 0
          ? `${suspiciousCount} message(s) parlent d’arnaque, de retrait bloqué ou de piratage.`
          : 'Aucun message ne mentionne arnaque, retrait bloqué ou piratage.',
    });
    signals.push({
      id: 'burst',
      label: 'Pic d’activité récent',
      value: `${clampPct(burstRatio * 100)} %`,
      risk: burstRatio >= 0.8 && mentions >= 5 ? 'MEDIUM' : 'LOW',
      detail: 'Part des mentions publiées dans la dernière heure (pic artificiel possible).',
    });
  }

  let truthScore = 0;
  if (mentions > 0) {
    let score = 25;
    score += Math.min(35, uniqueAuthors * 5);
    if (mentions >= 3) score += 10;
    if (mentions >= 5) score += 10;
    if (mentions >= 20) score += 5;
    score -= suspiciousRatio * 60;
    score -= spamRatio * 30;
    score -= Math.max(0, topAuthorShare - 0.4) * 40;
    if (burstRatio >= 0.8 && mentions >= 5) score -= 8;
    truthScore = clampPct(score);
  }

  let scamRisk = 0;
  if (mentions === 0) {
    scamRisk = 30;
  } else {
    let risk = suspiciousRatio * 80;
    risk += spamRatio * 20;
    risk += Math.max(0, topAuthorShare - 0.5) * 30;
    if (burstRatio >= 0.8 && mentions >= 5) risk += 8;
    if (uniqueAuthors <= 1 && mentions >= 3) risk += 15;
    scamRisk = clampPct(risk);
  }

  let verdict: SocialTruthReport['verdict'];
  if (suspiciousRatio >= 0.25 || scamRisk >= 60) {
    verdict = 'LIKELY_SCAM';
  } else if (mentions >= 3 && truthScore >= 65 && suspiciousRatio <= 0.1) {
    verdict = 'REAL';
  } else {
    verdict = 'UNCERTAIN';
  }

  return {
    query,
    collectedAtUtc: now.toISOString(),
    sources: input.sources,
    mentions,
    uniqueAuthors,
    spamRatio: Number(spamRatio.toFixed(3)),
    burstRatio: Number(burstRatio.toFixed(3)),
    suspiciousRatio: Number(suspiciousRatio.toFixed(3)),
    truthScore,
    scamRisk,
    verdict,
    signals,
    samples: samples.slice(0, 8),
  };
}

export const __socialTruthInternals = { SUSPICIOUS_PATTERN, normalizeForDuplicate };
