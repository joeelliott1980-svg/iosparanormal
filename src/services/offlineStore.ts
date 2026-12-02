import {
  DEFAULT_SENSOR_CONFIG,
  InvestigationSession,
  SensorConfigSet,
} from '../types/telemetry';

const DB_NAME = 'elliott_aetherfield_db';
const DB_VERSION = 1;
const SESSIONS_STORE = 'sessions';
const SETTINGS_STORE = 'settings';
const SETTINGS_KEY = 'sensor_config_v1';

class OfflineStoreService {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private openDB(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB unavailable'));
    }

    this.dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
          const store = db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
          store.createIndex('startedAtIso', 'startedAtIso', { unique: false });
          store.createIndex('syncStatus', 'syncStatus', { unique: false });
        }
        if (!db.objectStoreNames.contains(SETTINGS_STORE)) {
          db.createObjectStore(SETTINGS_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
    });

    return this.dbPromise;
  }

  async saveSession(session: InvestigationSession): Promise<void> {
    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SESSIONS_STORE, 'readwrite');
        tx.objectStore(SESSIONS_STORE).put(session);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Fallback to localStorage without rawSamples if IndexedDB quota/private mode blocks writes
      try {
        const list = this.readFallbackSessions();
        const compact: InvestigationSession = {
          ...session,
          rawSamples: session.rawSamples?.slice(-600),
        };
        const idx = list.findIndex((s) => s.id === session.id);
        if (idx >= 0) list[idx] = compact;
        else list.unshift(compact);
        localStorage.setItem('ei_aetherfield_sessions', JSON.stringify(list.slice(0, 25)));
      } catch {
        // Ignore storage overflow in fallback
      }
    }
  }

  async getAllSessions(): Promise<InvestigationSession[]> {
    try {
      const db = await this.openDB();
      return await new Promise<InvestigationSession[]>((resolve, reject) => {
        const tx = db.transaction(SESSIONS_STORE, 'readonly');
        const req = tx.objectStore(SESSIONS_STORE).getAll();
        req.onsuccess = () => {
          const items = (req.result as InvestigationSession[]).sort((a, b) =>
            b.startedAtIso.localeCompare(a.startedAtIso)
          );
          resolve(items);
        };
        req.onerror = () => reject(req.error);
      });
    } catch {
      return this.readFallbackSessions();
    }
  }

  async getPendingSyncSessions(): Promise<InvestigationSession[]> {
    const all = await this.getAllSessions();
    return all.filter((s) => s.syncStatus === 'pending_sync');
  }

  async deleteSession(id: string): Promise<void> {
    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SESSIONS_STORE, 'readwrite');
        tx.objectStore(SESSIONS_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      const list = this.readFallbackSessions().filter((s) => s.id !== id);
      localStorage.setItem('ei_aetherfield_sessions', JSON.stringify(list));
    }
  }

  async saveSensorConfig(config: SensorConfigSet): Promise<void> {
    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SETTINGS_STORE, 'readwrite');
        tx.objectStore(SETTINGS_STORE).put(config, SETTINGS_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      localStorage.setItem('ei_aetherfield_config', JSON.stringify(config));
    }
  }

  async loadSensorConfig(): Promise<SensorConfigSet> {
    try {
      const db = await this.openDB();
      const result = await new Promise<SensorConfigSet | undefined>((resolve, reject) => {
        const tx = db.transaction(SETTINGS_STORE, 'readonly');
        const req = tx.objectStore(SETTINGS_STORE).get(SETTINGS_KEY);
        req.onsuccess = () => resolve(req.result as SensorConfigSet | undefined);
        req.onerror = () => reject(req.error);
      });
      if (result) return { ...DEFAULT_SENSOR_CONFIG, ...result };
    } catch {
      try {
        const raw = localStorage.getItem('ei_aetherfield_config');
        if (raw) return { ...DEFAULT_SENSOR_CONFIG, ...JSON.parse(raw) };
      } catch {
        // Use defaults
      }
    }
    return DEFAULT_SENSOR_CONFIG;
  }

  async getStorageUsageEstimate(): Promise<{ count: number; approxKb: number }> {
    const sessions = await this.getAllSessions();
    let approxBytes = 0;
    for (const s of sessions) {
      approxBytes += (s.rawSamples?.length ?? 0) * 190 + s.summaryPoints.length * 80 + 1024;
    }
    return {
      count: sessions.length,
      approxKb: Math.round(approxBytes / 1024),
    };
  }

  private readFallbackSessions(): InvestigationSession[] {
    try {
      const raw = localStorage.getItem('ei_aetherfield_sessions');
      if (!raw) return [];
      return JSON.parse(raw) as InvestigationSession[];
    } catch {
      return [];
    }
  }
}

export const offlineStore = new OfflineStoreService();
