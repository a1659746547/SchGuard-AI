---
name: schguard-ai
description: >-
  Run deep schematic semantic review, enterprise readability audit (NVIDIA
  Jetson P3768-A04 & 8 Tier-1 vendor standards), transactional auto-fix with
  rollback, canvas defect highlighting, bidirectional embedded BSP pinmap /
  board_pins.h drift check, 20-mutant self-proof, and zero-dependency stdio MCP
  server on JLCEDA Pro / EasyEDA Pro projects via SchGuard-AI CLI.
---

# SchGuard-AI Skill（v1.4.0 · 含强制 5 步交付门禁与跨 8 大厂 16 条铁律）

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
6. **随时按维度查阅跨 8 大厂原理图工程设计方法论（完整文档见 [`docs/TIER1_SCHEMATIC_DESIGN_GUIDE.md`](./docs/TIER1_SCHEMATIC_DESIGN_GUIDE.md)）**
   ```bash
   schguard guide --pillar layout
   schguard guide --pillar circuits
   ```
7. **一键生成嵌入式软件开发 BSP 引脚连接手册与 `board_pins.h` 头文件，或反向校验固件引脚漂移**
   ```bash
   schguard pinmap --session <session-id> --format markdown --out docs/bsp/pinmap.md
   schguard pinmap --session <session-id> --format header --out docs/bsp/board_pins.h
   schguard pinmap --session <session-id> --check docs/bsp/board_pins.h
   ```
8. **画布缺陷红框高亮定位、20 项变异自证与原生 stdio MCP Server**
   ```bash
   schguard highlight --session <session-id>         # 在画布上红/橙框标出缺陷器件
   schguard highlight --session <session-id> --clear # 修复后一键清除高亮框
   schguard mutate                                   # 运行 20 项缺陷变异注入自证
   schguard mcp                                      # 启动 stdio MCP Server（8 项标准化工具）
   ```

---

## 🚨 画图与改图「强制 5 步交付门禁」（未全部通过严禁向用户交卷！）

> 以下 5 条为真实工程血泪总结（防无封装转不了 PCB、防叠字压线撞框、防底边引脚打架）。任何 AI Agent 在嘉立创 EDA 中完成画图或修图后，**必须逐项验收通过**：

1. **门禁 1 · 100% 真实立创商城器件（零 `MISSFOOTPRINT` / `MISSDEVICE` / `ATTRMATCHCODE`）**：
   - 所有器件（含电阻、电容、二极管、LED、接插件）**必须**通过 `eda.lib_Device.search` 获取带真实封装的 `deviceUuid + libraryUuid` 放置，**严禁放置无封装纯符号**；
   - 严禁直接修改已绑定料号器件的阻值/容值而不换对应立创料号（会触发 `ATTRMATCHCODE` 警告导致 BOM 错料）；仅在立创库把 IC 的 `name` 误填成 `2.4GHz` 等非型号参数时才用 `modify({ name })` 修正显示型号；
   - **贴片电阻 4 位编码防坑铁律**：选型后必须核对器件真实的 `Value` 字段，**绝不靠型号数字猜阻值**（例如 `2700` = `270Ω` 而非 `27Ω`，`27R0` 才是 `27Ω`；USB `D+/D-` 串联匹配电阻必须为 `22Ω~33Ω`，严禁错选 `270Ω`）。
