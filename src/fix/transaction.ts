import fs from 'node:fs';
import path from 'node:path';
import { parseProtel2Netlist } from '../eda/netlist.js';
import { buildSemanticGraph } from '../graph/semantic-graph.js';
import { runDeterministicAudit } from '../rules/engine.js';
import type {
  PatchOperation,
  PatchPlan,
  SnapshotComponentState,
  TransactionResult,
  TransactionSnapshot
} from './patch-planner.js';

export interface DriverStateCapture {
  projectUuid?: string;
  projectName?: string;
  schematicName?: string;
  pageName?: string;
  protel2Netlist: string;
  drcErrors: number;
  drcTotal: number;
  targetComponents: SnapshotComponentState[];
  pngBase64?: string;
}

export interface UndoJournal {
  createdComponentIds: string[];
  createdWireIds: string[];
  createdLabelIds: string[];
  createdFlagIds: string[];
  removedComponents: SnapshotComponentState[];
  removedWires?: Array<{ line: number[][]; net?: string; labelPos?: number[] }>;
  appliedOpIds: string[];
}

export interface FixExecutionDriver {
  captureState(targetDesignators: string[], includePng?: boolean): Promise<DriverStateCapture>;
  applyOperations(
    operations: PatchOperation[],
    options: { simulateConflict?: boolean }
  ): Promise<{ ok: boolean; error?: string; journal: UndoJournal }>;
  rollback(journal: UndoJournal): Promise<{ ok: boolean; error?: string }>;
}

export interface TransactionOptions {
  dryRun?: boolean;
  simulateConflict?: boolean;
  snapshotDir?: string;
  reportDir?: string;
  exportPng?: boolean;
  strictDrcGate?: boolean; // default true: disallow any new DRC error
}

