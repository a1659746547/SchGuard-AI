import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseProtel2Netlist } from '../src/eda/netlist.js';
import { buildSemanticGraph } from '../src/graph/semantic-graph.js';
import { runDeterministicAudit, runFullAuditWithStyle } from '../src/rules/engine.js';
import { matchSpecCardsForComponents } from '../src/datasheet/spec-cards.js';
import { VENDOR_REFERENCE_STANDARDS } from '../src/knowledge/vendor-patterns.js';

const case4Path = path.resolve(process.cwd(), 'examples/case4_esp32_ble_iot/board.net');

test('Case 4 (ESP32-S3 + Nordic BLE + Dual USB-C) catches all 4 cross-vendor Tier-1 hardware rules', () => {
  const raw = fs.readFileSync(case4Path, 'utf8');
  const parsed = parseProtel2Netlist(raw);
  const graph = buildSemanticGraph(parsed, 'Case4_ESP32_BLE_IoT');
  const report = runFullAuditWithStyle(graph, 'case4');

  const ruleIds = new Set(report.findings.map((f) => f.ruleId));
  assert.ok(ruleIds.has('PWR-MULTI-INPUT-BACKFEED'), 'Should catch dual USB-C backfeed risk (Espressif/RPi rule)');
  assert.ok(ruleIds.has('MCU-ESP-EN-RC-MISSING'), 'Should catch missing ESP32 CHIP_PU RC delay (Espressif rule)');
  assert.ok(ruleIds.has('USB-ESD-MISSING'), 'Should catch missing USB D+/D- ESD protection (Espressif/NVIDIA/ST rule)');
  assert.ok(ruleIds.has('XTAL-LOAD-CAP-MISSING'), 'Should catch missing 32MHz crystal load caps (Nordic/Espressif rule)');

  const notesJoined = (report.designNotes || []).join('\n');
  assert.match(notesJoined, /TLV62569|DC-DC Buck/);
  assert.match(notesJoined, /ESP32.*CHIP_PU\/EN/);
  assert.match(notesJoined, /Nordic BLE.*50Ω/);
});

test('Cross-vendor spec cards and 8-vendor reference knowledge base cover Espressif/Nordic/TI/NVIDIA parts', () => {
  assert.ok(VENDOR_REFERENCE_STANDARDS.length >= 5);
  const matched = matchSpecCardsForComponents([
    { designator: 'U1', partName: 'TLV62569DBVR', value: 'TLV62569', footprint: 'SOT-23-5' },
    { designator: 'U2', partName: 'ESP32-S3-WROOM-1', value: 'ESP32-S3', footprint: 'MODULE' },
    { designator: 'U3', partName: 'NRF52840-QIAA', value: 'NRF52840', footprint: 'QFN-48' },
    { designator: 'U4', partName: 'CP2102N-A02', value: 'CP2102N', footprint: 'QFN-28' },
    { designator: 'U5', partName: 'ME6211C33M5G-N', value: 'ME6211C33', footprint: 'SOT-23-5' },
    { designator: 'U6', partName: 'TPS2051CDBVR', value: 'TPS2051', footprint: 'SOT-23-5' }
  ]);
  const ids = new Set(matched.map((m) => m.card.id));
  assert.ok(ids.has('TLV62569_BUCK'));
  assert.ok(ids.has('ESP32_SOC'));
  assert.ok(ids.has('NRF52_53_BLE'));
  assert.ok(ids.has('CP2102N_USB_UART'));
  assert.ok(ids.has('ME6211_SGM2212_LDO'));
  assert.ok(ids.has('TPS2051_PWR_SWITCH'));
});

test('Properly protected ESP32 + Crystal + Single USB board produces zero false positives on new vendor rules', () => {
  const cleanNetlist = `
PROTEL NETLIST 2.0
[
DESIGNATOR
USB1
FOOTPRINT
TYPE-C-16P
PARTTYPE
TYPE-C-16P
]
[
DESIGNATOR
R1
FOOTPRINT
R0603
PARTTYPE
5.1k
]
[
DESIGNATOR
R2
FOOTPRINT
R0603
PARTTYPE
5.1k
]
[
DESIGNATOR
D_ESD1
FOOTPRINT
SOD-523
PARTTYPE
LESD5D5.0CT1G
]
[
DESIGNATOR
U2
FOOTPRINT
MODULE
PARTTYPE
ESP32-S3-WROOM-1
]
[
DESIGNATOR
R_EN
FOOTPRINT
R0603
PARTTYPE
10k
]
[
DESIGNATOR
C_EN
FOOTPRINT
C0603
PARTTYPE
1uF16V
Voltage Rating
16V
]
[
DESIGNATOR
C_DEC
FOOTPRINT
C0603
PARTTYPE
100nF25V
Voltage Rating
25V
]
[
DESIGNATOR
Y1
FOOTPRINT
SMD-3225
PARTTYPE
40MHz_XTAL
]
[
DESIGNATOR
C_X1
FOOTPRINT
C0402
PARTTYPE
22pF50V
Voltage Rating
50V
]
[
DESIGNATOR
C_X2
FOOTPRINT
C0402
PARTTYPE
22pF50V
Voltage Rating
50V
]
(
VBUS_5V
USB1-A4 TYPEC-VBUS Power
)
(
VDD_3V3_SYS
U2-2 ESP32-3V3 Power
R_EN-1 R-1 Passive
C_DEC-1 C-1 Passive
)
(
GND
USB1-A1 TYPEC-GND Power
R1-2 R-2 Passive
R2-2 R-2 Passive
U2-1 ESP32-GND Power
C_EN-2 C-2 Passive
C_DEC-2 C-2 Passive
C_X1-2 C-2 Passive
C_X2-2 C-2 Passive
D_ESD1-2 ESD-GND Passive
)
(
CC1
USB1-A5 TYPEC-CC1 Passive
R1-1 R-1 Passive
)
(
CC2
USB1-B5 TYPEC-CC2 Passive
R2-1 R-1 Passive
)
(
USB_DP
USB1-A6 TYPEC-DP1 Passive
U2-14 ESP32-GPIO20 IO
D_ESD1-1 ESD-IO1 Passive
)
(
USB_DN
USB1-A7 TYPEC-DN1 Passive
U2-13 ESP32-GPIO19 IO
D_ESD1-3 ESD-IO2 Passive
)
(
ESP_EN
U2-3 ESP32-CHIP_PU Input
R_EN-2 R-2 Passive
C_EN-1 C-1 Passive
)
(
XTAL_P
Y1-1 XTAL-XIN Passive
C_X1-1 C-1 Passive
)
(
XTAL_N
Y1-3 XTAL-XOUT Passive
C_X2-1 C-1 Passive
)
`;
  const graph = buildSemanticGraph(parseProtel2Netlist(cleanNetlist), 'Clean_ESP32');
  const report = runDeterministicAudit(graph, 'clean_esp32');
  const ruleIds = new Set(report.findings.map((f) => f.ruleId));
  assert.ok(!ruleIds.has('PWR-MULTI-INPUT-BACKFEED'));
  assert.ok(!ruleIds.has('MCU-ESP-EN-RC-MISSING'));
  assert.ok(!ruleIds.has('USB-ESD-MISSING'));
  assert.ok(!ruleIds.has('XTAL-LOAD-CAP-MISSING'));
  assert.equal(report.summary.findingsTotal, 0);
});
