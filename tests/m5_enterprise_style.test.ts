import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parseProtel2Netlist } from '../src/eda/netlist.js';
import { buildSemanticGraph } from '../src/graph/semantic-graph.js';
import { renderBlockDiagramSvg, renderPowerTopologySvg } from '../src/report/diagrams.js';
import { renderHtmlReport } from '../src/report/html.js';
import { runFullAuditWithStyle } from '../src/rules/engine.js';
import { runEnterpriseStyleAudit } from '../src/rules/style-audit.js';
import { planNvidiaModuleBoxes } from '../src/style/nvidia-annotator.js';

const SAMPLE1 = fs.readFileSync(path.resolve('examples/case1_usbc_555/board.net'), 'utf8');
const SAMPLE2 = fs.readFileSync(path.resolve('examples/case2_mcu_multirail/board.net'), 'utf8');

test('Enterprise style audit catches bare VCC power net, missing active-low suffix, and emits formulas', () => {
  const g1 = buildSemanticGraph(parseProtel2Netlist(SAMPLE1), 'Sample1_Style');
  const styleRes = runEnterpriseStyleAudit(g1);

  assert.ok(styleRes.readabilityScore >= 40 && styleRes.readabilityScore < 100);
  const rules = new Set(styleRes.styleFindings.map((f) => f.ruleId));
  assert.ok(rules.has('STYLE-AMBIGUOUS-POWER-NAME'), 'Must flag bare VCC without voltage suffix');
  assert.ok(rules.has('STYLE-ACTIVE-LOW-SUFFIX'), 'Must flag LED_CHRG missing _N/#/* suffix on CHRG# pin');
  assert.ok(
    styleRes.designNotes.some((n) => n.includes('I_CHG = 1200V / R_PROG')),
    'Must auto-generate TP4056 charging formula design note'
  );
});

test('NVIDIA-style SVG Block Diagram and Power Topology render cleanly inside self-contained HTML report', () => {
  const g2 = buildSemanticGraph(parseProtel2Netlist(SAMPLE2), 'Sample2_MCU');
  const report = runFullAuditWithStyle(g2, 'examples/case2_mcu_multirail/board.net');

  const pwrSvg = renderPowerTopologySvg(report.powerRails);
  assert.ok(pwrSvg.includes('<svg'));
  assert.ok(pwrSvg.includes('POWER TOPOLOGY'));
  assert.ok(pwrSvg.includes('Map Legend'));
  assert.ok(pwrSvg.includes('U4'), 'Should render AMS1117 U4 transition edge between VBUS_5V and 3V3');

  const blkSvg = renderBlockDiagramSvg(report.slices);
  assert.ok(blkSvg.includes('<svg'));
  assert.ok(blkSvg.includes('SYSTEM BLOCK DIAGRAM'));

  const html = renderHtmlReport(report);
  assert.ok(html.includes('大厂规范可读性评分'));
  assert.ok(html.includes('NVIDIA Block Diagram 风格'));
  assert.ok(html.includes('NVIDIA Power Topology 风格'));
});

test('Nvidia module box planner isolates auto-fix patch components into dedicated green patch zone', () => {
  const patchedNet = `
[
USB1
USB-C_SMD-TYPE-C-31-M-12_1
TYPE-C-31-M-12
C165948
]
[
R_FIX_1
R0805
0805W8F5101T5E
5.1kΩ
]
(
CC1
USB1-A5 TYPE-C-CC1 Passive
R_FIX_1-2 R-2 Passive
)
`;
  const g = buildSemanticGraph(parseProtel2Netlist(patchedNet), 'Patched');
  const boxes = planNvidiaModuleBoxes(g);
  assert.ok(boxes.some((b) => b.id === 'slice_autofix_patch'), 'Auto-fix parts should get their own dedicated dashed box');
  assert.ok(boxes.some((b) => b.id === 'slice_power_usbc'), 'USB-C input should get its own dashed box');
});
