import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProtel2Netlist } from '../src/eda/netlist.js';
import { buildSemanticGraph } from '../src/graph/semantic-graph.js';
import { runFullAuditWithStyle } from '../src/rules/engine.js';
import { runCanvasAestheticAudit } from '../src/rules/canvas-aesthetic.js';
import type { CanvasGeometrySnapshot } from '../src/types.js';

function audit(netlist: string, name = 'm11_test') {
  return runFullAuditWithStyle(buildSemanticGraph(parseProtel2Netlist(netlist), name), name);
}

test('M11: NET-TYPO-SIMILAR-SINGLETON catches I2S_SCK vs I2S_SCLK typo and ignores valid USB_DP/USB_DN siblings', () => {
  const typoNet = `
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
(
USB_DP
U1-14 ESP32-IO20 IO
)
(
USB_DN
U1-13 ESP32-IO19 IO
)
`;
  const r = audit(typoNet);
  assert.ok(r.findings.some((f) => f.ruleId === 'NET-TYPO-SIMILAR-SINGLETON' && f.nets.includes('I2S_SCK')));
  assert.equal(
    r.findings.some((f) => f.ruleId === 'NET-TYPO-SIMILAR-SINGLETON' && f.nets.includes('USB_DP')),
    false,
    'USB_DP / USB_DN should not be flagged as typo'
  );
});

test('M11: PWR-AGND-UNBRIDGED catches floating AGND and passes when bridged by 0ohm resistor R14', () => {
  const unbridged = `
[
U1
ESP32-S3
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
`;
  assert.ok(audit(unbridged).findings.some((f) => f.ruleId === 'PWR-AGND-UNBRIDGED' && f.severity === 'critical'));

  const bridged = `
${unbridged}
[
R14
R0603
0Ω
0603WAF0000T5E
]
(
AGND
R14-1 R-1 Passive
)
(
GND
R14-2 R-2 Passive
)
`;
  assert.equal(audit(bridged).findings.some((f) => f.ruleId === 'PWR-AGND-UNBRIDGED'), false);
});

test('M11: PWR-PULLUP-CROSS-DOMAIN catches 5V pullup on 3.3V MCU GPIO and passes 3.3V pullup', () => {
  const bad = `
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
`;
  assert.ok(audit(bad).findings.some((f) => f.ruleId === 'PWR-PULLUP-CROSS-DOMAIN' && f.severity === 'critical'));

  const good = bad.replace('VBUS_5V\nR1-2 R-2 Passive', 'VDD_3V3_SYS\nR1-2 R-2 Passive');
  assert.equal(audit(good).findings.some((f) => f.ruleId === 'PWR-PULLUP-CROSS-DOMAIN'), false);
});

test('M11: STYLE-DIFF-PAIR-UNPAIRED catches unpaired USB_DP and non-standard USB_D1/USB_D2', () => {
  const badDiff = `
[
U1
ESP32-S3
ESP32-S3
ESP32-S3
]
(
USB_D1
U1-14 ESP32-IO20 IO
)
(
ETH_TXP
U1-15 ESP32-IO21 IO
)
`;
  const r = audit(badDiff);
  assert.ok(r.findings.some((f) => f.ruleId === 'STYLE-DIFF-PAIR-UNPAIRED' && f.nets.includes('USB_D1')));
  assert.ok(r.findings.some((f) => f.ruleId === 'STYLE-DIFF-PAIR-UNPAIRED' && f.nets.includes('ETH_TXP')));
});

test('M11: Canvas Aesthetic Linter catches annotation text overlapping part body and 4-way wire junctions', () => {
  const geom: CanvasGeometrySnapshot = {
    parts: [
      {
        designator: 'LED2',
        name: 'WS2812B',
        x: 300,
        y: 300,
        rot: 0,
        pins: [
          { num: '1', name: 'VDD', x: 280, y: 320 },
          { num: '2', name: 'DOUT', x: 320, y: 320 },
          { num: '3', name: 'GND', x: 320, y: 280 },
          { num: '4', name: 'DIN', x: 280, y: 280 }
        ]
      }
    ],
    netFlags: [],
    wires: [
      // 4-way junction at (500, 500)
      { net: 'BUS', points: [450, 500, 500, 500] },
      { net: 'BUS', points: [500, 500, 550, 500] },
      { net: 'BUS', points: [500, 450, 500, 500] },
      { net: 'BUS', points: [500, 500, 500, 550] }
    ],
    texts: [
      // Truth table text sitting directly on top of LED2
      { content: 'WS2812B 状态真值表：绿灯=待机', x: 275, y: 315, fontSize: 10 }
    ],
    boxes: []
  };

  const res = runCanvasAestheticAudit(geom);
  assert.ok(res.findings.some((f) => f.ruleId === 'AESTHETIC-TEXT-OVERLAPS-PART'));
  assert.ok(res.findings.some((f) => f.ruleId === 'AESTHETIC-FOUR-WAY-JUNCTION'));
});