export async function executeTransactionalFix(
  plan: PatchPlan,
  driver: FixExecutionDriver,
  options: TransactionOptions = {}
): Promise<TransactionResult> {
  const txId = `tx-${Date.now().toString(36)}`;
  const targetDesignators = Array.from(
    new Set(plan.plannedOperations.flatMap((op) => op.targetDesignators))
  );

  // 1. Capture pre-flight snapshot
  const beforeState = await driver.captureState(targetDesignators, Boolean(options.exportPng));
  const beforeGraph = buildSemanticGraph(
    parseProtel2Netlist(beforeState.protel2Netlist),
    beforeState.projectName || plan.source
  );
  const beforeAudit = runDeterministicAudit(beforeGraph, plan.source);

  const beforeSummary = {
    drcErrors: beforeState.drcErrors,
    drcTotal: beforeState.drcTotal,
    findingsTotal: beforeAudit.summary.findingsTotal,
    critical: beforeAudit.summary.critical
  };

  // Dry-run stops right after pre-flight validation without touching the schematic
  if (options.dryRun) {
    return {
      txId,
      status: 'dry_run',
      reason: `Dry-Run 预览完成：共规划 ${plan.plannedOperations.length} 项自动修复操作，未对工程执行写回。`,
      plan,
      appliedOpIds: [],
      before: beforeSummary
    };
  }

  if (plan.plannedOperations.length === 0) {
    return {
      txId,
      status: 'committed',
      reason: '当前工程没有需要自动修复的缺陷，无需写回。',
      plan,
      appliedOpIds: [],
      before: beforeSummary,
      after: beforeSummary
    };
  }

  // Persist snapshot & optional before PNG to disk
  let snapshotPath: string | undefined;
  let beforePngPath: string | undefined;
  let afterPngPath: string | undefined;

  if (options.snapshotDir) {
    fs.mkdirSync(options.snapshotDir, { recursive: true });
    snapshotPath = path.join(options.snapshotDir, `${txId}.snapshot.json`);
    const snapshot: TransactionSnapshot = {
      txId,
      createdAt: new Date().toISOString(),
      projectUuid: beforeState.projectUuid,
      schematicName: beforeState.schematicName,
      pageName: beforeState.pageName,
      beforeDrcErrorCount: beforeState.drcErrors,
      beforeDrcTotalCount: beforeState.drcTotal,
      beforeFindingsCount: beforeAudit.summary.findingsTotal,
      beforeCriticalCount: beforeAudit.summary.critical,
      beforeNetlist: beforeState.protel2Netlist,
      targetComponentStates: beforeState.targetComponents
    };
    fs.writeFileSync(snapshotPath, JSON.stringify(snapshot, null, 2), 'utf8');
  }

  if (options.reportDir && beforeState.pngBase64) {
    fs.mkdirSync(options.reportDir, { recursive: true });
    beforePngPath = path.join(options.reportDir, `${txId}-before.png`);
    fs.writeFileSync(beforePngPath, Buffer.from(beforeState.pngBase64, 'base64'));
  }

  // 2. Apply patch operations
  const applyRes = await driver.applyOperations(plan.plannedOperations, {
    simulateConflict: Boolean(options.simulateConflict)
  });

  if (!applyRes.ok) {
    const rb = await driver.rollback(applyRes.journal);
    return {
      txId,
      status: 'rolled_back',
      reason: `写回执行失败 (${applyRes.error || 'UNKNOWN'})，已触发事务自动回滚 (${rb.ok ? '成功' : rb.error})。`,
      plan,
      appliedOpIds: [],
      before: beforeSummary,
      rollbackVerified: rb.ok,
      snapshotPath,
      beforePngPath
    };
  }

  // 3. Post-write verification gate (Native DRC + Netlist + Re-Audit)
  const afterState = await driver.captureState(targetDesignators, Boolean(options.exportPng));
  const afterGraph = buildSemanticGraph(
    parseProtel2Netlist(afterState.protel2Netlist),
    afterState.projectName || plan.source
  );
  const afterAudit = runDeterministicAudit(afterGraph, plan.source);

  const afterSummary = {
    drcErrors: afterState.drcErrors,
    drcTotal: afterState.drcTotal,
    findingsTotal: afterAudit.summary.findingsTotal,
    critical: afterAudit.summary.critical
  };

  const strictDrcGate = options.strictDrcGate !== false;
  const drcRegressed = strictDrcGate && afterSummary.drcErrors > beforeSummary.drcErrors;
  const conflictTriggered = Boolean(options.simulateConflict);

  if (drcRegressed || conflictTriggered) {
    const rb = await driver.rollback(applyRes.journal);
    let rollbackVerified = rb.ok;
    if (rb.ok) {
      const postRollbackState = await driver.captureState(targetDesignators, false);
      rollbackVerified = postRollbackState.drcErrors <= beforeSummary.drcErrors;
    }
    return {
      txId,
      status: 'rolled_back',
      reason: conflictTriggered
        ? `检测到模拟写回冲突 / DRC 门禁拦截（修复后 DRC Error=${afterSummary.drcErrors}），已自动执行事务回滚并恢复原工程。`
        : `闭环门禁拦截：写回后原生 DRC Error 从 ${beforeSummary.drcErrors} 增加至 ${afterSummary.drcErrors}，已自动回滚保护原工程。`,
      plan,
      appliedOpIds: [],
      before: beforeSummary,
      after: afterSummary,
      rollbackVerified,
      snapshotPath,
      beforePngPath
    };
  }

  if (options.reportDir && afterState.pngBase64) {
    fs.mkdirSync(options.reportDir, { recursive: true });
    afterPngPath = path.join(options.reportDir, `${txId}-after.png`);
    fs.writeFileSync(afterPngPath, Buffer.from(afterState.pngBase64, 'base64'));
  }

  return {
    txId,
    status: 'committed',
    reason: `事务写回与闭环复验通过：Critical 缺陷 ${beforeSummary.critical} → ${afterSummary.critical}，原生 DRC Error=${afterSummary.drcErrors}。`,
    plan,
    appliedOpIds: applyRes.journal.appliedOpIds,
    before: beforeSummary,
    after: afterSummary,
    snapshotPath,
    beforePngPath,
    afterPngPath
  };
}
