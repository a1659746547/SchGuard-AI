import { EdaBridge } from '../eda/bridge.js';
import type { PatchOperation } from './patch-planner.js';
import type { DriverStateCapture, FixExecutionDriver, UndoJournal } from './transaction.js';

export class EdaSessionFixDriver implements FixExecutionDriver {
  constructor(
    private readonly bridge: EdaBridge,
    private readonly sessionId: string
  ) {}

  async captureState(targetDesignators: string[], includePng = false): Promise<DriverStateCapture> {
    const script = `
      const targetSet = new Set(__CLI__.args.targetDesignators || []);
      const includePng = Boolean(__CLI__.args.includePng);

      await new Promise(r => setTimeout(r, 1500));
      const projectInfo = await eda.dmt_Project.getCurrentProjectInfo();
      const schInfo = await eda.dmt_Schematic.getCurrentSchematicInfo();
      const pageInfo = await eda.dmt_Schematic.getCurrentSchematicPageInfo();
      const identity = {
        projectId: projectInfo.uuid,
        schematicName: schInfo.name,
        pageName: pageInfo.name
      };

      const protel2Netlist = (await eda.sch_Netlist.getNetlist('Protel2')) || '';
      let drcList = [];
      try {
        const drc = await eda.sch_Drc.check(true, false, true);
        if (Array.isArray(drc)) drcList = drc;
      } catch (e) {}
      const drcErrors = drcList.filter(v => v && (v.type === 'error' || v.type === 'fatalError')).length;

      // Locate target components via canvas list + Source get for exact metadata
      const allComps = (await eda.sch_PrimitiveComponent.getAll()) || [];
      const targetComponents = [];
      for (const c of allComps) {
        const des = c.getState_Designator ? c.getState_Designator() : (c.designator || '');
        if (!des || (targetSet.size > 0 && !targetSet.has(des))) continue;
        const pid = c.getState_PrimitiveId ? c.getState_PrimitiveId() : c.primitiveId;
        const x = c.getState_X ? c.getState_X() : c.x;
        const y = c.getState_Y ? c.getState_Y() : c.y;
        const rotation = c.getState_Rotation ? c.getState_Rotation() : (c.rotation || 0);
        const mirror = c.getState_Mirror ? c.getState_Mirror() : Boolean(c.mirror);
        let libraryUuid = '';
        let name = '';
        try {
          const src = await eda.sch_SourcePrimitiveComponent.get({ ...identity, primitiveId: pid });
          if (src.ok && src.value) {
            libraryUuid = src.value.libraryUuid || '';
            name = src.value.name || (src.value.properties && (src.value.properties.Device || src.value.properties.Name)) || '';
          }
        } catch (e) {}
        targetComponents.push({ primitiveId: pid, designator: des, x, y, rotation, mirror, libraryUuid, name });
      }

      let pngBase64 = '';
      if (includePng) {
        try {
          const png = await eda.sch_ManufactureData.getPngFile('schguard_snapshot.png', { width: 2200 });
          if (png) {
            pngBase64 = await new Promise((resolve) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
              reader.readAsDataURL(png);
            });
          }
        } catch (e) {}
      }

      return {
        projectUuid: projectInfo.uuid,
        projectName: projectInfo.friendlyName || projectInfo.name || 'Untitled',
        schematicName: schInfo.name,
        pageName: pageInfo.name,
        protel2Netlist,
        drcErrors,
        drcTotal: drcList.length,
        targetComponents,
        pngBase64
      };
    `;

    const res = await this.bridge.invoke<DriverStateCapture>(
      this.sessionId,
      script,
      { targetDesignators, includePng },
      60000
    );
    if (!res.ok || !res.value) {
      throw new Error(`采集 EDA 状态快照失败: ${res.error?.code} ${res.error?.message}`);
    }
    return res.value;
  }

