# 跨 8 大厂硬件原理图工程设计方法论指南

> 本文档由 `SchGuard-AI` 团队在 **100% 逐页实读 8 家顶级硬件大厂官方参考原理图**（累计超 120 页工业级图纸）与一线资深硬件工程师真机审图实战基础上系统提炼而成，既是硬件工程师与 AI Agent 的绘图参考手册，也已直接编码进 `SchGuard-AI` 的审图规则引擎与 `schguard guide` CLI。

## 实读参考大厂清单

| 大厂 | 实读官方参考板 | 实读覆盖 | 核心亮点 |
| --- | --- | --- | --- |
| **NVIDIA / Antmicro** | `Jetson Orin Nano P3768-A04` & `Antmicro Baseboard` | 全册 + KiCad | 顶层架构三件套、Map Legend 电源树、DC-DC 公式原位标注 |
| **Espressif (乐鑫)** | `ESP32-S3-DevKitC-1 v1.1` & `ESP32-P4-EV-Board v1.52` | 2p + 6p | EN RC 延迟、理想二极管防倒灌、自动下载真值表、`AGND/GND` 单点桥接 |
| **Nordic Semiconductor** | `nRF52840-DK (PCA10056)` & `nRF5340-DK (PCA10095)` | 6p + 6p | 4 路肖特基 OR-ing、`SB` 焊桥微安测流、MCU 多子符号拆分、Cover `No ERC` 图例 |
| **Raspberry Pi** | `CM4IO` & `CM5IO Rev2` | KiCad 全套 | 电源入口理想二极管、跨页连接器索引表、`DNP/NC` 统一规范 |
| **Radxa / Rockchip** | `ROCK 5B (RK3588 v2.20)` | **32/32 页** | `VCCA≤VCCB` 电平转换警示、`SY6280` 限流公式、红框 `DO NOT DELETE TVS`、Kelvin 反馈 |
| **TI / BeagleBoard** | `BeagleBone AI-64 (TDA4VM)` | **32/32 页** | `TPS74801` LDO 热耗校核、Dual PMIC PDN、`Review/Layout/PCB Note` 三类批注 |
| **STMicroelectronics** | `STM32H747I-DISCO (MB1248 D04)` | **16/16 页** | `VCAP` `2.2µF Low-ESR <600mΩ`、4 色图例体系、阻抗与等长公差标注 |
| **Google Coral** | `Coral Dev Board Mini` | **19/19 页** | `TPS2121` Priority Power MUX、`MAX40200` 理想二极管、`*Shortpad`、独立 `Test Point` 页 |

---

## 第一章：顶层架构先行（先画蓝图，再画电路）

大厂原理图之所以一眼就能看懂，核心秘密不是画得花哨，而是**在出现第一颗电阻电容之前，先把系统架构讲清楚**：

1. **多页工程固定「顶层四件套」**（参考 NVIDIA P3768 / TI BeagleBone / Google Coral）：
   - **Page 1：TOC 目录 + Revision History（版本变更记录）** — 列出每页功能、修订人与变更摘要；
   - **Page 2：System Block Diagram（系统功能框图）** — 用粗箭头标出核心总线（I2C/SPI/I2S/USB/MIPI/ETH）的流向与接口形态；
   - **Page 3：Power Topology / PDN（多级电源树拓扑）** — 用颜色编码 Map Legend 区分主电源、常开电源、受控电源域，注明每级输入电压、输出电压、最大电流预算（如 Radxa `5.7A / 4.83A`）和使能时序；
   - **Page 4：Power Rail Definitions / Connector Index（电源轨定义表与跨页连接器索引）**（参考 Google Coral P5 / Raspberry Pi CM5IO）。
2. **单页工程「右上/右下工程注记框」**：
   - 即使是单页小板（如 ESP32-S3 语音板），也必须在图框内辟出独立的 **POWER TOPOLOGY & ENGINEERING NOTES** 实线信息框，集中列出电源树、关键公式、引脚映射和 PCB 约束。

---

## 第二章：信号流、电源符号与模块化排版（彻底告别杂乱）

这是人工和 AI 画图最容易做丑的地方，必须严格执行以下 8 条视觉与拓扑铁律：

1. **「左进右出、自然顺流」（优先上正下负，严禁强行大 U 型绕线）**：
   - 能量与主信号流从左向右推进：外部输入口（USB-C/DC）在最左 → 电源转换（DCDC/LDO）在左中 → 核心主控（MCU/SoC）在中央 → 传感器/功放/屏幕等外设在右侧；
   - 空间充裕时优先采用“上正下负”习惯，但**不要强行上正下负**——当芯片底边/侧边存在电源脚或顶部存在地脚时，顺着引脚自然方向就近挂标准 `Power`/`Ground` 符号，严禁为凑方向画大 U 型绕线或跨穿信号线；同时禁止 4 线十字交汇打点（必须错开为两个 T 型节点）。
