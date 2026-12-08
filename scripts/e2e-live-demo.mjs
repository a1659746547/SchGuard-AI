import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { EdaBridge } from '../dist/src/eda/bridge.js';
import { parseProtel2Netlist } from '../dist/src/eda/netlist.js';
import { EdaSessionFixDriver } from '../dist/src/fix/eda-executor.js';
import { buildPatchPlan } from '../dist/src/fix/patch-planner.js';
import { executeTransactionalFix } from '../dist/src/fix/transaction.js';
import { buildSemanticGraph } from '../dist/src/graph/semantic-graph.js';
import { runDeterministicAudit } from '../dist/src/rules/engine.js';
import { applyNvidiaStyleAnnotations } from '../dist/src/style/nvidia-annotator.js';

function runEdaRaw(executable, args) {
  const res = spawnSync(executable, args, { encoding: 'utf8', windowsHide: true, timeout: 45000 });
  const lines = (res.stdout || '').trim().split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
      return JSON.parse(lines[i]);
    }
  }
  return { ok: false, error: { code: 'PARSE', message: res.stdout || res.stderr } };
}

async function main() {
  const bridge = new EdaBridge();
  const client = await bridge.detectClient();
  console.log(`[E2E] Detected EDA client: ${client.distribution} ${client.version || ''}`);

  // 1. Open an isolated CLI session window (never touch user's own sessions)
  const opened = runEdaRaw(client.executable, ['open', '--headless', 'false']);
  if (!opened.ok || !opened.value?.sessionId) {
    throw new Error('Failed to open EDA session: ' + JSON.stringify(opened));
  }
  const sessionId = opened.value.sessionId;
  console.log(`[E2E] Opened isolated session: ${sessionId}`);

  try {
    // 2. Build a realistic buggy Type-C power board (0 native DRC errors, 4 fatal functional bugs!)
    const setupCode = `
      let step = 'start';
      try {
      step = 'wait-init';
      for (let w = 0; w < 20; w++) {
        try {
          const allP = await eda.dmt_Project.getAllProjectsUuid();
          if (Array.isArray(allP)) break;
        } catch (e) {}
        await new Promise(r => setTimeout(r, 800));
      }
      await new Promise(r => setTimeout(r, 1500));
      step = 'createProject';
      const ts = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
      const projUuid = await eda.dmt_Project.createProject(
        'SchGuard_E2E_' + ts,
        'schguard-e2e-' + ts,
        undefined,
        undefined,
        'SchGuard-AI M3 live E2E auto-fix & rollback test'
      );
      if (!projUuid) throw new Error('createProject returned empty');
      step = 'openProject';
      await eda.dmt_Project.waitForReady(projUuid, 30000);
      await eda.dmt_Project.openProject(projUuid);
      await eda.dmt_Project.waitForReady(projUuid, 30000);
      step = 'createSchematic';
      const schUuid = await eda.dmt_Schematic.createSchematic('Main');
      await eda.dmt_Project.waitForReady(projUuid, 30000);
      step = 'pollSchematics';
      let sch = null;
      for (let i = 0; i < 20; i++) {
        const schs = await eda.dmt_Schematic.getAllSchematicsInfo();
        const found = (schs || []).find(s => s && s.uuid === schUuid) || (schs || []).find(Boolean);
        if (found && found.page && found.page.length > 0) {
          sch = found;
          break;
        }
        await new Promise(r => setTimeout(r, 400));
      }
      if (!sch) throw new Error('Schematic page did not become ready');
      const page = sch.page[0];
      step = 'openDocument';
      const tabId = await eda.dmt_EditorControl.openDocument(page.uuid);
      if (tabId) await eda.dmt_EditorControl.waitForDocumentReady(tabId, 20000);

      step = 'placeParts';

      const id = { projectId: projUuid, schematicName: sch.name, pageName: page.name };
      async function addDev(lcscId, des, x, y, rot) {
        const res = await eda.lib_Device.getByLcscIds(lcscId);
        const d = Array.isArray(res) ? res[0] : res;
        const r = await eda.sch_SourcePrimitiveComponent.add({
          ...id, libraryUuid: d.libraryUuid, name: d.name || d.displayTitle,
          x, y, designator: des, rotation: rot
        });
        if (!r.ok) throw new Error('Add ' + des + ' failed: ' + r.error.message);
        const pid = r.value.primitiveId || r.value.id || r.value;
        const geo = await eda.sch_SourcePin.getGeometry({ ...id, primitiveId: pid });
        return { pid, pins: geo.value };
      }

      const usb = await addDev('C165948', 'USB1', 260, 420, 0);
      // Plant Bug 1 & 2: USB1 CC1 & CC2 marked NC (no 5.1k pulldown!)
      for (const p of usb.pins) {
        const pn = String(p.pinName).toUpperCase();
        if (pn === 'VBUS') {
          const dy = p.y > 420 ? 30 : -30;
          await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[p.x, p.y], [p.x - 20, p.y], [p.x - 20, p.y + dy]] });
          await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...id, net: 'VBUS_5V', x: p.x - 20, y: p.y + dy });
        } else if (pn === 'GND') {
          const dy = p.y > 420 ? 20 : -20;
          await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[p.x, p.y], [p.x - 40, p.y], [p.x - 40, p.y + dy]] });
          await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...id, net: 'GND', x: p.x - 40, y: p.y + dy });
        } else if (pn === 'EH') {
          await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[p.x, p.y], [p.x + 30, p.y]] });
          await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...id, net: 'GND', x: p.x + 30, y: p.y });
        } else {
          // Includes CC1, CC2, DP/DN, SBU -> native DRC stays 0 Error!
          await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: usb.pid, pinId: p.pinId, noConnect: true });
        }
      }

      // Plant Bug 3: C5 capacitor designator mistakenly bound to Fuse F0805 (C9900019742)!
      const c5 = await addDev('C9900019742', 'C5', 560, 420, 90);
      const c5Top = c5.pins.find(p => p.side === 'top') || c5.pins[0];
      const c5Bot = c5.pins.find(p => p.side === 'bottom') || c5.pins[1];
      await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[c5Top.x, c5Top.y], [c5Top.x, c5Top.y + 20]] });
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: 'VBUS_5V', x: c5Top.x, y: c5Top.y + 20, rotation: 0 });
      await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[c5Bot.x, c5Bot.y], [c5Bot.x, c5Bot.y - 20]] });
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: c5Bot.x, y: c5Bot.y - 20, rotation: 0 });

      // Plant Bug 4: LED1 (NCD0805R1, pin2='+' on right, pin1='-' on left at rot=0) wired REVERSED!
      // Connect '+' (right, 820,420) to GND, '-' (left, 780,420) via R4 to VBUS_5V!
      const r4 = await addDev('C17513', 'R4', 700, 420, 0);
      const led1 = await addDev('C84256', 'LED1', 800, 420, 0);
      const r4L = r4.pins.find(p => p.side === 'left');
      const r4R = r4.pins.find(p => p.side === 'right');
      const ledL = led1.pins.find(p => p.side === 'left');   // '-'
      const ledR = led1.pins.find(p => p.side === 'right');  // '+'
      await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[r4L.x, r4L.y], [r4L.x - 25, r4L.y], [r4L.x - 25, r4L.y + 20]] });
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: 'VBUS_5V', x: r4L.x - 25, y: r4L.y + 20, rotation: 0 });
      await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[r4R.x, r4R.y], [ledL.x, ledL.y]] });
      await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[ledR.x, ledR.y], [ledR.x + 25, ledR.y], [ledR.x + 25, ledR.y - 20]] });
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: ledR.x + 25, y: ledR.y - 20, rotation: 0 });

      // Plant Bug 5: 8-pin IC U2 (NE555DR, C46749, min 4.5V) powered directly by 3.7V lithium battery rail VBAT!
      const u2 = await addDev('C46749', 'U2', 1120, 460, 0);
      for (const p of u2.pins) {
        const pn = String(p.pinNumber);
        const dx = p.side === 'left' ? -30 : 30;
        if (pn === '1') {
          await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[p.x, p.y], [p.x + dx, p.y]] });
          await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...id, net: 'GND', x: p.x + dx, y: p.y });
        } else if (pn === '8' || pn === '4') {
          await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[p.x, p.y], [p.x + dx, p.y]] });
          await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...id, net: 'VBAT', x: p.x + dx, y: p.y });
        } else {
          await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: u2.pid, pinId: p.pinId, noConnect: true });
        }
      }

      await new Promise(r => setTimeout(r, 2000));
      try { await eda.sch_Document.save(); } catch (e) {}
      return { projUuid, schName: sch.name, pageName: page.name };
      } catch (e) {
        throw new Error('Failed at step [' + step + ']: ' + (e && e.message ? e.message : String(e)));
      }
    `;

    const setupRes = await bridge.invoke(sessionId, setupCode, {}, 90000);
    if (!setupRes.ok) throw new Error('Setup buggy board failed: ' + JSON.stringify(setupRes.error));
    console.log('[E2E] Built buggy test board:', JSON.stringify(setupRes.value));

    // 3. Run Audit on live session
    const snap = await bridge.captureSessionSnapshot(sessionId);
    const graph = buildSemanticGraph(parseProtel2Netlist(snap.protel2Netlist), snap.projectName);
    const auditBefore = runDeterministicAudit(graph, `live:${snap.projectName}`);
    console.log(
      `[E2E] Live Audit BEFORE fix -> components=${auditBefore.summary.componentCount}, nativeDrcCount=${snap.nativeDrcCount}, critical=${auditBefore.summary.critical}, rules=[${auditBefore.findings.map((f) => f.ruleId).join(', ')}]`
    );
    if (auditBefore.summary.critical < 5) {
      throw new Error(`Expected >= 5 planted critical bugs before fix, got ${auditBefore.summary.critical}`);
    }

    const plan = buildPatchPlan(auditBefore);
    console.log(`[E2E] Planned ${plan.plannedOperations.length} auto-fix operations.`);

    const driver = new EdaSessionFixDriver(bridge, sessionId);

    // 4. Test Rollback on Simulated Conflict first!
    console.log('[E2E] Phase A: Testing automatic transactional ROLLBACK under simulated conflict...');
    const rollbackRes = await executeTransactionalFix(plan, driver, {
      dryRun: false,
      simulateConflict: true,
      snapshotDir: path.resolve('snapshots')
    });
    console.log(
      `[E2E] Rollback Result -> status=${rollbackRes.status}, rollbackVerified=${rollbackRes.rollbackVerified}, reason=${rollbackRes.reason}`
    );

    // 5. Now execute REAL Apply + Verification + Before/After PNG export!
    console.log('[E2E] Phase B: Executing REAL transactional auto-fix + strict DRC & re-audit gate...');
    const commitRes = await executeTransactionalFix(plan, driver, {
      dryRun: false,
      simulateConflict: false,
      snapshotDir: path.resolve('snapshots'),
      reportDir: path.resolve('reports/e2e'),
      exportPng: true
    });
    console.log('[E2E] Commit Result:', JSON.stringify(commitRes, null, 2));

    if (commitRes.status !== 'committed' || (commitRes.after?.critical ?? 99) !== 0) {
      throw new Error('Live E2E commit verification did not reach 0 critical findings!');
    }

    // 6. Phase C: Apply NVIDIA-style enterprise schematic layout annotations (dashed boxes + header + Power Tree notes)
    console.log('[E2E] Phase C: Applying NVIDIA-style enterprise dashed boxes, header & engineering notes...');
    const postFixSnap = await bridge.captureSessionSnapshot(sessionId);
    const postFixGraph = buildSemanticGraph(parseProtel2Netlist(postFixSnap.protel2Netlist), postFixSnap.projectName);
    const styleRes = await applyNvidiaStyleAnnotations(
      bridge,
      sessionId,
      postFixGraph,
      'TYPE-C POWER & CMOS 555 CIRCUIT (SCHGUARD-AI ENTERPRISE STANDARD)'
    );
    console.log('[E2E] NVIDIA Style Result:', JSON.stringify(styleRes));
    if (styleRes.drcErrors > 0) {
      throw new Error(`NVIDIA style annotations introduced DRC errors: ${styleRes.drcErrors}`);
    }

    // Export styled final PNG right after NVIDIA enterprise annotations
    const styledCapture = await driver.captureState([], true);
    if (styledCapture.pngBase64) {
      const styledPng = path.resolve('reports/e2e/latest-nvidia-styled-after.png');
      fs.mkdirSync(path.dirname(styledPng), { recursive: true });
      fs.writeFileSync(styledPng, Buffer.from(styledCapture.pngBase64, 'base64'));
      console.log(`[E2E] Saved NVIDIA-styled final PNG: ${styledPng}`);
    }
    if (commitRes.beforePngPath) {
      fs.copyFileSync(commitRes.beforePngPath, path.resolve('reports/e2e/latest-before.png'));
    }

    console.log('[E2E] ✅ LIVE CLOSED-LOOP + ENTERPRISE STYLE VERIFIED: 5->0 Critical, 0 DRC Errors, NVIDIA-Style Layout!');
  } finally {
    const closed = runEdaRaw(client.executable, ['session', 'close', '--session', sessionId, '--destroy']);
    console.log('[E2E] Closed isolated session:', closed.ok);
  }
}

main().catch((err) => {
  console.error('[E2E FAILED]', err);
  process.exit(1);
});
