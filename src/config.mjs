const timeFactors = new Map([['s', 1000], ['ms', 1], ['us', 0.001], ['ns', 0.000001]]);
const delimiters = new Set([',', ';', '\t']);

export const CSV_PRESETS = Object.freeze({
  'tektronix-mdo': Object.freeze({ timeColumn: 'TIME', timeUnit: 's', delimiter: ',', skipRows: 4, skipDataRows: 0 }),
  keysight: Object.freeze({ timeColumn: 'x-axis', timeUnit: 's', delimiter: ',', skipRows: 0, skipDataRows: 1 }),
  rigol: Object.freeze({ timeColumn: 'X', timeUnit: 's', delimiter: ',', skipRows: 0, skipDataRows: 1 }),
  saleae: Object.freeze({ timeColumn: 'Time [s]', timeUnit: 's', delimiter: ',', skipRows: 0, skipDataRows: 0 }),
});

function object(value, fields, path) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${path} must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!fields.includes(key)) throw new Error(`Unknown field ${path}.${key}`);
  }
  return value;
}

function name(value, path) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${path} must be a nonempty string`);
  return value.trim();
}

function number(value, path, minimum = -Infinity) {
  if (!Number.isFinite(value) || value < minimum) {
    const range = minimum === -Infinity ? '' : ` >= ${minimum}`;
    throw new Error(`${path} must be a finite number${range}`);
  }
  return value;
}

function count(value, path) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${path} must be a nonnegative integer`);
  return value;
}

function list(value, path) {
  if (!Array.isArray(value) || value.length === 0) throw new Error(`${path} must be a nonempty array`);
  return value;
}

export function readConfig(source, { presetOverride } = {}) {
  const config = object(JSON.parse(source.replace(/^\uFEFF/, '')), ['csv', 'signals', 'rules'], 'config');
  const csv = object(config.csv, ['preset', 'timeColumn', 'timeUnit', 'delimiter', 'skipRows', 'skipDataRows', 'maxSampleGapMs'], 'csv');
  let presetDefaults = {};
  const activePreset = presetOverride ?? csv.preset;
  if (presetOverride !== undefined) {
    if (typeof presetOverride !== 'string' || !Object.hasOwn(CSV_PRESETS, presetOverride)) {
      throw new Error(`--preset must be one of: ${Object.keys(CSV_PRESETS).join(', ')}`);
    }
    presetDefaults = CSV_PRESETS[presetOverride];
  } else if (csv.preset !== undefined) {
    if (typeof csv.preset !== 'string' || !Object.hasOwn(CSV_PRESETS, csv.preset)) {
      throw new Error(`csv.preset must be one of: ${Object.keys(CSV_PRESETS).join(', ')}`);
    }
    presetDefaults = CSV_PRESETS[csv.preset];
  }
  const timeColumn = presetOverride !== undefined ? presetDefaults.timeColumn : (csv.timeColumn ?? presetDefaults.timeColumn);
  const timeUnit = presetOverride !== undefined ? presetDefaults.timeUnit : (csv.timeUnit ?? presetDefaults.timeUnit);
  const delimiter = presetOverride !== undefined ? presetDefaults.delimiter : (csv.delimiter ?? presetDefaults.delimiter ?? ',');
  const skipRows = presetOverride !== undefined ? presetDefaults.skipRows : (csv.skipRows ?? presetDefaults.skipRows ?? 0);
  const skipDataRows = presetOverride !== undefined ? presetDefaults.skipDataRows : (csv.skipDataRows ?? presetDefaults.skipDataRows ?? 0);
  const { maxSampleGapMs } = csv;
  if (!timeFactors.has(timeUnit)) throw new Error('csv.timeUnit must be s, ms, us, or ns');
  if (!delimiters.has(delimiter)) throw new Error('csv.delimiter must be a comma, semicolon, or tab');
  if (maxSampleGapMs !== undefined && (!Number.isFinite(maxSampleGapMs) || maxSampleGapMs <= 0)) {
    throw new Error('csv.maxSampleGapMs must be a finite number > 0');
  }

  const signalIds = new Set();
  const signals = list(config.signals, 'signals').map((item, i) => {
    const path = `signals[${i}]`;
    const { id, column, edge = 'rising', thresholdV, rearmThresholdV, holdMs = 0 } =
      object(item, ['id', 'column', 'edge', 'thresholdV', 'rearmThresholdV', 'holdMs'], path);
    const signalId = name(id, `${path}.id`);
    if (signalIds.has(signalId)) throw new Error(`Duplicate signal id "${signalId}"`);
    signalIds.add(signalId);
    if (edge !== 'rising' && edge !== 'falling') throw new Error(`${path}.edge must be rising or falling`);
    const signal = {
      id: signalId,
      column: name(column, `${path}.column`),
      edge,
      thresholdV: number(thresholdV, `${path}.thresholdV`),
      holdMs: number(holdMs, `${path}.holdMs`, 0),
    };
    if (rearmThresholdV !== undefined) {
      signal.rearmThresholdV = number(rearmThresholdV, `${path}.rearmThresholdV`);
      if (edge === 'rising' ? rearmThresholdV >= thresholdV : rearmThresholdV <= thresholdV) {
        const side = edge === 'rising' ? 'below' : 'above';
        throw new Error(`${path}.rearmThresholdV must be strictly ${side} thresholdV for a ${edge} edge`);
      }
    }
    return signal;
  });

  const ruleIds = new Set();
  const rules = list(config.rules, 'rules').map((item, i) => {
    const path = `rules[${i}]`;
    const { id, kind, from, to, minMs, maxMs } =
      object(item, ['id', 'kind', 'from', 'to', 'minMs', 'maxMs'], path);
    const rule = { id: name(id, `${path}.id`), kind, from: name(from, `${path}.from`), to: name(to, `${path}.to`) };
    if (ruleIds.has(rule.id)) throw new Error(`Duplicate rule id "${rule.id}"`);
    ruleIds.add(rule.id);
    for (const endpoint of [rule.from, rule.to]) {
      if (!signalIds.has(endpoint)) throw new Error(`${path} references unknown signal "${endpoint}"`);
    }
    if (rule.from === rule.to) throw new Error(`${path} requires two different signals`);
    if (kind === 'order' && minMs === undefined && maxMs === undefined) return rule;
    if (kind !== 'delay') throw new Error(`${path} must be an order rule or a delay rule. Bounds belong to delay rules`);
    rule.minMs = number(minMs, `${path}.minMs`, 0);
    if (maxMs !== undefined) rule.maxMs = number(maxMs, `${path}.maxMs`, rule.minMs);
    return rule;
  });

  return {
    csv: {
      ...(activePreset === undefined ? {} : { preset: activePreset }),
      timeColumn: name(timeColumn, 'csv.timeColumn'),
      timeFactor: timeFactors.get(timeUnit),
      delimiter,
      skipRows: count(skipRows, 'csv.skipRows'),
      skipDataRows: count(skipDataRows, 'csv.skipDataRows'),
      ...(maxSampleGapMs === undefined ? {} : { maxSampleGapMs }),
    },
    signals,
    rules,
  };
}
