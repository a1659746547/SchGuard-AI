# SchGuard-AI — 嘉立创 EDA 跨手册深度语义审图与自动修复闭环 Agent

> `#嘉立创EDA AI生态热身赛`
> **参赛赛道**：AI Agent 赛道（独立 CLI Agent + Agent Skill + 多模型横向评测）

`SchGuard-AI` 是一款面向 **嘉立创 EDA 专业版（JLCEDA Pro / EasyEDA Pro）** 的打板前深度审图与事务化自动修复闭环 Agent。它通过嘉立创 EDA CLI API 与 `.eprj3` 工程源数据深度接入，超越原生 ERC/DRC 语法检查，自动推导整板电源树与电压域，结合确定性电气规则与跨手册大模型推理揪出“打板变砖/烧板级”隐性缺陷，并通过带快照回滚保护的补丁引擎将修复安全写回工程、重跑严格 DRC 闭环复验。

---

## 核心痛点与解决思路

嘉立创 EDA 原生原理图 DRC 擅长检测“悬空引脚、重号、断连”等语法错误，但大量致命电气逻辑硬伤仍会以 **0 Error / 0 Warning** 放行：

1. **供电与电压域不兼容**：如单节 3.7V 锂电池直驱最低 4.5V 起振的 `NE555`，或 5V / 3.3V / 1.8V 跨电压域数字信号直连无电平转换；
2. **USB-C / 电源接口与裕量不足**：如 Type-C 受电口漏接 `5.1kΩ` `CC1/CC2` 下拉电阻（导致 C-to-C 线无 5V 输出）、滤波电容额定耐压或 DC-Bias 降额裕量不足；
3. **总线协议与最小系统硬伤**：I2C 忘加上拉电阻、UART `TX-TX / RX-RX` 未交叉、MCU 电源去耦或复位滤波缺失；
4. **选型张冠李戴与极性反接**：模糊检索导致器件品类/封装与符号不符（如误将保险丝当贴片电容、二极管当三极管），或 LED / 二极管 / 防反接 MOS 方向错误。

---

## 系统架构（四阶闭环）

```text
嘉立创 EDA 工程 (.eprj3 / 实时会话)
   │
   ▼ [Layer 1 · 已实现 M1]
语义图与电源树提取引擎 (CLI Protel2 Netlist + Pin Geometry + Device Metadata)
   │  └─ 自动推导电源轨/电压域 + 功能子电路切片（防撑爆大模型上下文）
   ▼ [Layer 2 · M1 确定性引擎已上线 / M2 扩展 LLM 跨手册推理]
双引擎深度审查 (6 大电气规则引擎 + Datasheet Spec Card + 多模型 LLM 推理)
   │
   ▼ [Layer 3 · M3 开发中]
事务化自动修复补丁引擎 (Patch Plan + 操作前快照 + Source API 安全写回)
   │
   ▼ [Layer 4 · M3 开发中]
闭环复验与自动回滚 (严格 DRC=0 + 网表一致性核验 + 二次语义复审 + PNG 对比)
```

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

# 3. 提取指定会话（或离线 Protel2 网表）的语义图、电源树与子电路切片
node dist/src/cli.js inspect --session <session-id>
node dist/src/cli.js inspect --netlist tests/fixtures/sample1_buggy_555.net

# 4. 运行深度电气审图并输出 Markdown / JSON 报告
node dist/src/cli.js audit --session <session-id> --format markdown
node dist/src/cli.js audit --netlist tests/fixtures/sample1_buggy_555.net --format markdown
```

---

## 验收目标与开发进度

详细量化验收清单与实时完成度见 **[ACCEPTANCE.md](./ACCEPTANCE.md)**：

- [x] **M1 底座**：`lceda-pro` / `easyeda-pro` 跨平台 CLI 桥接器、Protel2 网表解析器、电源树与电压域自动推导、子电路切片、首批 6 大审查域确定性规则与自动化测试
- [ ] **M2 跨手册 LLM 推理**：Datasheet Spec Card 规范库、多厂商 LLM 统一适配层（计划实测 10 家全球厂商）与 HTML 可视化报告
- [ ] **M3 事务化自动修复闭环**：Patch Plan 生成、基于引脚几何的安全自动布线/换料补丁、操作快照与冲突自动回滚、严格 DRC 二次复验
- [ ] **M4 测试案例与多模型横评**：完善 3 组可运行 `.eprj3` 真实工程（含正常 + 异常场景）与多模型评测榜单

---

## Agent Skill 集成

本仓库根目录内置标准 **[SKILL.md](./SKILL.md)**，可直接接入 Antigravity、Claude Code、Codex、Trae 等支持 `SKILL.md` 的 AI Agent 宿主使用。

## 开源协议

本项目基于 [Apache-2.0](./LICENSE) 协议开源。
