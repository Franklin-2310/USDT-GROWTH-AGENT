import React, { useState } from 'react';
import { Bell, CheckSquare, Clock, Square } from 'lucide-react';
import { apiFetch, formatDateTime } from '../lib/api';
import { getTranslations } from '../lib/i18n';
import type { MissionTask, UserProfile } from '../types/domain';

interface MissionsViewProps {
  user: UserProfile;
  missions: MissionTask[];
  onChanged: () => void;
}

export const MissionsView: React.FC<MissionsViewProps> = ({ user, missions, onChanged }) => {
  const t = getTranslations(user.language);
  const [editingProofId, setEditingProofId] = useState<string | null>(null);
  const [proofNote, setProofNote] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const toggleStep = async (mission: MissionTask, stepId: string) => {
    setSavingId(mission.id);
    const updatedSteps = mission.steps.map((s) =>
      s.id === stepId ? { ...s, completed: !s.completed } : s
    );
    const allDone = updatedSteps.length > 0 && updatedSteps.every((s) => s.completed);
    try {
      await apiFetch(`/api/v1/missions/${mission.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          steps: updatedSteps,
          status: allDone ? 'COMPLETED' : 'IN_PROGRESS',
        }),
      });
      onChanged();
    } finally {
      setSavingId(null);
    }
  };

  const toggleReminder = async (mission: MissionTask) => {
    setSavingId(mission.id);
    try {
      await apiFetch(`/api/v1/missions/${mission.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ reminderEnabled: !mission.reminderEnabled }),
      });
      onChanged();
    } finally {
      setSavingId(null);
    }
  };

  const saveProof = async (mission: MissionTask) => {
    setSavingId(mission.id);
    try {
      await apiFetch(`/api/v1/missions/${mission.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ proofNote, proofUrl }),
      });
      setEditingProofId(null);
      onChanged();
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">{t.views.missionsTitle}</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">{t.views.missionsSub}</p>
      </div>

      {missions.length === 0 ? (
        <div className="p-6 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-muted)]">
          Aucune mission en cours. Ouvrez l’onglet Opportunités et cliquez sur « Suivre » pour générer une checklist.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {missions.map((m) => {
            const doneCount = m.steps.filter((s) => s.completed).length;
            const pct = m.steps.length > 0 ? Math.round((doneCount / m.steps.length) * 100) : 0;
            const isOverdue = m.status === 'OVERDUE';

            return (
              <div key={m.id} className="p-5 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs text-[var(--text-muted)]">
                      {m.protocolOrPlatform} · Échéance : {formatDateTime(m.deadlineUtc, user.timezone)}
                    </p>
                    <h2 className="mt-1 font-display text-base font-semibold text-[var(--text-primary)]">{m.title}</h2>
                  </div>
                  <span
                    className={`text-xs font-semibold shrink-0 ${
                      m.status === 'COMPLETED'
                        ? 'text-[var(--status-confirmed)]'
                        : isOverdue
                          ? 'text-[var(--status-error)]'
                          : 'text-[var(--accent-secondary)]'
                    }`}
                  >
                    {m.status}
                  </span>
                </div>

                <div>
                  <div className="flex justify-between text-xs text-[var(--text-muted)] mb-1.5 tabular-nums">
                    <span>Progression checklist</span>
                    <span className="font-mono font-semibold text-[var(--text-primary)]">{doneCount}/{m.steps.length} ({pct}%)</span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        m.status === 'COMPLETED' ? 'bg-[var(--status-confirmed)]' : 'bg-[var(--accent-primary)]'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  {m.steps.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      disabled={savingId === m.id}
                      onClick={() => toggleStep(m, s.id)}
                      className="w-full min-h-[44px] px-3 py-2 rounded-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] flex items-center gap-3 text-left text-xs transition-colors"
                    >
                      {s.completed ? (
                        <CheckSquare className="w-4 h-4 text-[var(--status-confirmed)] shrink-0" />
                      ) : (
                        <Square className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                      )}
                      <span className={s.completed ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'}>
                        {s.label}
                      </span>
                    </button>
                  ))}
                </div>

                {editingProofId === m.id ? (
                  <div className="p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] space-y-2.5">
                    <input
                      type="text"
                      value={proofNote}
                      onChange={(e) => setProofNote(e.target.value)}
                      placeholder="Note de preuve (ex. ID soumission, capture)"
                      className="w-full min-h-[44px] px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                    />
                    <input
                      type="url"
                      value={proofUrl}
                      onChange={(e) => setProofUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full min-h-[44px] px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] font-mono text-xs text-[var(--text-primary)]"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingProofId(null)}
                        className="min-h-[40px] px-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]"
                      >
                        Annuler
                      </button>
                      <button
                        type="button"
                        onClick={() => saveProof(m)}
                        className="min-h-[40px] px-4 rounded-lg bg-[var(--accent-secondary)] text-[var(--accent-secondary-contrast)] text-xs font-semibold"
                      >
                        Sauvegarder preuve
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs">
                    <div className="text-[var(--text-muted)] truncate max-w-xs">
                      {m.proofNote ? `Preuve : ${m.proofNote}` : 'Aucune note de preuve'}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleReminder(m)}
                        className={`min-h-[44px] px-3 rounded-[10px] border inline-flex items-center gap-1.5 ${
                          m.reminderEnabled
                            ? 'bg-[var(--bg-elevated)] border-[var(--accent-primary)] text-[var(--text-primary)]'
                            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                        }`}
                      >
                        <Bell className="w-3.5 h-3.5 text-[var(--accent-secondary)]" />
                        <span>{m.reminderEnabled ? 'Rappel actif' : 'Rappel coupé'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingProofId(m.id);
                          setProofNote(m.proofNote || '');
                          setProofUrl(m.proofUrl || '');
                        }}
                        className="min-h-[44px] px-3 rounded-[10px] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] inline-flex items-center gap-1.5"
                      >
                        <Clock className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                        <span>Preuve</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
