# Multi-Channel Split CSV Example (Keysight InfiniiVision Format)

Many oscilloscopes export one CSV per channel (`x-axis,1` followed by a `second,Volt` units row). RailTrace can ingest separate per-channel files directly via `--channel` and verify that all files share the same time axis before running rules.

## Using the preset inside the config JSON

```sh
node bin/railtrace.mjs \
  --config examples/split-channels/keysight-sequence.json \
  --channel VIN_5V:1=examples/split-channels/ch1-vin5v.csv \
  --channel VDD_1V8:1=examples/split-channels/ch2-vdd1v8.csv \
  --channel RESET_N:1=examples/split-channels/ch3-resetn.csv \
  --capture-name keysight-split-run \
  --html split-report.html
```

## Overriding the instrument preset from the CLI (`--preset`)

When the rule file stays instrument-agnostic (like [generic-rules.json](generic-rules.json)), pass `--preset keysight` directly on the command line:

```sh
node bin/railtrace.mjs \
  --config examples/split-channels/generic-rules.json \
  --preset keysight \
  --channel VIN_5V:1=examples/split-channels/ch1-vin5v.csv \
  --channel VDD_1V8:1=examples/split-channels/ch2-vdd1v8.csv \
  --channel RESET_N:1=examples/split-channels/ch3-resetn.csv \
  --capture-name keysight-cli-preset
```

Both commands check all three channels on their shared time base and exit `0` (`PASS · 2/2 rules passed`). The channel waveforms come from the passing multi-rail SPICE RC circuit in [../spice-power-reset](../spice-power-reset/README.md).
