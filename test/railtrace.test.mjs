import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { analyze, findEdge } from '../src/check.mjs';
import { CSV_PRESETS, readConfig } from '../src/config.mjs';
import { readCapture, readMultiChannelCapture } from '../src/csv.mjs';
import { renderReport } from '../src/report.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const cli = join(root, 'bin', 'railtrace.mjs');
const fixture = name => readFileSync(join(root, 'examples', name), 'utf8');
const config = readConfig(fixture('sequence.json'));
const edge = (time, volts, options = {}) => findEdge(time, volts, {
  edge: 'rising', thresholdV: 1, holdMs: 0, ...options,
});

test('interpolates rising and falling crossings with uneven samples', () => {
  assert.equal(edge([-2, 0, 5], [0, 0, 2]), 2.5);
  assert.equal(edge([0, 3, 7], [2, 2, 0], { edge: 'falling' }), 5);
  assert.equal(edge([0, 1], [-Number.MAX_VALUE, Number.MAX_VALUE], { thresholdV: 0 }), 0.5);
});

test('measures hold from the crossing and ignores a short glitch', () => {
  assert.equal(edge([0, 1, 2, 3, 4, 6], [0, 2, 0, 0, 2, 2], { holdMs: 1.25 }), 3.5);
  assert.equal(edge([0, 1, 2], [0, 2, 0], { holdMs: 1 }), 0.5);
  assert.equal(edge([0, 1, 2], [0, 2, 0], { holdMs: 1.01 }), null);
  assert.equal(edge([0, 1, 2], [0, 0, 2], { holdMs: 1 }), null);
});

test('requires an observed transition when the initial sample is active', () => {
  assert.equal(edge([0, 1, 2], [2, 2, 2]), null);
  assert.equal(edge([0, 1, 2], [1, 0, 2]), 1.5);
  assert.equal(edge([0, 1, 2], [0, 1, 1]), 1);
});

test('hysteresis preserves a hold through rising and falling threshold chatter', () => {
  const time = [0, 1, 2, 3, 4, 5];
  const rising = [0, 2, 0.875, 1.125, 0.875, 1.25];
  const falling = rising.map(value => 2 - value);
  assert.equal(edge(time, rising, { holdMs: 2.5 }), null);
  assert.equal(edge(time, falling, { edge: 'falling', holdMs: 2.5 }), null);
  assert.equal(edge(time, rising, { rearmThresholdV: 0.75, holdMs: 2.5 }), 0.5);
  assert.equal(edge(time, falling, { edge: 'falling', rearmThresholdV: 1.25, holdMs: 2.5 }), 0.5);
});

test('requires a re-arm sample and measures a hold to the interpolated re-arm crossing', () => {
  assert.equal(edge([0, 1, 2], [0.875, 1.25, 1.25], { rearmThresholdV: 0.75 }), null);
  assert.equal(edge([0, 1, 2, 3], [0.875, 1.25, 0.75, 1.25], { rearmThresholdV: 0.75 }), 2.5);
  const time = [0, 1, 3, 4, 5, 6, 7];
  const values = [0, 2, 0.5, 0, 2, 2, 2];
  assert.equal(edge(time, values, { rearmThresholdV: 0.75, holdMs: 2 }), 0.5);
  assert.equal(edge(time, values, { rearmThresholdV: 0.75, holdMs: 2.2 }), 4.5);
  // Touching the re-arm threshold ends the hold, even if the next sample rises again.
  assert.equal(edge([0, 1, 2, 3], [0, 2, 0.75, 2], { rearmThresholdV: 0.75, holdMs: 1.6 }), null);
});

