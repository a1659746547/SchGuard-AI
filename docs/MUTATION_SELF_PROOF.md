# SchGuard-AI 23 项硬件缺陷变异注入自证成绩单（Mutation Self-Proof）

> 生成时间：`2026-12-10T03:09:05.437Z` · 引擎版本：`v1.4.0` · 总耗时：**16.99 ms**

| 核心指标 | 实测成绩 |
| --- | --- |
| 注入缺陷变异体总数 (Mutants) | **23** 项 |
| 黄金无缺陷基线对照组 (Clean Control) | **1** 组（假阳性：**0**） |
| 精准检出 (True Positives) | **23 / 23** |
| 漏报 (False Negatives) | **0** |
| 精确率 (Precision) | **100%** |
| 召回率 (Recall) | **100%** |
| 综合 F1 分数 | **100%** |

## 逐项变异自证清单

| 编号 | 审查域 | 注入缺陷 / 对照场景 | 预期规则 ID | 实测命中 | 判定 | 耗时 |
| --- | --- | --- | --- | --- | --- | --- |
| `G00` | Control (Clean) | 黄金无缺陷基线板（假阳性对照：Type-C + 5.1kΩ CC + USBLC6 + LDO + ESP32 + EN RC + 去耦 + 晶振电容） | `NONE (0 误报)` | `0 报错` | ✅ PASS | 10.4ms |
| `M01` | Type-C / 电源接口 | Type-C 受电口缺失 CC1/CC2 5.1kΩ 下拉电阻 | `USBC-CC-INVALID-PULLDOWN` | `USBC-CC-INVALID-PULLDOWN`, `NET-TYPO-SIMILAR-SINGLETON` | ✅ PASS | 0.89ms |
| `M02` | 电源与电压域 | 3.7V 单节锂电直驱最低 4.5V 起振的 NE555 | `PWR-IC-UNDERVOLTAGE` | `PWR-IC-UNDERVOLTAGE` | ✅ PASS | 0.92ms |
| `M03` | 器件降额与裕量 | 5V 电源轨使用仅 4V 耐压电容（过压击穿） | `CAP-OVERVOLTAGE` | `CAP-OVERVOLTAGE` | ✅ PASS | 0.28ms |
| `M04` | 选型与极性 | 贴片保险丝误绑为贴片电容 C5（品类错选） | `PART-CAP-IS-FUSE` | `PART-CAP-IS-FUSE` | ✅ PASS | 0.22ms |
| `M05` | 选型与极性 | 电源指示灯 LED1 阳阴极反接 | `LED-POLARITY-REVERSED` | `LED-POLARITY-REVERSED` | ✅ PASS | 0.2ms |
| `M06` | 总线协议 | I2C 总线 SCL/SDA 缺失上拉电阻 | `BUS-I2C-NO-PULLUP` | `BUS-I2C-NO-PULLUP` | ✅ PASS | 0.35ms |
| `M07` | 总线协议 | UART 串口 TX-to-TX / RX-to-RX 未交叉直连 | `BUS-UART-TX-TO-TX` | `BUS-UART-TX-TO-TX` | ✅ PASS | 0.19ms |
| `M08` | 电源与电压域 | 5V 与 3.3V 跨电压域数字信号直连无电平转换 | `PWR-CROSS-DOMAIN-IO` | `PWR-CROSS-DOMAIN-IO`, `MCU-MISSING-DECOUPLING` | ✅ PASS | 0.28ms |
| `M09` | MCU 最小系统 | MCU 核心供电域缺失去耦电容 | `MCU-MISSING-DECOUPLING` | `MCU-MISSING-DECOUPLING` | ✅ PASS | 0.12ms |
| `M10` | 跨大厂规范 (乐鑫/树莓派) | 双 USB-C 供电输入直接并联无防倒灌保护 | `PWR-MULTI-INPUT-BACKFEED` | `USBC-CC-MISSING`, `PWR-MULTI-INPUT-BACKFEED` | ✅ PASS | 0.15ms |
| `M11` | 跨大厂规范 (乐鑫) | ESP32 CHIP_PU/EN 复位脚缺失上电延迟 RC 网络 | `MCU-ESP-EN-RC-MISSING` | `MCU-MISSING-DECOUPLING`, `MCU-ESP-EN-RC-MISSING` | ✅ PASS | 0.13ms |
| `M12` | 跨大厂规范 (Radxa/ST) | 外露 USB 差分数据线 D+/D- 缺失低容 ESD TVS | `USB-ESD-MISSING` | `USBC-CC-MISSING`, `USB-ESD-MISSING` | ✅ PASS | 0.19ms |
| `M13` | 跨大厂规范 (Nordic) | 无源晶振 32MHz 两侧缺失负载电容 | `XTAL-LOAD-CAP-MISSING` | `XTAL-LOAD-CAP-MISSING` | ✅ PASS | 0.22ms |
| `M14` | 跨大厂规范 (Radxa/TI) | 双向电平转换器 VCCA(3.3V) > VCCB(1.8V) 高低压侧反接 | `LEVEL-SHIFTER-RAIL-INVERTED` | `LEVEL-SHIFTER-RAIL-INVERTED` | ✅ PASS | 0.2ms |
| `M15` | 跨大厂规范 (ST) | STM32H7 VCAP1 缺失 2.2µF 低 ESR 接地电容 | `MCU-STM32-VCAP-MISSING` | `MCU-MISSING-DECOUPLING`, `MCU-STM32-VCAP-MISSING` | ✅ PASS | 0.12ms |
| `M16` | 跨大厂规范 (TI) | 12V → 3.3V LDO 高压差发热风险（ΔV=8.7V） | `PWR-LDO-HIGH-DROPOUT-HEAT` | `PWR-LDO-HIGH-DROPOUT-HEAT` | ✅ PASS | 0.17ms |
| `M17` | 跨大厂规范 (ST/TI/Radxa) | MicroSD / TF 卡座 CMD/DAT0~3 缺失上拉电阻 | `SD-CARD-PULLUP-MISSING` | `SD-CARD-PULLUP-MISSING` | ✅ PASS | 0.39ms |
| `M18` | 实战补盲 (v1.0.1) | WS2812B 智能 RGB LED 接 3.3V 欠压供电（最低 3.7V） | `PWR-IC-UNDERVOLTAGE` | `PWR-IC-UNDERVOLTAGE` | ✅ PASS | 0.2ms |
| `M19` | 实战补盲 (v1.0.2) | P-MOS AO3401A 穿芯布线导致漏极(D)-源极(S)短接 | `MOSFET-DS-SHORTED` | `MOSFET-DS-SHORTED` | ✅ PASS | 0.42ms |
| `M20` | 实战补盲 (v1.0.3) | USB D+ 串联电阻误将 2700(270Ω) 当 27Ω 选料 | `USB-SERIES-RESISTOR-OUT-OF-RANGE` | `USB-SERIES-RESISTOR-OUT-OF-RANGE` | ✅ PASS | 0.31ms |
| `M21` | 大厂规范补全 (v1.4.0) | 网标拼写差一字符导致跨模块断连（I2S_SCK vs I2S_SCLK） | `NET-TYPO-SIMILAR-SINGLETON` | `NET-TYPO-SIMILAR-SINGLETON` | ✅ PASS | 0.15ms |
| `M22` | 大厂规范补全 (v1.4.0) | 模拟地 AGND 缺失 0Ω 电阻/磁珠单点桥接至 GND（音频回路浮空） | `PWR-AGND-UNBRIDGED` | `PWR-AGND-UNBRIDGED` | ✅ PASS | 0.12ms |
| `M23` | 大厂规范补全 (v1.4.0) | 3.3V MCU 的 I2C/状态引脚被上拉电阻误拉至 5V 轨（跨压域灌电） | `PWR-PULLUP-CROSS-DOMAIN` | `PWR-PULLUP-CROSS-DOMAIN`, `MCU-MISSING-DECOUPLING` | ✅ PASS | 0.24ms |