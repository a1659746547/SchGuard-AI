import type { PowerRail, SubcircuitSlice } from '../types.js';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Generates an NVIDIA Jetson P3768-A04 inspired Power Topology SVG diagram (Page 3 style):
 * Left = Input Power Sources (Orange) -> Middle = Regulators/Chargers/Switches (Red/Blue) -> Right = Load Domains (Olive Green) + Map Legend.
 */
export function renderPowerTopologySvg(powerRails: PowerRail[]): string {
  if (powerRails.length === 0) {
    return '<div class="muted">（未检测到显式命名电源轨，暂不生成电源拓扑图）</div>';
  }

  // Compute topological depth for each rail (0 = root input, 1 = stage 1, 2 = stage 2...)
  const railByName = new Map(powerRails.map((r) => [r.netName, r]));
  const depthOf = (r: PowerRail, visited = new Set<string>()): number => {
    if (!r.upstreamRail || !railByName.has(r.upstreamRail) || visited.has(r.netName)) return 0;
    visited.add(r.netName);
    return 1 + depthOf(railByName.get(r.upstreamRail)!, visited);
  };

  const columns = new Map<number, PowerRail[]>();
  let maxDepth = 0;
  for (const r of powerRails) {
    const d = depthOf(r);
    if (d > maxDepth) maxDepth = d;
    const list = columns.get(d) || [];
    list.push(r);
    columns.set(d, list);
  }

  const boxW = 190;
  const boxH = 64;
  const colGap = 90;
  const rowGap = 28;
  const padX = 28;
  const padY = 44;

  let maxRows = 1;
  for (const list of columns.values()) {
    if (list.length > maxRows) maxRows = list.length;
  }

  const legendW = 175;
  const width = padX * 2 + (maxDepth + 1) * boxW + maxDepth * colGap + legendW + 30;
  const height = Math.max(230, padY + maxRows * (boxH + rowGap) + 30);

  const posMap = new Map<string, { x: number; y: number; rail: PowerRail }>();
  for (let d = 0; d <= maxDepth; d++) {
    const list = columns.get(d) || [];
    const x = padX + d * (boxW + colGap);
    list.forEach((rail, idx) => {
      const y = padY + idx * (boxH + rowGap);
      posMap.set(rail.netName, { x, y, rail });
    });
  }

  const colorForKind = (kind: PowerRail['kind']) => {
    if (kind === 'power_input') return { fill: '#d97706', stroke: '#f59e0b', tag: 'EXT. SOURCE' };
    if (kind === 'battery') return { fill: '#b45309', stroke: '#fbbf24', tag: 'BATTERY' };
    if (kind === 'regulated') return { fill: '#991b1b', stroke: '#ef4444', tag: 'REGULATOR' };
    if (kind === 'switched') return { fill: '#0369a1', stroke: '#38bdf8', tag: 'POWER SWITCH' };
    return { fill: '#3f6212', stroke: '#84cc16', tag: 'POWER RAIL' };
  };

  const edgesSvg: string[] = [];
  for (const { x, y, rail } of posMap.values()) {
    if (rail.upstreamRail && posMap.has(rail.upstreamRail)) {
      const up = posMap.get(rail.upstreamRail)!;
      const x1 = up.x + boxW;
      const y1 = up.y + boxH / 2;
      const x2 = x;
      const y2 = y + boxH / 2;
      const midX = (x1 + x2) / 2;
      const via = rail.sourceComponents.length ? rail.sourceComponents.join('/') : '';
      edgesSvg.push(
        `<path d="M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}" fill="none" stroke="#94a3b8" stroke-width="2" marker-end="url(#arrow-pwr)"/>`
      );
      if (via) {
        edgesSvg.push(
          `<rect x="${midX - 24}" y="${(y1 + y2) / 2 - 11}" width="48" height="18" rx="4" fill="#0f172a" stroke="#475569"/>`
        );
        edgesSvg.push(
          `<text x="${midX}" y="${(y1 + y2) / 2 + 2}" text-anchor="middle" fill="#e2e8f0" font-size="10" font-family="monospace">${esc(via)}</text>`
        );
      }
    }
  }

  const nodesSvg: string[] = [];
  for (const { x, y, rail } of posMap.values()) {
    const c = colorForKind(rail.kind);
    const vText =
      rail.nominalVoltageV !== null ? `${rail.nominalVoltageV}V (${rail.minVoltageV}~${rail.maxVoltageV}V)` : 'Voltage TBD';
    const loads = rail.sinkComponents.slice(0, 4).join(', ') + (rail.sinkComponents.length > 4 ? '…' : '');
    nodesSvg.push(`
      <g>
        <rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="6" fill="${c.fill}" fill-opacity="0.92" stroke="${c.stroke}" stroke-width="1.5"/>
        <text x="${x + 10}" y="${y + 18}" fill="#ffffff" font-size="13" font-weight="700" font-family="monospace">${esc(rail.netName)}</text>
        <text x="${x + boxW - 8}" y="${y + 17}" text-anchor="end" fill="#fef3c7" font-size="9" font-weight="600">${c.tag}</text>
        <text x="${x + 10}" y="${y + 36}" fill="#f8fafc" font-size="11">${esc(vText)}</text>
        <text x="${x + 10}" y="${y + 52}" fill="#e2e8f0" font-size="10" font-family="monospace">Loads: ${esc(loads || '-')}</text>
      </g>
    `);
  }

  const lx = width - legendW - 14;
  const legendSvg = `
    <g>
      <rect x="${lx}" y="38" width="${legendW}" height="154" rx="6" fill="#0f172a" stroke="#334155" stroke-dasharray="4 3"/>
      <text x="${lx + 12}" y="58" fill="#cbd5e1" font-size="12" font-weight="700">Map Legend (NVIDIA Style)</text>
      <rect x="${lx + 12}" y="68" width="14" height="14" rx="3" fill="#d97706"/><text x="${lx + 34}" y="79" fill="#cbd5e1" font-size="11">EXT. POWER SOURCE</text>
      <rect x="${lx + 12}" y="90" width="14" height="14" rx="3" fill="#b45309"/><text x="${lx + 34}" y="101" fill="#cbd5e1" font-size="11">BATTERY RAIL</text>
      <rect x="${lx + 12}" y="112" width="14" height="14" rx="3" fill="#991b1b"/><text x="${lx + 34}" y="123" fill="#cbd5e1" font-size="11">DCDC / LDO REG</text>
      <rect x="${lx + 12}" y="134" width="14" height="14" rx="3" fill="#0369a1"/><text x="${lx + 34}" y="145" fill="#cbd5e1" font-size="11">SWITCHED RAIL</text>
      <rect x="${lx + 12}" y="156" width="14" height="14" rx="3" fill="#3f6212"/><text x="${lx + 34}" y="167" fill="#cbd5e1" font-size="11">LOAD / SYSTEM</text>
    </g>
  `;

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" style="max-height:360px;background:#0f172a;border:1px solid #1e293b;border-radius:8px;">
    <defs>
      <marker id="arrow-pwr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="#94a3b8"/>
      </marker>
    </defs>
    <text x="${padX}" y="24" fill="#f8fafc" font-size="14" font-weight="700">POWER TOPOLOGY (Auto-Derived Multi-Stage Tree)</text>
    ${edgesSvg.join('')}
    ${nodesSvg.join('')}
    ${legendSvg}
  </svg>`;
}

/**
 * Generates an NVIDIA Jetson P3768-A04 inspired System Block Diagram SVG (Page 2 style):
 * Left = I/O & Power Input -> Center = Core MCU/Timer -> Right = Drivers/Bus Peripherals.
 */
export function renderBlockDiagramSvg(slices: SubcircuitSlice[]): string {
  if (slices.length === 0) return '';

  const palette: Record<SubcircuitSlice['domain'], { fill: string; stroke: string; col: number }> = {
    power_usbc: { fill: '#0369a1', stroke: '#38bdf8', col: 0 },
    charger_battery: { fill: '#b45309', stroke: '#fbbf24', col: 0 },
    mcu_logic: { fill: '#4d7c0f', stroke: '#a3e635', col: 1 },
    bus_interface: { fill: '#0f766e', stroke: '#2dd4bf', col: 2 },
    driver_indicator: { fill: '#991b1b', stroke: '#f87171', col: 2 },
    misc: { fill: '#334155', stroke: '#94a3b8', col: 1 }
  };

  const cols: SubcircuitSlice[][] = [[], [], []];
  for (const s of slices) {
    cols[palette[s.domain].col].push(s);
  }

  const boxW = 240;
  const boxH = 72;
  const colGap = 70;
  const rowGap = 24;
  const padX = 28;
  const padY = 46;
  const maxRows = Math.max(1, ...cols.map((c) => c.length));
  const width = padX * 2 + 3 * boxW + 2 * colGap;
  const height = Math.max(210, padY + maxRows * (boxH + rowGap) + 24);

  const positions = new Map<string, { x: number; y: number; s: SubcircuitSlice }>();
  cols.forEach((colSlices, ci) => {
    const x = padX + ci * (boxW + colGap);
    colSlices.forEach((s, ri) => {
      const y = padY + ri * (boxH + rowGap);
      positions.set(s.id, { x, y, s });
    });
  });

  // Connect left column -> center column -> right column based on shared nets
  const lines: string[] = [];
  const allPos = Array.from(positions.values());
  for (let i = 0; i < allPos.length; i++) {
    for (let j = i + 1; j < allPos.length; j++) {
      const a = allPos[i];
      const b = allPos[j];
      if (a.x === b.x) continue;
      const shared = a.s.nets.filter((n) => !/^GND$/i.test(n) && b.s.nets.includes(n));
      if (shared.length === 0) continue;
      const left = a.x < b.x ? a : b;
      const right = a.x < b.x ? b : a;
      const x1 = left.x + boxW;
      const y1 = left.y + boxH / 2;
      const x2 = right.x;
      const y2 = right.y + boxH / 2;
      lines.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#64748b" stroke-width="1.6" stroke-dasharray="4 2"/>`);
      lines.push(
        `<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 4}" text-anchor="middle" fill="#93c5fd" font-size="9" font-family="monospace">${esc(shared.slice(0, 2).join(', '))}</text>`
      );
    }
  }

  const boxes = allPos.map(({ x, y, s }) => {
    const p = palette[s.domain];
    const comps = s.components.slice(0, 6).join(', ') + (s.components.length > 6 ? '…' : '');
    return `<g>
      <rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="6" fill="${p.fill}" fill-opacity="0.88" stroke="${p.stroke}" stroke-width="1.5"/>
      <text x="${x + 12}" y="${y + 22}" fill="#ffffff" font-size="13" font-weight="700">${esc(s.name)}</text>
      <text x="${x + 12}" y="${y + 42}" fill="#f1f5f9" font-size="11" font-family="monospace">${esc(comps)}</text>
      <text x="${x + 12}" y="${y + 59}" fill="#cbd5e1" font-size="10">${s.components.length} parts · ${s.nets.length} nets</text>
    </g>`;
  });

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" style="max-height:360px;background:#0f172a;border:1px solid #1e293b;border-radius:8px;">
    <text x="${padX}" y="24" fill="#f8fafc" font-size="14" font-weight="700">SYSTEM BLOCK DIAGRAM (Left-to-Right Modular Signal Flow)</text>
    ${lines.join('')}
    ${boxes.join('')}
  </svg>`;
}
