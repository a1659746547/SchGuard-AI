export interface VendorReferenceStandard {
  id: string;
  vendor: string;
  referenceBoards: string[];
  pagesAudited: string;
  keyDomains: string[];
  circuitPatterns: string[];
  schematicConventions: string[];
  enforcedRuleIds: string[];
}

/**
 * Cross-vendor hardware engineering standards distilled directly from 100% page-by-page
 * reading of all 8 Tier-1 official reference schematic packages:
 *  1. NVIDIA Jetson Orin Nano Carrier Board (P3768-A04) + Antmicro KiCad Baseboard
 *  2. Espressif ESP32-S3-DevKitC-1 v1.1 (2p) & ESP32-P4-Function-EV-Board v1.52 (6p)
 *  3. Nordic Semiconductor nRF52840-DK PCA10056 (6p) & nRF5340-DK PCA10095 (6p)
 *  4. Raspberry Pi CM4IO & CM5IO Rev2 (KiCad)
 *  5. Radxa / Rockchip ROCK 5B RK3588 v2.20 (32/32p)
 *  6. TI / BeagleBoard BeagleBone AI-64 TDA4VM (32/32p)
 *  7. STMicroelectronics STM32H747I-DISCO MB1248 D04 (16/16p)
 *  8. Google Coral Dev Board Mini (19/19p)
 */
