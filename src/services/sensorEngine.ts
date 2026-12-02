import {
  HardwareSensorStatus,
  SensorChannelKey,
  SensorConfigSet,
  SensorMode,
  TelemetrySample,
} from '../types/telemetry';

type SampleListener = (sample: TelemetrySample) => void;
type StatusListener = (status: HardwareSensorStatus, mode: SensorMode) => void;

interface IOSDeviceEventConstructor {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

interface GenericMagnetometer {
  x?: number;
  y?: number;
  z?: number;
  start: () => void;
  stop: () => void;
  addEventListener: (type: string, cb: () => void) => void;
}

declare global {
  interface Window {
    Magnetometer?: new (opts?: { frequency?: number }) => GenericMagnetometer;
  }
}

export class MultiSensorEngine {
  private config: SensorConfigSet;
  private running = false;
  private timerId: number | null = null;
  private startTimeMs = Date.now();
  private preferHardware = true;

  private listeners = new Set<SampleListener>();
  private statusListeners = new Set<StatusListener>();

  // Hardware sensor state
  private hwStatus: HardwareSensorStatus = {
    motion: 'simulated',
    orientation: 'simulated',
    magnetometer: 'simulated',
    microphone: 'simulated',
  };

  private latestAccel = { x: 0, y: 0, z: 0, hasData: false };
  private latestGyro = { alpha: 0, beta: 0, gamma: 0, hasData: false };
  private latestHeading = { deg: 24, delta: 0, prevDeg: 24, hasData: false };
  private latestMag = { x: 22.4, y: -14.8, z: 37.6, hasData: false };

  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private micStream: MediaStream | null = null;
  private freqBins: Uint8Array<ArrayBuffer> | null = null;
  private magSensor: GenericMagnetometer | null = null;

  // High-pass smoothing accumulators
  private smoothEmf = 0;
  private smoothAccel = 0;
  private smoothGyro = 0;
  private smoothAcoustic = -64;

  // Calibration & synthetic pulse state
  private simPhase = 0;
  private pulseEnergy = 0;
  private pulseChannel: SensorChannelKey | 'all' = 'all';
  private transientTimer = 180;
  private activeTransientAmp = 0;
  private activeTransientDecay = 0.94;
  private activeTransientFreqBin = 8;

  private motionHandler = (e: DeviceMotionEvent) => {
    const a = e.acceleration ?? e.accelerationIncludingGravity;
    if (a && (a.x !== null || a.y !== null || a.z !== null)) {
      const gx = e.acceleration ? a.x ?? 0 : (a.x ?? 0);
      const gy = e.acceleration ? a.y ?? 0 : (a.y ?? 0);
      const gz = e.acceleration ? a.z ?? 0 : (a.z ?? 0) - 9.81;
      this.latestAccel = { x: gx, y: gy, z: gz, hasData: true };
      if (this.hwStatus.motion !== 'active') {
        this.hwStatus.motion = 'active';
        this.emitStatus();
      }
    }
    if (e.rotationRate && (e.rotationRate.alpha !== null || e.rotationRate.beta !== null)) {
      this.latestGyro = {
        alpha: e.rotationRate.alpha ?? 0,
        beta: e.rotationRate.beta ?? 0,
        gamma: e.rotationRate.gamma ?? 0,
        hasData: true,
      };
    }
  };

  private orientationHandler = (e: DeviceOrientationEvent) => {
    const webkitHeading = (e as DeviceOrientationEvent & { webkitCompassHeading?: number })
      .webkitCompassHeading;
    const rawHeading =
      typeof webkitHeading === 'number'
        ? webkitHeading
        : typeof e.alpha === 'number'
        ? (360 - e.alpha) % 360
        : null;
    if (rawHeading !== null) {
      let delta = rawHeading - this.latestHeading.prevDeg;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      this.latestHeading = {
        deg: rawHeading,
        delta: Math.abs(delta),
        prevDeg: rawHeading,
        hasData: true,
      };
      if (this.hwStatus.orientation !== 'active') {
        this.hwStatus.orientation = 'active';
        this.emitStatus();
      }
    }
  };

