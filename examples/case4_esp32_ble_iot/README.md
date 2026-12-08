# 案例 4（跨 8 大厂参考设计实战 · ESP32-S3 + Nordic BLE 双 USB-C 物联网板）

本案例融合 **乐鑫 (`ESP32-S3-DevKitC-1` / `ESP32-P4`)、Nordic (`nRF52840-DK`)、树莓派 (`CM4IO/CM5IO`)、NVIDIA/Antmicro** 官方原理图经验，故意埋入 4 类 AI 与新手在 Wi-Fi/BLE 物联网板中最常踩中的隐性工程坑：

1. **双 Type-C 供电直连无防倒灌**（`PWR-MULTI-INPUT-BACKFEED`）：`USB1` 与 `USB2` 直接并联至 `VBUS_5V`，缺少肖特基 `1N5819` 或 `AO3401A` 理想二极管；
2. **ESP32-S3 `CHIP_PU` 缺少 RC 上电延迟复位电路**（`MCU-ESP-EN-RC-MISSING`）：`ESP_EN` 缺少 `10kΩ` 上拉 + `1µF` 对地电容；
3. **USB1 高速差分线 `USB_DP/USB_DN` 缺少 TVS/ESD 防护**（`USB-ESD-MISSING`）；
4. **Nordic `nRF52840` 外部 32MHz 无源晶振 `Y1` 缺少负载电容**（`XTAL-LOAD-CAP-MISSING`）。

## 一键运行

```bash
node dist/src/cli.js audit --netlist examples/case4_esp32_ble_iot/board.net --style-audit --provider mock --format html --out reports/case4_esp32_ble.html
```
