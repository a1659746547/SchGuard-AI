import type { AuditReport } from '../types.js';
import type { EdaBridge } from './bridge.js';

export interface HighlightResult {
  highlightedComponents: string[];
  boxesCreated: number;
  labelsCreated: number;
  skippedDesignators: string[];
}

export interface ClearHighlightResult {
  removedRectangles: number;
  removedTexts: number;
}

const HL_TEXT_PREFIX = '[SG-HL]';

/**
 * 在嘉立创 EDA 原理图画布上为审图发现的缺陷器件绘制醒目的红/橙色高亮警示框与规则编号标签，
 * 方便工程师一键定位问题器件；可通过 clearHighlightsOnCanvas 无损一键清除。
 */
export async function highlightFindingsOnCanvas(
  bridge: EdaBridge,
  sessionId: string,
  report: AuditReport,
  clearPrevious = true
): Promise<HighlightResult> {
  const targetFindings = report.findings.filter(
    (f) => f.severity === 'critical' || f.severity === 'error' || f.severity === 'warning'
  );

  // Map designator -> highest severity & rule summaries
  const desMap: Record<string, { severity: 'critical' | 'error' | 'warning'; rules: string[] }> = {};
  const sevRank = { critical: 3, error: 2, warning: 1 } as const;

  for (const f of targetFindings) {
    const sev = f.severity as 'critical' | 'error' | 'warning';
    for (const rawDes of f.designators) {
      const des = rawDes.replace(/\([^)]*\)/g, '').trim();
      if (!des) continue;
      if (!desMap[des]) {
        desMap[des] = { severity: sev, rules: [f.ruleId] };
      } else {
        if (sevRank[sev] > sevRank[desMap[des].severity]) {
          desMap[des].severity = sev;
        }
        if (!desMap[des].rules.includes(f.ruleId)) {
          desMap[des].rules.push(f.ruleId);
        }
      }
    }
  }

  const script = `
    const desMap = args.desMap;
    const clearPrevious = args.clearPrevious;
    const HL_PREFIX = args.prefix;

    if (clearPrevious) {
      const oldTexts = (await eda.sch_PrimitiveText.getAll()) || [];
      const oldHlTexts = oldTexts.filter(t => String(t.getState_Content() || '').startsWith(HL_PREFIX));
      const hlAnchors = oldHlTexts.map(t => ({ x: Math.round(t.getState_X()), y: Math.round(t.getState_Y()) }));
      if (oldHlTexts.length > 0) {
        await eda.sch_PrimitiveText.delete(oldHlTexts.map(t => t.getState_PrimitiveId()));
      }
      if (hlAnchors.length > 0) {
        const oldRects = (await eda.sch_PrimitiveRectangle.getAll()) || [];
        const delRects = [];
        for (const r of oldRects) {
          const rx = Math.round(r.getState_TopLeftX());
          const ry = Math.round(r.getState_TopLeftY());
          const color = String(r.getState_LineColor ? r.getState_LineColor() : '').toUpperCase();
          if ((color === '#DC2626' || color === '#EA580C' || color === '#D97706') &&
              hlAnchors.some(a => Math.abs(a.x - rx) <= 10 && Math.abs(a.y - (ry + 12)) <= 20)) {
            delRects.push(r.getState_PrimitiveId());
          }
        }
        if (delRects.length > 0) await eda.sch_PrimitiveRectangle.delete(delRects);
      }
    }

    const comps = (await eda.sch_PrimitiveComponent.getAll()) || [];
    const highlighted = [];
    const skipped = [];
    let boxesCreated = 0;
    let labelsCreated = 0;

    for (const [des, info] of Object.entries(desMap)) {
      const comp = comps.find(c => String(c.getState_Designator() || '').trim() === des);
      if (!comp) {
        skipped.push(des);
        continue;
      }
      const pins = (await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(comp.getState_PrimitiveId())) || [];
      let minX = comp.getState_X() - 25;
      let maxX = comp.getState_X() + 25;
      let minY = comp.getState_Y() - 25;
      let maxY = comp.getState_Y() + 25;
      for (const p of pins) {
        const px = p.getState_X();
        const py = p.getState_Y();
        if (px - 15 < minX) minX = px - 15;
        if (px + 15 > maxX) maxX = px + 15;
        if (py - 15 < minY) minY = py - 15;
        if (py + 15 > maxY) maxY = py + 15;
      }
      const color = info.severity === 'critical' ? '#DC2626' : info.severity === 'error' ? '#EA580C' : '#D97706';
      const w = Math.max(40, Math.round(maxX - minX));
      const h = Math.max(40, Math.round(maxY - minY));
      const tx = Math.round(minX);
      const ty = Math.round(maxY);

      await eda.sch_PrimitiveRectangle.create(tx, ty, w, h, 4, 0, color, 'none', 2, 1, null, null);
      boxesCreated++;

      const labelText = HL_PREFIX + ' ' + des + ': ' + info.rules.slice(0, 2).join(', ');
      await eda.sch_PrimitiveText.create(tx, ty + 12, labelText, 0, color, 'Microsoft YaHei', 9, true);
      labelsCreated++;
      highlighted.push(des);
    }

    await eda.sch_Document.save();
    return { highlightedComponents: highlighted, boxesCreated, labelsCreated, skippedDesignators: skipped };
  `;

  const res = await bridge.invoke<HighlightResult>(
    sessionId,
    script,
    { desMap, clearPrevious, prefix: HL_TEXT_PREFIX },
    45000
  );
  if (!res.ok || !res.value) {
    throw new Error(`画布缺陷高亮失败: ${res.error?.code ?? 'UNKNOWN'} - ${res.error?.message ?? 'No data'}`);
  }
  return res.value;
}

