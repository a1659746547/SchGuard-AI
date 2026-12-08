import type { AuditReport, ReviewFinding } from '../types.js';

export type PatchActionType =
  | 'ADD_PULLDOWN_RESISTOR'
  | 'ADD_PULLUP_RESISTOR'
  | 'ADD_DECOUPLING_CAP'
  | 'REPLACE_COMPONENT'
  | 'ROTATE_COMPONENT_180'
  | 'FIX_IC_DISPLAY_NAME';

export interface PatchOperation {
  opId: string;
  findingId: string;
  ruleId: string;
  action: PatchActionType;
  description: string;
  targetDesignators: string[];
  targetNets: string[];
  params: Record<string, unknown>;
}

export interface PatchPlan {
  planId: string;
  createdAt: string;
  source: string;
  totalFindings: number;
  plannedOperations: PatchOperation[];
  skippedManualFindings: Array<{ findingId: string; ruleId: string; title: string }>;
}

export interface SnapshotComponentState {
  primitiveId: string;
  designator: string;
  x: number;
  y: number;
  rotation: number;
  mirror: boolean;
  libraryUuid: string;
  name: string;
}

export interface TransactionSnapshot {
  txId: string;
  createdAt: string;
  projectUuid?: string;
  schematicName?: string;
  pageName?: string;
  beforeDrcErrorCount: number;
  beforeDrcTotalCount: number;
  beforeFindingsCount: number;
  beforeCriticalCount: number;
  beforeNetlist: string;
  targetComponentStates: SnapshotComponentState[];
}

export interface TransactionResult {
  txId: string;
  status: 'dry_run' | 'committed' | 'rolled_back' | 'failed';
  reason: string;
  plan: PatchPlan;
  appliedOpIds: string[];
  before: {
    drcErrors: number;
    drcTotal: number;
    findingsTotal: number;
    critical: number;
  };
  after?: {
    drcErrors: number;
    drcTotal: number;
    findingsTotal: number;
    critical: number;
  };
  rollbackVerified?: boolean;
  snapshotPath?: string;
  beforePngPath?: string;
  afterPngPath?: string;
}

function defaultReplacementForFinding(f: ReviewFinding): { lcscId: string; targetName: string } | null {
  if (f.suggestedPatch?.params?.targetLcscId) {
    return {
      lcscId: String(f.suggestedPatch.params.targetLcscId),
      targetName: String(f.suggestedPatch.params.targetName || f.suggestedPatch.params.targetLcscId)
    };
  }
  if (f.ruleId === 'CAP-OVERVOLTAGE' || f.ruleId === 'CAP-LOW-DERATING') {
    return { lcscId: 'C15850', targetName: 'CL21A106KAYNNNE (10uF 25V C0805)' };
  }
  if (f.ruleId === 'PART-CAP-IS-FUSE') {
    return { lcscId: 'C9900004654', targetName: '47uF25V-0805 (C0805)' };
  }
  if (f.ruleId === 'PART-TRANSISTOR-IS-DIODE') {
    return { lcscId: 'C2146', targetName: 'S8050 J3Y (SOT-23)' };
  }
  return null;
}

