import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parseProtel2Netlist, parseResistanceOhms, parseVoltageRatingV } from '../src/eda/netlist.js';
import { buildSemanticGraph } from '../src/graph/semantic-graph.js';
import { runDeterministicAudit } from '../src/rules/engine.js';
import { renderMarkdownReport } from '../src/report/markdown.js';

const FIXTURE_SAMPLE1 = path.resolve('tests/fixtures/sample1_buggy_555.net');

test('Unit parsers extract resistance and voltage ratings accurately', () => {
  assert.equal(parseResistanceOhms('5.1kΩ'), 5100);
  assert.equal(parseResistanceOhms('0805W8F5101T5E'), 5100);
  assert.equal(parseResistanceOhms('2R2'), 2.2);
  assert.equal(parseResistanceOhms('100R'), 100);
  assert.equal(parseVoltageRatingV('10uF 4V X5R'), 4);
  assert.equal(parseVoltageRatingV('CL21A106KAYNNNE'), 25);
});

test('Sample 1: builds power tree through switch SW1 and catches all 5 planted functional bugs', () => {
  const raw = fs.readFileSync(FIXTURE_SAMPLE1, 'utf8');
  const parsed = parseProtel2Netlist(raw);
  const graph = buildSemanticGraph(parsed, 'Sample1_Buggy_555');

  // Verify power tree propagated VBAT (3.7V) through SW1 to VCC (3.7V)
  const vccRail = graph.powerRails.find((r) => r.netName === 'VCC');
  assert.ok(vccRail, 'VCC rail should exist');
  assert.equal(vccRail.nominalVoltageV, 3.7);
  assert.equal(vccRail.upstreamRail, 'VBAT');

  // Verify subcircuit slicing produced meaningful domains
  assert.ok(graph.slices.length >= 3, 'Should produce at least 3 functional slices');

  const report = runDeterministicAudit(graph, FIXTURE_SAMPLE1);
  const ruleIds = new Set(report.findings.map((f) => f.ruleId));

  // All 5 planted fatal bugs must be caught:
  assert.ok(ruleIds.has('USBC-CC-MISSING'), 'Must catch missing Type-C CC1/CC2 5.1k pulldowns');
  assert.ok(ruleIds.has('PWR-IC-UNDERVOLTAGE'), 'Must catch 3.7V lithium battery driving 4.5V NE555');
  assert.ok(ruleIds.has('CAP-OVERVOLTAGE'), 'Must catch 4V capacitor C1 on 5V VBUS rail');
  assert.ok(ruleIds.has('LED-POLARITY-REVERSED'), 'Must catch reversed LED1 polarity on CHRG#');
  assert.ok(ruleIds.has('PART-CAP-IS-FUSE'), 'Must catch fuse footprint F0805 misassigned to capacitor C5');

  const md = renderMarkdownReport(report);
  assert.ok(md.includes('SchGuard-AI 原理图深度语义审查报告'));
  assert.ok(md.includes('USBC-CC-MISSING'));
});

test('Sample 2 snippet: detects missing I2C pull-up resistor', () => {
  const i2cNetlist = `
[
U1
LQFP-48
STM32F103C8T6
STM32F103
]
[
U2
QFN-16
FUSB302BMPX
FUSB302
]
(
3V3
U1-24 STM32F103-VDD Power
U2-1 FUSB302-VDD Power
)
(
GND
U1-23 STM32F103-VSS Power
U2-8 FUSB302-GND Power
)
(
I2C1_SDA
U1-43 STM32F103-PB7 Passive
U2-2 FUSB302-SDA Passive
)
(
I2C1_SCL
U1-42 STM32F103-PB6 Passive
U2-3 FUSB302-SCL Passive
)
`;
  const graph = buildSemanticGraph(parseProtel2Netlist(i2cNetlist), 'I2C_Test');
  const report = runDeterministicAudit(graph, 'inline_i2c');
  const i2cFindings = report.findings.filter((f) => f.ruleId === 'BUS-I2C-NO-PULLUP');
  assert.equal(i2cFindings.length, 2, 'Must catch both SDA and SCL missing pull-ups');
});

test('Sample 3 boundary: handles empty netlist and missing metadata gracefully without crashing', () => {
  const emptyGraph = buildSemanticGraph(parseProtel2Netlist(''), 'Empty_Board');
  const emptyReport = runDeterministicAudit(emptyGraph, 'empty');
  assert.equal(emptyReport.summary.componentCount, 0);
  assert.equal(emptyReport.summary.critical, 0);

  const missingMeta = `
[
C99
C0603
CustomCap
100nF
]
(
3V3
C99-1 CustomCap-1 Passive
)
`;
  const partialGraph = buildSemanticGraph(parseProtel2Netlist(missingMeta), 'Partial_Meta');
  const partialReport = runDeterministicAudit(partialGraph, 'partial');
  assert.ok(
    partialReport.findings.some((f) => f.ruleId === 'DATA-MISSING-METADATA'),
    'Must emit conservative info finding when capacitor lacks voltage rating'
  );
});