2. **严禁用普通文本网标代替 `GND` 或电源轨**：
   - 全图 `GND` 必须使用标准 `Ground` 三横线接地符号，`VBUS_5V`/`VDD_3V3_SYS` 必须使用标准 `Power` 符号；
   - 同侧相邻的多组同类电源/地引脚（如 Type-C 外壳 `EH 1~4`、IC 相邻 `VDD`/`GND` 脚）必须先用竖线合并为总线，再统一挂 **1 个** 标准符号。
3. **夹缝电源/地符号越界避让**：
   - 若 `GND` 脚夹在相邻 `100 mil` 间距的信号引脚之间（如 `MAX98357A` 的 `BCLK/GND/LRCLK`），严禁在信号线范围内直接塞入宽 `200 mil` 的 `Ground` 符号；必须将水平引线拉出到超过相邻信号线末端 `≥200 mil` 的空旷外侧后再挂符号或合并总线。
4. **同模块电源与去耦电容阵就近实线硬连**：
   - 严禁把芯片 `VDD` 脚和它的 `10µF + 100nF` 去耦电容拆成 3 个孤岛各自挂电源标；
   - 必须从芯片 `VDD/3V3` 脚直接拉实线连接到就近并联的去耦电容阵顶部（共用 **1 个** 朝上 `Power` 符号），电容底部横线并接共用 **1 个** 朝下 `Ground` 符号。
5. **网标完整托线（绝不飘出绿线外）**：
   - 信号引出线长度必须按网标字符数动态拉长（通常 `40~60` 源单位 = 4~6 格），网标锚点贴在导线段内部，确保蓝字 100% 稳稳落在绿色导线上，既不悬空外飘、也不压芯片引脚名。
6. **虚线功能分区框（零重叠、避让标题栏）**：
   - 按功能域用彩色虚线矩形框隔离，相邻框留出清洁间距、严禁框线相交，全部严密装在图框安全区内并避开右下角标题栏；框顶左对齐加粗模块编号与名称（如 `01. USB TYPE-C 5V INPUT & ESD`）。
7. **高引脚 IC 按功能拆分为多子符号**（参考 Nordic `nRF5340`）：
   - 超过 48~64 脚的 MCU/SoC 拆为 `U1A Power/RF/USB`、`U1B Port 0`、`U1C Port 1` 等子符号，杜绝“巨无霸方块 + 满屏飞线”。
8. **IC/模组图面必须显示真实型号**：
   - 严禁保留立创库默认把射频模组/IC 的 `值` 填成 `2.4GHz` 等无意义字段导致的图面失真，必须修改图面 `名称` 为真实型号（如 `ESP32-S3-WROOM-1-N16R8`）。

---

## 第三章：命名规范与可读性契约

| 维度 | 大厂规范（推荐） | 典型反例（禁止） |
| --- | --- | --- |
| **电源轨命名** | `VBUS_5V`、`VDD_3V3_SYS`、`VDD_1V8_IO`、`VBAT_3V7` | 裸 `VCC`、`VDD`、`PWR`（跨压域极易接错） |
| **低有效信号** | `SYS_RST_N`、`BOOT_KEY_N`、`SD_MODE#`、`CS*` | `RST`、`BOOT`、`SD_MODE`（极性不明易反相） |
| **高速差分对** | `USB_DP`/`USB_DN`、`SPK_OUTP`/`SPK_OUTN`、`ETH_TXP`/`ETH_TXN` | `USB_D1`/`USB_D2`（PCB 无法自动识别差分对） |
| **空贴与未用脚** | 统一标 `DNP` / `*NM`；未用引脚显式打 `No-Connect`（`×`） | 留空不标（引发 DRC 悬空告警或产线错贴） |

---

## 第四章：跨 8 大厂高频核心电路黄金模板（防烧板硬红线）

1. **多路电源防倒灌（乐鑫 / 树莓派 / Nordic / Google Coral）**：
   - 只要存在 ≥2 路外部供电（双 USB、USB + 锂电/DC Jack），严禁直接并入同一电源轨；
   - 低成本方案：低正向压降肖特基 OR-ing（`1N5819` / `NSR0620P2T5G`）；
   - 高效方案：PMOS 理想二极管（`AO3401A` / `MAX40200`）或优先级电源切换 MUX（`TPS2121`）。
2. **USB Type-C 受电与高速 ESD 防护（乐鑫 / ST / Nordic / NVIDIA）**：
   - `CC1` 与 `CC2` 必须**各自独立**接 `5.1kΩ (±1%)` 下拉至 `GND`（严禁共用一颗）；
   - 通信口 `D+/D-/VBUS` 紧贴母座加低结电容 ESD（`USBLC6-2SC6` / `PRTR5V0U2X` / `LESD5D5.0CT1G`，结电容 `<3pF`），VBUS 入口建议配合磁珠与测试点。
