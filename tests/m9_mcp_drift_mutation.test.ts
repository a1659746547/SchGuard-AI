import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  checkPinMapDrift,
  generateBspPinMap,
  renderPinMapDriftMarkdown,
  renderPinMapHeader
} from '../src/bsp/pinmap-generator.js';
import { parseProtel2Netlist } from '../src/eda/netlist.js';
import { buildSemanticGraph } from '../src/graph/semantic-graph.js';
import { renderMutationReportMarkdown, runMutationSelfProof } from '../src/benchmark/mutation-suite.js';
import { handleMcpRequest, MCP_TOOLS } from '../src/mcp/server.js';

const SAMPLE_MCU_NETLIST = `
[
U2
ESP32-S3-WROOM-1
ESP32-S3-WROOM-1-N16R8
ESP32-S3-WROOM-1-N16R8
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
(
VDD_3V3_SYS
U2-2 ESP32-3V3 Power
)
(
GND
U2-1 ESP32-GND Power
SW2-2 SW-2 Passive
LED2-1 LED-K Passive
)
(
LCD_RES_N
U2-18 ESP32-IO10 IO
J2-5 ST7789-RES Input
)
(
LCD_BLK
U2-21 ESP32-IO13 IO
J2-8 ST7789-BLK Input
)
(
BOOT_KEY_N
U2-27 ESP32-IO0 IO
SW2-1 SW-1 Passive
)
(
LED_AI_STAT
U2-25 ESP32-IO48 IO
LED2-2 LED-A Passive
)
`;

test('M9: checkPinMapDrift passes on fresh generated header and catches pin mismatch, polarity inversion, orphan & missing macros', () => {
  const graph = buildSemanticGraph(parseProtel2Netlist(SAMPLE_MCU_NETLIST), 'esp32_drift_test');
  const bsp = generateBspPinMap(graph);
  const cleanHeader = renderPinMapHeader(bsp);

  const cleanDrift = checkPinMapDrift(bsp, cleanHeader, 'board_pins.h');
  assert.equal(cleanDrift.inSync, true);
  assert.equal(cleanDrift.issues.length, 0);

  // Inject 4 distinct firmware drift bugs:
  // 1) PIN_LCD_RES_N changed from 10 -> 11 (PIN_MISMATCH)
  // 2) PIN_LCD_RES_N_ACTIVE_LEVEL changed from 0 -> 1 (POLARITY_INVERTED)
  // 3) PIN_OLD_RELAY 21 added (REMOVED_IN_SCHEMATIC)
  // 4) PIN_LED_AI_STAT removed (MISSING_IN_FIRMWARE)
  const driftedHeader = `
#define PIN_LCD_RES_N               11
#define PIN_LCD_RES_N_ACTIVE_LEVEL  1
#define PIN_LCD_BLK                 13
#define PIN_LCD_BLK_ACTIVE_LEVEL    1
#define PIN_BOOT_KEY_N              0
#define PIN_BOOT_KEY_N_ACTIVE_LEVEL 0
#define PIN_OLD_RELAY               21
`;

  const drift = checkPinMapDrift(bsp, driftedHeader, 'board_pins.h');
  assert.equal(drift.inSync, false);
  assert.ok(drift.issues.some((i) => i.kind === 'PIN_MISMATCH' && i.macroName === 'PIN_LCD_RES_N'));
  assert.ok(drift.issues.some((i) => i.kind === 'POLARITY_INVERTED' && i.macroName === 'PIN_LCD_RES_N_ACTIVE_LEVEL'));
  assert.ok(drift.issues.some((i) => i.kind === 'REMOVED_IN_SCHEMATIC' && i.macroName === 'PIN_OLD_RELAY'));
  assert.ok(drift.issues.some((i) => i.kind === 'MISSING_IN_FIRMWARE' && i.macroName === 'PIN_LED_AI_STAT'));

  const md = renderPinMapDriftMarkdown(drift);
  assert.match(md, /软硬引脚双向漂移校验报告/);
  assert.match(md, /PIN_MISMATCH/);
});

test('M9: 20-mutant hardware defect injection self-proof achieves 100% Recall and 100% Precision (0 FP / 0 FN)', () => {
  const report = runMutationSelfProof();
  assert.equal(report.totalMutants, 20);
  assert.equal(report.goldenCleanControls, 1);

  const failedCases = report.results.filter((r) => !r.passed);
  assert.equal(
    failedCases.length,
    0,
    `Expected all 20 mutants + 1 clean control to pass, failed: ${JSON.stringify(failedCases)}`
  );
  assert.equal(report.truePositives, 20);
  assert.equal(report.falseNegatives, 0);
  assert.equal(report.falsePositives, 0);
  assert.equal(report.precision, 100);
  assert.equal(report.recall, 100);
  assert.equal(report.f1Score, 100);

  const md = renderMutationReportMarkdown(report);
  assert.match(md, /20 项硬件缺陷变异注入自证成绩单/);
  assert.match(md, /100%/);
});

test('M9: Zero-dependency stdio MCP Server handles initialize, tools/list, and tools/call cleanly', async () => {
  const initResp = await handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' });
  assert.ok(initResp && initResp.result);
  assert.equal((initResp.result as { serverInfo: { name: string } }).serverInfo.name, 'schguard-ai');

  const listResp = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.ok(listResp && listResp.result);
  const tools = (listResp.result as { tools: typeof MCP_TOOLS }).tools;
  assert.equal(tools.length, 8);
  assert.ok(tools.some((t) => t.name === 'schguard_audit'));
  assert.ok(tools.some((t) => t.name === 'schguard_pinmap_check'));
  assert.ok(tools.some((t) => t.name === 'schguard_highlight'));
  assert.ok(tools.some((t) => t.name === 'schguard_mutate'));

  const netPath = path.resolve(process.cwd(), 'examples', 'case1_usbc_555', 'board.net');
  const auditResp = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'schguard_audit', arguments: { netlist: netPath, format: 'markdown' } }
  });
  assert.ok(auditResp && auditResp.result);
  const text = (auditResp.result as { content: Array<{ text: string }> }).content[0].text;
  assert.match(text, /USBC-CC-MISSING/);
  assert.match(text, /PWR-IC-UNDERVOLTAGE/);

  const mutResp = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'schguard_mutate', arguments: { format: 'json' } }
  });
  assert.ok(mutResp && mutResp.result);
  const mutJson = JSON.parse((mutResp.result as { content: Array<{ text: string }> }).content[0].text);
  assert.equal(mutJson.f1Score, 100);
});
