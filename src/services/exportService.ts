import { InvestigationSession, SessionFieldNote } from '../types/telemetry';

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function safeSlug(str: string): string {
  return (
    str
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'investigation'
  );
}

export function exportSessionCSV(session: InvestigationSession): void {
  const headerComments = [
    `# Elliott Intelligence — AetherField Telemetry Log`,
    `# Session ID: ${session.id}`,
    `# Title: ${session.title}`,
    `# Location: ${session.location}`,
    `# Investigator Callsign: ${session.ownerCallsign}`,
    `# Started (ISO-8601): ${session.startedAtIso}`,
    `# Ended (ISO-8601): ${session.endedAtIso}`,
    `# Sampling Rate: ${session.sampleRateHz} Hz | Total Samples: ${session.totalSamples} | Sensor Mode: ${session.sensorMode}`,
    `# Peak EMF Delta: ${session.peakEmfUt.toFixed(2)} uT | Peak Acoustic: ${session.peakAcousticDb.toFixed(1)} dBFS | Peak Seismic: ${session.peakAccelMs2.toFixed(3)} m/s^2`,
  ];

  const rows: string[] = [...headerComments];

  if (session.rawSamples && session.rawSamples.length > 0) {
    rows.push(
      'timestamp_iso,offset_ms,emf_total_ut,emf_delta_ut,emf_mg,emf_bx_ut,emf_by_ut,emf_bz_ut,accel_rms_ms2,gyro_deg_s,heading_deg,acoustic_dbfs,acoustic_peak_hz,anomaly_index,triggered_channels'
    );
    for (const s of session.rawSamples) {
      rows.push(
        [
          new Date(s.timestampMs).toISOString(),
          s.offsetMs.toFixed(0),
          s.emfTotalUt.toFixed(3),
          s.emfDeltaUt.toFixed(3),
          s.emfMg.toFixed(2),
          s.emfBx.toFixed(3),
          s.emfBy.toFixed(3),
          s.emfBz.toFixed(3),
          s.accelRmsMs2.toFixed(4),
          s.gyroDegS.toFixed(3),
          s.headingDeg.toFixed(1),
          s.acousticDb.toFixed(2),
          s.acousticPeakHz.toFixed(0),
          s.anomalyIndex.toFixed(0),
          `"${s.triggeredChannels.join('|')}"`,
        ].join(',')
      );
    }
  } else {
    rows.push(
      'offset_sec,emf_delta_ut,acoustic_dbfs,accel_rms_ms2,gyro_deg_s,anomaly_index'
    );
    for (const p of session.summaryPoints) {
      rows.push(
        [
          p.offsetSec.toFixed(2),
          p.emfDeltaUt.toFixed(3),
          p.acousticDb.toFixed(2),
          p.accelRmsMs2.toFixed(4),
          p.gyroDegS.toFixed(3),
          p.anomalyIndex.toFixed(0),
        ].join(',')
      );
    }
  }

  const filename = `elliott-intelligence_${safeSlug(session.title)}_${session.id.slice(-6)}.csv`;
  triggerDownload(filename, rows.join('\n'), 'text/csv;charset=utf-8;');
}

export function exportSessionJSON(
  session: InvestigationSession,
  fieldNotes: SessionFieldNote[] = []
): void {
  const payload = {
    exporter: 'Elliott Intelligence — AetherField',
    exportedAtIso: new Date().toISOString(),
    session: {
      id: session.id,
      title: session.title,
      location: session.location,
      ownerCallsign: session.ownerCallsign,
      teamId: session.teamId ?? null,
      startedAtIso: session.startedAtIso,
      endedAtIso: session.endedAtIso,
      durationSec: session.durationSec,
      sampleRateHz: session.sampleRateHz,
      totalSamples: session.totalSamples,
      sensorMode: session.sensorMode,
      metrics: {
        anomalyCount: session.anomalyCount,
        peakEmfDeltaUt: session.peakEmfUt,
        peakAcousticDb: session.peakAcousticDb,
        peakAccelMs2: session.peakAccelMs2,
        peakGyroDegS: session.peakGyroDegS,
      },
      notesSummary: session.notesSummary ?? '',
      anomalies: session.anomalies,
      summaryPoints: session.summaryPoints,
      rawSamples: session.rawSamples ?? [],
    },
    teamFieldNotes: fieldNotes,
  };

  const filename = `elliott-intelligence_${safeSlug(session.title)}_${session.id.slice(-6)}.json`;
  triggerDownload(filename, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8;');
}

export function exportSessionMarkdownReport(
  session: InvestigationSession,
  fieldNotes: SessionFieldNote[] = []
): void {
  const lines: string[] = [
    `# Elliott Intelligence — Post-Investigation Telemetry Report`,
    ``,
    `## Session Metadata`,
    `- **Title**: ${session.title}`,
    `- **Location**: ${session.location}`,
    `- **Session ID**: \`${session.id}\``,
    `- **Investigator Callsign**: ${session.ownerCallsign}`,
    `- **Window**: ${session.startedAtIso} to ${session.endedAtIso} (${session.durationSec.toFixed(1)}s)`,
    `- **Acquisition Rate**: ${session.sampleRateHz} Hz (${session.totalSamples.toLocaleString()} samples)`,
    `- **Sensor Source Mode**: ${session.sensorMode}`,
    ``,
    `## Peak Environmental Readings`,
    `| Channel | Peak Reading | Unit |`,
    `| :--- | ---: | :--- |`,
    `| Electromagnetic Flux Delta | ${session.peakEmfUt.toFixed(2)} | µT |`,
    `| Acoustic Pressure | ${session.peakAcousticDb.toFixed(1)} | dBFS |`,
    `| Seismic Vibration (RMS) | ${session.peakAccelMs2.toFixed(3)} | m/s² |`,
    `| Angular Drift | ${session.peakGyroDegS.toFixed(2)} | °/s |`,
    `| Threshold Exceedance Events | ${session.anomalyCount} | events |`,
    ``,
    `## Recorded Threshold Events (${session.anomalies.length})`,
  ];

  if (session.anomalies.length === 0) {
    lines.push(`No sensor channels exceeded configured alert thresholds during this session.`);
  } else {
    lines.push(`| Offset | Channel | Severity | Measured | Threshold | Summary |`);
    lines.push(`| ---: | :--- | :--- | ---: | ---: | :--- |`);
    for (const a of session.anomalies) {
      lines.push(
        `| +${a.offsetSec.toFixed(1)}s | ${a.channel.toUpperCase()} | ${a.severity} | ${a.value.toFixed(2)} ${a.unit} | ${a.threshold.toFixed(2)} ${a.unit} | ${a.summary} |`
      );
    }
  }

  if (session.notesSummary) {
    lines.push(``, `## Investigator Summary`, session.notesSummary);
  }

  if (fieldNotes.length > 0) {
    lines.push(``, `## Team Timestamped Field Notes`);
    for (const n of fieldNotes) {
      lines.push(
        `- **+${n.offsetSeconds.toFixed(1)}s** [${n.category.toUpperCase()}] *${n.authorCallsign}*: ${n.message}`
      );
    }
  }

  lines.push(
    ``,
    `---`,
    `*Note: Device sensors measure physical electromagnetic, acoustic, and mechanical environmental fluctuations. Post-investigation review should correlate spikes against electrical wiring, structural movement, RF sources, and ambient acoustics.*`
  );

  const filename = `elliott-intelligence_report_${safeSlug(session.title)}_${session.id.slice(-6)}.md`;
  triggerDownload(filename, lines.join('\n'), 'text/markdown;charset=utf-8;');
}