  constructor(initialConfig: SensorConfigSet) {
    this.config = initialConfig;
    this.detectCapabilities();
  }

  private detectCapabilities() {
    if (typeof window === 'undefined') return;
    const motionCtor = window.DeviceMotionEvent as unknown as IOSDeviceEventConstructor | undefined;
    if (motionCtor && typeof motionCtor.requestPermission === 'function') {
      this.hwStatus.motion = 'permission-required';
      this.hwStatus.orientation = 'permission-required';
    } else if ('DeviceMotionEvent' in window) {
      this.hwStatus.motion = 'simulated';
      this.hwStatus.orientation = 'simulated';
    } else {
      this.hwStatus.motion = 'unsupported';
      this.hwStatus.orientation = 'unsupported';
    }

    if ('Magnetometer' in window) {
      this.hwStatus.magnetometer = 'simulated';
    } else {
      this.hwStatus.magnetometer = 'unsupported';
    }

    if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
      this.hwStatus.microphone = 'permission-required';
    } else {
      this.hwStatus.microphone = 'unsupported';
    }
  }

  getStatus(): { status: HardwareSensorStatus; mode: SensorMode } {
    return { status: { ...this.hwStatus }, mode: this.computeMode() };
  }

  private computeMode(): SensorMode {
    if (!this.preferHardware) return 'calibrated-sim';
    const activeCount = Object.values(this.hwStatus).filter((v) => v === 'active').length;
    if (activeCount >= 3) return 'hardware';
    if (activeCount >= 1) return 'hybrid';
    return 'calibrated-sim';
  }

  private emitStatus() {
    const mode = this.computeMode();
    const copy = { ...this.hwStatus };
    this.statusListeners.forEach((cb) => cb(copy, mode));
  }

  subscribe(listener: SampleListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener({ ...this.hwStatus }, this.computeMode());
    return () => this.statusListeners.delete(listener);
  }

  updateConfig(next: SensorConfigSet) {
    const rateChanged = next.sampleRateHz !== this.config.sampleRateHz;
    this.config = next;
    if (rateChanged && this.running) {
      this.restartLoop();
    }
  }

  setPreferHardware(prefer: boolean) {
    this.preferHardware = prefer;
    if (!prefer) {
      this.detachHardware();
    } else {
      this.attachPassiveHardware();
    }
    this.emitStatus();
  }