3. **DC-DC 与 LDO 热耗校核（NVIDIA / TI / Nordic / Radxa / Coral）**：
   - DC-DC 旁直接印反馈公式：`V_OUT = V_REF × (1 + R_FB_H / R_FB_L)`，大电流 Buck 采用 `*Shortpad` / Kelvin 远端采样；
   - LDO 当压差 `VIN - VOUT ≥ 4V` 时，按 TI 公式校核 `P = (VIN - VOUT) × I_LOAD`、`ΔT = P × RθJA`；负载 `>100mA` 改用同步降压 DC-DC；
   - USB Host 限流开关（`SY6280`/`SGM2576`）标注 `I_LIM(A) = 6800 / R_SET(Ω)` + `100µF` 储能电容。
4. **跨压域双向电平转换（Radxa / TI / Google Coral）**：
   - 使用 `TXS0104` / `TXB0108` / `UM3204` / `NLSX4378` / `RS0102` 时，**强制满足低压侧 `VCCA/VL ≤ 高压侧 VCCB/VCC`**，反接会导致体二极管导通烧毁低压 SoC。
5. **MCU / SoC 最小系统铁律（乐鑫 / ST / Nordic）**：
   - **ESP32 系列**：`EN (CHIP_PU)` 必配 `10kΩ` 上拉 + `0.1µF~1µF` 对地延迟电容（`τ ≈ 10ms`），`3V3` 载流 `≥500mA`；
   - **STM32 系列**：每组 `VDD/VSS` 配 `100nF` 去耦 + `4.7µF` 储能，`NRST` 接 `100nF`，`BOOT0` 接 `10kΩ` 下拉，所有 **`VCAP/VCAP1/VCAP2` 必接 `2.2µF Low-ESR (<600mΩ)` 陶瓷电容到 `GND`（严禁短接 `3V3`）**；
   - **Nordic BLE / 射频**：32MHz & 32.768kHz 无源晶振配齐 `12pF~22pF` 负载电容；主供电串 `SB` 焊桥或 `0Ω` 电阻方便微安级功耗实测；未使用的射频脚接 `49.9Ω` 终端电阻。
6. **MicroSD / TF 卡座与模拟地（乐鑫 / ST / TI / Radxa）**：
   - `CMD` 与 `DAT0~DAT3` 必配 `10kΩ~51kΩ` 上拉电阻 + 推荐 `22Ω~33Ω` 串阻 + 低容 ESD（`EMIF06` / `TPD1E1B04` / `ESD5311N`）；
   - 含音频 Codec / 高精度 ADC 时，`AGND` 与 `GND` 分区并经 `0Ω` 电阻单点桥接。

---

## 第五章：工业级工程批注与表格体系

- **ST 4 色图例体系**（`MB1248`）：蓝色 = 功能说明、青色 = 丝印标注、红色 = 安全警告、黄色 = PCB Layout 约束；
- **TI 三类工程批注**（`BeagleBone AI-64`）：`Review Note:`（审图核对点）、`Layout Note:`（走线拓扑要求）、`PCB Note:`（叠层与工艺要求）；
- **Radxa 安全红框 & 查表法**（`ROCK 5B`）：关键防护器件加红框警示（`DO NOT DELETE TVS`），`BOOT MODE` / `BOARD ID` 直接内嵌电阻分压 ADC 真值表；
- **乐鑫自动下载真值表**：`DTR/RTS → EN/IO0` 旁直接附真值表；
- **Google Coral 测试点表**：量产治具所需测试点集中建表管理。

---

## 第六章：AI Agent 自动化绘图与审图闭环门禁

1. **实测原始浮点引脚坐标（严禁四舍五入）**：放置或旋转器件后，布线必须直接使用 `getAllPinsByPrimitiveId()` 返回的原始浮点坐标（嘉立创引脚常带 `.5` 半格坐标，四舍五入会导致满屏 `SHOWDANDLING` 悬空断线）；
2. **单窗复用 + 单工程复用**：绝不反复 `open` 留僵尸窗口，绝不反复 `createProject` 刷满垃圾工程；
3. **双引擎零缺陷验收门禁**：画图或改图完成后，必须同时通过：
   - 嘉立创 EDA 原生严格 DRC = **0 Error / 0 `SHOWDANDLING` / 0 悬空 / 0 浮空**；
   - `SchGuard-AI` 深度审图（含 7 大画布美学规则） = **0 Critical / 0 Error / 0 美学硬伤**，大厂可读性与画布美学评分 **≥ 90/100**。
