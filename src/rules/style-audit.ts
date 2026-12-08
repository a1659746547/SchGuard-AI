import type { ReviewFinding, SemanticGraph } from '../types.js';

export interface StyleAuditResult {
  readabilityScore: number;
  styleFindings: ReviewFinding[];
  designNotes: string[];
}

/**
 * Enterprise Schematic Readability & Architecture Audit inspired by NVIDIA Jetson P3768-A04 reference design:
 *  - Explicit voltage-encoded power rail names (e.g. VDD_5V_SYS, VDD_3V3_SYS, VBUS_5V instead of bare VCC)
 *  - Active-low suffix conventions (*, #, _N) on low-active signals
 *  - Passive component explicit spec visibility (value + voltage rating + package)
 *  - Modular dashed-box grouping & top-level Block Diagram / Power Topology guidance
 *  - Auto-generated engineering design notes (I2C addresses, charging formulas, layout placement hints)
 */
export function runEnterpriseStyleAudit(graph: SemanticGraph): StyleAuditResult {
  const styleFindings: ReviewFinding[] = [];
  const designNotes: string[] = [];
  let penalty = 0;

  // 1. Power Rail Naming Clarity (NVIDIA uses VDD_5V_SYS / VDD_3V3_SYS / VDD_1V8, never ambiguous bare VCC/VDD)
  const ambiguousPowerNets = graph.powerRails.filter((r) => /^(VCC|VDD|PWR|POWER)$/i.test(r.netName));
  if (ambiguousPowerNets.length > 0) {
    penalty += Math.min(15, ambiguousPowerNets.length * 8);
    styleFindings.push({
      id: `STYLE-${styleFindings.length + 1}`,
      ruleId: 'STYLE-AMBIGUOUS-POWER-NAME',
      domain: 'schematic_readability',
      severity: 'info',
      title: `电源轨命名缺少电压语义：${ambiguousPowerNets.map((r) => r.netName).join(', ')}`,
      designators: [],
      nets: ambiguousPowerNets.map((r) => r.netName),
      evidence: `参考大厂（如 NVIDIA Jetson）原理图规范，电源网络应直接体现电压与用途（如 VDD_5V_SYS、VDD_3V3_SYS、VDD_3V7_SW），裸用 ${ambiguousPowerNets.map((r) => r.netName).join('/')} 容易在跨页阅读或多人评审时引发跨电压域误接。`,
      recommendation: ambiguousPowerNets
        .map((r) =>
          r.nominalVoltageV !== null
            ? `建议将 ${r.netName} 重命名为 VDD_${String(r.nominalVoltageV).replace('.', 'V')}_SYS`
            : `建议为 ${r.netName} 加上明确电压后缀（如 _3V3 / _5V）`
        )
        .join('；'),
      autoFixable: false,
      sourceEngine: 'deterministic'
    });
  }

  // 2. Active-Low Signal Naming Convention (*, #, _N)
  const activeLowMismatches: Array<{ net: string; pin: string }> = [];
  for (const net of Object.values(graph.nets)) {
    if (net.name.startsWith('$') || /(_N|_L|#|\*|BAR|EN_N|RST_N)$/i.test(net.name)) continue;
    const lowPin = net.pins.find((p) => /(#|\*|_N|_B)$/.test(p.pinName));
    if (lowPin) {
      activeLowMismatches.push({ net: net.name, pin: `${lowPin.designator}.${lowPin.pinName}` });
    }
  }
  if (activeLowMismatches.length > 0) {
    penalty += Math.min(12, activeLowMismatches.length * 4);
    styleFindings.push({
      id: `STYLE-${styleFindings.length + 1}`,
      ruleId: 'STYLE-ACTIVE-LOW-SUFFIX',
      domain: 'schematic_readability',
      severity: 'info',
      title: `低有效信号网络缺少 _N / * / # 极性后缀（${activeLowMismatches.map((m) => m.net).join(', ')}）`,
      designators: Array.from(new Set(activeLowMismatches.map((m) => m.pin.split('.')[0]))),
      nets: activeLowMismatches.map((m) => m.net),
      evidence: `引脚 ${activeLowMismatches.map((m) => m.pin).join(', ')} 为低有效信号，但对应网络名未带 _N / * / # 后缀，极易在驱动逻辑或指示灯接法上出现反相失误。`,
      recommendation: `参考大厂习惯将低有效网络统一命名为 ${activeLowMismatches.map((m) => `${m.net}_N`).join(', ')}。`,
      autoFixable: false,
      sourceEngine: 'deterministic'
    });
  }

  // 3. Auto-generated Engineering Notes (like NVIDIA Page 11/13/14 formulas, I2C addr & placement constraints)
  for (const comp of Object.values(graph.components)) {
    const txt = `${comp.partName} ${comp.value}`.toUpperCase();
    if (/TP4056/.test(txt)) {
      designNotes.push(`[${comp.designator} TP4056] Charging Current: I_CHG = 1200V / R_PROG; Tie EPAD to GND thermal plane.`);
    } else if (/FUSB302/.test(txt)) {
      designNotes.push(`[${comp.designator} FUSB302B] I2CADDR: 7'h22; Place 2.2k-10k pull-ups on SDA/SCL.`);
    } else if (/AMS1117/.test(txt)) {
      designNotes.push(`[${comp.designator} AMS1117] Dropout ~1.2V (VIN >= VOUT + 1.2V); Place 10uF-22uF close to VOUT.`);
    } else if (/TLC555|NE555/.test(txt)) {
      designNotes.push(`[${comp.designator} 555 Timer] CMOS 50% Duty Cycle: T ≈ 1.4 * R * C; Place 100nF on CONT & VDD.`);
    } else if (/TYPE-C|USB[-_]?C/.test(txt)) {
      designNotes.push(`[${comp.designator} USB Type-C] Sink Mode: Independent 5.1kΩ (±1%) Rd on CC1 & CC2; 0.1uF/ESD close to connector.`);
    } else if (/STM32|ESP32/.test(txt)) {
      designNotes.push(`[${comp.designator} MCU] Place 100nF decoupling caps close to every VDD/VSS pair; keep crystal traces short.`);
    }
  }

  // 4. Modular Partitioning & Multi-domain Architecture Recommendation
  const compCount = Object.keys(graph.components).length;
  if (compCount >= 12 && graph.slices.length >= 3) {
    designNotes.push(
      `[Architecture] Detected ${graph.slices.length} functional domains (${graph.slices.map((s) => s.name).join(' / ')}). Recommended: Dashed module boxes + left-to-right signal flow + Power Topology block.`
    );
  }

  // Compute readability score (100 minus style & missing-spec deductions, clamped 40..100)
  penalty += Math.min(20, graph.missingParamComponents.length * 5);
  const readabilityScore = Math.max(40, Math.min(100, 100 - penalty));

  return {
    readabilityScore,
    styleFindings,
    designNotes
  };
}
