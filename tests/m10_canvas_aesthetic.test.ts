import test from 'node:test';
import assert from 'node:assert/strict';
import { runCanvasAestheticAudit } from '../src/rules/canvas-aesthetic.js';
import type { CanvasGeometrySnapshot } from '../src/types.js';

test('M10: Canvas Aesthetic Linter catches colliding Power flags, cramped IC pin stubs, fragmented cap islands, out-of-box & cross-body wires', () => {
  const messyCanvas: CanvasGeometrySnapshot = {
    parts: [
      {
        designator: 'U1',
        name: 'ESP32-WROOM-32',
        x: 500,
        y: 500,
        rot: 0,
        pins: [
          { num: '1', name: 'GND', x: 420, y: 540 },
          { num: '2', name: '3V3', x: 420, y: 530 },
          { num: '3', name: 'EN', x: 420, y: 520 },
          { num: '4', name: 'IO34', x: 420, y: 510 },
          { num: '5', name: 'IO35', x: 420, y: 500 },
          { num: '6', name: 'IO32', x: 420, y: 490 }
        ]
      },
      {
        designator: 'Q1',
        name: 'AO3401A',
        x: 200,
        y: 200,
        rot: 0,
        pins: [
          { num: '1', name: 'G', x: 200, y: 220 },
          { num: '2', name: 'S', x: 180, y: 200 },
          { num: '3', name: 'D', x: 220, y: 200 }
        ]
      },
      // 3 fragmented capacitors on VDD_3V3_SYS each with its own Power flag
      { designator: 'C3', name: '10uF', x: 100, y: 300, rot: 90, pins: [{ num: '1', name: '1', x: 100, y: 280 }, { num: '2', name: '2', x: 100, y: 320 }] },
      { designator: 'C4', name: '1uF', x: 180, y: 300, rot: 90, pins: [{ num: '1', name: '1', x: 180, y: 280 }, { num: '2', name: '2', x: 180, y: 320 }] },
      { designator: 'C5', name: '100nF', x: 260, y: 300, rot: 90, pins: [{ num: '1', name: '1', x: 260, y: 280 }, { num: '2', name: '2', x: 260, y: 320 }] }
    ],
    netFlags: [
      // Colliding Power flags (< 28 units apart)
      { net: 'VDD_3V3_SYS', x: 700, y: 400, rot: 0 },
      { net: 'VDD_3V3_SYS', x: 715, y: 400, rot: 0 },
      // Isolated cap flags
      { net: 'VDD_3V3_SYS', x: 100, y: 335, rot: 0 },
      { net: 'VDD_3V3_SYS', x: 180, y: 335, rot: 0 },
      { net: 'VDD_3V3_SYS', x: 260, y: 335, rot: 0 }
    ],
    wires: [
      // Short stubs (<45) on U1 causing cramped NetLabels over pin numbers
      { net: 'MCU_EN', points: [420, 520, 395, 520] },
      { net: 'KEY_PTT', points: [420, 490, 390, 490] },
      // Wire crossing straight through Q1 body
      { net: 'VBAT_3V7', points: [175, 208, 225, 208] }
    ],
    texts: [],
    boxes: [
      // Dashed box whose right edge collides with flag at x=715
      { x: 600, y: 450, w: 120, h: 100, lineType: 1 }
    ]
  };

  const res = runCanvasAestheticAudit(messyCanvas);
  const ids = res.findings.map((f) => f.ruleId);

  assert.ok(ids.includes('AESTHETIC-FLAG-COLLISION'), 'Expected AESTHETIC-FLAG-COLLISION');
  assert.ok(ids.includes('AESTHETIC-LABEL-CRAMPED-PIN'), 'Expected AESTHETIC-LABEL-CRAMPED-PIN');
  assert.ok(ids.includes('AESTHETIC-FRAGMENTED-CAP-ISLAND'), 'Expected AESTHETIC-FRAGMENTED-CAP-ISLAND');
  assert.ok(ids.includes('AESTHETIC-OUT-OF-BOX'), 'Expected AESTHETIC-OUT-OF-BOX');
  assert.ok(ids.includes('AESTHETIC-WIRE-CROSS-BODY'), 'Expected AESTHETIC-WIRE-CROSS-BODY');
  assert.ok(res.scorePenalty >= 30, `Expected heavy aesthetic penalty, got ${res.scorePenalty}`);
});

test('M10: Clean Tier-1 schematic geometry produces 0 aesthetic findings and 0 penalty', () => {
  const cleanCanvas: CanvasGeometrySnapshot = {
    parts: [
      {
        designator: 'U1',
        name: 'ESP32-S3',
        x: 500,
        y: 500,
        rot: 0,
        pins: [
          { num: '1', name: 'GND', x: 420, y: 540 },
          { num: '2', name: '3V3', x: 420, y: 530 },
          { num: '3', name: 'EN', x: 420, y: 520 },
          { num: '4', name: 'IO4', x: 420, y: 510 },
          { num: '5', name: 'IO5', x: 420, y: 500 },
          { num: '6', name: 'IO6', x: 420, y: 490 }
        ]
      }
    ],
    netFlags: [
      { net: 'VDD_3V3_SYS', x: 350, y: 560, rot: 0 },
      { net: 'GND', x: 350, y: 440, rot: 0 }
    ],
    wires: [
      { net: 'ESP_EN', points: [420, 520, 350, 520] },
      { net: 'I2S_MIC_WS', points: [420, 510, 350, 510] }
    ],
    texts: [],
    boxes: [{ x: 250, y: 650, w: 400, h: 300, lineType: 1 }]
  };

  const res = runCanvasAestheticAudit(cleanCanvas);
  assert.equal(res.findings.length, 0);
  assert.equal(res.scorePenalty, 0);
});
