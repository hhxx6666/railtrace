#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { analyze, describe } from '../src/check.mjs';
import { CSV_PRESETS, readConfig } from '../src/config.mjs';
import { readCapture, readMultiChannelCapture } from '../src/csv.mjs';
import { buildDemoBundle } from '../src/demo.mjs';
import { renderReport } from '../src/report.mjs';

const presetNames = Object.keys(CSV_PRESETS).join(', ');
const help = `RailTrace — power sequencing regression tests

Usage: railtrace --config rules.json [--preset <name>] [--html report.html] [--json report.json] <capture.csv> [...]
       railtrace --config rules.json [--preset <name>] --channel <column>[:<srcCol>]=<file.csv> [...] [--capture-name name] [--html report.html] [--json report.json]
       railtrace demo [--out <dir>] [--preset <name>]
       railtrace init [dir] [--preset <name>] [--force]
       railtrace --version

Presets: ${presetNames}
Exit codes: 0 all rules passed (or demo/init succeeded), 1 failed rule or insufficient evidence, 2 input or execution error.
Use -- before positional filenames that start with a dash.`;

function parseArgs(args) {
  const options = { channels: [] };
  const inputs = [];
  const flags = new Map([
    ['--config', 'config'],
    ['--preset', 'preset'],
    ['--html', 'html'],
    ['--json', 'json'],
    ['--capture-name', 'captureName'],
  ]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      inputs.push(...args.slice(i + 1));
      break;
    }
    if (arg === '--channel') {
      const value = args[++i];
      if (!value || value.startsWith('-')) throw new Error('--channel requires <name>=<file.csv>');
      const split = value.indexOf('=');
      if (split <= 0 || split === value.length - 1) throw new Error('--channel must use the form <name>=<file.csv>');
      const spec = value.slice(0, split).trim();
      const file = value.slice(split + 1);
      if (!spec || !file) throw new Error('--channel must use the form <name>=<file.csv>');
      const [key, sourceColumn] = spec.includes(':') ? spec.split(':', 2) : [spec, undefined];
      options.channels.push({ key: key.trim(), sourceColumn: sourceColumn?.trim() || undefined, path: file });
    } else if (flags.has(arg)) {
      const key = flags.get(arg);
      if (options[key]) throw new Error(`${arg} can only be specified once`);
      const value = args[++i];
      if (!value || value.startsWith('-')) throw new Error(`${arg} requires a value`);
      options[key] = value;
    } else if (arg.startsWith('-')) {
      throw new Error(`unknown option "${arg}"`);
    } else {
      inputs.push(arg);
    }
  }
  if (!options.config || (!inputs.length && !options.channels.length)) {
    throw new Error('provide --config and at least one CSV path or --channel mapping');
  }
  if (inputs.length && options.channels.length) {
    throw new Error('use either positional CSV captures or --channel split inputs, not both');
  }
  return { ...options, inputs };
}

function parseSubcommandArgs(kind, args) {
  const options = { dir: kind === 'demo' ? 'railtrace-demo' : '.', force: false };
  let dirSet = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--out' && kind === 'demo') {
      if (dirSet) throw new Error('--out can only be specified once');
      const value = args[++i];
      if (!value || value.startsWith('-')) throw new Error('--out requires a directory path');
      options.dir = value;
      dirSet = true;
    } else if (arg === '--preset') {
      if (options.preset) throw new Error('--preset can only be specified once');
      const value = args[++i];
      if (!value || value.startsWith('-')) throw new Error('--preset requires a preset name');
      options.preset = value;
    } else if (arg === '--force' && kind === 'init') {
      options.force = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`unknown option "${arg}"`);
    } else if (kind === 'init' && !dirSet) {
      options.dir = arg;
      dirSet = true;
    } else {
      throw new Error(`unexpected argument "${arg}"`);
    }
  }
  return options;
}

function readInput(path, parse) {
  try {
    return parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`${path}: ${error.message}`, { cause: error });
  }
}

