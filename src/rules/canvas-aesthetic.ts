import type { AuditReport, CanvasGeometrySnapshot, CanvasPartGeom, ReviewFinding } from '../types.js';

export interface CanvasAestheticResult {
  findings: ReviewFinding[];
  scorePenalty: number;
}

function getPartBbox(part: CanvasPartGeom): { minX: number; maxX: number; minY: number; maxY: number } {
  if (part.pins.length === 0) {
    return { minX: part.x - 15, maxX: part.x + 15, minY: part.y - 15, maxY: part.y + 15 };
  }
  let minX = part.x;
  let maxX = part.x;
  let minY = part.y;
  let maxY = part.y;
  for (const p of part.pins) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, maxX, minY, maxY };
}

function dist(x1: number, y1: number, x2: number, y2: number): number {
  return Math.hypot(x1 - x2, y1 - y2);
}

/**
 * 原理图画布几何美学与可读性审计引擎 (Canvas Aesthetic Linter)
 * 直接基于嘉立创 EDA 真实画布坐标，检测“电气虽通但版面杂乱、不像大厂图”的 5 大核心视觉硬伤：
 * 1. AESTHETIC-FLAG-COLLISION: 电源/地符号间距过近互相叠字，或直接撞上芯片引脚/文本
 * 2. AESTHETIC-LABEL-CRAMPED-PIN: 多脚 IC/接插件信号出线过短(<45)，导致网标紧贴芯片压住引脚编号
 * 3. AESTHETIC-FRAGMENTED-CAP-ISLAND: 同电源轨多颗去耦电容各自挂独立电源标（电线杆孤岛），未用母线合并硬连
 * 4. AESTHETIC-OUT-OF-BOX: 器件/电源标/说明文字越界穿出或紧压虚线功能分区框边框
 * 5. AESTHETIC-WIRE-CROSS-BODY: 导线横穿多脚元件本体造成穿芯风险或视觉杂乱
 */
