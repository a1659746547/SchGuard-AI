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

export type MethodologyPillarId =
  | 'architecture'
  | 'layout'
  | 'naming'
  | 'circuits'
  | 'annotations'
  | 'workflow';

export interface DesignMethodologyItem {
  id: string;
  pillar: MethodologyPillarId;
  pillarTitle: string;
  title: string;
  vendors: string[];
  rule: string;
  antiPattern: string;
  implementation: string;
}

/**
 * Structured 6-pillar Tier-1 schematic design methodology distilled from all 8 major vendors
 * plus senior hardware engineer review rules. Programmatically consumable by CLI (`schguard guide`),
 * HTML reports, and external AI Agents.
 */
export const SCHEMATIC_DESIGN_METHODOLOGY: DesignMethodologyItem[] = [
  {
    id: 'ARCH-01',
    pillar: 'architecture',
    pillarTitle: '1. 顶层架构先行',
    title: '多页顶层四件套与单页工程注记框',
    vendors: ['NVIDIA', 'TI', 'Google Coral', 'Espressif', 'Raspberry Pi'],
    rule: '复杂多页工程固定前置 TOC 目录 + Revision History + System Block Diagram + Power Topology (PDN)；单页工程在图框内独立设置 POWER TOPOLOGY & ENGINEERING NOTES 框。',
    antiPattern: '打开图纸直接满屏元件，没有任何框图、电源树或页索引。',
    implementation: '使用 `schguard audit --format html` 自动生成 SVG 系统框图与电源树，或用 `schguard style` 在画布叠加工程注记框。'
  },
  {
    id: 'ARCH-02',
    pillar: 'architecture',
    pillarTitle: '1. 顶层架构先行',
    title: '电源轨定义表与上电时序预算',
    vendors: ['Google Coral', 'Radxa', 'NVIDIA', 'TI'],
    rule: '明确列出每条电源轨电压范围、来源芯片、最大电流预算（如 5.7A / 4.83A）及多级使能时序关系。',
    antiPattern: '各页零散画电源芯片，评审时无法核对上游供电余量与压差。',
    implementation: '在电源页/注记框列出 `VBUS_5V -> U1 -> VDD_3V3_SYS (1A)` 链路与压差热耗。'
  },
  {
    id: 'LAY-01',
    pillar: 'layout',
    pillarTitle: '2. 信号流、电源符号与模块化排版',
    title: '左进右出、上正下负与强制标准 Power/Ground 符号',
    vendors: ['NVIDIA', 'ST', 'TI', 'Senior EE'],
    rule: '主干信号与能量从左向右流转；严禁用普通蓝色文本 NetLabel 代替 GND 或电源轨，所有 GND 用朝下 Ground 符号、电源用朝上 Power 符号，同侧多脚（如 Type-C EH1~4）竖线合并为单个符号。',
    antiPattern: '把 GND/3V3 当普通文字网标贴在芯片引脚上，或同一芯片 4 个 GND 脚画 4 个独立标签。',
    implementation: '统一调用 `addNetFlag(Power/Ground)`；同侧相邻同网脚先拉竖直合并总线再挂 1 个符号。'
  },
  {
    id: 'LAY-02',
    pillar: 'layout',
    pillarTitle: '2. 信号流、电源符号与模块化排版',
    title: '夹缝 GND 引线越界避让',
    vendors: ['Senior EE', 'ST', 'TI'],
    rule: '若 GND/Power 引脚夹在相邻 100mil 间距的信号引脚之间，严禁在信号线长度范围内直接塞入宽 200mil 的 Ground 符号，必须拉出到超过相邻信号线末端 ≥200mil 的空旷外侧后再挂符号或合并总线。',
    antiPattern: '在 BCLK 与 LRCLK 之间直接插横向 Ground 符号，上下盖线盖字。',
    implementation: '计算相邻信号线最大长度 `maxSigLen`，夹缝 GND 引线至少拉出 `maxSigLen + 20` 源单位。'
  },
  {
    id: 'LAY-03',
    pillar: 'layout',
    pillarTitle: '2. 信号流、电源符号与模块化排版',
    title: '同模块电源与去耦电容阵就近实线硬连',
    vendors: ['Senior EE', 'Espressif', 'ST', 'Nordic'],
    rule: '芯片 VDD/3V3 脚直接用实线连接就近并联的去耦电容阵（如 10µF+100nF）与 RC 复位回路，顶部共用 1 个朝上 Power 符号、底部横线并接共用 1 个朝下 Ground 符号。',
    antiPattern: '把芯片电源脚和去耦电容拆成多个孤岛，各自重复挂一堆孤立的 3V3 和 GND 符号。',
    implementation: '同一供电域去耦电容并联成组，用原生导线直接硬连至 IC 电源脚形成红点 T 型节点。'
  },
  {
    id: 'LAY-04',
    pillar: 'layout',
    pillarTitle: '2. 信号流、电源符号与模块化排版',
    title: '网标完整托线、虚线分区框与多子符号拆分',
    vendors: ['NVIDIA', 'Nordic', 'Senior EE'],
    rule: '信号引出线长度按网标字长动态拉长（≥40~60 源单位）使蓝字完整落在绿线内不外飘；按功能域画无重叠虚线分区框；高引脚 MCU 拆分为 Power/Port0/Port1 多子符号。',
    antiPattern: '短导线+超长网标悬空飘在外面；64+ 脚巨无霸芯片塞一团飞线。',
    implementation: '按 `Math.max(40, ceil(net.length * 4.5 / 10) * 10)` 确定导线长，锚点内缩至导线段内。'
  },
  {
    id: 'NAM-01',
    pillar: 'naming',
    pillarTitle: '3. 命名规范与可读性契约',
    title: '带电压语义电源轨、低有效后缀与成对差分命名',
    vendors: ['NVIDIA', 'ST', 'Radxa', 'Espressif'],
    rule: '电源轨必须包含电压（如 VDD_3V3_SYS、VBUS_5V），禁用裸 VCC/VDD；低有效信号带 _N/#/* 后缀；高速差分对严格成对命名（_DP/_DN、_P/_N）并标注目标阻抗。',
    antiPattern: '整板只有一个模糊的 VCC；低有效复位叫 RST；USB 差分叫 D1/D2。',
    implementation: '由 `STYLE-AMBIGUOUS-POWER-NAME`、`STYLE-ACTIVE-LOW-SUFFIX`、`STYLE-DIFF-PAIR-NAMING` 自动巡检。'
  },
  {
    id: 'NAM-02',
    pillar: 'naming',
    pillarTitle: '3. 命名规范与可读性契约',
    title: 'IC/模组图面显示真实型号与 DNP/No-Connect 标注',
    vendors: ['Senior EE', 'Raspberry Pi', 'Google Coral', 'Nordic'],
    rule: 'IC/射频模组图面必须显示真实型号（禁止显示立创库默认频段如 2.4GHz）；空贴件标 DNP/*NM；未用引脚显式标 No-Connect（×）。',
    antiPattern: 'ESP32-S3 模组图面上只写着 “2.4GHz”；未用引脚悬空引发 DRC 告警。',
    implementation: '由 `STYLE-IC-GENERIC-DISPLAY-NAME` 自动检出，建图时用 `modify({ name })` 修正。'
  },
  {
    id: 'CIR-01',
    pillar: 'circuits',
    pillarTitle: '4. 跨 8 大厂防烧板核心电路模板',
    title: '多路电源防倒灌与 USB-C / ESD 防护',
    vendors: ['Espressif', 'Raspberry Pi', 'Nordic', 'Google Coral', 'ST'],
    rule: '≥2 路外部电源必加肖特基 OR-ing（1N5819/NSR0620）、理想二极管（AO3401A/MAX40200）或优先级 MUX（TPS2121）；USB-C CC1/CC2 独立 5.1kΩ 1% 下拉；高速口紧贴母座加 <3pF ESD（USBLC6/PRTR5V0U2X）。',
    antiPattern: '双 USB/外部电源直接短接同一 5V 轨；CC1/CC2 共用一颗电阻或悬空；USB 数据线裸奔无 ESD。',
    implementation: '由 `PWR-MULTI-INPUT-BACKFEED`、`USBC-CC-MISSING`、`USB-ESD-MISSING` 自动拦截。'
  },
  {
    id: 'CIR-02',
    pillar: 'circuits',
    pillarTitle: '4. 跨 8 大厂防烧板核心电路模板',
    title: '电平转换 VCCA≤VCCB、LDO 热耗与 STM32 VCAP / ESP32 EN / SD 上拉',
    vendors: ['Radxa', 'TI', 'ST', 'Espressif', 'Nordic', 'Google Coral'],
    rule: '双向电平转换严格 VCCA/VL ≤ VCCB/VCC；LDO 压差 ≥4V 须按 P=(VIN-VOUT)*I 校核温升；STM32 VCAP 必接 2.2µF 低 ESR(<600mΩ) 电容至 GND（严禁接 3V3）；ESP32 EN 必配 10k+1µF RC；MicroSD CMD/DAT 必加上拉；无源晶振配齐双负载电容。',
    antiPattern: '电平转换高低压轨接反；12V 直接 AMS1117 降 3.3V 烤板；VCAP 悬空或错接 3V3；SD 卡漏上拉。',
    implementation: '由 `LEVEL-SHIFTER-RAIL-INVERTED`、`PWR-LDO-HIGH-DROPOUT-HEAT`、`MCU-STM32-VCAP-MISSING`、`MCU-ESP-EN-RC-MISSING`、`SD-CARD-PULLUP-MISSING`、`XTAL-LOAD-CAP-MISSING` 全自动拦截。'
  },
  {
    id: 'ANN-01',
    pillar: 'annotations',
    pillarTitle: '5. 工业级工程批注与表格体系',
    title: '4 色图例、三类工程批注与公式/真值表原位内嵌',
    vendors: ['ST', 'TI', 'Radxa', 'Espressif', 'Nordic', 'Google Coral'],
    rule: '采用分级颜色批注（说明/丝印/红框警告/Layout 约束）与 Review/Layout/PCB Note；在 DC-DC/充电/限流芯片旁原位印计算公式，在自动下载/BOOT MODE/BOARD ID 旁内嵌真值表与量产测试点索引。',
    antiPattern: '原理图里无任何公式、地址、阻抗或安全警告，全靠口头交接。',
    implementation: '`style-audit.ts` 自动生成芯片公式注记，`nvidia-annotator.ts` 一键渲染到画布。'
  },
  {
    id: 'WF-01',
    pillar: 'workflow',
    pillarTitle: '6. AI 自动化绘图与审图闭环门禁',
    title: '100mil 栅格、单窗单工程复用与双引擎零缺陷门禁',
    vendors: ['SchGuard-AI Standard'],
    rule: '全图严格对齐 100mil（10 源单位）整格点；同一任务单窗复用、单工程复用（严禁刷僵尸窗口与时间戳垃圾工程）；交付前必过原生严格 DRC=0 Error 与 SchGuard-AI 0 Critical/Error/Warning 门禁。',
    antiPattern: '每改一次新开一个窗口和一个新工程；只看原生 DRC 0 Error 就直接打板。',
    implementation: '内置于 `SKILL.md` 与 `SchGuard-AI` 事务化修图回滚闭环。'
  }
];

