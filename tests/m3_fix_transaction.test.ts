import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseProtel2Netlist } from '../src/eda/netlist.js';
import { buildPatchPlan, type PatchOperation } from '../src/fix/patch-planner.js';
import {
  executeTransactionalFix,
  type DriverStateCapture,
  type FixExecutionDriver,
  type UndoJournal
} from '../src/fix/transaction.js';
import { buildSemanticGraph } from '../src/graph/semantic-graph.js';
import { runDeterministicAudit } from '../src/rules/engine.js';

const BUGGY_SAMPLE1 = fs.readFileSync(path.resolve('tests/fixtures/sample1_buggy_555.net'), 'utf8');

const CLEAN_NETLIST = `
[
USB1
USB-C_SMD-TYPE-C-31-M-12_1
TYPE-C-31-M-12
C165948
]
[
R_FIX_1
R0805
0805W8F5101T5E
5.1kΩ
]
[
R_FIX_2
R0805
0805W8F5101T5E
5.1kΩ
]
[
C1
C0805
CL21A106KAYNNNE
10uF 25V
]
[
U2
SOIC-8
TLC555QDRG4
TLC555
]
[
C5
C0805
47uF25V-0805
47uF 25V
]
(
GND
USB1-A1B12 TYPE-C-31-M-12-GND Passive
R_FIX_1-1 0805W8F5101T5E-1 Input
R_FIX_2-1 0805W8F5101T5E-1 Input
C1-1 CL21A106KAYNNNE-1 Passive
U2-1 TLC555-GND Passive
C5-1 47uF25V-1 Passive
)
(
VBUS_5V
USB1-A4B9 TYPE-C-31-M-12-VBUS Passive
C1-2 CL21A106KAYNNNE-2 Passive
)
(
CC1
USB1-A5 TYPE-C-31-M-12-CC1 Passive
R_FIX_1-2 0805W8F5101T5E-2 Input
)
(
CC2
USB1-B5 TYPE-C-31-M-12-CC2 Passive
R_FIX_2-2 0805W8F5101T5E-2 Input
)
(
VBAT
U2-8 TLC555-VDD Passive
C5-2 47uF25V-2 Passive
)
`;

class InMemoryFixDriver implements FixExecutionDriver {
  public currentNetlist: string;
  public currentDrcErrors: number;
  public applyCalled = false;
  public rollbackCalled = false;

  constructor(
    private readonly initialNetlist: string,
    private readonly postFixNetlist: string,
    private readonly mode: 'normal' | 'drc_regression' | 'apply_throw' = 'normal'
  ) {
    this.currentNetlist = initialNetlist;
    this.currentDrcErrors = 0;
  }

  async captureState(): Promise<DriverStateCapture> {
    return {
      projectUuid: 'mock-proj-001',
      projectName: 'Mock555Board',
      schematicName: 'Schematic1',
      pageName: 'P1',
      protel2Netlist: this.currentNetlist,
      drcErrors: this.currentDrcErrors,
      drcTotal: this.currentDrcErrors,
      targetComponents: []
    };
  }

  async applyOperations(ops: PatchOperation[]): Promise<{ ok: boolean; error?: string; journal: UndoJournal }> {
    this.applyCalled = true;
    const journal: UndoJournal = {
      createdComponentIds: ['mock-new-1'],
      createdWireIds: ['mock-wire-1'],
      createdLabelIds: ['mock-label-1'],
      createdFlagIds: ['mock-flag-1'],
      removedComponents: [],
      appliedOpIds: ops.map((o) => o.opId)
    };
    if (this.mode === 'apply_throw') {
      return { ok: false, error: 'SIMULATED_WRITE_ERROR', journal };
    }
    this.currentNetlist = this.postFixNetlist;
    if (this.mode === 'drc_regression') {
      this.currentDrcErrors = 2;
    }
    return { ok: true, journal };
  }

  async rollback(): Promise<{ ok: boolean }> {
    this.rollbackCalled = true;
    this.currentNetlist = this.initialNetlist;
    this.currentDrcErrors = 0;
    return { ok: true };
  }
}