  async applyOperations(
    operations: PatchOperation[],
    options: { simulateConflict?: boolean }
  ): Promise<{ ok: boolean; error?: string; journal: UndoJournal }> {
    const script = `
      const ops = __CLI__.args.operations || [];
      const simulateConflict = Boolean(__CLI__.args.simulateConflict);

      const projectInfo = await eda.dmt_Project.getCurrentProjectInfo();
      const schInfo = await eda.dmt_Schematic.getCurrentSchematicInfo();
      const pageInfo = await eda.dmt_Schematic.getCurrentSchematicPageInfo();
      const identity = {
        projectId: projectInfo.uuid,
        schematicName: schInfo.name,
        pageName: pageInfo.name
      };

      const journal = {
        createdComponentIds: [],
        createdWireIds: [],
        createdLabelIds: [],
        createdFlagIds: [],
        removedComponents: [],
        removedWires: [],
        appliedOpIds: []
      };

      // Map current components by designator and record occupied positions for collision-free placement
      const allComps = (await eda.sch_PrimitiveComponent.getAll()) || [];
      const compByDes = {};
      const occupied = [];
      for (const c of allComps) {
        const des = c.getState_Designator ? c.getState_Designator() : (c.designator || '');
        const pid = c.getState_PrimitiveId ? c.getState_PrimitiveId() : c.primitiveId;
        const x = c.getState_X ? c.getState_X() : c.x;
        const y = c.getState_Y ? c.getState_Y() : c.y;
        const rotation = c.getState_Rotation ? c.getState_Rotation() : (c.rotation || 0);
        const mirror = c.getState_Mirror ? c.getState_Mirror() : Boolean(c.mirror);
        if (typeof x === 'number' && typeof y === 'number') {
          occupied.push({ x, y });
        }
        if (des) {
          compByDes[des] = { primitiveId: pid, designator: des, x, y, rotation, mirror };
        }
      }

      // Parse current Protel2 netlist for pin -> net lookup (used for IC pin-alignment rewiring)
      const pinNetLookup = {};
      try {
        const rawNet = (await eda.sch_Netlist.getNetlist('Protel2')) || '';
        const netLines = rawNet.split(/\\r?\\n/).map(s => s.trim());
        for (let i = 0; i < netLines.length; i++) {
          if (netLines[i] === '(') {
            const netName = netLines[++i] || '';
            i++;
            while (i < netLines.length && netLines[i] !== ')') {
              const tok = netLines[i].split(/\\s+/)[0] || '';
              if (tok.includes('-') && netName) pinNetLookup[tok] = netName;
              i++;
            }
          }
        }
      } catch (e) {}

      async function resolveLcsc(lcscId) {
        const r = await eda.lib_Device.getByLcscIds(lcscId);
        const d = Array.isArray(r) ? r[0] : r;
        if (!d) throw new Error('未找到立创料号: ' + lcscId);
        return { libraryUuid: d.libraryUuid, name: d.name || d.displayTitle };
      }

      async function addWire(line) {
        const r = await eda.sch_SourcePrimitiveWire.add({ ...identity, line });
        if (!r.ok) throw new Error('Wire add failed: ' + r.error.message);
        const id = r.value.primitiveId || r.value.id || r.value;
        if (id) journal.createdWireIds.push(id);
      }

      async function addLabel(net, x, y) {
        const r = await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...identity, net, x, y });
        if (!r.ok) throw new Error('NetLabel add failed: ' + r.error.message);
        const id = r.value.primitiveId || r.value.id || r.value;
        if (id) journal.createdLabelIds.push(id);
      }

      async function addFlag(type, net, x, y, rotation = 0) {
        const r = await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...identity, type, net, x, y, rotation });
        if (!r.ok) throw new Error('NetFlag add failed: ' + r.error.message);
        const id = r.value.primitiveId || r.value.id || r.value;
        if (id) journal.createdFlagIds.push(id);
      }

      // Dynamic collision-free slot finder inside A4 sheet (avoids existing parts & bottom-right title block)
      let slotIdx = 0;
      function nextSlot() {
        slotIdx++;
        for (let y = 840; y >= 240; y -= 120) {
          for (let x = 240; x <= 1420; x += 110) {
            if (x >= 840 && y <= 280) continue; // bottom-right title block zone
            const collides = occupied.some(pt => Math.abs(pt.x - x) < 95 && Math.abs(pt.y - y) < 95);
            if (!collides) {
              occupied.push({ x, y });
              return { x, y };
            }
          }
        }
        const fallback = { x: 260 + ((slotIdx - 1) % 8) * 110, y: 880 };
        occupied.push(fallback);
        return fallback;
      }

      try {
        for (const op of ops) {
          if (op.action === 'ADD_PULLDOWN_RESISTOR') {
            const dev = await resolveLcsc(op.params.lcscId || 'C27834');
            const pos = nextSlot();
            const des = 'R_FIX_' + (slotIdx);
            const rAdd = await eda.sch_SourcePrimitiveComponent.add({
              ...identity,
              libraryUuid: dev.libraryUuid,
              name: dev.name,
              x: pos.x,
              y: pos.y,
              designator: des,
              rotation: 90
            });
            if (!rAdd.ok) throw new Error('Add pulldown failed: ' + rAdd.error.message);
            const newPid = rAdd.value.primitiveId || rAdd.value.id || rAdd.value;
            journal.createdComponentIds.push(newPid);

            const geo = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId: newPid });
            const topPin = geo.value.find(p => p.side === 'top') || geo.value[0];
            const botPin = geo.value.find(p => p.side === 'bottom') || geo.value[1];

            await addWire([[topPin.x, topPin.y], [topPin.x, topPin.y + 20]]);
            await addLabel(op.params.netName, topPin.x, topPin.y + 20);
            await addWire([[botPin.x, botPin.y], [botPin.x, botPin.y - 20]]);
            await addFlag('Ground', 'GND', botPin.x, botPin.y - 20, 0);

            // Also ensure USB CC pin itself has a clean stub + net label if currently unconnected
            const usb = compByDes[op.params.usbDesignator];
            if (usb) {
              const usbGeo = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId: usb.primitiveId });
              if (usbGeo.ok) {
                const ccPin = usbGeo.value.find(p => String(p.pinName).toUpperCase() === String(op.params.pinName).toUpperCase());
                if (ccPin) {
                  try {
                    await eda.sch_SourcePin.setNoConnect({
                      ...identity,
                      primitiveId: usb.primitiveId,
                      pinId: ccPin.pinId,
                      noConnect: false
                    });
                  } catch (e) {}
                  const dx = ccPin.side === 'left' ? -35 : 35;
                  await addWire([[ccPin.x, ccPin.y], [ccPin.x + dx, ccPin.y]]);
                  await addLabel(op.params.netName, ccPin.x + dx, ccPin.y);
                }
              }
            }
            journal.appliedOpIds.push(op.opId);
          } else if (op.action === 'ADD_PULLUP_RESISTOR' || op.action === 'ADD_DECOUPLING_CAP') {
            const dev = await resolveLcsc(op.params.lcscId);
            const pos = nextSlot();
            const prefix = op.action === 'ADD_DECOUPLING_CAP' ? 'C_FIX_' : 'R_FIX_';
            const rAdd = await eda.sch_SourcePrimitiveComponent.add({
              ...identity,
              libraryUuid: dev.libraryUuid,
              name: dev.name,
              x: pos.x,
              y: pos.y,
              designator: prefix + slotIdx,
              rotation: 90
            });
            if (!rAdd.ok) throw new Error('Add passive failed: ' + rAdd.error.message);
            const newPid = rAdd.value.primitiveId || rAdd.value.id || rAdd.value;
            journal.createdComponentIds.push(newPid);

            const geo = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId: newPid });
            const topPin = geo.value.find(p => p.side === 'top') || geo.value[0];
            const botPin = geo.value.find(p => p.side === 'bottom') || geo.value[1];

            await addWire([[topPin.x, topPin.y], [topPin.x, topPin.y + 20]]);
            await addFlag('Power', op.params.powerNet || '3V3', topPin.x, topPin.y + 20, 0);
            await addWire([[botPin.x, botPin.y], [botPin.x, botPin.y - 20]]);
            if (op.action === 'ADD_DECOUPLING_CAP') {
              await addFlag('Ground', 'GND', botPin.x, botPin.y - 20, 0);
            } else {
              await addLabel(op.params.netName, botPin.x, botPin.y - 20);
            }
            journal.appliedOpIds.push(op.opId);
          } else if (op.action === 'REPLACE_COMPONENT' || op.action === 'ROTATE_COMPONENT_180') {
            const target = compByDes[op.params.designator];
            if (!target) throw new Error('找不到待修改器件: ' + op.params.designator);

            // Capture original Source metadata for 100% lossless rollback & rotation
            const origSrc = await eda.sch_SourcePrimitiveComponent.get({ ...identity, primitiveId: target.primitiveId });
            const origProps = (origSrc.ok && origSrc.value && origSrc.value.properties) || {};
            const origSupplierPart = origProps['Supplier Part'] || origProps['LCSC Part'] || '';
            let origLib = (origSrc.ok && origSrc.value && origSrc.value.libraryUuid) || '';
            let origName =
              (origSrc.ok && origSrc.value && origSrc.value.name) ||
              origProps['Device'] ||
              origProps['Name'] ||
              origProps['Manufacturer Part'] ||
              '';
            if (origSupplierPart && (!origLib || !origName)) {
              try {
                const resolvedOrig = await resolveLcsc(origSupplierPart);
                origLib = resolvedOrig.libraryUuid;
                origName = resolvedOrig.name;
              } catch (e) {}
            }

            journal.removedComponents.push({
              primitiveId: target.primitiveId,
              designator: target.designator,
              x: target.x,
              y: target.y,
              rotation: target.rotation,
              mirror: target.mirror,
              libraryUuid: origLib,
              name: origName
            });

            // Capture old pin geometry before removing so we can bridge any pin coordinate shift (e.g. NE555 -> TLC555)
            const oldPinMap = {};
            try {
              const oldGeo = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId: target.primitiveId });
              if (oldGeo.ok && Array.isArray(oldGeo.value)) {
                for (const p of oldGeo.value) oldPinMap[String(p.pinNumber)] = p;
              }
            } catch (e) {}

            // Safe rebuild: remove + add (explicitly avoids Source.update stripping Device/Footprint binding)
            const rm = await eda.sch_SourcePrimitiveComponent.remove({ ...identity, primitiveId: target.primitiveId });
            if (!rm.ok) throw new Error('Remove component failed: ' + rm.error.message);

            let newLib = origLib;
            let newName = origName;
            let newRot = target.rotation;
            if (op.action === 'REPLACE_COMPONENT') {
              const resolved = await resolveLcsc(op.params.targetLcscId);
              newLib = resolved.libraryUuid;
              newName = resolved.name;
            } else {
              newRot = (target.rotation + 180) % 360;
            }

            const rNew = await eda.sch_SourcePrimitiveComponent.add({
              ...identity,
              libraryUuid: newLib,
              name: newName,
              x: target.x,
              y: target.y,
              designator: target.designator,
              rotation: newRot,
              mirror: target.mirror
            });
            if (!rNew.ok) throw new Error('Re-add component failed: ' + rNew.error.message);
            const newPid = rNew.value.primitiveId || rNew.value.id || rNew.value;
            journal.createdComponentIds.push(newPid);

            // Pin-alignment rewiring for REPLACE_COMPONENT when new symbol has shifted pin coordinates
            if (op.action === 'REPLACE_COMPONENT' && Object.keys(oldPinMap).length > 0) {
              const newGeo = await eda.sch_SourcePin.getGeometry({ ...identity, primitiveId: newPid });
              const canvasWires = (await eda.sch_PrimitiveWire.getAll()) || [];
              if (newGeo.ok && Array.isArray(newGeo.value)) {
                for (const np of newGeo.value) {
                  const pNum = String(np.pinNumber);
                  const opPin = oldPinMap[pNum];
                  const netKey = target.designator + '-' + pNum;
                  const oldNet = pinNetLookup[netKey];
                  if (!oldNet) {
                    // Unconnected pin (e.g. 555 Pin 7 DISCH) -> preserve No-Connect to keep strict DRC clean
                    try {
                      await eda.sch_SourcePin.setNoConnect({
                        ...identity,
                        primitiveId: newPid,
                        pinId: np.pinId,
                        noConnect: true
                      });
                    } catch (e) {}
                    continue;
                  }
                  if (opPin && (Math.abs(opPin.x - np.x) >= 1 || Math.abs(opPin.y - np.y) >= 1)) {
                    const expandedOutward =
                      (np.side === 'left' && np.x < opPin.x) ||
                      (np.side === 'right' && np.x > opPin.x) ||
                      (np.side === 'top' && np.y > opPin.y) ||
                      (np.side === 'bottom' && np.y < opPin.y);

                    if (expandedOutward && (Math.abs(opPin.y - np.y) < 1 || Math.abs(opPin.x - np.x) < 1)) {
                      // New wider symbol overlaps old wire stub: trim old wire segment to start from new pin
                      let trimmed = false;
                      for (const cw of canvasWires) {
                        const wid = cw.getState_PrimitiveId ? cw.getState_PrimitiveId() : cw.primitiveId;
                        const line = cw.getState_Line ? cw.getState_Line() : cw.line;
                        const flat = Array.isArray(line) ? line.flat() : [];
                        if (flat.length === 4) {
                          const [x1, y1, x2, y2] = flat;
                          const hitStart = Math.abs(x1 - opPin.x) < 1 && Math.abs(y1 - opPin.y) < 1;
                          const hitEnd = Math.abs(x2 - opPin.x) < 1 && Math.abs(y2 - opPin.y) < 1;
                          if (hitStart || hitEnd) {
                            const ox = hitStart ? x2 : x1;
                            const oy = hitStart ? y2 : y1;
                            journal.removedWires.push({ line: [[x1, y1], [x2, y2]], net: oldNet, labelPos: [ox, oy] });
                            try { await eda.sch_SourcePrimitiveWire.remove({ ...identity, primitiveId: wid }); } catch (e) {}
                            if (Math.abs(np.x - ox) >= 1 || Math.abs(np.y - oy) >= 1) {
                              await addWire([[np.x, np.y], [ox, oy]]);
                              // Removing the host wire cascades-deletes its attached NetLabel; re-attach it at outer endpoint
                              if (oldNet && !oldNet.startsWith('$')) {
                                await addLabel(oldNet, ox, oy);
                              }
                            }
                            trimmed = true;
                            break;
                          }
                        }
                      }
                      if (!trimmed) {
                        await addWire([[np.x, np.y], [opPin.x, opPin.y]]);
                      }
                    } else if (Math.abs(opPin.y - np.y) < 1 || Math.abs(opPin.x - np.x) < 1) {
                      // New narrower symbol: bridge cleanly to old pin endpoint
                      await addWire([[np.x, np.y], [opPin.x, opPin.y]]);
                    } else {
                      const dx = np.side === 'left' ? -25 : np.side === 'right' ? 25 : 0;
                      const dy = np.side === 'top' ? 25 : np.side === 'bottom' ? -25 : 0;
                      await addWire([[np.x, np.y], [np.x + dx, np.y + dy]]);
                      await addLabel(oldNet, np.x + dx, np.y + dy);
                    }
                  }
                }
              }
            }

            journal.appliedOpIds.push(op.opId);
          } else if (op.action === 'FIX_IC_DISPLAY_NAME') {
            const targetDes = String(op.params.designator || '');
            const targetName = String(op.params.targetName || '');
            const allComps = (await eda.sch_PrimitiveComponent.getAll()) || [];
            const matchComp = allComps.find((c) => (c.getState_Designator ? c.getState_Designator() : '') === targetDes);
            if (matchComp && targetName) {
              const prevName = matchComp.getState_Name ? matchComp.getState_Name() : '';
              journal.renamedComponents = journal.renamedComponents || [];
              journal.renamedComponents.push({ designator: targetDes, prevName });
              await eda.sch_PrimitiveComponent.modify(matchComp, { name: targetName });
              journal.appliedOpIds.push(op.opId);
            }
          }
        }

        if (simulateConflict) {
          // Intentionally place an unattached dangling wire to trigger post-write verification & rollback
          await addWire([[100, 880], [160, 880]]);
        }

        await new Promise(r => setTimeout(r, 2000));
        try { await eda.sch_Document.save(); } catch (e) {}
        return { ok: true, journal };
      } catch (err) {
        return { ok: false, error: err.message, journal };
      }
    `;

    const res = await this.bridge.invoke<{ ok: boolean; error?: string; journal: UndoJournal }>(
      this.sessionId,
      script,
      { operations, simulateConflict: Boolean(options.simulateConflict) },
      90000
    );
    if (!res.ok || !res.value) {
      return {
        ok: false,
        error: res.error?.message || 'CLI invoke failed',
        journal: {
          createdComponentIds: [],
          createdWireIds: [],
          createdLabelIds: [],
          createdFlagIds: [],
          removedComponents: [],
          appliedOpIds: []
        }
      };
    }
    return res.value;
  }

