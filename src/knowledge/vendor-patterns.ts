export interface VendorReferenceStandard {
  id: string;
  vendor: string;
  referenceBoards: string[];
  keyDomains: string[];
  circuitPatterns: string[];
  schematicConventions: string[];
  enforcedRuleIds: string[];
}

/**
 * Cross-vendor hardware engineering standards distilled directly from 8 official
 * Tier-1 reference schematic packages:
 *  - NVIDIA Jetson Orin Nano Carrier Board (P3768-A04) + Antmicro KiCad Baseboard
 *  - Espressif ESP32-S3-DevKitC-1 v1.1 & ESP32-P4-Function-EV-Board v1.52
 *  - STMicroelectronics STM32H747I-DISCO (MB1248 D04)
 *  - Nordic Semiconductor nRF52840-DK (PCA10056) & nRF5340-DK (PCA10095)
 *  - Raspberry Pi CM4IO & CM5IO Rev2
 *  - TI / BeagleBoard BeagleBone AI-64 (TDA4VM)
 *  - Google Coral Dev Board Mini
 *  - Radxa / Rockchip ROCK 5B (RK3588 v2.20)
 */
export const VENDOR_REFERENCE_STANDARDS: VendorReferenceStandard[] = [
  {
    id: 'nvidia_jetson_antmicro',
    vendor: 'NVIDIA / Antmicro',
    referenceBoards: ['Jetson Orin Nano Carrier Board P3768-A04', 'Antmicro Jetson Orin Baseboard rev1.3.4'],
    keyDomains: ['System Architecture', 'Multi-Rail Power Tree', 'High-Speed Interfaces'],
    circuitPatterns: [
      'DC-DC 反馈分压网络显式标注公式：V_OUT = V_REF * (1 + R_FB_H / R_FB_L) 与 UVLO 阈值',
      '电源树页附带颜色编码 Map Legend（主电源/常开电源/受控电源域区分）',
      '高速接口与电源模块使用虚线框 + 粗体大标题清晰分区'
    ],
    schematicConventions: [
      '第 1-3 页固定为目录、System Block Diagram、Power Topology 拓扑图',
      '电源轨必须自解释包含电压值（如 VDD_3V3_SYS、3V3_LDO、1V8_LDO），禁用裸 VCC/VDD',
      '低有效信号强制带 * / # / _N 后缀（如 SYS_RESET*、PHY_RSTN）'
    ],
    enforcedRuleIds: ['STYLE-BARE-POWER-NAME', 'STYLE-ACTIVE-LOW-SUFFIX', 'STYLE-DIFF-PAIR-NAMING']
  },
  {
    id: 'espressif_esp32',
    vendor: 'Espressif (乐鑫)',
    referenceBoards: ['ESP32-S3-DevKitC-1 v1.1', 'ESP32-P4-Function-EV-Board v1.52'],
    keyDomains: ['Wi-Fi/BLE MCU', 'USB-C & Ideal Diode', 'Audio & Ethernet PHY'],
    circuitPatterns: [
      'ESP32 系列 CHIP_PU/EN 引脚必配 RC 延迟复位电路（10kΩ 上拉 + 0.1µF~1µF 对地电容）',
      '多路 USB/5V 供电输入必加防倒灌器件（肖特基 1N5819 或 AO3401A+双三极管理想二极管）',
      'USB D+/D-/VBUS 必配低结电容 TVS/ESD（如 LESD5D5.0CT1G / ESD7951ST5G）',
      'USB-C 受电口 CC1/CC2 严格独立 5.1kΩ (1%) 下拉；模拟地 AGND 与数字地 GND 经 0Ω 单点桥接'
    ],
    schematicConventions: [
      '第 1 页放置 Design Block 顶层系统框图',
      '在自动下载电路（DTR/RTS→EN/IO0）与 PHY Strapping 旁直接内嵌真值表与配置表',
      '电源轨旁标注额定电流上限（如 2A Max、Limit current 500mA）'
    ],
    enforcedRuleIds: [
      'MCU-ESP-EN-RC-MISSING',
      'PWR-MULTI-INPUT-BACKFEED',
      'USB-ESD-MISSING',
      'USBC-CC-MISSING'
    ]
  },
  {
    id: 'nordic_ble',
    vendor: 'Nordic Semiconductor',
    referenceBoards: ['nRF52840-DK (PCA10056 v3.0.3)', 'nRF5340-DK (PCA10095 v2.0.0)'],
    keyDomains: ['Low-Power BLE / RF', 'Crystal & Clock', 'Power Measurement'],
    circuitPatterns: [
      '32MHz 主晶振与 32.768kHz 低速晶振必须配齐对地负载电容（典型 12pF~22pF）',
      'MCU 主供电轨串联 0Ω 跳线电阻或测试点，便于整板微安级低功耗电流实测',
      'RF 天线馈线预留 π 型匹配网络与 50Ω 阻抗控制标注'
    ],
    schematicConventions: [
      '严格按功能拆页：Cover / MCU / Interface MCU / Misc / Connectors / Power Supply',
      '每个功能块标明电流域与唤醒源关系'
    ],
    enforcedRuleIds: ['XTAL-LOAD-CAP-MISSING', 'MCU-DECOUPLING-MISSING']
  },
  {
    id: 'raspberrypi_cm',
    vendor: 'Raspberry Pi (树莓派)',
    referenceBoards: ['Compute Module 4 IO Board (CM4IO)', 'Compute Module 5 IO Board (CM5IO Rev2)'],
    keyDomains: ['Power Input Protection', 'Type-C / PCIe', 'Hierarchical KiCad'],
    circuitPatterns: [
      '直流电源入口使用理想二极管防止电源反接与倒灌',
      'USB-C 电源输入视需求预留泄放电阻（Discharge Resistor）与过流保护开关',
      'DC-DC 与 LDO 旁直接标注输入范围与带载能力（如 +5V @ 3A PSU, 7.5V-28V Input）'
    ],
    schematicConventions: [
      '顶层页清晰列出跨页连接器索引表（Connectors: Ethernet / SDCARD / HDMI / CSI / M.2）',
      '所有未贴装器件统一标注 DNP / NC 并在原理图中说明替代条件'
    ],
    enforcedRuleIds: ['PWR-MULTI-INPUT-BACKFEED', 'USBC-CC-MISSING']
  },
  {
    id: 'st_ti_coral_radxa',
    vendor: 'ST / TI / Google Coral / Radxa',
    referenceBoards: [
      'ST STM32H747I-DISCO (MB1248 D04)',
      'TI BeagleBone AI-64 (TDA4VM)',
      'Google Coral Dev Board Mini',
      'Radxa ROCK 5B (RK3588 v2.20)'
    ],
    keyDomains: ['STM32 Minimum System', 'SoC Power Sequencing', 'Differential Bus Integrity'],
    circuitPatterns: [
      'STM32 每组 VDD/VSS 对紧贴 100nF 去耦 + 4.7µF~10µF 储能，NRST 接 100nF，BOOT0 下拉 10kΩ',
      'I2C 总线必须按对应 IO 电压域接 2.2kΩ~10kΩ 上拉电阻，禁止跨压域直接上拉',
      '差分信号严格成对命名（_P/_N、_DP/_DN 或 +/-）并标注目标差分阻抗（90Ω USB / 100Ω MIPI/ETH）'
    ],
    schematicConventions: [
      '信号流严格左进右出，电源符号朝上、GND 符号朝下，禁止斜线交叉穿越器件符号',
      '复杂多引脚芯片按功能拆分为多子符号（Power / IO / Analog / HighSpeed）'
    ],
    enforcedRuleIds: ['MCU-DECOUPLING-MISSING', 'BUS-I2C-NO-PULLUP', 'IO-CROSS-VOLTAGE-DOMAIN', 'STYLE-DIFF-PAIR-NAMING']
  }
];
