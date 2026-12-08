export interface DatasheetSpecCard {
  id: string;
  matchPattern: RegExp;
  displayName: string;
  category: string;
  supplyMinV: number;
  supplyMaxV: number;
  ioMaxV?: number;
  fiveVoltTolerantPins?: boolean;
  requiredPeripherals: string[];
  commonPitfalls: string[];
  recommendedReplacement?: string;
}

export const BUILTIN_SPEC_CARDS: DatasheetSpecCard[] = [
  {
    id: 'NE555_BIPOLAR',
    matchPattern: /\b(NE555|NA555|SA555|SE555|LM555)/i,
    displayName: 'NE555 / LM555 双极型定时器',
    category: 'Timer IC',
    supplyMinV: 4.5,
    supplyMaxV: 16.0,
    requiredPeripherals: ['CONT (Pin 5) 建议经 100nF 电容接地', 'VDD/GND 间需 100nF 去耦电容'],
    commonPitfalls: ['最低工作电压 4.5V，无法直接由单节 3.7V 锂电池 (3.0~4.2V) 稳定驱动'],
    recommendedReplacement: 'TLC555QDRG4 (C7707, 2V~15V CMOS)'
  },
  {
    id: 'TLC555_CMOS',
    matchPattern: /\b(TLC555|LMC555|ICM7555)/i,
    displayName: 'TLC555 / ICM7555 低压 CMOS 定时器',
    category: 'Timer IC',
    supplyMinV: 2.0,
    supplyMaxV: 15.0,
    requiredPeripherals: ['VDD/GND 需 100nF 去耦', 'CONT 引脚建议接 100nF 到 GND'],
    commonPitfalls: ['输出拉电流能力小于灌电流，驱动大电流负载时应使用三极管/MOS 缓冲']
  },
  {
    id: 'TP4056_CHARGER',
    matchPattern: /\bTP4056/i,
    displayName: 'TP4056 单节锂电线性充电芯片',
    category: 'Battery Charger',
    supplyMinV: 4.0,
    supplyMaxV: 8.0,
    requiredPeripherals: [
      'PROG (Pin 2) 需接接地电阻设定电流 (Ibat = 1200V / Rprog)',
      'TEMP (Pin 1) 不接 NTC 时必须接地',
      'CE (Pin 8) 需拉高至 VCC 使能',
      'VCC 与 BAT 端均需 ≥10µF 滤波电容'
    ],
    commonPitfalls: [
      'CHRG# / STDBY# 为低有效开漏输出，指示灯阳极应经限流电阻接 VBUS，阴极接 CHRG#/STDBY#',
      '底部散热焊盘 EP 需可靠接地散热'
    ]
  },
  {
    id: 'STM32F103_MCU',
    matchPattern: /\b(STM32F103|AIR32F103|GD32F103)/i,
    displayName: 'STM32F103 / 兼容 Cortex-M3 MCU',
    category: 'MCU',
    supplyMinV: 2.0,
    supplyMaxV: 3.6,
    ioMaxV: 3.6,
    fiveVoltTolerantPins: false,
    requiredPeripherals: [
      '每组 VDD/VSS 电源对需紧贴放置 100nF 去耦电容',
      'NRST 引脚建议接 100nF 滤波电容到 GND',
      'BOOT0 引脚应通过 10kΩ 电阻下拉至 GND（避免悬空进错启动模式）'
    ],
    commonPitfalls: [
      '供电绝对最大值 4.0V，接入 5V 轨直接烧毁',
      '非 FT 标注引脚（如 PA0-PA7/PC13 等模拟通道）严禁直连 5V 信号，必须电平转换'
    ]
  },
  {
    id: 'ESP32_SOC',
    matchPattern: /\bESP32/i,
    displayName: 'ESP32 / ESP32-S3 / ESP32-C3 Wi-Fi/BLE SoC',
    category: 'MCU/SoC',
    supplyMinV: 3.0,
    supplyMaxV: 3.6,
    ioMaxV: 3.6,
    fiveVoltTolerantPins: false,
    requiredPeripherals: [
      '3V3 供电能力需 ≥500mA 并配 10µF + 100nF 去耦',
      'EN (CHIP_PU) 需 10kΩ 上拉 + 1µF 延迟复位电容'
    ],
    commonPitfalls: ['全部 GPIO 均不耐 5V，严禁直连 5V 串口或 5V 传感器']
  },
  {
    id: 'FUSB302B_PD',
    matchPattern: /\bFUSB302/i,
    displayName: 'FUSB302B USB-PD 协议 PHY',
    category: 'USB-PD PHY',
    supplyMinV: 2.7,
    supplyMaxV: 5.5,
    ioMaxV: 3.6,
    requiredPeripherals: ['I2C (SDA/SCL) 需 2.2kΩ~10kΩ 上拉至 VDDIO', 'VBUS 采样脚需注意耐压规格'],
    commonPitfalls: ['I2C 忘加上拉将导致 MCU 始终无法读取芯片 ID (0x22)']
  },
  {
    id: 'AMS1117_3V3',
    matchPattern: /\bAMS1117[-_]?3\.?3/i,
    displayName: 'AMS1117-3.3 线性稳压器 (LDO)',
    category: 'LDO',
    supplyMinV: 4.5,
    supplyMaxV: 15.0,
    requiredPeripherals: ['输出端需 10µF~22µF 电容保证环路稳定'],
    commonPitfalls: ['压差高达 1.1V~1.3V，不适合单节 3.7V 锂电池降 3.3V（压降不足会跌压）']
  },
  {
    id: 'USBC_RECEPTACLE',
    matchPattern: /TYPE-C|USB[-_]?C/i,
    displayName: 'USB Type-C 受电/通信母座',
    category: 'Connector',
    supplyMinV: 0,
    supplyMaxV: 20.0,
    requiredPeripherals: [
      '纯受电 (UFP/Sink) 设备必须在 CC1 与 CC2 上各自独立接 5.1kΩ (±1%) 下拉电阻至 GND',
      'VBUS 入口总电容在未协商 PD 前规范要求 ≤10µF（防浪涌冲击）',
      '通信型 USB-C 的 D+/D- 与 VBUS 需紧贴母座加低结电容 TVS/ESD（如 LESD5D5.0CT1G / ESD7951ST5G）'
    ],
    commonPitfalls: ['CC1/CC2 悬空或短接共用一颗 5.1kΩ 电阻均会导致 C-to-C 线缆无法供电', '多路 USB 供电直连无防倒灌会烧毁电脑 USB 口']
  },
  {
    id: 'NRF52_53_BLE',
    matchPattern: /\bNRF5[234]\d*/i,
    displayName: 'Nordic nRF52840 / nRF5340 低功耗蓝牙 SoC',
    category: 'BLE SoC',
    supplyMinV: 1.7,
    supplyMaxV: 3.6,
    ioMaxV: 3.6,
    fiveVoltTolerantPins: false,
    requiredPeripherals: [
      '32MHz 主晶振与 32.768kHz 低速晶振均需配齐对地负载电容（典型 12pF）',
      'ANT 射频引脚需 50Ω 阻抗微带线与 π 型匹配网络',
      'VDD 供电建议串联 0Ω 电阻以便微安级功耗测试（参考 Nordic PCA10056）'
    ],
    commonPitfalls: ['缺少 32MHz 负载电容会导致 BLE 频偏超标无法建立连接', 'GPIO 耐压上限为 VDD+0.3V，严禁直连 5V 电平']
  },
  {
    id: 'TLV62569_BUCK',
    matchPattern: /\bTLV62569/i,
    displayName: 'TLV62569 2A 同步降压 DC-DC (参考乐鑫 ESP32-P4)',
    category: 'DC-DC Buck',
    supplyMinV: 2.5,
    supplyMaxV: 5.5,
    requiredPeripherals: [
      'SW 端接 2.2µH 功率电感，VIN 与 VOUT 端各配 10µF~22µF 低 ESR 陶瓷电容',
      'FB 分压电阻按 V_OUT = 0.6V * (1 + R_FB_H / R_FB_L) 计算，推荐并联 22pF 前馈电容'
    ],
    commonPitfalls: ['EN 引脚不可悬空（需经 10kΩ 上拉至 VIN 或由时序控制）']
  },
  {
    id: 'ME6211_SGM2212_LDO',
    matchPattern: /\b(ME6211|SGM2212|RT9013)/i,
    displayName: 'ME6211 / SGM2212 低压差 LDO (参考乐鑫开发板)',
    category: 'LDO',
    supplyMinV: 3.5,
    supplyMaxV: 6.0,
    requiredPeripherals: ['VIN 与 VOUT 就近放置 1µF~10µF 陶瓷电容', 'EN 需经 10kΩ 上拉至 VIN 使能'],
    commonPitfalls: ['最大输入耐压通常为 6V~6.5V，严禁直接接入 9V/12V PD 电压轨']
  },
  {
    id: 'CP2102N_USB_UART',
    matchPattern: /\bCP2102/i,
    displayName: 'CP2102N USB 转串口桥接芯片 (参考 ESP32-S3-DevKitC)',
    category: 'USB-UART Bridge',
    supplyMinV: 3.0,
    supplyMaxV: 5.25,
    ioMaxV: 3.6,
    requiredPeripherals: [
      'VBUS 采样脚需通过 22.1kΩ / 47.5kΩ 分压网络接入（防 5V 过压击穿 VBUS 引脚）',
      '配合双三极管（L8050）与 DTR/RTS 组成自动下载电路时，建议在原理图旁附真值表'
    ],
    commonPitfalls: ['CP2102N 的 VBUS 检测脚在断电时直连 5V 容易超规格，必须加分压电阻']
  },
  {
    id: 'TPS2051_PWR_SWITCH',
    matchPattern: /\bTPS2051/i,
    displayName: 'TPS2051 500mA USB 主机限流配电开关 (参考 ESP32-P4)',
    category: 'Power Switch',
    supplyMinV: 2.7,
    supplyMaxV: 5.5,
    requiredPeripherals: ['OUT 端需配 100µF 储能电容应对 USB 热插拔浪涌，FLG# 需 10kΩ 上拉'],
    commonPitfalls: ['USB Host VBUS 缺少限流开关在外部短路时会拉垮整板 5V 电源']
  },
  {
    id: 'LEVEL_SHIFTER_BIDIR',
    matchPattern: /\b(TXS010[248]|TXB010[48]|UM3204|RS010[24]|NLSX4378|SN74AXC)/i,
    displayName: '双向自动电平转换器 (TXS0104 / UM3204 / NLSX4378)',
    category: 'Level Shifter',
    supplyMinV: 1.2,
    supplyMaxV: 5.5,
    requiredPeripherals: [
      '严格满足低压侧 VCCA/VL <= 高压侧 VCCB/VCC（参考 Radxa ROCK 5B P5/P15、TI BeagleBone P23、Google Coral P8）',
      'VCCA 与 VCCB 电源脚均需紧贴 100nF 去耦电容，OE 使能脚应参考 VCCA 域上拉/控制'
    ],
    commonPitfalls: [
      'VCCA 与 VCCB 接反会导致芯片内部体二极管导通、逻辑锁死甚至烧毁低压 SoC IO',
      'TXB 系列不支持开漏 I2C 总线（I2C 需选用 TXS0102/TXS0104/NLSX4378 或 BSS138 方案）'
    ]
  },
  {
    id: 'TPS2121_POWER_MUX',
    matchPattern: /\bTPS2121/i,
    displayName: 'TPS2121 优先级双路电源切换 MUX (参考 Google Coral P4)',
    category: 'Power MUX',
    supplyMinV: 2.8,
    supplyMaxV: 22.0,
    requiredPeripherals: [
      'PR1 / CP2 分压电阻设定主备电源切换优先级与欠压门限',
      'ILM 脚接对地电阻设定限流保护阈值，IN1/IN2/OUT 均配 10µF+ 滤波电容'
    ],
    commonPitfalls: ['缺少优先级电源 MUX 或理想二极管时，双 USB/外部电源同时插入会发生倒灌']
  },
  {
    id: 'MAX40200_IDEAL_DIODE',
    matchPattern: /\bMAX40200/i,
    displayName: 'MAX40200 1A 超低压降理想二极管 (参考 Google Coral P5)',
    category: 'Ideal Diode',
    supplyMinV: 1.5,
    supplyMaxV: 5.5,
    requiredPeripherals: ['EN 脚按需拉高使能，VDD/OUT 就近放置 1µF~10µF 电容'],
    commonPitfalls: ['最大耐压 5.5V，仅适用于 5V/3.3V 轨防倒灌，不可直接用于 9V~20V PD 高压母线']
  },
  {
    id: 'LOAD_SWITCH_CURRENT_LIMIT',
    matchPattern: /\b(SY6280|SGM2576|STMPS2151|TCK106AG)/i,
    displayName: '限流配电/负载开关 (SY6280 / STMPS2151 / TCK106AG)',
    category: 'Power Switch',
    supplyMinV: 2.4,
    supplyMaxV: 5.5,
    requiredPeripherals: [
      'SY6280/SGM2576 需在 OCB/ISET 脚接限流设定电阻：I_LIM(A) = 6800 / R_SET(Ω)（参考 Radxa ROCK 5B P23）',
      'TCK106AG 负载开关常配合焊桥用于低功耗子域电源隔离（参考 Nordic PCA10056/PCA10095 P6）'
    ],
    commonPitfalls: ['输出端未配足量储能电容或 R_SET 阻值过大导致外设上电瞬间误触发过流保护']
  },
  {
    id: 'HIGH_SPEED_ESD_ARRAY',
    matchPattern: /\b(PRTR5V0U2X|USBLC6|ECMF02|EMIF06|ESD5311|TPD1E1B04|LESD5D5)/i,
    displayName: '高速接口低结电容 ESD / EMI 阵列 (参考 Nordic / ST / TI / Radxa)',
    category: 'ESD / TVS',
    supplyMinV: 0,
    supplyMaxV: 5.5,
    requiredPeripherals: [
      '必须紧贴 USB/MicroSD/HDMI 连接器入口放置，接地过孔就近回主地平面',
      'USB 2.0/SDIO 高速线应选用结电容 <1pF~3pF 的低容 ESD 器件'
    ],
    commonPitfalls: ['将普通高容值 TVS (>30pF) 误用于 USB D+/D- 或 MIPI 差分线会严重劣化眼图导致通信失败']
  }
];

export function matchSpecCardsForComponents(
  components: Array<{ designator: string; partName: string; value: string; footprint: string }>
): Array<{ designator: string; card: DatasheetSpecCard }> {
  const matched: Array<{ designator: string; card: DatasheetSpecCard }> = [];
  for (const c of components) {
    const text = `${c.partName} ${c.value} ${c.footprint}`;
    for (const card of BUILTIN_SPEC_CARDS) {
      if (card.matchPattern.test(text)) {
        matched.push({ designator: c.designator, card });
        break;
      }
    }
  }
  return matched;
}