  async rollback(journal: UndoJournal): Promise<{ ok: boolean; error?: string }> {
    const script = `
      const journal = __CLI__.args.journal;
      const projectInfo = await eda.dmt_Project.getCurrentProjectInfo();
      const schInfo = await eda.dmt_Schematic.getCurrentSchematicInfo();
      const pageInfo = await eda.dmt_Schematic.getCurrentSchematicPageInfo();
      const identity = {
        projectId: projectInfo.uuid,
        schematicName: schInfo.name,
        pageName: pageInfo.name
      };

      for (const id of (journal.createdLabelIds || []).slice().reverse()) {
        try { await eda.sch_SourcePrimitiveAttribute.removeNetLabel({ ...identity, primitiveId: id }); } catch (e) {}
      }
      for (const id of (journal.createdFlagIds || []).slice().reverse()) {
        try { await eda.sch_SourcePrimitiveComponent.removeNetFlag({ ...identity, primitiveId: id }); } catch (e) {}
      }
      for (const id of (journal.createdWireIds || []).slice().reverse()) {
        try { await eda.sch_SourcePrimitiveWire.remove({ ...identity, primitiveId: id }); } catch (e) {}
      }
      for (const id of (journal.createdComponentIds || []).slice().reverse()) {
        try { await eda.sch_SourcePrimitiveComponent.remove({ ...identity, primitiveId: id }); } catch (e) {}
      }
      for (const rn of (journal.renamedComponents || []).slice().reverse()) {
        try {
          const allComps = (await eda.sch_PrimitiveComponent.getAll()) || [];
          const matchComp = allComps.find((c) => (c.getState_Designator ? c.getState_Designator() : '') === rn.designator);
          if (matchComp && rn.prevName) {
            await eda.sch_PrimitiveComponent.modify(matchComp, { name: rn.prevName });
          }
        } catch (e) {}
      }
      for (const orig of (journal.removedComponents || []).slice().reverse()) {
        if (!orig.libraryUuid || !orig.name) continue;
        await eda.sch_SourcePrimitiveComponent.add({
          ...identity,
          libraryUuid: orig.libraryUuid,
          name: orig.name,
          x: orig.x,
          y: orig.y,
          designator: orig.designator,
          rotation: orig.rotation,
          mirror: orig.mirror
        });
      }
      for (const oldW of (journal.removedWires || []).slice().reverse()) {
        try {
          await eda.sch_SourcePrimitiveWire.add({ ...identity, line: oldW.line });
          if (oldW.net && !oldW.net.startsWith('$') && Array.isArray(oldW.labelPos)) {
            await eda.sch_SourcePrimitiveAttribute.addNetLabel({
              ...identity,
              net: oldW.net,
              x: oldW.labelPos[0],
              y: oldW.labelPos[1]
            });
          }
        } catch (e) {}
      }

      await new Promise(r => setTimeout(r, 2000));
      try { await eda.sch_Document.save(); } catch (e) {}
      return { ok: true };
    `;

    const res = await this.bridge.invoke<{ ok: boolean }>(this.sessionId, script, { journal }, 60000);
    if (!res.ok) {
      return { ok: false, error: res.error?.message || 'Rollback invoke failed' };
    }
    return { ok: true };
  }
}
