import React from 'react';
import {
  Crosshair,
  HardDrive,
  Moon,
  Radio,
  RotateCcw,
  Sun,
  Zap,
} from 'lucide-react';
import {
  DEFAULT_SENSOR_CONFIG,
  HardwareSensorStatus,
  SamplingRateHz,
  SensorChannelConfig,
  SensorChannelKey,
  SensorConfigSet,
  SensorMode,
} from '../types/telemetry';
import { PWAInstallButton } from './PWAInstallButton';

interface Props {
  config: SensorConfigSet;
  onChangeConfig: (next: SensorConfigSet) => void;
  hwStatus: HardwareSensorStatus;
  sensorMode: SensorMode;
  preferHardware: boolean;
  onTogglePreferHardware: (prefer: boolean) => void;
  onRequestHardware: () => void;
  onCalibrateBaseline: () => void;
  isCalibrating: boolean;
  onTriggerPulse: (ch: SensorChannelKey | 'all') => void;
  isDark: boolean;
  onToggleDark: () => void;
  storageInfo: { count: number; approxKb: number };
}

const RATES: SamplingRateHz[] = [10, 30, 60, 100];

export const SensorsView: React.FC<Props> = ({
  config,
  onChangeConfig,
  hwStatus,
  sensorMode,
  preferHardware,
  onTogglePreferHardware,
  onRequestHardware,
  onCalibrateBaseline,
  isCalibrating,
  onTriggerPulse,
  isDark,
  onToggleDark,
  storageInfo,
}) => {
  const updateChannel = (key: SensorChannelKey, patch: Partial<SensorChannelConfig>) => {
    onChangeConfig({
      ...config,
      [key]: { ...config[key], ...patch },
    });
  };

  const channels: {
    key: SensorChannelKey;
    name: string;
    description: string;
    unit: string;
    minThresh: number;
    maxThresh: number;
    stepThresh: number;
    accent: 'blue' | 'magenta';
  }[] = [
    {
      key: 'emf',
      name: 'Electromagnetic Flux (Magnetometer)',
      description: 'Measures 3-axis magnetic flux deviation ΔB relative to ambient geomagnetic baseline.',
      unit: 'µT',
      minThresh: 1.5,
      maxThresh: 30,
      stepThresh: 0.5,
      accent: 'blue',
    },
    {
      key: 'acoustic',
      name: 'Acoustic & EVP Spectrum (Microphone FFT)',
      description: 'Tracks sound pressure transients above room noise floor across 32 FFT frequency bands.',
      unit: 'dB',
      minThresh: 4,
      maxThresh: 40,
      stepThresh: 1,
      accent: 'magenta',
    },
    {
      key: 'vibration',
      name: 'Seismic Vibration (Tri-Axial Accelerometer)',
      description: 'Captures surface micro-tremors, structural knocks, and linear acceleration RMS.',
      unit: 'm/s²',
      minThresh: 0.08,
      maxThresh: 2.5,
      stepThresh: 0.02,
      accent: 'blue',
    },
    {
      key: 'gyro',
      name: 'Angular Drift (Gyroscope & Compass)',
      description: 'Monitors rotational velocity shifts and magnetic heading perturbation.',
      unit: '°/s',
      minThresh: 2,
      maxThresh: 45,
      stepThresh: 0.5,
      accent: 'magenta',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header & Global Acquisition Controls */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-white">
              Sensor Acquisition & Calibration
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              High-frequency sampling rate, per-channel gain, noise filtering, and hardware permissions
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onCalibrateBaseline}
              disabled={isCalibrating}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Crosshair className="w-4 h-4" />
              {isCalibrating ? 'Sampling Baseline...' : 'Zero Ambient Baseline'}
            </button>

            <button
              type="button"
              onClick={() => onTriggerPulse('all')}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#E11D8F]/50 bg-[#E11D8F]/10 hover:bg-[#E11D8F]/20 text-[#E11D8F] dark:text-[#F472B6] text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Zap className="w-4 h-4" />
              Inject Calibration Pulse
            </button>

            <button
              type="button"
              onClick={() => onChangeConfig(DEFAULT_SENSOR_CONFIG)}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-slate-400 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-4 h-4" />
              Reset Defaults
            </button>
          </div>
        </div>

        {/* High-Frequency Sampling Selector + Hardware Mode */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-4 border-t border-slate-200 dark:border-slate-800/80">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Sampling Frequency
              </span>
              <span className="text-xs font-mono tabular-nums text-[#2563EB] dark:text-[#38BDF8]">
                {config.sampleRateHz} samples/sec ({(1000 / config.sampleRateHz).toFixed(1)} ms interval)
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#060913] border border-slate-200 dark:border-slate-800">
              {RATES.map((rate) => {
                const active = config.sampleRateHz === rate;
                return (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => onChangeConfig({ ...config, sampleRateHz: rate })}
                    className={`min-h-[40px] rounded-lg text-xs font-mono font-medium transition-colors ${
                      active
                        ? 'bg-[#2563EB] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {rate} Hz
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              60–100 Hz captures sub-second magnetic and seismic transients across all four channels simultaneously.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Sensor Input Source
              </span>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                Mode: {sensorMode}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onRequestHardware}
                className="inline-flex items-center gap-2 min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] hover:border-[#2563EB] text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
              >
                <Radio className="w-4 h-4 text-[#2563EB] dark:text-[#38BDF8]" />
                Request iOS Motion & Mic Permissions
              </button>
              <button
                type="button"
                onClick={() => onTogglePreferHardware(!preferHardware)}
                className="inline-flex items-center gap-2 min-h-[42px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] hover:border-[#E11D8F] text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
              >
                {preferHardware ? 'Switch to Calibrated Sim' : 'Prefer Hardware Sensors'}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-0.5">
              <span>Motion: {hwStatus.motion}</span>
              <span>·</span>
              <span>Compass: {hwStatus.orientation}</span>
              <span>·</span>
              <span>Magnetometer: {hwStatus.magnetometer}</span>
              <span>·</span>
              <span>Mic FFT: {hwStatus.microphone}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Per-Sensor Sensitivity Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {channels.map((ch) => {
          const chCfg = config[ch.key];
          return (
            <div
              key={ch.key}
              className={`rounded-2xl border p-5 bg-white dark:bg-[#0B1222] space-y-4 transition-opacity ${
                chCfg.enabled
                  ? 'border-slate-200 dark:border-slate-800/90'
                  : 'opacity-65 border-slate-200/70 dark:border-slate-800/50'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {ch.name}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    {ch.description}
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer min-h-[36px]">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {chCfg.enabled ? 'Active' : 'Muted'}
                  </span>
                  <input
                    type="checkbox"
                    checked={chCfg.enabled}
                    onChange={(e) => updateChannel(ch.key, { enabled: e.target.checked })}
                    className="h-4 w-4 rounded accent-[#2563EB]"
                  />
                </label>
              </div>

              {/* Sensitivity Gain Slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor={`gain-${ch.key}`} className="text-slate-700 dark:text-slate-300">
                    Sensitivity Gain
                  </label>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                    {chCfg.sensitivity.toFixed(2)}x
                  </span>
                </div>
                <input
                  id={`gain-${ch.key}`}
                  type="range"
                  min={0.2}
                  max={3.0}
                  step={0.05}
                  value={chCfg.sensitivity}
                  disabled={!chCfg.enabled}
                  onChange={(e) => updateChannel(ch.key, { sensitivity: Number(e.target.value) })}
                  className={`w-full ei-slider bg-slate-200 dark:bg-slate-800 ${
                    ch.accent === 'magenta' ? 'ei-slider-magenta' : ''
                  }`}
                />
                <div className="flex justify-between text-[10px] font-mono text-slate-400">
                  <span>0.2x Low</span>
                  <span>1.0x Calibrated</span>
                  <span>3.0x High</span>
                </div>
              </div>

              {/* Alert Threshold Slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor={`thresh-${ch.key}`} className="text-slate-700 dark:text-slate-300">
                    Alert Threshold
                  </label>
                  <span className="font-mono tabular-nums font-semibold text-[#E11D8F] dark:text-[#F472B6]">
                    {chCfg.threshold.toFixed(ch.stepThresh < 0.1 ? 2 : 1)} {ch.unit}
                  </span>
                </div>
                <input
                  id={`thresh-${ch.key}`}
                  type="range"
                  min={ch.minThresh}
                  max={ch.maxThresh}
                  step={ch.stepThresh}
                  value={chCfg.threshold}
                  disabled={!chCfg.enabled}
                  onChange={(e) => updateChannel(ch.key, { threshold: Number(e.target.value) })}
                  className="w-full ei-slider ei-slider-magenta bg-slate-200 dark:bg-slate-800"
                />
              </div>

              {/* Bottom Controls Row */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800/80">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={chCfg.noiseFilter}
                    disabled={!chCfg.enabled}
                    onChange={(e) => updateChannel(ch.key, { noiseFilter: e.target.checked })}
                    className="h-4 w-4 rounded accent-[#2563EB]"
                  />
                  Noise Gate Smoothing
                </label>

                <div className="flex items-center gap-3">
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Zero: {chCfg.baseline.toFixed(2)} {ch.unit}
                  </span>
                  <button
                    type="button"
                    disabled={!chCfg.enabled}
                    onClick={() => onTriggerPulse(ch.key)}
                    className="text-xs font-medium text-[#2563EB] dark:text-[#38BDF8] hover:underline disabled:opacity-40"
                  >
                    Test Channel
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Display, Alerts & Offline PWA Storage Card */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] p-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Interface Theme
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Night-vision obsidian dark mode is default for low-light investigations. Switch to high-contrast light mode for daylight post-analysis.
            </p>
            <button
              type="button"
              onClick={onToggleDark}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060913] hover:border-[#2563EB] text-xs font-medium text-slate-800 dark:text-slate-100 transition-colors"
            >
              {isDark ? (
                <>
                  <Sun className="w-4 h-4 text-[#38BDF8]" />
                  Switch to Light Mode
                </>
              ) : (
                <>
                  <Moon className="w-4 h-4 text-[#2563EB]" />
                  Switch to Dark Mode
                </>
              )}
            </button>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Field Alert Feedback
            </h3>
            <label className="flex items-center justify-between gap-3 text-xs text-slate-700 dark:text-slate-300 cursor-pointer min-h-[36px]">
              <span>Haptic vibration on threshold breach</span>
              <input
                type="checkbox"
                checked={config.hapticFeedback}
                onChange={(e) => onChangeConfig({ ...config, hapticFeedback: e.target.checked })}
                className="h-4 w-4 rounded accent-[#2563EB]"
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-xs text-slate-700 dark:text-slate-300 cursor-pointer min-h-[36px]">
              <span>Audible tone cue on critical breach</span>
              <input
                type="checkbox"
                checked={config.audioAlertChime}
                onChange={(e) => onChangeConfig({ ...config, audioAlertChime: e.target.checked })}
                className="h-4 w-4 rounded accent-[#E11D8F]"
              />
            </label>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Offline Storage & iOS App Install
            </h3>
            <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
              <HardDrive className="w-4 h-4 text-[#2563EB] dark:text-[#38BDF8]" />
              <span>
                {storageInfo.count} local sessions · ~{storageInfo.approxKb} KB in IndexedDB
              </span>
            </div>
            <PWAInstallButton />
          </div>
        </div>
      </div>
    </div>
  );
};
