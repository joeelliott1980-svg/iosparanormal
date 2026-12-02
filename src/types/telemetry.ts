export type SensorChannelKey = 'emf' | 'acoustic' | 'vibration' | 'gyro';

export type SamplingRateHz = 10 | 30 | 60 | 100;

export type SensorMode = 'hardware' | 'calibrated-sim' | 'hybrid';

export type AnomalySeverity = 'elevated' | 'critical';

export type NoteCategory = 'emf' | 'acoustic' | 'vibration' | 'visual' | 'environmental';

export type SyncStatus = 'local_only' | 'pending_sync' | 'synced';

export interface SensorChannelConfig {
  enabled: boolean;
  /** Multiplier from 0.2x to 3.0x applied to delta signal */
  sensitivity: number;
  /** Alert threshold in native engineering units */
  threshold: number;
  /** Enables noise gate / high-pass ambient smoothing */
  noiseFilter: boolean;
  /** Calibrated ambient baseline */
  baseline: number;
}

export interface SensorConfigSet {
  sampleRateHz: SamplingRateHz;
  emf: SensorChannelConfig;
  acoustic: SensorChannelConfig;
  vibration: SensorChannelConfig;
  gyro: SensorChannelConfig;
  audioAlertChime: boolean;
  hapticFeedback: boolean;
}

export interface TelemetrySample {
  timestampMs: number;
  offsetMs: number;
  /** Tri-axial magnetic field vector in microtesla (uT) */
  emfBx: number;
  emfBy: number;
  emfBz: number;
  /** Total magnetic flux magnitude in uT */
  emfTotalUt: number;
  /** Calibrated deviation from ambient baseline in uT */
  emfDeltaUt: number;
  /** Equivalent in milligauss (1 uT = 10 mG) */
  emfMg: number;
  /** Tri-axial seismic / linear acceleration RMS in m/s^2 */
  accelRmsMs2: number;
  /** Rotational drift magnitude in deg/s */
  gyroDegS: number;
  /** Compass / magnetic azimuth heading 0-360 deg */
  headingDeg: number;
  /** Acoustic level in dBFS (-90 to 0) */
  acousticDb: number;
  /** Acoustic delta above noise floor in dB */
  acousticDeltaDb: number;
  /** Dominant frequency in Hz */
  acousticPeakHz: number;
  /** 32-bin normalized spectrum (0..1) for live spectrogram */
  spectrum: number[];
  /** Composite multi-sensor anomaly index (0..100) */
  anomalyIndex: number;
  /** Channels currently exceeding calibrated threshold */
  triggeredChannels: SensorChannelKey[];
}

export interface AnomalyEvent {
  id: string;
  timestampIso: string;
  offsetSec: number;
  channel: SensorChannelKey;
  severity: AnomalySeverity;
  value: number;
  threshold: number;
  unit: string;
  summary: string;
}

export interface SummaryPoint {
  offsetSec: number;
  emfDeltaUt: number;
  acousticDb: number;
  accelRmsMs2: number;
  gyroDegS: number;
  anomalyIndex: number;
}

export interface InvestigationSession {
  id: string;
  ownerId: string;
  ownerCallsign: string;
  teamId?: string;
  title: string;
  location: string;
  startedAtIso: string;
  endedAtIso: string;
  durationSec: number;
  sampleRateHz: SamplingRateHz;
  totalSamples: number;
  anomalyCount: number;
  peakEmfUt: number;
  peakAcousticDb: number;
  peakAccelMs2: number;
  peakGyroDegS: number;
  sensorMode: SensorMode;
  /** Full high-frequency samples retained offline in IndexedDB (omitted from Firestore 1MB docs) */
  rawSamples?: TelemetrySample[];
  /** Bounded <= 180 points synchronized to cloud and used for fast waveform scrubbing */
  summaryPoints: SummaryPoint[];
  /** Bounded <= 60 discrete anomaly events */
  anomalies: AnomalyEvent[];
  authorizedUids: string[];
  notesSummary?: string;
  syncStatus: SyncStatus;
  source: 'local' | 'personal_cloud' | 'team_cloud';
  updatedAtIso: string;
}

export interface UserProfileDoc {
  uid: string;
  displayName: string;
  callsign: string;
  activeTeamId?: string;
}

export interface TeamWorkspace {
  id: string;
  name: string;
  region: string;
  ownerId: string;
  inviteCode: string;
  memberUids: string[];
}

export interface TeamMemberRecord {
  uid: string;
  teamId: string;
  displayName: string;
  callsign: string;
  role: 'lead' | 'investigator';
  inviteCode: string;
}

export interface SessionFieldNote {
  id: string;
  teamId: string;
  sessionId: string;
  authorId: string;
  authorCallsign: string;
  offsetSeconds: number;
  category: NoteCategory;
  message: string;
  authorizedUids: string[];
  createdAtIso: string;
}

export interface HardwareSensorStatus {
  motion: 'active' | 'simulated' | 'permission-required' | 'unsupported';
  orientation: 'active' | 'simulated' | 'permission-required' | 'unsupported';
  magnetometer: 'active' | 'simulated' | 'unsupported';
  microphone: 'active' | 'simulated' | 'permission-required' | 'unsupported';
}

/** Verbatim validation boundaries synchronized with firebase-blueprint.json */
export const BLUEPRINT_LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  DISPLAY_NAME_MAX: 80,
  CALLSIGN_MIN: 2,
  CALLSIGN_MAX: 32,
  CALLSIGN_PATTERN: /^[a-zA-Z0-9_\- ]+$/,
  TEAM_NAME_MIN: 2,
  TEAM_NAME_MAX: 80,
  REGION_MAX: 80,
  INVITE_CODE_MIN: 6,
  INVITE_CODE_MAX: 24,
  INVITE_CODE_PATTERN: /^[A-Z0-9-]+$/,
  TITLE_MAX: 120,
  LOCATION_MAX: 120,
  NOTES_SUMMARY_MAX: 1000,
  FIELD_NOTE_MAX: 500,
  MAX_SUMMARY_POINTS: 180,
  MAX_ANOMALIES: 60,
  MAX_TEAM_MEMBERS: 20,
} as const;

export const DEFAULT_SENSOR_CONFIG: SensorConfigSet = {
  sampleRateHz: 60,
  emf: {
    enabled: true,
    sensitivity: 1.0,
    threshold: 8.5, // uT deviation above baseline
    noiseFilter: true,
    baseline: 46.2,
  },
  acoustic: {
    enabled: true,
    sensitivity: 1.0,
    threshold: 16.0, // dB above ambient floor
    noiseFilter: true,
    baseline: -64.0,
  },
  vibration: {
    enabled: true,
    sensitivity: 1.0,
    threshold: 0.45, // m/s^2 linear acceleration RMS
    noiseFilter: true,
    baseline: 0.04,
  },
  gyro: {
    enabled: true,
    sensitivity: 1.0,
    threshold: 12.0, // deg/s angular drift
    noiseFilter: true,
    baseline: 0.2,
  },
  audioAlertChime: false,
  hapticFeedback: true,
};