test('validates the hysteresis threshold for each edge direction', () => {
  const settings = JSON.parse(fixture('sequence.json'));
  const signal = settings.signals[0];
  signal.rearmThresholdV = signal.thresholdV;
  assert.throws(() => readConfig(JSON.stringify(settings)), /rearmThresholdV must be strictly below/);
  signal.edge = 'falling';
  signal.rearmThresholdV = signal.thresholdV - 0.25;
  assert.throws(() => readConfig(JSON.stringify(settings)), /rearmThresholdV must be strictly above/);
  signal.rearmThresholdV = null;
  assert.throws(() => readConfig(JSON.stringify(settings)), /rearmThresholdV must be a finite number/);
  signal.rearmThresholdV = signal.thresholdV + 0.25;
  assert.equal(readConfig(JSON.stringify(settings)).signals[0].rearmThresholdV, 4.75);
});

test('handles metadata, units, quoted multiline columns, BOM, and time conversion', () => {
  const customized = readConfig(JSON.stringify({
    csv: { timeColumn: 'Time; usec', timeUnit: 'us', delimiter: ';', skipRows: 1, skipDataRows: 1 },
    signals: [
      { id: 'a', column: 'Rail "A"' },
      { id: 'b', column: 'B\nprobe' },
    ].map(signal => ({ ...signal, thresholdV: 1 })),
    rules: [{ id: 'order', kind: 'order', from: 'a', to: 'b' }],
  }));
  const input = '\uFEFFInstrument metadata\r\n"Time; usec";"Rail ""A""";"B\r\nprobe";other\r\nus;V;V;x\r\n-1e3;0;0;\r\n\r\n2.5E3;+2.;.5;data';
  assert.deepEqual(readCapture(input, customized), { timeMs: [-1, 2.5], elapsedMs: [0, 3.5], voltages: [[0, 2], [0, 0.5]] });
});

test('rejects damaged rows and ambiguous or unusable columns', () => {
  const header = 'Time (ms),VIN_5V,VDD_1V8,RESET_N\n';
  assert.throws(() => readCapture(header + '0,0,0,0\n0,1,1,1', config), /line 3: time must increase/);
  assert.throws(() => readCapture(header + '0,0,0,0\n1,1,,1', config), /line 3.*VDD_1V8.*finite/);
  assert.throws(() => readCapture(header + '0,0,0,0\n1,1,1', config), /line 3: expected 4 fields/);
  assert.throws(() => readCapture(header + '0,0,0,0\n1,1,"1', config), /line 3: unclosed/);
  assert.throws(() => readCapture(header.replace('VDD_1V8', 'VIN_5V'), config), /duplicate column/);
});

test('rejects unresolved rule signals and reversed delay bounds', () => {
  const unknown = JSON.parse(fixture('sequence.json'));
  unknown.rules[0].to = 'missing';
  assert.throws(() => readConfig(JSON.stringify(unknown)), /unknown signal/);
  const reversed = JSON.parse(fixture('sequence.json'));
  reversed.rules[1].maxMs = 0.8;
  assert.throws(() => readConfig(JSON.stringify(reversed)), /maxMs.*>= 1/);
});

test('checks strict order, both inclusive delay bounds, and missing edges', () => {
  const signal = id => ({ id, thresholdV: 1, edge: 'rising', holdMs: 0 });
  const settings = {
    signals: [signal('power'), signal('reset')],
    rules: [
      { id: 'order', kind: 'order', from: 'power', to: 'reset' },
      { id: 'delay', kind: 'delay', from: 'power', to: 'reset', minMs: 1, maxMs: 2 },
    ],
  };
  const timeMs = [0, 1, 2, 3, 4];
  const check = reset => analyze('test.csv', { timeMs, voltages: [[0, 2, 2, 2, 2], reset] }, settings).rules;
  assert.equal(check([0, 2, 2, 2, 2])[0].reason, 'out_of_order');
  assert.equal(check([0, 0, 2, 2, 2])[1].status, 'pass');
  assert.equal(check([0, 0, 0, 2, 2])[1].status, 'pass');
  assert.equal(check([0, 0, 0, 0, 2])[1].reason, 'too_late');
  assert.equal(check([0, 0, 0, 0, 2])[1].limitMs, 2.5);
  assert.deepEqual(check([0, 0, 0, 0, 0])[0].missing, ['reset']);
});

