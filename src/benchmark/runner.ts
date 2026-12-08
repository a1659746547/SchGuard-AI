import fs from 'node:fs';
import path from 'node:path';
import { parseProtel2Netlist } from '../eda/netlist.js';
import { buildSemanticGraph } from '../graph/semantic-graph.js';
import { enhanceAuditWithLlm } from '../llm/reviewer.js';
import type { ResolvedProviderConfig } from '../llm/providers.js';
import { runDeterministicAudit } from '../rules/engine.js';

export interface BenchmarkCase {
  id: string;
  name: string;
  netlistPath: string;
  expectedRuleIds: string[];
  description: string;
}

export interface VendorCaseResult {
  caseId: string;
  caseName: string;
  passed: boolean;
  expectedHits: number;
  expectedTotal: number;
  totalFindings: number;
  llmFindingsAdded: number;
  durationMs: number;
  promptTokens?: number;
  completionTokens?: number;
  error?: string;
}

export interface VendorBenchmarkSummary {
  providerId: string;
  vendorName: string;
  model: string;
  allCasesPassed: boolean;
  passedCases: number;
  totalCases: number;
  totalDurationMs: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  estimatedCostRmb: number;
  reproCommand: string;
  cases: VendorCaseResult[];
}

/** Reference pricing in RMB per 1M tokens (approximate public list prices for cost-efficiency benchmarking) */
const PROVIDER_PRICE_PER_1M_RMB: Record<string, { inRmb: number; outRmb: number }> = {
  deepseek: { inRmb: 2.0, outRmb: 8.0 },
  qwen: { inRmb: 0.8, outRmb: 2.0 },
  glm: { inRmb: 1.0, outRmb: 4.0 },
  kimi: { inRmb: 12.0, outRmb: 12.0 },
  doubao: { inRmb: 0.8, outRmb: 2.0 },
  minimax: { inRmb: 1.0, outRmb: 8.0 },
  gemini: { inRmb: 1.1, outRmb: 4.4 },
  claude: { inRmb: 21.0, outRmb: 105.0 },
  openai: { inRmb: 2.9, outRmb: 11.6 },
  mistral: { inRmb: 14.0, outRmb: 42.0 },
  mock: { inRmb: 0, outRmb: 0 }
};

export interface MultiModelBenchmarkReport {
  tool: string;
  version: string;
  timestamp: string;
  totalVendorsTested: number;
  passedVendorsCount: number;
  cases: Array<{ id: string; name: string; expectedRuleIds: string[] }>;
  vendors: VendorBenchmarkSummary[];
}

export const DEFAULT_BENCHMARK_CASES: BenchmarkCase[] = [
  {
    id: 'case1_usbc_555',
    name: '案例1：Type-C 锂电 555 呼吸灯板（5类致命坑）',
    netlistPath: 'tests/fixtures/sample1_buggy_555.net',
    expectedRuleIds: [
      'USBC-CC-MISSING',
      'PWR-IC-UNDERVOLTAGE',
      'CAP-OVERVOLTAGE',
      'PART-CAP-IS-FUSE',
      'LED-POLARITY-REVERSED'
    ],
    description: '覆盖 Type-C CC 下拉缺失、3.7V 锂电驱 4.5V NE555、4V 电容过压、保险丝误当电容、LED 反接'
  },
  {
    id: 'case2_mcu_multirail',
    name: '案例2：多电压域 STM32+FUSB302 综合板（4类跨模块坑）',
    netlistPath: 'tests/fixtures/sample2_mcu_multirail.net',
    expectedRuleIds: [
      'BUS-I2C-NO-PULLUP',
      'BUS-UART-TX-TO-TX',
      'PWR-CROSS-DOMAIN-IO',
      'MCU-MISSING-DECOUPLING'
    ],
    description: '覆盖 5V/3V3 多压域直连、I2C 缺上拉、UART TX-to-TX 冲突、MCU 缺去耦电容'
  },
  {
    id: 'case4_esp32_ble_iot',
    name: '案例4：ESP32-S3 + Nordic BLE 双 USB-C 物联网板（4类跨大厂坑）',
    netlistPath: 'examples/case4_esp32_ble_iot/board.net',
    expectedRuleIds: [
      'PWR-MULTI-INPUT-BACKFEED',
      'MCU-ESP-EN-RC-MISSING',
      'USB-ESD-MISSING',
      'XTAL-LOAD-CAP-MISSING'
    ],
    description: '覆盖双 USB-C 并联无防倒灌、ESP32 EN 缺 RC 延迟、USB D+/D- 缺 ESD、32MHz 无源晶振缺负载电容'
  },
  {
    id: 'case5_stm32_sd_levelshift',
    name: '案例5：STM32H7 + 电平转换 + 12V LDO + MicroSD 工业板（4类深水坑）',
    netlistPath: 'examples/case5_stm32_sd_levelshift/board.net',
    expectedRuleIds: [
      'LEVEL-SHIFTER-RAIL-INVERTED',
      'MCU-STM32-VCAP-MISSING',
      'PWR-LDO-HIGH-DROPOUT-HEAT',
      'SD-CARD-PULLUP-MISSING'
    ],
    description: '覆盖电平转换 VCCA>VCCB 反接、STM32 VCAP 缺低 ESR 电容、12V→3.3V LDO 高压差发热、MicroSD 缺上拉'
  }
];

