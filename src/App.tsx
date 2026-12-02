import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  Circle,
  SlidersHorizontal,
  Square,
  Users,
  WifiOff,
} from 'lucide-react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  AnomalyEvent,
  BLUEPRINT_LIMITS,
  DEFAULT_SENSOR_CONFIG,
  HardwareSensorStatus,
  InvestigationSession,
  SensorChannelKey,
  SensorConfigSet,
  SensorMode,
  SummaryPoint,
  TeamWorkspace,
  TelemetrySample,
  UserProfileDoc,
} from './types/telemetry';
import { MultiSensorEngine } from './services/sensorEngine';
import { offlineStore } from './services/offlineStore';
import {
  auth,
  deleteCloudSession,
  ensureUserProfile,
  sanitizeId,
  subscribePersonalCloudSessions,
  subscribeTeamCloudSessions,
  subscribeUserTeams,
  updateCloudSessionMeta,
  updateUserProfile,
  uploadSessionToCloud,
} from './services/firebase';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { MonitorView } from './components/MonitorView';
import { SensorsView } from './components/SensorsView';
import { ArchiveView } from './components/ArchiveView';
import { TeamView } from './components/TeamView';

type TabKey = 'monitor' | 'sensors' | 'archive' | 'team';

const LIVE_RING_MAX = 240;
const RAW_SESSION_CAP = 12000;