2. **门禁 2 · 软件原生图纸图框、虚线框净空与零交叉/零穿芯铁律**：
   - **必须使用嘉立创 EDA 软件自带的原生图纸图框（严禁手画矩形框冒充图纸）**：新建图页后**第一步**先调用 `eda.dmt_Schematic.modifySchematicPageTitleBlock(true, { Size: { showTitle: true, showValue: true, value: 'A2' } })`（按规模选 `A3=1650×1170`、`A2=2340×1650`、`A1=3310×2340`，单位 10mil），并把全部电路与虚线框严格落在原生图纸有效区域内；清空画布重画时**严禁误删原生图纸定义**（否则 `titleBlockData` 变空无法再通过 CLI 恢复）；
   - **虚线框内四边留白硬指标**：顶部留空 **`≥ 90`**（给模块中文标题，严禁朝上 `Power` 符号或元件撞进标题/边框）、底部留空 **`≥ 70`**（给公式与 `Layout Note`，严禁 `Ground` 符号或导线穿字）、左右留空 **`≥ 50`**（严禁任何文字或引线越界出框）；
   - **就近挂标、严禁长线纵穿切信号**：同一器件上下两端的同类电源/地脚（如 Type-C 顶部与底部的 `GND`/`VBUS`）**必须各自就近挂标准 `Ground`/`Power` 符号**，严禁拉一根纵贯整个器件的大长线去切穿中间的 `DP/DN/CC` 信号线；任何导线严禁穿过邻近元件的丝印/阻值文字（如 `10uF`）或信号网标（如 `I2S_SCK_MCU`）；
   - **说明文字/真值表严禁盲猜坐标**：放说明文本前必须先计算该区域所有元件与电源/地符号的实际包围盒，**只把文字放在确认无元件、无导线、无符号的空白区**；
   - **同一条导线严禁重复打相同 `NetLabel`**（每个信号短线只打 1 次网标，避免双影叠字）；
   - **旋转器件实测坐标与严禁穿芯/四舍五入布线铁律**：
     - 凡放置或旋转（`90°/180°/270°`）器件后，**布线前必须先调用 `eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id)` 读取每个引脚的真实引脚名与原始浮点坐标 `p.getState_X() / p.getState_Y()`（严禁 `Math.round` 四舍五入，因为嘉立创引脚常带 `.5` 半格坐标，四舍五入会直接导致满屏 `SHOWDANDLING` 悬空断线！）**；
     - **严禁孤岛元件与漂浮电源标**：每个去耦/消抖电容（如按键消抖电容、IC 滤波电容）与每个 `Power`/`Ground` 符号，**必须**用 `eda.sch_PrimitiveWire.create` 实线严格连到对应引脚的原始 `(px, py)` 坐标，绝不能只摆在元件旁边不画导线；
     - **严禁穿芯布线与网标压脚号**：严禁画横穿元件本体的导线（防 `Q1` `D-S` 穿芯短接）；信号引脚必须向外拉出 **`≥ 60` 单位**的短线，并将 `NetLabel` 锚点放在距芯片边缘 **`≥ 25` 单位**的导线中段，绝不贴着芯片边框放网标压住引脚编号；
     - **严禁任何文字/引线穿出虚线框**：若底部存在竖向引线或网标（如 `LED_R_N`），虚线框底边必须在最底端文字以下再额外留空 **`≥ 40` 单位**。
3. **门禁 3 · 密集底边/四边引脚模组零交叉出线**：
   - 遇到像 `E73-2G4M08S1C`、`STM32` 等底部或四边密排引脚（间距 `10` 单位 / `100 mil`）的芯片时，**严禁把底边引脚拉成长横线横穿其他垂直引脚线**，也严禁在相邻引脚之间直接塞入 `Power/Ground` 符号；
   - 正确做法：底边引脚向下拉出短垂线（阶梯错落或左右分半向外扇出）后直接挂 `NetLabel`；同类电源/地脚先避开信号区拉出 `≥ 20` 单位（`200 mil`）后再合并总线挂标准符号。
4. **门禁 4 · 原生严格 DRC 零容错 + `schguard audit` 电气与画布美学双门禁**：
   - 必须运行 `eda.sch_Drc.check(true, false, true)` 确认 **`0 fatalError / 0 error / 0 SHOWDANDLING / 0 SHOWFLOATING / 0 CHECKFLOATPIN / 0 MISSFOOTPRINT / 0 MISSDEVICE / 0 ATTRMATCHCODE`**（任何一条悬空线头都意味着实板断路，严禁带着 `SHOWDANDLING` 交卷！）；
   - 必须运行 `schguard audit --session <id> --style-audit` 确认 **`0 Critical / 0 Error`**、**大厂可读性与画布美学评分 `≥ 90/100`**，且 **0 项画布美学硬伤**（`AESTHETIC-FLAG-COLLISION` 电源标叠字、`AESTHETIC-LABEL-CRAMPED-PIN` 网标压脚号、`AESTHETIC-FRAGMENTED-CAP-ISLAND` 电线杆孤岛电容、`AESTHETIC-WIRE-CROSS-BODY` 导线穿芯、`AESTHETIC-TEXT-OVERLAPS-PART` 批注压元件、`AESTHETIC-FOUR-WAY-JUNCTION` 4 线十字交点、`AESTHETIC-OUT-OF-BOX` 穿出虚线框）；并杜绝网标拼写漂移（`I2S_SCK` vs `I2S_SCLK`）、`AGND` 孤立未桥接、高压上拉跨压域灌电。
