import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseProtel2Netlist } from '../src/eda/netlist.js';
import { buildSemanticGraph } from '../src/graph/semantic-graph.js';
import {
  generateBspPinMap,
  renderPinMapHeader,
  renderPinMapMarkdown
} from '../src/bsp/pinmap-generator.js';
import { mergeNativeDrcViolations, runFullAuditWithStyle } from '../src/rules/engine.js';

const ESP32_VOICE_NETLIST = `
[
U2
ESP32-S3-WROOM-1
ESP32-S3-WROOM-1-N16R8
ESP32-S3-WROOM-1-N16R8
]
[
MK1
INMP441
INMP441
INMP441
]
[
U3
TQFN-16
MAX98357A
MAX98357A
]
[
J2
HDR-1X8
ST7789_8P
ST7789_8P
]
[
SW2
SW-SMD
BOOT_SW
TS-1187A
]
[
LED2
LED0603
GREEN
LED_GREEN
]
[
R8
R0603
1k
1k
]
[
USB1
TYPE-C-16P
TYPE-C
TYPE-C-31-M-12
]
(
VDD_3V3_SYS
U2-2 ESP32-3V3 Power
MK1-4 INMP441-VDD Power
U3-7 MAX98357A-VDD Power
J2-2 ST7789-VCC Power
)
(
GND
U2-1 ESP32-GND Power
MK1-3 INMP441-GND Power
U3-3 MAX98357A-GND Power
J2-1 ST7789-GND Power
SW2-2 SW-2 Passive
LED2-1 LED-K Passive
)
(
ESP_EN
U2-3 ESP32-EN Input
)
(
I2S_MIC_WS
U2-4 ESP32-IO4 IO
MK1-2 INMP441-WS Input
)
(
I2S_MIC_SCK
U2-5 ESP32-IO5 IO
MK1-1 INMP441-SCK Input
)
(
I2S_MIC_SD
U2-6 ESP32-IO6 IO
MK1-6 INMP441-SD Output
)
(
I2S_SPK_DIN
U2-7 ESP32-IO7 IO
U3-1 MAX98357A-DIN Input
)
(
I2S_SPK_BCLK
U2-8 ESP32-IO15 IO
U3-16 MAX98357A-BCLK Input
)
(
I2S_SPK_LRC
U2-9 ESP32-IO16 IO
U3-14 MAX98357A-LRCLK Input
)
(
LCD_DC
U2-17 ESP32-IO9 IO
J2-6 ST7789-DC Input
)
(
LCD_RES_N
U2-18 ESP32-IO10 IO
J2-5 ST7789-RES Input
)
(
LCD_MOSI
U2-19 ESP32-IO11 IO
J2-4 ST7789-MOSI Input
)
(
LCD_SCLK
U2-20 ESP32-IO12 IO
J2-3 ST7789-SCLK Input
)
(
LCD_BLK
U2-21 ESP32-IO13 IO
J2-8 ST7789-BLK Input
)
(
LCD_CS_N
U2-22 ESP32-IO14 IO
J2-7 ST7789-CS Input
)
(
USB_DN
U2-13 ESP32-IO19 IO
USB1-7 TYPEC-DN1 IO
)
(
USB_DP
U2-14 ESP32-IO20 IO
USB1-6 TYPEC-DP1 IO
)
(
BOOT_KEY_N
U2-27 ESP32-IO0 IO
SW2-1 SW-1 Passive
)
(
LED_AI_STAT
U2-25 ESP32-IO48 IO
R8-1 R-1 Passive
)
`;

