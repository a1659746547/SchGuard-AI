import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { DEFAULT_BENCHMARK_CASES, renderBenchmarkMarkdown, runMultiModelBenchmark } from '../src/benchmark/runner.js';
import { matchSpecCardsForComponents } from '../src/datasheet/spec-cards.js';
import { parseProtel2Netlist } from '../src/eda/netlist.js';
import { buildSemanticGraph } from '../src/graph/semantic-graph.js';
import { PROVIDER_PRESETS, resolveProvider } from '../src/llm/providers.js';
import { enhanceAuditWithLlm } from '../src/llm/reviewer.js';
import { renderHtmlReport } from '../src/report/html.js';
import { runDeterministicAudit } from '../src/rules/engine.js';

const FIXTURE_SAMPLE2 = path.resolve('tests/fixtures/sample2_mcu_multirail.net');

test('Provider registry exposes all 10 registered global vendors plus mock', () => {
  const realVendors = Object.keys(PROVIDER_PRESETS).filter((k) => k !== 'mock');
  assert.equal(realVendors.length, 10);
  for (const id of ['deepseek', 'qwen', 'glm', 'kimi', 'doubao', 'minimax', 'gemini', 'claude', 'openai', 'mistral']) {
    assert.ok(PROVIDER_PRESETS[id], `Missing preset for ${id}`);
  }
});

test('Sample 2 multi-rail MCU board catches cross-domain IO, I2C pull-up, UART TX-TX, and missing decoupling', () => {
  const raw = fs.readFileSync(FIXTURE_SAMPLE2, 'utf8');
  const graph = buildSemanticGraph(parseProtel2Netlist(raw), 'Sample2_MCU');
  const report = runDeterministicAudit(graph, FIXTURE_SAMPLE2);

  const ruleIds = new Set(report.findings.map((f) => f.ruleId));
  assert.ok(ruleIds.has('BUS-I2C-NO-PULLUP'), 'Must catch missing I2C pull-ups');
  assert.ok(ruleIds.has('BUS-UART-TX-TO-TX'), 'Must catch UART TX-to-TX direct conflict');
  assert.ok(ruleIds.has('PWR-CROSS-DOMAIN-IO'), 'Must catch 5V CH340G wired directly to 3.3V STM32F103');
  assert.ok(ruleIds.has('MCU-MISSING-DECOUPLING'), 'Must catch missing 3V3 decoupling capacitor on STM32');

  const cards = matchSpecCardsForComponents(Object.values(graph.components));
  assert.ok(cards.some((c) => c.card.id === 'STM32F103_MCU'));
  assert.ok(cards.some((c) => c.card.id === 'FUSB302B_PD'));
});

test('Cross-manual LLM enhancement merges findings, injects spec cards, and renders self-contained HTML report', async () => {
  const raw = fs.readFileSync(FIXTURE_SAMPLE2, 'utf8');
  const graph = buildSemanticGraph(parseProtel2Netlist(raw), 'Sample2_MCU');
  const base = runDeterministicAudit(graph, FIXTURE_SAMPLE2);
  const mockProvider = resolveProvider('mock');

  const enhanced = await enhanceAuditWithLlm(graph, base, mockProvider);
  assert.ok(enhanced.llm, 'LLM metadata should be attached');
  assert.equal(enhanced.llm.providerId, 'mock');
  assert.ok(enhanced.llm.specCardsInjected.length >= 2, 'Should inject matched Datasheet Spec Cards');
  assert.ok(enhanced.llm.llmFindingsAdded >= 1, 'Mock LLM should contribute additional BOOT0 spec-card finding');

  const html = renderHtmlReport(enhanced);
  assert.ok(html.includes('<!DOCTYPE html>'));
  assert.ok(html.includes('#嘉立创EDA AI生态热身赛'));
  assert.ok(html.includes('PWR-CROSS-DOMAIN-IO'));
  assert.ok(html.includes('LLM-MCU-BOOT0-CHECK'));
});

test('Multi-model benchmark runner evaluates cases and formats reproducible Markdown leaderboard', async () => {
  const mockProvider = resolveProvider('mock');
  const bench = await runMultiModelBenchmark([mockProvider], DEFAULT_BENCHMARK_CASES, process.cwd());
  assert.equal(bench.totalVendorsTested, 1);
  assert.equal(bench.passedVendorsCount, 1);
  assert.equal(bench.vendors[0].passedCases, 4);

  const md = renderBenchmarkMarkdown(bench);
  assert.ok(md.includes('多模型厂商横向兼容'));
  assert.ok(md.includes('估算成本 (RMB)'));
  assert.ok(md.includes('✅ PASS'));
});