function fileIdentity(path) {
  let physical;
  try {
    physical = realpathSync.native(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    physical = join(realpathSync.native(dirname(resolve(path))), basename(path));
  }
  return process.platform === 'win32' ? physical.toLowerCase() : physical;
}

function save(path, content) {
  const temporary = join(dirname(resolve(path)), `.railtrace-${randomUUID()}.tmp`);
  writeFileSync(temporary, content, { encoding: 'utf8', flag: 'wx' });
  try {
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

function printSummary(captures) {
  for (const capture of captures) {
    const verdict = capture.failures ? 'FAIL' : capture.insufficient ? 'INSUFFICIENT EVIDENCE' : 'PASS';
    const passedRules = capture.rules.length - capture.failures - capture.insufficient;
    console.log(`${verdict} ${capture.file} · ${passedRules}/${capture.rules.length} rules passed`);
    for (const rule of capture.rules) {
      if (rule.status !== 'pass') console.log(`  ${rule.id}: ${describe(rule)}`);
    }
  }
}

function runDemo(args) {
  const options = parseSubcommandArgs('demo', args);
  if (options.help) {
    console.log(help);
    return 0;
  }
  const { configText, passCsv, failCsv } = buildDemoBundle(options.preset);
  const config = readConfig(configText);
  const outDir = resolve(options.dir);
  mkdirSync(outDir, { recursive: true });
  save(join(outDir, 'sequence.json'), configText);
  save(join(outDir, 'pass.csv'), passCsv);
  save(join(outDir, 'fail.csv'), failCsv);

  const runs = [
    { file: 'pass.csv', source: passCsv },
    { file: 'fail.csv', source: failCsv },
  ].map(({ file, source }) => {
    const capture = readCapture(source, config);
    return { result: analyze(file, capture, config), capture };
  });
  const captures = runs.map(run => run.result);
  const passed = captures.every(capture => !capture.failures && !capture.insufficient);
  const htmlPath = join(outDir, 'report.html');
  const jsonPath = join(outDir, 'report.json');
  save(htmlPath, renderReport(runs));
  save(jsonPath, `${JSON.stringify({ schemaVersion: 1, passed, captures }, null, 2)}\n`);

  printSummary(captures);
  console.log(`Demo files written to ${outDir}`);
  console.log(`Open interactive report: ${htmlPath}`);
  return 0;
}

function runInit(args) {
  const options = parseSubcommandArgs('init', args);
  if (options.help) {
    console.log(help);
    return 0;
  }
  const { configText, passCsv, failCsv } = buildDemoBundle(options.preset);
  const outDir = resolve(options.dir);
  mkdirSync(outDir, { recursive: true });
  const files = [
    ['sequence.json', configText],
    ['pass.csv', passCsv],
    ['fail.csv', failCsv],
  ];
  if (!options.force) {
    const existing = files.map(([name]) => name).filter(name => existsSync(join(outDir, name)));
    if (existing.length) {
      throw new Error(`refusing to overwrite existing file(s) in ${outDir}: ${existing.join(', ')} (pass --force to overwrite)`);
    }
  }
  for (const [name, content] of files) save(join(outDir, name), content);
  console.log(`Initialized RailTrace starter files in ${outDir}: sequence.json, pass.csv, fail.csv`);
  console.log(`Next: railtrace --config "${join(outDir, 'sequence.json')}" --html "${join(outDir, 'report.html')}" "${join(outDir, 'pass.csv')}" "${join(outDir, 'fail.csv')}"`);
  return 0;
}

function main(args) {
  if (args.length === 1 && args[0] === '--version') {
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    console.log(version);
    return 0;
  }
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    console.log(help);
    return 0;
  }
  if (args[0] === 'demo') return runDemo(args.slice(1));
  if (args[0] === 'init') return runInit(args.slice(1));

  const options = parseArgs(args);
  const config = readInput(options.config, source => readConfig(source, { presetOverride: options.preset }));
  let runs;
  const inputPaths = [...options.inputs];
  if (options.channels.length) {
    const channelSources = new Map();
    for (const entry of options.channels) {
      if (channelSources.has(entry.key)) throw new Error(`duplicate --channel "${entry.key}"`);
      inputPaths.push(entry.path);
      const source = readInput(entry.path, text => text);
      channelSources.set(entry.key, { source, sourceColumn: entry.sourceColumn });
    }
    const capture = readMultiChannelCapture(channelSources, config);
    const label = options.captureName || options.channels.map(entry => basename(entry.path)).join('+');
    runs = [{ result: analyze(label, capture, config), capture: options.html ? capture : null }];
  } else {
    runs = options.inputs.map(path => {
      const capture = readInput(path, source => readCapture(source, config));
      return { result: analyze(basename(path), capture, config), capture: options.html ? capture : null };
    });
  }

  const usedPaths = new Set([options.config, ...inputPaths].map(fileIdentity));
  for (const destination of [options.html, options.json].filter(Boolean)) {
    const identity = fileIdentity(destination);
    if (usedPaths.has(identity)) throw new Error(`output path must differ from the inputs and other output: ${destination}`);
    usedPaths.add(identity);
  }
  const captures = runs.map(run => run.result);
  const passed = captures.every(capture => !capture.failures && !capture.insufficient);
  if (options.html) save(options.html, renderReport(runs));
  if (options.json) save(options.json, `${JSON.stringify({ schemaVersion: 1, passed, captures }, null, 2)}\n`);

  printSummary(captures);
  return passed ? 0 : 1;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`railtrace: ${error.message}`);
  process.exitCode = 2;
}
