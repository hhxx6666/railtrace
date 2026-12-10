# SPICE Multi-Rail Power + RC Reset Simulation

A reproducible SPICE3 circuit example showing how a BOM capacitor change on an RC power-on-reset (POR) network turns a passing power-up sequence into a timing regression.

## Circuit topology

```text
V_IN_SRC (5V PWL + 40 mVpp 100 kHz ripple) ──[ R_IN 10 Ω ]──┬── VIN_5V
                                                            [ C_IN 22 µF ]

V_VDD_SRC (1.8V @ 0.80 ms + 24 mVpp 200 kHz) ─[ R_REG 100 Ω ]─┬── VDD_1V8
                                                              [ C_BULK 4.7 µF ]

V_RST_PU (3.3V @ 1.85 ms) ──[ R_RST 100 kΩ ]──┬── RESET_N
                                              [ C_RST = 33 nF (pass) / 10 nF (fail) ]
```

- **Passing netlist**: [power_reset_pass.cir](power_reset_pass.cir) (`C_RST = 33 nF`, $\tau = 3.3\text{ ms}$)
- **Failing netlist**: [power_reset_fail.cir](power_reset_fail.cir) (`C_RST = 10 nF`, $\tau = 1.0\text{ ms}$)

## Run with RailTrace

```sh
node bin/railtrace.mjs --config examples/spice-power-reset/sequence.json --html spice-report.html examples/spice-power-reset/pass.csv examples/spice-power-reset/fail.csv
```

- `pass.csv` passes both rules (`Power rail order` and `Reset release window` within `[1.0, 3.0] ms`), with hysteresis (`rearmThresholdV`) filtering switching ripple near the rail thresholds.
- `fail.csv` fails `Reset release window` (`too_early`) because the undersized `10 nF` capacitor releases `RESET_N` below the `1.0 ms` minimum delay after `VDD_1V8`.

## Reproducing the waveforms

Both `.cir` files are standard SPICE3 netlists compatible with **ngspice** (`ngspice -b power_reset_pass.cir`) and **LTspice**. The bundled `pass.csv` and `fail.csv` files are generated deterministically by [export_csv.mjs](export_csv.mjs) using trapezoidal (Crank–Nicolson) transient integration over the exact same circuit parameters:

```sh
node examples/spice-power-reset/export_csv.mjs
```
