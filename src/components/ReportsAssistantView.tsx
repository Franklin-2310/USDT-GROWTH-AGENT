import React, { useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Download,
  FileText,
  Play,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { apiFetch, downloadTextFile, formatDateTime } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type { AlertItem, JobRunReport, RiskScanResult, UserProfile } from '../types/domain';

interface ReportsAssistantViewProps {
  user: UserProfile;
  reports: JobRunReport[];
  alerts: AlertItem[];
  onChanged: () => void;
}

export const ReportsAssistantView: React.FC<ReportsAssistantViewProps> = ({
  user,
  reports,
  alerts,
  onChanged,
}) => {
  const t = getTranslations(user.language);
  const [subTab, setSubTab] = useState<'REPORTS' | 'ASSISTANT' | 'RISK'>('REPORTS');
  const [runningScan, setRunningScan] = useState(false);

  const [question, setQuestion] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiResponse, setAiResponse] = useState<{
    answer: string;
    citations: string[];
    generatedAtUtc: string;
    model: string;
  } | null>(null);

  const [riskUrl, setRiskUrl] = useState('');
  const [riskMessage, setRiskMessage] = useState('');
  const [riskSignature, setRiskSignature] = useState('');
  const [riskResult, setRiskResult] = useState<RiskScanResult | null>(null);
  const [riskLoading, setRiskLoading] = useState(false);

  const handleRunScan = async () => {
    setRunningScan(true);
    try {
      await apiFetch('/api/v1/reports/run-scan', { method: 'POST' });
      onChanged();
    } finally {
      setRunningScan(false);
    }
  };

  const handleMarkAlertRead = async (id: string) => {
    await apiFetch(`/api/v1/alerts/${id}/read`, { method: 'POST' });
    onChanged();
  };

  const handleExportReportsJson = () => {
    downloadTextFile(
      'usdt-growth-reports.json',
      JSON.stringify({ reports, alerts }, null, 2),
      'application/json'
    );
  };

  const handleExportReportsCsv = () => {
    const header = 'id,jobName,startedAtUtc,finishedAtUtc,durationMs,status,opportunitiesVerifiedCount,summaryText\n';
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = reports
      .map((r) =>
        [r.id, r.jobName, r.startedAtUtc, r.finishedAtUtc, r.durationMs, r.status, r.opportunitiesVerifiedCount, r.summaryText]
          .map(esc)
          .join(',')
      )
      .join('\n');
    downloadTextFile('usdt-growth-reports.csv', header + rows, 'text/csv;charset=utf-8');
  };

  const handleAskGemini = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setAiError(null);
    setAiLoading(true);
    try {
      const res = await apiFetch<{
        answer: string;
        citations: string[];
        generatedAtUtc: string;
        model: string;
      }>('/api/v1/assistant/query', {
        method: 'POST',
        body: JSON.stringify({ question }),
      });
      setAiResponse(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Erreur Gemini API');
    } finally {
      setAiLoading(false);
    }
  };

  const handleRiskScan = async (e: React.FormEvent) => {
    e.preventDefault();
    setRiskLoading(true);
    try {
      const res = await apiFetch<{ result: RiskScanResult }>('/api/v1/risk/scan', {
        method: 'POST',
        body: JSON.stringify({
          url: riskUrl,
          message: riskMessage,
          contractOrSignature: riskSignature,
        }),
      });
      setRiskResult(res.result);
    } finally {
      setRiskLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">{t.views.reportsTitle}</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{t.views.reportsSub}</p>
        </div>

        <div className="flex p-1 rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] w-full sm:w-fit overflow-x-auto">
          <button
            type="button"
            onClick={() => setSubTab('REPORTS')}
            className={`min-h-[44px] px-3.5 rounded-[9px] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
              subTab === 'REPORTS' ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <FileText className="w-4 h-4 text-[var(--accent-secondary)]" />
            <span>Rapports & Alertes</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('ASSISTANT')}
            className={`min-h-[44px] px-3.5 rounded-[9px] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
              subTab === 'ASSISTANT' ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Bot className="w-4 h-4 text-[var(--accent-primary)]" />
            <span>Assistant IA</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('RISK')}
            className={`min-h-[44px] px-3.5 rounded-[9px] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
              subTab === 'RISK' ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            <ShieldAlert className="w-4 h-4 text-[var(--status-pending)]" />
            <span>Risk Detector</span>
          </button>
        </div>
      </div>

      {subTab === 'REPORTS' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={runningScan}
              onClick={handleRunScan}
              className="min-h-[44px] px-4 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-xs sm:text-sm font-medium text-white inline-flex items-center gap-2 transition-colors"
            >
              <Play className="w-4 h-4" />
              <span>{runningScan ? 'Scan en cours...' : 'Lancer un scan d’éligibilité'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportReportsJson}
              className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4 text-[var(--accent-secondary)]" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              onClick={handleExportReportsCsv}
              className="min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4 text-[var(--accent-secondary)]" />
              <span>Export CSV</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-3">
              <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">Historique des jobs ({reports.length})</h2>
              {reports.map((rep) => (
                <div key={rep.id} className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">{rep.jobName}</h3>
                      <p className="text-xs text-[var(--text-muted)] font-mono">
                        {formatDateTime(rep.finishedAtUtc, user.timezone)} · {rep.durationMs} ms · {rep.opportunitiesVerifiedCount} vérifiée(s)
                      </p>
                    </div>
                    <span
                      className={`text-xs font-semibold ${
                        rep.status === 'SUCCESS'
                          ? 'text-[var(--status-confirmed)]'
                          : rep.status === 'PARTIAL'
                            ? 'text-[var(--status-pending)]'
                            : 'text-[var(--status-error)]'
                      }`}
                    >
                      {rep.status}
                    </span>
                  </div>

                  <p className="text-xs text-[var(--text-secondary)]">{rep.summaryText}</p>

                  <div className="pt-2 border-t border-[var(--border-subtle)] text-xs space-y-1">
                    <p className="text-[var(--status-confirmed)]">
                      Sources réussies : {rep.sourcesSucceeded.join(', ')}
                    </p>
                    {rep.sourcesFailed.length > 0 && (
                      <div className="text-[var(--status-error)]">
                        Sources en erreur :{' '}
                        {rep.sourcesFailed.map((sf, i) => (
                          <span key={i}>{sf.source} ({sf.error})</span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="lg:col-span-5 space-y-3">
              <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">Centre d’alertes ({alerts.length})</h2>
              <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
                Telegram ({user.telegramEnabled && user.telegramHandle ? user.telegramHandle : 'non configuré'}) : aucune clé API, seed phrase ni code MFA n’est jamais transmis.
              </div>
              {alerts.length === 0 ? (
                <div className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
                  Aucune alerte enregistrée.
                </div>
              ) : (
                alerts.map((al) => (
                  <div
                    key={al.id}
                    className={`p-4 rounded-2xl border space-y-1.5 ${
                      al.read
                        ? 'bg-[var(--bg-elevated)] border-[var(--border-subtle)]'
                        : 'bg-[var(--bg-surface)] border-[var(--accent-primary)] shadow-xs'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 text-xs">
                      <span
                        className={`font-semibold ${
                          al.severity === 'ERROR'
                            ? 'text-[var(--status-error)]'
                            : al.severity === 'WARNING'
                              ? 'text-[var(--status-pending)]'
                              : al.severity === 'CONFIRMED'
                                ? 'text-[var(--status-confirmed)]'
                                : 'text-[var(--accent-secondary)]'
                        }`}
                      >
                        {al.title}
                      </span>
                      {!al.read && (
                        <button
                          type="button"
                          onClick={() => handleMarkAlertRead(al.id)}
                          className="text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline shrink-0"
                        >
                          Marquer lu
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">{al.message}</p>
                    <p className="text-[11px] font-mono text-[var(--text-muted)]">
                      {formatDateTime(al.createdAtUtc, user.timezone)}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {subTab === 'ASSISTANT' && (
        <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-5">
          <div>
            <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">Assistant de recherche sourcé</h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Répond exclusivement à partir de vos fiches d’opportunités persistées, preuves et rapports, avec citations et dates.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {[
              'Quelles opportunités sans dépôt sont éligibles pour mon pays ?',
              'Résume les risques et frais des opportunités actuelles.',
              'Pourquoi la source Bybit a-t-elle échoué dans le dernier rapport ?',
            ].map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => setQuestion(prompt)}
                className="min-h-[36px] px-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-xs text-[var(--text-secondary)] text-left transition-colors"
              >
                {prompt}
              </button>
            ))}
          </div>

          <form onSubmit={handleAskGemini} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              required
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Posez une question sur vos fiches vérifiées, conditions KYC ou rapports..."
              className="flex-1 min-h-[44px] px-4 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-sm text-[var(--text-primary)]"
            />
            <button
              type="submit"
              disabled={aiLoading}
              className="min-h-[44px] px-5 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-sm font-semibold text-white inline-flex items-center justify-center gap-2 shrink-0 transition-colors"
            >
              <Send className="w-4 h-4" />
              <span>{aiLoading ? 'Analyse...' : 'Analyser'}</span>
            </button>
          </form>

          {aiError && (
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-300 dark:border-red-500/40 text-xs text-red-800 dark:text-red-200">
              {aiError}
            </div>
          )}

          {aiResponse && (
            <div className="p-5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-4">
              <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span>Réponse sourcée ({aiResponse.model})</span>
                <span className="font-mono">{formatDateTime(aiResponse.generatedAtUtc, user.timezone)}</span>
              </div>
              <div className="text-sm text-[var(--text-primary)] whitespace-pre-wrap leading-relaxed">
                {aiResponse.answer}
              </div>
              {aiResponse.citations.length > 0 && (
                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-1 text-xs text-[var(--accent-secondary)]">
                  <span className="font-semibold text-[var(--text-primary)] block">Sources citées :</span>
                  {aiResponse.citations.map((c, idx) => (
                    <p key={idx} className="break-all">• {c}</p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {subTab === 'RISK' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleRiskScan} className="lg:col-span-6 p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">Risk & Scam Detector</h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Détecte les domaines suspects, demandes de seed phrase, approbations illimitées et promesses de rendement frauduleuses.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">URL suspecte à inspecter</label>
              <input
                type="text"
                value={riskUrl}
                onChange={(e) => setRiskUrl(e.target.value)}
                placeholder="https://claim-airdrop-example.xyz"
                className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Message / texte de campagne</label>
              <textarea
                rows={3}
                value={riskMessage}
                onChange={(e) => setRiskMessage(e.target.value)}
                placeholder="Collez un message reçu (ex. demande 12 mots, bonus garanti 2x...)"
                className="w-full p-3 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">Données contrat / signature (hex ou méthode)</label>
              <input
                type="text"
                value={riskSignature}
                onChange={(e) => setRiskSignature(e.target.value)}
                placeholder="Ex. setApprovalForAll / ffffffff..."
                className="w-full min-h-[44px] px-3.5 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
              />
            </div>
            <button
              type="submit"
              disabled={riskLoading}
              className="w-full min-h-[44px] px-5 rounded-[10px] bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)] text-sm font-semibold text-white transition-colors"
            >
              {riskLoading ? 'Analyse en cours...' : 'Analyser les risques'}
            </button>
          </form>

          <div className="lg:col-span-6 p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
            <h2 className="font-display text-lg font-semibold text-[var(--text-primary)]">Résultat de l’analyse</h2>
            {!riskResult ? (
              <p className="text-xs text-[var(--text-muted)]">
                Soumettez une URL, un message ou une signature pour obtenir une vérification heuristique immédiate.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[var(--text-muted)]">Niveau évalué</span>
                  <span
                    className={`font-mono text-sm font-bold ${
                      riskResult.riskLevel === 'CRITICAL'
                        ? 'text-[var(--status-error)]'
                        : riskResult.riskLevel === 'HIGH'
                          ? 'text-[var(--status-pending)]'
                          : 'text-[var(--status-confirmed)]'
                    }`}
                  >
                    {riskResult.riskLevel}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {riskResult.findings.map((f, i) => (
                    <div key={i} className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-1 text-xs">
                      <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
                        {f.severity === 'CRITICAL' ? (
                          <ShieldAlert className="w-4 h-4 text-[var(--status-error)] shrink-0" />
                        ) : f.severity === 'WARNING' ? (
                          <AlertTriangle className="w-4 h-4 text-[var(--status-pending)] shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 text-[var(--status-confirmed)] shrink-0" />
                        )}
                        <span>{f.title}</span>
                      </div>
                      <p className="text-[var(--text-secondary)]">{f.detail}</p>
                    </div>
                  ))}
                </div>

                <div className="p-3 rounded-[10px] bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-500/40 text-xs text-amber-900 dark:text-amber-200">
                  {riskResult.disclaimer}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
