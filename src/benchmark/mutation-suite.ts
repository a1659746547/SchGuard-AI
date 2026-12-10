import { parseProtel2Netlist } from '../eda/netlist.js';
import { buildSemanticGraph } from '../graph/semantic-graph.js';
import { runDeterministicAudit } from '../rules/engine.js';

export interface MutationCase {
  id: string;
  name: string;
  domain: string;
  expectedRuleId: string | null; // null = golden clean control board (expect 0 critical/error/warning)
  netlist: string;
}

export interface MutationCaseResult {
  id: string;
  name: string;
  domain: string;
  expectedRuleId: string | null;
  passed: boolean;
  matchedRuleIds: string[];
  falsePositives: string[];
  durationMs: number;
}

export interface MutationSuiteReport {
  tool: string;
  version: string;
  timestamp: string;
  totalMutants: number;
  goldenCleanControls: number;
  truePositives: number;
  falseNegatives: number;
  falsePositives: number;
  precision: number;
  recall: number;
  f1Score: number;
  totalDurationMs: number;
  results: MutationCaseResult[];
}

export const MUTATION_CASES: MutationCase[] = [
  {
    id: 'G00',
    name: '黄金无缺陷基线板（假阳性对照：Type-C + 5.1kΩ CC + USBLC6 + LDO + ESP32 + EN RC + 去耦 + 晶振电容）',
    domain: 'Control (Clean)',
    expectedRuleId: null,
    netlist: `
[
USB1
TYPE-C-16P
TYPE-C-31-M-12
TYPE-C-31-M-12
]
[
R1
R0603
5.1kΩ
0603WAF5101T5E
]
[
R2
R0603
5.1kΩ
0603WAF5101T5E
]
[
D1
SOT-23-6
USBLC6-2SC6
USBLC6-2SC6
]
[
C1
C0603
10uF 25V
CL10A106KP8NNNC
]
[
U1
SOT-23-5
ME6211C33M5G-N
ME6211C33M5G-N
]
[
U2
ESP32-S3-WROOM-1
ESP32-S3-WROOM-1
ESP32-S3-WROOM-1
]
[
C2
C0603
100nF 50V
CC0603KRX7R9BB104
]
[
R3
R0603
10kΩ
0603WAF1002T5E
]
[
C3
C0603
1uF 25V
CL10A105KB8NNNC
]
(
VBUS_5V
USB1-A4 TYPEC-VBUS Power
D1-5 USBLC6-VBUS Power
C1-2 CAP-2 Passive
U1-1 ME6211-VIN Power
)
(
VDD_3V3_SYS
U1-5 ME6211-VOUT Power
U2-2 ESP32-3V3 Power
C2-2 CAP-2 Passive
R3-2 R-2 Passive
)
(
GND
USB1-A1 TYPEC-GND Power
R1-1 R-1 Passive
R2-1 R-1 Passive
D1-2 USBLC6-GND Power
C1-1 CAP-1 Passive
U1-2 ME6211-VSS Power
U2-1 ESP32-GND Power
C2-1 CAP-1 Passive
C3-1 CAP-1 Passive
)
(
USB_CC1
USB1-A5 TYPEC-CC1 Passive
R1-2 R-2 Passive
)
(
USB_CC2
USB1-B5 TYPEC-CC2 Passive
R2-2 R-2 Passive
)
(
USB_DP
USB1-A6 TYPEC-DP1 IO
D1-1 USBLC6-IO1 IO
U2-14 ESP32-IO20 IO
)
(
USB_DN
USB1-A7 TYPEC-DN1 IO
D1-3 USBLC6-IO2 IO
U2-13 ESP32-IO19 IO
)
(
ESP_EN
U2-3 ESP32-EN Input
R3-1 R-1 Passive
C3-2 CAP-2 Passive
)
`
  },
  {
    id: 'M01',
    name: 'Type-C 受电口缺失 CC1/CC2 5.1kΩ 下拉电阻',
    domain: 'Type-C / 电源接口',
    expectedRuleId: 'USBC-CC-INVALID-PULLDOWN',
    netlist: `
[
USB1
TYPE-C-16P
TYPE-C-31-M-12
TYPE-C-31-M-12
]
(
VBUS_5V
USB1-A4 TYPEC-VBUS Power
)
(
GND
USB1-A1 TYPEC-GND Power
)
(
CC1_NC
USB1-A5 TYPEC-CC1 Passive
)
(
CC2_NC
USB1-B5 TYPEC-CC2 Passive
)
`
  },
  {
    id: 'M02',
    name: '3.7V 单节锂电直驱最低 4.5V 起振的 NE555',
    domain: '电源与电压域',
    expectedRuleId: 'PWR-IC-UNDERVOLTAGE',
    netlist: `
[
U2
SOIC-8
NE555P
NE555P
]
(
VBAT_3V7
U2-8 NE555-VCC Power
)
(
GND
U2-1 NE555-GND Power
)
`
  },
  {
    id: 'M03',
    name: '5V 电源轨使用仅 4V 耐压电容（过压击穿）',
    domain: '器件降额与裕量',
    expectedRuleId: 'CAP-OVERVOLTAGE',
    netlist: `
[
C1
C0603
10uF 4V
CAP_4V
]
(
VBUS_5V
C1-2 CAP-2 Passive
)
(
GND
C1-1 CAP-1 Passive
)
`
  },
  {
    id: 'M04',
    name: '贴片保险丝误绑为贴片电容 C5（品类错选）',
    domain: '选型与极性',
    expectedRuleId: 'PART-CAP-IS-FUSE',
    netlist: `
[
C5
F0805
FUSE 500mA
F0805-500mA
]
(
VBUS_5V
C5-2 F-2 Passive
)
(
GND
C5-1 F-1 Passive
)
`
  },
  {
    id: 'M05',
    name: '电源指示灯 LED1 阳阴极反接',
    domain: '选型与极性',
    expectedRuleId: 'LED-POLARITY-REVERSED',
    netlist: `
[
LED1
LED0603
RED
LED_RED
]
(
VDD_3V3_SYS
LED1-1 LED-K Passive
)
(
GND
LED1-2 LED-A Passive
)
`
  },
  {
    id: 'M06',
    name: 'I2C 总线 SCL/SDA 缺失上拉电阻',
    domain: '总线协议',
    expectedRuleId: 'BUS-I2C-NO-PULLUP',
    netlist: `
[
U1
QFP-48
STM32F103C8T6
STM32F103C8T6
]
[
U2
QFN-14
FUSB302BMPX
FUSB302BMPX
]
(
I2C1_SCL
U1-42 STM32-PB6 IO
U2-6 FUSB302-SCL IO
)
(
I2C1_SDA
U1-43 STM32-PB7 IO
U2-7 FUSB302-SDA IO
)
`
  },
  {
    id: 'M07',
    name: 'UART 串口 TX-to-TX / RX-to-RX 未交叉直连',
    domain: '总线协议',
    expectedRuleId: 'BUS-UART-TX-TO-TX',
    netlist: `
[
U1
QFP-48
STM32F103C8T6
STM32F103C8T6
]
[
U2
SOP-16
CH340N
CH340N
]
(
UART_TX_ERR
U1-30 STM32-TX Output
U2-2 CH340-TXD Output
)
`
  },
  {
    id: 'M08',
    name: '5V 与 3.3V 跨电压域数字信号直连无电平转换',
    domain: '电源与电压域',
    expectedRuleId: 'PWR-CROSS-DOMAIN-IO',
    netlist: `
[
U1
QFP-48
STM32F103C8T6
STM32F103C8T6
]
[
U2
SOIC-8
NE555P
NE555P
]
(
VDD_3V3_SYS
U1-24 STM32-VDD Power
)
(
VBUS_5V
U2-8 NE555-VCC Power
)
(
GND
U1-23 STM32-VSS Power
U2-1 NE555-GND Power
)
(
SIG_CROSS
U1-10 STM32-PA0 IO
U2-3 NE555-OUT Output
)
`
  },
  {
    id: 'M09',
    name: 'MCU 核心供电域缺失去耦电容',
    domain: 'MCU 最小系统',
    expectedRuleId: 'MCU-MISSING-DECOUPLING',
    netlist: `
[
U1
QFP-48
STM32F103C8T6
STM32F103C8T6
]
(
VDD_3V3_SYS
U1-24 STM32-VDD Power
)
(
GND
U1-23 STM32-VSS Power
)
`
  },
  {
    id: 'M10',
    name: '双 USB-C 供电输入直接并联无防倒灌保护',
    domain: '跨大厂规范 (乐鑫/树莓派)',
    expectedRuleId: 'PWR-MULTI-INPUT-BACKFEED',
    netlist: `
[
USB1
TYPE-C-16P
TYPE-C
TYPE-C
]
[
USB2
TYPE-C-16P
TYPE-C
TYPE-C
]
(
VBUS_5V
USB1-A4 TYPEC-VBUS Power
USB2-A4 TYPEC-VBUS Power
)
`
  },
  {
    id: 'M11',
    name: 'ESP32 CHIP_PU/EN 复位脚缺失上电延迟 RC 网络',
    domain: '跨大厂规范 (乐鑫)',
    expectedRuleId: 'MCU-ESP-EN-RC-MISSING',
    netlist: `
[
U1
ESP32-S3-WROOM-1
ESP32-S3
ESP32-S3
]
(
VDD_3V3_SYS
U1-2 ESP32-3V3 Power
)
(
ESP_EN
U1-3 ESP32-EN Input
)
`
  },
  {
    id: 'M12',
    name: '外露 USB 差分数据线 D+/D- 缺失低容 ESD TVS',
    domain: '跨大厂规范 (Radxa/ST)',
    expectedRuleId: 'USB-ESD-MISSING',
    netlist: `
[
USB1
TYPE-C-16P
TYPE-C
TYPE-C
]
[
U1
ESP32-S3-WROOM-1
ESP32-S3
ESP32-S3
]
(
USB_DP
USB1-A6 TYPEC-DP1 IO
U1-14 ESP32-IO20 IO
)
(
USB_DN
USB1-A7 TYPEC-DN1 IO
U1-13 ESP32-IO19 IO
)
`
  },
  {
    id: 'M13',
    name: '无源晶振 32MHz 两侧缺失负载电容',
    domain: '跨大厂规范 (Nordic)',
    expectedRuleId: 'XTAL-LOAD-CAP-MISSING',
    netlist: `
[
Y1
SMD-3225
32MHz
XTAL-32MHz
]
[
U1
QFN-48
NRF52840
NRF52840
]
(
XC1
Y1-1 XTAL-1 Passive
U1-11 NRF-XC1 Input
)
(
XC2
Y1-3 XTAL-2 Passive
U1-12 NRF-XC2 Output
)
`
  },
  {
    id: 'M14',
    name: '双向电平转换器 VCCA(3.3V) > VCCB(1.8V) 高低压侧反接',
    domain: '跨大厂规范 (Radxa/TI)',
    expectedRuleId: 'LEVEL-SHIFTER-RAIL-INVERTED',
    netlist: `
[
U1
TSSOP-14
UM3204H
UM3204H
]
(
VDD_3V3_SYS
U1-1 UM3204H-VCCA Power
)
(
VDD_1V8
U1-14 UM3204H-VCCB Power
)
(
GND
U1-7 UM3204H-GND Power
)
`
  },
  {
    id: 'M15',
    name: 'STM32H7 VCAP1 缺失 2.2µF 低 ESR 接地电容',
    domain: '跨大厂规范 (ST)',
    expectedRuleId: 'MCU-STM32-VCAP-MISSING',
    netlist: `
[
U1
LQFP-144
STM32H747XI
STM32H747XI
]
(
VDD_3V3_SYS
U1-1 STM32-VDD Power
U1-31 STM32-VCAP1 Power
)
(
GND
U1-2 STM32-VSS Power
)
`
  },
  {
    id: 'M16',
    name: '12V → 3.3V LDO 高压差发热风险（ΔV=8.7V）',
    domain: '跨大厂规范 (TI)',
    expectedRuleId: 'PWR-LDO-HIGH-DROPOUT-HEAT',
    netlist: `
[
U1
SOT-223
AMS1117-3.3
AMS1117-3.3
]
(
VIN_12V
U1-3 AMS1117-VIN Power
)
(
VDD_3V3_SYS
U1-2 AMS1117-VOUT Power
)
(
GND
U1-1 AMS1117-GND Power
)
`
  },
  {
    id: 'M17',
    name: 'MicroSD / TF 卡座 CMD/DAT0~3 缺失上拉电阻',
    domain: '跨大厂规范 (ST/TI/Radxa)',
    expectedRuleId: 'SD-CARD-PULLUP-MISSING',
    netlist: `
[
J1
TF-PUSH
MICROSD-SLOT
TF-01A
]
[
U1
LQFP-48
STM32F103C8T6
STM32F103C8T6
]
(
SD_CMD
J1-3 SD-CMD IO
U1-10 STM32-PD2 IO
)
(
SD_D0
J1-7 SD-DAT0 IO
U1-11 STM32-PC8 IO
)
(
VDD_3V3_SYS
J1-4 SD-VDD Power
)
`
  },
  {
    id: 'M18',
    name: 'WS2812B 智能 RGB LED 接 3.3V 欠压供电（最低 3.7V）',
    domain: '实战补盲 (v1.0.1)',
    expectedRuleId: 'PWR-IC-UNDERVOLTAGE',
    netlist: `
[
LED2
LED-2020
WS2812B-2020-V6
WS2812B-2020-V6
]
(
VDD_3V3_SYS
LED2-4 WS2812B-VDD Power
)
(
GND
LED2-2 WS2812B-GND Power
)
`
  },
  {
    id: 'M19',
    name: 'P-MOS AO3401A 穿芯布线导致漏极(D)-源极(S)短接',
    domain: '实战补盲 (v1.0.2)',
    expectedRuleId: 'MOSFET-DS-SHORTED',
    netlist: `
[
Q1
SOT-23
AO3401A
AO3401A
]
(
VBAT_3V7
Q1-3 AO3401A-D Passive
Q1-2 AO3401A-S Passive
)
(
VBUS_5V
Q1-1 AO3401A-G Passive
)
`
  },
  {
    id: 'M20',
    name: 'USB D+ 串联电阻误将 2700(270Ω) 当 27Ω 选料',
    domain: '实战补盲 (v1.0.3)',
    expectedRuleId: 'USB-SERIES-RESISTOR-OUT-OF-RANGE',
    netlist: `
[
R9
R0603
270Ω
0603WAF2700T5E
]
(
USB_DP
R9-2 R-2 Passive
)
`
  },
  {
    id: 'M21',
    name: '网标拼写差一字符导致跨模块断连（I2S_SCK vs I2S_SCLK）',
    domain: '大厂规范补全 (v1.4.0)',
    expectedRuleId: 'NET-TYPO-SIMILAR-SINGLETON',
    netlist: `
[
U1
ESP32-S3-WROOM-1
ESP32-S3
ESP32-S3
]
[
MK1
INMP441
INMP441
INMP441
]
(
I2S_SCK
U1-5 ESP32-IO5 IO
)
(
I2S_SCLK
MK1-1 INMP441-SCK Input
)
`
  },
  {
    id: 'M22',
    name: '模拟地 AGND 缺失 0Ω 电阻/磁珠单点桥接至 GND（音频回路浮空）',
    domain: '大厂规范补全 (v1.4.0)',
    expectedRuleId: 'PWR-AGND-UNBRIDGED',
    netlist: `
[
U1
ESP32-S3-WROOM-1
ESP32-S3
ESP32-S3
]
[
MK1
INMP441
INMP441
INMP441
]
(
GND
U1-1 ESP32-GND Power
)
(
AGND
MK1-3 INMP441-GND Power
)
`
  },
  {
    id: 'M23',
    name: '3.3V MCU 的 I2C/状态引脚被上拉电阻误拉至 5V 轨（跨压域灌电）',
    domain: '大厂规范补全 (v1.4.0)',
    expectedRuleId: 'PWR-PULLUP-CROSS-DOMAIN',
    netlist: `
[
U1
QFP-48
STM32F103C8T6
STM32F103C8T6
]
[
R1
R0603
4.7kΩ
0603WAF4701T5E
]
(
VDD_3V3_SYS
U1-24 STM32-VDD Power
)
(
VBUS_5V
R1-2 R-2 Passive
)
(
I2C_SDA
U1-43 STM32-PB7 IO
R1-1 R-1 Passive
)
`
  }
];

