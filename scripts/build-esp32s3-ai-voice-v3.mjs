import fs from 'node:fs';
import path from 'node:path';
import { EdaBridge } from '../dist/src/eda/bridge.js';
import { parseProtel2Netlist } from '../dist/src/eda/netlist.js';
import { buildSemanticGraph } from '../dist/src/graph/semantic-graph.js';
import { runFullAuditWithStyle } from '../dist/src/rules/engine.js';

async function main() {
  const bridge = new EdaBridge();
  const client = await bridge.detectClient();
  console.log(`[ESP32-S3 V3] Detected EDA client: ${client.distribution} ${client.version || ''}`);

  const sessionsRes = await bridge.listSessions();
  const alive = (Array.isArray(sessionsRes) ? sessionsRes : sessionsRes.value || []).find((s) => s.status === 'alive');
  if (!alive) throw new Error('No alive JLCEDA Pro session found. Please keep JLCEDA Pro open.');
  const sessionId = alive.sessionId;
  console.log(`[ESP32-S3 V3] Reusing existing alive session: ${sessionId} (0 new windows, 0 new projects!)`);

  // Step 1: Place all components, NetFlags, and No-Connects in page V3_LiPo_TFT of current project
  const buildCode = `
    let step = 'init';
    try {
      let proj = await eda.dmt_Project.getCurrentProjectInfo();
      if (!proj || !proj.uuid) {
        const knownUuid = '1000d2a697d04059910a84cc340611d1';
        await eda.dmt_Project.openProject(knownUuid);
        await eda.dmt_Project.waitForReady(knownUuid, 30000);
        await new Promise(r => setTimeout(r, 1200));
        proj = await eda.dmt_Project.getCurrentProjectInfo();
      }
      let schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
      const sch = schs.find(Boolean);
      if (!sch) throw new Error('No schematic found in current project');

      let page = sch.page.find(p => p.name === 'V3_LiPo_TFT');
      if (page && sch.page.length > 1) {
        try { await eda.dmt_Schematic.deleteSchematicPage(page.uuid); } catch {}
        await eda.dmt_Project.waitForReady(proj.uuid, 20000);
        schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
      }
      const curSch = schs.find(s => s && s.uuid === sch.uuid) || schs.find(Boolean);
      const oldPages = (curSch.page || []).map(p => p.uuid);
      const newPgUuid = await eda.dmt_Schematic.createSchematicPage(curSch.uuid);
      await eda.dmt_Project.waitForReady(proj.uuid, 20000);
      try { await eda.dmt_Schematic.modifySchematicPageName(newPgUuid, 'V3_LiPo_TFT'); } catch {}
      // Remove older pages in the same project so netlist has exactly 1 clean board (no duplicate USB1/USB2!)
      for (const oldUuid of oldPages) {
        if (oldUuid !== newPgUuid) {
          try { await eda.dmt_Schematic.deleteSchematicPage(oldUuid); } catch {}
        }
      }
      await eda.dmt_Project.waitForReady(proj.uuid, 20000);
      schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
      const s2 = schs.find(s => s && s.uuid === curSch.uuid) || schs.find(Boolean);
      page = s2.page.find(p => p.uuid === newPgUuid) || s2.page[0];
      const tabId = await eda.dmt_EditorControl.openDocument(page.uuid);
      if (tabId) await eda.dmt_EditorControl.waitForDocumentReady(tabId, 20000);
      await new Promise(r => setTimeout(r, 800));
      const schFinal = ((await eda.dmt_Schematic.getAllSchematicsInfo()) || []).find(Boolean);
      const pgFinal = (schFinal && schFinal.page && schFinal.page.find(p => p.uuid === page.uuid)) || page;
      const id = { projectId: proj.uuid, schematicName: schFinal ? schFinal.name : sch.name, pageName: pgFinal.name };
      const devCache = {};
      const wireQueue = [];
      const labelQueue = [];

      function snap10(v) { return Math.round(v / 10) * 10; }
      function addWire(line) { wireQueue.push(Array.isArray(line[0]) ? line.flat() : line); }
      function queueLabel(net, x, y) { labelQueue.push({ net, x, y }); }

      async function addDev(lcscId, des, x, y, rot = 0) {
        if (!devCache[lcscId]) {
          const res = await eda.lib_Device.getByLcscIds(lcscId);
          devCache[lcscId] = Array.isArray(res) ? res[0] : res;
        }
        const d = devCache[lcscId];
        if (!d) throw new Error('Device not found for LCSC ' + lcscId);
        const r = await eda.sch_SourcePrimitiveComponent.add({
          ...id, libraryUuid: d.libraryUuid, name: d.name || d.displayTitle,
          x, y, designator: des, rotation: rot
        });
        if (!r.ok) throw new Error('Add ' + des + ' failed: ' + r.error.message);
        const pid = r.value.primitiveId || r.value.id || r.value;
        const geo = await eda.sch_SourcePin.getGeometry({ ...id, primitiveId: pid });
        return { pid, pins: geo.value };
      }

      async function stubSignal(p, net, minLen = 40) {
        const textLen = Math.ceil((net.length * 4.5) / 10) * 10;
        const l = snap10(Math.max(minLen, textLen));
        if (p.side === 'left') {
          const x2 = p.x - l;
          addWire([[p.x, p.y], [x2, p.y]]);
          queueLabel(net, x2, p.y);
        } else if (p.side === 'right') {
          const x2 = p.x + l;
          addWire([[p.x, p.y], [x2, p.y]]);
          queueLabel(net, p.x + 10, p.y);
        } else if (p.side === 'bottom') {
          const y2 = p.y - l;
          addWire([[p.x, p.y], [p.x, y2]]);
          queueLabel(net, p.x, y2 + 10);
        } else {
          const y2 = p.y + l;
          addWire([[p.x, p.y], [p.x, y2]]);
          queueLabel(net, p.x, p.y + 10);
        }
      }

      async function wirePowerPin(p, net, outLen = 20, upLen = 20) {
        const l = snap10(outLen);
        const u = snap10(upLen);
        if (p.side === 'left' || p.side === 'right') {
          const x2 = p.x + (p.side === 'left' ? -l : l);
          addWire([[p.x, p.y], [x2, p.y], [x2, p.y + u]]);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net, x: x2, y: p.y + u, rotation: 0 });
        } else {
          const y2 = p.y + u;
          addWire([[p.x, p.y], [p.x, y2]]);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net, x: p.x, y: y2, rotation: 0 });
        }
      }

      async function wireGroundPin(p, outLen = 20, downLen = 20) {
        const l = snap10(outLen);
        const d = snap10(downLen);
        if (p.side === 'left' || p.side === 'right') {
          const x2 = p.x + (p.side === 'left' ? -l : l);
          addWire([[p.x, p.y], [x2, p.y], [x2, p.y - d]]);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: x2, y: p.y - d, rotation: 0 });
        } else {
          const y2 = p.y - d;
          addWire([[p.x, p.y], [p.x, y2]]);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: p.x, y: y2, rotation: 0 });
        }
      }

      async function wireGroundSide(p, outLen = 20) {
        const l = snap10(outLen);
        const isLeft = p.side === 'left';
        const x2 = p.x + (isLeft ? -l : l);
        addWire([[p.x, p.y], [x2, p.y]]);
        await eda.sch_SourcePrimitiveComponent.addNetFlag({
          ...id, type: 'Ground', net: 'GND', x: x2, y: p.y, rotation: isLeft ? 270 : 90
        });
      }

      async function wireBusToFlag(pins, flagType, net, outLen = 20, dropLen = 20, sideOut = false) {
        if (!pins || pins.length === 0) return;
        if (pins.length === 1) {
          if (flagType === 'Power') return wirePowerPin(pins[0], net, outLen, dropLen);
          return sideOut ? wireGroundSide(pins[0], outLen) : wireGroundPin(pins[0], outLen, dropLen);
        }
        const side = pins[0].side;
        const l = snap10(outLen);
        const busX = pins[0].x + (side === 'left' ? -l : l);
        const sorted = [...pins].sort((a, b) => a.y - b.y);
        for (const p of sorted) addWire([[p.x, p.y], [busX, p.y]]);
        const minY = sorted[0].y;
        const maxY = sorted[sorted.length - 1].y;
        if (flagType === 'Power') {
          const topY = maxY + snap10(dropLen);
          addWire([[busX, minY], [busX, topY]]);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net, x: busX, y: topY, rotation: 0 });
        } else if (sideOut) {
          addWire([[busX, minY], [busX, maxY]]);
          const isLeft = side === 'left';
          const flagX = busX + (isLeft ? -10 : 10);
          addWire([[busX, minY], [flagX, minY]]);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({
            ...id, type: 'Ground', net: 'GND', x: flagX, y: minY, rotation: isLeft ? 270 : 90
          });
        } else {
          const botY = minY - snap10(dropLen);
          addWire([[busX, maxY], [busX, botY]]);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: busX, y: botY, rotation: 0 });
        }
      }

      async function addVertTwoPin(lcscId, des, x, y, topNet, botNet, topFlag = 'Power', botFlag = 'Ground') {
        const comp = await addDev(lcscId, des, snap10(x), snap10(y), 90);
        const pTop = comp.pins.reduce((a, b) => (a.y >= b.y ? a : b));
        const pBot = comp.pins.reduce((a, b) => (a.y <= b.y ? a : b));
        if (topFlag === 'Power') {
          addWire([[pTop.x, pTop.y], [pTop.x, pTop.y + 20]]);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: topNet, x: pTop.x, y: pTop.y + 20, rotation: 0 });
        } else if (topFlag === 'Label') {
          const wLen = snap10(Math.max(40, Math.ceil((topNet.length * 4.5) / 10) * 10 + 10));
          addWire([[pTop.x, pTop.y], [pTop.x, pTop.y + wLen]]);
          queueLabel(topNet, pTop.x, pTop.y + 10);
        }
        if (botFlag === 'Ground') {
          addWire([[pBot.x, pBot.y], [pBot.x, pBot.y - 20]]);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: botNet, x: pBot.x, y: pBot.y - 20, rotation: 0 });
        } else if (botFlag === 'Label') {
          const wLen = snap10(Math.max(40, Math.ceil((botNet.length * 4.5) / 10) * 10 + 10));
          addWire([[pBot.x, pBot.y], [pBot.x, pBot.y - wLen]]);
          queueLabel(botNet, pBot.x, pBot.y - wLen + 10);
        }
        return { comp, pTop, pBot };
      }

      async function addMergedCapBank(specs, powerNet, connectPin) {
        const placed = [];
        for (const sp of specs) {
          const comp = await addDev(sp.lcscId, sp.des, snap10(sp.x), snap10(sp.y), 90);
          const pTop = comp.pins.reduce((a, b) => (a.y >= b.y ? a : b));
          const pBot = comp.pins.reduce((a, b) => (a.y <= b.y ? a : b));
          placed.push({ comp, pTop, pBot });
        }
        const topBusY = connectPin ? connectPin.y : (Math.max(...placed.map(p => p.pTop.y)) + 10);
        const botBusY = Math.min(...placed.map(p => p.pBot.y)) - 10;
        const pwrX = placed[0].pTop.x;

        const topXs = new Set(placed.map(p => p.pTop.x));
        if (connectPin) topXs.add(connectPin.x);
        const sortedTopXs = Array.from(topXs).sort((a, b) => a - b);
        for (const item of placed) addWire([[item.pTop.x, item.pTop.y], [item.pTop.x, topBusY]]);
        for (let i = 0; i < sortedTopXs.length - 1; i++) addWire([[sortedTopXs[i], topBusY], [sortedTopXs[i + 1], topBusY]]);
        addWire([[pwrX, topBusY], [pwrX, topBusY + 20]]);
        await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: powerNet, x: pwrX, y: topBusY + 20, rotation: 0 });

        const sortedBotXs = Array.from(new Set(placed.map(p => p.pBot.x))).sort((a, b) => a - b);
        for (const item of placed) addWire([[item.pBot.x, item.pBot.y], [item.pBot.x, botBusY]]);
        for (let i = 0; i < sortedBotXs.length - 1; i++) addWire([[sortedBotXs[i], botBusY], [sortedBotXs[i + 1], botBusY]]);
        addWire([[pwrX, botBusY], [pwrX, botBusY - 20]]);
        await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: pwrX, y: botBusY - 20, rotation: 0 });
        return { placed, topBusY, botBusY };
      }

      async function addLedChain(resDes, ledDes, ledLcsc, xRes, y, srcNet, srcIsPower) {
        const r = await addDev('C21190', resDes, snap10(xRes), snap10(y), 0);
        const led = await addDev(ledLcsc, ledDes, snap10(xRes) + 100, snap10(y), 180);
        const rL = r.pins.reduce((a, b) => (a.x <= b.x ? a : b));
        const rR = r.pins.reduce((a, b) => (a.x >= b.x ? a : b));
        const ledA = led.pins.find(p => String(p.pinName).toUpperCase() === 'A') || led.pins.reduce((a, b) => (a.x <= b.x ? a : b));
        const ledC = led.pins.find(p => String(p.pinName).toUpperCase() === 'C') || led.pins.reduce((a, b) => (a.x >= b.x ? a : b));
        if (srcIsPower) {
          addWire([[rL.x, rL.y], [rL.x - 30, rL.y], [rL.x - 30, rL.y + 20]]);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: srcNet, x: rL.x - 30, y: rL.y + 20, rotation: 0 });
        } else {
          const wLen = snap10(Math.max(40, Math.ceil((srcNet.length * 4.5) / 10) * 10));
          addWire([[rL.x, rL.y], [rL.x - wLen, rL.y]]);
          queueLabel(srcNet, rL.x - wLen, rL.y);
        }
        addWire([[rR.x, rR.y], [ledA.x, ledA.y]]);
        addWire([[ledC.x, ledC.y], [ledC.x + 20, ledC.y], [ledC.x + 20, ledC.y - 20]]);
        await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: ledC.x + 20, y: ledC.y - 20, rotation: 0 });
      }

      // =====================================================================
      // ZONE 1 (Top-Left, X: 60..525, Y: 580..955): USB TYPE-C 5V & ESD
      // =====================================================================
      step = 'zone1_usbc';
      const usb1 = await addDev('C165948', 'USB1', 210, 770, 0);
      const usbEhPins = [];
      for (const p of usb1.pins) {
        const pn = String(p.pinName).toUpperCase();
        if (pn === 'EH') usbEhPins.push(p);
        else if (pn === 'GND') {
          if (p.y > 770) await wireGroundSide(p, 20);
          else await wireGroundPin(p, 30, 20);
        } else if (pn === 'VBUS') {
          if (p.y > 770) await wirePowerPin(p, 'VBUS_5V', 50, 30);
          else await wirePowerPin(p, 'VBUS_5V', 70, 20);
        } else if (pn === 'CC1') await stubSignal(p, 'USB_CC1', 40);
        else if (pn === 'CC2') await stubSignal(p, 'USB_CC2', 40);
        else if (pn === 'DP1' || pn === 'DP2' || pn === 'DP' || pn === 'D+') await stubSignal(p, 'USB_DP', 40);
        else if (pn === 'DN1' || pn === 'DN2' || pn === 'DN' || pn === 'DM' || pn === 'D-') await stubSignal(p, 'USB_DN', 40);
        else await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: usb1.pid, pinId: p.pinId, noConnect: true });
      }
      await wireBusToFlag(usbEhPins, 'Ground', 'GND', 10, 20, true);
      await addVertTwoPin('C27834', 'R1', 330, 640, 'USB_CC1', 'GND', 'Label', 'Ground');
      await addVertTwoPin('C27834', 'R2', 400, 640, 'USB_CC2', 'GND', 'Label', 'Ground');
      await addVertTwoPin('C19702', 'C1', 470, 640, 'VBUS_5V', 'GND', 'Power', 'Ground');

      const d1 = await addDev('C2687116', 'D1', 395, 860, 0);
      for (const p of d1.pins) {
        const num = String(p.pinNumber);
        if (num === '1' || num === '6') await stubSignal(p, 'USB_DP', 30);
        else if (num === '3' || num === '4') await stubSignal(p, 'USB_DN', 30);
        else if (num === '5') await wirePowerPin(p, 'VBUS_5V', 50, 30);
        else if (num === '2') await wireGroundPin(p, 50, 30);
      }

      // =====================================================================
      // ZONE 2A (Mid-Left, X: 60..525, Y: 375..555): TP4056 LIPO CHARGER (600mA)
      // =====================================================================
      step = 'zone2a_charger';
      const u4 = await addDev('C9900002169', 'U4', 250, 480, 0);
      const u4Map = {};
      for (const p of u4.pins) u4Map[String(p.pinName).toUpperCase()] = p;
      await wireGroundSide(u4Map['TEMP'], 20);
      await wireGroundSide(u4Map['GND'], 20);
      await addMergedCapBank([{ lcscId: 'C19702', des: 'C11', x: 150, y: 440 }], 'VBUS_5V', u4Map['VCC']);

      const rProg = await addDev('C22975', 'R9', 100, 440, 90);
      const rpTop = rProg.pins.reduce((a, b) => (a.y >= b.y ? a : b));
      const rpBot = rProg.pins.reduce((a, b) => (a.y <= b.y ? a : b));
      addWire([[u4Map['PROG'].x, u4Map['PROG'].y], [rpTop.x, u4Map['PROG'].y], [rpTop.x, rpTop.y]]);
      addWire([[rpBot.x, rpBot.y], [rpBot.x, rpBot.y - 20]]);
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: rpBot.x, y: rpBot.y - 20, rotation: 0 });

      await wireGroundSide(u4Map['EP'], 20);
      await wirePowerPin(u4Map['CE'], 'VBUS_5V', 30, 30);
      const rChg = await addDev('C21190', 'R10', 390, 520, 0);
      const ledChg = await addDev('C72043', 'LED3', 390, 480, 0);
      const rcL = rChg.pins.reduce((a, b) => (a.x <= b.x ? a : b));
      const rcR = rChg.pins.reduce((a, b) => (a.x >= b.x ? a : b));
      const lcA = ledChg.pins.find(p => String(p.pinName).toUpperCase() === 'A');
      const lcC = ledChg.pins.find(p => String(p.pinName).toUpperCase() === 'C');
      addWire([[rcL.x, rcL.y], [rcL.x - 10, rcL.y], [rcL.x - 10, rcL.y + 20]]);
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: 'VBUS_5V', x: rcL.x - 10, y: rcL.y + 20, rotation: 0 });
      addWire([[rcR.x, rcR.y], [rcR.x + 10, rcR.y], [rcR.x + 10, lcA.y], [lcA.x, lcA.y]]);
      addWire([[lcC.x, lcC.y], [lcC.x - 10, lcC.y], [lcC.x - 10, u4Map['CHRG'].y], [u4Map['CHRG'].x, u4Map['CHRG'].y]]);
      await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: u4.pid, pinId: u4Map['STDBY'].pinId, noConnect: true });

      await addMergedCapBank([{ lcscId: 'C19702', des: 'C12', x: 430, y: 430 }], 'VBAT_3V7', u4Map['BAT']);
      const bat1 = await addDev('C9900014607', 'BAT1', 500, 465, 0);
      for (const p of bat1.pins) {
        if (String(p.pinNumber) === '1') await wirePowerPin(p, 'VBAT_3V7', 20, 20);
        else await wireGroundPin(p, 20, 20);
      }

      // =====================================================================
      // ZONE 2B (Bottom-Left, X: 60..525, Y: 95..335): AUTO POWER PATH + ME6211 3V3 LDO
      // (Wide 25-unit clean gap below Zone 2A!)
      // =====================================================================
      step = 'zone2b_path_ldo';
      // D2 (1N5819WS) at y=280 & R11 (100k) at x=90 share ONE single VBUS_5V at (90, 310)!
      const d2 = await addDev('C2903903', 'D2', 140, 280, 180); // rot=180 => A left(120,280), K right(160,280)
      const d2A = d2.pins.find(p => String(p.pinName).toUpperCase() === 'A');
      const d2K = d2.pins.find(p => String(p.pinName).toUpperCase() === 'K');

      const rG = await addDev('C25803', 'R11', 90, 200, 90); // top=(90,220), bot=(90,180)
      const rgTop = rG.pins.reduce((a, b) => (a.y >= b.y ? a : b));
      const rgBot = rG.pins.reduce((a, b) => (a.y <= b.y ? a : b));
      // Shared VBUS_5V bus at x=90: feeds D2.A (y=280), Q1.G (y=210), and R11.top (y=220) with ONE single Power flag at (90,300)!
      addWire([[90, 300], [90, d2A.y]]);
      addWire([[90, d2A.y], [d2A.x, d2A.y]]);
      addWire([[90, d2A.y], [90, rgTop.y]]);
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: 'VBUS_5V', x: 90, y: 300, rotation: 0 });
      addWire([[rgBot.x, rgBot.y], [rgBot.x, rgBot.y - 20]]);
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: rgBot.x, y: rgBot.y - 20, rotation: 0 });

      // Q1 (AO3401A PMOS) at (180, 210): D=(180,230) -> VBAT_3V7 at (180,250) (cleanly 30 below D2 y=280!), S=(180,190), G=(160,210)
      const q1 = await addDev('C5122001', 'Q1', 180, 210, 0);
      const q1D = q1.pins.find(p => String(p.pinName).toUpperCase() === 'D');
      const q1S = q1.pins.find(p => String(p.pinName).toUpperCase() === 'S');
      const q1G = q1.pins.find(p => String(p.pinName).toUpperCase() === 'G');
      await wirePowerPin(q1D, 'VBAT_3V7', 0, 20);
      addWire([[q1G.x, q1G.y], [130, q1G.y], [130, rgTop.y], [rgTop.x, rgTop.y]]);
      // Merge D2 Cathode + Q1 Source -> VSYS_PWR bus at x=230!
      addWire([[d2K.x, d2K.y], [230, d2K.y]]);
      addWire([[230, d2K.y], [230, q1S.y]]);
      addWire([[q1S.x, q1S.y], [230, q1S.y]]);

      // ME6211C33M5G-N Low-Dropout 3.3V LDO at (340, 220)
      const u1 = await addDev('C82942', 'U1', 340, 220, 0);
      const u1Vin = u1.pins.find(p => String(p.pinName).toUpperCase() === 'VIN');
      const u1Vss = u1.pins.find(p => String(p.pinName).toUpperCase() === 'VSS');
      const u1Ce = u1.pins.find(p => String(p.pinName).toUpperCase() === 'CE');
      const u1Nc = u1.pins.find(p => String(p.pinName).toUpperCase() === 'NC');
      const u1Vout = u1.pins.find(p => String(p.pinName).toUpperCase() === 'VOUT');
      await wireGroundSide(u1Vss, 20);
      await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: u1.pid, pinId: u1Nc.pinId, noConnect: true });
      addWire([[230, u1Vin.y], [u1Vin.x, u1Vin.y]]);
      addWire([[230, u1Ce.y], [u1Ce.x, u1Ce.y]]);
      await addMergedCapBank([{ lcscId: 'C19702', des: 'C2', x: 230, y: 160 }], 'VSYS_PWR', { x: 230, y: u1Ce.y });
      await addMergedCapBank(
        [
          { lcscId: 'C45783', des: 'C3', x: 430, y: 200 },
          { lcscId: 'C28233', des: 'C4', x: 480, y: 200 }
        ],
        'VDD_3V3_SYS',
        u1Vout
      );
      await addLedChain('R3', 'LED1', 'C72043', 350, 125, 'VDD_3V3_SYS', true);

      // =====================================================================
      // ZONE 3 (Top-Center, X: 550..1060, Y: 430..955): ESP32-S3-WROOM-1-N16R8 CORE
      // =====================================================================
      step = 'zone3_esp32s3';
      const u2 = await addDev('C2913202', 'U2', 855, 735, 0);
      const espRightGnds = [];
      let u2VddPin = null;
      const espSignalMap = {
        'EN': 'ESP_EN',
        'IO4': 'I2S_MIC_WS',
        'IO5': 'I2S_MIC_SCK',
        'IO6': 'I2S_MIC_SD',
        'IO7': 'I2S_SPK_DIN',
        'IO15': 'I2S_SPK_BCLK',
        'IO16': 'I2S_SPK_LRC',
        'IO19': 'USB_DN',
        'IO20': 'USB_DP',
        'IO9': 'LCD_DC',
        'IO10': 'LCD_RES_N',
        'IO11': 'LCD_MOSI',
        'IO12': 'LCD_SCLK',
        'IO13': 'LCD_BLK',
        'IO14': 'LCD_CS_N',
        'IO0': 'BOOT_KEY_N',
        'IO48': 'LED_AI_STAT'
      };
      for (const p of u2.pins) {
        const pn = String(p.pinName).toUpperCase();
        if (pn === '3V3') u2VddPin = p;
        else if (pn === 'GND') {
          if (p.side === 'right') espRightGnds.push(p);
          else await wireGroundSide(p, 20);
        } else if (espSignalMap[pn]) {
          await stubSignal(p, espSignalMap[pn], p.side === 'bottom' ? 40 : 50);
        } else {
          await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: u2.pid, pinId: p.pinId, noConnect: true });
        }
      }
      await wireBusToFlag(espRightGnds, 'Ground', 'GND', 20, 20, true);

      // Merged Decoupling Bank C6 (10uF) + C7 (100nF) -> U2.3V3
      await addMergedCapBank(
        [
          { lcscId: 'C19702', des: 'C6', x: 600, y: 740 },
          { lcscId: 'C28233', des: 'C7', x: 650, y: 740 }
        ],
        'VDD_3V3_SYS',
        u2VddPin
      );

      // Complete EN RC Delay + SW1 RST
      const r4 = await addDev('C25804', 'R4', 600, 590, 90);
      const r4Top = r4.pins.reduce((a, b) => (a.y >= b.y ? a : b));
      const r4Bot = r4.pins.reduce((a, b) => (a.y <= b.y ? a : b));
      addWire([[r4Top.x, r4Top.y], [r4Top.x, r4Top.y + 20]]);
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: 'VDD_3V3_SYS', x: r4Top.x, y: r4Top.y + 20, rotation: 0 });
      const c5 = await addDev('C15849', 'C5', 600, 520, 90);
      const c5Top = c5.pins.reduce((a, b) => (a.y >= b.y ? a : b));
      const c5Bot = c5.pins.reduce((a, b) => (a.y <= b.y ? a : b));
      const enWireY = 560;
      addWire([[r4Bot.x, r4Bot.y], [r4Bot.x, enWireY]]);
      addWire([[r4Bot.x, enWireY], [c5Top.x, c5Top.y]]);
      addWire([[600, enWireY], [650, enWireY]]);
      queueLabel('ESP_EN', 610, enWireY);

      const sw1 = await addDev('C21262538', 'SW1', 680, 500, 0);
      for (const p of sw1.pins) {
        const num = String(p.pinNumber);
        if (num === '1') { addWire([[p.x, p.y], [650, p.y]]); addWire([[650, p.y], [650, enWireY]]); }
        else if (num === '3') { addWire([[p.x, p.y], [c5Bot.x, p.y]]); if (p.y !== c5Bot.y) addWire([[c5Bot.x, p.y], [c5Bot.x, c5Bot.y]]); }
        else await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: sw1.pid, pinId: p.pinId, noConnect: true });
      }
      addWire([[c5Bot.x, 490], [c5Bot.x, 470]]);
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: c5Bot.x, y: 470, rotation: 0 });

      const sw2 = await addDev('C21262538', 'SW2', 1000, 510, 0);
      for (const p of sw2.pins) {
        const num = String(p.pinNumber);
        if (num === '1') await stubSignal(p, 'BOOT_KEY_N', 50);
        else if (num === '3') await wireGroundPin(p, 20, 20);
        else await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: sw2.pid, pinId: p.pinId, noConnect: true });
      }

      // =====================================================================
      // ZONE 4 (Bottom-Center, X: 550..875, Y: 95..385): 8-PIN SPI TFT COLOR LCD (ST7789)
      // =====================================================================
      step = 'zone4_spi_tft';
      const j2 = await addDev('C492407', 'J2', 690, 265, 0);
      const tftMap = {
        '3': 'LCD_SCLK',
        '4': 'LCD_MOSI',
        '5': 'LCD_RES_N',
        '6': 'LCD_DC',
        '7': 'LCD_CS_N',
        '8': 'LCD_BLK'
      };
      for (const p of j2.pins) {
        const num = String(p.pinNumber);
        if (num === '1') await wireGroundSide(p, 20);
        else if (num === '2') await wirePowerPin(p, 'VDD_3V3_SYS', 50, 30);
        else if (tftMap[num]) await stubSignal(p, tftMap[num], 50);
      }
      await addVertTwoPin('C28233', 'C13', 790, 260, 'VDD_3V3_SYS', 'GND', 'Power', 'Ground');
      await addLedChain('R8', 'LED2', 'C72043', 660, 145, 'LED_AI_STAT', false);

      // =====================================================================
      // ZONE 5 (Top-Right, X: 1090..1545, Y: 700..955): I2S MEMS MIC INMP441
      // =====================================================================
      step = 'zone5_mic';
      const mk1 = await addDev('C5438445', 'MK1', 1285, 810, 0);
      const mkLeftGnds = [];
      const mkRightVdds = [];
      for (const p of mk1.pins) {
        const pn = String(p.pinName).toUpperCase();
        if (pn === 'SCK') await stubSignal(p, 'I2S_MIC_SCK', 50);
        else if (pn === 'SD') await stubSignal(p, 'I2S_MIC_SD', 50);
        else if (pn === 'WS') await stubSignal(p, 'I2S_MIC_WS', 50);
        else if (pn === 'L/R' || pn === 'GND') {
          if (p.side === 'left') mkLeftGnds.push(p);
          else if (String(p.pinNumber) === '9') await wireGroundSide(p, 20);
          else await wireGroundPin(p, 20, 20);
        } else if (pn === 'VDD' || pn === 'CHIPEN') mkRightVdds.push(p);
      }
      await wireBusToFlag(mkLeftGnds, 'Ground', 'GND', 20, 20, false);
      const mkSortedVdd = [...mkRightVdds].sort((a, b) => a.y - b.y);
      const mkBusX = mkSortedVdd[0].x + 50;
      for (const p of mkSortedVdd) addWire([[p.x, p.y], [mkBusX, p.y]]);
      addWire([[mkBusX, mkSortedVdd[0].y], [mkBusX, mkSortedVdd[mkSortedVdd.length - 1].y]]);
      await addMergedCapBank([{ lcscId: 'C28233', des: 'C8', x: 1470, y: 780 }], 'VDD_3V3_SYS', { x: mkBusX, y: mkSortedVdd[mkSortedVdd.length - 1].y });

      // =====================================================================
      // ZONE 6 (Mid-Right, X: 1090..1545, Y: 430..665): I2S AMP MAX98357A & SPK
      // =====================================================================
      step = 'zone6_amp';
      const u3 = await addDev('C910544', 'U3', 1325, 545, 0);
      const u3LeftVdds = [];
      const u3LeftGnds = [];
      const u3RightGnds = [];
      let u3SdModePin = null;
      for (const p of u3.pins) {
        const pn = String(p.pinName).toUpperCase();
        if (pn === 'DIN') await stubSignal(p, 'I2S_SPK_DIN', 50);
        else if (pn === 'BCLK') await stubSignal(p, 'I2S_SPK_BCLK', 60);
        else if (pn === 'LRCLK') await stubSignal(p, 'I2S_SPK_LRC', 60);
        else if (pn === 'SD_MODE#') u3SdModePin = p;
        else if (pn === 'OUTP') await stubSignal(p, 'SPK_OUTP', 40);
        else if (pn === 'OUTN') await stubSignal(p, 'SPK_OUTN', 40);
        else if (pn === 'VDD') u3LeftVdds.push(p);
        else if (pn === 'GAIN_SLOT' || pn === 'GND') {
          if (p.side === 'left') u3LeftGnds.push(p);
          else u3RightGnds.push(p);
        } else if (pn === 'EP') await wireGroundPin(p, 0, 20);
        else await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: u3.pid, pinId: p.pinId, noConnect: true });
      }
      await wireBusToFlag(u3LeftGnds, 'Ground', 'GND', 10, 20, true);
      await wireBusToFlag(u3RightGnds, 'Ground', 'GND', 80, 20, true);

      const r5 = await addDev('C25803', 'R5', 1200, 600, 90);
      const r5Top = r5.pins.reduce((a, b) => (a.y >= b.y ? a : b));
      const r5Bot = r5.pins.reduce((a, b) => (a.y <= b.y ? a : b));
      addWire([[r5Top.x, r5Top.y], [r5Top.x, r5Top.y + 20]]);
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: 'VDD_3V3_SYS', x: r5Top.x, y: r5Top.y + 20, rotation: 0 });
      addWire([[r5Bot.x, r5Bot.y], [r5Bot.x, u3SdModePin.y], [u3SdModePin.x, u3SdModePin.y]]);

      const u3SortedVdd = [...u3LeftVdds].sort((a, b) => a.y - b.y);
      const u3BusX = u3SortedVdd[0].x - 30;
      for (const p of u3SortedVdd) addWire([[p.x, p.y], [u3BusX, p.y]]);
      addWire([[u3BusX, u3SortedVdd[0].y], [u3BusX, u3SortedVdd[u3SortedVdd.length - 1].y]]);
      await addMergedCapBank(
        [
          { lcscId: 'C19702', des: 'C9', x: 1120, y: 490 },
          { lcscId: 'C28233', des: 'C10', x: 1170, y: 490 }
        ],
        'VDD_3V3_SYS',
        { x: u3BusX, y: u3SortedVdd[u3SortedVdd.length - 1].y }
      );

      const spk1 = await addDev('C9900014607', 'SPK1', 1500, 505, 0);
      for (const p of spk1.pins) {
        if (String(p.pinNumber) === '1') await stubSignal(p, 'SPK_OUTP', 40);
        else await stubSignal(p, 'SPK_OUTN', 40);
      }

      await new Promise(r => setTimeout(r, 1200));
      try { await eda.sch_Document.save(); } catch {}
      return { id, pageUuid: pgFinal.uuid, wireQueue, labelQueue };
    } catch (e) {
      throw new Error('Failed at [' + step + ']: ' + (e && e.message ? e.message : String(e)));
    }
  `;

  const buildRes = await bridge.invoke(sessionId, buildCode, {}, 120000);
  if (!buildRes.ok) throw new Error('Build V3 failed: ' + JSON.stringify(buildRes.error));
  console.log('[ESP32-S3 V3] Placed all parts on V3_LiPo_TFT');

  // Step 2a: Ensure V3_LiPo_TFT tab is active, then draw all wires via SCH_PrimitiveWire.create + attach NetLabels
  const { id: docId, pageUuid, wireQueue, labelQueue } = buildRes.value;
  const wireCode = `
    for (const flat of __CLI__.args.wireQueue) {
      if (!Array.isArray(flat) || flat.length < 4) continue;
      if (flat.length === 4 && flat[0] === flat[2] && flat[1] === flat[3]) continue;
      try { await eda.sch_PrimitiveWire.create(flat); } catch {}
    }
    try { await eda.sch_Document.save(); } catch {}
    await new Promise(r => setTimeout(r, 500));
    for (const lb of __CLI__.args.labelQueue) {
      await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...__CLI__.args.docId, net: lb.net, x: lb.x, y: lb.y });
    }
    try { await eda.sch_Document.save(); } catch {}
    return { ok: true };
  `;
  await bridge.invoke(sessionId, wireCode, { pageUuid, wireQueue, labelQueue, docId }, 90000);

  // Step 2b: Fix U2 display name + draw 7 enterprise dashed boxes & notes + export PNG
  const styleCode = `
    const comps = (await eda.sch_PrimitiveComponent.getAll()) || [];
    for (const c of comps) {
      if ((c.getState_Designator ? c.getState_Designator() : '') === 'U2') {
        await eda.sch_PrimitiveComponent.modify(c, { name: 'ESP32-S3-WROOM-1-N16R8' });
      }
    }
    async function drawBox(minX, minY, maxX, maxY, title, color, dashed) {
      await eda.sch_PrimitiveRectangle.create(minX, maxY, maxX - minX, maxY - minY, 4, 0, color, 'none', 1, dashed ? 1 : 0, null, null);
      await eda.sch_PrimitiveText.create(minX + 8, maxY + 14, title, 0, color, 'Arial', 12, true, false, false, 3);
    }
    await eda.sch_PrimitiveText.create(
      800, 1020,
      'ESP32-S3 AI VOICE ASSISTANT V3  —  LIPO CHARGER + AUTO PATH + SPI TFT COLOR LCD',
      0, '#0F172A', 'Arial', 19, true, false, false, 4
    );
    await drawBox(60, 585, 525, 955, '01. USB TYPE-C 5V INPUT & ESD PROTECTION (90R DIFF)', '#0369A1', true);
    await drawBox(60, 380, 525, 558, '02A. TP4056 LIPO CHARGER (600mA) & BATTERY', '#B45309', true);
    await drawBox(60, 95, 525, 335, '02B. AUTO POWER PATH (AO3401/1N5819) & ME6211 3V3', '#C2410C', true);
    await drawBox(550, 430, 1060, 955, '03. ESP32-S3-WROOM-1-N16R8 AI CORE & RESET/BOOT', '#1D4ED8', true);
    await drawBox(550, 95, 875, 385, '04. 2.0" SPI TFT COLOR LCD (ST7789 8P) & AI LED', '#0F766E', true);
    await drawBox(1090, 700, 1545, 955, '05. I2S MEMS DIGITAL MIC (INMP441)', '#6D28D9', true);
    await drawBox(1090, 430, 1545, 665, '06. I2S CLASS-D AMP (MAX98357A) & SPK', '#BE123C', true);
    await drawBox(900, 250, 1545, 385, '07. POWER TOPOLOGY & ENGINEERING NOTES (V3)', '#0F172A', false);
    const notes = [
      'POWER TREE: USB-C VBUS_5V -> TP4056 (I_CHG=1200V/2k=600mA) -> VBAT_3V7 -> AO3401A/1N5819 -> VSYS_PWR -> ME6211 -> VDD_3V3_SYS',
      'AUTO PATH:  USB plugged => D2 feeds VSYS & Q1 OFF (zero backfeed); Unplugged => Q1 ON (low-loss LiPo power)',
      'LOW-DROP:   ME6211C33 (Dropout <0.25V) replaces AMS1117 so 3.7V LiPo (3.0-4.2V) runs 3.3V cleanly without brownout',
      'SPI TFT:    ST7789 8P (SCLK=IO12, MOSI=IO11, RES_N=IO10, DC=IO9, CS_N=IO14, BLK=IO13) for AI face & captions',
      'AUDIO I2S:  INMP441 (WS=IO4, SCK=IO5, SD=IO6, L/R=GND) | MAX98357A (DIN=IO7, BCLK=IO15, LRC=IO16, 12dB)',
      'STANDARDS:  100mil Grid | Up-Power/Down-GND | Merged Decoupling | Sandwiched GND Cleared | Single-Project Page'
    ];
    let ny = 368;
    for (const line of notes) {
      await eda.sch_PrimitiveText.create(912, ny, line, 0, '#334155', 'Arial', 8.0, false, false, false, 1);
      ny -= 18;
    }
    await new Promise(r => setTimeout(r, 1200));
    try { await eda.sch_Document.save(); } catch {}

    const drc = await eda.sch_Drc.check(true, false, true);
    const drcList = Array.isArray(drc) ? drc : [];
    const drcByRule = {};
    for (const item of drcList) {
      const k = (item.type || 'info') + ':' + (item.rule || 'unknown');
      drcByRule[k] = (drcByRule[k] || 0) + 1;
    }
    const drcErrors = drcList.filter(i => String(i.type).toLowerCase() === 'error').length;
    const png = await eda.sch_ManufactureData.getPngFile('esp32s3_ai_voice_v3.png', { width: 2400 });
    let base64 = '';
    if (png) {
      base64 = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.readAsDataURL(png);
      });
    }
    return { drcTotal: drcList.length, drcErrors, drcByRule, base64 };
  `;
  const styleRes = await bridge.invoke(sessionId, styleCode, {}, 90000);
  if (styleRes.ok && styleRes.value) {
    console.log('[ESP32-S3 V3] Native DRC Breakdown:', JSON.stringify({
      drcTotal: styleRes.value.drcTotal,
      drcErrors: styleRes.value.drcErrors,
      drcByRule: styleRes.value.drcByRule
    }));
    if (styleRes.value.base64) {
      const pngPath = path.resolve('docs/assets/esp32s3-ai-voice-v3-lipo-tft.png');
      fs.writeFileSync(pngPath, Buffer.from(styleRes.value.base64, 'base64'));
      console.log(`[ESP32-S3 V3] Exported PNG -> ${pngPath}`);
    }
  }

  // Step 3: Run SchGuard-AI Audit on V3
  const snap = await bridge.captureSessionSnapshot(sessionId);
  const graph = buildSemanticGraph(parseProtel2Netlist(snap.protel2Netlist), snap.projectName);
  const audit = runFullAuditWithStyle(graph, `live:${snap.projectName}/V3_LiPo_TFT`);
  console.log(
    `[ESP32-S3 V3] SchGuard-AI Audit -> components=${audit.summary.componentCount}, nets=${audit.summary.netCount}, critical=${audit.summary.critical}, error=${audit.summary.error}, warning=${audit.summary.warning}, readability=${audit.summary.readabilityScore}`
  );
  if (audit.findings.length > 0) {
    console.log('[ESP32-S3 V3] Findings:', JSON.stringify(audit.findings.map(f => ({ ruleId: f.ruleId, sev: f.severity, title: f.title })), null, 2));
  }
}

main().catch((err) => {
  console.error('[ESP32-S3 V3] FATAL:', err);
  process.exit(1);
});
