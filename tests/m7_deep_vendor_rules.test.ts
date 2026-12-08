import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProtel2Netlist } from '../src/eda/netlist.js';
import { buildSemanticGraph } from '../src/graph/semantic-graph.js';
import { runFullAuditWithStyle } from '../src/rules/engine.js';
import { buildPatchPlan } from '../src/fix/patch-planner.js';
import { renderHtmlReport } from '../src/report/html.js';
import {
  SCHEMATIC_DESIGN_METHODOLOGY,
  VENDOR_REFERENCE_STANDARDS,
  renderDesignGuideMarkdown
} from '../src/knowledge/vendor-patterns.js';
import { matchSpecCardsForComponents } from '../src/datasheet/spec-cards.js';

function auditNetlist(netlist: string) {
  const parsed = parseProtel2Netlist(netlist);
  const graph = buildSemanticGraph(parsed, 'm7_unit_test');
  return runFullAuditWithStyle(graph, 'm7_unit_test');
}

test('M7: LEVEL-SHIFTER-RAIL-INVERTED catches VCCA(3.3V) > VCCB(1.8V) and passes when VCCA(1.8V) <= VCCB(3.3V)', () => {
  const buggyNetlist = `
[
U1
TSSOP-14
UM3204H
UM3204H
]
(
3V3
U1-1 UM3204H-VCCA Power
)
(
1V8
U1-14 UM3204H-VCCB Power
)
(
GND
U1-7 UM3204H-GND Power
)
`;
  const buggyReport = auditNetlist(buggyNetlist);
  assert.ok(
    buggyReport.findings.some((f) => f.ruleId === 'LEVEL-SHIFTER-RAIL-INVERTED' && f.severity === 'critical'),
    'Expected LEVEL-SHIFTER-RAIL-INVERTED critical finding when VCCA=3V3 > VCCB=1V8'
  );

  const cleanNetlist = `
[
U1
TSSOP-14
NLSX4378
NLSX4378
]
(
1V8
U1-1 NLSX4378-VL Power
)
(
3V3
U1-14 NLSX4378-VCC Power
)
(
GND
U1-7 NLSX4378-GND Power
)
`;
  const cleanReport = auditNetlist(cleanNetlist);
  assert.equal(
    cleanReport.findings.some((f) => f.ruleId === 'LEVEL-SHIFTER-RAIL-INVERTED'),
    false,
    'Clean level shifter with VL=1.8V <= VCC=3.3V must not trigger LEVEL-SHIFTER-RAIL-INVERTED'
  );
});

test('M7: MCU-STM32-VCAP-MISSING catches missing cap & 3V3 short, and passes with 2.2uF to GND', () => {
  const missingCapNetlist = `
[
U1
LQFP-100
STM32H747
STM32H747XIH6
]
[
C1
0603
100nF 16V
100nF
]
(
3V3
U1-1 STM32-VDD Power
C1-1 C-1 Passive
)
(
VCAP1_NET
U1-2 STM32-VCAP1 Power
)
(
GND
U1-3 STM32-VSS Power
C1-2 C-2 Passive
)
`;
  const missingReport = auditNetlist(missingCapNetlist);
  assert.ok(
    missingReport.findings.some((f) => f.ruleId === 'MCU-STM32-VCAP-MISSING' && f.severity === 'critical'),
    'Expected MCU-STM32-VCAP-MISSING when VCAP1 has no capacitor to GND'
  );

  const shortedTo3v3Netlist = `
[
U1
LQFP-100
STM32H747
STM32H747XIH6
]
[
C1
0603
100nF 16V
100nF
]
(
3V3
U1-1 STM32-VDD Power
U1-2 STM32-VCAP1 Power
C1-1 C-1 Passive
)
(
GND
U1-3 STM32-VSS Power
C1-2 C-2 Passive
)
`;
  const shortedReport = auditNetlist(shortedTo3v3Netlist);
  assert.ok(
    shortedReport.findings.some((f) => f.ruleId === 'MCU-STM32-VCAP-MISSING' && f.title.includes('误接电源轨')),
    'Expected MCU-STM32-VCAP-MISSING when VCAP1 is shorted to 3V3'
  );

  const cleanNetlist = `
[
U1
LQFP-100
STM32H747
STM32H747XIH6
]
[
C1
0603
100nF 16V
100nF
]
[
C2
0603
2.2uF 16V
2.2uF
]
(
3V3
U1-1 STM32-VDD Power
C1-1 C-1 Passive
)
(
VCAP1_NET
U1-2 STM32-VCAP1 Power
C2-1 C-1 Passive
)
(
GND
U1-3 STM32-VSS Power
C1-2 C-2 Passive
C2-2 C-2 Passive
)
`;
  const cleanReport = auditNetlist(cleanNetlist);
  assert.equal(
    cleanReport.findings.some((f) => f.ruleId === 'MCU-STM32-VCAP-MISSING'),
    false,
    'Clean STM32 with 2.2uF capacitor on VCAP1 to GND must not trigger MCU-STM32-VCAP-MISSING'
  );
});