test('a 100 ms gap cannot establish a 5 ms hold or an earlier qualifying edge', () => {
  const settings = {
    csv: { maxSampleGapMs: 5 },
    signals: [
      { id: 'power', thresholdV: 1, edge: 'rising', holdMs: 5 },
      { id: 'reset', thresholdV: 1, edge: 'rising', holdMs: 0 },
    ],
    rules: [{ id: 'sequence', kind: 'order', from: 'reset', to: 'power' }],
  };
  const reference = analyze('gap.csv', { timeMs: [0, 1, 101], voltages: [[0, 2, 2], [0, 2, 2]] }, settings);
  assert.equal(reference.signals[0].eventMs, null);
  assert.equal(reference.signals[1].eventMs, 0.5);
  assert.equal(reference.rules[0].status, 'insufficient_evidence');
  assert.deepEqual(reference.rules[0].gap, { startMs: 1, endMs: 101, startOffsetMs: 1, endOffsetMs: 101, nextSample: 2 });
  assert.equal(reference.failures, 0);
  assert.equal(reference.insufficient, 1);

  const within = analyze('limit.csv', { timeMs: [0, 1, 6, 106], voltages: [[0, 1, 2, 2], [0, 2, 2, 2]] }, settings);
  assert.equal(within.signals[0].eventMs, 1);
  assert.equal(within.rules[0].status, 'pass');

  const earlyGap = analyze('hidden.csv', { timeMs: [0, 100, 101, 105, 106], voltages: [
    [0, 0, 2, 2, 2], [0, 0, 2, 2, 2],
  ] }, settings);
  assert.equal(earlyGap.signals[0].eventMs, null);
  assert.equal(earlyGap.rules[0].reason, 'sample_gap');
  settings.signals[0].rearmThresholdV = 0.75;
  const hysteresis = analyze('noisy-gap.csv', { timeMs: [0, 1, 101], voltages: [
    [0, 2, 0.875], [0, 2, 2],
  ] }, settings);
  assert.equal(hysteresis.signals[0].eventMs, null);
  assert.equal(hysteresis.rules[0].status, 'insufficient_evidence');
  const invalid = JSON.parse(fixture('sequence.json'));
  invalid.csv.maxSampleGapMs = 0;
  assert.throws(() => readConfig(JSON.stringify(invalid)), /maxSampleGapMs.*> 0/);
});

test('matches the expected timing of the measured Tektronix rises and falls', () => {
  for (const [name, expectedNs] of [['rising', [0.0625, 5.7]], ['falling', [-3.2, 4.3]]]) {
    const settings = readConfig(fixture(`scope-mdo3024/${name}.json`));
    const capture = readCapture(fixture(`scope-mdo3024/${name}.csv`), settings);
    const result = analyze(`${name}.csv`, capture, settings);
    assert.equal(result.samples, 97);
    assert.deepEqual(result.sampleGaps, []);
    assert.equal(result.rules[0].status, 'pass');
    const toNs = ms => Number((ms * 1e6).toFixed(6));
    assert.deepEqual(result.signals.map(signal => toNs(signal.eventMs)), expectedNs);
    assert.equal(toNs(result.rules[0].deltaMs), toNs((expectedNs[1] - expectedNs[0]) / 1e6));

    const html = renderReport([{ result, capture }]);
    const data = /<script id="runs" type="application\/json">(.*?)<\/script>/s.exec(html)[1];
    assert.equal(JSON.parse(data)[0].signals[1].rearmThresholdV, settings.signals[1].rearmThresholdV);
    assert.match(html, /Re-arm threshold/);
    delete settings.signals[1].rearmThresholdV;
    const single = analyze(`${name}.csv`, capture, settings);
    assert.equal(single.rules[0].reason, 'missing_edge');
  }
});