5. **门禁 5 · 强制导出高清 PNG 并亲眼视觉自检（不看图禁止交卷！）**：
   - 每次画图/改图收尾，**必须**在会话内执行 `eda.sch_ManufactureData.getPngFile('review.png', { width: 2400 })` 保存高清整图，并立即调用视觉读图工具（如 `read_file`）**逐区人工目视检查**以下 5 项：
     - [ ] 有无 `Power`/`Ground` 符号撞到模块标题或虚线框边框？
     - [ ] 有无说明文字、真值表、公式与元件本体或导线重叠？
     - [ ] 有无任何文字、引线穿出虚线框边界？
     - [ ] 有无同一根线打了两遍重复网标？
     - [ ] 有无密集引脚横线交叉打架或符号重叠？
   - **只要发现上述任意 1 处视觉瑕疵，或 `SHOWDANDLING > 0` / 存在未连线的孤岛电容与漂浮电源标，必须原地修到归零并重新导出 PNG 复查，严禁带着悬空线或 0/100 审图报告交卷！**

---

## AI 绘图与改图必须遵守的「跨 8 大厂原理图 16 条铁律」

> 融合 **NVIDIA (`P3768-A04` / Antmicro)、乐鑫 (`ESP32-S3-DevKitC` / `ESP32-P4`)、ST (`STM32H747I-DISCO` 16p)、Nordic (`nRF52840/5340-DK` 12p)、树莓派 (`CM4IO/CM5IO`)、TI (`BeagleBone AI-64` 32p)、Google Coral (`Dev Board Mini` 19p)、Radxa (`ROCK 5B` 32p)** 全部 8 家大厂原版原理图逐页实读提炼。

当你（AI Agent）在嘉立创 EDA 中新建或重构原理图时，务必严格遵循以下工业规范，彻底告别“元件乱堆、满屏飞线、看不懂、打板变砖”：

