#!/usr/bin/env node
/**
 * Deterministic trapezoidal (Crank-Nicolson) transient solver for the exact
 * R-C + switching-ripple topology in power_reset_pass.cir / power_reset_fail.cir.
 *
 * Uses the same trapezoidal integration scheme as ngspice/LTspice so the
 * bundled CSVs stay 100% reproducible even when ngspice is not installed.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dt = 2e-6; // 2 us internal transient step for tight ripple resolution
const outputStride = 10; // export every 20 us (matches .tran 20u 8m)
const totalSteps = Math.round(8e-3 / dt);

function pwl(t, t0, t1, vFinal) {
  if (t <= t0) return 0;
  if (t >= t1) return vFinal;
  return (vFinal * (t - t0)) / (t1 - t0);
}

function sinDelayed(t, delay, amp, freqHz) {
  if (t <= delay) return 0;
  return amp * Math.sin(2 * Math.PI * freqHz * (t - delay));
}

function stepRcTrapezoidal(vPrev, vSrcPrev, vSrcCurr, rOhm, cFarad, h) {
  const alpha = h / (2 * rOhm * cFarad);
  return (vPrev * (1 - alpha) + alpha * (vSrcPrev + vSrcCurr)) / (1 + alpha);
}

export function simulateCircuit({ cRstFarad }) {
  let vIn = 0;
  let vDd = 0;
  let vRst = 0;
  let srcInPrev = 0;
  let srcDdPrev = 0;
  let srcRstPrev = 0;
  const rows = [];

  for (let step = 0; step <= totalSteps; step++) {
    const t = step * dt;
    const srcIn = pwl(t, 0.2e-3, 0.25e-3, 5.0) + sinDelayed(t, 0.25e-3, 0.02, 100e3);
    const srcDd = pwl(t, 0.8e-3, 0.85e-3, 1.8) + sinDelayed(t, 0.85e-3, 0.012, 200e3);
    const srcRst = pwl(t, 1.85e-3, 1.87e-3, 3.3);
    if (step > 0) {
      vIn = stepRcTrapezoidal(vIn, srcInPrev, srcIn, 10, 22e-6, dt);
      vDd = stepRcTrapezoidal(vDd, srcDdPrev, srcDd, 100, 4.7e-6, dt);
      vRst = stepRcTrapezoidal(vRst, srcRstPrev, srcRst, 100e3, cRstFarad, dt);
    }
    srcInPrev = srcIn;
    srcDdPrev = srcDd;
    srcRstPrev = srcRst;
    if (step % outputStride === 0) {
      rows.push({ t, vIn, vDd, vRst });
    }
  }
  return rows;
}

function toMultiChannelCsv(rows) {
  const lines = ['time,v(VIN_5V),v(VDD_1V8),v(RESET_N)'];
  for (const row of rows) {
    lines.push(`${row.t.toFixed(6)},${row.vIn.toFixed(5)},${row.vDd.toFixed(5)},${row.vRst.toFixed(5)}`);
  }
  return `${lines.join('\n')}\n`;
}

function toKeysightSingleChannelCsv(rows, field) {
  const lines = ['x-axis,1', 'second,Volt'];
  for (const row of rows) {
    lines.push(`${row.t.toFixed(6)},${row[field].toFixed(5)}`);
  }
  return `${lines.join('\n')}\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const passRows = simulateCircuit({ cRstFarad: 33e-9 });
  const failRows = simulateCircuit({ cRstFarad: 10e-9 });
  writeFileSync(join(here, 'pass.csv'), toMultiChannelCsv(passRows), 'utf8');
  writeFileSync(join(here, 'fail.csv'), toMultiChannelCsv(failRows), 'utf8');

  const splitDir = join(here, '..', 'split-channels');
  writeFileSync(join(splitDir, 'ch1-vin5v.csv'), toKeysightSingleChannelCsv(passRows, 'vIn'), 'utf8');
  writeFileSync(join(splitDir, 'ch2-vdd1v8.csv'), toKeysightSingleChannelCsv(passRows, 'vDd'), 'utf8');
  writeFileSync(join(splitDir, 'ch3-resetn.csv'), toKeysightSingleChannelCsv(passRows, 'vRst'), 'utf8');
  console.log(`Exported ${passRows.length} transient samples to spice-power-reset/ and split-channels/.`);
}
