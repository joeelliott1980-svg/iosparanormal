import React, { useMemo, useState } from 'react';
import { InvestigationSession, SessionFieldNote } from '../../types/telemetry';

interface Props {
  session: InvestigationSession;
  fieldNotes: SessionFieldNote[];
  onSelectOffset?: (offsetSec: number) => void;
}

export const SessionWaveformInspector: React.FC<Props> = ({
  session,
  fieldNotes,
  onSelectOffset,
}) => {
  const points = session.summaryPoints;
  const [selectedIdx, setSelectedIdx] = useState<number>(
    points.length > 0 ? Math.floor(points.length / 2) : 0
  );

  const metrics = useMemo(() => {
    const maxEmf = Math.max(10, ...points.map((p) => p.emfDeltaUt));
    const maxAccel = Math.max(0.6, ...points.map((p) => p.accelRmsMs2));
    const maxDuration = Math.max(1, session.durationSec, points[points.length - 1]?.offsetSec ?? 1);
    return { maxEmf, maxAccel, maxDuration };
  }, [points, session.durationSec]);

  if (points.length < 2) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B17] p-6 text-center text-xs text-slate-500 dark:text-slate-400">
        No recorded waveform points available in this session.
      </div>
    );
  }

  const width = 720;
  const height = 200;
  const padL = 36;
  const padR = 14;
  const padT = 16;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const toX = (offsetSec: number) => padL + (offsetSec / metrics.maxDuration) * plotW;

  const emfPath = points
    .map((p, i) => {
      const x = toX(p.offsetSec);
      const y = padT + plotH * (1 - Math.min(1, p.emfDeltaUt / metrics.maxEmf));
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const anomalyPath = points
    .map((p, i) => {
      const x = toX(p.offsetSec);
      const y = padT + plotH * (1 - Math.min(1, p.anomalyIndex / 100));
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const clampedIdx = Math.min(points.length - 1, Math.max(0, selectedIdx));
  const activePoint = points[clampedIdx];
  const cursorX = toX(activePoint.offsetSec);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    const targetSec = ((relX - padL) / plotW) * metrics.maxDuration;
    let bestIdx = 0;
    let bestDist = Infinity;
    points.forEach((p, idx) => {
      const d = Math.abs(p.offsetSec - targetSec);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = idx;
      }
    });
    setSelectedIdx(bestIdx);
    onSelectOffset?.(points[bestIdx].offsetSec);
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#070B17] p-3">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          onClick={handleSvgClick}
          className="w-full h-48 cursor-crosshair select-none"
          role="img"
          aria-label="Recorded session energy waveform"
        >
          {/* Horizontal grid */}
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <line
              key={f}
              x1={padL}
              x2={width - padR}
              y1={padT + plotH * f}
              y2={padT + plotH * f}
              stroke="currentColor"
              className="text-slate-300/60 dark:text-slate-800"
              strokeWidth="1"
            />
          ))}

          {/* Anomaly pins */}
          {session.anomalies.map((a) => {
            const ax = toX(a.offsetSec);
            return (
              <line
                key={a.id}
                x1={ax}
                x2={ax}
                y1={padT}
                y2={padT + plotH}
                stroke={a.severity === 'critical' ? '#EC4899' : '#38BDF8'}
                strokeOpacity="0.45"
                strokeWidth="2"
              />
            );
          })}

          {/* Team field note markers */}
          {fieldNotes.map((n) => {
            const nx = toX(n.offsetSeconds);
            return (
              <circle
                key={n.id}
                cx={nx}
                cy={padT + 6}
                r="4"
                fill="#EC4899"
              />
            );
          })}

          {/* Composite anomaly energy trace (magenta) */}
          <path d={anomalyPath} fill="none" stroke="#EC4899" strokeWidth="1.8" strokeOpacity="0.85" />

          {/* EMF Delta trace (electric blue) */}
          <path d={emfPath} fill="none" stroke="#38BDF8" strokeWidth="2.2" />

          {/* Scrubber cursor */}
          <line
            x1={cursorX}
            x2={cursorX}
            y1={padT}
            y2={padT + plotH}
            stroke="currentColor"
            className="text-slate-900 dark:text-white"
            strokeWidth="1.5"
            strokeDasharray="3 3"
          />
          <circle
            cx={cursorX}
            cy={padT + plotH * (1 - Math.min(1, activePoint.emfDeltaUt / metrics.maxEmf))}
            r="4.5"
            fill="#38BDF8"
            stroke="#060913"
            strokeWidth="1.5"
          />

          {/* Time labels */}
          <text
            x={padL}
            y={height - 6}
            className="fill-slate-500 text-[10px] font-mono"
          >
            0.0s
          </text>
          <text
            x={padL + plotW / 2}
            y={height - 6}
            textAnchor="middle"
            className="fill-slate-500 text-[10px] font-mono"
          >
            +{(metrics.maxDuration / 2).toFixed(1)}s
          </text>
          <text
            x={width - padR}
            y={height - 6}
            textAnchor="end"
            className="fill-slate-500 text-[10px] font-mono"
          >
            +{metrics.maxDuration.toFixed(1)}s
          </text>
        </svg>

        <div className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums">
          <span className="text-slate-600 dark:text-slate-300">
            Cursor +{activePoint.offsetSec.toFixed(1)}s
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-[#0284C7] dark:text-[#38BDF8]">
              EMF Δ {activePoint.emfDeltaUt.toFixed(2)} µT
            </span>
            <span className="text-[#BE185D] dark:text-[#F472B6]">
              Acoustic {activePoint.acousticDb.toFixed(1)} dBFS
            </span>
            <span className="text-slate-700 dark:text-slate-300">
              Seismic {activePoint.accelRmsMs2.toFixed(3)} m/s²
            </span>
            <span className="text-slate-700 dark:text-slate-300">
              Index {activePoint.anomalyIndex}/100
            </span>
          </div>
        </div>
      </div>

      <input
        type="range"
        min={0}
        max={points.length - 1}
        value={clampedIdx}
        onChange={(e) => {
          const idx = Number(e.target.value);
          setSelectedIdx(idx);
          onSelectOffset?.(points[idx].offsetSec);
        }}
        aria-label="Scrub recorded session timeline"
        className="w-full ei-slider bg-slate-200 dark:bg-slate-800"
      />
    </div>
  );
};