export function renderDesignGuideMarkdown(pillarFilter?: string): string {
  const items = pillarFilter
    ? SCHEMATIC_DESIGN_METHODOLOGY.filter((m) => m.pillar === pillarFilter.toLowerCase())
    : SCHEMATIC_DESIGN_METHODOLOGY;

  const lines: string[] = [
    '# SchGuard-AI 跨 8 大厂原理图工程设计方法论指南',
    '',
    `> 覆盖厂商：${VENDOR_REFERENCE_STANDARDS.map((v) => v.vendor).join(' · ')}`,
    `> 共收录 **${items.length}** 条核心工程方法论${pillarFilter ? `（筛选维度：\`${pillarFilter}\`）` : '（6 大完整维度）'}`,
    ''
  ];

  const grouped = new Map<string, DesignMethodologyItem[]>();
  for (const item of items) {
    const arr = grouped.get(item.pillarTitle) || [];
    arr.push(item);
    grouped.set(item.pillarTitle, arr);
  }

  for (const [pillarTitle, list] of grouped.entries()) {
    lines.push(`## ${pillarTitle}`, '');
    for (const item of list) {
      lines.push(`### [${item.id}] ${item.title}`);
      lines.push(`- **来源大厂**：${item.vendors.join(' / ')}`);
      lines.push(`- **工程规范**：${item.rule}`);
      lines.push(`- **典型反例**：${item.antiPattern}`);
      lines.push(`- **落地方式**：${item.implementation}`);
      lines.push('');
    }
  }

  return lines.join('\n');
}

