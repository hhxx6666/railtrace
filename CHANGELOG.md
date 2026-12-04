# Changelog

## 0.2.0

Released from v0.2.0-rc.1 without code changes.

- Interpolate and verify timing relative to the first sample. JSON retains absolute timestamps and adds the origin, duration and elapsed offsets.
- Detect insufficient timing evidence at configured sample gaps, and support optional rising and falling threshold hysteresis.
- Include an attributed two-capture Tektronix example with a reproducible offline report and TraceLab CSV alignment settings.

Node.js 22 or newer is required. The package has no runtime dependencies. See the [quick start](README.md#try-the-examples) for a CLI walkthrough and the [measured example](examples/scope-mdo3024/README.md) for expected results.