test('M7: PWR-LDO-HIGH-DROPOUT-HEAT catches 12V -> 3.3V LDO and passes 5V -> 3.3V LDO', () => {
  const highDropNetlist = `
[
U1
SOT-223
AMS1117-3.3
AMS1117-3.3
]
(
12V_IN
U1-3 AMS1117-VIN Power
)
(
3V3
U1-2 AMS1117-VOUT Power
)
(
GND
U1-1 AMS1117-GND Power
)
`;
  const highDropReport = auditNetlist(highDropNetlist);
  assert.ok(
    highDropReport.findings.some((f) => f.ruleId === 'PWR-LDO-HIGH-DROPOUT-HEAT' && f.severity === 'warning'),
    'Expected PWR-LDO-HIGH-DROPOUT-HEAT warning for 12V -> 3.3V LDO'
  );

  const normalDropNetlist = `
[
U1
SOT-223
AMS1117-3.3
AMS1117-3.3
]
(
5V_IN
U1-3 AMS1117-VIN Power
)
(
3V3
U1-2 AMS1117-VOUT Power
)
(
GND
U1-1 AMS1117-GND Power
)
`;
  const normalDropReport = auditNetlist(normalDropNetlist);
  assert.equal(
    normalDropReport.findings.some((f) => f.ruleId === 'PWR-LDO-HIGH-DROPOUT-HEAT'),
    false,
    '5V -> 3.3V LDO (ΔV=1.7V) must not trigger PWR-LDO-HIGH-DROPOUT-HEAT'
  );
});

test('M7: SD-CARD-PULLUP-MISSING catches MicroSD socket without pull-ups and passes with 47k pull-ups', () => {
  const buggySdNetlist = `
[
J1
TF-01A
MICROSD_SLOT
MICROSD_SLOT
]
[
U1
QFN-48
STM32F405
STM32F405
]
(
3V3
J1-4 SD-VDD Power
U1-1 STM32-VDD Power
)
(
SD_CMD
J1-3 SD-CMD Bidirectional
U1-2 STM32-SDIO_CMD Bidirectional
)
(
SD_DAT0
J1-7 SD-DAT0 Bidirectional
U1-3 STM32-SDIO_D0 Bidirectional
)
(
GND
J1-6 SD-VSS Power
U1-4 STM32-VSS Power
)
`;
  const buggyReport = auditNetlist(buggySdNetlist);
  assert.ok(
    buggyReport.findings.some((f) => f.ruleId === 'SD-CARD-PULLUP-MISSING' && f.severity === 'warning'),
    'Expected SD-CARD-PULLUP-MISSING warning when CMD/DAT0 have no pull-up resistors'
  );

  const cleanSdNetlist = `
[
J1
TF-01A
MICROSD_SLOT
MICROSD_SLOT
]
[
U1
QFN-48
STM32F405
STM32F405
]
[
R1
0402
47k
47k
]
(
3V3
J1-4 SD-VDD Power
U1-1 STM32-VDD Power
R1-1 R-1 Passive
)
(
SD_CMD
J1-3 SD-CMD Bidirectional
U1-2 STM32-SDIO_CMD Bidirectional
R1-2 R-2 Passive
)
(
GND
J1-6 SD-VSS Power
U1-4 STM32-VSS Power
)
`;
  const cleanReport = auditNetlist(cleanSdNetlist);
  assert.equal(
    cleanReport.findings.some((f) => f.ruleId === 'SD-CARD-PULLUP-MISSING'),
    false,
    'MicroSD socket with pull-up resistor must not trigger SD-CARD-PULLUP-MISSING'
  );
});