test('large CSV time origins preserve ordering, inclusive delay, holds, and sample gaps', () => {
  const step = 2 ** -12;
  const settings = readConfig(JSON.stringify({
    csv: { timeColumn: 't', timeUnit: 'ms', maxSampleGapMs: 2 * step },
    signals: ['first', 'second', 'late'].map(id => ({ id, column: id, thresholdV: 1, holdMs: 3 * step })),
    rules: [
      { id: 'order', kind: 'order', from: 'first', to: 'second' },
      { id: 'delay', kind: 'delay', from: 'first', to: 'second', minMs: 2 * step, maxMs: 2 * step },
      { id: 'too early', kind: 'delay', from: 'first', to: 'second', minMs: 3 * step },
      { id: 'unconfirmed hold', kind: 'order', from: 'second', to: 'late' },
    ],
  }));

  const offsets = [0, 2, 4, 6, 8, 10, 16, 18].map(value => value * step);
  const reference = 1760000000000;
  const runs = [0, reference].map(origin => {
    const rows = offsets.map((offset, i) =>
      [origin + offset, i >= 1 ? 2 : 0, i >= 2 ? 2 : 0, i >= 5 ? 2 : 0].join(','));
    const capture = readCapture(['t,first,second,late', ...rows].join('\n'), settings);
    const result = analyze('capture.csv', capture, settings);
    assert.deepEqual(capture.elapsedMs, offsets);
    assert.equal(result.timeOriginMs, origin);
    assert.equal(result.startMs, origin);
    assert.equal(result.endMs, origin + offsets.at(-1));
    assert.equal(result.durationMs, offsets.at(-1));
    assert.deepEqual(result.signals.map(signal => signal.eventOffsetMs), [step, 3 * step, null]);
    assert.deepEqual(result.signals.map(signal => signal.eventMs), [origin + step, origin + 3 * step, null]);
    assert.deepEqual(result.rules.map(rule => [rule.status, rule.reason, rule.deltaMs]), [
      ['pass', null, 2 * step],
      ['pass', null, 2 * step],
      ['fail', 'too_early', 2 * step],
      ['insufficient_evidence', 'sample_gap', null],
    ]);
    assert.equal(result.rules[2].limitOffsetMs, 4 * step);
    assert.equal(result.rules[2].limitMs, origin + 4 * step);
    assert.deepEqual(result.sampleGaps, [{
      startMs: origin + 10 * step, endMs: origin + 16 * step,
      startOffsetMs: 10 * step, endOffsetMs: 16 * step, nextSample: 6,
    }]);
    return { capture, result };
  });

  const html = renderReport(runs);
  const data = JSON.parse(/<script id="runs" type="application\/json">(.*?)<\/script>/s.exec(html)[1]);
  assert.equal(data[1].timeOriginMs, reference);
  assert.deepEqual(data[1].elapsedMs, offsets);
  assert.match(html, /Time relative to first sample/);
});

test('converts relative source timestamps even when scaling the absolute values collapses an interval', () => {
  const settings = readConfig(JSON.stringify({
    csv: { timeColumn: 't', timeUnit: 's' },
    signals: ['a', 'b'].map(id => ({ id, column: id, thresholdV: 1 })),
    rules: [{ id: 'order', kind: 'order', from: 'a', to: 'b' }],
  }));
  // The first two adjacent binary64 seconds round to the same value when converted to absolute milliseconds.
  const origin = 1800000000.000005;
  const intervalS = 2 ** -22;
  assert.equal(origin * 1000, (origin + intervalS) * 1000);
  const rows = [
    [origin, 0, 0], [origin + intervalS, 2, 0], [origin + 2 * intervalS, 2, 2],
  ].map(row => row.join(','));
  const capture = readCapture(['t,a,b', ...rows].join('\n'), settings);
  const result = analyze('capture.csv', capture, settings);
  assert.equal(result.rules[0].deltaMs, intervalS * 1000);
  assert.equal(result.rules[0].status, 'pass');
});