  /**
   * Must be called from a direct user tap/click gesture (required by iOS 13+ Safari).
   */
  async requestHardwarePermissions(): Promise<{
    grantedMotion: boolean;
    grantedAudio: boolean;
    message: string;
  }> {
    this.preferHardware = true;
    let grantedMotion = false;
    let grantedAudio = false;

    try {
      const motionCtor = window.DeviceMotionEvent as unknown as IOSDeviceEventConstructor | undefined;
      if (motionCtor && typeof motionCtor.requestPermission === 'function') {
        const res = await motionCtor.requestPermission();
        grantedMotion = res === 'granted';
      } else {
        grantedMotion = true;
      }

      const orientCtor = window.DeviceOrientationEvent as unknown as IOSDeviceEventConstructor | undefined;
      if (orientCtor && typeof orientCtor.requestPermission === 'function') {
        await orientCtor.requestPermission();
      }
    } catch {
      grantedMotion = false;
    }

    if (grantedMotion) {
      this.attachPassiveHardware();
    }

    // Request Web Audio API Microphone stream for real-time EVP / acoustic FFT spectrum
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.audioCtx = new AudioCtor();
        const source = this.audioCtx.createMediaStreamSource(this.micStream);
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.65;
        source.connect(this.analyser);
        this.freqBins = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
        this.hwStatus.microphone = 'active';
        grantedAudio = true;
      }
    } catch {
      this.hwStatus.microphone = 'simulated';
      grantedAudio = false;
    }

    // Try Generic Sensor API Magnetometer where available
    try {
      if (window.Magnetometer) {
        const sensor = new window.Magnetometer({ frequency: 30 });
        sensor.addEventListener('reading', () => {
          this.latestMag = {
            x: sensor.x ?? 22,
            y: sensor.y ?? -14,
            z: sensor.z ?? 38,
            hasData: true,
          };
          if (this.hwStatus.magnetometer !== 'active') {
            this.hwStatus.magnetometer = 'active';
            this.emitStatus();
          }
        });
        sensor.start();
        this.magSensor = sensor;
      }
    } catch {
      // Fallback to compass + calibrated geomagnetic baseline
    }

    this.emitStatus();
    const parts: string[] = [];
    if (grantedAudio) parts.push('Microphone FFT active');
    if (this.hwStatus.motion === 'active') parts.push('Accelerometer/Gyro active');
    if (this.hwStatus.magnetometer === 'active') parts.push('Hardware Magnetometer active');
    if (parts.length === 0) {
      parts.push('Using Calibrated Field Simulation (no mobile motion/mic hardware detected)');
    }
    return {
      grantedMotion,
      grantedAudio,
      message: parts.join(' · '),
    };
  }

  private attachPassiveHardware() {
    if (typeof window === 'undefined') return;
    window.addEventListener('devicemotion', this.motionHandler, true);
    window.addEventListener('deviceorientation', this.orientationHandler, true);
  }

  private detachHardware() {
    if (typeof window === 'undefined') return;
    window.removeEventListener('devicemotion', this.motionHandler, true);
    window.removeEventListener('deviceorientation', this.orientationHandler, true);
    if (this.magSensor) {
      try {
        this.magSensor.stop();
      } catch {
        // ignore
      }
      this.magSensor = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
      this.analyser = null;
    }
    this.latestAccel.hasData = false;
    this.latestGyro.hasData = false;
    this.latestHeading.hasData = false;
    this.latestMag.hasData = false;
    this.hwStatus.motion = 'simulated';
    this.hwStatus.orientation = 'simulated';
    this.hwStatus.magnetometer = 'simulated';
    this.hwStatus.microphone = 'simulated';
  }

  /**
   * Injects a controlled calibration test pulse across sensors so operators
   * can verify thresholds, visual indicators, and export markers pre-investigation.
   */
  triggerCalibrationPulse(channel: SensorChannelKey | 'all' = 'all') {
    this.pulseEnergy = 1.0;
    this.pulseChannel = channel;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.startTimeMs = Date.now();
    if (this.preferHardware) {
      this.attachPassiveHardware();
    }
    this.restartLoop();
  }

  stop() {
    this.running = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.detachHardware();
  }

  private restartLoop() {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
    }
    const intervalMs = Math.max(10, Math.round(1000 / this.config.sampleRateHz));
    this.timerId = window.setInterval(() => this.tick(), intervalMs);
  }

  private tick() {
    const now = Date.now();
    const dt = 1 / this.config.sampleRateHz;
    this.simPhase += dt;

    // Realistic stochastic ambient transient envelope for calibration simulation
    this.transientTimer -= 1;
    if (this.transientTimer <= 0) {
      this.transientTimer = Math.round((3.5 + Math.random() * 6.5) * this.config.sampleRateHz);
      this.activeTransientAmp = 0.35 + Math.random() * 0.72;
      this.activeTransientDecay = Math.pow(0.22, dt);
      this.activeTransientFreqBin = 4 + Math.floor(Math.random() * 18);
    } else {
      this.activeTransientAmp *= this.activeTransientDecay;
      if (this.activeTransientAmp < 0.004) this.activeTransientAmp = 0;
    }

    if (this.pulseEnergy > 0.005) {
      this.pulseEnergy *= Math.pow(0.18, dt);
    } else {
      this.pulseEnergy = 0;
    }

    const pulseFor = (ch: SensorChannelKey) =>
      this.pulseChannel === 'all' || this.pulseChannel === ch ? this.pulseEnergy : 0;

    // 1. EMF / Magnetometer Channel
    let bx: number;
    let by: number;
    let bz: number;
    if (this.preferHardware && this.latestMag.hasData) {
      bx = this.latestMag.x;
      by = this.latestMag.y;
      bz = this.latestMag.z;
    } else {
      const headingInfluence = this.latestHeading.hasData ? this.latestHeading.delta * 0.9 : 0;
      const harmonic =
        Math.sin(this.simPhase * 2.1) * 1.15 +
        Math.sin(this.simPhase * 11.4) * 0.42 +
        (Math.random() - 0.5) * 0.75;
      const spike = this.activeTransientAmp * 11.5 + pulseFor('emf') * 19.5 + headingInfluence;
      bx = 22.1 + harmonic * 0.7 + spike * 0.68;
      by = -14.6 + Math.cos(this.simPhase * 1.7) * 0.9 + spike * 0.48;
      bz = 37.9 + Math.sin(this.simPhase * 3.2) * 0.6 + spike * 0.54;
    }
    const emfTotalUt = Math.sqrt(bx * bx + by * by + bz * bz);
    const rawEmfDelta = Math.abs(emfTotalUt - this.config.emf.baseline) * this.config.emf.sensitivity;
    const emfDeltaUt = this.config.emf.noiseFilter
      ? (this.smoothEmf = this.smoothEmf * 0.68 + rawEmfDelta * 0.32)
      : rawEmfDelta;
    const emfMg = emfTotalUt * 10;

    // 2. Seismic / Tri-axial Accelerometer Channel
    let rawAccelRms: number;
    if (this.preferHardware && this.latestAccel.hasData) {
      rawAccelRms = Math.sqrt(
        this.latestAccel.x ** 2 + this.latestAccel.y ** 2 + this.latestAccel.z ** 2
      );
    } else {
      const microFloor = 0.035 + Math.abs(Math.sin(this.simPhase * 7.3)) * 0.03 + Math.random() * 0.025;
      const tremor = this.activeTransientAmp * 0.42 + pulseFor('vibration') * 1.15;
      rawAccelRms = microFloor + tremor;
    }
    const scaledAccel =
      Math.max(0, rawAccelRms - this.config.vibration.baseline * 0.5) *
      this.config.vibration.sensitivity;
    const accelRmsMs2 = this.config.vibration.noiseFilter
      ? (this.smoothAccel = this.smoothAccel * 0.62 + scaledAccel * 0.38)
      : scaledAccel;

    // 3. Gyroscope / Angular Drift Channel
    let rawGyro: number;
    if (this.preferHardware && this.latestGyro.hasData) {
      rawGyro = Math.sqrt(
        this.latestGyro.alpha ** 2 + this.latestGyro.beta ** 2 + this.latestGyro.gamma ** 2
      );
    } else {
      rawGyro =
        0.25 +
        Math.abs(Math.sin(this.simPhase * 1.3)) * 0.65 +
        Math.random() * 0.35 +
        this.activeTransientAmp * 9.5 +
        pulseFor('gyro') * 24.0;
    }
    const scaledGyro = Math.max(0, rawGyro - this.config.gyro.baseline) * this.config.gyro.sensitivity;
    const gyroDegS = this.config.gyro.noiseFilter
      ? (this.smoothGyro = this.smoothGyro * 0.65 + scaledGyro * 0.35)
      : scaledGyro;

    const headingDeg = this.latestHeading.hasData
      ? this.latestHeading.deg
      : (34 + Math.sin(this.simPhase * 0.35) * 14 + this.activeTransientAmp * 26 + 360) % 360;

    // 4. Acoustic / EVP FFT Spectrum Channel
    let acousticDb = -64;
    let acousticPeakHz = 120;
    const spectrum: number[] = new Array(32).fill(0);

    if (this.preferHardware && this.analyser && this.freqBins && this.audioCtx) {
      this.analyser.getByteFrequencyData(this.freqBins);
      let sumSq = 0;
      let maxVal = 0;
      let maxIdx = 1;
      const binsPerBucket = Math.max(1, Math.floor(this.freqBins.length / 32));
      for (let b = 0; b < 32; b++) {
        let acc = 0;
        for (let k = 0; k < binsPerBucket; k++) {
          const idx = b * binsPerBucket + k;
          const v = this.freqBins[idx] ?? 0;
          acc += v;
          if (v > maxVal && idx > 0) {
            maxVal = v;
            maxIdx = idx;
          }
        }
        const norm = Math.min(1, (acc / binsPerBucket) / 255);
        spectrum[b] = norm;
        sumSq += norm * norm;
      }
      const rms = Math.sqrt(sumSq / 32);
      acousticDb = Math.max(-88, Math.min(-2, 20 * Math.log10(Math.max(0.00005, rms))));
      const nyquist = this.audioCtx.sampleRate / 2;
      acousticPeakHz = Math.round((maxIdx / this.freqBins.length) * nyquist);
    } else {
      let sumSq = 0;
      let maxVal = 0;
      let maxBin = 4;
      const pulseBoost = pulseFor('acoustic') * 0.72 + this.activeTransientAmp * 0.52;
      for (let b = 0; b < 32; b++) {
        const pinkSlope = 1 / Math.pow(b + 1.4, 0.55);
        const harmonicPeak =
          Math.exp(-Math.pow((b - this.activeTransientFreqBin) / 2.4, 2)) * pulseBoost;
        const hum60 = b === 1 ? 0.14 : 0;
        const val = Math.min(
          1,
          Math.max(
            0.02,
            pinkSlope * 0.16 + hum60 + harmonicPeak + Math.random() * 0.06
          )
        );
        spectrum[b] = val;
        sumSq += val * val;
        if (val > maxVal) {
          maxVal = val;
          maxBin = b;
        }
      }
      const rms = Math.sqrt(sumSq / 32);
      const rawDb = -68 + rms * 52;
      acousticDb = this.config.acoustic.noiseFilter
        ? (this.smoothAcoustic = this.smoothAcoustic * 0.65 + rawDb * 0.35)
        : rawDb;
      acousticPeakHz = Math.round(60 + maxBin * 240 + Math.sin(this.simPhase * 5) * 18);
    }

    const acousticDeltaDb =
      Math.max(0, acousticDb - this.config.acoustic.baseline) * this.config.acoustic.sensitivity;

    // Evaluate enabled channels against calibrated thresholds
    const triggeredChannels: SensorChannelKey[] = [];
    let weightedRatioSum = 0;
    let enabledCount = 0;

    if (this.config.emf.enabled) {
      enabledCount++;
      const r = emfDeltaUt / Math.max(0.5, this.config.emf.threshold);
      weightedRatioSum += Math.min(1.6, r);
      if (emfDeltaUt >= this.config.emf.threshold) triggeredChannels.push('emf');
    }
    if (this.config.acoustic.enabled) {
      enabledCount++;
      const r = acousticDeltaDb / Math.max(1, this.config.acoustic.threshold);
      weightedRatioSum += Math.min(1.6, r);
      if (acousticDeltaDb >= this.config.acoustic.threshold) triggeredChannels.push('acoustic');
    }
    if (this.config.vibration.enabled) {
      enabledCount++;
      const r = accelRmsMs2 / Math.max(0.05, this.config.vibration.threshold);
      weightedRatioSum += Math.min(1.6, r);
      if (accelRmsMs2 >= this.config.vibration.threshold) triggeredChannels.push('vibration');
    }
    if (this.config.gyro.enabled) {
      enabledCount++;
      const r = gyroDegS / Math.max(0.5, this.config.gyro.threshold);
      weightedRatioSum += Math.min(1.6, r);
      if (gyroDegS >= this.config.gyro.threshold) triggeredChannels.push('gyro');
    }

    const avgRatio = enabledCount > 0 ? weightedRatioSum / enabledCount : 0;
    const multiBonus = triggeredChannels.length >= 2 ? 18 : triggeredChannels.length === 1 ? 8 : 0;
    const anomalyIndex = Math.min(100, Math.max(0, Math.round(avgRatio * 62 + multiBonus)));

    const sample: TelemetrySample = {
      timestampMs: now,
      offsetMs: now - this.startTimeMs,
      emfBx: bx,
      emfBy: by,
      emfBz: bz,
      emfTotalUt,
      emfDeltaUt,
      emfMg,
      accelRmsMs2,
      gyroDegS,
      headingDeg,
      acousticDb,
      acousticDeltaDb,
      acousticPeakHz,
      spectrum,
      anomalyIndex,
      triggeredChannels,
    };

    this.listeners.forEach((cb) => cb(sample));
  }
}
