import React, { useEffect, useRef } from 'react';
import { SensorConfigSet, TelemetrySample } from '../../types/telemetry';

interface Props {
  bufferRef: React.MutableRefObject<TelemetrySample[]>;
  config: SensorConfigSet;
  isDark: boolean;
}

export const VectorRadarCanvas: React.FC<Props> = ({ bufferRef, config, isDark }) => {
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
      const width = Math.max(200, Math.floor(rect.width));
      const height = Math.max(190, Math.floor(rect.height));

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

      const cx = width / 2;
      const cy = height / 2;
      const radius = Math.min(width, height) * 0.39;

      // Concentric calibrated rings
      ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.14)' : 'rgba(15, 23, 42, 0.11)';
      ctx.lineWidth = 1;
      [0.33, 0.66, 1].forEach((r) => {
        ctx.beginPath();
        ctx.arc(cx, cy, radius * r, 0, Math.PI * 2);
        ctx.stroke();
      });

      // Threshold ring at 66% radius
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = isDark ? 'rgba(236, 72, 153, 0.45)' : 'rgba(225, 29, 143, 0.45)';
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.66, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Crosshairs
      ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.12)' : 'rgba(15, 23, 42, 0.08)';
      ctx.beginPath();
      ctx.moveTo(cx - radius, cy);
      ctx.lineTo(cx + radius, cy);
      ctx.moveTo(cx, cy - radius);
      ctx.lineTo(cx, cy + radius);
      ctx.stroke();

      // Cardinal markers
      ctx.fillStyle = isDark ? '#64748B' : '#475569';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('N', cx, cy - radius - 10);
      ctx.fillText('S', cx, cy + radius + 10);
      ctx.fillText('E', cx + radius + 11, cy);
      ctx.fillText('W', cx - radius - 11, cy);

      const samples = bufferRef.current;
      const tail = samples.slice(-40);
      if (tail.length > 0) {
        // Plot trailing flux vectors
        for (let i = 0; i < tail.length; i++) {
          const s = tail[i];
          const norm = Math.min(1, (s.emfDeltaUt / Math.max(0.5, config.emf.threshold)) * 0.66);
          const rad = ((s.headingDeg - 90) * Math.PI) / 180;
          const px = cx + Math.cos(rad) * radius * norm;
          const py = cy + Math.sin(rad) * radius * norm;
          const alpha = (i + 1) / tail.length;
          const isHot = s.triggeredChannels.includes('emf');
          ctx.fillStyle = isHot
            ? `rgba(236, 72, 153, ${alpha * 0.9})`
            : `rgba(56, 189, 248, ${alpha * 0.75})`;
          ctx.beginPath();
          ctx.arc(px, py, i === tail.length - 1 ? 4.5 : 2, 0, Math.PI * 2);
          ctx.fill();
        }

        const latest = tail[tail.length - 1];
        const norm = Math.min(1, (latest.emfDeltaUt / Math.max(0.5, config.emf.threshold)) * 0.66);
        const rad = ((latest.headingDeg - 90) * Math.PI) / 180;
        const px = cx + Math.cos(rad) * radius * norm;
        const py = cy + Math.sin(rad) * radius * norm;
        const isHot = latest.triggeredChannels.includes('emf');

        // Active vector ray
        ctx.strokeStyle = isHot ? '#EC4899' : '#38BDF8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(px, py);
        ctx.stroke();

        // Corner readout
        ctx.fillStyle = isDark ? '#94A3B8' : '#334155';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(`HDG ${latest.headingDeg.toFixed(0)}°`, 10, 10);
        ctx.textAlign = 'right';
        ctx.fillText(`|B| ${latest.emfTotalUt.toFixed(1)} µT`, width - 10, 10);
      }

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [bufferRef, config, isDark]);

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0B1222] overflow-hidden flex flex-col">
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800/80">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
          Magnetic Flux Vector Radar
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Azimuthal field deviation & bearing trail
        </p>
      </div>
      <div ref={containerRef} className="h-48 sm:h-52 w-full">
        <canvas ref={canvasRef} className="w-full h-full block" />
      </div>
    </div>
  );
};