export function runCanvasAestheticAudit(geom: CanvasGeometrySnapshot): CanvasAestheticResult {
  const findings: ReviewFinding[] = [];
  let scorePenalty = 0;

  // ---------------------------------------------------------------------------
  // 1. AESTHETIC-FLAG-COLLISION: Power/Ground NetFlags too close (< 40 for Power, < 28 for GND)
  // ---------------------------------------------------------------------------
  const collidingFlagPairs: string[] = [];
  for (let i = 0; i < geom.netFlags.length; i++) {
    for (let j = i + 1; j < geom.netFlags.length; j++) {
      const a = geom.netFlags[i];
      const b = geom.netFlags[j];
      const d = dist(a.x, a.y, b.x, b.y);
      const isLongPower =
        (a.net.length >= 6 && !/^GND$/i.test(a.net)) || (b.net.length >= 6 && !/^GND$/i.test(b.net));
      const minGap = isLongPower ? 42 : 28;
      if (d < minGap) {
        collidingFlagPairs.push(`${a.net}(${Math.round(a.x)},${Math.round(a.y)})↔${b.net}(${Math.round(b.x)},${Math.round(b.y)})`);
      }
    }
  }
  if (collidingFlagPairs.length > 0) {
    scorePenalty += Math.min(20, collidingFlagPairs.length * 6);
    findings.push({
      id: 'AESTHETIC-FLAG-COLLISION',
      ruleId: 'AESTHETIC-FLAG-COLLISION',
      domain: 'schematic_readability',
      severity: 'error',
      title: `画布美学硬伤：发现 ${collidingFlagPairs.length} 处电源/地符号间距过近（<28 单位）发生叠字碰撞`,
      designators: [],
      nets: [],
      evidence: `以下相邻电源/地符号坐标间距不足 28 单位（大厂规范要求相邻 Power/Ground 符号至少间隔 35~40 单位，同类引脚应先合并母线再共用 1 个符号）：${collidingFlagPairs.slice(0, 6).join('；')}${collidingFlagPairs.length > 6 ? ' 等' : ''}。`,
      recommendation: '将相邻的同网络电源/地引脚用水平或垂直母线合并，共用 1 个标准 Power/Ground 符号，彻底消除符号叠字。',
      autoFixable: false
    });
  }

  // ---------------------------------------------------------------------------
  // 2. AESTHETIC-LABEL-CRAMPED-PIN: Multi-pin IC/Connector (>=6 pins) with short signal stubs (<45)
  // ---------------------------------------------------------------------------
  const crampedParts: Array<{ des: string; crampedCount: number; minLen: number }> = [];
  for (const part of geom.parts) {
    if (part.pins.length < 6) continue;
    let crampedCount = 0;
    let minLen = 999;

    for (const pin of part.pins) {
      // Find short 2-point stub wires starting/ending at this pin (< 55 units)
      for (const w of geom.wires) {
        if (w.net && /^(GND|AGND|PGND)/i.test(w.net)) continue;
        if (w.points.length < 4) continue;
        const sx = w.points[0];
        const sy = w.points[1];
        const ex = w.points[w.points.length - 2];
        const ey = w.points[w.points.length - 1];
        const startsAtPin = dist(sx, sy, pin.x, pin.y) <= 2;
        const endsAtPin = dist(ex, ey, pin.x, pin.y) <= 2;
        if (!startsAtPin && !endsAtPin) continue;

        // First segment length leaving the pin (only flag straight short stubs < 52 units)
        const segLen = startsAtPin
          ? dist(sx, sy, w.points[2], w.points[3])
          : dist(ex, ey, w.points[w.points.length - 4], w.points[w.points.length - 3]);
        if (w.points.length === 4 && segLen >= 8 && segLen < 52) {
          crampedCount++;
          if (segLen < minLen) minLen = Math.round(segLen);
        }
        break;
      }
    }

    if (crampedCount >= 2) {
      crampedParts.push({ des: part.designator, crampedCount, minLen });
    }
  }

  if (crampedParts.length > 0) {
    scorePenalty += Math.min(20, crampedParts.length * 6);
    findings.push({
      id: 'AESTHETIC-LABEL-CRAMPED-PIN',
      ruleId: 'AESTHETIC-LABEL-CRAMPED-PIN',
      domain: 'schematic_readability',
      severity: 'error',
      title: `画布美学硬伤：${crampedParts.length} 颗多脚器件信号出线过短（<45 单位），网标压住引脚编号`,
      designators: crampedParts.map((p) => p.des),
      nets: [],
      evidence: `以下多脚 IC/接插件的信号引出线短于 45 单位，导致 NetLabel 文字紧贴芯片边框压住引脚编号：${crampedParts.map((p) => `${p.des}(${p.crampedCount}脚过短, 最短${p.minLen})`).join('、')}。`,
      recommendation: '按大厂规范将多脚 IC/接插件的信号出线拉长至 ≥60 单位，并将 NetLabel 锚点放置在距芯片边缘 ≥25 单位处，确保引脚编号清晰无遮挡。',
      autoFixable: false
    });
  }

  // ---------------------------------------------------------------------------
  // 3. AESTHETIC-FRAGMENTED-CAP-ISLAND: >=3 capacitors on the same rail each using an isolated Power flag
  // ---------------------------------------------------------------------------
  const powerFlags = geom.netFlags.filter((f) => f.net && !/^(GND|AGND|PGND|VSS)/i.test(f.net));
  const railIsolatedCaps = new Map<string, string[]>();

  for (const part of geom.parts) {
    if (!/^C\d+$/i.test(part.designator)) continue;
    // Check if this cap has a dedicated Power NetFlag sitting right above/beside it (within 45 units)
    const nearbyPwr = powerFlags.find((f) => dist(f.x, f.y, part.x, part.y) <= 45);
    if (!nearbyPwr) continue;
    // Count how many other capacitors are within 35 units (if paired right next to another cap sharing a rail, check if THAT cap also has its own flag)
    const list = railIsolatedCaps.get(nearbyPwr.net) || [];
    list.push(part.designator);
    railIsolatedCaps.set(nearbyPwr.net, list);
  }

  const fragmentedRails: Array<{ rail: string; caps: string[] }> = [];
  for (const [rail, caps] of railIsolatedCaps.entries()) {
    if (caps.length >= 3) {
      fragmentedRails.push({ rail, caps });
    }
  }

  if (fragmentedRails.length > 0) {
    scorePenalty += Math.min(20, fragmentedRails.length * 8);
    findings.push({
      id: 'AESTHETIC-FRAGMENTED-CAP-ISLAND',
      ruleId: 'AESTHETIC-FRAGMENTED-CAP-ISLAND',
      domain: 'schematic_readability',
      severity: 'error',
      title: `画布美学硬伤：${fragmentedRails.map((r) => `${r.rail}(${r.caps.join(',')})`).join(' / ')} 出现“电线杆式”孤岛电容`,
      designators: fragmentedRails.flatMap((r) => r.caps),
      nets: fragmentedRails.map((r) => r.rail),
      evidence: `同一电源轨上有 ≥3 颗去耦/滤波电容各自顶着独立 Power 符号分散排列，未用水平供电母线与地线就近并排硬连在对应 IC/LDO 旁，视觉碎片化严重，难以一眼看清供电拓扑归属。`,
      recommendation: '按大厂规范将同模块的并联去耦电容阵（如 10µF + 100nF）用实线直接硬连到 IC/LDO 电源引脚，顶部共用 1 个朝上 Power 符号、底部共用 1 个朝下 Ground 符号。',
      autoFixable: false
    });
  }

  // ---------------------------------------------------------------------------
  // 4. AESTHETIC-OUT-OF-BOX: Parts / Flags / Texts touching or crossing dashed module box edges
  // ---------------------------------------------------------------------------
  const dashedBoxes = geom.boxes.filter((b) => b.lineType === 1 && b.w >= 100 && b.h >= 80);
  const edgeViolations: string[] = [];

  for (const box of dashedBoxes) {
    const left = box.x;
    const right = box.x + box.w;
    const top = box.y;
    const bottom = box.y - box.h;

    // Check NetFlags colliding with top/bottom/left/right dashed border (within 15 units of border)
    for (const f of geom.netFlags) {
      const inX = f.x >= left - 10 && f.x <= right + 10;
      const inY = f.y >= bottom - 10 && f.y <= top + 10;
      if (!inX || !inY) continue;
      if (Math.abs(f.y - top) <= 18 || Math.abs(f.y - bottom) <= 15 || Math.abs(f.x - left) <= 12 || Math.abs(f.x - right) <= 12) {
        edgeViolations.push(`电源/地标 ${f.net}(${Math.round(f.x)},${Math.round(f.y)}) 紧压虚线框边`);
      }
    }

    // Check parts straddling a dashed box edge
    for (const part of geom.parts) {
      const bb = getPartBbox(part);
      const overlapsBox = bb.maxX >= left && bb.minX <= right && bb.maxY >= bottom && bb.minY <= top;
      if (!overlapsBox) continue;
      if (bb.minY < bottom + 8 || bb.maxY > top - 22 || bb.minX < left + 8 || bb.maxX > right - 8) {
        edgeViolations.push(`器件 ${part.designator} 越界或紧贴虚线框边`);
      }
    }
  }

  if (edgeViolations.length > 0) {
    scorePenalty += Math.min(15, edgeViolations.length * 4);
    findings.push({
      id: 'AESTHETIC-OUT-OF-BOX',
      ruleId: 'AESTHETIC-OUT-OF-BOX',
      domain: 'schematic_readability',
      severity: 'warning',
      title: `画布美学警告：发现 ${edgeViolations.length} 处图元紧压或穿出虚线分区框边界`,
      designators: [],
      nets: [],
      evidence: `以下器件或电源/地符号未保留大厂虚线框净空边距（顶≥90、底≥70、左右≥50）：${edgeViolations.slice(0, 6).join('；')}${edgeViolations.length > 6 ? ' 等' : ''}。`,
      recommendation: '扩大对应虚线分区框外扩边距，确保所有元件、Power/Ground 符号与底部竖排网标完整落在虚线框内留白区。',
      autoFixable: false
    });
  }

  // ---------------------------------------------------------------------------
  // 5. AESTHETIC-WIRE-CROSS-BODY: Wire segment passing straight across a component body
  // ---------------------------------------------------------------------------
  const crossBodyParts = new Set<string>();
  for (const part of geom.parts) {
    if (part.pins.length < 3) continue;
    const bb = getPartBbox(part);
    const innerMinX = bb.minX + 5;
    const innerMaxX = bb.maxX - 5;
    const innerMinY = bb.minY + 5;
    const innerMaxY = bb.maxY - 5;
    if (innerMaxX <= innerMinX || innerMaxY <= innerMinY) continue;

    for (const w of geom.wires) {
      for (let i = 0; i + 3 < w.points.length; i += 2) {
        const x1 = w.points[i];
        const y1 = w.points[i + 1];
        const x2 = w.points[i + 2];
        const y2 = w.points[i + 3];
        // Horizontal wire passing strictly through interior Y and spanning left-to-right across body
        if (Math.abs(y1 - y2) <= 1 && y1 > innerMinY && y1 < innerMaxY) {
          const minWx = Math.min(x1, x2);
          const maxWx = Math.max(x1, x2);
          if (minWx <= bb.minX + 1 && maxWx >= bb.maxX - 1) {
            crossBodyParts.add(part.designator);
          }
        }
        // Vertical wire passing strictly through interior X and spanning bottom-to-top across body
        if (Math.abs(x1 - x2) <= 1 && x1 > innerMinX && x1 < innerMaxX) {
          const minWy = Math.min(y1, y2);
          const maxWy = Math.max(y1, y2);
          if (minWy <= bb.minY + 1 && maxWy >= bb.maxY - 1) {
            crossBodyParts.add(part.designator);
          }
        }
      }
    }
  }

  if (crossBodyParts.size > 0) {
    scorePenalty += Math.min(16, crossBodyParts.size * 8);
    findings.push({
      id: 'AESTHETIC-WIRE-CROSS-BODY',
      ruleId: 'AESTHETIC-WIRE-CROSS-BODY',
      domain: 'schematic_readability',
      severity: 'error',
      title: `画布美学硬伤：发现导线横穿 ${Array.from(crossBodyParts).join(', ')} 元件本体（穿芯布线）`,
      designators: Array.from(crossBodyParts),
      nets: [],
      evidence: `检测到导线直接穿过 ${Array.from(crossBodyParts).join(', ')} 元件内部包围盒，既严重破坏原理图可读性，又极易悄无声息地将对侧引脚短接。`,
      recommendation: '将穿芯导线绕行至元件外侧或改用就近标准 Power/Ground 符号，严禁任何导线穿过元件本体。',
      autoFixable: false
    });
  }

  // ---------------------------------------------------------------------------
  // 6. AESTHETIC-TEXT-OVERLAPS-PART: Annotation text overlapping component bodies
  // ---------------------------------------------------------------------------
  const overlappingTexts: string[] = [];
  for (const t of geom.texts) {
    const content = t.content.trim();
    if (!content || content.startsWith('[SG-HL]')) continue;
    const estW = Math.min(260, Math.max(25, content.length * (t.fontSize * 0.65)));
    const estH = Math.max(12, t.fontSize * 1.4);
    const tMinX = t.x;
    const tMaxX = t.x + estW;
    const tMinY = t.y - estH;
    const tMaxY = t.y + 4;

    for (const part of geom.parts) {
      const bb = getPartBbox(part);
      const overlapX = Math.min(tMaxX, bb.maxX) - Math.max(tMinX, bb.minX);
      const overlapY = Math.min(tMaxY, bb.maxY) - Math.max(tMinY, bb.minY);
      if (overlapX > 8 && overlapY > 6) {
        overlappingTexts.push(`"${content.slice(0, 18)}"压住${part.designator}`);
        break;
      }
    }
  }
  if (overlappingTexts.length > 0) {
    scorePenalty += Math.min(16, overlappingTexts.length * 6);
    findings.push({
      id: 'AESTHETIC-TEXT-OVERLAPS-PART',
      ruleId: 'AESTHETIC-TEXT-OVERLAPS-PART',
      domain: 'schematic_readability',
      severity: 'error',
      title: `画布美学硬伤：发现 ${overlappingTexts.length} 处工程批注/说明文字与元件本体重叠`,
      designators: [],
      nets: [],
      evidence: `检测到说明文本或真值表直接盖在元件本体上：${overlappingTexts.slice(0, 5).join('；')}${overlappingTexts.length > 5 ? ' 等' : ''}。`,
      recommendation: '放置说明文字/真值表前先计算所在区域元件包围盒，仅放入空白留白区。',
      autoFixable: false
    });
  }

  // ---------------------------------------------------------------------------
  // 7. AESTHETIC-FOUR-WAY-JUNCTION: 4-way wire intersection (Tier-1 forbids 4-way dots)
  // ---------------------------------------------------------------------------
  const vertexDegree = new Map<string, number>();
  for (const w of geom.wires) {
    for (let i = 0; i + 3 < w.points.length; i += 2) {
      const x1 = Math.round(w.points[i]);
      const y1 = Math.round(w.points[i + 1]);
      const x2 = Math.round(w.points[i + 2]);
      const y2 = Math.round(w.points[i + 3]);
      if (x1 === x2 && y1 === y2) continue;
      const k1 = `${x1},${y1}`;
      const k2 = `${x2},${y2}`;
      vertexDegree.set(k1, (vertexDegree.get(k1) || 0) + 1);
      vertexDegree.set(k2, (vertexDegree.get(k2) || 0) + 1);
    }
  }
  const fourWayPoints = Array.from(vertexDegree.entries())
    .filter(([, deg]) => deg >= 4)
    .map(([pt]) => `(${pt})`);

  if (fourWayPoints.length > 0) {
    scorePenalty += Math.min(10, fourWayPoints.length * 3);
    findings.push({
      id: 'AESTHETIC-FOUR-WAY-JUNCTION',
      ruleId: 'AESTHETIC-FOUR-WAY-JUNCTION',
      domain: 'schematic_readability',
      severity: 'warning',
      title: `画布美学警告：发现 ${fourWayPoints.length} 处 4 线十字交汇节点（大厂规范应错开为两个 T 型节点）`,
      designators: [],
      nets: [],
      evidence: `在坐标 ${fourWayPoints.slice(0, 6).join('、')} 处检测到 4 条导线线段汇聚于同一点。大厂规范（NVIDIA/TI/ST）禁止 4 线十字打点，防止打印或缩略阅读时误判为“跨线不连”还是“四路相连”。`,
      recommendation: '将 4 线十字交点错开 10~20 单位拆分为两个清晰的 T 型（3 线）节点。',
      autoFixable: false
    });
  }

  return { findings, scorePenalty };
}

export function mergeCanvasAestheticAudit(
  report: AuditReport,
  canvasGeometry?: CanvasGeometrySnapshot
): AuditReport {
  if (!canvasGeometry) return report;
  const { findings: aestheticFindings, scorePenalty } = runCanvasAestheticAudit(canvasGeometry);
  if (aestheticFindings.length === 0) return report;

  const merged = [...report.findings, ...aestheticFindings];
  const nextScore = Math.max(0, (report.summary.readabilityScore ?? 100) - scorePenalty);

  return {
    ...report,
    summary: {
      ...report.summary,
      readabilityScore: nextScore,
      findingsTotal: merged.length,
      critical: merged.filter((f) => f.severity === 'critical').length,
      error: merged.filter((f) => f.severity === 'error').length,
      warning: merged.filter((f) => f.severity === 'warning').length,
      info: merged.filter((f) => f.severity === 'info').length,
      autoFixableCount: merged.filter((f) => f.autoFixable).length
    },
    findings: merged
  };
}