1. **先架构、后电路（顶层三件套）**：复杂多页工程须具备目录（TOC）、变更记录（Revision History）、系统框图（Block Diagram）与电源拓扑图（Power Topology / PDN）；单页工程也必须在右上角放置 **POWER TOPOLOGY & DESIGN NOTES** 注释框。
2. **左进右出、自然顺流（优先上正下负，但严禁强行大 U 型绕线）**：信号与能量主干遵循**从左到右**流向（输入接口/Type-C 在左 → 电源转换/主控在中 → 输出驱动/外设在右）；**严禁用普通文本 `NetLabel` 代替 `GND` 或电源轨**，统一使用标准 `Power`/`Ground` 网络标识（`NetFlag`）；在空间充裕时优先采用“上正下负”习惯，但**不要强行上正下负**——当芯片底边/侧边存在电源脚、或接口顶部存在地脚时，应顺着引脚自然方向就近挂标准 `Power`/`Ground` 符号（允许侧向或向下/向上顺势摆放），**严禁为了硬凑“上正下负”画大 U 型兜底绕线或跨穿其他信号线**；同侧相邻的多组同类电源/地引脚（如 Type-C 外壳 `EH 1~4`、IC 相邻 `VDD`/`GND` 脚）优先用短总线合并后共用一个标准符号；**夹缝避让**：若 `GND`/`Power` 引脚夹在密集信号脚之间，先将引线顺势拉出空旷外侧后再挂符号，避免压线盖字。
3. **虚线功能分区框 + 中文批注与分级图例**：按功能域使用**虚线矩形框（`lineType: 1`）**清晰隔离，严禁重叠；**原理图主标题、模块标题与工程注释默认使用简体中文**（芯片型号、网络名、计算公式保留英文）；参考 ST 4 色图例（蓝=说明、青=丝印、红=警告、黄=Layout 约束）与 TI 三类批注（`Review Note` / `Layout Note` / `PCB Note`），关键防护器件标注红框警示（如 Radxa `DO NOT DELETE TVS`）。
4. **电源网名必须带电压语义与载流标注**：禁止笼统裸用 `VCC` / `VDD`；统一采用 `VBUS_5V`、`VDD_5V_SYS`、`VDD_3V3_SYS`、`VDD_1V8`、`VBAT_3V7` 等自解释命名，并在电源输出端标注额定电流（如 `5V @ 3A`、`3V3 2A Max`）。
5. **低有效与差分对统一命名**：低有效使能/复位/中断/开漏信号统一以 `_N`、`*` 或 `#` 结尾（如 `SYS_RST*`、`PHY_RSTN`、`CHRG#`）；高速差分线严格成对命名（`_DP/_DN`、`_P/_N`、`+/-`）并注明目标阻抗与等长公差（如 `Impedance [85..95Ω], Tolerance=0.2mm`）。
6. **短线 + 托线网标 + 同模块就近硬连 + 多子符号拆解**：
   - **同模块电源与去耦电容阵必须就近实线硬连**：芯片 `VDD/3V3` 直接用实线连接并联去耦电容（如 `10µF + 100nF`）与 RC 复位回路，共用 1 个标准 `Power` 符号与 1 个标准 `Ground` 符号（方向顺势自然摆放即可，不必强行折成大 U 型），严禁拆成各自挂孤立电源标的碎片孤岛；
   - **网标完整落在绿色导线内（绝不飘出线外）**：信号导线长度须按网标字符数拉长（`≥ 40~60` 源单位），并将 `NetLabel` 锚点落在导线内部点，让文字稳稳靠在绿线上；
   - **合并总线 T 型节点电气导通**：使用 `sch_PrimitiveWire.create`（自动生成红点 Junction 且不印冗余蓝字）连接多脚合并总线，确保 0 `SHOWDANDLING` / 0 `SHOWFLOATING`；
   - 高引脚 MCU/SoC 按功能拆为多子符号（参考 Nordic `U1A Power/RF/USB`、`U1B Port 0`、`U1C Port 1`），避免巨无霸方块导致满屏飞线。
