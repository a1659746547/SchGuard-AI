---
name: schguard-ai
description: >-
  Run deep schematic semantic review, enterprise readability audit (NVIDIA
  Jetson P3768-A04 reference standard), power-tree/block-diagram visualization,
  transactional auto-fix, and dashed-box enterprise annotation on JLCEDA Pro /
  EasyEDA Pro projects via SchGuard-AI CLI.
---

# SchGuard-AI Skill（含大厂原理图绘制 8 条铁律）

使用 `SchGuard-AI` 对嘉立创 EDA 专业版原理图进行**打板前深度电气排雷、事务化自动修图**，并按**大厂工业规范（对标 NVIDIA Jetson P3768-A04 参考设计）**提升原理图架构清晰度与可读性。

## 核心命令

1. **检查嘉立创 EDA CLI 连接状态与会话**
   ```bash
   schguard doctor
   schguard sessions
   ```
2. **提取语义图、多级电源树与子电路切片**
   ```bash
   schguard inspect --session <session-id>
   schguard inspect --eprj3 <project.eprj3>
   ```
3. **执行深度电气 + 大厂规范审图（含 NVIDIA 风格 SVG 框图与电源拓扑图）**
   ```bash
   schguard audit --session <session-id> --style-audit --format html --out reports/audit.html
   ```
4. **执行事务化自动修复并一键叠加 NVIDIA 大厂风格分区框与工程注释**
   ```bash
   schguard fix --session <session-id> --dry-run
   schguard fix --session <session-id> --apply --nvidia-style --export-png
   ```
5. **单独为已有杂乱原理图一键补全大厂虚线分区框、主标题与电源树注释**
   ```bash
   schguard style --session <session-id> --title "TYPE-C POWER & MCU BOARD"
   ```

---

## AI 绘图与改图必须遵守的「跨 8 大厂原理图 12 条铁律」

> 融合 **NVIDIA (`P3768-A04` / Antmicro)、乐鑫 (`ESP32-S3-DevKitC` / `ESP32-P4`)、ST (`STM32H747I-DISCO`)、Nordic (`nRF52840/5340-DK`)、树莓派 (`CM4IO/CM5IO`)、TI (`BeagleBone AI-64`)、Google Coral、Radxa (`ROCK 5B`)** 官方参考设计提炼。

当你（AI Agent）在嘉立创 EDA 中新建或重构原理图时，务必严格遵循以下工业规范，彻底告别“元件乱堆、满屏飞线、看不懂、打板变砖”：

1. **先架构、后电路（顶层三件套）**：复杂多页工程须具备目录（TOC）、系统功能框图（Block Diagram）与多级电源拓扑图（Power Topology）；单页工程也必须在右上角放置 **POWER TOPOLOGY & DESIGN NOTES** 注释框。
2. **左进右出、上正下地**：信号与能量主干严格遵循**从左到右**流向（输入接口/Type-C 在左 → 电源转换/主控在中 → 输出驱动/外设在右）；电源符号一律朝上，GND 地符号一律朝下。
3. **虚线功能分区框 + 醒目模块标题**：按功能域（USB-C 输入、充电管理、DCDC/LDO、MCU 最小系统、I2C 上拉阵、去耦电容阵、状态指示灯、自动修复区）使用**虚线矩形框（`lineType: 1`）**清晰隔离，相邻虚线框保留清洁间距、严禁重叠，并在框顶标注大号粗体模块标题。
4. **电源网名必须带电压语义与载流标注**：禁止笼统裸用 `VCC` / `VDD`；统一采用 `VBUS_5V`、`VDD_5V_SYS`、`VDD_3V3_SYS`、`VDD_1V8`、`VBAT_3V7` 等自解释命名，并在电源输出端标注额定电流（如 `5V @ 3A`、`3V3 2A Max`）。
5. **低有效与差分对统一命名**：低有效使能/复位/中断/开漏信号统一以 `_N`、`*` 或 `#` 结尾（如 `SYS_RST*`、`PHY_RSTN`、`CHRG#`）；高速差分线严格成对命名（`_DP/_DN`、`_P/_N`、`+/-`）并注明阻抗（90Ω USB / 100Ω MIPI·ETH）。
6. **短线 + 语义网标替代跨区长飞线**：同模块内就近直连，跨模块一律使用短引出线 + 规范语义网络标签，避免无意义的交叉长导线。
7. **关键参数、公式与真值表原位标注**：阻容清晰保留阻容值/耐压/封装；充电芯片标注 `I_CHG = 1200V / R_PROG`，DC-DC 标注 `V_OUT = V_REF * (1 + R_FB_H / R_FB_L)`，I2C 芯片标注 `I2CADDR: 7'hXX`，自动下载/PHY Strapping 旁直接内嵌真值表（参考乐鑫/Antmicro）。
8. **多路电源防倒灌保护（乐鑫/树莓派铁律）**：只要存在 ≥2 路外部供电输入（如双 USB、USB + DC Jack），严禁直接并入同一 `VBUS/5V` 轨，必须经低正向压降肖特基（`1N5819`）或 PMOS 理想二极管（`AO3401A`）隔离防倒灌。
9. **ESP32 / STM32 / Nordic 最小系统硬性外围**：ESP32 的 `CHIP_PU/EN` 必配 `10kΩ + 0.1~1µF` 上电延迟 RC；STM32 每组 `VDD/VSS` 配 `100nF` + `BOOT0` `10kΩ` 下拉；无源晶振（32MHz/40MHz/32.768kHz）两侧必配负载电容（12pF~22pF）；低功耗 BLE 主控建议在 `VDD` 串接 `0Ω` 电流测量跳线。
10. **外露高速接口必加 ESD 防护**：所有通信型 USB/Type-C、SD 卡、以太网口紧贴母座加低结电容 TVS/ESD（如 `LESD5D5.0CT1G` / `USBLC6-2SC6`）。
11. **模拟地/数字地单点桥接**：含音频 Codec/高精度 ADC 时，使用 `AGND` 与 `GND` 分区并通过 `0Ω` 电阻单点桥接（参考乐鑫 `ESP32-P4` Audio 页）。
12. **严禁悬空与无确认直改**：所有刻意未用引脚必须显式标 `No-Connect`（保证原生严格 DRC = 0 Error / 0 Warning）；修改已有工程前务必 `--dry-run` 并留存快照。
