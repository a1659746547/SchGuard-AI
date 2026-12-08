import type { AuditReport } from '../types.js';
import { renderBlockDiagramSvg, renderPowerTopologySvg } from './diagrams.js';

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderHtmlReport(report: AuditReport): string {
  const sevColors: Record<string, { bg: string; border: string; badge: string; label: string }> = {
    critical: { bg: '#2b1215', border: '#ef4444', badge: '#dc2626', label: 'CRITICAL' },
    error: { bg: '#2b1b10', border: '#f97316', badge: '#ea580c', label: 'ERROR' },
    warning: { bg: '#29220e', border: '#eab308', badge: '#ca8a04', label: 'WARNING' },
    info: { bg: '#0f1f2e', border: '#38bdf8', badge: '#0284c7', label: 'INFO' }
  };

  const railsHtml = report.powerRails
    .map((r) => {
      const vText =
        r.nominalVoltageV !== null ? `${r.nominalVoltageV}V (${r.minVoltageV}~${r.maxVoltageV}V)` : '未知';
      return `<tr>
        <td><code>${esc(r.netName)}</code></td>
        <td><span class="pill">${esc(r.kind)}</span></td>
        <td>${esc(vText)}</td>
        <td>${r.upstreamRail ? `<code>${esc(r.upstreamRail)}</code>` : '-'}</td>
        <td>${r.sinkComponents.length}</td>
      </tr>`;
    })
    .join('');

  const slicesHtml = report.slices
    .map(
      (s) => `<div class="slice-card">
        <div class="slice-title">${esc(s.name)} <span class="muted">(${esc(s.id)})</span></div>
        <div class="chips">${s.components.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>
      </div>`
    )
    .join('');

  const findingsHtml =
    report.findings.length === 0
      ? '<div class="empty-ok">✅ 未检出电气逻辑缺陷，原理图审查通过。</div>'
      : report.findings
          .map((f) => {
            const st = sevColors[f.severity] || sevColors.info;
            const engineTag = f.sourceEngine === 'llm' ? '🤖 跨手册 LLM 推理' : '⚙️ 确定性规则引擎';
            return `<div class="finding" data-sev="${esc(f.severity)}" data-fix="${f.autoFixable ? '1' : '0'}" style="background:${st.bg};border-left:4px solid ${st.border};">
              <div class="finding-head">
                <span class="badge" style="background:${st.badge};">${st.label}</span>
                <code class="rule-id">${esc(f.ruleId)}</code>
                <span class="engine-tag">${engineTag}</span>
                ${f.autoFixable ? '<span class="fix-tag">🔧 支持自动补丁修复</span>' : ''}
              </div>
              <h3>${esc(f.title)}</h3>
              <div class="meta-row">
                <span><strong>涉及位号：</strong>${f.designators.length ? f.designators.map((d) => `<code>${esc(d)}</code>`).join(' ') : '-'}</span>
                <span><strong>涉及网络：</strong>${f.nets.length ? f.nets.map((n) => `<code>${esc(n)}</code>`).join(' ') : '-'}</span>
              </div>
              <p><strong>工程依据：</strong>${esc(f.evidence)}</p>
              <p><strong>修复建议：</strong>${esc(f.recommendation)}</p>
              ${f.suggestedPatch ? `<pre class="patch-pre">Patch Plan: ${esc(JSON.stringify(f.suggestedPatch))}</pre>` : ''}
            </div>`;
          })
          .join('');

  const llmBanner = report.llm
    ? `<div class="llm-banner">
        <strong>🤖 跨手册 LLM 深度审查：</strong>
        ${esc(report.llm.vendorName)} (<code>${esc(report.llm.model)}</code>) ·
        耗时 <code>${report.llm.durationMs}ms</code> ·
        新增发现 <code>+${report.llm.llmFindingsAdded}</code> ·
        注入规格卡 <code>${report.llm.specCardsInjected.length}</code> 份
        ${report.llm.error ? `<span class="err-inline">（降级原因：${esc(report.llm.error)}）</span>` : ''}
      </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>SchGuard-AI 原理图深度语义审查报告</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; background: #0b1120; color: #e2e8f0; line-height: 1.6; }
  .wrap { max-width: 1120px; margin: 0 auto; padding: 28px 20px 60px; }
  header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1px solid #1e293b; padding-bottom: 16px; margin-bottom: 20px; flex-wrap: wrap; gap: 12px; }
  h1 { margin: 0; font-size: 24px; color: #f8fafc; }
  .subtitle { color: #94a3b8; font-size: 13px; margin-top: 4px; }
  .tag-event { background: #1d4ed8; color: #eff6ff; font-size: 12px; padding: 4px 10px; border-radius: 999px; font-weight: 600; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .stat { background: #111827; border: 1px solid #1f2937; border-radius: 10px; padding: 14px 16px; }
  .stat .label { color: #94a3b8; font-size: 12px; }
  .stat .val { font-size: 26px; font-weight: 700; margin-top: 4px; color: #f8fafc; }
  .stat.crit .val { color: #f87171; }
  .stat.fix .val { color: #34d399; }
  .llm-banner { background: #172554; border: 1px solid #1d4ed8; border-radius: 8px; padding: 10px 14px; font-size: 13px; margin-bottom: 20px; }
  .err-inline { color: #fca5a5; margin-left: 6px; }
  h2 { font-size: 17px; color: #f1f5f9; margin: 26px 0 12px; border-left: 3px solid #38bdf8; padding-left: 10px; }
  table { width: 100%; border-collapse: collapse; background: #111827; border-radius: 8px; overflow: hidden; font-size: 13px; }
  th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid #1f2937; }
  th { background: #1e293b; color: #cbd5e1; }
  code { background: #1e293b; color: #7dd3fc; padding: 1px 6px; border-radius: 4px; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; }
  .pill { background: #334155; color: #e2e8f0; padding: 2px 8px; border-radius: 999px; font-size: 11px; }
  .slices { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
  .slice-card { background: #111827; border: 1px solid #1f2937; border-radius: 8px; padding: 12px 14px; }
  .slice-title { font-weight: 600; font-size: 14px; margin-bottom: 8px; }
  .muted { color: #64748b; font-weight: 400; font-size: 12px; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip { background: #1e293b; color: #cbd5e1; border-radius: 6px; padding: 2px 8px; font-size: 12px; font-family: monospace; }
  .finding { border-radius: 8px; padding: 14px 16px; margin-bottom: 14px; border: 1px solid #1f2937; }
  .finding-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
  .badge { color: #fff; font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 4px; }
  .engine-tag { background: #1e293b; color: #cbd5e1; font-size: 11px; padding: 2px 8px; border-radius: 4px; }
  .fix-tag { background: #064e3b; color: #6ee7b7; font-size: 11px; padding: 2px 8px; border-radius: 4px; }
  .finding h3 { margin: 4px 0 8px; font-size: 15px; color: #f8fafc; }
  .meta-row { display: flex; gap: 18px; flex-wrap: wrap; font-size: 13px; margin-bottom: 6px; }
  .finding p { margin: 6px 0; font-size: 13px; color: #cbd5e1; }
  .patch-pre { background: #0f172a; border: 1px solid #1e293b; border-radius: 6px; padding: 8px 10px; font-size: 12px; color: #6ee7b7; overflow-x: auto; margin: 8px 0 0; }
  .empty-ok { background: #052e16; border: 1px solid #16a34a; color: #86efac; padding: 16px; border-radius: 8px; font-weight: 600; }
  .vendor-strip { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 18px; align-items: center; font-size: 12px; color: #94a3b8; }
  .vendor-badge { background: #1e293b; border: 1px solid #334155; color: #cbd5e1; padding: 2px 8px; border-radius: 999px; font-size: 11px; }
  .filter-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
  .filter-btn { background: #111827; border: 1px solid #334155; color: #cbd5e1; padding: 5px 12px; border-radius: 6px; font-size: 12px; cursor: pointer; }
  .filter-btn.active { background: #1d4ed8; border-color: #3b82f6; color: #fff; font-weight: 600; }
</style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>SchGuard-AI 原理图深度语义审查报告</h1>
        <div class="subtitle">来源：${esc(report.source)} · 生成时间：${esc(report.timestamp)}</div>
      </div>
      <span class="tag-event">#嘉立创EDA AI生态热身赛</span>
    </header>

    <div class="stats">
      <div class="stat"><div class="label">器件 / 网络</div><div class="val">${report.summary.componentCount} / ${report.summary.netCount}</div></div>
      <div class="stat"><div class="label">大厂规范可读性评分</div><div class="val" style="color:#38bdf8;">${report.summary.readabilityScore ?? 100} / 100</div></div>
      <div class="stat crit"><div class="label">严重缺陷 (Critical+Error)</div><div class="val">${report.summary.critical + report.summary.error}</div></div>
      <div class="stat fix"><div class="label">支持自动补丁修复</div><div class="val">${report.summary.autoFixableCount}</div></div>
    </div>

    <div class="vendor-strip">
      <span>跨 8 大厂参考规范引擎：</span>
      <span class="vendor-badge">NVIDIA</span>
      <span class="vendor-badge">Espressif</span>
      <span class="vendor-badge">Nordic</span>
      <span class="vendor-badge">Raspberry Pi</span>
      <span class="vendor-badge">Radxa</span>
      <span class="vendor-badge">TI</span>
      <span class="vendor-badge">ST</span>
      <span class="vendor-badge">Google Coral</span>
    </div>

    ${llmBanner}

    <h2>一、系统功能框图（NVIDIA Block Diagram 风格）</h2>
    ${renderBlockDiagramSvg(report.slices)}

    <h2>二、电源拓扑树（NVIDIA Power Topology 风格）</h2>
    ${renderPowerTopologySvg(report.powerRails)}
    <table style="margin-top:12px;">
      <thead><tr><th>电源网络</th><th>类型</th><th>标称 / 工作电压</th><th>上游电源</th><th>连接器件数</th></tr></thead>
      <tbody>${railsHtml || '<tr><td colspan="5">未识别到显式命名电源轨</td></tr>'}</tbody>
    </table>

    ${
      report.designNotes && report.designNotes.length > 0
        ? `<h2>三、自动生成大厂工程设计注释（Design Notes &amp; Formulas）</h2>
           <div class="slice-card" style="border-style:dashed;border-color:#475569;">
             ${report.designNotes.map((n) => `<div style="font-family:monospace;font-size:12px;margin:4px 0;color:#e2e8f0;">• ${esc(n)}</div>`).join('')}
           </div>`
        : ''
    }

    <h2>四、功能子电路切片</h2>
    <div class="slices">${slicesHtml}</div>

    <h2>五、深度审查发现明细（共 ${report.summary.findingsTotal} 项）</h2>
    ${
      report.findings.length > 0
        ? `<div class="filter-bar">
            <button class="filter-btn active" onclick="filterFindings('all', this)">全部 (${report.summary.findingsTotal})</button>
            <button class="filter-btn" onclick="filterFindings('critical', this)">🔴 Critical (${report.summary.critical})</button>
            <button class="filter-btn" onclick="filterFindings('error', this)">🟠 Error (${report.summary.error})</button>
            <button class="filter-btn" onclick="filterFindings('warning', this)">🟡 Warning (${report.summary.warning})</button>
            <button class="filter-btn" onclick="filterFindings('fixable', this)">🔧 可自动修复 (${report.summary.autoFixableCount})</button>
          </div>`
        : ''
    }
    <div id="findings-list">${findingsHtml}</div>
  </div>
  <script>
    function filterFindings(mode, btn) {
      document.querySelectorAll('.filter-btn').forEach(function (b) { b.classList.remove('active'); });
      if (btn) btn.classList.add('active');
      document.querySelectorAll('#findings-list .finding').forEach(function (el) {
        var sev = el.getAttribute('data-sev');
        var fix = el.getAttribute('data-fix');
        var show = mode === 'all' || (mode === 'fixable' ? fix === '1' : sev === mode);
        el.style.display = show ? '' : 'none';
      });
    }
  </script>
</body>
</html>`;
}
