import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parseEprj3Offline } from '../src/eda/eprj3.js';
import { parseProtel2Netlist, parseVoltageRatingV } from '../src/eda/netlist.js';
import { buildPatchPlan } from '../src/fix/patch-planner.js';
import { buildSemanticGraph } from '../src/graph/semantic-graph.js';
import { runDeterministicAudit } from '../src/rules/engine.js';

test('Compact capacitor voltage ratings like 47uF25V-0805 and 10uF16V parse accurately', () => {
  assert.equal(parseVoltageRatingV('47uF25V-0805'), 25);
  assert.equal(parseVoltageRatingV('10uF16V'), 16);
  assert.equal(parseVoltageRatingV('4.7uF6.3V X5R'), 6.3);
  assert.equal(parseVoltageRatingV('100nF50V'), 50);
  assert.equal(parseVoltageRatingV('74LVC1G125'), undefined);
});

test('Multi-stage power tree connects Chargers (TP4056) and Regulators (AMS1117) upstream rails', () => {
  const sample1 = fs.readFileSync(path.resolve('tests/fixtures/sample1_buggy_555.net'), 'utf8');
  const g1 = buildSemanticGraph(parseProtel2Netlist(sample1), 'Sample1');
  const vbat = g1.powerRails.find((r) => r.netName === 'VBAT');
  assert.ok(vbat);
  assert.equal(vbat.upstreamRail, 'VBUS_5V');
  assert.ok(vbat.sourceComponents.includes('U1'));

  const sample2 = fs.readFileSync(path.resolve('tests/fixtures/sample2_mcu_multirail.net'), 'utf8');
  const g2 = buildSemanticGraph(parseProtel2Netlist(sample2), 'Sample2');
  const r3v3 = g2.powerRails.find((r) => r.netName === '3V3');
  assert.ok(r3v3);
  assert.equal(r3v3.upstreamRail, 'VBUS_5V');
  assert.ok(r3v3.sourceComponents.includes('U4'));
});

test('AMS1117-3.3 fed by 3.7V lithium battery triggers PWR-IC-UNDERVOLTAGE dropout warning', () => {
  const ldoBug = `
[
U4
SOT-223
AMS1117-3.3
AMS1117-3.3
]
(
VBAT
U4-3 AMS1117-VIN Power
)
(
3V3
U4-2 AMS1117-VOUT Power
)
(
GND
U4-1 AMS1117-GND Power
)
`;
  const g = buildSemanticGraph(parseProtel2Netlist(ldoBug), 'LDO_Dropout');
  const report = runDeterministicAudit(g, 'ldo_dropout');
  assert.ok(report.findings.some((f) => f.ruleId === 'PWR-IC-UNDERVOLTAGE'));
});

test('Offline .eprj3 parser audits broken_board.eprj3, plans in-place replacement for 10k CC resistor, and degrades safely on C99', () => {
  const brokenDir = path.resolve('examples/case3_abnormal_eprj3/broken_board.eprj3');
  const parsed = parseEprj3Offline(brokenDir);
  assert.equal(parsed.projectName, 'Case3_Abnormal_Broken_Eprj3');
  assert.equal(parsed.sheetFiles.length, 1);
  assert.equal(parsed.netlist.components.length, 3);

  const graph = buildSemanticGraph(parsed.netlist, parsed.projectName);
  const report = runDeterministicAudit(graph, brokenDir);
  const rules = new Set(report.findings.map((f) => f.ruleId));

  assert.ok(rules.has('USBC-CC-MISSING'), 'Must detect missing CC2 pulldown');
  assert.ok(rules.has('USBC-CC-INVALID-PULLDOWN'), 'Must detect 10k wrong-value R1 on CC1');
  assert.ok(rules.has('DATA-MISSING-METADATA'), 'Must degrade conservatively on private C99 lacking voltage rating');

  const plan = buildPatchPlan(report);
  const replaceR1 = plan.plannedOperations.find((op) => op.action === 'REPLACE_COMPONENT' && op.params.designator === 'R1');
  assert.ok(replaceR1, 'Wrong-value 10k CC resistor R1 should be replaced in place rather than adding duplicate wires');
});

test('Offline .eprj3 parser handles empty_board.eprj3 cleanly with 0 findings', () => {
  const emptyDir = path.resolve('examples/case3_abnormal_eprj3/empty_board.eprj3');
  const parsed = parseEprj3Offline(emptyDir);
  const graph = buildSemanticGraph(parsed.netlist, parsed.projectName);
  const report = runDeterministicAudit(graph, emptyDir);
  assert.equal(report.summary.componentCount, 0);
  assert.equal(report.summary.findingsTotal, 0);
});
