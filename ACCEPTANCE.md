# SchGuard-AI 目标验收表

> 对应立项申报目标，供开发里程碑自检与终审核验使用。

| 编号 | 核心目标模块 | 权重 | 可量化验收标准 | 当前状态 | 验证命令 / 证据 |
| --- | --- | --- | --- | --- | --- |
| **G1** | **CLI / `.eprj3` 语义图与电源树自动重建** | 20% | 自动探测并连接 `lceda-pro` CLI，支持离线直读 `.eprj3`/`.esch2` 与实时网表提取，准确推导多级有向电源树（含充电芯片/LDO/开关）与子电路切片 | 🟢 已完成（支持 `--session` / `--eprj3` / `--netlist` 三入口与多级电源树） | `npm test` / `node dist/src/cli.js inspect --eprj3 ...` |
| **G2** | **确定性电气规则与跨 8 大厂规范引擎（7 大审查域 + 20 项变异自证）** | 20% | 覆盖供电电压兼容（含 LDO 压差/热耗散、WS2812B 欠压）、Type-C/防倒灌/USB ESD/USB 错阻值、电平转换 `VCCA≤VCCB`、MOSFET `D-S` 穿芯短接、电容降额、总线协议、MCU 最小系统 + 原生严格 DRC 门禁 + 第 7 域跨 8 大厂规范；20 项变异自证 F1 = 100% | 🟢 已完成（40/40 单元测试全绿，20/20 变异注入自证 100% Precision/Recall/F1，18 张芯片规格卡） | `npm test` / `schguard mutate` |
| **G3** | **跨手册 LLM 深度语义审查 & 多模型适配** | 20% | 结合 Datasheet Spec Card 联合推理输出位号/网络/计算依据；同一版本与测试集实测通过 ≥ 6 家（目标 10 家）大模型厂商，并量化低成本模型 Token 与费用 | 🟡 框架与 4 案例成本评测已完成（待填真实 API Key 落盘多厂商线上实测榜单） | `node dist/src/cli.js providers` / `benchmark` |
| **G4** | **事务化自动修复补丁、大厂规范标注与闭环复验** | 25% | 自动生成 Patch Plan 并安全写回工程（含动态空白区避让、8 脚 IC 宽符号引线修剪与 `NetLabel` 级联保护、错阻值原地替换与快照无损回滚），并支持一键绘制 NVIDIA 风格无重叠虚线模块分区框与公式级工程注记框，写回后原生严格 DRC 0 Error、缺陷清零 | 🟢 已完成（真机 5 坑闭环 + ESP32-S3 AI 语音板大厂规范建图均通过：Critical `5→0`、严格 DRC `0 Error`，冲突回滚 100% 还原） | `npm test` / `node scripts/e2e-live-demo.mjs` / `scripts/build-esp32s3-ai-voice.mjs` |
| **G5** | **Agent Skill、零依赖 stdio MCP Server、双向 BSP 协同与 CI 开源体系（`v1.2.0`）** | 15% | 提供标准 `SKILL.md`（16 条大厂铁律 + 5 步视觉/DRC 交付门禁）、零依赖 `schguard mcp`（8 工具）、画布红框高亮 `schguard highlight`、双向 `schguard pinmap --check`、GitHub Actions CI、5 组可运行案例与立项交付包 | 🟡 进行中（`v1.2.0` MCP/高亮/双向 BSP/变异自证/CI 已全部齐备，待填真实 Key 跑多模型榜单与录视频） | `schguard mcp` / `schguard mutate` / `.github/workflows/ci.yml` |

---

## 3 组核心测试案例规划

1. **案例 1（正常 · Type-C 锂电供电板）**：埋入缺 CC 5.1kΩ 下拉、3.7V 锂电直驱 4.5V `NE555`、VBUS 电容耐压 4V 不足、LED 极性反接、误选保险丝充当贴片电容 5 类原生 DRC 漏检缺陷。
2. **案例 2（正常 · 多电压域 MCU 综合板）**：含 `5V / 3V3 / 1V8` 多电源域与 I2C/UART 外设，埋入跨压域直连、I2C 缺上拉、UART 未交叉、MCU 缺去耦电容。
3. **案例 3（异常 · 残缺工程与写回冲突边界）**：覆盖无料号私有符号、空原理图、CLI 未连接、写回触发 DRC 冲突时的保守降级与事务回滚。