test('checks both rising Tektronix captures with one illustrative threshold-delay rule', () => {
  const settings = readConfig(fixture('scope-mdo3024/rising.json'));
  const reports = ['rising.csv', 'rising-candidate.csv'].map(file =>
    analyze(file, readCapture(fixture(`scope-mdo3024/${file}`), settings), settings));
  const toNs = ms => Number((ms * 1e6).toFixed(7));
  assert.deepEqual(reports.map(report => report.samples), [97, 97]);
  assert.ok(reports.every(report => report.sampleGaps.length === 0));
  assert.deepEqual(reports.map(report => {
    const [rule] = report.rules;
    return [rule.status, rule.reason, toNs(rule.deltaMs)];
  }), [['pass', null, 5.6375], ['fail', 'too_early', 4.2666667]]);
});

test('serializes executable-looking labels only as report data', () => {
  const capture = readCapture(fixture('fail.csv'), config);
  const name = '</script><script>alert(1)</script>';
  const result = analyze(name, capture, config);
  const html = renderReport([{ result, capture }]);
  const data = /<script id="runs" type="application\/json">(.*?)<\/script>/s.exec(html)[1];
  assert.ok(!data.includes('<'));
  assert.equal(JSON.parse(data)[0].file, name);
});

test('CLI emits reports for failed rules, with distinct exit codes for pass and invalid input', () => {
  const temporary = join(root, '.test-output');
  mkdirSync(temporary, { recursive: true });
  const output = mkdtempSync(join(temporary, 'run-'));
  const run = (...args) => spawnSync(process.execPath, [cli, '--config', 'examples/sequence.json', ...args], {
    cwd: root, encoding: 'utf8',
  });
  try {
    const html = join(output, 'wave.html');
    const json = join(output, 'results.json');
    const success = run('examples/pass.csv');
    assert.equal(success.status, 0, success.stderr);
    const mixed = run('--html', html, '--json', json, 'examples/pass.csv', 'examples/fail.csv');
    assert.equal(mixed.status, 1, mixed.stderr);
    assert.match(mixed.stdout, /PASS pass.csv.*\nFAIL fail.csv/);
    const results = JSON.parse(readFileSync(json, 'utf8'));
    assert.equal(results.schemaVersion, 1);
    assert.equal(results.passed, false);
    assert.equal(results.captures[0].failures, 0);
    assert.deepEqual(results.captures[1].rules.map(rule => rule.reason), ['out_of_order', 'too_early']);
    assert.match(readFileSync(html, 'utf8'), /Timing limit/);

    const gapConfig = join(output, 'gap-config.json');
    const gapCapture = join(output, 'gap.csv');
    const settings = JSON.parse(fixture('sequence.json'));
    settings.csv.maxSampleGapMs = 5;
    settings.signals[1].holdMs = 5;
    writeFileSync(gapConfig, JSON.stringify(settings));
    writeFileSync(gapCapture, 'Time (ms),VIN_5V,VDD_1V8,RESET_N\n0,0,0,0\n1,5,1.8,0\n101,5,1.8,3.3\n');
    const gap = spawnSync(process.execPath, [cli, '--config', gapConfig, '--json', json, '--html', html, gapCapture],
      { cwd: root, encoding: 'utf8' });
    assert.equal(gap.status, 1, gap.stderr);
    assert.match(gap.stdout, /INSUFFICIENT EVIDENCE gap.csv/);
    assert.equal(JSON.parse(readFileSync(json, 'utf8')).captures[0].insufficient, 2);
    assert.match(readFileSync(html, 'utf8'), /Insufficient evidence.*sample gap 1 ms to 101 ms/);

    const invalid = join(output, 'broken.csv');
    const noReport = join(output, 'invalid.html');
    writeFileSync(invalid, 'wrong columns');
    const broken = run('--html', noReport, invalid);
    assert.equal(broken.status, 2);
    assert.match(broken.stderr, /broken.csv.*missing column/);
    assert.equal(existsSync(noReport), false);
    const conflict = run('--json', 'examples/pass.csv', 'examples/pass.csv');
    assert.equal(conflict.status, 2);
    assert.match(conflict.stderr, /output path must differ/);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});

test('supports hardware instrument CSV presets with field overrides', () => {
  assert.deepEqual(Object.keys(CSV_PRESETS).sort(), ['keysight', 'rigol', 'saleae', 'tektronix-mdo']);
  const keysightConfig = readConfig(JSON.stringify({
    csv: { preset: 'keysight' },
    signals: [
      { id: 'v5', column: '1', thresholdV: 4.5 },
      { id: 'v18', column: '2', thresholdV: 1.62 },
    ],
    rules: [{ id: 'order', kind: 'order', from: 'v5', to: 'v18' }],
  }));
  const keysightCsv = 'x-axis,1,2\nsecond,Volt,Volt\n0.000,0,0\n0.001,5.0,0.0\n0.002,5.0,1.8\n';
  const ksCapture = readCapture(keysightCsv, keysightConfig);
  assert.deepEqual(ksCapture.elapsedMs, [0, 1, 2]);
  assert.equal(analyze('ks.csv', ksCapture, keysightConfig).failures, 0);

  const rigolConfig = readConfig(JSON.stringify({
    csv: { preset: 'rigol', timeUnit: 'ms' },
    signals: [
      { id: 'a', column: 'CH1', thresholdV: 2.5 },
      { id: 'b', column: 'CH2', thresholdV: 1.5 },
    ],
    rules: [{ id: 'order', kind: 'order', from: 'a', to: 'b' }],
  }));
  const rigolCsv = 'X,CH1,CH2\nMillisecond,Volt,Volt\n0,0,0\n1,3.3,0\n2,3.3,1.8\n';
  assert.equal(analyze('rigol.csv', readCapture(rigolCsv, rigolConfig), rigolConfig).failures, 0);

  const saleaeConfig = readConfig(JSON.stringify({
    csv: { preset: 'saleae' },
    signals: [
      { id: 'en', column: 'Channel 0', thresholdV: 0.5 },
      { id: 'pg', column: 'Channel 1', thresholdV: 0.5 },
    ],
    rules: [{ id: 'delay', kind: 'delay', from: 'en', to: 'pg', minMs: 1 }],
  }));
  const saleaeCsv = 'Time [s],Channel 0,Channel 1\n0.000,0,0\n0.001,1,0\n0.003,1,1\n';
  assert.equal(analyze('saleae.csv', readCapture(saleaeCsv, saleaeConfig), saleaeConfig).failures, 0);

  assert.throws(() => readConfig(JSON.stringify({
    csv: { preset: 'unknown-scope' },
    signals: [{ id: 'a', column: 'CH1', thresholdV: 1 }, { id: 'b', column: 'CH2', thresholdV: 1 }],
    rules: [{ id: 'order', kind: 'order', from: 'a', to: 'b' }],
  })), /csv\.preset must be one of/);
});

test('merges split per-channel CSV files on a shared time base via library and CLI', () => {
  const times = [0, 0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.75, 3.0];
  const makeChannel = fn => 'Time (ms),CH1\n' + times.map(t => `${t},${fn(t)}`).join('\n') + '\n';
  const ch1 = makeChannel(t => (t >= 0.5 ? 5.0 : 0.0));
  const ch2 = makeChannel(t => (t >= 1.0 ? 1.8 : 0.0));
  const ch3 = makeChannel(t => (t >= 2.5 ? 3.3 : 0.0));
  const merged = readMultiChannelCapture({
    VIN_5V: { source: ch1, sourceColumn: 'CH1' },
    VDD_1V8: { source: ch2, sourceColumn: 'CH1' },
    RESET_N: { source: ch3, sourceColumn: 'CH1' },
  }, config);
  const analyzed = analyze('split-run', merged, config);
  assert.equal(analyzed.failures, 0);
  assert.equal(analyzed.insufficient, 0);

  const mismatched = 'Time (ms),CH1\n0,0\n0.3,0.0\n0.5,1.8\n';
  assert.throws(() => readMultiChannelCapture({
    VIN_5V: { source: ch1, sourceColumn: 'CH1' },
    VDD_1V8: { source: mismatched, sourceColumn: 'CH1' },
    RESET_N: { source: ch3, sourceColumn: 'CH1' },
  }, config), /time base does not match/);

  const output = mkdtempSync(join(root, '.test-split-'));
  try {
    const f1 = join(output, 'ch1.csv');
    const f2 = join(output, 'ch2.csv');
    const f3 = join(output, 'ch3.csv');
    const jsonOut = join(output, 'merged.json');
    writeFileSync(f1, ch1);
    writeFileSync(f2, ch2);
    writeFileSync(f3, ch3);
    const res = spawnSync(process.execPath, [
      cli, '--config', 'examples/sequence.json',
      '--channel', `VIN_5V:CH1=${f1}`,
      '--channel', `VDD_1V8:CH1=${f2}`,
      '--channel', `RESET_N:CH1=${f3}`,
      '--capture-name', 'bench-split',
      '--json', jsonOut,
    ], { cwd: root, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /PASS bench-split/);
    assert.equal(JSON.parse(readFileSync(jsonOut, 'utf8')).passed, true);

    const extra = spawnSync(process.execPath, [
      cli, '--config', 'examples/sequence.json',
      '--channel', `VIN_5V:CH1=${f1}`,
      '--channel', `VDD_1V8:CH1=${f2}`,
      '--channel', `RESET_N:CH1=${f3}`,
      '--channel', `TYPO_RAIL:CH1=${f1}`,
    ], { cwd: root, encoding: 'utf8' });
    assert.equal(extra.status, 2);
    assert.match(extra.stderr, /unknown or unused split CSV channel\(s\): TYPO_RAIL/);

    const aliasedConfig = readConfig(JSON.stringify({
      csv: { timeColumn: 'Time (ms)', timeUnit: 'ms' },
      signals: [
        { id: 'rail_in', column: 'VIN_5V', thresholdV: 4.5 },
        { id: 'rail_out', column: 'VDD_1V8', thresholdV: 1.62 },
      ],
      rules: [{ id: 'order', kind: 'order', from: 'rail_in', to: 'rail_out' }],
    }));
    assert.throws(() => readMultiChannelCapture({
      rail_in: { source: ch1, sourceColumn: 'CH1' },
      VIN_5V: { source: ch1, sourceColumn: 'CH1' },
      rail_out: { source: ch2, sourceColumn: 'CH1' },
    }, aliasedConfig), /ambiguous split CSV channels for signal "rail_in"/);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});

test('built-in demo and init subcommands work standalone with optional presets', () => {
  const output = mkdtempSync(join(root, '.test-demo-'));
  try {
    const demoDir = join(output, 'demo-run');
    const demo = spawnSync(process.execPath, [cli, 'demo', '--out', demoDir], { cwd: output, encoding: 'utf8' });
    assert.equal(demo.status, 0, demo.stderr);
    assert.match(demo.stdout, /PASS pass\.csv.*\nFAIL fail\.csv/);
    assert.ok(existsSync(join(demoDir, 'report.html')));
    const report = JSON.parse(readFileSync(join(demoDir, 'report.json'), 'utf8'));
    assert.equal(report.passed, false);
    assert.equal(report.captures[0].failures, 0);
    assert.equal(report.captures[1].rules[1].reason, 'too_early');

    const initDir = join(output, 'starter');
    const init = spawnSync(process.execPath, [cli, 'init', initDir, '--preset', 'rigol'], { cwd: output, encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    const starterCfg = JSON.parse(readFileSync(join(initDir, 'sequence.json'), 'utf8'));
    assert.equal(starterCfg.csv.preset, 'rigol');

    const blocked = spawnSync(process.execPath, [cli, 'init', initDir], { cwd: output, encoding: 'utf8' });
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /refusing to overwrite/);

    const forced = spawnSync(process.execPath, [cli, 'init', initDir, '--preset', 'keysight', '--force'], { cwd: output, encoding: 'utf8' });
    assert.equal(forced.status, 0, forced.stderr);
    const runStarter = spawnSync(process.execPath, [
      cli, '--config', join(initDir, 'sequence.json'),
      join(initDir, 'pass.csv'), join(initDir, 'fail.csv'),
    ], { cwd: output, encoding: 'utf8' });
    assert.equal(runStarter.status, 1, runStarter.stderr);
    assert.match(runStarter.stdout, /PASS pass\.csv.*\nFAIL fail\.csv/);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});

test('supports CLI --preset override, Keysight split-channel example, and SPICE RC reset example', () => {
  const splitPreset = spawnSync(process.execPath, [
    cli, '--config', 'examples/split-channels/generic-rules.json', '--preset', 'keysight',
    '--channel', 'VIN_5V:1=examples/split-channels/ch1-vin5v.csv',
    '--channel', 'VDD_1V8:1=examples/split-channels/ch2-vdd1v8.csv',
    '--channel', 'RESET_N:1=examples/split-channels/ch3-resetn.csv',
    '--capture-name', 'keysight-cli-preset',
  ], { cwd: root, encoding: 'utf8' });
  assert.equal(splitPreset.status, 0, splitPreset.stderr);
  assert.match(splitPreset.stdout, /PASS keysight-cli-preset · 2\/2 rules passed/);

  const badPreset = spawnSync(process.execPath, [
    cli, '--config', 'examples/split-channels/generic-rules.json', '--preset', 'invalid-scope',
    'examples/pass.csv',
  ], { cwd: root, encoding: 'utf8' });
  assert.equal(badPreset.status, 2);
  assert.match(badPreset.stderr, /--preset must be one of/);

  const spice = spawnSync(process.execPath, [
    cli, '--config', 'examples/spice-power-reset/sequence.json',
    'examples/spice-power-reset/pass.csv', 'examples/spice-power-reset/fail.csv',
  ], { cwd: root, encoding: 'utf8' });
  assert.equal(spice.status, 1, spice.stderr);
  assert.match(spice.stdout, /PASS pass\.csv · 2\/2 rules passed\nFAIL fail\.csv · 1\/2 rules passed/);
  assert.match(spice.stdout, /Reset release window:.*below 1 ms/);
});

test('split files must agree on every source timestamp even at Unix epoch scale', () => {
  const origin = 1760000000000;
  const channel = times => ({ sourceColumn: 'v', source: 'Time (ms),v\n' + times.map(t => [t, 0].join(',')).join('\n') });
  const base = [origin, origin + 1, origin + 2];
  const merge = times => readMultiChannelCapture({
    VIN_5V: channel(base), VDD_1V8: channel(times), RESET_N: channel(base),
  }, config);
  assert.deepEqual(merge(base.map(t => t.toExponential())).elapsedMs, [0, 1, 2]);
  assert.throws(() => merge(base.map(t => t + 1000)), /time base does not match/);
  assert.throws(() => merge([origin, origin + 1.25, origin + 2]), /time base does not match/);
});

test('split time validation runs before rounding seconds to absolute milliseconds', () => {
  const t = 1800000000.000005;
  const step = 2 ** -22;
  assert.equal(t * 1000, (t + step) * 1000);
  const channel = start => ({ sourceColumn: 'v', source: ['Time (ms),v', [start, 0], [t + 2 * step, 1]].join('\n') });
  assert.throws(() => readMultiChannelCapture({
    VIN_5V: channel(t), VDD_1V8: channel(t + step), RESET_N: channel(t),
  }, { ...config, csv: { ...config.csv, timeFactor: 1000 } }), /time base does not match/);
});