test('Patch planner converts all 6 Sample 1 critical findings into concrete patch operations', () => {
  const graph = buildSemanticGraph(parseProtel2Netlist(BUGGY_SAMPLE1), 'Sample1');
  const report = runDeterministicAudit(graph, 'sample1');
  const plan = buildPatchPlan(report);

  assert.equal(plan.plannedOperations.length, 6);
  const actions = plan.plannedOperations.map((o) => o.action);
  assert.equal(actions.filter((a) => a === 'ADD_PULLDOWN_RESISTOR').length, 2);
  assert.equal(actions.filter((a) => a === 'REPLACE_COMPONENT').length, 3);
  assert.equal(actions.filter((a) => a === 'ROTATE_COMPONENT_180').length, 1);
});

test('Transactional fix dry-run validates plan without calling applyOperations', async () => {
  const graph = buildSemanticGraph(parseProtel2Netlist(BUGGY_SAMPLE1), 'Sample1');
  const plan = buildPatchPlan(runDeterministicAudit(graph, 'sample1'));
  const driver = new InMemoryFixDriver(BUGGY_SAMPLE1, CLEAN_NETLIST, 'normal');

  const res = await executeTransactionalFix(plan, driver, { dryRun: true });
  assert.equal(res.status, 'dry_run');
  assert.equal(driver.applyCalled, false);
  assert.equal(res.before.critical, 6);
});

test('Transactional fix commits cleanly and reduces critical bugs to 0 with snapshot persisted', async () => {
  const graph = buildSemanticGraph(parseProtel2Netlist(BUGGY_SAMPLE1), 'Sample1');
  const plan = buildPatchPlan(runDeterministicAudit(graph, 'sample1'));
  const driver = new InMemoryFixDriver(BUGGY_SAMPLE1, CLEAN_NETLIST, 'normal');
  const tmpSnap = fs.mkdtempSync(path.join(os.tmpdir(), 'schguard-snap-'));

  const res = await executeTransactionalFix(plan, driver, { dryRun: false, snapshotDir: tmpSnap });
  assert.equal(res.status, 'committed');
  assert.equal(res.before.critical, 6);
  assert.equal(res.after?.critical, 0);
  assert.equal(res.after?.drcErrors, 0);
  assert.ok(res.snapshotPath && fs.existsSync(res.snapshotPath), 'Snapshot file must be persisted');
});

test('Transactional fix automatically rolls back when DRC gate detects new DRC errors', async () => {
  const graph = buildSemanticGraph(parseProtel2Netlist(BUGGY_SAMPLE1), 'Sample1');
  const plan = buildPatchPlan(runDeterministicAudit(graph, 'sample1'));
  const driver = new InMemoryFixDriver(BUGGY_SAMPLE1, CLEAN_NETLIST, 'drc_regression');

  const res = await executeTransactionalFix(plan, driver, { dryRun: false });
  assert.equal(res.status, 'rolled_back');
  assert.equal(driver.rollbackCalled, true);
  assert.equal(res.rollbackVerified, true);
  assert.equal(driver.currentNetlist, BUGGY_SAMPLE1, 'Original netlist must be 100% restored');
  assert.equal(driver.currentDrcErrors, 0);
});

test('Transactional fix rolls back cleanly on mid-flight write error or simulated conflict', async () => {
  const graph = buildSemanticGraph(parseProtel2Netlist(BUGGY_SAMPLE1), 'Sample1');
  const plan = buildPatchPlan(runDeterministicAudit(graph, 'sample1'));

  const d1 = new InMemoryFixDriver(BUGGY_SAMPLE1, CLEAN_NETLIST, 'apply_throw');
  const r1 = await executeTransactionalFix(plan, d1, { dryRun: false });
  assert.equal(r1.status, 'rolled_back');
  assert.equal(d1.rollbackCalled, true);

  const d2 = new InMemoryFixDriver(BUGGY_SAMPLE1, CLEAN_NETLIST, 'normal');
  const r2 = await executeTransactionalFix(plan, d2, { dryRun: false, simulateConflict: true });
  assert.equal(r2.status, 'rolled_back');
  assert.equal(d2.rollbackCalled, true);
  assert.equal(d2.currentNetlist, BUGGY_SAMPLE1);
});
