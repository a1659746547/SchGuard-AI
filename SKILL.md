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

## AI 绘图与改图必须遵守的「大厂原理图 8 条铁律」（参考 NVIDIA P3768-A04）

当你（AI Agent）在嘉立创 EDA 中新建或重构原理图时，务必严格遵循以下工业规范，彻底告别“元件乱堆、满屏飞线、看不懂”：

1. **先架构、后电路（顶层三件套）**：复杂多页工程须具备目录（TOC）、系统功能框图（Block Diagram）与多级电源拓扑图（Power Topology）；单页工程也必须在右上角放置 **POWER TOPOLOGY & DESIGN NOTES** 注释框。
2. **左进右出、上正下地**：信号与能量主干严格遵循**从左到右**流向（输入接口/Type-C 在左 → 电源转换/主控在中 → 输出驱动/外设在右）；电源符号一律朝上，GND 地符号一律朝下。
3. **虚线功能分区框 + 醒目模块标题**：按功能域（USB-C 输入、充电管理、DCDC/LDO、MCU 最小系统、I2C 上拉阵、去耦电容阵、状态指示灯、自动修复区）使用**虚线矩形框（`lineType: 1`）**清晰隔离，并在框顶标注大号粗体模块标题。
4. **电源网名必须带电压语义**：禁止笼统裸用 `VCC` / `VDD`；统一采用 `VBUS_5V`、`VDD_5V_SYS`、`VDD_3V3_SYS`、`VDD_1V8`、`VBAT_3V7` 等自解释命名，一眼杜绝跨压域误连。
5. **低有效信号统一加极性后缀**：所有低有效使能/复位/中断/开漏信号统一以 `_N`、`*` 或 `#` 结尾（如 `SYS_RST*`、`CHRG#`、`FUSB_INT_N`、`LED_CHRG_N`）。
6. **短线 + 语义网标替代跨区长飞线**：同模块内就近直连，跨模块一律使用短引出线 + 规范语义网络标签，避免无意义的交叉长导线。
7. **关键参数与公式显性标注**：阻容清晰保留阻容值/耐压/封装；对充电芯片标注 `I_CHG = 1200V / R_PROG`，对可调稳压器标注 `VOUT = VREF * (1 + RT/RB)`，对 I2C 芯片标注 `I2CADDR: 7'hXX`，对关键滤波电容注明 `Place close to VDD/connector`。
8. **严禁悬空与无确认直改**：所有刻意未用引脚必须显式标 `No-Connect`（保证原生严格 DRC = 0 Error / 0 Warning）；修改已有工程前务必 `--dry-run` 并留存快照。