export async function runMultiModelBenchmark(
  providers: ResolvedProviderConfig[],
  cases: BenchmarkCase[] = DEFAULT_BENCHMARK_CASES,
  rootDir = process.cwd()
): Promise<MultiModelBenchmarkReport> {
  const vendorSummaries: VendorBenchmarkSummary[] = [];

  for (const provider of providers) {
    const caseResults: VendorCaseResult[] = [];
    let totalDurationMs = 0;

    for (const tc of cases) {
      const fullPath = path.resolve(rootDir, tc.netlistPath);
      const raw = fs.readFileSync(fullPath, 'utf8');
      const graph = buildSemanticGraph(parseProtel2Netlist(raw), tc.id);
      const baseReport = runDeterministicAudit(graph, tc.netlistPath);
      const enhanced = await enhanceAuditWithLlm(graph, baseReport, provider);

      const foundRules = new Set(enhanced.findings.map((f) => f.ruleId));
      const hits = tc.expectedRuleIds.filter((r) => foundRules.has(r)).length;
      const llmErr = enhanced.llm?.error;
      const passed = !llmErr && hits === tc.expectedRuleIds.length;
      const dur = enhanced.llm?.durationMs ?? 0;
      totalDurationMs += dur;

      caseResults.push({
        caseId: tc.id,
        caseName: tc.name,
        passed,
        expectedHits: hits,
        expectedTotal: tc.expectedRuleIds.length,
        totalFindings: enhanced.summary.findingsTotal,
        llmFindingsAdded: enhanced.llm?.llmFindingsAdded ?? 0,
        durationMs: dur,
        promptTokens: enhanced.llm?.promptTokens,
        completionTokens: enhanced.llm?.completionTokens,
        error: llmErr
      });
    }

    const passedCases = caseResults.filter((c) => c.passed).length;
    const totalPromptTokens = caseResults.reduce((acc, c) => acc + (c.promptTokens ?? 0), 0);
    const totalCompletionTokens = caseResults.reduce((acc, c) => acc + (c.completionTokens ?? 0), 0);
    const price = PROVIDER_PRICE_PER_1M_RMB[provider.preset.id] || { inRmb: 2.0, outRmb: 8.0 };
    const estimatedCostRmb = Number(
      ((totalPromptTokens / 1_000_000) * price.inRmb + (totalCompletionTokens / 1_000_000) * price.outRmb).toFixed(5)
    );

    vendorSummaries.push({
      providerId: provider.preset.id,
      vendorName: provider.preset.vendorName,
      model: provider.model,
      allCasesPassed: passedCases === cases.length,
      passedCases,
      totalCases: cases.length,
      totalDurationMs,
      totalPromptTokens,
      totalCompletionTokens,
      estimatedCostRmb,
      reproCommand: `node dist/src/cli.js benchmark --providers ${provider.preset.id} --model ${provider.model}`,
      cases: caseResults
    });
  }

  return {
    tool: 'SchGuard-AI',
    version: '0.8.0',
    timestamp: new Date().toISOString(),
    totalVendorsTested: vendorSummaries.length,
    passedVendorsCount: vendorSummaries.filter((v) => v.allCasesPassed).length,
    cases: cases.map((c) => ({ id: c.id, name: c.name, expectedRuleIds: c.expectedRuleIds })),
    vendors: vendorSummaries
  };
}

export function renderBenchmarkMarkdown(report: MultiModelBenchmarkReport): string {
  const lines: string[] = [];
  lines.push('# SchGuard-AI 多模型厂商横向兼容与成本效益评测记录');
  lines.push('');
  lines.push(`> 生成时间：\`${report.timestamp}\` · 工具版本：\`v${report.version}\` · 实测通过厂商：**${report.passedVendorsCount} / ${report.totalVendorsTested}**`);
  lines.push('');
  lines.push('## 一、评测总表（同一作品版本 · 同一组 4 大跨领域基准测试集）');
  lines.push('');
  lines.push('| 厂商 | 模型名称及版本 | 通过样例 | LLM 新增语义发现 | 总耗时 (ms) | Tokens (In/Out) | 估算成本 (RMB) | 状态 | 复现命令 |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const v of report.vendors) {
    const llmAdded = v.cases.reduce((acc, c) => acc + c.llmFindingsAdded, 0);
    const status = v.allCasesPassed ? '✅ PASS' : '❌ FAIL';
    const tokStr = v.totalPromptTokens + v.totalCompletionTokens > 0
      ? `${v.totalPromptTokens}/${v.totalCompletionTokens}`
      : '-';
    const costStr = v.estimatedCostRmb > 0 ? `¥${v.estimatedCostRmb.toFixed(4)}` : '¥0.0000';
    lines.push(
      `| ${v.vendorName} | \`${v.model}\` | ${v.passedCases}/${v.totalCases} | +${llmAdded} | ${v.totalDurationMs} | ${tokStr} | ${costStr} | ${status} | \`${v.reproCommand}\` |`
    );
  }
  lines.push('');
  lines.push('## 二、逐案例核验详情');
  lines.push('');
  for (const v of report.vendors) {
    lines.push(`### ${v.vendorName} (\`${v.model}\`)`);
    for (const c of v.cases) {
      const icon = c.passed ? '✅' : '❌';
      lines.push(
        `- ${icon} **${c.caseName}**：基准规则命中 \`${c.expectedHits}/${c.expectedTotal}\`，总发现 ${c.totalFindings} 项（LLM 补充 +${c.llmFindingsAdded}），耗时 ${c.durationMs}ms${c.error ? `，错误：\`${c.error}\`` : ''}`
      );
    }
    lines.push('');
  }
  return lines.join('\n');
}
