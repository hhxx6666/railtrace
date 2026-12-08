# RailTrace

Run power-sequencing regression tests on CSV waveforms from an oscilloscope or a simulator. RailTrace checks which rails crossed their voltage thresholds first and how long reset took to release. It writes a self-contained HTML report with the measured events and timing limits on a shared time axis.

[简体中文](README.zh-CN.md) · **[Live report previews](https://hhxx6666.github.io/railtrace/)** · [Changelog](CHANGELOG.md) · [MIT](LICENSE) · Node.js 22+

Version `0.3.0` runs directly from a checkout or from an `npm pack` tarball. Verify the CLI version with `node bin/railtrace.mjs --version`.

![The failing capture: the red line is the observed RESET_N release, the amber dashed line is the earliest allowed release](docs/screenshot.png)

## Try the examples

Run this from the repository root. RailTrace has no runtime dependencies.

```sh
node bin/railtrace.mjs --config examples/sequence.json --html report.html --json report.json examples/pass.csv examples/fail.csv
```

Open `report.html` in a browser and select **Reset release window**. The failing example releases `RESET_N` about 0.731 ms after `VDD_1V8` crosses 1.62 V. The red line marks the observed release and the dashed amber line marks the earliest allowed release. Use the capture menu to compare it with the passing example.

Try the [measured Tektronix captures](examples/scope-mdo3024/README.md) to check rising and falling edges with real signal noise. The shared [rising-edge pair](examples/scope-mdo3024/README.md#compare-the-two-rising-captures) also works in TraceLab CSV.

## Configure a capture

Copy [examples/sequence.json](examples/sequence.json) and edit the column names, thresholds, and timing limits for your board.

| Section | Fields |
| --- | --- |
| `csv` | Optional `preset` (`tektronix-mdo`, `keysight`, `rigol`, `saleae`) fills instrument defaults that explicit fields can override. `timeColumn` names the timestamp header. `timeUnit` is `s`, `ms`, `us`, or `ns`. Optional `maxSampleGapMs` bounds the interval between samples. Optional `delimiter` is a comma (default), semicolon, or tab (`"\t"` in JSON). Optional `skipRows` skips records before the header and `skipDataRows` skips records immediately after it. |
| Each signal | `id` is the name used by rules. `column` names the voltage column. Set `thresholdV` in volts. Optional `edge` is `rising` (default) or `falling`. Optional `rearmThresholdV` sets the second threshold for hysteresis. Optional `holdMs` defaults to 0. Rising detects release of a conventional active-low `RESET_N`. |
| Each rule | `id` labels the rule. `from` is the reference signal and `to` is the measured signal. An `order` rule requires `from` to occur strictly before `to`. A `delay` rule checks `to − from` against inclusive `minMs` and optional `maxMs`. |

CSV inputs use one shared, strictly increasing time column, with at least two samples. Voltage columns use volts and numbers use a decimal point. Quoted fields, scientific notation, extra columns, and UTF-8 with or without a BOM are supported. For separate per-channel oscilloscope exports that share the same time axis, pass repeatable `--channel <column>=<file.csv>` (or `--channel <column>:<sourceColumn>=<file.csv>`) flags — for example, `railtrace --config rules.json --channel VIN_5V:CH1=ch1.csv --channel VDD_1V8:CH1=ch2.csv --channel RESET_N:CH1=ch3.csv` — and RailTrace verifies the time bases match before merging.

RailTrace linearly interpolates the event timestamp at the activation threshold. With a single threshold, the signal must stay on the qualifying side for `holdMs`. To use hysteresis, set `rearmThresholdV` strictly below `thresholdV` for a rising edge or strictly above it for a falling edge. The detector needs a sample at or beyond the re-arm threshold on the inactive side before recognizing a crossing. After activation it retains the active state until the waveform returns to the re-arm threshold. The hold ends at the interpolated return time, so excursions within the hysteresis band can satisfy the hold. The HTML report plots both thresholds and JSON includes the configured `rearmThresholdV`.

A hold that extends past the end of the capture is unconfirmed. Rules with a missing or unconfirmed event fail, and the report marks the end of the capture as the end of the available evidence. The reported edge time is an estimate from the neighboring samples, with timing accuracy affected by sample spacing and waveform shape. Each capture should contain one intended power sequence. The report embeds the configured voltage channels and their full sample data for offline inspection.

## Run in CI

Set the optional `csv.maxSampleGapMs` to the largest allowed interval between adjacent samples, in milliseconds regardless of the CSV time unit. The included example uses 0.5 ms. The limit is inclusive. An edge and its full hold must be verified before the first longer gap because an earlier qualifying edge could be hidden in that gap. For example, samples at 0, 1 and 101 ms with a 5 ms hold and `maxSampleGapMs: 5` leave the hold unresolved. The report breaks the waveform at the gap and marks affected rules as `insufficient_evidence`. Choose the limit based on the shortest edge or glitch the capture needs to resolve.

Each invocation uses one configuration for all its input captures. Pass `--json` for structured results and `--html` for an interactive artifact. The report paths are optional and their parent directories must exist.

RailTrace interpolates and checks timing on an elapsed-millisecond axis starting at the first sample. The HTML plot and measurement table show elapsed time and list the original CSV origin separately. JSON schema 1 retains the absolute `startMs`, `endMs`, `eventMs`, `fromMs`, `toMs`, `limitMs`, and gap endpoint fields. For accurate comparisons at large timestamps, use `durationMs`, `deltaMs`, and fields ending in `OffsetMs`. Their origin is `timeOriginMs` (the first timestamp converted to milliseconds). The CSV samples must remain distinguishable at their input precision.

| Exit code | Meaning |
| --- | --- |
| `0` | Every rule passed in every capture. |
| `1` | At least one rule failed or had insufficient evidence. Requested reports still contain the results. |
| `2` | Invalid arguments, unreadable or malformed input, or a report write error. |

```sh
npm run lint
node --test
```

The repository workflow tests supported Node.js versions on Linux and Windows. The bundled power-sequencing examples are synthetic. The Tektronix examples are excerpts from a measured digital-driver waveform.

## Publishing (npm and GitHub Pages)

- **GitHub Pages previews**: `.github/workflows/pages.yml` deploys `docs/index.html`, the pass/fail example report, and the Tektronix rising-edge report. Prerequisite: enable GitHub Pages with **Source: GitHub Actions** in repository settings.
- **npm release**: `.github/workflows/publish.yml` is manually triggered (`workflow_dispatch`) to avoid accidental irreversible publishes. Before running it:
  1. Confirm the `railtrace` package name is available or owned by your npm account.
  2. Create the GitHub Actions Environment named `npm` (optionally with required reviewers).
  3. Register `.github/workflows/publish.yml` as an npm OIDC Trusted Publisher bound to this repository and the `npm` environment.
- **Usage after publishing to npm**: once published, the CLI can also be invoked without cloning. The `examples/` directory ships with the repository, not the npm package, so point the command at your own capture and config:

```sh
npx railtrace --config my-board.json --html report.html my-pass.csv my-fail.csv
```

## License

RailTrace code is licensed under the [MIT License](LICENSE). The Tektronix measurement CSV excerpts are licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See their [attribution and extraction details](examples/scope-mdo3024/README.md#data-provenance).
