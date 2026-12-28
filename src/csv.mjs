function* records(source, delimiter) {
  let line = 1;
  let startLine = 1;
  let fields = [];
  let value = '';
  let state = 'field';

  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const newline = char === '\n' || char === '\r';
    if (state === 'quoted') {
      if (char === '"' && source[i + 1] === '"') {
        value += '"';
        i++;
      } else if (char === '"') {
        state = 'closed';
      } else if (newline) {
        if (char === '\r' && source[i + 1] === '\n') i++;
        value += '\n';
        line++;
      } else {
        value += char;
      }
    } else if (char === delimiter || newline) {
      fields.push(value);
      value = '';
      state = 'field';
      if (newline) {
        yield { line: startLine, fields };
        if (char === '\r' && source[i + 1] === '\n') i++;
        fields = [];
        startLine = ++line;
      }
    } else if (char === '"' && state === 'field' && !value) {
      state = 'quoted';
    } else if (char === '"' || state === 'closed') {
      throw new Error(`CSV line ${line}: unexpected character in quoted field`);
    } else {
      value += char;
    }
  }
  if (state === 'quoted') throw new Error(`CSV line ${startLine}: unclosed quoted field`);
  if (fields.length || value || state === 'closed') yield { line: startLine, fields: [...fields, value] };
}

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function readNumber(value, line, column) {
  const clean = value.trim();
  const result = Number(clean);
  if (!decimal.test(clean) || !Number.isFinite(result)) {
    throw new Error(`CSV line ${line}: "${column}" must contain a finite decimal number`);
  }
  return result;
}

export function readCapture(source, config) {
  return parseCapture(source, config);
}

function parseCapture(source, config, sourceTimes) {
  const { timeColumn, timeFactor, delimiter, skipRows, skipDataRows } = config.csv;
  const rows = records(source.replace(/^\uFEFF/, ''), delimiter);
  for (let i = 0; i < skipRows && !rows.next().done; i++) {
    // Skip instrument metadata before the header.
  }
  let header = rows.next().value;
  while (header && header.fields.length === 1 && !header.fields[0].trim()) header = rows.next().value;
  if (!header) throw new Error('CSV header is missing');

  const columns = header.fields.map(value => value.trim());
  const findColumn = name => {
    const index = columns.indexOf(name);
    if (index < 0) throw new Error(`CSV header: missing column "${name}"`);
    if (columns.lastIndexOf(name) !== index) throw new Error(`CSV header: duplicate column "${name}"`);
    return index;
  };
  const timeIndex = findColumn(timeColumn);
  const signalColumns = config.signals.map(signal => findColumn(signal.column));
  const timeMs = [];
  const elapsedMs = [];
  const voltages = config.signals.map(() => []);
  let origin;
  let previous;
  let skip = skipDataRows;

  for (const { line, fields } of rows) {
    if (skip > 0) {
      skip--;
      continue;
    }
    if (fields.length === 1 && !fields[0].trim()) continue;
    if (fields.length !== columns.length) {
      throw new Error(`CSV line ${line}: expected ${columns.length} fields, found ${fields.length}`);
    }
    const time = readNumber(fields[timeIndex], line, timeColumn);
    const absolute = time * timeFactor;
    if (!Number.isFinite(absolute)) {
      throw new Error(`CSV line ${line}: "${timeColumn}" must contain a finite decimal number in milliseconds`);
    }
    origin ??= time;
    // Subtract in the source unit before converting, so scaling cannot hide adjacent samples.
    const sourceElapsed = time - origin;
    const elapsed = Number.isFinite(sourceElapsed) ? sourceElapsed * timeFactor : absolute - timeMs[0];
    if (elapsedMs.length && (time <= previous || elapsed <= elapsedMs.at(-1))) {
      throw new Error(`CSV line ${line}: time must increase strictly`);
    }
    sourceTimes?.push(time);
    previous = time;
    timeMs.push(absolute);
    elapsedMs.push(elapsed);
    signalColumns.forEach((column, index) => {
      voltages[index].push(readNumber(fields[column], line, columns[column]));
    });
  }

  if (timeMs.length < 2) throw new Error('CSV must contain at least two samples');
  if (!Number.isFinite(elapsedMs.at(-1))) throw new Error('CSV time span is too large');
  return { timeMs, elapsedMs, voltages };
}

function readSingleChannel(source, columnName, csvConfig) {
  const singleConfig = { csv: csvConfig, signals: [{ id: columnName, column: columnName }] };
  // Compare parsed values in the common input unit. A relative tolerance on
  // epoch timestamps can accept seconds of skew, and conversion can round
  // distinct source samples to the same millisecond value.
  const sourceTimes = [];
  const capture = parseCapture(source, singleConfig, sourceTimes);
  return { timeMs: capture.timeMs, elapsedMs: capture.elapsedMs, sourceTimes, values: capture.voltages[0] };
}

export function readMultiChannelCapture(channelSources, config) {
  const entries = channelSources instanceof Map ? channelSources : new Map(Object.entries(channelSources));
  const usedKeys = new Set();
  let reference = null;
  const voltages = config.signals.map(signal => {
    const hasColumn = entries.has(signal.column);
    const hasId = signal.id !== signal.column && entries.has(signal.id);
    if (hasColumn && hasId) {
      throw new Error(`ambiguous split CSV channels for signal "${signal.id}": specify either "${signal.column}" or "${signal.id}", not both`);
    }
    const matchedKey = hasColumn ? signal.column : hasId ? signal.id : null;
    if (matchedKey === null) {
      throw new Error(`missing split CSV channel for signal "${signal.id}" (column "${signal.column}")`);
    }
    usedKeys.add(matchedKey);
    const entry = entries.get(matchedKey);
    const source = typeof entry === 'string' ? entry : entry.source;
    const sourceColumn = typeof entry === 'string' ? signal.column : (entry.sourceColumn ?? signal.column);
    const parsed = readSingleChannel(source, sourceColumn, config.csv);
    if (!reference) {
      reference = parsed;
    } else if (reference.sourceTimes.length !== parsed.sourceTimes.length ||
      reference.sourceTimes.some((time, i) => time !== parsed.sourceTimes[i])) {
      throw new Error(`channel "${signal.id}" time base does not match the first channel`);
    }
    return parsed.values;
  });
  const unused = [...entries.keys()].filter(key => !usedKeys.has(key));
  if (unused.length) {
    throw new Error(`unknown or unused split CSV channel(s): ${unused.join(', ')}`);
  }
  return { timeMs: reference.timeMs, elapsedMs: reference.elapsedMs, voltages };
}
