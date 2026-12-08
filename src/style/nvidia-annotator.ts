import { EdaBridge } from '../eda/bridge.js';
import type { SemanticGraph } from '../types.js';
import { runEnterpriseStyleAudit } from '../rules/style-audit.js';

export interface AnnotateModuleBox {
  id: string;
  title: string;
  designators: string[];
  color: string;
}

export interface NvidiaAnnotateResult {
  boxesDrawn: number;
  notesDrawn: number;
  drcErrors: number;
  drcTotal: number;
  createdIds: string[];
}

const DOMAIN_TITLE_EN: Record<string, { title: string; color: string }> = {
  power_usbc: { title: 'USB-C INPUT & POWER PATH', color: '#0284C7' },
  charger_battery: { title: 'LI-ION CHARGER & BATTERY MGMT', color: '#B45309' },
  mcu_logic: { title: 'CORE LOGIC / TIMER / MCU', color: '#3F6212' },
  bus_interface: { title: 'COMMUNICATION BUS & PERIPHERALS', color: '#0F766E' },
  driver_indicator: { title: 'STATUS INDICATOR & DRIVER', color: '#B91C1C' },
  misc: { title: 'FILTERING & PASSIVE NETWORK', color: '#475569' }
};

export function planNvidiaModuleBoxes(graph: SemanticGraph): AnnotateModuleBox[] {
  const boxes: AnnotateModuleBox[] = [];
  const autoFixParts = Object.keys(graph.components).filter((d) => /^(R|C)_FIX_\d+$/i.test(d));
  const autoFixSet = new Set(autoFixParts);

  for (const slice of graph.slices) {
    const members = slice.components.filter((d) => !autoFixSet.has(d));
    if (members.length === 0) continue;
    const style = DOMAIN_TITLE_EN[slice.domain] || DOMAIN_TITLE_EN.misc;
    boxes.push({
      id: slice.id,
      title: style.title,
      designators: members,
      color: style.color
    });
  }

  if (autoFixParts.length > 0) {
    boxes.push({
      id: 'slice_autofix_patch',
      title: 'SCHGUARD-AI AUTO-FIX PATCHES (5.1kΩ / PULL-UP / DECOUPLING)',
      designators: autoFixParts,
      color: '#059669'
    });
  }

  return boxes;
}

/**
 * Draws NVIDIA Jetson P3768-A04 inspired schematic annotations directly onto an open JLCEDA Pro sheet:
 *  - Centered bold top page title
 *  - Dashed functional module grouping boxes around each subcircuit slice with section titles
 *  - Dashed top-right POWER TOPOLOGY & DESIGN NOTES engineering box with formulas & layout constraints
 */
