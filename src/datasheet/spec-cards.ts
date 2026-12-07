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
    matchPattern: /\b(NE555|NA555|SA555|SE555|LM555)\b/i,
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
    matchPattern: /\b(TLC555|LMC555|ICM7555)\b/i,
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
      'VBUS 入口总电容在未协商 PD 前规范要求 ≤10µF（防浪涌冲击）'
    ],
    commonPitfalls: ['CC1/CC2 悬空或短接共用一颗 5.1kΩ 电阻均会导致 C-to-C 线缆无法供电']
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
