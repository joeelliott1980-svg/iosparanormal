import React, { useEffect, useRef, useState } from 'react';
import { SensorChannelKey, SensorConfigSet, TelemetrySample } from '../../types/telemetry';

interface Props {
  bufferRef: React.MutableRefObject<TelemetrySample[]>;
  config: SensorConfigSet;
  isDark: boolean;
}

export const OscilloscopeCanvas: React.FC<Props> = ({ bufferRef, config, isDark }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [visibleChannels, setVisibleChannels] = useState<Record<SensorChannelKey, boolean>>({
    emf: true,
    acoustic: true,
    vibration: true,
    gyro: false,
  });
  const [probeIndex, setProbeIndex] = useState<number | null>(null);
  const [probeReadout, setProbeReadout] = useState<TelemetrySample | null>(null);
  const probeRef = useRef<number | null>(null);
  probeRef.current = probeIndex;

  useEffect(() => {
    let rafId = 0;

    const draw = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = container.getBoundingClientRect();
      const width = Math.max(280, Math.floor(rect.width));
      const height = Math.max(220, Math.floor(rect.height));

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Background
      ctx.fillStyle = isDark ? '#070B17' : '#F8FAFC';
      ctx.fillRect(0, 0, width, height);

      const padL = 44;
      const padR = 14;
      const padT = 16;
      const padB = 26;
      const plotW = width - padL - padR;
      const plotH = height - padT - padB;

      // Grid lines
      ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.09)' : 'rgba(15, 23, 42, 0.08)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= 4; i++) {
        const y = padT + (plotH * i) / 4;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(width - padR, y);
        ctx.stroke();
      }
      for (let i = 0; i <= 6; i++) {
        const x = padL + (plotW * i) / 6;
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, height - padB);
        ctx.stroke();
      }

      // Y-axis percentage of calibrated threshold scale (0% to 150%)
      ctx.fillStyle = isDark ? '#64748B' : '#475569';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const yLabels = ['150%', '112%', '75%', '37%', '0%'];
      yLabels.forEach((lbl, i) => {
        ctx.fillText(lbl, padL - 8, padT + (plotH * i) / 4);
      });

      // Threshold reference line at 100% (y = 1/3 from top of 150% scale)
      const threshY = padT + plotH * (1 - 1 / 1.5);
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = isDark ? 'rgba(236, 72, 153, 0.55)' : 'rgba(225, 29, 143, 0.55)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(padL, threshY);
      ctx.lineTo(width - padR, threshY);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = isDark ? '#F472B6' : '#BE185D';
      ctx.textAlign = 'left';
      ctx.fillText('THRESHOLD 100%', padL + 6, threshY - 8);

      const samples = bufferRef.current;
      const count = samples.length;

      if (count > 1) {
        const maxNorm = 1.5;
        const mapY = (ratio: number) => {
          const clamped = Math.max(0, Math.min(maxNorm, ratio));
          return padT + plotH * (1 - clamped / maxNorm);
        };

        // Highlight anomaly vertical bands
        for (let i = 0; i < count; i++) {
          if (samples[i].triggeredChannels.length > 0) {
            const x = padL + (i / (count - 1)) * plotW;
            ctx.fillStyle = isDark ? 'rgba(236, 72, 153, 0.08)' : 'rgba(225, 29, 143, 0.08)';
            ctx.fillRect(x - 1.5, padT, 3, plotH);
          }
        }

        const plotTrace = (
          getVal: (s: TelemetrySample) => number,
          color: string,
          fillAlpha: string,
          lineWidth: number
        ) => {
          ctx.beginPath();
          for (let i = 0; i < count; i++) {
            const x = padL + (i / (count - 1)) * plotW;
            const y = mapY(getVal(samples[i]));
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = lineWidth;
          ctx.lineJoin = 'round';
          ctx.stroke();

          if (fillAlpha) {
            ctx.lineTo(padL + plotW, padT + plotH);
            ctx.lineTo(padL, padT + plotH);
            ctx.closePath();
            const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
            grad.addColorStop(0, fillAlpha);
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.fill();
          }
        };

        if (visibleChannels.gyro && config.gyro.enabled) {
          plotTrace(
            (s) => s.gyroDegS / Math.max(0.5, config.gyro.threshold),
            '#A855F7',
            '',
            1.4
          );
        }

        if (visibleChannels.vibration && config.vibration.enabled) {
          plotTrace(
            (s) => s.accelRmsMs2 / Math.max(0.05, config.vibration.threshold),
            '#60A5FA',
            '',
            1.6
          );
        }

        if (visibleChannels.acoustic && config.acoustic.enabled) {
          plotTrace(
            (s) => s.acousticDeltaDb / Math.max(1, config.acoustic.threshold),
            '#EC4899',
            isDark ? 'rgba(236, 72, 153, 0.14)' : 'rgba(225, 29, 143, 0.10)',
            1.8
          );
        }

        if (visibleChannels.emf && config.emf.enabled) {
          plotTrace(
            (s) => s.emfDeltaUt / Math.max(0.5, config.emf.threshold),
            '#38BDF8',
            isDark ? 'rgba(56, 189, 248, 0.18)' : 'rgba(37, 99, 235, 0.12)',
            2.1
          );
        }

        // Crosshair probe if hovering
        if (probeRef.current !== null && probeRef.current < count) {
          const idx = probeRef.current;
          const px = padL + (idx / (count - 1)) * plotW;
          ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.45)' : 'rgba(15,23,42,0.45)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px, padT);
          ctx.lineTo(px, padT + plotH);
          ctx.stroke();
        }

        // Time axis labels
        const spanSec =
          (samples[count - 1].timestampMs - samples[0].timestampMs) / 1000;
        ctx.fillStyle = isDark ? '#64748B' : '#475569';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (let i = 0; i <= 4; i++) {
          const t = -spanSec * (1 - i / 4);
          const x = padL + (plotW * i) / 4;
          ctx.fillText(i === 4 ? 'NOW' : `${t.toFixed(1)}s`, x, height - padB + 8);
        }
      }

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [bufferRef, config, visibleChannels, isDark]);

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const padL = 44;
    const padR = 14;
    const plotW = Math.max(1, rect.width - padL - padR);
    const ratio = (x - padL) / plotW;
    const samples = bufferRef.current;
    if (ratio >= 0 && ratio <= 1 && samples.length > 1) {
      const idx = Math.min(samples.length - 1, Math.max(0, Math.round(ratio * (samples.length - 1))));
      setProbeIndex(idx);
      setProbeReadout(samples[idx]);
    }
  };

  const handlePointerLeave = () => {
    setProbeIndex(null);
    setProbeReadout(null);
  };

  const toggleChannel = (key: SensorChannelKey) => {
    setVisibleChannels((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const channelButtons: { key: SensorChannelKey; label: string; colorClass: string }[] = [
    { key: 'emf', label: 'EMF Flux', colorClass: 'bg-[#38BDF8]' },
    { key: 'acoustic', label: 'Acoustic', colorClass: 'bg-[#EC4899]' },
    { key: 'vibration', label: 'Seismic', colorClass: 'bg-[#60A5FA]' },
    { key: 'gyro', label: 'Gyro', colorClass: 'bg-[#A855F7]' },
  ];

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800/80">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Multi-Channel Real-Time Oscilloscope
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Normalized to per-sensor threshold · {config.sampleRateHz} Hz capture
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#060913] border border-slate-200 dark:border-slate-800">
          {channelButtons.map((ch) => {
            const active = visibleChannels[ch.key];
            return (
              <button
                key={ch.key}
                type="button"
                onClick={() => toggleChannel(ch.key)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white dark:bg-[#131F3A] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${ch.colorClass} ${active ? 'opacity-100' : 'opacity-30'}`} />
                {ch.label}
              </button>
            );
          })}
        </div>
      </div>

      <div ref={containerRef} className="relative h-64 sm:h-72 w-full">
        <canvas
          ref={canvasRef}
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          className="w-full h-full block cursor-crosshair touch-none"
        />

        {probeReadout && (
          <div className="pointer-events-none absolute top-3 right-3 rounded-lg border border-slate-300/80 dark:border-slate-700/90 bg-white/95 dark:bg-[#060913]/92 backdrop-blur-sm px-3 py-2 text-[11px] font-mono tabular-nums space-y-0.5 shadow-sm">
            <div className="text-slate-500 dark:text-slate-400">
              {new Date(probeReadout.timestampMs).toLocaleTimeString()}
            </div>
            <div className="text-[#0284C7] dark:text-[#38BDF8]">
              EMF Δ: {probeReadout.emfDeltaUt.toFixed(2)} µT ({probeReadout.emfMg.toFixed(0)} mG)
            </div>
            <div className="text-[#BE185D] dark:text-[#F472B6]">
              EVP: {probeReadout.acousticDb.toFixed(1)} dBFS · {probeReadout.acousticPeakHz} Hz
            </div>
            <div className="text-[#2563EB] dark:text-[#60A5FA]">
              Seismic: {probeReadout.accelRmsMs2.toFixed(3)} m/s²
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
