import React, { useEffect, useMemo, useState } from 'react';
import {
  Cloud,
  CloudUpload,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  HardDrive,
  MessageSquarePlus,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { User } from 'firebase/auth';
import {
  InvestigationSession,
  NoteCategory,
  SessionFieldNote,
  TeamWorkspace,
  UserProfileDoc,
} from '../types/telemetry';
import {
  exportSessionCSV,
  exportSessionJSON,
  exportSessionMarkdownReport,
} from '../services/exportService';
import {
  addSessionFieldNote,
  subscribeSessionFieldNotes,
} from '../services/firebase';
import { SessionWaveformInspector } from './visualizations/SessionWaveformInspector';

interface Props {
  sessions: InvestigationSession[];
  selectedSessionId: string | null;
  onSelectSession: (id: string | null) => void;
  user: User | null;
  profile: UserProfileDoc | null;
  activeTeam: TeamWorkspace | null;
  isOnline: boolean;
  onSyncSession: (session: InvestigationSession, toTeam: boolean) => Promise<void>;
  onDeleteSession: (session: InvestigationSession) => Promise<void>;
  onUpdateSessionNotes: (session: InvestigationSession, notesSummary: string) => Promise<void>;
}

type SourceFilter = 'all' | 'local' | 'team_cloud' | 'personal_cloud';

export const ArchiveView: React.FC<Props> = ({
  sessions,
  selectedSessionId,
  onSelectSession,
  user,
  profile,
  activeTeam,
  isOnline,
  onSyncSession,
  onDeleteSession,
  onUpdateSessionNotes,
}) => {
  const [filter, setFilter] = useState<SourceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  // Collaborative field notes for team sessions
  const [teamNotes, setTeamNotes] = useState<SessionFieldNote[]>([]);
  const [noteOffsetSec, setNoteOffsetSec] = useState(0);
  const [noteCategory, setNoteCategory] = useState<NoteCategory>('emf');
  const [noteMessage, setNoteMessage] = useState('');
  const [postingNote, setPostingNote] = useState(false);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (filter !== 'all' && s.source !== filter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.location.toLowerCase().includes(q) ||
        s.ownerCallsign.toLowerCase().includes(q)
      );
    });
  }, [sessions, filter, searchQuery]);

  const activeSession = useMemo(() => {
    if (selectedSessionId) {
      const exact = sessions.find((s) => s.id === selectedSessionId);
      if (exact) return exact;
    }
    return filtered[0] ?? null;
  }, [sessions, filtered, selectedSessionId]);

  useEffect(() => {
    setNotesDraft(activeSession?.notesSummary ?? '');
    setConfirmDeleteId(null);
    setNoteOffsetSec(0);
  }, [activeSession?.id]);

  // Subscribe to real-time team field notes when viewing a team-synced session
  useEffect(() => {
    if (!activeSession || activeSession.source !== 'team_cloud' || !activeSession.teamId || !user) {
      setTeamNotes([]);
      return;
    }
    const unsub = subscribeSessionFieldNotes(
      activeSession.teamId,
      activeSession.id,
      user.uid,
      (notes) => setTeamNotes(notes),
      () => setTeamNotes([])
    );
    return () => unsub();
  }, [activeSession?.id, activeSession?.source, activeSession?.teamId, user]);

  const handleSaveNotes = async () => {
    if (!activeSession) return;
    setSavingNotes(true);
    setStatusFeedback(null);
    try {
      await onUpdateSessionNotes(activeSession, notesDraft);
      setStatusFeedback('Investigation summary saved.');
    } catch (err) {
      setStatusFeedback(err instanceof Error ? err.message : 'Unable to save notes.');
    } finally {
      setSavingNotes(false);
    }
  };

  const handleSync = async (session: InvestigationSession, toTeam: boolean) => {
    setSyncingId(session.id);
    setStatusFeedback(null);
    try {
      await onSyncSession(session, toTeam);
      setStatusFeedback(
        toTeam ? 'Session synchronized to team workspace.' : 'Session backed up to personal cloud.'
      );
    } catch (err) {
      setStatusFeedback(err instanceof Error ? err.message : 'Cloud sync failed.');
    } finally {
      setSyncingId(null);
    }
  };

  const handlePostTeamNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile || !activeTeam || !activeSession || !noteMessage.trim()) return;
    setPostingNote(true);
    setStatusFeedback(null);
    try {
      await addSessionFieldNote(
        user,
        profile,
        activeTeam,
        activeSession.id,
        noteOffsetSec,
        noteCategory,
        noteMessage
      );
      setNoteMessage('');
      setStatusFeedback('Field note synced to team timeline.');
    } catch (err) {
      setStatusFeedback(err instanceof Error ? err.message : 'Failed to post field note.');
    } finally {
      setPostingNote(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#0B1222] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {(
            [
              { id: 'all', label: `All (${sessions.length})` },
              { id: 'local', label: 'Offline Local' },
              { id: 'team_cloud', label: 'Team Cloud' },
              { id: 'personal_cloud', label: 'Personal Cloud' },
            ] as { id: SourceFilter; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-2 min-h-[38px] rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                filter === tab.id
                  ? 'bg-[#2563EB] text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by title, site, or callsign..."
            className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B1222] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
          />
        </div>
      </div>

      {/* Master-Detail Archive Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Session List (Left 4 columns) */}
        <div className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recorded Investigations
            </h2>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {filtered.length} logs
            </span>
          </div>

          {filtered.length === 0 ? (
            <div className="p-6 text-center space-y-2">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                No recorded sessions yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Start a live capture from the Monitor tab. All high-frequency sessions are stored offline in IndexedDB and can be exported or synced anytime.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800/80 max-h-[640px] overflow-y-auto">
              {filtered.map((s) => {
                const selected = activeSession?.id === s.id;
                return (
                  <button
                    key={`${s.source}-${s.id}`}
                    type="button"
                    onClick={() => onSelectSession(s.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors space-y-1.5 ${
                      selected
                        ? 'bg-[#2563EB]/10 dark:bg-[#2563EB]/15'
                        : 'hover:bg-slate-50 dark:hover:bg-[#101A33]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-1">
                        {s.title}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-[#E11D8F] dark:text-[#F472B6] shrink-0">
                        {s.anomalyCount} ev
                      </span>
                    </div>

                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {s.location} · {s.ownerCallsign}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>
                        {new Date(s.startedAtIso).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        {s.source === 'team_cloud' ? (
                          <>
                            <Users className="w-3 h-3 text-[#2563EB] dark:text-[#38BDF8]" />
                            Team
                          </>
                        ) : s.source === 'personal_cloud' ? (
                          <>
                            <Cloud className="w-3 h-3 text-[#38BDF8]" />
                            Cloud
                          </>
                        ) : (
                          <>
                            <HardDrive className="w-3 h-3 text-slate-400" />
                            {s.syncStatus === 'pending_sync' ? 'Queued' : 'Offline'}
                          </>
                        )}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Post-Investigation Analysis Inspector (Right 8 columns) */}
        <div className="lg:col-span-8">
          {!activeSession ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] p-10 text-center space-y-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Post-Investigation Inspector
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                Select a recorded investigation log to inspect recorded energy waveforms, scrub threshold anomalies, collaborate on timestamped field notes, and export CSV, JSON, or Markdown reports.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] p-5 space-y-6">
              {/* Session Header + Export Actions */}
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800/80">
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                    {activeSession.title}
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span>{activeSession.location}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeSession.ownerCallsign}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {activeSession.durationSec.toFixed(1)}s @ {activeSession.sampleRateHz} Hz
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {activeSession.totalSamples.toLocaleString()} samples
                    </span>
                  </div>
                </div>

                {/* Export & Cloud Sync Actions */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => exportSessionCSV(activeSession)}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-medium transition-colors whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => exportSessionJSON(activeSession, teamNotes)}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[#2563EB] text-slate-800 dark:text-slate-100 text-xs font-medium transition-colors whitespace-nowrap"
                  >
                    <FileJson className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#38BDF8]" />
                    JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => exportSessionMarkdownReport(activeSession, teamNotes)}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[#E11D8F] text-slate-800 dark:text-slate-100 text-xs font-medium transition-colors whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#E11D8F] dark:text-[#F472B6]" />
                    Report
                  </button>
                </div>
              </div>

              {statusFeedback && (
                <div className="rounded-lg border border-[#2563EB]/30 bg-[#2563EB]/10 px-3.5 py-2.5 text-xs text-slate-800 dark:text-slate-100">
                  {statusFeedback}
                </div>
              )}

              {/* Peak Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B17] p-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Peak EMF Δ</div>
                  <div className="text-lg font-mono font-bold tabular-nums text-[#0284C7] dark:text-[#38BDF8] mt-0.5">
                    {activeSession.peakEmfUt.toFixed(2)} <span className="text-[11px] font-normal">µT</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B17] p-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Peak Acoustic</div>
                  <div className="text-lg font-mono font-bold tabular-nums text-[#BE185D] dark:text-[#F472B6] mt-0.5">
                    {activeSession.peakAcousticDb.toFixed(1)} <span className="text-[11px] font-normal">dBFS</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B17] p-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Peak Seismic</div>
                  <div className="text-lg font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                    {activeSession.peakAccelMs2.toFixed(3)} <span className="text-[11px] font-normal">m/s²</span>
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B17] p-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Peak Drift</div>
                  <div className="text-lg font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                    {activeSession.peakGyroDegS.toFixed(1)} <span className="text-[11px] font-normal">°/s</span>
                  </div>
                </div>
              </div>

              {/* Waveform Playback Scrubber */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Recorded Energy Pattern & Event Timeline
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Click graph or drag slider to inspect offset
                  </span>
                </div>
                <SessionWaveformInspector
                  session={activeSession}
                  fieldNotes={teamNotes}
                  onSelectOffset={(sec) => setNoteOffsetSec(sec)}
                />
              </div>

              {/* Cloud Sync & Delete Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800/80">
                <div className="flex flex-wrap items-center gap-2">
                  {activeSession.source === 'local' && user && (
                    <>
                      <button
                        type="button"
                        disabled={!isOnline || syncingId === activeSession.id}
                        onClick={() => void handleSync(activeSession, false)}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-[#2563EB] disabled:opacity-50 text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
                      >
                        <CloudUpload className="w-4 h-4 text-[#2563EB] dark:text-[#38BDF8]" />
                        {syncingId === activeSession.id ? 'Syncing...' : 'Sync to Personal Cloud'}
                      </button>

                      {activeTeam && (
                        <button
                          type="button"
                          disabled={!isOnline || syncingId === activeSession.id}
                          onClick={() => void handleSync(activeSession, true)}
                          className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg bg-[#E11D8F] hover:bg-[#BE185D] disabled:opacity-50 text-white text-xs font-medium transition-colors"
                        >
                          <Users className="w-4 h-4" />
                          Share to {activeTeam.name}
                        </button>
                      )}
                    </>
                  )}

                  {activeSession.source === 'local' && !user && (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Sign in on the Team tab to cloud-sync this offline recording.
                    </span>
                  )}

                  {activeSession.source !== 'local' && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                      <Download className="w-3.5 h-3.5" />
                      Synced to {activeSession.source === 'team_cloud' ? 'Team Cloud' : 'Personal Cloud'}
                    </span>
                  )}
                </div>

                <div>
                  {confirmDeleteId === activeSession.id ? (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-[#E11D8F]">Delete permanently?</span>
                      <button
                        type="button"
                        onClick={() => {
                          void onDeleteSession(activeSession);
                          setConfirmDeleteId(null);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#E11D8F] text-white text-xs font-medium"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(activeSession.id)}
                      className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:text-[#E11D8F] transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Log
                    </button>
                  )}
                </div>
              </div>

              {/* Investigator Summary Notes */}
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800/80">
                <label
                  htmlFor="archive-notes-summary"
                  className="block text-sm font-semibold text-slate-900 dark:text-white"
                >
                  Post-Investigation Summary Notes
                </label>
                <textarea
                  id="archive-notes-summary"
                  rows={3}
                  maxLength={1000}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  placeholder="Document ambient conditions, nearby electrical panels, HVAC cycles, or correlated observations..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] p-3 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={savingNotes}
                    onClick={() => void handleSaveNotes()}
                    className="min-h-[40px] px-4 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-xs font-medium transition-colors"
                  >
                    {savingNotes ? 'Saving...' : 'Save Notes'}
                  </button>
                </div>
              </div>

              {/* Threshold Event Table */}
              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800/80">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Threshold Exceedance Log ({activeSession.anomalies.length})
                </h3>
                {activeSession.anomalies.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    All channels remained within calibrated thresholds throughout this sweep.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 dark:bg-[#070B17] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                        <tr>
                          <th className="py-2.5 px-3 font-medium">Offset</th>
                          <th className="py-2.5 px-3 font-medium">Channel</th>
                          <th className="py-2.5 px-3 font-medium">Severity</th>
                          <th className="py-2.5 px-3 font-medium text-right">Measured</th>
                          <th className="py-2.5 px-3 font-medium text-right">Threshold</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80 font-mono tabular-nums">
                        {activeSession.anomalies.map((ev) => (
                          <tr key={ev.id} className="hover:bg-slate-50 dark:hover:bg-[#101A33]/60">
                            <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                              +{ev.offsetSec.toFixed(1)}s
                            </td>
                            <td className="py-2 px-3 font-sans font-medium text-slate-900 dark:text-white uppercase">
                              {ev.channel}
                            </td>
                            <td
                              className={`py-2 px-3 font-sans font-medium ${
                                ev.severity === 'critical'
                                  ? 'text-[#E11D8F] dark:text-[#F472B6]'
                                  : 'text-[#2563EB] dark:text-[#38BDF8]'
                              }`}
                            >
                              {ev.severity === 'critical' ? '▲ Critical' : '◆ Elevated'}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-900 dark:text-white">
                              {ev.value.toFixed(2)} {ev.unit}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-500 dark:text-slate-400">
                              {ev.threshold.toFixed(2)} {ev.unit}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Team Collaborative Timestamped Field Notes */}
              {activeSession.source === 'team_cloud' && activeTeam && user && (
                <div className="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800/80">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      Team Timestamped Annotations ({teamNotes.length})
                    </h3>
                    <span className="text-xs font-mono tabular-nums text-[#E11D8F] dark:text-[#F472B6]">
                      Pin at +{noteOffsetSec.toFixed(1)}s
                    </span>
                  </div>

                  <form onSubmit={handlePostTeamNote} className="flex flex-col sm:flex-row gap-2">
                    <select
                      aria-label="Annotation category"
                      value={noteCategory}
                      onChange={(e) => setNoteCategory(e.target.value as NoteCategory)}
                      className="min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] px-3 text-xs text-slate-900 dark:text-white"
                    >
                      <option value="emf">EMF</option>
                      <option value="acoustic">Acoustic</option>
                      <option value="vibration">Vibration</option>
                      <option value="visual">Visual</option>
                      <option value="environmental">Environmental</option>
                    </select>
                    <input
                      type="text"
                      maxLength={500}
                      value={noteMessage}
                      onChange={(e) => setNoteMessage(e.target.value)}
                      placeholder="Add timestamped team observation..."
                      className="flex-1 min-h-[42px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] px-3 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[#2563EB]"
                    />
                    <button
                      type="submit"
                      disabled={postingNote || !noteMessage.trim()}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-lg bg-[#E11D8F] hover:bg-[#BE185D] disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
                    >
                      <MessageSquarePlus className="w-4 h-4" />
                      Add Pin
                    </button>
                  </form>

                  {teamNotes.length > 0 && (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-800">
                      {teamNotes.map((n) => (
                        <div key={n.id} className="p-3 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {n.authorCallsign} · {n.category.toUpperCase()}
                            </span>
                            <span className="font-mono tabular-nums text-[#2563EB] dark:text-[#38BDF8]">
                              +{n.offsetSeconds.toFixed(1)}s
                            </span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                            {n.message}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
