# 案例 5：工业级 STM32H7 + 电平转换 + 12V LDO + MicroSD 综合板（跨 8 大厂深水区排雷）

本测试案例浓缩了从 **Radxa ROCK 5B (32p)、TI BeagleBone AI-64 (32p)、ST STM32H747I (16p)、Google Coral (19p)** 官方原版原理图中提炼的 **4 类高阶隐性致命缺陷**（原生 DRC 均无法检测）：

1. **`LEVEL-SHIFTER-RAIL-INVERTED` (Critical)**：`UM3204H` (`U3`) 将高压侧 `3V3` 错接至 `VCCA`、低压侧 `1V8` 错接至 `VCCB`，违反 `VCCA ≤ VCCB` 铁律；
2. **`MCU-STM32-VCAP-MISSING` (Critical)**：`STM32H747` (`U2`) 的 `VCAP1` 内核稳压引脚缺少 `2.2µF Low-ESR (<600mΩ)` 对地陶瓷电容；
3. **`PWR-LDO-HIGH-DROPOUT-HEAT` (Warning)**：`AMS1117-3.3` (`U1`) 直接由 `12V_IN` 线性降压至 `3V3`（压差 `8.7V`），存在严重热耗散风险；
4. **`SD-CARD-PULLUP-MISSING` (Warning)**：MicroSD 卡座 (`J1`) 的 `SD_CMD`/`SD_DAT0` 全部缺少上拉电阻，易导致读卡初始化失败。

## 一键复现命令

```bash
node dist/src/cli.js audit --netlist examples/case5_stm32_sd_levelshift/board.net --style-audit --format html --out reports/case5_stm32_industrial.html
```