export function runMutationSelfProof(): MutationSuiteReport {
  const t0 = performance.now();
  const results: MutationCaseResult[] = [];
  let truePositives = 0;
  let falseNegatives = 0;
  let falsePositives = 0;
  let goldenCleanControls = 0;

  for (const mc of MUTATION_CASES) {
    const cStart = performance.now();
    const graph = buildSemanticGraph(parseProtel2Netlist(mc.netlist), mc.id);
    const report = runDeterministicAudit(graph, mc.id);
    const activeRuleIds = [
      ...new Set(
        report.findings
          .filter((f) => f.severity === 'critical' || f.severity === 'error' || f.severity === 'warning')
          .map((f) => f.ruleId)
      )
    ];

    let passed = false;
    let fpList: string[] = [];

    if (mc.expectedRuleId === null) {
      goldenCleanControls++;
      fpList = activeRuleIds;
      falsePositives += fpList.length;
      passed = fpList.length === 0;
    } else {
      const hit = activeRuleIds.includes(mc.expectedRuleId);
      if (hit) {
        truePositives++;
        passed = true;
      } else {
        falseNegatives++;
        passed = false;
      }
    }

    results.push({
      id: mc.id,
      name: mc.name,
      domain: mc.domain,
      expectedRuleId: mc.expectedRuleId,
      passed,
      matchedRuleIds: activeRuleIds,
      falsePositives: fpList,
      durationMs: Math.round((performance.now() - cStart) * 100) / 100
    });
  }

  const totalMutants = MUTATION_CASES.length - goldenCleanControls;
  const precision = truePositives + falsePositives === 0 ? 1 : truePositives / (truePositives + falsePositives);
  const recall = totalMutants === 0 ? 1 : truePositives / totalMutants;
  const f1Score = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

  return {
    tool: 'SchGuard-AI',
    version: '1.4.0',
    timestamp: new Date().toISOString(),
    totalMutants,
    goldenCleanControls,
    truePositives,
    falseNegatives,
    falsePositives,
    precision: Math.round(precision * 10000) / 100,
    recall: Math.round(recall * 10000) / 100,
    f1Score: Math.round(f1Score * 10000) / 100,
    totalDurationMs: Math.round((performance.now() - t0) * 100) / 100,
    results
  };
}

