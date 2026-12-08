# 案例 2（正常场景）：多电压域 STM32 + FUSB302 + 5V 串口综合板

## 场景说明
包含多级电源树（`VBUS_5V → AMS1117-3.3 → 3V3`）、3.3V 主控 `STM32F103C8T6`、PD 协议芯片 `FUSB302BMPX` 与 5V USB 转串口 `CH340G` 的复杂嵌入式综合板，埋入 4 类高频跨模块硬伤：
1. `I2C1_SDA / I2C1_SCL` 漏接上拉电阻；
2. `UART1` 出现 `TX-to-TX` 与 `RX-to-RX` 未交叉直连冲突；
3. 5V `CH340G` 信号直连 3.3V `STM32F103`（跨电压域烧口风险）；
4. 主控 `STM32F103` 的 `3V3` 供电轨缺少 `100nF` 去耦电容。

## 运行命令

```bash
# 1. 提取多级电源树与功能子电路切片 JSON
node dist/src/cli.js inspect --netlist examples/case2_mcu_multirail/board.net

# 2. 双引擎审查并导出自包含 HTML 可视化报告
node dist/src/cli.js audit --netlist examples/case2_mcu_multirail/board.net --provider mock --format html --out reports/case2.html

# 3. 预览自动补丁计划（自动为 I2C 补 4.7kΩ 上拉、为 3V3 补 100nF 去耦）
node dist/src/cli.js fix --netlist examples/case2_mcu_multirail/board.net --dry-run
```

## 预期结果
- 电源树正确建立 `VBUS_5V → U4(AMS1117-3.3) → 3V3` 多级链路；
- 精准检出 `BUS-I2C-NO-PULLUP`、`BUS-UART-TX-TO-TX`、`BUS-UART-RX-TO-RX`、`PWR-CROSS-DOMAIN-IO`、`MCU-MISSING-DECOUPLING` 及跨手册 LLM 补充的 `BOOT0` 最小系统提醒；
- 跨电压域直连标记为需人工确认电平转换方案，I2C 上拉与去耦电容生成自动修复补丁。