export async function applyNvidiaStyleAnnotations(
  bridge: EdaBridge,
  sessionId: string,
  graph: SemanticGraph,
  pageTitle?: string
): Promise<NvidiaAnnotateResult> {
  const styleAudit = runEnterpriseStyleAudit(graph);
  const boxes = planNvidiaModuleBoxes(graph);

  const powerLines = graph.powerRails.map((r) => {
    const vStr = r.nominalVoltageV !== null ? `${r.nominalVoltageV}V (${r.minVoltageV}~${r.maxVoltageV}V)` : 'TBD';
    const up = r.upstreamRail ? ` <- ${r.upstreamRail}${r.sourceComponents.length ? ` via ${r.sourceComponents.join('/')}` : ''}` : '';
    return `  * ${r.netName}: ${vStr}${up}`;
  });

  const noteLines: string[] = [
    'POWER TOPOLOGY & ENGINEERING NOTES',
    '--------------------------------------------------',
    'Power Rails:',
    ...(powerLines.length ? powerLines : ['  * (Single / unnamed rail)']),
    '',
    'Design Rules & Formulas:',
    ...styleAudit.designNotes.slice(0, 5).map((n) => `  - ${n}`),
    '',
    `Readability Score: ${styleAudit.readabilityScore}/100  |  Verified by SchGuard-AI`
  ];

  const titleText = (pageTitle || `${graph.projectName || 'SCHEMATIC'} — ENTERPRISE STANDARD`).toUpperCase();

  const script = `
    const boxes = __CLI__.args.boxes || [];
    const titleText = __CLI__.args.titleText || 'SCHEMATIC OVERVIEW';
    const noteLines = __CLI__.args.noteLines || [];

    const projectInfo = await eda.dmt_Project.getCurrentProjectInfo();
    const schInfo = await eda.dmt_Schematic.getCurrentSchematicInfo();
    const pageInfo = await eda.dmt_Schematic.getCurrentSchematicPageInfo();
    const identity = {
      projectId: projectInfo.uuid,
      schematicName: schInfo.name,
      pageName: pageInfo.name
    };

    // Map component bounding boxes using Source pin geometry + anchor coordinates
    const allComps = (await eda.sch_PrimitiveComponent.getAll()) || [];
    const bboxByDes = {};
    for (const c of allComps) {
      const des = c.getState_Designator ? c.getState_Designator() : (c.designator || '');
      if (!des) continue;
      const pid = c.getState_PrimitiveId ? c.getState_PrimitiveId() : c.primitiveId;
      const cx = c.getState_X ? c.getState_X() : c.x;
      const cy = c.getState_Y ? c.getState_Y() : c.y;
      let minX = cx - 25, maxX = cx + 25, minY = cy - 25, maxY = cy + 25;
      try {
        const geo = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId: pid });
        if (geo.ok && Array.isArray(geo.value) && geo.value.length > 0) {
          for (const p of geo.value) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
          }
        }
      } catch (e) {}
      bboxByDes[des] = { minX, maxX, minY, maxY };
    }

    const createdIds = [];
    let boxesDrawn = 0;

    // 1. Centered bold page header at top of A4 sheet (x=800, y=1020; keep safely inside A4 border y<=1060)
    try {
      const hdr = await eda.sch_PrimitiveText.create(
        800, 1020, titleText, 0, '#0F172A', 'Arial', 24, true, false, false, 4
      );
      if (hdr && hdr.getState_PrimitiveId) createdIds.push(hdr.getState_PrimitiveId());
    } catch (e) {}

    // 2. Compute padded boxes for each functional module, then de-overlap adjacent borders cleanly
    const plannedRects = [];
    for (const box of boxes) {
      const bbs = box.designators.map(d => bboxByDes[d]).filter(Boolean);
      if (bbs.length === 0) continue;
      let minX = Math.min(...bbs.map(b => b.minX)) - 48;
      let maxX = Math.max(...bbs.map(b => b.maxX)) + 48;
      let minY = Math.min(...bbs.map(b => b.minY)) - 48;
      let maxY = Math.max(...bbs.map(b => b.maxY)) + 56;

      // Clamp strictly inside A4 sheet border (x: 80..1540, y: 120..980)
      minX = Math.max(80, Math.min(minX, 1400));
      maxX = Math.max(minX + 120, Math.min(maxX, 1540));
      minY = Math.max(120, Math.min(minY, 860));
      maxY = Math.max(minY + 100, Math.min(maxY, 970));

      plannedRects.push({ box, minX, maxX, minY, maxY });
    }

    // Trim overlapping horizontal margins between side-by-side boxes (keep >= 16 units clean gutter)
    for (let i = 0; i < plannedRects.length; i++) {
      for (let j = i + 1; j < plannedRects.length; j++) {
        const a = plannedRects[i];
        const b = plannedRects[j];
        const yOverlap = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
        const xOverlap = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
        if (yOverlap > 0 && xOverlap > -16) {
          const left = a.minX <= b.minX ? a : b;
          const right = left === a ? b : a;
          const mid = Math.round((left.maxX + right.minX) / 2);
          if (mid - 8 > left.minX + 80 && mid + 8 < right.maxX - 80) {
            left.maxX = mid - 8;
            right.minX = mid + 8;
          }
        }
      }
    }

    for (const item of plannedRects) {
      const { box, minX, maxX, minY, maxY } = item;
      const w = maxX - minX;
      const h = maxY - minY;
      // Note: SCH_PrimitiveRectangle.create expects topLeftX, topLeftY in Y-up schematic coordinates -> topLeftY = maxY
      const rect = await eda.sch_PrimitiveRectangle.create(
        minX, maxY, w, h, 4, 0, box.color || '#64748B', 'none', 1, 1, null, null
      );
      if (rect && rect.getState_PrimitiveId) createdIds.push(rect.getState_PrimitiveId());

      const label = await eda.sch_PrimitiveText.create(
        minX + 8, maxY + 18, box.title, 0, box.color || '#1E293B', 'Arial', 12, true, false, false, 3
      );
      if (label && label.getState_PrimitiveId) createdIds.push(label.getState_PrimitiveId());
      boxesDrawn++;
    }

    // 3. Top-right NVIDIA-style Power Topology & Design Notes dashed box
    let notesDrawn = 0;
    if (noteLines.length > 0) {
      const noteX = 860;
      const noteTopY = 960;
      const noteW = 670;
      const noteH = Math.min(280, Math.max(150, noteLines.length * 16 + 26));
      const nRect = await eda.sch_PrimitiveRectangle.create(
        noteX, noteTopY, noteW, noteH, 4, 0, '#475569', 'none', 1, 1, null, null
      );
      if (nRect && nRect.getState_PrimitiveId) createdIds.push(nRect.getState_PrimitiveId());

      let curY = noteTopY - 14;
      for (let i = 0; i < noteLines.length; i++) {
        const line = noteLines[i];
        if (!line) { curY -= 10; continue; }
        const isHeader = i === 0;
        const txt = await eda.sch_PrimitiveText.create(
          noteX + 12,
          curY,
          line,
          0,
          isHeader ? '#0F172A' : '#334155',
          'Arial',
          isHeader ? 12 : 9,
          isHeader,
          false,
          false,
          1
        );
        if (txt && txt.getState_PrimitiveId) createdIds.push(txt.getState_PrimitiveId());
        notesDrawn++;
        curY -= isHeader ? 16 : 14;
      }
    }

    await new Promise(r => setTimeout(r, 1500));
    try { await eda.sch_Document.save(); } catch (e) {}

    let drcList = [];
    try {
      const drc = await eda.sch_Drc.check(true, false, true);
      if (Array.isArray(drc)) drcList = drc;
    } catch (e) {}
    const drcErrors = drcList.filter(v => v && (v.type === 'error' || v.type === 'fatalError')).length;

    return {
      boxesDrawn,
      notesDrawn,
      drcErrors,
      drcTotal: drcList.length,
      createdIds
    };
  `;

  const res = await bridge.invoke<NvidiaAnnotateResult>(
    sessionId,
    script,
    { boxes, titleText, noteLines },
    60000
  );
  if (!res.ok || !res.value) {
    throw new Error(`大厂规范分区注解执行失败: ${res.error?.code} ${res.error?.message}`);
  }
  return res.value;
}
