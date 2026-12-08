# SchGuard-AI 目标验收表

> 对应立项申报目标，供开发里程碑自检与终审核验使用。

| 编号 | 核心目标模块 | 权重 | 可量化验收标准 | 当前状态 | 验证命令 / 证据 |
| --- | --- | --- | --- | --- | --- |
| **G1** | **CLI / `.eprj3` 语义图与电源树自动重建** | 20% | 自动探测并连接 `lceda-pro` CLI，支持离线直读 `.eprj3`/`.esch2` 与实时网表提取，准确推导多级有向电源树（含充电芯片/LDO/开关）与子电路切片 | 🟢 已完成（支持 `--session` / `--eprj3` / `--netlist` 三入口与多级电源树） | `npm test` / `node dist/src/cli.js inspect --eprj3 ...` |
| **G2** | **确定性电气规则与跨 8 大厂规范引擎（7 大审查域）** | 20% | 覆盖供电电压兼容（含 LDO 压差与高压差热耗散）、Type-C/多路防倒灌/USB ESD、电平转换器 `VCCA≤VCCB`、电容耐压降额、总线协议（I2C/UART/MicroSD 上拉）、选型品类与极性、MCU 最小系统（STM32 `VCAP` / ESP32 EN RC / 无源晶振负载电容）+ 第 7 域跨 8 大厂可读性规范；检出率 ≥ 90% | 🟢 已完成（29/29 单元测试全绿，18 张芯片规格卡） | `npm test` / `node dist/src/cli.js audit --style-audit` |
| **G3** | **跨手册 LLM 深度语义审查 & 多模型适配** | 20% | 结合 Datasheet Spec Card 联合推理输出位号/网络/计算依据；同一版本与测试集实测通过 ≥ 6 家（目标 10 家）大模型厂商 | 🟡 框架已完成（待填真实 API Key 落盘多厂商线上实测报告） | `node dist/src/cli.js providers` / `benchmark` |
| **G4** | **事务化自动修复补丁、大厂规范标注与闭环复验** | 25% | 自动生成 Patch Plan 并安全写回工程（含动态空白区避让、8 脚 IC 宽符号引线修剪与 `NetLabel` 级联保护、错阻值原地替换与快照无损回滚），并支持一键绘制 NVIDIA 风格无重叠虚线模块分区框与公式级工程注记框，写回后原生严格 DRC 0 Error、缺陷清零 | 🟢 已完成（真机 5 坑含 `NE555P→TLC555QDRG4` 闭环 + 大厂虚线分区/注记渲染通过：Critical `5→0`、`findingsTotal=0`、严格 DRC `0 Error / 0 Warning`，冲突回滚 100% 像素级还原） | `npm test` / `node scripts/e2e-live-demo.mjs` / `schguard style` |
| **G5** | **Agent Skill 集成与开源复现体系** | 15% | 提供标准 `SKILL.md`（内置 8 条大厂原理图绘制黄金法则）、自包含 SVG 系统框图与电源拓扑 HTML 报告、完整中文 README、至少 3 个可运行测试案例（含正常与异常场景）与演示视频，保留连续 Git Commit | 🟡 进行中（`examples/` 3 组可运行案例、`SKILL.md` 规范与文档已齐备，待录演示视频） | `examples/case1..case3` & Git 历史 |

---

## 3 组核心测试案例规划

1. **案例 1（正常 · Type-C 锂电供电板）**：埋入缺 CC 5.1kΩ 下拉、3.7V 锂电直驱 4.5V `NE555`、VBUS 电容耐压 4V 不足、LED 极性反接、误选保险丝充当贴片电容 5 类原生 DRC 漏检缺陷。
2. **案例 2（正常 · 多电压域 MCU 综合板）**：含 `5V / 3V3 / 1V8` 多电源域与 I2C/UART 外设，埋入跨压域直连、I2C 缺上拉、UART 未交叉、MCU 缺去耦电容。
3. **案例 3（异常 · 残缺工程与写回冲突边界）**：覆盖无料号私有符号、空原理图、CLI 未连接、写回触发 DRC 冲突时的保守降级与事务回滚。