export function buildPatchPlan(report: AuditReport): PatchPlan {
  const planId = `plan-${Date.now().toString(36)}`;
  const plannedOperations: PatchOperation[] = [];
  const skippedManualFindings: PatchPlan['skippedManualFindings'] = [];

  let opIndex = 1;
  const seenKey = new Set<string>();

  for (const f of report.findings) {
    if (!f.autoFixable) {
      skippedManualFindings.push({ findingId: f.id, ruleId: f.ruleId, title: f.title });
      continue;
    }

    if (f.ruleId === 'USBC-CC-MISSING' || f.ruleId === 'USBC-CC-INVALID-PULLDOWN') {
      // If an existing wrong-value pulldown resistor was found, replace it in place instead of duplicating wires
      if (f.suggestedPatch?.action === 'REPLACE_COMPONENT' && f.suggestedPatch.params?.designator) {
        const targetDes = String(f.suggestedPatch.params.designator);
        const dedup = `REPLACE:${targetDes}`;
        if (seenKey.has(dedup)) continue;
        seenKey.add(dedup);
        plannedOperations.push({
          opId: `OP-${opIndex++}`,
          findingId: f.id,
          ruleId: f.ruleId,
          action: 'REPLACE_COMPONENT',
          description: `将错阻值 CC 下拉电阻 ${targetDes} 原地替换为 5.1kΩ (C27834)`,
          targetDesignators: [targetDes],
          targetNets: f.nets,
          params: {
            designator: targetDes,
            targetLcscId: String(f.suggestedPatch.params.targetLcscId || 'C27834'),
            targetName: String(f.suggestedPatch.params.targetName || '0805W8F5101T5E (5.1kΩ)')
          }
        });
        continue;
      }

      const usbDes = f.designators[0] || 'USB1';
      const pinName = String(f.suggestedPatch?.params?.pinName || f.nets[0] || 'CC1');
      const dedup = `PULLDOWN:${usbDes}:${pinName}`;
      if (seenKey.has(dedup)) continue;
      seenKey.add(dedup);

      plannedOperations.push({
        opId: `OP-${opIndex++}`,
        findingId: f.id,
        ruleId: f.ruleId,
        action: 'ADD_PULLDOWN_RESISTOR',
        description: `为 ${usbDes}.${pinName} 补接独立 5.1kΩ (C27834) 下拉电阻至 GND`,
        targetDesignators: [usbDes],
        targetNets: [pinName, 'GND'],
        params: {
          usbDesignator: usbDes,
          pinName,
          netName: pinName,
          lcscId: 'C27834',
          resistanceOhms: 5100
        }
      });
      continue;
    }

    if (
      f.ruleId === 'PWR-IC-UNDERVOLTAGE' ||
      f.ruleId === 'CAP-OVERVOLTAGE' ||
      f.ruleId === 'CAP-LOW-DERATING' ||
      f.ruleId === 'PART-CAP-IS-FUSE' ||
      f.ruleId === 'PART-TRANSISTOR-IS-DIODE'
    ) {
      const targetDes = f.designators[0];
      const repl = defaultReplacementForFinding(f);
      if (!targetDes || !repl) {
        skippedManualFindings.push({ findingId: f.id, ruleId: f.ruleId, title: f.title });
        continue;
      }
      const dedup = `REPLACE:${targetDes}`;
      if (seenKey.has(dedup)) continue;
      seenKey.add(dedup);

      plannedOperations.push({
        opId: `OP-${opIndex++}`,
        findingId: f.id,
        ruleId: f.ruleId,
        action: 'REPLACE_COMPONENT',
        description: `安全重建替换 ${targetDes} → ${repl.targetName} (${repl.lcscId})`,
        targetDesignators: [targetDes],
        targetNets: f.nets,
        params: {
          designator: targetDes,
          targetLcscId: repl.lcscId,
          targetName: repl.targetName
        }
      });
      continue;
    }

    if (f.ruleId === 'LED-POLARITY-REVERSED') {
      const targetDes = f.designators[0];
      if (!targetDes) continue;
      const dedup = `ROTATE180:${targetDes}`;
      if (seenKey.has(dedup)) continue;
      seenKey.add(dedup);

      plannedOperations.push({
        opId: `OP-${opIndex++}`,
        findingId: f.id,
        ruleId: f.ruleId,
        action: 'ROTATE_COMPONENT_180',
        description: `安全重建并将 ${targetDes} 旋转 180° 修正阳阴极反接`,
        targetDesignators: [targetDes],
        targetNets: f.nets,
        params: { designator: targetDes }
      });
      continue;
    }

    if (f.ruleId === 'BUS-I2C-NO-PULLUP') {
      const netName = f.nets[0];
      if (!netName) continue;
      const dedup = `PULLUP:${netName}`;
      if (seenKey.has(dedup)) continue;
      seenKey.add(dedup);

      plannedOperations.push({
        opId: `OP-${opIndex++}`,
        findingId: f.id,
        ruleId: f.ruleId,
        action: 'ADD_PULLUP_RESISTOR',
        description: `为 I2C 网络 ${netName} 补充 4.7kΩ (C17673) 上拉电阻至 3V3`,
        targetDesignators: f.designators,
        targetNets: [netName, '3V3'],
        params: {
          netName,
          powerNet: '3V3',
          lcscId: 'C17673',
          resistanceOhms: 4700
        }
      });
      continue;
    }

    if (f.ruleId === 'MCU-MISSING-DECOUPLING' || f.ruleId === 'MCU-STM32-VCAP-MISSING') {
      const mcuDes = f.designators[0] || 'U1';
      const powerNet = f.nets[0] || '3V3';
      const isVcap = f.ruleId === 'MCU-STM32-VCAP-MISSING';
      const lcscId = String(f.suggestedPatch?.params?.lcscId || (isVcap ? 'C49257' : 'C28233'));
      const capacitance = String(f.suggestedPatch?.params?.capacitance || (isVcap ? '2.2uF' : '100nF'));
      const dedup = `DECOUP:${mcuDes}:${powerNet}`;
      if (seenKey.has(dedup)) continue;
      seenKey.add(dedup);

      plannedOperations.push({
        opId: `OP-${opIndex++}`,
        findingId: f.id,
        ruleId: f.ruleId,
        action: 'ADD_DECOUPLING_CAP',
        description: isVcap
          ? `为 ${mcuDes} 的 ${powerNet} 引脚补充 ${capacitance} 低 ESR (${lcscId}) 退耦电容至 GND`
          : `为 ${mcuDes} 的 ${powerNet} 电源轨补充 ${capacitance} (${lcscId}) 去耦电容至 GND`,
        targetDesignators: [mcuDes],
        targetNets: [powerNet, 'GND'],
        params: {
          mcuDesignator: mcuDes,
          powerNet,
          lcscId,
          capacitance
        }
      });
      continue;
    }

    if (f.ruleId === 'SD-CARD-PULLUP-MISSING') {
      const sdNets = Array.isArray(f.suggestedPatch?.params?.nets)
        ? (f.suggestedPatch!.params.nets as string[])
        : f.nets;
      const powerNet = String(f.suggestedPatch?.params?.powerNet || '3V3');
      const lcscId = String(f.suggestedPatch?.params?.lcscId || 'C25819');
      for (const netName of sdNets) {
        const dedup = `PULLUP:${netName}`;
        if (seenKey.has(dedup)) continue;
        seenKey.add(dedup);
        plannedOperations.push({
          opId: `OP-${opIndex++}`,
          findingId: f.id,
          ruleId: f.ruleId,
          action: 'ADD_PULLUP_RESISTOR',
          description: `为 MicroSD 信号线 ${netName} 补充 47kΩ (${lcscId}) 上拉电阻至 ${powerNet}`,
          targetDesignators: f.designators,
          targetNets: [netName, powerNet],
          params: {
            netName,
            powerNet,
            lcscId,
            resistanceOhms: 47000
          }
        });
      }
      continue;
    }

    if (f.ruleId === 'STYLE-IC-GENERIC-DISPLAY-NAME') {
      const items = Array.isArray(f.suggestedPatch?.params?.items)
        ? (f.suggestedPatch!.params.items as Array<{ designator: string; targetName: string }>)
        : [];
      for (const item of items) {
        const dedup = `RENAME_DISPLAY:${item.designator}`;
        if (seenKey.has(dedup)) continue;
        seenKey.add(dedup);
        plannedOperations.push({
          opId: `OP-${opIndex++}`,
          findingId: f.id,
          ruleId: f.ruleId,
          action: 'FIX_IC_DISPLAY_NAME',
          description: `将 ${item.designator} 图面显示名称修正为真实型号 ${item.targetName}`,
          targetDesignators: [item.designator],
          targetNets: [],
          params: {
            designator: item.designator,
            targetName: item.targetName
          }
        });
      }
      continue;
    }

    skippedManualFindings.push({ findingId: f.id, ruleId: f.ruleId, title: f.title });
  }

  return {
    planId,
    createdAt: new Date().toISOString(),
    source: report.source,
    totalFindings: report.summary.findingsTotal,
    plannedOperations,
    skippedManualFindings
  };
}