/**
 * 清除由 SchGuard-AI 绘制的画布缺陷高亮警示框与标签。
 */
export async function clearHighlightsOnCanvas(
  bridge: EdaBridge,
  sessionId: string
): Promise<ClearHighlightResult> {
  const script = `
    const HL_PREFIX = args.prefix;
    const oldTexts = (await eda.sch_PrimitiveText.getAll()) || [];
    const oldHlTexts = oldTexts.filter(t => String(t.getState_Content() || '').startsWith(HL_PREFIX));
    const hlAnchors = oldHlTexts.map(t => ({ x: Math.round(t.getState_X()), y: Math.round(t.getState_Y()) }));
    if (oldHlTexts.length > 0) {
      await eda.sch_PrimitiveText.delete(oldHlTexts.map(t => t.getState_PrimitiveId()));
    }
    let removedRects = 0;
    if (hlAnchors.length > 0) {
      const oldRects = (await eda.sch_PrimitiveRectangle.getAll()) || [];
      const delRects = [];
      for (const r of oldRects) {
        const rx = Math.round(r.getState_TopLeftX());
        const ry = Math.round(r.getState_TopLeftY());
        const color = String(r.getState_LineColor ? r.getState_LineColor() : '').toUpperCase();
        if ((color === '#DC2626' || color === '#EA580C' || color === '#D97706') &&
            hlAnchors.some(a => Math.abs(a.x - rx) <= 10 && Math.abs(a.y - (ry + 12)) <= 20)) {
          delRects.push(r.getState_PrimitiveId());
        }
      }
      if (delRects.length > 0) {
        await eda.sch_PrimitiveRectangle.delete(delRects);
        removedRects = delRects.length;
      }
    }
    await eda.sch_Document.save();
    return { removedRectangles: removedRects, removedTexts: oldHlTexts.length };
  `;

  const res = await bridge.invoke<ClearHighlightResult>(sessionId, script, { prefix: HL_TEXT_PREFIX }, 30000);
  if (!res.ok || !res.value) {
    throw new Error(`清除画布高亮失败: ${res.error?.code ?? 'UNKNOWN'} - ${res.error?.message ?? 'No data'}`);
  }
  return res.value;
}
