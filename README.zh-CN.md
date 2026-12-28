# RailTrace 电源时序回归测试

用示波器或仿真导出的 CSV 检查电源轨上电顺序、复位释放延时。HTML 报告把各通道画在同一时间轴上，选中规则即可定位测量边沿和失败限值。

[English](README.md) · **[在线交互报告预览](https://hhxx6666.github.io/railtrace/)** · [变更记录](CHANGELOG.md) · [MIT](LICENSE) · Node.js 22+

已发布到 npm（`railtrace@0.4.0`），不用检出仓库：

```sh
npx railtrace demo
```

从仓库里跑时，同样的命令写成 `node bin/railtrace.mjs …`。

![失败的 capture：红线是实测的 RESET_N 释放时刻，琥珀虚线是允许的最早释放时刻](docs/screenshot.png)

## 运行样例

可直接运行内置的零依赖演示（无需准备任何 CSV 文件，自动生成通过/失败对比样本并输出交互式 HTML 报告）：

```sh
node bin/railtrace.mjs demo
```

如需为自己的板卡或示波器快速生成可编辑的起步配置与样本（`sequence.json`、`pass.csv`、`fail.csv`）：

```sh
node bin/railtrace.mjs init my-board --preset keysight
```

也可以直接对仓库中的样例文件运行：

```sh
node bin/railtrace.mjs --config examples/sequence.json --html report.html --json report.json examples/pass.csv examples/fail.csv
```

用浏览器打开 `report.html`，选择失败样例中的 **Reset release window**。该样例在 `VDD_1V8` 跨过 1.62 V 后约 0.731 ms 释放 `RESET_N`，低于配置的 1 ms 下限。红线标出实际释放时刻，琥珀色虚线标出最早允许释放的时刻。

更多完整样例：
- [Tektronix 实测波形](examples/scope-mdo3024/README.md) — 带真实测量噪声的上升沿/下降沿检测（[两份上升沿波形](examples/scope-mdo3024/README.md#compare-the-two-rising-captures)也可在 TraceLab CSV 中对齐对比）。
- [SPICE 多路电源 + RC 复位电路仿真](examples/spice-power-reset/README.md) — 兼容 ngspice/LTspice 的 `.cir` 网表，含指数充电、开关纹波与 `33 nF`（通过）对比 `10 nF`（过早释放失败）的复位电容故障复现。
- [Keysight 多通道分文件 CSV 示例](examples/split-channels/README.md) — 展示 `--channel` 直读分通道 `x-axis,1` + `second,Volt` 导出及 `--preset keysight` 命令行覆盖。

## 配置你的波形

复制 [examples/sequence.json](examples/sequence.json)，填写实际列名、阈值和时间窗口。

| 配置项 | 含义 |
| --- | --- |
| `csv` | 可选 `preset`（`tektronix-mdo`、`keysight`、`rigol`、`saleae`）自动填充主流仪器默认参数，显式字段可按需覆盖，也支持通过 CLI 参数 `--preset <名称>` 临时覆盖。`timeColumn` 对应时间列名，`timeUnit` 支持 `s`、`ms`、`us` 和 `ns`。可用 `maxSampleGapMs` 设置最大采样间隔，随附的示例使用 0.5 ms。可用 `delimiter` 指定逗号、分号或制表符，默认逗号。用 `skipRows` 跳过表头之前的记录，用 `skipDataRows` 跳过紧接表头的单位等记录。 |
| `signals` | `id` 是规则引用的信号名，`column` 对应电压列。用 `thresholdV` 指定电压触发阈值。用 `edge` 指定上升沿 `rising`（默认）或下降沿 `falling`。可用 `rearmThresholdV` 设置迟滞恢复阈值。用 `holdMs` 指定保持的毫秒数，默认 0。常见的低有效 `RESET_N` 用上升沿检测释放。 |
| `rules` | `id` 是报告里的规则名。`from` 指定参考信号，`to` 指定目标信号。`order` 要求参考边沿严格早于目标边沿。`delay` 要求两者的时间差落在 `minMs` 与可选的 `maxMs` 之间，包含边界。 |

CSV 需使用共同且严格递增的时间列，至少包含两个采样点。电压列单位为 V，数字使用小数点，支持科学计数法、带引号字段、额外列和 UTF-8 BOM。对于分别导出的单通道示波器 CSV（共享同一时间基准），可直接通过可重复的 `--channel <列名>=<文件.csv>`（或 `--channel <列名>:<源列名>=<文件.csv>`）参数直读合并，例如 `railtrace --config rules.json --channel VIN_5V:CH1=ch1.csv --channel VDD_1V8:CH1=ch2.csv --channel RESET_N:CH1=ch3.csv`，工具在单位换算前逐行核对时间戳。数值相同的不同写法可以合并，任一采样时刻不一致则拒绝合并。

工具用相邻采样点在线性插值后估算触发时刻。使用单阈值时，信号需在有效侧持续 `holdMs`。配置迟滞时，上升沿的 `rearmThresholdV` 必须低于 `thresholdV`，下降沿则必须高于它。检测器需先观测到一个达到恢复阈值或位于其无效侧的采样点。触发后，信号在迟滞带内的抖动仍计入保持时间，回到恢复阈值时按插值结束本次保持。HTML 同时绘制两个阈值，JSON 记录配置的 `rearmThresholdV`。

采样在保持时间满足前结束时，相关规则判为缺少有效边沿，报告标出采集结束的位置。触发时刻的精度取决于采样间隔和实际波形。每份 CSV 对应一次待检查的时序。离线 HTML 报告内嵌通道采样。

## 接入回归流程

可在 `csv.maxSampleGapMs` 配置相邻采样点的最大间隔，单位始终是毫秒，等于上限的间隔仍可用。首个更大的缺口可能藏有更早的有效边沿，所以边沿和完整保持时间都需要在该缺口前得到确认。例如，采样时刻为 0、1、101 ms，保持时间为 5 ms，且最大间隔设为 5 ms 时，相关规则为「证据不足」。HTML 波形在缺口断线，JSON 记录 `insufficient_evidence` 及缺口位置。

一个命令可为多份 CSV 应用同一套规则。按需用 `--json` 导出结构化结果，或用 `--html` 保存可交互报告。

RailTrace 用相对首个采样点的毫秒值插值并判定时序。HTML 图表和测量表显示相对时间，并单独列出 CSV 的原始时间基准。JSON schema 1 保留原绝对字段 `startMs`、`endMs`、`eventMs`、`fromMs`、`toMs`、`limitMs` 和缺口两端的时间。时间戳较大时，可用 `durationMs`、`deltaMs` 和以 `OffsetMs` 结尾的字段做精确比较。`timeOriginMs` 是换算成毫秒的首个原始时间戳。输入精度须足以区分相邻采样点。

| 退出码 | 含义 |
| --- | --- |
| `0` | 所有采集的全部规则通过。 |
| `1` | 至少一条规则失败或证据不足，仍生成请求的报告。 |
| `2` | 参数、配置、CSV 或报告写入错误。 |

运行 `npm run lint` 和 `node --test` 执行语法检查与自动化测试。电源时序样例使用合成数据，Tektronix 样例截自实测的数字驱动器波形。

## 发布与在线预览（npm 与 GitHub Pages）

- **GitHub Pages 在线预览**：`.github/workflows/pages.yml` 自动生成并部署 `docs/index.html`、通过/失败示例报告、SPICE 电源/复位电路报告及 Tektronix 实测报告。前置条件：在仓库 **Settings → Pages** 中将构建来源设为 **GitHub Actions**。
- **npm 手动发版**：`.github/workflows/publish.yml` 默认仅支持手动触发（`workflow_dispatch`），避免误触不可撤销的公共发布。首次执行前需完成：
  1. 确认 `railtrace` 包名在 npmjs.com 上可用或已归属当前账号。
  2. 在 GitHub 仓库中创建名为 `npm` 的 Environment（建议开启审核保护）。
  3. 在 npmjs.com 登记 `.github/workflows/publish.yml` 与 `npm` Environment 的 OIDC Trusted Publisher。
- **发布到 npm 后的用法**：完成发布后，在任意空目录即可免克隆一行跑通内置演示或初始化起步模板（`examples/` 仅随仓库提供，npm 包保持 100% MIT 协议）：

```sh
npx railtrace --version
npx railtrace demo
npx railtrace init my-board --preset keysight
```

## 许可

RailTrace 代码采用 [MIT 许可证](LICENSE)。Tektronix 实测 CSV 摘录采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。作者署名和数据处理见[样例来源](examples/scope-mdo3024/README.md#data-provenance)。