test('M8: generateBspPinMap traces ESP32-S3 peripherals, directions, active levels and control methods', () => {
  const parsed = parseProtel2Netlist(ESP32_VOICE_NETLIST);
  const graph = buildSemanticGraph(parsed, 'esp32s3_ai_voice_v3');
  const report = generateBspPinMap(graph);

  assert.equal(report.mcu.designator, 'U2');
  assert.equal(report.mcu.platform, 'ESP32');
  assert.match(report.mcu.supplyRail, /VDD_3V3_SYS/);

  const byNet = new Map(report.entries.map((e) => [e.netName, e]));

  const micSd = byNet.get('I2S_MIC_SD');
  assert.ok(micSd, 'Expected I2S_MIC_SD entry');
  assert.equal(micSd.group, 'audio_i2s_in');
  assert.equal(micSd.gpioNumber, 6);
  assert.equal(micSd.direction, 'Input');
  assert.ok(micSd.connectedPeers.some((p) => p.includes('MK1')));

  const spkDin = byNet.get('I2S_SPK_DIN');
  assert.ok(spkDin, 'Expected I2S_SPK_DIN entry');
  assert.equal(spkDin.group, 'audio_i2s_out');
  assert.equal(spkDin.gpioNumber, 7);
  assert.equal(spkDin.direction, 'Output');
  assert.ok(spkDin.connectedPeers.some((p) => p.includes('U3')));

  const lcdRes = byNet.get('LCD_RES_N');
  assert.ok(lcdRes, 'Expected LCD_RES_N entry');
  assert.equal(lcdRes.group, 'display_spi');
  assert.equal(lcdRes.gpioNumber, 10);
  assert.equal(lcdRes.activeLevel, 'Active-Low');

  const lcdCs = byNet.get('LCD_CS_N');
  assert.ok(lcdCs, 'Expected LCD_CS_N entry');
  assert.equal(lcdCs.activeLevel, 'Active-Low');

  const lcdBlk = byNet.get('LCD_BLK');
  assert.ok(lcdBlk, 'Expected LCD_BLK entry');
  assert.equal(lcdBlk.activeLevel, 'Active-High');

  const bootKey = byNet.get('BOOT_KEY_N');
  assert.ok(bootKey, 'Expected BOOT_KEY_N entry');
  assert.equal(bootKey.group, 'ui_input');
  assert.equal(bootKey.gpioNumber, 0);
  assert.equal(bootKey.direction, 'Input');
  assert.equal(bootKey.activeLevel, 'Active-Low');

  const ledStat = byNet.get('LED_AI_STAT');
  assert.ok(ledStat, 'Expected LED_AI_STAT entry');
  assert.equal(ledStat.group, 'ui_indicator');
  assert.equal(ledStat.gpioNumber, 48);
  assert.equal(ledStat.activeLevel, 'Active-High');
});