function playAlertTone() {
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtor();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(520, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.17);
    setTimeout(() => void ctx.close(), 250);
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('monitor');
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('ei_aetherfield_theme');
    return saved ? saved === 'dark' : true;
  });

  // Sensor & telemetry state
  const [config, setConfig] = useState<SensorConfigSet>(DEFAULT_SENSOR_CONFIG);
  const configRef = useRef<SensorConfigSet>(config);
  configRef.current = config;

  const engineRef = useRef<MultiSensorEngine | null>(null);
  const bufferRef = useRef<TelemetrySample[]>([]);
  const [latestSample, setLatestSample] = useState<TelemetrySample | null>(null);
  const [hwStatus, setHwStatus] = useState<HardwareSensorStatus>({
    motion: 'simulated',
    orientation: 'simulated',
    magnetometer: 'simulated',
    microphone: 'simulated',
  });
  const [sensorMode, setSensorMode] = useState<SensorMode>('calibrated-sim');
  const [preferHardware, setPreferHardware] = useState(true);
  const [hardwareBannerMsg, setHardwareBannerMsg] = useState<string | null>(null);
  const [isCalibrating, setIsCalibrating] = useState(false);

  // Recording state
  const [isRecording, setIsRecording] = useState(false);
  const isRecordingRef = useRef(false);
  isRecordingRef.current = isRecording;

  const recordingStartMsRef = useRef<number>(0);
  const recordedSamplesRef = useRef<TelemetrySample[]>([]);
  const recordedAnomaliesRef = useRef<AnomalyEvent[]>([]);
  const lastAnomalyAtRef = useRef<Record<SensorChannelKey, number>>({
    emf: 0,
    acoustic: 0,
    vibration: 0,
    gyro: 0,
  });

  const [recordingDurationSec, setRecordingDurationSec] = useState(0);
  const [recordedSampleCount, setRecordedSampleCount] = useState(0);
  const [liveAnomalies, setLiveAnomalies] = useState<AnomalyEvent[]>([]);
  const [sessionTitle, setSessionTitle] = useState('Baseline Sweep');
  const [sessionLocation, setSessionLocation] = useState('Sector A — Main Floor');
  const [syncToTeamOnStop, setSyncToTeamOnStop] = useState(true);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Storage & Cloud state
  const isOnline = useOnlineStatus();
  const [localSessions, setLocalSessions] = useState<InvestigationSession[]>([]);
  const [personalCloudSessions, setPersonalCloudSessions] = useState<InvestigationSession[]>([]);
  const [teamCloudSessions, setTeamCloudSessions] = useState<InvestigationSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [storageInfo, setStorageInfo] = useState({ count: 0, approxKb: 0 });

  // Auth & Teams
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfileDoc | null>(null);
  const [teams, setTeams] = useState<TeamWorkspace[]>([]);
  const [activeTeamId, setActiveTeamId] = useState<string>('');

  const activeTeam = useMemo(
    () => teams.find((t) => t.id === activeTeamId) ?? teams[0] ?? null,
    [teams, activeTeamId]
  );

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3600);
  }, []);

  // Sync dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
    localStorage.setItem('ei_aetherfield_theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  // Load saved sensor config & local IndexedDB sessions on startup
  const refreshLocalArchive = useCallback(async () => {
    const [sessions, usage] = await Promise.all([
      offlineStore.getAllSessions(),
      offlineStore.getStorageUsageEstimate(),
    ]);
    setLocalSessions(sessions);
    setStorageInfo(usage);
  }, []);

  useEffect(() => {
    void offlineStore.loadSensorConfig().then((loaded) => {
      setConfig(loaded);
      engineRef.current?.updateConfig(loaded);
    });
    void refreshLocalArchive();
  }, [refreshLocalArchive]);

  // Initialize MultiSensorEngine & throttled UI update loop
  useEffect(() => {
    const engine = new MultiSensorEngine(configRef.current);
    engineRef.current = engine;

    let lastUiCommit = 0;

    const unsubStatus = engine.subscribeStatus((st, mode) => {
      setHwStatus(st);
      setSensorMode(mode);
    });

    const unsubSample = engine.subscribe((sample) => {
      const buf = bufferRef.current;
      buf.push(sample);
      if (buf.length > LIVE_RING_MAX) {
        buf.splice(0, buf.length - LIVE_RING_MAX);
      }

      const now = sample.timestampMs;
      const cfg = configRef.current;

      // Anomaly logging with 1.8s per-channel debounce
      if (sample.triggeredChannels.length > 0) {
        for (const ch of sample.triggeredChannels) {
          if (now - lastAnomalyAtRef.current[ch] >= 1800) {
            lastAnomalyAtRef.current[ch] = now;
            const offsetSec = isRecordingRef.current
              ? Math.max(0, (now - recordingStartMsRef.current) / 1000)
              : sample.offsetMs / 1000;
            const value =
              ch === 'emf'
                ? sample.emfDeltaUt
                : ch === 'acoustic'
                ? sample.acousticDeltaDb
                : ch === 'vibration'
                ? sample.accelRmsMs2
                : sample.gyroDegS;
            const threshold = cfg[ch].threshold;
            const unit =
              ch === 'emf' ? 'µT' : ch === 'acoustic' ? 'dB' : ch === 'vibration' ? 'm/s²' : '°/s';
            const severity = value >= threshold * 1.45 ? 'critical' : 'elevated';

            const event: AnomalyEvent = {
              id: sanitizeId(`ev-${now.toString(36)}-${ch}`),
              timestampIso: new Date(now).toISOString(),
              offsetSec: Number(offsetSec.toFixed(2)),
              channel: ch,
              severity,
              value: Number(value.toFixed(3)),
              threshold,
              unit,
              summary: `${ch.toUpperCase()} spike (${value.toFixed(2)} ${unit} vs ${threshold.toFixed(2)} ${unit} limit)`,
            };

            if (isRecordingRef.current && recordedAnomaliesRef.current.length < BLUEPRINT_LIMITS.MAX_ANOMALIES) {
              recordedAnomaliesRef.current.push(event);
            }
            setLiveAnomalies((prev) => [event, ...prev].slice(0, 40));

            if (severity === 'critical') {
              if (cfg.hapticFeedback && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
                try {
                  navigator.vibrate(45);
                } catch {
                  // ignore
                }
              }
              if (cfg.audioAlertChime) {
                playAlertTone();
              }
            }
          }
        }
      }

      if (isRecordingRef.current) {
        const rec = recordedSamplesRef.current;
        if (rec.length < RAW_SESSION_CAP) {
          rec.push({
            ...sample,
            offsetMs: now - recordingStartMsRef.current,
          });
        }
      }

      // Commit React HUD readouts at ~12Hz to keep UI buttery while canvas renders at 60fps
      if (now - lastUiCommit >= 85) {
        lastUiCommit = now;
        setLatestSample(sample);
        if (isRecordingRef.current) {
          setRecordingDurationSec((now - recordingStartMsRef.current) / 1000);
          setRecordedSampleCount(recordedSamplesRef.current.length);
        }
      }
    });

    engine.start();

    return () => {
      unsubSample();
      unsubStatus();
      engine.stop();
    };
  }, []);

  // Firebase Auth subscription
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        void ensureUserProfile(nextUser)
          .then((prof) => {
            setProfile(prof);
            if (prof.activeTeamId) setActiveTeamId(prof.activeTeamId);
          })
          .catch(() => {});
      } else {
        setProfile(null);
        setTeams([]);
        setPersonalCloudSessions([]);
        setTeamCloudSessions([]);
      }
    });
    return () => unsub();
  }, []);

  // Subscribe to user's teams & personal cloud sessions
  useEffect(() => {
    if (!authReady || !user) return;
    const unsubTeams = subscribeUserTeams(user.uid, (list) => {
      setTeams(list);
      setActiveTeamId((curr) => (curr && list.some((t) => t.id === curr) ? curr : list[0]?.id ?? ''));
    });
    const unsubPersonal = subscribePersonalCloudSessions(user.uid, (list) => {
      setPersonalCloudSessions(list);
    });
    return () => {
      unsubTeams();
      unsubPersonal();
    };
  }, [authReady, user]);

  // Subscribe to active team's shared sessions
  useEffect(() => {
    if (!authReady || !user || !activeTeam?.id) {
      setTeamCloudSessions([]);
      return;
    }
    const unsub = subscribeTeamCloudSessions(activeTeam.id, user.uid, (list) => {
      setTeamCloudSessions(list);
    });
    return () => unsub();
  }, [authReady, user, activeTeam?.id]);

  // Auto-sync queued offline sessions when reconnected
  const syncAllPending = useCallback(async (): Promise<number> => {
    if (!user || !isOnline) return 0;
    const pending = await offlineStore.getPendingSyncSessions();
    let count = 0;
    for (const s of pending) {
      const targetTeam = s.teamId ? teams.find((t) => t.id === s.teamId) ?? null : null;
      await uploadSessionToCloud(user, s, targetTeam);
      await offlineStore.saveSession({ ...s, syncStatus: 'synced' });
      count++;
    }
    if (count > 0) {
      await refreshLocalArchive();
    }
    return count;
  }, [user, isOnline, teams, refreshLocalArchive]);

  useEffect(() => {
    if (isOnline && user) {
      void syncAllPending().then((count) => {
        if (count > 0) {
          showToast(`Auto-synced ${count} queued offline session${count === 1 ? '' : 's'} to cloud.`);
        }
      });
    }
  }, [isOnline, user, syncAllPending, showToast]);

  const handleUpdateConfig = useCallback((next: SensorConfigSet) => {
    setConfig(next);
    engineRef.current?.updateConfig(next);
    void offlineStore.saveSensorConfig(next);
  }, []);

  const handleRequestHardware = useCallback(async () => {
    if (!engineRef.current) return;
    const res = await engineRef.current.requestHardwarePermissions();
    setHardwareBannerMsg(res.message);
    showToast(res.message);
  }, [showToast]);

  const handleCalibrateBaseline = useCallback(() => {
    if (isCalibrating) return;
    setIsCalibrating(true);
    const startCount = bufferRef.current.length;
    window.setTimeout(() => {
      const recent = bufferRef.current.slice(-Math.max(30, Math.min(90, startCount || 45)));
      if (recent.length > 0) {
        const avgEmf = recent.reduce((acc, s) => acc + s.emfTotalUt, 0) / recent.length;
        const avgAc = recent.reduce((acc, s) => acc + s.acousticDb, 0) / recent.length;
        const avgVib = recent.reduce((acc, s) => acc + s.accelRmsMs2, 0) / recent.length;
        const avgGyro = recent.reduce((acc, s) => acc + s.gyroDegS, 0) / recent.length;
        const next: SensorConfigSet = {
          ...configRef.current,
          emf: { ...configRef.current.emf, baseline: Number(avgEmf.toFixed(2)) },
          acoustic: { ...configRef.current.acoustic, baseline: Number(avgAc.toFixed(1)) },
          vibration: { ...configRef.current.vibration, baseline: Number(avgVib.toFixed(3)) },
          gyro: { ...configRef.current.gyro, baseline: Number(avgGyro.toFixed(2)) },
        };
        handleUpdateConfig(next);
        showToast(`Zero baseline calibrated (${avgEmf.toFixed(1)} µT · ${avgAc.toFixed(1)} dBFS).`);
      }
      setIsCalibrating(false);
    }, 1800);
  }, [isCalibrating, handleUpdateConfig, showToast]);

  const handleToggleRecording = useCallback(async () => {
    if (!isRecording) {
      recordingStartMsRef.current = Date.now();
      recordedSamplesRef.current = [];
      recordedAnomaliesRef.current = [];
      setLiveAnomalies([]);
      setRecordingDurationSec(0);
      setRecordedSampleCount(0);
      setIsRecording(true);
      showToast(`Recording started at ${configRef.current.sampleRateHz} Hz.`);
      return;
    }

    // Stop recording and persist to IndexedDB (+ optional cloud sync)
    setIsRecording(false);
    const endMs = Date.now();
    const startMs = recordingStartMsRef.current || endMs - 1000;
    const raw = recordedSamplesRef.current.slice();
    const anomalies = recordedAnomaliesRef.current.slice(0, BLUEPRINT_LIMITS.MAX_ANOMALIES);
    const durationSec = Math.max(0.5, (endMs - startMs) / 1000);

    // Downsample to <= 160 summary points for fast waveform scrubbing & cloud sync
    const step = Math.max(1, Math.ceil(raw.length / 150));
    const summaryPoints: SummaryPoint[] = [];
    for (let i = 0; i < raw.length; i += step) {
      const s = raw[i];
      summaryPoints.push({
        offsetSec: Number((s.offsetMs / 1000).toFixed(2)),
        emfDeltaUt: Number(s.emfDeltaUt.toFixed(3)),
        acousticDb: Number(s.acousticDb.toFixed(2)),
        accelRmsMs2: Number(s.accelRmsMs2.toFixed(4)),
        gyroDegS: Number(s.gyroDegS.toFixed(3)),
        anomalyIndex: s.anomalyIndex,
      });
    }

    const peakEmfUt = raw.reduce((m, s) => Math.max(m, s.emfDeltaUt), 0);
    const peakAcousticDb = raw.reduce((m, s) => Math.max(m, s.acousticDb), -90);
    const peakAccelMs2 = raw.reduce((m, s) => Math.max(m, s.accelRmsMs2), 0);
    const peakGyroDegS = raw.reduce((m, s) => Math.max(m, s.gyroDegS), 0);

    const shouldSyncTeam = Boolean(user && activeTeam && syncToTeamOnStop);
    const sessionId = sanitizeId(`sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);

    const newSession: InvestigationSession = {
      id: sessionId,
      ownerId: user?.uid ?? 'local-device',
      ownerCallsign: profile?.callsign ?? 'FIELD-01',
      teamId: shouldSyncTeam && activeTeam ? activeTeam.id : undefined,
      title: sessionTitle.trim() || 'Field Investigation',
      location: sessionLocation.trim() || 'Unspecified Sector',
      startedAtIso: new Date(startMs).toISOString(),
      endedAtIso: new Date(endMs).toISOString(),
      durationSec: Number(durationSec.toFixed(2)),
      sampleRateHz: configRef.current.sampleRateHz,
      totalSamples: raw.length,
      anomalyCount: anomalies.length,
      peakEmfUt: Number(peakEmfUt.toFixed(3)),
      peakAcousticDb: Number(peakAcousticDb.toFixed(2)),
      peakAccelMs2: Number(peakAccelMs2.toFixed(4)),
      peakGyroDegS: Number(peakGyroDegS.toFixed(3)),
      sensorMode,
      rawSamples: raw,
      summaryPoints,
      anomalies,
      authorizedUids:
        shouldSyncTeam && activeTeam
          ? activeTeam.memberUids
          : [user?.uid ?? 'local-device'],
      notesSummary: '',
      syncStatus: user ? (isOnline ? 'pending_sync' : 'pending_sync') : 'local_only',
      source: 'local',
      updatedAtIso: new Date(endMs).toISOString(),
    };

    await offlineStore.saveSession(newSession);

    if (user && isOnline) {
      try {
        await uploadSessionToCloud(user, newSession, shouldSyncTeam ? activeTeam : null);
        await offlineStore.saveSession({ ...newSession, syncStatus: 'synced' });
        showToast(
          shouldSyncTeam && activeTeam
            ? `Saved offline & synced to ${activeTeam.name} (${raw.length} samples).`
            : `Saved offline & backed up to cloud (${raw.length} samples).`
        );
      } catch {
        showToast(`Saved offline in IndexedDB (${raw.length} samples). Queued for cloud sync.`);
      }
    } else {
      showToast(
        user
          ? `Saved offline (${raw.length} samples). Queued to sync when online.`
          : `Saved offline in IndexedDB (${raw.length} samples).`
      );
    }

    await refreshLocalArchive();
    setSelectedSessionId(sessionId);
  }, [
    isRecording,
    user,
    activeTeam,
    syncToTeamOnStop,
    profile,
    sessionTitle,
    sessionLocation,
    sensorMode,
    isOnline,
    refreshLocalArchive,
    showToast,
  ]);

  // Combine deduplicated local + cloud sessions for Archive view
  const allSessions = useMemo(() => {
    const map = new Map<string, InvestigationSession>();
    for (const s of localSessions) {
      map.set(s.id, s);
    }
    for (const s of personalCloudSessions) {
      const existingLocal = map.get(s.id);
      map.set(s.id, {
        ...s,
        rawSamples: existingLocal?.rawSamples,
      });
    }
    for (const s of teamCloudSessions) {
      const existingLocal = map.get(s.id);
      map.set(s.id, {
        ...s,
        rawSamples: existingLocal?.rawSamples,
      });
    }
    return Array.from(map.values()).sort((a, b) =>
      b.startedAtIso.localeCompare(a.startedAtIso)
    );
  }, [localSessions, personalCloudSessions, teamCloudSessions]);

  const pendingLocalCount = useMemo(
    () => localSessions.filter((s) => s.syncStatus === 'pending_sync').length,
    [localSessions]
  );

  const handleSyncSingleSession = async (session: InvestigationSession, toTeam: boolean) => {
    if (!user) throw new Error('Sign in required for cloud sync.');
    const team = toTeam ? activeTeam : null;
    if (toTeam && !team) throw new Error('Select or create a team first.');
    await uploadSessionToCloud(user, session, team);
    await offlineStore.saveSession({
      ...session,
      teamId: team?.id,
      syncStatus: 'synced',
    });
    await refreshLocalArchive();
  };

  const handleDeleteSession = async (session: InvestigationSession) => {
    await offlineStore.deleteSession(session.id);
    if (user && session.source !== 'local') {
      await deleteCloudSession(user, session);
    }
    await refreshLocalArchive();
    if (selectedSessionId === session.id) {
      setSelectedSessionId(null);
    }
    showToast('Investigation log deleted.');
  };

  const handleUpdateSessionNotes = async (session: InvestigationSession, notesSummary: string) => {
    const updated: InvestigationSession = {
      ...session,
      notesSummary,
      updatedAtIso: new Date().toISOString(),
    };
    if (session.source === 'local' || localSessions.some((l) => l.id === session.id)) {
      await offlineStore.saveSession(updated);
      await refreshLocalArchive();
    }
    if (user && session.source !== 'local') {
      await updateCloudSessionMeta(user, session, { notesSummary });
    }
  };

  const handleSelectActiveTeam = (teamId: string) => {
    setActiveTeamId(teamId);
    if (user) {
      void updateUserProfile(user.uid, { activeTeamId: teamId }).catch(() => {});
    }
  };

  const navItems: { id: TabKey; label: string; icon: React.ReactNode }[] = [
    { id: 'monitor', label: 'Monitor', icon: <Activity className="w-5 h-5" /> },
    { id: 'sensors', label: 'Sensors', icon: <SlidersHorizontal className="w-5 h-5" /> },
    { id: 'archive', label: 'Archive', icon: <Archive className="w-5 h-5" /> },
    { id: 'team', label: 'Team', icon: <Users className="w-5 h-5" /> },
  ];

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#060913] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar (Desktop) / Compact Sticky Top Bar (Mobile) */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800/90 bg-white/90 dark:bg-[#060913]/92 backdrop-blur-md pt-safe">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('monitor')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus:outline-none"
          >
            <svg
              className="w-6 h-6 shrink-0"
              viewBox="0 0 32 32"
              fill="none"
              aria-hidden="true"
            >
              <rect width="32" height="32" rx="8" fill="#0B1222" />
              <circle cx="16" cy="16" r="10.5" stroke="#2563EB" strokeWidth="1.5" />
              <path
                d="M5.5 16 H10.5 L13 10.5 L16 22.5 L19 9.5 L21.5 18 L23.5 16 H26.5"
                stroke="#EC4899"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
              Elliott Intelligence
            </span>
          </button>

          {/* Zone 2: 4 Clean Single-Line Nav Links (Desktop) */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#2563EB] dark:border-[#38BDF8] text-slate-900 dark:text-white'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action Button */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => void handleToggleRecording()}
              className={`inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 ${
                isRecording
                  ? 'bg-[#E11D8F] hover:bg-[#BE185D]'
                  : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop &amp; Save
                </>
              ) : (
                <>
                  <Circle className="w-3.5 h-3.5 fill-current" />
                  Start Recording
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Stage */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-6 pb-24 md:pb-10">
        {activeTab === 'monitor' && (
          <MonitorView
            latestSample={latestSample}
            bufferRef={bufferRef}
            config={config}
            hwStatus={hwStatus}
            sensorMode={sensorMode}
            isRecording={isRecording}
            recordingDurationSec={recordingDurationSec}
            recordedSampleCount={recordedSampleCount}
            liveAnomalies={liveAnomalies}
            sessionTitle={sessionTitle}
            sessionLocation={sessionLocation}
            onChangeTitle={setSessionTitle}
            onChangeLocation={setSessionLocation}
            activeTeam={activeTeam}
            syncToTeamOnStop={syncToTeamOnStop}
            onToggleSyncToTeam={setSyncToTeamOnStop}
            isCalibrating={isCalibrating}
            onCalibrateBaseline={handleCalibrateBaseline}
            onRequestHardware={() => void handleRequestHardware()}
            hardwareBannerMsg={hardwareBannerMsg}
            onOpenSensorsTab={() => setActiveTab('sensors')}
            isDark={isDark}
          />
        )}

        {activeTab === 'sensors' && (
          <SensorsView
            config={config}
            onChangeConfig={handleUpdateConfig}
            hwStatus={hwStatus}
            sensorMode={sensorMode}
            preferHardware={preferHardware}
            onTogglePreferHardware={(prefer) => {
              setPreferHardware(prefer);
              engineRef.current?.setPreferHardware(prefer);
            }}
            onRequestHardware={() => void handleRequestHardware()}
            onCalibrateBaseline={handleCalibrateBaseline}
            isCalibrating={isCalibrating}
            onTriggerPulse={(ch) => {
              engineRef.current?.triggerCalibrationPulse(ch);
              showToast(`Calibration pulse injected on ${ch === 'all' ? 'all channels' : ch.toUpperCase()}.`);
            }}
            isDark={isDark}
            onToggleDark={() => setIsDark((d) => !d)}
            storageInfo={storageInfo}
          />
        )}

        {activeTab === 'archive' && (
          <ArchiveView
            sessions={allSessions}
            selectedSessionId={selectedSessionId}
            onSelectSession={setSelectedSessionId}
            user={user}
            profile={profile}
            activeTeam={activeTeam}
            isOnline={isOnline}
            onSyncSession={handleSyncSingleSession}
            onDeleteSession={handleDeleteSession}
            onUpdateSessionNotes={handleUpdateSessionNotes}
          />
        )}

        {activeTab === 'team' && (
          <TeamView
            user={user}
            authReady={authReady}
            profile={profile}
            onProfileUpdated={setProfile}
            teams={teams}
            activeTeam={activeTeam}
            onSelectActiveTeam={handleSelectActiveTeam}
            teamSessions={teamCloudSessions}
            pendingLocalCount={pendingLocalCount}
            isOnline={isOnline}
            onSyncAllPending={syncAllPending}
            onInspectSession={(id) => {
              setSelectedSessionId(id);
              setActiveTab('archive');
            }}
          />
        )}
      </main>

      {/* Quiet Desktop Footer */}
      <footer className="hidden md:block border-t border-slate-200 dark:border-slate-800/80 py-4 px-6">
        <div className="max-w-7xl mx-auto flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>Elliott Intelligence · AetherField Multi-Sensor Telemetry Suite</span>
          <span>Offline-first IndexedDB storage · Real-time cloud sync</span>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Thumb-Zone Tab Bar (<= 15% sticky budget combined with 56px top bar) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#060913]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-4 h-16">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-colors ${
                  active
                    ? 'text-[#2563EB] dark:text-[#38BDF8]'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {item.icon}
                <span className="text-[11px] font-medium tracking-tight">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Transient Action Toast */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-6 right-4 z-50 max-w-sm rounded-xl border border-[#2563EB]/40 bg-white dark:bg-[#0D162B] px-4 py-3 text-xs font-medium text-slate-900 dark:text-white shadow-lg"
        >
          {toastMessage}
        </div>
      )}

      {/* Offline Mode Connectivity Indicator */}
      {!isOnline && (
        <div className="fixed bottom-20 md:bottom-6 left-4 z-50 inline-flex items-center gap-2 rounded-xl bg-[#E11D8F] px-3.5 py-2 text-xs font-medium text-white shadow-lg">
          <WifiOff className="w-3.5 h-3.5" />
          Offline Mode — Saving locally to IndexedDB
        </div>
      )}
    </div>
  );
}