7. **关键参数、真实型号、公式与真值表原位标注**：IC/模组图面**必须显示真实芯片型号**（若立创库把 `值` 填成了 `2.4GHz` 等非型号参数，必须用 `modify({ name })` 改为真实型号如 `ESP32-S3-WROOM-1-N16R8`）；充电芯片标注 `I_CHG = 1200V / R_PROG`，DC-DC 标注 `V_OUT = V_REF * (1 + R_FB_H / R_FB_L)`，限流开关标注 `I_LIM(A) = 6800 / R_SET(Ω)`，I2C 芯片标注 `I2CADDR: 7'hXX`，自动下载/BOOT MODE/BOARD ID 旁直接内嵌真值表与 ADC 配置表。
8. **多路电源防倒灌保护（乐鑫/树莓派/Nordic/Coral 铁律）**：只要存在 ≥2 路外部供电输入（双 USB、USB + 电池/DC Jack），严禁直接并入同一电源轨，必须经低正向压降肖特基（`1N5819` / `NSR0620P2T5G`）、理想二极管（`AO3401A` / `MAX40200`）或优先级 Power MUX（`TPS2121`）隔离。
9. **ESP32 / Nordic 最小系统硬性外围**：ESP32 的 `CHIP_PU/EN` 必配 `10kΩ + 0.1~1µF` 上电延迟 RC；无源晶振（32MHz/40MHz/32.768kHz）两侧必配负载电容（12pF~22pF）；低功耗 BLE 主控在 `VDD` 串接 `SB` 焊桥或 `0Ω` 电阻以便微安级电流实测，未使用射频脚接 `49.9Ω` 终端电阻。
10. **STM32 `VCAP` 与最小系统铁律（ST 官方铁律）**：STM32 每组 `VDD/VSS` 配 `100nF` + `4.7µF` 储能，`NRST` 接 `100nF`，`BOOT0` `10kΩ` 下拉；所有 `VCAP`/`VCAP1`/`VCAP2` 引脚必须接 `2.2µF` 低 ESR (`<600mΩ`) 陶瓷电容到 `GND`，**严禁短接 3V3**。
11. **双向电平转换器严格遵守 `VCCA <= VCCB`（Radxa/TI/Coral 铁律）**：使用 `TXS0104` / `TXB0108` / `UM3204` / `NLSX4378` / `RS0102` 时，低压侧电源引脚（`VCCA`/`VL`）电压必须 ≤ 高压侧（`VCCB`/`VCC`），严禁反接导致内部体二极管导通烧毁低压 SoC。
12. **LDO 高压差热耗散校核（TI 官方铁律）**：当线性稳压器压差 `VIN - VOUT >= 4V`（如 `12V→3.3V`）时，必须在原理图旁按 `P = (VIN - VOUT) * I_LOAD`、`ΔT = P * RθJA` 校核温升；负载 >100mA 时改用同步降压 DC-DC。
13. **MicroSD / TF 卡座必须配齐上拉电阻与 ESD（乐鑫/ST/TI/Radxa 铁律）**：`CMD` 与 `DAT0~DAT3` 必须加 `10kΩ~51kΩ` 上拉电阻至 SDIO 电源轨，并建议串 `22Ω~33Ω` 阻尼电阻 + 低容 ESD（`EMIF06` / `TPD1E1B04` / `ESD5311N`）。
14. **外露高速接口必加低容 ESD 与磁珠**：所有通信型 USB/Type-C、以太网、HDMI 口紧贴母座加低结电容 TVS/ESD（`PRTR5V0U2X` / `USBLC6` / `ECMF02` / `LESD5D5.0CT1G`），USB 入口建议配合磁珠滤波与测试点。
15. **模拟地单点桥接与 Kelvin 远端采样**：含音频/高精度 ADC 时使用 `AGND` 与 `GND` 经 `0Ω` 单点桥接；大电流 Buck 反馈采样点采用 `*Shortpad` / Kelvin 走线；关键量产测试点集中管理。
16. **严禁悬空与无确认直改**：所有刻意未用引脚必须显式标 `No-Connect`（并参考 Nordic 在 Cover 页说明 `No ERC` 图例），保证原生严格 DRC = 0 Error / 0 Warning；修改已有工程前务必 `--dry-run` 并留存快照。

---

## 会话窗口与工程列表防污染规范（零僵尸窗口 · 零垃圾工程铁律）

驱动嘉立创 EDA CLI 时，AI Agent 必须严格管理窗口与工程生命周期，防止在用户桌面堆出一堆多余窗口或把工作区工程列表刷满垃圾工程：

1. **审图/修图/美化严禁新开窗口或新建工程**：执行 `inspect` / `audit` / `fix` / `style` 时，一律通过 `schguard sessions` 复用用户已打开的活跃会话与当前工程（或离线直读 `.eprj3`），绝不调用 `lceda-pro open` 或 `createProject`。
2. **同一设计严格「单工程复用」（禁止每次迭代刷时间戳工程）**：
   - 同一设计项目只允许创建 **1 个工程**；后续修改/优化必须在该工程内**原地增量修改**，或通过 `copySchematicPage` / 新建图页保留版本（待客户端 CLI 开放版本控制接口后优先使用「创建节点/分支」），严禁每改一版就 `createProject(..., timestamp)` 刷出一堆历史垃圾工程；
   - 自动化 E2E/探测临时工程必须在 `finally` 块中调用 `eda.dmt_Project.deleteProject(projUuid)` 自动清理。
3. **新建/迭代原理图遵守「单窗复用」**：同一任务最多只打开 1 个 CLI 窗口；若需重启会话，先执行 `lceda-pro session close --session <oldId> --destroy` 关闭旧窗后再开新窗。
4. **临时探测与自动化测试强制 `try / finally` 销毁**：凡是用于引脚探测、E2E 回归测试的临时窗口，必须在 `finally` 块中自动销毁，且严禁对 `origin: "user"` 的用户自建窗口执行 `close --destroy`。