export const VENDOR_REFERENCE_STANDARDS: VendorReferenceStandard[] = [
  {
    id: 'nvidia_jetson_antmicro',
    vendor: 'NVIDIA / Antmicro',
    referenceBoards: ['Jetson Orin Nano Carrier Board P3768-A04', 'Antmicro Jetson Orin Baseboard rev1.3.4'],
    pagesAudited: 'P3768-A04 全册 + Antmicro supply.kicad_sch',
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
    enforcedRuleIds: ['STYLE-AMBIGUOUS-POWER-NAME', 'STYLE-ACTIVE-LOW-SUFFIX', 'STYLE-DIFF-PAIR-NAMING']
  },
  {
    id: 'espressif_esp32',
    vendor: 'Espressif (乐鑫)',
    referenceBoards: ['ESP32-S3-DevKitC-1 v1.1', 'ESP32-P4-Function-EV-Board v1.52'],
    pagesAudited: 'ESP32-S3 (2/2p) + ESP32-P4 (6/6p)',
    keyDomains: ['Wi-Fi/BLE MCU', 'USB-C & Ideal Diode', 'SD/Audio/Ethernet PHY'],
    circuitPatterns: [
      'ESP32 系列 CHIP_PU/EN 引脚必配 RC 延迟复位电路（10kΩ 上拉 + 0.1µF~1µF 对地电容）',
      '多路 USB/5V 供电输入必加防倒灌器件（肖特基 1N5819 或 AO3401A+双三极管理想二极管）',
      'USB D+/D-/VBUS 必配低结电容 TVS/ESD（如 LESD5D5.0CT1G / ESD7951ST5G），MicroSD CMD/DAT 配 51kΩ 上拉',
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
      'USBC-CC-MISSING',
      'SD-CARD-PULLUP-MISSING'
    ]
  },
  {
    id: 'nordic_ble',
    vendor: 'Nordic Semiconductor',
    referenceBoards: ['nRF52840-DK (PCA10056 v3.0.3)', 'nRF5340-DK (PCA10095 v2.0.0)'],
    pagesAudited: 'PCA10056 (6/6 原理图页) + PCA10095 (6/6 原理图页)',
    keyDomains: ['Low-Power BLE / RF', 'Crystal & Clock', '4-Way OR-ing & uA Current Profiling'],
    circuitPatterns: [
      '4 路电源入口（VBUS/VBUS_nRF/VLi-Ion/VIN3-5V）经 4 颗 NSR0620P2T5G 肖特基 OR-ing 防倒灌，配合 TCK106AG 负载开关实现域隔离',
      'DC-DC 芯片下直接印公式：XC9236 标注 VOUT=0.8*(RFB1+RFB2)/RFB2，XC9131 标注 VOUT=0.5*(RFB1+RFB2)/RFB2',
      '32MHz 主晶振与 32.768kHz 低速晶振均配齐 12pF 负载电容；nRF52840 DCC/DEC4 配 10uH+15nH 双电感，未使用的接口芯片射频脚接 49.9Ω 终端电阻',
      'USB 入口配 PRTR5V0U2X ESD + 120Ω/0.55A 磁珠滤波 + D+/D-/VBUS 测试点；MCU 供电经 SB40/P22 焊桥专供微安级电流实测'
    ],
    schematicConventions: [
      '第 1 页 Cover 含总索引、蓝线 Harness 层次化互联与显式 No ERC 指令图例框',
      '高引脚 MCU 按功能拆分为多子符号（如 nRF5340 拆为 U1A Power/RF/USB、U1B Port 0、U1C Port 1）',
      '外部 SWD 调试线串联 150Ω 限流保护电阻，关键调试隔离点统一用 SB 焊桥标注默认通断状态'
    ],
    enforcedRuleIds: ['XTAL-LOAD-CAP-MISSING', 'MCU-DECOUPLING-MISSING', 'PWR-MULTI-INPUT-BACKFEED', 'USB-ESD-MISSING']
  },
  {
    id: 'raspberrypi_cm',
    vendor: 'Raspberry Pi (树莓派)',
    referenceBoards: ['Compute Module 4 IO Board (CM4IO)', 'Compute Module 5 IO Board (CM5IO Rev2)'],
    pagesAudited: 'CM5IO.kicad_sch + CM4IO PSUs.kicad_sch',
    keyDomains: ['Power Input Protection', 'Type-C / PCIe', 'Hierarchical KiCad'],
    circuitPatterns: [
      '直流电源入口使用理想二极管防止电源反接与倒灌',
      'USB-C 电源输入预留泄放电阻（Discharge Resistor）与过流保护开关',
      'DC-DC 与 LDO 旁直接标注输入范围与带载能力（如 +5V @ 3A PSU, 7.5V-28V Input）'
    ],
    schematicConventions: [
      '顶层页清晰列出跨页连接器索引表（Connectors: Ethernet / SDCARD / HDMI / CSI / M.2）',
      '所有未贴装器件统一标注 DNP / NC 并在原理图中说明替代条件'
    ],
    enforcedRuleIds: ['PWR-MULTI-INPUT-BACKFEED', 'USBC-CC-MISSING']
  },
  {
    id: 'radxa_rockchip',
    vendor: 'Radxa / Rockchip (瑞莎 / 瑞芯微)',
    referenceBoards: ['Radxa ROCK 5B (RK3588 v2.20)'],
    pagesAudited: '32/32 页全册实读',
    keyDomains: ['SoC Power Sequencing', 'Level Shifter & Current Limit', 'Surge TVS & Kelvin Feedback'],
    circuitPatterns: [
      '双向电平转换芯片（UM3204H 等）强制满足 VCCA <= VCCB（P5/P15 明确标注 VCCA≤VCCB），严禁高低压轨反接',
      'USB 限流开关 SY6280 显式标注限流公式 Ilim(A) = 6800 / Rset(ohm)（P23）',
      '电源入口标注红框警示 DO NOT DELETE TVS 防浪涌击穿；大电流 Buck 附 Kelvin 远端反馈走线示意图',
      'MicroSD 卡座（P26）CMD/DAT0..3 配 10kΩ 上拉 + 22Ω 串阻 + ESD5311N 静电保护'
    ],
    schematicConventions: [
      '独立页给出 Power Sequence 上电时序文本与每路 SoC 电流预算（如 5.7A / 4.83A）',
      'BOOT MODE 与 BOARD ID 均采用电阻分压 ADC 查表法，并在原理图直接嵌入配置表'
    ],
    enforcedRuleIds: ['LEVEL-SHIFTER-RAIL-INVERTED', 'SD-CARD-PULLUP-MISSING', 'STYLE-DIFF-PAIR-NAMING']
  },
  {
    id: 'ti_beagleboard',
    vendor: 'TI / BeagleBoard',
    referenceBoards: ['BeagleBone AI-64 (TDA4VM)'],
    pagesAudited: '32/32 页全册实读',
    keyDomains: ['Dual-PMIC PDN', 'LDO Thermal Dissipation', 'Level Shifting & ESD'],
    circuitPatterns: [
      'LDO 热耗散显式校核（P32 TPS74801）：计算 P = (VIN - VOUT) * I_LOAD 与温升 ΔT = P * RθJA，避免高压差 LDO 过热失效',
      '跨压域接口（P23）使用 TXS0104E / TXB0108 电平转换器并严格遵守 VCCA <= VCCB',
      'MicroSD 接口（P20）配 47kΩ 上拉 + 33Ω 串阻 + TPD1E1B04 超低容 ESD 保护'
    ],
    schematicConventions: [
      '前 4 页完整配备 TOC 目录、Revision History 变更记录、System Block Diagram 与 Dual PMIC PDN 图',
      '原理图内分三类工程批注：Review Note（审图备忘）、Layout Note（布局布线要求）、PCB Note（工艺要求）'
    ],
    enforcedRuleIds: ['PWR-LDO-HIGH-DROPOUT-HEAT', 'LEVEL-SHIFTER-RAIL-INVERTED', 'SD-CARD-PULLUP-MISSING']
  },
  {
    id: 'st_stm32',
    vendor: 'STMicroelectronics (意法半导体)',
    referenceBoards: ['STM32H747I-DISCO (MB1248 D04)'],
    pagesAudited: '16/16 页全册实读',
    keyDomains: ['STM32 Minimum System & VCAP', 'EMI/ESD Filtering', '4-Color Annotation System'],
    circuitPatterns: [
      'STM32 内核稳压引脚 VCAP/VCAP1/VCAP2（P4 & P16 ST-LINK）必须接 2.2µF 低 ESR (<600mΩ) 陶瓷电容到 GND，严禁短接 3V3',
      '每组 VDD/VSS 电源对紧贴 100nF 去耦 + 4.7µF~10µF 储能，NRST 接 100nF，BOOT0 下拉 10kΩ',
      'MicroSD 接口（P10）采用 47kΩ 上拉 + EMIF06-HSD03F3 集成 EMI/ESD 滤波器；USB 配 ECMF02 共模+ESD 滤波'
    ],
    schematicConventions: [
      '独创 4 色图例标注体系：蓝色=功能说明、青色=丝印标注、红色=安全警告、黄色=PCB Layout 约束',
      '关键高速总线旁直接标注目标阻抗与等长公差（如 Impedance [85..95Ω]、Tolerance=0.2mm）及 LED 电流计算（LED Curr=4mA）'
    ],
    enforcedRuleIds: ['MCU-STM32-VCAP-MISSING', 'MCU-MISSING-DECOUPLING', 'SD-CARD-PULLUP-MISSING', 'STYLE-DIFF-PAIR-NAMING']
  },
  {
    id: 'google_coral',
    vendor: 'Google Coral',
    referenceBoards: ['Coral Dev Board Mini'],
    pagesAudited: '19/19 页全册实读',
    keyDomains: ['Priority Power MUX & Ideal Diode', 'Power Rail Definitions', 'Kelvin Shortpad & Test Points'],
    circuitPatterns: [
      '双路供电优先级切换采用 TPS2121 Priority Power MUX（P4），辅以 MAX40200 理想二极管（P5）实现零倒灌低损耗隔离',
      '1.8V 与 3.3V 跨压域 I2C/GPIO 使用 NLSX4378 电平转换器（P8/P15），严格保证 VL(1.8V) <= VCC(3.3V)',
      '大电流 Buck 反馈采样点使用 *Shortpad 隔离实现 Kelvin 远端采样'
    ],
    schematicConventions: [
      'P1 Block Diagram、P2 Power Diagram、P5 Power Rail Definitions 表格、P18 独立 Test Point 页',
      '统一使用 *NM（Not Mounted）标注空贴件，所有测试点集中建表方便量产治具对接'
    ],
    enforcedRuleIds: ['LEVEL-SHIFTER-RAIL-INVERTED', 'PWR-MULTI-INPUT-BACKFEED', 'BUS-I2C-NO-PULLUP']
  }
];