test('M7: All 8 Tier-1 vendors are individually represented and new spec cards match', () => {
  assert.equal(VENDOR_REFERENCE_STANDARDS.length, 8, 'Expected 8 individual Tier-1 vendor profiles');
  const ids = new Set(VENDOR_REFERENCE_STANDARDS.map((v) => v.id));
  for (const expected of [
    'nvidia_jetson_antmicro',
    'espressif_esp32',
    'nordic_ble',
    'raspberrypi_cm',
    'radxa_rockchip',
    'ti_beagleboard',
    'st_stm32',
    'google_coral'
  ]) {
    assert.ok(ids.has(expected), `Missing vendor profile: ${expected}`);
  }

  const matched = matchSpecCardsForComponents([
    { designator: 'U1', partName: 'TXS0104E', value: 'TXS0104E', footprint: 'TSSOP-14' },
    { designator: 'U2', partName: 'TPS2121', value: 'TPS2121RUXR', footprint: 'VQFN-12' },
    { designator: 'U3', partName: 'MAX40200', value: 'MAX40200AUK+', footprint: 'SOT23-5' },
    { designator: 'U4', partName: 'SY6280AAC', value: 'SY6280', footprint: 'SOT23-5' },
    { designator: 'D1', partName: 'PRTR5V0U2X', value: 'PRTR5V0U2X', footprint: 'SOT143B' }
  ]);
  assert.equal(matched.length, 5, 'All 5 newly distilled M7 spec cards must match');
});

test('M7: 6-pillar Tier-1 schematic design methodology & STYLE-IC-GENERIC-DISPLAY-NAME check', () => {
  const pillars = new Set(SCHEMATIC_DESIGN_METHODOLOGY.map((m) => m.pillar));
  for (const p of ['architecture', 'layout', 'naming', 'circuits', 'annotations', 'workflow']) {
    assert.ok(pillars.has(p as never), `Missing methodology pillar: ${p}`);
  }
  const md = renderDesignGuideMarkdown('layout');
  assert.ok(md.includes('LAY-01') && md.includes('LAY-02') && md.includes('LAY-03'), 'Expected layout rules in rendered guide');

  const genericValNetlist = `
[
U2
WIREL-MODULE
ESP32-S3-WROOM-1-N16R8
2.4GHz
]
(
VDD_3V3_SYS
U2-2 ESP32-3V3 Power
)
(
GND
U2-1 ESP32-GND Power
)
`;
  const genericReport = auditNetlist(genericValNetlist);
  assert.ok(
    genericReport.findings.some((f) => f.ruleId === 'STYLE-IC-GENERIC-DISPLAY-NAME' && f.autoFixable),
    'Expected autoFixable STYLE-IC-GENERIC-DISPLAY-NAME when IC value displays 2.4GHz instead of part number'
  );

  const renamePlan = buildPatchPlan(genericReport);
  assert.ok(
    renamePlan.plannedOperations.some((op) => op.action === 'FIX_IC_DISPLAY_NAME' && op.params.targetName === 'ESP32-S3-WROOM-1-N16R8'),
    'Patch planner should emit FIX_IC_DISPLAY_NAME for generic 2.4GHz IC display name'
  );
});

test('v0.9.0: Patch planner auto-fixes STM32 VCAP & MicroSD pull-ups, and HTML report includes 8-vendor badges & interactive filters', () => {
  const case5Netlist = `
[
U2
LQFP-100
STM32H747
STM32H747XIH6
]
[
J1
TF-01A
MICROSD_SLOT
MICROSD_SLOT
]
[
C1
0603
100nF 16V
100nF
]
(
3V3
U2-1 STM32-VDD Power
J1-4 SD-VDD Power
C1-1 C-1 Passive
)
(
VCAP1_NET
U2-2 STM32-VCAP1 Power
)
(
SD_CMD
J1-3 SD-CMD Bidirectional
U2-10 STM32-SDIO_CMD Bidirectional
)
(
GND
U2-3 STM32-VSS Power
J1-6 SD-VSS Power
C1-2 C-2 Passive
)
`;
  const report = auditNetlist(case5Netlist);
  const plan = buildPatchPlan(report);
  assert.ok(
    plan.plannedOperations.some((op) => op.ruleId === 'MCU-STM32-VCAP-MISSING' && op.action === 'ADD_DECOUPLING_CAP' && op.params.lcscId === 'C49257'),
    'Expected automatic 2.2uF (C49257) patch for missing STM32 VCAP cap'
  );
  assert.ok(
    plan.plannedOperations.some((op) => op.ruleId === 'SD-CARD-PULLUP-MISSING' && op.action === 'ADD_PULLUP_RESISTOR' && op.params.netName === 'SD_CMD'),
    'Expected automatic 47k pull-up patch for MicroSD SD_CMD'
  );

  const html = renderHtmlReport(report);
  assert.ok(html.includes('vendor-strip') && html.includes('Google Coral') && html.includes('Nordic'), 'HTML report should render 8-vendor badge strip');
  assert.ok(html.includes('filterFindings(') && html.includes('可自动修复'), 'HTML report should include interactive severity/fixable filter bar');
});
