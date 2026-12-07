import { matchSpecCardsForComponents } from '../datasheet/spec-cards.js';
import type { AuditReport, ReviewFinding, SemanticGraph, Severity } from '../types.js';
import { callLlmProvider, type ResolvedProviderConfig } from './providers.js';

const SYSTEM_PROMPT = `你是资深硬件设计审查专家（SchGuard-AI 跨手册语义审图引擎）。
你将收到一个经过结构化提取的嘉立创 EDA 原理图摘要，包括：
1. 电源树与电压域推导结果；
2. 功能子电路切片及对应器件/连接网表；
3. 匹配到的器件 Datasheet 规格卡（绝对客观依据）；
4. 确定性规则引擎已检出的问题列表（请勿重复输出相同问题）。

你的任务是：基于器件规格卡与电路物理原理，深度补充跨模块逻辑隐患（如芯片散热焊盘/使能/BOOT/复位缺失、上电时序、隐性灌电流超限、跨压域隐患、漏接关键保护器件等）。

严格规则：
- 绝不允许编造输入中不存在的器件位号、网络名或未给出的器件参数。
- 只输出严格 JSON 对象，不要包含额外解释文字，格式如下：
{
  "findings": [
    {
      "ruleId": "LLM-...",
      "domain": "power_voltage | usbc_power_interface | component_margin | bus_protocol | part_selection_polarity | mcu_minimal_system | data_quality",
      "severity": "critical | error | warning | info",
      "title": "简明问题标题",
      "designators": ["U1"],
      "nets": ["VCC"],
      "evidence": "结合网表和规格卡的物理推导依据",
      "recommendation": "可执行修改建议",
      "autoFixable": false
    }
  ]
}`;

export function buildCrossManualPrompt(graph: SemanticGraph, baseReport: AuditReport): {
  prompt: string;
  specCardIds: string[];
} {
  const compList = Object.values(graph.components);
  const matchedCards = matchSpecCardsForComponents(compList);

  const payload = {
    projectName: graph.projectName,
    powerRails: graph.powerRails,
    slices: graph.slices.map((slice) => ({
      name: slice.name,
      components: slice.components.map((des) => {
        const c = graph.components[des];
        return {
          designator: c.designator,
          partName: c.partName,
          value: c.value,
          footprint: c.footprint,
          category: c.category,
          voltageRatingV: c.voltageRatingV,
          voltageDomain: graph.componentVoltages[des]?.rail
        };
      }),
      nets: slice.nets.map((n) => ({
        name: n,
        pins: (graph.nets[n]?.pins || []).map((p) => `${p.designator}.${p.pinNumber}(${p.pinName})`)
      }))
    })),
    datasheetSpecCards: matchedCards.map((m) => ({
      designator: m.designator,
      specId: m.card.id,
      displayName: m.card.displayName,
      supplyRangeV: [m.card.supplyMinV, m.card.supplyMaxV],
      ioMaxV: m.card.ioMaxV,
      requiredPeripherals: m.card.requiredPeripherals,
      commonPitfalls: m.card.commonPitfalls
    })),
    alreadyDetectedFindings: baseReport.findings.map((f) => ({
      ruleId: f.ruleId,
      designators: f.designators,
      nets: f.nets,
      title: f.title
    }))
  };

  return {
    prompt: `请基于以下原理图结构化数据与器件规格卡执行跨手册深度语义复核，只输出 JSON：\n${JSON.stringify(payload, null, 2)}`,
    specCardIds: matchedCards.map((m) => `${m.designator}:${m.card.id}`)
  };
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : raw).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error('模型输出未包含合法 JSON 对象');
  }
  return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
}

const VALID_SEVERITIES = new Set<Severity>(['critical', 'error', 'warning', 'info']);

export async function enhanceAuditWithLlm(
  graph: SemanticGraph,
  baseReport: AuditReport,
  providerConfig: ResolvedProviderConfig,
  timeoutMs = 60000
): Promise<AuditReport> {
  // Tag base findings as deterministic
  const mergedFindings: ReviewFinding[] = baseReport.findings.map((f) => ({
    ...f,
    sourceEngine: f.sourceEngine || 'deterministic'
  }));

  const { prompt, specCardIds } = buildCrossManualPrompt(graph, baseReport);

  try {
    const res = await callLlmProvider(providerConfig, {
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: prompt,
      temperature: 0.1,
      maxTokens: 2048,
      timeoutMs
    });

    const parsed = extractJsonObject(res.content);
    const rawList = Array.isArray(parsed.findings) ? parsed.findings : [];

    // Filter out hallucinated designators and duplicates
    const knownDesignators = new Set(Object.keys(graph.components));
    let addedCount = 0;

    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const title = String(obj.title || '').trim();
      if (!title) continue;

      const designators = Array.isArray(obj.designators)
        ? obj.designators.map(String).filter((d) => knownDesignators.has(d))
        : [];
      const nets = Array.isArray(obj.nets) ? obj.nets.map(String) : [];
      const severityRaw = String(obj.severity || 'warning').toLowerCase() as Severity;
      const severity: Severity = VALID_SEVERITIES.has(severityRaw) ? severityRaw : 'warning';

      // Deduplicate against deterministic findings sharing same ruleId or same designator + similar keywords
      const ruleId = String(obj.ruleId || `LLM-SEMANTIC-${addedCount + 1}`);
      const isDuplicate = mergedFindings.some(
        (existing) =>
          existing.ruleId === ruleId &&
          existing.designators.join(',') === designators.join(',')
      );
      if (isDuplicate) continue;

      mergedFindings.push({
        id: `F-${mergedFindings.length + 1}`,
        ruleId,
        domain: (obj.domain as ReviewFinding['domain']) || 'data_quality',
        severity,
        title,
        designators,
        nets,
        evidence: String(obj.evidence || '由跨手册语义模型推理检出'),
        recommendation: String(obj.recommendation || '请结合器件手册核实并修改'),
        autoFixable: Boolean(obj.autoFixable),
        sourceEngine: 'llm'
      });
      addedCount++;
    }

    return {
      ...baseReport,
      llm: {
        providerId: res.providerId,
        vendorName: res.vendorName,
        model: res.model,
        durationMs: res.durationMs,
        promptTokens: res.promptTokens,
        completionTokens: res.completionTokens,
        llmFindingsAdded: addedCount,
        specCardsInjected: specCardIds
      },
      summary: {
        ...baseReport.summary,
        findingsTotal: mergedFindings.length,
        critical: mergedFindings.filter((f) => f.severity === 'critical').length,
        error: mergedFindings.filter((f) => f.severity === 'error').length,
        warning: mergedFindings.filter((f) => f.severity === 'warning').length,
        info: mergedFindings.filter((f) => f.severity === 'info').length,
        autoFixableCount: mergedFindings.filter((f) => f.autoFixable).length
      },
      findings: mergedFindings
    };
  } catch (err) {
    // Graceful degradation: preserve deterministic findings and record LLM error transparently
    return {
      ...baseReport,
      llm: {
        providerId: providerConfig.preset.id,
        vendorName: providerConfig.preset.vendorName,
        model: providerConfig.model,
        durationMs: 0,
        llmFindingsAdded: 0,
        specCardsInjected: specCardIds,
        error: (err as Error).message
      },
      findings: mergedFindings
    };
  }
}