test('M8: renderPinMapMarkdown and renderPinMapHeader emit valid Chinese BSP doc and compilable C macros', () => {
  const parsed = parseProtel2Netlist(ESP32_VOICE_NETLIST);
  const graph = buildSemanticGraph(parsed, 'esp32s3_ai_voice_v3');
  const report = generateBspPinMap(graph);

  const md = renderPinMapMarkdown(report);
  assert.match(md, /嵌入式 BSP 引脚连接与控制手册/);
  assert.match(md, /\| 功能分组 \| 主控引脚 \| 网络名 \| 连接外设与引脚 \| 方向 \/ 有效电平 \| 控制方式与驱动配置建议 \|/);
  assert.match(md, /I2S 音频采集（麦克风）/);
  assert.match(md, /SPI 彩屏显示（ST7789）/);
  assert.match(md, /嵌入式软件初始化顺序建议/);

  const header = renderPinMapHeader(report);
  assert.match(header, /#ifndef BOARD_PINS_ESP32S3_AI_VOICE_V3_H/);
  assert.match(header, /#define BOARD_PINS_ESP32S3_AI_VOICE_V3_H/);
  assert.match(header, /#define PIN_I2S_MIC_WS\s+4\b/);
  assert.match(header, /#define PIN_LCD_RES_N\s+10\b/);
  assert.match(header, /#define PIN_LCD_RES_N_ACTIVE_LEVEL\s+0\b/);
  assert.match(header, /#define PIN_LCD_BLK_ACTIVE_LEVEL\s+1\b/);
  assert.match(header, /#define PIN_BOOT_KEY_N\s+0\b/);
  assert.match(header, /#define PIN_BOOT_KEY_N_ACTIVE_LEVEL\s+0\b/);
  assert.match(header, /#define PIN_LED_AI_STAT\s+48\b/);
  assert.match(header, /#define PIN_LED_AI_STAT_ACTIVE_LEVEL\s+1\b/);
  assert.match(header, /#endif \/\* BOARD_PINS_ESP32S3_AI_VOICE_V3_H \*\//);
});

test('M8: generateBspPinMap works end-to-end on repository case4_esp32_ble_iot netlist', () => {
  const netPath = path.resolve(process.cwd(), 'examples', 'case4_esp32_ble_iot', 'board.net');
  const netText = fs.readFileSync(netPath, 'utf8');
  const parsed = parseProtel2Netlist(netText);
  const graph = buildSemanticGraph(parsed, 'case4_esp32_ble_iot');
  const report = generateBspPinMap(graph);

  assert.equal(report.mcu.platform, 'ESP32');
  assert.ok(report.entries.length > 0, 'Expected non-empty pinmap entries for case4');

  const md = renderPinMapMarkdown(report);
  const hdr = renderPinMapHeader(report);
  assert.match(md, /ESP32/);
  assert.match(hdr, /#ifndef BOARD_PINS_CASE4_ESP32_BLE_IOT_H/);
});

test('v1.0.1: mergeNativeDrcViolations promotes MISSFOOTPRINT/MISSDEVICE to critical and deducts health score', () => {
  const parsed = parseProtel2Netlist(ESP32_VOICE_NETLIST);
  const graph = buildSemanticGraph(parsed, 'vibemic_drc_check');
  const base = runFullAuditWithStyle(graph, 'session:mock');
  const merged = mergeNativeDrcViolations(base, [
    { type: 'fatalError', rule: 'MISSFOOTPRINT', primitives: [{ name: 'C4' }] },
    { type: 'error', rule: 'MISSDEVICE', primitives: [{ name: 'D2' }] },
    { type: 'warn', rule: 'ATTRMATCHCODE', primitives: [{ name: 'R8' }, { name: 'Y1' }] }
  ]);

  assert.ok(merged.findings.some((f) => f.ruleId === 'EDA-DRC-MISSFOOTPRINT' && f.severity === 'critical'));
  assert.ok(merged.findings.some((f) => f.ruleId === 'EDA-DRC-MISSDEVICE' && f.severity === 'critical'));
  assert.ok(merged.findings.some((f) => f.ruleId === 'EDA-DRC-ATTRMATCHCODE' && f.severity === 'warning'));
  assert.ok((merged.summary.readabilityScore ?? 100) <= (base.summary.readabilityScore ?? 100) - 22);
});

test('v1.0.2: MOSFET-DS-SHORTED catches AO3401A D-S shorted on VBAT_3V7 and passes when D/S are separate', () => {
  const shortedNetlist = `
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
`;
  const shortedGraph = buildSemanticGraph(parseProtel2Netlist(shortedNetlist), 'q1_shorted');
  const shortedReport = runFullAuditWithStyle(shortedGraph, 'q1_shorted');
  assert.ok(
    shortedReport.findings.some((f) => f.ruleId === 'MOSFET-DS-SHORTED' && f.severity === 'critical'),
    'Expected MOSFET-DS-SHORTED critical finding when Q1 D and S share VBAT_3V7'
  );

  const okNetlist = `
[
Q1
SOT-23
AO3401A
AO3401A
]
(
VBAT_3V7
Q1-3 AO3401A-D Passive
)
(
V_SYS
Q1-2 AO3401A-S Passive
)
(
VBUS_5V
Q1-1 AO3401A-G Passive
)
`;
  const okGraph = buildSemanticGraph(parseProtel2Netlist(okNetlist), 'q1_ok');
  const okReport = runFullAuditWithStyle(okGraph, 'q1_ok');
  assert.equal(
    okReport.findings.some((f) => f.ruleId === 'MOSFET-DS-SHORTED'),
    false,
    'Expected no MOSFET-DS-SHORTED when D and S are on separate nets'
  );
});

test('v1.0.3: USB-SERIES-RESISTOR-OUT-OF-RANGE catches 270ohm resistor on USB_DP and passes 27ohm', () => {
  const badNetlist = `
[
R9
R0603
270Ω
0603WAF2700T5E
]
(
USB_DP
R9-2 0603WAF2700T5E-2 Passive
)
`;
  const badReport = runFullAuditWithStyle(buildSemanticGraph(parseProtel2Netlist(badNetlist), 'usb_270'), 'usb_270');
  assert.ok(
    badReport.findings.some((f) => f.ruleId === 'USB-SERIES-RESISTOR-OUT-OF-RANGE' && f.severity === 'critical'),
    'Expected USB-SERIES-RESISTOR-OUT-OF-RANGE critical finding for 270ohm resistor on USB_DP'
  );

  const goodNetlist = `
[
R9
R0603
27Ω
0603WAF270JT5E
]
(
USB_DP
R9-2 0603WAF270JT5E-2 Passive
)
`;
  const goodReport = runFullAuditWithStyle(buildSemanticGraph(parseProtel2Netlist(goodNetlist), 'usb_27'), 'usb_27');
  assert.equal(
    goodReport.findings.some((f) => f.ruleId === 'USB-SERIES-RESISTOR-OUT-OF-RANGE'),
    false,
    'Expected no USB-SERIES-RESISTOR-OUT-OF-RANGE for 27ohm resistor'
  );
});
