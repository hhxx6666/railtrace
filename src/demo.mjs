import { CSV_PRESETS } from './config.mjs';

function rcRamp(tMs, startMs, targetV, tauMs, rippleV, freqKhz) {
  if (tMs <= startMs) return 0;
  const elapsed = tMs - startMs;
  const base = targetV * (1 - Math.exp(-elapsed / tauMs));
  const envelope = 1 - Math.exp(-elapsed / (tauMs * 0.4));
  const ripple = rippleV * envelope * Math.sin(2 * Math.PI * freqKhz * elapsed);
  return Math.max(0, base + ripple);
}

function generateSeries({ resetTauMs }) {
  const rows = [];
  for (let i = 0; i <= 160; i++) {
    const tMs = Number((i * 0.05).toFixed(4));
    const vin = rcRamp(tMs, 0.2, 5.0, 0.22, 0.02, 100);
    const vdd = rcRamp(tMs, 0.8, 1.8, 0.47, 0.012, 200);
    const reset = rcRamp(tMs, 1.85, 3.3, resetTauMs, 0.004, 200);
    rows.push({ tMs, vin, vdd, reset });
  }
  return rows;
}

function formatCsv(rows, preset) {
  const timeScale = preset ? 0.001 : 1;
  const lines = [];
  if (preset === 'tektronix-mdo') {
    lines.push('Model,MDO3024', 'Horizontal Units,s', 'Sample Interval,5e-05', 'Vertical Units,V');
    lines.push('TIME,VIN_5V,VDD_1V8,RESET_N');
  } else if (preset === 'keysight') {
    lines.push('x-axis,VIN_5V,VDD_1V8,RESET_N', 'second,Volt,Volt,Volt');
  } else if (preset === 'rigol') {
    lines.push('X,VIN_5V,VDD_1V8,RESET_N', 'Second,Volt,Volt,Volt');
  } else if (preset === 'saleae') {
    lines.push('Time [s],VIN_5V,VDD_1V8,RESET_N');
  } else {
    lines.push('Time (ms),VIN_5V,VDD_1V8,RESET_N');
  }
  for (const row of rows) {
    const t = preset ? (row.tMs * timeScale).toFixed(6) : row.tMs.toFixed(2);
    lines.push(`${t},${row.vin.toFixed(4)},${row.vdd.toFixed(4)},${row.reset.toFixed(4)}`);
  }
  return `${lines.join('\n')}\n`;
}

export function buildDemoConfig(preset) {
  if (preset !== undefined && !Object.hasOwn(CSV_PRESETS, preset)) {
    throw new Error(`--preset must be one of: ${Object.keys(CSV_PRESETS).join(', ')}`);
  }
  const csv = preset
    ? { preset, maxSampleGapMs: 0.5 }
    : { timeColumn: 'Time (ms)', timeUnit: 'ms', maxSampleGapMs: 0.5 };
  return `${JSON.stringify({
    csv,
    signals: [
      { id: 'VIN_5V', column: 'VIN_5V', thresholdV: 4.5, rearmThresholdV: 4.35, holdMs: 0.15 },
      { id: 'VDD_1V8', column: 'VDD_1V8', thresholdV: 1.62, rearmThresholdV: 1.54, holdMs: 0.15 },
      { id: 'RESET_N', column: 'RESET_N', thresholdV: 1.2, rearmThresholdV: 1.1, holdMs: 0.15 },
    ],
    rules: [
      { id: 'Power rail order', kind: 'order', from: 'VIN_5V', to: 'VDD_1V8' },
      { id: 'Reset release window', kind: 'delay', from: 'VDD_1V8', to: 'RESET_N', minMs: 1, maxMs: 3 },
    ],
  }, null, 2)}\n`;
}

export function buildDemoBundle(preset) {
  const configText = buildDemoConfig(preset);
  const passCsv = formatCsv(generateSeries({ resetTauMs: 3.3 }), preset);
  const failCsv = formatCsv(generateSeries({ resetTauMs: 1.0 }), preset);
  return { configText, passCsv, failCsv };
}
