# Changelog

## 0.4.1

- Split-channel merges now compare the parsed timestamps in the source unit, row by row, before any conversion to milliseconds. A relative tolerance on epoch-scale values could accept seconds of skew, and converting first could round two different samples to the same millisecond; both cases are rejected with `time base does not match`. Different decimal spellings of the same number (for example `1.0` and `1.000`) are still accepted.
- Added two regression tests: split files at Unix epoch scale with a one-second and a quarter-millisecond mismatch, and a column that only collides after seconds-to-milliseconds rounding.

## 0.4.0

- Add `railtrace demo`: writes a self-contained pass/fail capture pair, `sequence.json`, and an interactive HTML report into `railtrace-demo/`, so a first run needs no sample files — which matters because the npm package deliberately ships no examples.
- Add `railtrace init <dir> --preset <name>`: scaffolds editable `sequence.json`, `pass.csv` and `fail.csv` for your own board or for a supported instrument preset.
- New examples: a SPICE multi-rail power and RC reset circuit (`ngspice`/`LTspice` `.cir` netlists plus a CSV export script, passing `33 nF` vs. failing `10 nF`), and a Keysight split-channel capture ingested through `--channel` with `--preset keysight`.

## 0.3.0

- Add built-in hardware instrument CSV presets (`tektronix-mdo`, `keysight`, `rigol`, `saleae`) via `csv.preset`, with explicit field overrides.
- Support direct multi-channel split CSV ingestion (`--channel <column>=<file.csv>` and `readMultiChannelCapture`) with shared time-base verification and strict detection of unused or ambiguous channel mappings.
- Restrict npm package contents via `files` whitelist (`bin/`, `src/`, `LICENSE`, `README.md`), excluding tests, docs, and CC BY 4.0 example captures from the MIT tarball.
- Add GitHub Pages live interactive report previews (`docs/index.html` + `pages.yml`), manual OIDC npm publish workflow with pre-publish gates, Biome static checks in CI, and a Format Support Issue Form.

## 0.2.0

Released from v0.2.0-rc.1 without code changes.

- Interpolate and verify timing relative to the first sample. JSON retains absolute timestamps and adds the origin, duration and elapsed offsets.
- Detect insufficient timing evidence at configured sample gaps, and support optional rising and falling threshold hysteresis.
- Include an attributed two-capture Tektronix example with a reproducible offline report and TraceLab CSV alignment settings.

Node.js 22 or newer is required. The package has no runtime dependencies. See the [quick start](README.md#try-the-examples) for a CLI walkthrough and the [measured example](examples/scope-mdo3024/README.md) for expected results.