export function renderMutationReportMarkdown(report: MutationSuiteReport): string {
  const lines: string[] = [
    '# SchGuard-AI 23 项硬件缺陷变异注入自证成绩单（Mutation Self-Proof）',
    '',
    `> 生成时间：\`${report.timestamp}\` · 引擎版本：\`v${report.version}\` · 总耗时：**${report.totalDurationMs} ms**`,
    '',
    '| 核心指标 | 实测成绩 |',
    '| --- | --- |',
    `| 注入缺陷变异体总数 (Mutants) | **${report.totalMutants}** 项 |`,
    `| 黄金无缺陷基线对照组 (Clean Control) | **${report.goldenCleanControls}** 组（假阳性：**${report.falsePositives}**） |`,
    `| 精准检出 (True Positives) | **${report.truePositives} / ${report.totalMutants}** |`,
    `| 漏报 (False Negatives) | **${report.falseNegatives}** |`,
    `| 精确率 (Precision) | **${report.precision}%** |`,
    `| 召回率 (Recall) | **${report.recall}%** |`,
    `| 综合 F1 分数 | **${report.f1Score}%** |`,
    '',
    '## 逐项变异自证清单',
    '',
    '| 编号 | 审查域 | 注入缺陷 / 对照场景 | 预期规则 ID | 实测命中 | 判定 | 耗时 |',
    '| --- | --- | --- | --- | --- | --- | --- |'
  ];

  for (const r of report.results) {
    const exp = r.expectedRuleId ? `\`${r.expectedRuleId}\`` : '`NONE (0 误报)`';
    const hit = r.matchedRuleIds.length > 0 ? r.matchedRuleIds.map((x) => `\`${x}\``).join(', ') : '`0 报错`';
    lines.push(
      `| \`${r.id}\` | ${r.domain} | ${r.name} | ${exp} | ${hit} | ${r.passed ? '✅ PASS' : '❌ FAIL'} | ${r.durationMs}ms |`
    );
  }

  return lines.join('\n');
}
