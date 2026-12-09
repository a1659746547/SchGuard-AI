# SchGuard-AI — 嘉立创 EDA 跨手册深度语义审图与自动修复闭环 Agent

[![CI](https://github.com/a1659746547/SchGuard-AI/actions/workflows/ci.yml/badge.svg)](https://github.com/a1659746547/SchGuard-AI/actions/workflows/ci.yml)

> `#嘉立创EDA AI生态热身赛`
> **参赛赛道**：AI Agent 赛道（独立 CLI Agent + 零依赖 stdio MCP Server + Agent Skill + 20 项变异注入自证 + 多模型横向评测）

`SchGuard-AI` 是一款面向 **嘉立创 EDA 专业版（JLCEDA Pro / EasyEDA Pro）** 的打板前深度审图与事务化自动修复闭环 Agent。它通过嘉立创 EDA CLI API 与 `.eprj3` 工程源数据深度接入，超越原生 ERC/DRC 语法检查，自动推导整板电源树与电压域，结合确定性电气规则与跨手册大模型推理揪出“打板变砖/烧板级”隐性缺陷，并通过带快照回滚保护的补丁引擎将修复安全写回工程、重跑严格 DRC 闭环复验。

---

## 核心痛点与解决思路

嘉立创 EDA 原生原理图 DRC 擅长检测“悬空引脚、重号、断连”等语法错误，但大量致命电气逻辑硬伤仍会以 **0 Error / 0 Warning** 放行：

1. **供电与电压域不兼容**：如单节 3.7V 锂电池直驱最低 4.5V 起振的 `NE555`，或 5V / 3.3V / 1.8V 跨电压域数字信号直连无电平转换；
2. **USB-C / 电源接口与裕量不足**：如 Type-C 受电口漏接 `5.1kΩ` `CC1/CC2` 下拉电阻（导致 C-to-C 线无 5V 输出）、滤波电容额定耐压或 DC-Bias 降额裕量不足；
3. **总线协议与最小系统硬伤**：I2C 忘加上拉电阻、UART `TX-TX / RX-RX` 未交叉、MCU 电源去耦或复位滤波缺失；
4. **选型张冠李戴与极性反接**：模糊检索导致器件品类/封装与符号不符（如误将保险丝当贴片电容、二极管当三极管），或 LED / 二极管 / 防反接 MOS 方向错误；
5. **AI/人工画图杂乱、难以阅读与交接**：缺乏顶层系统框图、电源树层级混乱、功能区无虚线分组、电源/地误用普通文本网标、网络命名不规范（裸 `VCC`/`VDD`、低有效信号缺 `_N`/`*` 后缀）且无关键计算公式备注。`SchGuard-AI` 深度融合 **8 家顶级硬件大厂官方参考设计全册实读经验**（**NVIDIA `P3768-A04`/Antmicro、乐鑫 `ESP32-S3`/`ESP32-P4`、ST `STM32H747I-DISCO` 16p、Nordic `nRF52840/5340-DK` 12p、树莓派 `CM4IO/CM5IO`、TI `BeagleBone AI-64` 32p、Google Coral 19p、Radxa `ROCK 5B` 32p**），内置 8 厂独立硬件工程知识库、18 张芯片规格卡及 8 条跨大厂硬核规则（多路电源防倒灌、ESP32 EN RC 延迟、USB ESD、无源晶振负载电容、电平转换器 `VCCA≤VCCB` 防反接、STM32 `VCAP` 低 ESR 电容检查、LDO 高压差热耗校核、MicroSD 卡座上拉检查）；同时强制落实 **「左进右出、上正下负（全图强制标准 Power/Ground 符号、严禁文本网标替代地线、同侧多脚 GND/VDD 总线合并）、零僵尸窗口单窗复用」** 绘图标准，支持 SVG 系统框图与电源拓扑图自动生成、画布实景虚线分区框与公式级设计注记一键标注。

---

## 系统架构（四阶闭环）

```text
嘉立创 EDA 工程 (.eprj3 / 实时会话)
   │
   ▼ [Layer 1 · 已完成]
语义图与电源树提取引擎 (CLI Protel2 Netlist + 离线 .eprj3 + Pin Geometry)
   │  └─ 自动推导多级有向电源树 + 功能子电路切片（防撑爆大模型上下文）
   ▼ [Layer 2 · 已完成]
双引擎深度审查 (6 大电气规则 + 第 7 域大厂可读性规范 + Datasheet Spec Card + 10 家 LLM)
   │  └─ 自动输出大厂风 SVG 系统架构框图、多级电源拓扑图与公式级 Design Notes
   ▼ [Layer 3 · 已完成]
事务化自动修复补丁引擎 (Patch Plan + 操作前快照 + Source API 安全重建写回)
   │
   ▼ [Layer 4 · 已完成]
闭环复验、自动回滚与大厂画布规范标注 (严格 DRC=0 + 原子回滚 + 虚线功能分区框 + 工程注记框)
```

---

## 三种使用形态（离线智能体 / 大模型增强 / Agent Skill）

`SchGuard-AI` 采用 **「独立 CLI 智能体 + 标准 Agent Skill」二合一架构**，用户可按需任选以下三种方式使用：

| 使用形态 | 是否需要外部 AI / API Key | 核心能力与适用场景 | 典型用法 |
| --- | --- | --- | --- |
| **1. 纯离线独立智能体模式**<br>（`schguard CLI` 本地确定性引擎） | **不需要**（零费用、零幻觉、毫秒级响应） | 离线直读 `.eprj3` 或直连已打开的嘉立创 EDA 窗口，完成多级电源树推导、7 大域确定性审图（含 8 厂规则 + 18 张芯片规格卡）、SVG 电源拓扑 HTML 报告、事务化自动修图（带快照回滚）与大厂虚线框美化 | `schguard audit --session <id> --style-audit --format html`<br>`schguard fix --session <id> --apply --nvidia-style` |
| **2. 大模型深度增强模式**<br>（`schguard CLI` 内置 10 家 LLM 直连） | **需配置 1 个模型 API Key**<br>（DeepSeek / 通义千问 / 智谱 / Kimi / 豆包 / MiniMax / OpenAI / Claude / Gemini / Grok） | 在确定性引擎基础上，自动将子电路切片 + 电源树 + 芯片规格卡送入大模型做跨手册深度语义推理，排查冷门芯片启动时序、复杂总线/协议冲突等长尾隐性坑；支持一键跑多模型横向评测榜单 | `schguard audit --session <id> --provider deepseek`<br>`schguard benchmark --providers deepseek,qwen,gemini` |
| **3. AI 助手加载 `SKILL.md` 模式**<br>（Antigravity / Claude Code / Cursor / Codex） | 复用你正在使用的 AI 助手 | **自然语言一站式审图、修图、美化，以及「从零按大厂规范画原理图」**：AI 助手加载 [SKILL.md](./SKILL.md) 后，会严格遵守跨 8 大厂 16 条铁律、上正下负标准 Power/Ground 符号、同侧多脚总线合并与单窗复用防泄漏规范，直接驱动嘉立创 EDA 画图并调用 `schguard` 自动验收 | 把 `SKILL.md` 放入助手的 `skills` 目录后直接对话：<br>「帮我审一下当前原理图并修好」或「画一张 ESP32-S3 AI 语音对话原理图」 |

---

## 快速开始

### 环境要求
- **Node.js** `>= 20.0.0`（推荐 v22/v24）
- **嘉立创 EDA 专业版桌面客户端** `>= v4.1.70`（推荐 `v4.1.117+`，支持 CLI 与 Source API）

### 安装与构建

```bash
npm install
npm run build
npm test
```

### 常用命令

```bash
# 1. 检测本地嘉立创 EDA CLI 与运行桥接状态
node dist/src/cli.js doctor

# 2. 列出当前已打开的嘉立创 EDA 会话窗口
node dist/src/cli.js sessions

# 3. 提取指定会话、离线 .eprj3 工程或 Protel2 网表的语义图、多级电源树与子电路切片
node dist/src/cli.js inspect --session <session-id>
node dist/src/cli.js inspect --eprj3 examples/case3_abnormal_eprj3/broken_board.eprj3
node dist/src/cli.js inspect --netlist examples/case1_usbc_555/board.net

# 4. 运行深度电气审图与大厂可读性规范审计，输出含 SVG 系统框图与电源拓扑图的自包含 HTML 报告
node dist/src/cli.js audit --netlist examples/case1_usbc_555/board.net --format markdown
node dist/src/cli.js audit --netlist examples/case2_mcu_multirail/board.net --style-audit --provider mock --format html --out reports/case2_nvidia.html
node dist/src/cli.js audit --eprj3 examples/case3_abnormal_eprj3/broken_board.eprj3 --format markdown

# 5. 查看支持的 10 家全球大模型厂商配置状态，一键输出跨 8 大厂原理图设计方法论指南或跑多模型榜单
node dist/src/cli.js providers
node dist/src/cli.js guide --pillar layout
node dist/src/cli.js benchmark --providers mock --out reports/benchmark.md

# 6. 事务化自动修复闭环 + 大厂风画布自动美化（支持 Dry-Run 预览、真机写回、模拟冲突自动回滚、虚线分区与工程注记）
node dist/src/cli.js fix --netlist examples/case1_usbc_555/board.net --dry-run
node dist/src/cli.js fix --eprj3 examples/case3_abnormal_eprj3/broken_board.eprj3 --dry-run
node dist/src/cli.js fix --session <session-id> --apply --nvidia-style --export-png
node dist/src/cli.js fix --session <session-id> --apply --simulate-conflict
node dist/src/cli.js style --session <session-id> --title "MY BOARD ENTERPRISE STANDARD"

# 7. 一键生成嵌入式软件开发 BSP 引脚连接与控制方式手册 / C 头文件，或反向校验固件漂移
node dist/src/cli.js pinmap --session <session-id> --format markdown --out docs/bsp/pinmap.md
node dist/src/cli.js pinmap --session <session-id> --format header --out docs/bsp/board_pins.h
node dist/src/cli.js pinmap --session <session-id> --check docs/bsp/board_pins.h

# 8. 画布缺陷红框高亮定位、20 项缺陷变异注入自证、原生零依赖 stdio MCP Server
node dist/src/cli.js highlight --session <session-id>
node dist/src/cli.js highlight --session <session-id> --clear
node dist/src/cli.js mutate --out docs/MUTATION_SELF_PROOF.md
node dist/src/cli.js mcp

# 9. 一键真机端到端演示（需已打开并登录嘉立创 EDA 专业版桌面端：埋入 5 坑 → 验证回滚 → 自动修图归零 → 大厂虚线分区+注记渲染）
node scripts/e2e-live-demo.mjs
```

---

## 四组可运行测试案例与预期结果（`examples/`）

| 测试案例 | 场景类型 | 一键运行命令 | 预期结果 |
| --- | --- | --- | --- |
| **[案例 1](./examples/case1_usbc_555/README.md)**<br>Type-C 锂电 555 呼吸灯板 | 正常 · 电源与接口排雷 | `node dist/src/cli.js audit --netlist examples/case1_usbc_555/board.net` | 自动推导 `VBUS_5V → TP4056 → VBAT → SW1 → VCC` 多级电源树；精准检出 5 类（6 条）Critical 缺陷（缺 CC1/CC2 5.1kΩ、3.7V 驱 NE555 欠压、4V 电容过压、F0805 保险丝误当电容、LED1 反接）并全部生成自动补丁 |
| **[案例 2](./examples/case2_mcu_multirail/README.md)**<br>多压域 STM32+FUSB302 综合板 | 正常 · 复杂多压域 MCU | `node dist/src/cli.js audit --netlist examples/case2_mcu_multirail/board.net --style-audit --provider mock --format html --out reports/case2_nvidia.html` | 自动推导 `VBUS_5V → AMS1117-3.3 → 3V3`；检出 5V/3.3V 跨压域直连、I2C 缺上拉、UART TX-to-TX/RX-to-RX 冲突、STM32 缺去耦电容及跨手册 LLM 补充的 `BOOT0` 提醒 |
| **[案例 3](./examples/case3_abnormal_eprj3/README.md)**<br>残缺 `.eprj3` 工程与空图边界 | 异常 · 鲁棒性与降级 | `node dist/src/cli.js audit --eprj3 examples/case3_abnormal_eprj3/broken_board.eprj3` | 无需启动 EDA 离线直读 `.eprj3`/`.esch2`；检出悬空 `CC2` 与错阻值 `10kΩ` 的 `R1`（规划原地换 `5.1kΩ`），对无耐压私有符号 `C99` 保守降级提示 `DATA-MISSING-METADATA`；空工程返回 0 报错 |
| **[案例 4](./examples/case4_esp32_ble_iot/README.md)**<br>ESP32-S3 + Nordic BLE 双 USB-C 板 | 跨 8 大厂 · 物联网与射频规范 | `node dist/src/cli.js audit --netlist examples/case4_esp32_ble_iot/board.net --style-audit --provider mock --format html --out reports/case4_esp32_ble.html` | 精准检出双 USB-C 并联无防倒灌（`PWR-MULTI-INPUT-BACKFEED`）、ESP32 `CHIP_PU` 缺 RC 延迟复位（`MCU-ESP-EN-RC-MISSING`）、USB D+/D- 缺 ESD（`USB-ESD-MISSING`）、32MHz 无源晶振缺负载电容（`XTAL-LOAD-CAP-MISSING`），并生成 DC-DC/ESP32/BLE 跨大厂工程注记 |
| **[案例 5](./examples/case5_stm32_sd_levelshift/README.md)**<br>STM32H7 + 电平转换 + 12V LDO + MicroSD | 跨 8 大厂 · 工业级深水区排雷 | `node dist/src/cli.js audit --netlist examples/case5_stm32_sd_levelshift/board.net --style-audit --format html --out reports/case5_stm32_industrial.html` | 精准检出 `UM3204H` `VCCA(3.3V)>VCCB(1.8V)` 反接（`LEVEL-SHIFTER-RAIL-INVERTED`）、`STM32H747` `VCAP1` 缺低 ESR 电容（`MCU-STM32-VCAP-MISSING`）、`12V→3.3V` LDO 高压差发热（`PWR-LDO-HIGH-DROPOUT-HEAT`）、MicroSD 缺上拉（`SD-CARD-PULLUP-MISSING`） |

---

## 真机闭环实测对比（嘉立创 EDA 专业版 v4.1.117 · 含 NVIDIA 大厂规范渲染）

在原生严格 DRC 返回 **0 Error** 的情况下，`SchGuard-AI` 自动检出全部 **5 项打板变砖级致命缺陷**（`USB1.CC1/CC2` 缺 `5.1kΩ` 下拉、`U2` 单节 3.7V 锂电直驱最低 4.5V `NE555P` 欠压、`C5` 误绑 `F0805` 保险丝、`LED1` 阳阴极反接），先通过模拟冲突验证 **100% 无损原子回滚**，再经事务化引擎自动写回后达成 **Critical `5 → 0` · 审图总发现 `0` · 原生严格 DRC `0 Error / 0 Warning`**，并一键叠加 **NVIDIA `P3768-A04` 风格大厂可读性标注**（居中黑体页标题、零重叠多色功能模块虚线分组框、自动补丁隔离区、右上角电源拓扑与公式级工程注记框）：

| 修复前（无分区、无注记，原生 DRC 放行 5 项致命硬伤） | 修复并规范化后（5 坑全清零 + 大厂虚线模块分区 + 电源拓扑与公式注记，DRC=0） |
| --- | --- |
| ![修复前原理图](./docs/assets/e2e-before.png) | ![修复并规范化后原理图](./docs/assets/e2e-after.png) |

### 按 8 大厂铁律从零真机建图样板（ESP32-S3 AI 语音对话开发板）

通过 `SKILL.md` 驱动嘉立创 EDA 专业版一键生成（脚本见 [`scripts/build-esp32s3-ai-voice.mjs`](./scripts/build-esp32s3-ai-voice.mjs)）：全图强制标准 `Power`(朝上)/`Ground`(朝下/侧向) 符号、同侧多脚总线合并、6 色虚线功能分区框 + 右下大厂工程注记框，**原生严格 DRC `0 Error`，`SchGuard-AI` 审图 `0 Critical / 0 Error / 0 Warning`，可读性 `100/100`**：

![ESP32-S3 AI 语音对话开发板原理图](./docs/assets/esp32s3-ai-voice-schematic.png)

### V3 便携升级版：新增 TP4056 锂电充放电 + AO3401A 边充边用路径 + ME6211 低压差 LDO + ST7789 SPI 彩屏

同一工程内迭代版本图页 `V3_LiPo_TFT`（脚本见 [`scripts/build-esp32s3-ai-voice-v3.mjs`](./scripts/build-esp32s3-ai-voice-v3.mjs)），支持 3.7V 锂电池无缝充放电供电与 2.0 寸 SPI 彩屏显示 AI 表情/实时字幕，原生严格 DRC **0 Error**；并已通过 `schguard pinmap` 一键导出软硬协同开发产物：
- 📘 嵌入式 BSP 引脚连接与控制手册：[`docs/bsp/esp32s3_ai_voice_v3_pinmap.md`](./docs/bsp/esp32s3_ai_voice_v3_pinmap.md)
- 💻 可直接 `#include` 的 C/C++ 引脚宏头文件：[`docs/bsp/board_pins.h`](./docs/bsp/board_pins.h)

![ESP32-S3 AI 语音对话 V3 锂电彩屏版原理图](./docs/assets/esp32s3-ai-voice-v3-lipo-tft.png)

---

## 验收目标与开发进度

详细量化验收清单与实时完成度见 **[ACCEPTANCE.md](./ACCEPTANCE.md)**：

- [x] **M1 底座**：`lceda-pro` / `easyeda-pro` 跨平台 CLI 桥接器、Protel2（含真实嘉立创 Key-Value 属性）与离线 `.eprj3`/`.esch2` 解析器、多级有向电源树与子电路切片、6 大电气规则域
- [x] **M2 跨手册 LLM 推理与多模型评测**：Datasheet Spec Card 规格卡知识库、10 家全球大模型厂商统一适配层、防幻觉双引擎合并、单文件自包含 HTML 可视化报告、一键多模型评测 Runner
- [x] **M3 事务化自动修复与回滚闭环**：Patch Plan 规划器、规避 `Source.update` 丢封装的安全重建写回、宽符号修剪与 `NetLabel` 级联保护、操作前快照与冲突 100% 原子回滚、原生严格 DRC 门禁复验
- [x] **M4~M9 跨 8 大厂规则库、原生 stdio MCP、画布高亮、双向 BSP 校验与 20 项变异注入自证（`v1.2.0`）**：100% 逐页实读 8 家大厂原版原理图，内置 18 张芯片规格卡、`SKILL.md` 16 条铁律与 5 步视觉/DRC 交付门禁；新增零依赖 **`schguard mcp`**（8 项标准化 MCP 工具）、**`schguard highlight`** 画布红框缺陷定位、**`schguard pinmap --check`** 双向固件引脚漂移校验、**`schguard mutate`** 20 项变异注入自证（**Precision 100% / Recall 100% / F1 100%**，见 [MUTATION_SELF_PROOF.md](./docs/MUTATION_SELF_PROOF.md)）与 GitHub Actions CI，全量 **40/40 自动化测试全绿**
- [ ] **终审冲刺**：填入真实 API Key 运行多厂商 `benchmark` 落盘实测榜单 + 录制全流程演示视频

---

## Agent Skill 集成

本仓库根目录内置标准 **[SKILL.md](./SKILL.md)**，可直接接入 Antigravity、Claude Code、Codex、Trae 等支持 `SKILL.md` 的 AI Agent 宿主使用。

## 开源协议

本项目基于 [Apache-2.0](./LICENSE) 协议开源。
