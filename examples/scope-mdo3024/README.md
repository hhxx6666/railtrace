# Measured Tektronix MDO3024 examples

These three one-channel excerpts are from a real digital-driver experiment. Each configuration applies two thresholds to the same trace. The delay checks demonstrate the detector with measured noise. The configured timing bounds are illustrative, and multi-rail power sequencing is covered separately by the synthetic `pass.csv` and `fail.csv` examples.

Run both commands from the repository root.

```sh
node bin/railtrace.mjs --config examples/scope-mdo3024/rising.json --html rising.html examples/scope-mdo3024/rising.csv
node bin/railtrace.mjs --config examples/scope-mdo3024/falling.json --html falling.html examples/scope-mdo3024/falling.csv
```

| Capture | Expected crossings on the source time axis | Expected delay | Verdict |
| --- | --- | --- | --- |
| Rising | 0.0625 ns at 2.5 V, 5.7 ns at 5 V | 5.6375 ns | Pass |
| Falling | −3.2 ns at 4 V, 4.3 ns at 0.2 V | 7.5 ns | Pass |

The 5 V rising threshold and 0.2 V falling threshold both see a brief return past the activation level before their configured holds finish. The excursions stay inside their hysteresis bands. Removing the re-arm threshold for either of those checks makes the corresponding rule fail with these samples.

## Compare the two rising captures

Both captures measure a nominal 5 V rising edge on CH1 of the MDO3024, with samples 0.4 ns apart. Use [rising.csv](rising.csv) as the baseline and [rising-candidate.csv](rising-candidate.csv) as the comparison.

```sh
node bin/railtrace.mjs --config examples/scope-mdo3024/rising.json --html rising-pair.html --json rising-pair.json examples/scope-mdo3024/rising.csv examples/scope-mdo3024/rising-candidate.csv
```

The 2.5 V to 5 V delay rule has an illustrative window of 5–6 ns. The baseline passes at **5.6375 ns**, and the comparison triggers `too_early` at **4.2666667 ns**. The command writes both reports and returns 1 because one capture fails the rule. The HTML axis starts at the first sample, whose original timestamp is −8.4 ns. [Download the example HTML report](rising-pair-report.html?raw=1)

In [TraceLab CSV](https://github.com/hhxx6666/tracelab-csv), skip four preamble rows for each file, select `TIME` in seconds and `CH1` in volts, and align on the first rising 2.5 V crossing of `CH1`. The source crossings are approximately 0.0625 ns and 0.433333 ns, and each crossing becomes zero on the aligned axis.

## Data provenance

Tilman Küpper (2023), *50 Ω driver circuits for digital signals: Revised test board and new measurement data*, Mendeley Data, v1, DOI 10.17632/zmyn93k6bw.1. [Dataset](https://data.mendeley.com/datasets/zmyn93k6bw/1) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

The source archive is `tektronix-data.zip`, SHA-256 `3e7651b8d8948d1cf7dc7947c6f3cf227f2e98a5a5b1b5f783c08e8faf0526d4`. The excerpts are from `tektronix-data/tek0000CH1.csv` (rising baseline), `tektronix-data/tek0001CH1.csv` (rising comparison), and `tektronix-data/tek0005CH1.csv` (falling). They keep the original 97 timestamp–voltage pairs from −8.4 ns through 30 ns, the two column names, and the model, sample interval and unit metadata. Newlines were normalized and the other rows were removed. The excerpt CSVs and the measured waveforms embedded in the example report retain the source data license.
