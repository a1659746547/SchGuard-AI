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

  // 3. Differential Pair Naming Consistency (NVIDIA / ST / Radxa / Espressif standard: _P/_N, _DP/_DN, or +/-)
  const netNames = Object.keys(graph.nets);
  const netSet = new Set(netNames.map((n) => n.toUpperCase()));
  const orphanDiffNets: string[] = [];
  for (const name of netNames) {
    const up = name.toUpperCase();
    if (up.endsWith('_DP') && !netSet.has(up.replace(/_DP$/, '_DN')) && !netSet.has(up.replace(/_DP$/, '_DM'))) {
      orphanDiffNets.push(name);
    } else if (up.endsWith('_DN') && !netSet.has(up.replace(/_DN$/, '_DP'))) {
      orphanDiffNets.push(name);
    } else if (/(CSI|DSI|HDMI|PCIE|ETH|MDI|USB).*_P$/.test(up) && !netSet.has(up.replace(/_P$/, '_N'))) {
      orphanDiffNets.push(name);
    }
  }
  if (orphanDiffNets.length > 0) {
    penalty += Math.min(8, orphanDiffNets.length * 4);
    styleFindings.push({
      id: `STYLE-${styleFindings.length + 1}`,
      ruleId: 'STYLE-DIFF-PAIR-NAMING',
      domain: 'schematic_readability',
      severity: 'info',
      title: `高速差分对命名未成对闭合：${orphanDiffNets.join(', ')}`,
      designators: [],
      nets: orphanDiffNets,
      evidence: `参考 NVIDIA / ST / Radxa / Espressif 原理图规范，高速差分线必须严格成对命名（如 USB_DP/USB_DM、CSI_DATA0P/CSI_DATA0N、TXD+/TXD-），否则 PCB 阶段无法自动识别差分对与阻抗规则（90Ω USB / 100Ω MIPI/ETH）。`,
      recommendation: `请检查并统一 ${orphanDiffNets.join(', ')} 的配对负端/正端网络后缀。`,
      autoFixable: false,
      sourceEngine: 'deterministic'
    });
  }

  // 3.5 IC / RF Module Display Value Sanity Check (catch LCSC library '2.4GHz' / generic value hiding real part number)
  const genericIcValues: Array<{ designator: string; value: string; partName: string }> = [];
  for (const comp of Object.values(graph.components)) {
    if (comp.category !== 'ic') continue;
    const val = (comp.value || '').trim();
    const part = (comp.partName || '').trim();
    if (val && part && /^(2\.4GHZ|5GHZ|BLUETOOTH|WIFI|MODULE|IC|MCU)$/i.test(val) && !/^(2\.4GHZ|5GHZ)$/i.test(part)) {
      genericIcValues.push({ designator: comp.designator, value: val, partName: part });
    }
  }
  if (genericIcValues.length > 0) {
    penalty += Math.min(8, genericIcValues.length * 4);
    styleFindings.push({
      id: `STYLE-${styleFindings.length + 1}`,
      ruleId: 'STYLE-IC-GENERIC-DISPLAY-NAME',
      domain: 'schematic_readability',
      severity: 'info',
      title: `IC/模组图面显示值未体现真实型号：${genericIcValues.map((x) => `${x.designator}(显示 "${x.value}", 实际 ${x.partName})`).join(', ')}`,
      designators: genericIcValues.map((x) => x.designator),
      nets: [],
      evidence: `部分立创标准库射频模组/IC 默认将“值”填为频段或品类（如 2.4GHz）且名称绑定为 ={值}，导致原理图图面看不出实际芯片型号，严重影响评审与 BOM 核对。`,
      recommendation: `建议将 ${genericIcValues.map((x) => x.designator).join(', ')} 的图面显示名称修改为真实型号（如 ${genericIcValues.map((x) => x.partName).join(', ')}）或绑定为 ={制造商编号}。`,
      autoFixable: true,
      suggestedPatch: {
        action: 'FIX_IC_DISPLAY_NAME',
        params: {
          items: genericIcValues.map((x) => ({ designator: x.designator, fromValue: x.value, targetName: x.partName }))
        }
      },
      sourceEngine: 'deterministic'
    });
  }

  // 4. Auto-generated Cross-Vendor Engineering Notes (NVIDIA / Antmicro / Espressif / Nordic / RPi / ST)
  for (const comp of Object.values(graph.components)) {
    const txt = `${comp.partName} ${comp.value}`.toUpperCase();
    if (/TP4056/.test(txt)) {
      designNotes.push(`[${comp.designator} TP4056] Charging Current: I_CHG = 1200V / R_PROG; Tie EPAD to GND thermal plane.`);
    } else if (/FUSB302/.test(txt)) {
      designNotes.push(`[${comp.designator} FUSB302B] I2CADDR: 7'h22; Place 2.2k-10k pull-ups on SDA/SCL.`);
    } else if (/AMS1117|LD1117|TPS74801/.test(txt)) {
      designNotes.push(
        `[${comp.designator} Linear LDO] Dropout check & Thermal Budget: P = (VIN - VOUT) * I_LOAD, ΔT = P * RθJA (TI BeagleBone P32 ref).`
      );
    } else if (/ME6211|SGM2212|RT9013/.test(txt)) {
      designNotes.push(`[${comp.designator} Low-Dropout LDO] Dropout <0.25V; Place 1uF-10uF ceramic caps close to VIN & VOUT (Espressif ref).`);
    } else if (/TLV62569|SY8089|MP1584|TPS5430/.test(txt)) {
      designNotes.push(`[${comp.designator} DC-DC Buck] V_OUT = 0.6V * (1 + R_FB_H / R_FB_L); Keep SW loop tight & annotate I_MAX (Antmicro/Espressif ref).`);
    } else if (/XC9236|XC9131/.test(txt)) {
      designNotes.push(
        `[${comp.designator} Nordic DC-DC] V_OUT = V_REF * (R_FB1 + R_FB2) / R_FB2 (XC9236 VREF=0.8V; XC9131 VREF=0.5V; Nordic DK P6 ref).`
      );
    } else if (/SY6280|SGM2576/.test(txt)) {
      designNotes.push(`[${comp.designator} Current-Limit Switch] I_LIM(A) = 6800 / R_SET(Ω); Place 100uF bulk cap on VOUT (Radxa ROCK 5B P23 ref).`);
    } else if (/TPS2121/.test(txt)) {
      designNotes.push(`[${comp.designator} TPS2121] Priority Power MUX auto-switchover; Verify PR1/CP2 threshold & ILM current limit (Google Coral P4 ref).`);
    } else if (/MAX40200/.test(txt)) {
      designNotes.push(`[${comp.designator} MAX40200] Ultra-low-drop Ideal Diode backfeed protection (1.5V-5.5V; Google Coral P5 ref).`);
    } else if (/TXS010|TXB010|UM3204|RS010|NLSX4378|SN74AXC/.test(txt)) {
      designNotes.push(`[${comp.designator} Level Shifter] STRICT RAIL ORDER: VCCA/VL <= VCCB/VCC; 100nF decoupling on both rails (Radxa/TI/Coral ref).`);
    } else if (/TLC555|NE555/.test(txt)) {
      designNotes.push(`[${comp.designator} 555 Timer] CMOS 50% Duty Cycle: T ≈ 1.4 * R * C; Place 100nF on CONT & VDD.`);
    } else if (/TYPE-C|USB[-_]?C/.test(txt)) {
      designNotes.push(`[${comp.designator} USB Type-C] Sink Mode: Independent 5.1kΩ (±1%) Rd on CC1 & CC2; Place ESD/TVS close to receptacle.`);
    } else if (/ESP32/.test(txt)) {
      designNotes.push(`[${comp.designator} ESP32] CHIP_PU/EN RC delay: 10kΩ pull-up + 1uF to GND; 3V3 >= 500mA; add DTR/RTS Auto-Program truth table (Espressif ref).`);
    } else if (/NRF5[234]/.test(txt)) {
      designNotes.push(
        `[${comp.designator} Nordic BLE] 50Ω RF + π-matching; 32MHz/32.768kHz 12pF load caps; SB jumper for uA power profiling; 49.9Ω on unused RF (Nordic DK ref).`
      );
    } else if (/STM32/.test(txt)) {
      designNotes.push(
        `[${comp.designator} STM32] 100nF per VDD/VSS + 4.7uF bulk; VCAP=2.2uF Low-ESR (<600mΩ) to GND (NEVER tie to 3V3); NRST 100nF; BOOT0 10kΩ pulldown (ST MB1248 ref).`
      );
    } else if (/AO3401|1N5819|TPS2051|NSR0620|TCK106/.test(txt)) {
      designNotes.push(`[${comp.designator} Power Protection] Backfeed / Ideal Diode / Load Switch isolation on power rail (Espressif/RPi/Nordic ref).`);
    }
  }

  // 4. High-Speed Differential Pair Naming & Mate Completeness Check (ST / Radxa / RPi)
  const allNetNames = Object.keys(graph.nets);
  const netNameSet = new Set(allNetNames.map((n) => n.toUpperCase()));
  const badDiffNamed = allNetNames.filter((n) => /^(USB_?D[12]|ETH_?TX[12]|HDMI_?D\d_[12])$/i.test(n));
  if (badDiffNamed.length > 0) {
    penalty += 5;
    styleFindings.push({
      id: 'STYLE-DIFF-PAIR-NAMING',
      ruleId: 'STYLE-DIFF-PAIR-UNPAIRED',
      domain: 'schematic_readability',
      severity: 'info',
      title: `高速差分对命名不符合 PCB 自动识别规范：${badDiffNamed.join(', ')}`,
      designators: [],
      nets: badDiffNamed,
      evidence: `网络 ${badDiffNamed.join(', ')} 未使用标准的 _DP/_DN、_P/_N 或 +/- 成对后缀，导入 PCB 后无法一键自动识别为差分对进行 90Ω/100Ω 阻抗等长布线。`,
      recommendation: '参考 ST / Radxa / 树莓派规范，统一改用成对后缀（如 USB_DP / USB_DN、ETH_TXP / ETH_TXN）。',
      autoFixable: false
    });
  }
  const unpairedDiffs: string[] = [];
  for (const rawName of allNetNames) {
    const up = rawName.toUpperCase();
    const m = up.match(/^((?:USB|ETH|HDMI|MIPI|PCIE|LVDS|SPK_OUT)[A-Z0-9_]*?)(_?DP|_?DN|_P|_N|P|N)$/);
    if (!m) continue;
    const prefix = m[1];
    const suffix = m[2];
    const mateSuffix =
      suffix === 'DP'
        ? 'DN'
        : suffix === 'DN'
          ? 'DP'
          : suffix === '_DP'
            ? '_DN'
            : suffix === '_DN'
              ? '_DP'
              : suffix === '_P'
                ? '_N'
                : suffix === '_N'
                  ? '_P'
                  : suffix === 'P'
                    ? 'N'
                    : 'P';
    if (!netNameSet.has(`${prefix}${mateSuffix}`)) {
      unpairedDiffs.push(rawName);
    }
  }
  if (unpairedDiffs.length > 0) {
    penalty += 5;
    styleFindings.push({
      id: 'STYLE-DIFF-PAIR-UNPAIRED',
      ruleId: 'STYLE-DIFF-PAIR-UNPAIRED',
      domain: 'schematic_readability',
      severity: 'warning',
      title: `高速差分对缺少配对网络：${unpairedDiffs.join(', ')}`,
      designators: [],
      nets: unpairedDiffs,
      evidence: `检测到高速差分网络 ${unpairedDiffs.join(', ')} 在全图中未找到对应的极性配对网络（_DP↔_DN / _P↔_N），可能存在漏连或拼写不一致。`,
      recommendation: '核对差分对另一极的命名与连线，确保成对命名且完整连通。',
      autoFixable: false
    });
  }

  // 5. Modular Partitioning & Multi-domain Architecture Recommendation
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
