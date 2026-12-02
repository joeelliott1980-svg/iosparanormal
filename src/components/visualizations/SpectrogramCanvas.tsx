import React, { useEffect, useRef } from 'react';
import { TelemetrySample } from '../../types/telemetry';

interface Props {
  bufferRef: React.MutableRefObject<TelemetrySample[]>;
  isDark: boolean;
}

/**
 * Maps normalized spectral energy (0..1) to an Elliott Intelligence
 * deep-obsidian -> cobalt -> electric blue -> vibrant magenta -> white-hot ramp.
 */
function energyToRGB(v: number, isDark: boolean): [number, number, number] {
  const c = Math.max(0, Math.min(1, v));
  if (c < 0.25) {
    const t = c / 0.25;
    if (isDark) {
      return [Math.round(7 + t * 14), Math.round(11 + t * 34), Math.round(23 + t * 92)];
    }
    return [Math.round(241 - t * 90), Math.round(245 - t * 65), Math.round(249 - t * 20)];
  }
  if (c < 0.55) {
    const t = (c - 0.25) / 0.3;
    return [Math.round(21 + t * 35), Math.round(45 + t * 144), Math.round(115 + t * 133)];
  }
  if (c < 0.82) {
    const t = (c - 0.55) / 0.27;
    return [Math.round(56 + t * 180), Math.round(189 - t * 117), Math.round(248 - t * 95)];
  }
  const t = (c - 0.82) / 0.18;
  return [Math.round(236 + t * 19), Math.round(72 + t * 175), Math.round(153 + t * 95)];
}

export const SpectrogramCanvas: React.FC<Props> = ({ bufferRef, isDark }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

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
      const width = Math.max(240, Math.floor(rect.width));
      const height = Math.max(170, Math.floor(rect.height));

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

      ctx.fillStyle = isDark ? '#070B17' : '#F8FAFC';
      ctx.fillRect(0, 0, width, height);

      const padL = 46;
      const padR = 12;
      const padT = 10;
      const padB = 20;
      const plotW = width - padL - padR;
      const plotH = height - padT - padB;

      const samples = bufferRef.current;
      const cols = Math.min(samples.length, 110);
      const bins = 32;

      if (cols > 0) {
        const startIdx = samples.length - cols;
        const colW = plotW / 110;
        const rowH = plotH / bins;

        for (let c = 0; c < cols; c++) {
          const sample = samples[startIdx + c];
          const x = padL + (110 - cols + c) * colW;
          for (let b = 0; b < bins; b++) {
            const val = sample.spectrum[b] ?? 0;
            const [r, g, bl] = energyToRGB(val, isDark);
            ctx.fillStyle = `rgb(${r},${g},${bl})`;
            const y = padT + plotH - (b + 1) * rowH;
            ctx.fillRect(x, y, Math.ceil(colW) + 0.5, Math.ceil(rowH) + 0.5);
          }
        }
      }

      // Frequency band labels (Hz)
      ctx.fillStyle = isDark ? '#64748B' : '#475569';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const freqMarks = [
        { label: '8.0k', frac: 0.05 },
        { label: '4.0k', frac: 0.35 },
        { label: '1.5k', frac: 0.65 },
        { label: '60Hz', frac: 0.95 },
      ];
      freqMarks.forEach((m) => {
        ctx.fillText(m.label, padL - 6, padT + plotH * m.frac);
      });

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('EVP VOICE BAND (300Hz–3.4kHz)', padL, height - padB + 5);

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [bufferRef, isDark]);

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] overflow-hidden flex flex-col">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800/80">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Acoustic & EVP Spectrogram
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            32-band FFT frequency waterfall
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
          <span>-80dB</span>
          <span className="h-2.5 w-16 rounded-sm bg-gradient-to-r from-[#0E1B3D] via-[#38BDF8] to-[#EC4899]" />
          <span>-6dB</span>
        </div>
      </div>
      <div ref={containerRef} className="h-48 sm:h-52 w-full">
        <canvas ref={canvasRef} className="w-full h-full block" />
      </div>
    </div>
  );
};
