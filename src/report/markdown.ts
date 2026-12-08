import type { AuditReport } from '../types.js';

const SEVERITY_BADGE: Record<string, string> = {
  critical: '🔴 CRITICAL',
  error: '🟠 ERROR',
  warning: '🟡 WARNING',
  info: '🔵 INFO'
};

export function renderMarkdownReport(report: AuditReport): string {
  const lines: string[] = [];
  lines.push(`# SchGuard-AI 原理图深度语义审查报告`);
  lines.push('');
  lines.push(`- **审查来源**：\`${report.source}\``);
  lines.push(`- **生成时间**：\`${report.timestamp}\``);
  lines.push(`- **工程规模**：${report.summary.componentCount} 颗器件 / ${report.summary.netCount} 条网络 / ${report.summary.powerRailCount} 条电源轨 / ${report.summary.sliceCount} 个子电路切片${report.summary.readabilityScore !== undefined ? ` / **大厂可读性评分：${report.summary.readabilityScore}/100**` : ''}`);
  lines.push(`- **缺陷汇总**：共 **${report.summary.findingsTotal}** 项（🔴 Critical: ${report.summary.critical} · 🟠 Error: ${report.summary.error} · 🟡 Warning: ${report.summary.warning} · 🔵 Info: ${report.summary.info}），其中 **${report.summary.autoFixableCount}** 项支持自动补丁修复`);
  if (report.llm) {
    lines.push(
      `- **跨手册 LLM 推理**：${report.llm.vendorName} (\`${report.llm.model}\`) · 耗时 ${report.llm.durationMs}ms · 注入规格卡 ${report.llm.specCardsInjected.length} 份 · 新增语义发现 +${report.llm.llmFindingsAdded}${report.llm.error ? `（降级提示：${report.llm.error}）` : ''}`
    );
  }
  lines.push('');

  lines.push(`## 一、电源树与电压域推导`);
  lines.push('');
  if (report.powerRails.length === 0) {
    lines.push('_未识别到显式命名电源轨。_');
  } else {
    lines.push('| 电源网络 | 类型 | 标称/工作电压 | 上游电源 | 连接器件数 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const r of report.powerRails) {
      const vStr =
        r.nominalVoltageV !== null ? `${r.nominalVoltageV}V (${r.minVoltageV}~${r.maxVoltageV}V)` : '未知';
      lines.push(`| \`${r.netName}\` | ${r.kind} | ${vStr} | ${r.upstreamRail ? `\`${r.upstreamRail}\`` : '-'} | ${r.sinkComponents.length} |`);
    }
  }
  lines.push('');

  lines.push(`## 二、功能子电路切片`);
  lines.push('');
  for (const s of report.slices) {
    lines.push(`- **${s.name}** (\`${s.id}\`)：${s.components.join(', ')}`);
  }
  lines.push('');

  lines.push(`## 三、审查发现明细`);
  lines.push('');
  if (report.findings.length === 0) {
    lines.push('✅ 未检出电气逻辑缺陷。');
  } else {
    for (const f of report.findings) {
      lines.push(`### ${SEVERITY_BADGE[f.severity] || f.severity} [${f.ruleId}] ${f.title}`);
      lines.push(`- **涉及位号**：${f.designators.length ? f.designators.map((d) => `\`${d}\``).join(', ') : '-'}`);
      lines.push(`- **涉及网络**：${f.nets.length ? f.nets.map((n) => `\`${n}\``).join(', ') : '-'}`);
      lines.push(`- **工程依据**：${f.evidence}`);
      lines.push(`- **修复建议**：${f.recommendation}`);
      lines.push(`- **自动修复**：${f.autoFixable ? '✅ 支持生成 Patch Plan 写回修复' : '⚠️ 需人工确认'}`);
      lines.push('');
    }
  }

  return lines.join('\n');
}
