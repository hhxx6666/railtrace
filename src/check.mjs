function timeTolerance(a, b) {
  return Number.EPSILON * 4 * Math.max(Math.abs(a), Math.abs(b));
}

function crossingTime(t0, t1, v0, v1, threshold) {
  const span = v1 - v0;
  const fraction = Number.isFinite(span)
    ? (threshold - v0) / span
    : (threshold / 2 - v0 / 2) / (v1 / 2 - v0 / 2);
  return t0 + (t1 - t0) * fraction;
}

function findEdgeOffset(timeMs, values, { edge, thresholdV, rearmThresholdV, holdMs }, evidenceEnd = timeMs.length) {
  const rising = edge === 'rising';
  const activates = rising ? value => value >= thresholdV : value => value <= thresholdV;
  const rearms = rearmThresholdV === undefined
    ? value => !activates(value)
    : rising ? value => value <= rearmThresholdV : value => value >= rearmThresholdV;
  let started = null;
  // A capture beginning inside the hysteresis band needs to show the inactive level first.
  let previousActive = !rearms(values[0]);
  for (let i = 1; i < evidenceEnd; i++) {
    const currentActive = previousActive ? !rearms(values[i]) : activates(values[i]);
    if (currentActive !== previousActive) {
      const limitV = currentActive ? thresholdV : rearmThresholdV ?? thresholdV;
      const crossing = crossingTime(timeMs[i - 1], timeMs[i], values[i - 1], values[i], limitV);
      if (currentActive) {
        started = crossing;
      } else {
        if (started !== null && crossing - started + timeTolerance(started, crossing) >= holdMs) return started;
        started = null;
      }
    }
    if (started !== null && timeMs[i] - started + timeTolerance(started, timeMs[i]) >= holdMs) return started;
    previousActive = currentActive;
  }
  return null;
}

export function findEdge(timeMs, values, signal, evidenceEnd) {
  const origin = timeMs[0];
  const elapsedMs = origin === 0 ? timeMs : timeMs.map(time => time - origin);
  const offset = findEdgeOffset(elapsedMs, values, signal, evidenceEnd);
  return offset === null ? null : origin + offset;
}

function checkRule(rule, edges, timeOriginMs) {
  const from = edges.get(rule.from);
  const to = edges.get(rule.to);
  const fromMs = from.eventMs;
  const toMs = to.eventMs;
  const fromOffsetMs = from.eventOffsetMs;
  const toOffsetMs = to.eventOffsetMs;
  const result = { ...rule, fromMs, toMs, fromOffsetMs, toOffsetMs, deltaMs: null, status: 'fail' };
  if (from.evidenceGap || to.evidenceGap) {
    return {
      ...result,
      status: 'insufficient_evidence',
      reason: 'sample_gap',
      gap: from.evidenceGap ?? to.evidenceGap,
      unconfirmed: [from, to].filter(signal => signal.evidenceGap).map(signal => signal.id),
    };
  }
  if (fromMs === null || toMs === null) {
    return {
      ...result,
      reason: 'missing_edge',
      missing: [from, to].filter(signal => signal.eventMs === null).map(signal => signal.id),
    };
  }

  const deltaMs = toOffsetMs - fromOffsetMs;
  const tolerance = timeTolerance(fromOffsetMs, toOffsetMs);
  if (rule.kind === 'order' && deltaMs <= tolerance) return { ...result, deltaMs, reason: 'out_of_order' };
  if (rule.kind === 'delay' && deltaMs < rule.minMs - tolerance) {
    const limitOffsetMs = fromOffsetMs + rule.minMs;
    return { ...result, deltaMs, reason: 'too_early', limitMs: timeOriginMs + limitOffsetMs, limitOffsetMs };
  }
  if (rule.kind === 'delay' && rule.maxMs !== undefined && deltaMs > rule.maxMs + tolerance) {
    const limitOffsetMs = fromOffsetMs + rule.maxMs;
    return { ...result, deltaMs, reason: 'too_late', limitMs: timeOriginMs + limitOffsetMs, limitOffsetMs };
  }
  return { ...result, deltaMs, status: 'pass', reason: null };
}

export function analyze(file, capture, config) {
  const { timeMs, voltages } = capture;
  const timeOriginMs = timeMs[0];
  const elapsedMs = capture.elapsedMs ?? timeMs.map(time => time - timeOriginMs);
  const maxSampleGapMs = config.csv?.maxSampleGapMs;
  const sampleGaps = [];
  if (maxSampleGapMs !== undefined) {
    for (let i = 1; i < elapsedMs.length; i++) {
      const startOffsetMs = elapsedMs[i - 1];
      const endOffsetMs = elapsedMs[i];
      if (endOffsetMs - startOffsetMs > maxSampleGapMs + timeTolerance(startOffsetMs, endOffsetMs)) {
        sampleGaps.push({ startMs: timeMs[i - 1], endMs: timeMs[i], startOffsetMs, endOffsetMs, nextSample: i });
      }
    }
  }
  // A gap can hide an earlier qualifying edge, even with equal values at its endpoints.
  const firstGap = sampleGaps[0];
  const signals = config.signals.map((signal, index) => {
    const eventOffsetMs = findEdgeOffset(elapsedMs, voltages[index], signal, firstGap?.nextSample);
    const eventMs = eventOffsetMs === null ? null : timeOriginMs + eventOffsetMs;
    return { ...signal, eventMs, eventOffsetMs, ...(eventOffsetMs === null && firstGap ? { evidenceGap: firstGap } : {}) };
  });
  const edges = new Map(signals.map(signal => [signal.id, signal]));
  const rules = config.rules.map(rule => checkRule(rule, edges, timeOriginMs));
  const failures = rules.filter(rule => rule.status === 'fail').length;
  const insufficient = rules.filter(rule => rule.status === 'insufficient_evidence').length;
  return { file, samples: timeMs.length, startMs: timeOriginMs, endMs: timeMs.at(-1), timeOriginMs,
    durationMs: elapsedMs.at(-1), maxSampleGapMs,
    sampleGaps, signals, rules, failures, insufficient };
}

export function formatMs(value) {
  return value === null ? '—' : `${Number(value.toPrecision(8))} ms`;
}

export function describe(rule) {
  if (rule.reason === 'sample_gap') {
    return `Insufficient evidence for ${rule.unconfirmed.join(', ')}: sample gap ${formatMs(rule.gap.startOffsetMs)} to ${formatMs(rule.gap.endOffsetMs)} from capture start`;
  }
  if (rule.reason === 'missing_edge') return `No qualifying edge for ${rule.missing.join(', ')}`;
  if (rule.reason === 'out_of_order') return `${rule.to} must follow ${rule.from} (Δ ${formatMs(rule.deltaMs)})`;
  if (rule.reason === 'too_early') return `Δ ${formatMs(rule.deltaMs)} is below ${formatMs(rule.minMs)}`;
  if (rule.reason === 'too_late') return `Δ ${formatMs(rule.deltaMs)} is above ${formatMs(rule.maxMs)}`;
  return `Δ ${formatMs(rule.deltaMs)}`;
}
