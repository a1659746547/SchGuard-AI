import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { EdaBridge } from '../dist/src/eda/bridge.js';
import { parseProtel2Netlist } from '../dist/src/eda/netlist.js';
import { buildSemanticGraph } from '../dist/src/graph/semantic-graph.js';
import { runFullAuditWithStyle } from '../dist/src/rules/engine.js';

function runEdaRaw(executable, args) {
  const res = spawnSync(executable, args, { encoding: 'utf8', windowsHide: true, timeout: 45000 });
  const lines = (res.stdout || '').trim().split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].startsWith('{') && lines[i].endsWith('}')) return JSON.parse(lines[i]);
  }
  return { ok: false, error: { code: 'PARSE', message: res.stdout || res.stderr } };
}

async function main() {
  const bridge = new EdaBridge();
  const client = await bridge.detectClient();
  console.log(`[ESP32-S3] Detected EDA client: ${client.distribution} ${client.version || ''}`);

  const sessionArgIdx = process.argv.indexOf('--session');
  let sessionId = sessionArgIdx >= 0 ? process.argv[sessionArgIdx + 1] : '';
  if (!sessionId) {
    const listed = runEdaRaw(client.executable, ['session', 'list']);
    const alive = (listed.ok && Array.isArray(listed.value) ? listed.value : []).find((s) => s.status === 'alive');
    if (alive?.sessionId) {
      sessionId = alive.sessionId;
      console.log(`[ESP32-S3] Reusing existing alive session: ${sessionId}`);
    } else {
      const opened = runEdaRaw(client.executable, ['open', '--headless', 'false']);
      if (!opened.ok || !opened.value?.sessionId) {
        throw new Error('Failed to open EDA session: ' + JSON.stringify(opened));
      }
      sessionId = opened.value.sessionId;
      console.log(`[ESP32-S3] Opened new session: ${sessionId}`);
    }
  } else {
    console.log(`[ESP32-S3] Using requested session: ${sessionId}`);
  }

  // Step 1: Build schematic with Senior-EE standards:
  //  - 100% 10-unit (100mil) grid alignment
  //  - Strict Up-Power / Down-or-Side-Ground NetFlag symbols (zero text GND/Power labels)
  //  - NetLabel fully seated inside wire length (never floating off the wire end)
  //  - Direct solid-wire merging of local decoupling caps & power rails with shared Power/GND symbols
  const buildCode = `
    let step = 'init';
    try {
      for (let w = 0; w < 20; w++) {
        try {
          const allP = await eda.dmt_Project.getAllProjectsUuid();
          if (Array.isArray(allP)) break;
        } catch {}
        await new Promise(r => setTimeout(r, 700));
      }

      step = 'reuseOrCreateProject';
      const targetName = 'ESP32S3_AI_Voice_Assistant';
      let projUuid = '';
      try {
        const cur = await eda.dmt_Project.getCurrentProjectInfo();
        if (cur && (cur.friendlyName === targetName || cur.name === targetName)) {
          projUuid = cur.uuid;
        } else if (cur && cur.teamUuid) {
          const allUuids = (await eda.dmt_Project.getAllProjectsUuid(cur.teamUuid)) || [];
          for (const u of allUuids.slice(0, 50)) {
            const info = await eda.dmt_Project.getProjectInfo(u);
            if (info && info.friendlyName === targetName) {
              projUuid = u;
              break;
            }
          }
        }
      } catch {}

      if (!projUuid) {
        projUuid = await eda.dmt_Project.createProject(
          targetName,
          'esp32s3-ai-voice-assistant',
          undefined,
          undefined,
          'ESP32-S3 AI Voice Assistant Schematic (8-Vendor + Senior EE Standard)'
        );
      }
      await eda.dmt_Project.waitForReady(projUuid, 30000);
      await eda.dmt_Project.openProject(projUuid);
      await eda.dmt_Project.waitForReady(projUuid, 30000);
      await new Promise(r => setTimeout(r, 1500));

      step = 'createSchematicPage';
      const revTag = 'Rev_' + new Date().toISOString().replace(/[-:T.Z]/g, '').slice(8, 14);
      let schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
      let sch = schs.find(Boolean);
      let page = null;
      if (!sch) {
        const schUuid = await eda.dmt_Schematic.createSchematic('ESP32S3_AI_Voice_Main');
        await eda.dmt_Project.waitForReady(projUuid, 30000);
        await new Promise(r => setTimeout(r, 1000));
        for (let i = 0; i < 20; i++) {
          schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
          const found = schs.find(s => s && s.uuid === schUuid) || schs.find(Boolean);
          if (found && found.page && found.page.length > 0) { sch = found; page = found.page[0]; break; }
          await new Promise(r => setTimeout(r, 400));
        }
      } else {
        // Reuse existing project: add a clean new version page inside the SAME project (no duplicate projects!)
        const newPageUuid = await eda.dmt_Schematic.createSchematicPage(sch.uuid);
        await eda.dmt_Project.waitForReady(projUuid, 30000);
        schs = (await eda.dmt_Schematic.getAllSchematicsInfo()) || [];
        sch = schs.find(s => s && s.uuid === sch.uuid) || schs.find(Boolean);
        page = (sch && sch.page && (sch.page.find(p => p.uuid === newPageUuid) || sch.page[sch.page.length - 1])) || null;
        if (page && page.uuid) {
          try { await eda.dmt_Schematic.modifySchematicPageName(page.uuid, revTag); page.name = revTag; } catch {}
        }
      }
      if (!sch || !page) throw new Error('Schematic page did not become ready');
      const tabId = await eda.dmt_EditorControl.openDocument(page.uuid);
      if (tabId) await eda.dmt_EditorControl.waitForDocumentReady(tabId, 20000);

      const id = { projectId: projUuid, schematicName: sch.name, pageName: page.name };
      const devCache = {};

      function snap10(v) {
        return Math.round(v / 10) * 10;
      }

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

      const wireQueue = [];
      const labelQueue = [];
      async function addWire(line, _net) {
        const flat = Array.isArray(line[0]) ? line.flat() : line;
        wireQueue.push(flat);
      }
      async function queueLabel(net, x, y) {
        labelQueue.push({ net, x, y });
      }

      // Signal wire + NetLabel strictly seated INSIDE wire length (never floating off wire end!)
      async function stubSignal(p, net, minLen = 40) {
        const textLen = Math.ceil((net.length * 4.5) / 10) * 10;
        const l = snap10(Math.max(minLen, textLen));
        if (p.side === 'left') {
          const x2 = p.x - l;
          await addWire([[p.x, p.y], [x2, p.y]], net);
          await queueLabel(net, x2, p.y);
        } else if (p.side === 'right') {
          const x2 = p.x + l;
          await addWire([[p.x, p.y], [x2, p.y]], net);
          await queueLabel(net, p.x + 10, p.y);
        } else if (p.side === 'bottom') {
          const y2 = p.y - l;
          await addWire([[p.x, p.y], [p.x, y2]], net);
          await queueLabel(net, p.x, y2);
        } else {
          const y2 = p.y + l;
          await addWire([[p.x, p.y], [p.x, y2]], net);
          await queueLabel(net, p.x, p.y + 10);
        }
      }

      async function wirePowerPin(p, net, outLen = 20, upLen = 20) {
        const l = snap10(outLen);
        const u = snap10(upLen);
        if (p.side === 'left' || p.side === 'right') {
          const x2 = p.x + (p.side === 'left' ? -l : l);
          await addWire([[p.x, p.y], [x2, p.y], [x2, p.y + u]], net);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net, x: x2, y: p.y + u, rotation: 0 });
        } else {
          const y2 = p.y + u;
          await addWire([[p.x, p.y], [p.x, y2]], net);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net, x: p.x, y: y2, rotation: 0 });
        }
      }

      async function wireGroundPin(p, outLen = 20, downLen = 20) {
        const l = snap10(outLen);
        const d = snap10(downLen);
        if (p.side === 'left' || p.side === 'right') {
          const x2 = p.x + (p.side === 'left' ? -l : l);
          await addWire([[p.x, p.y], [x2, p.y], [x2, p.y - d]], 'GND');
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: x2, y: p.y - d, rotation: 0 });
        } else {
          const y2 = p.y - d;
          await addWire([[p.x, p.y], [p.x, y2]], 'GND');
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: p.x, y: y2, rotation: 0 });
        }
      }

      async function wireGroundSide(p, outLen = 20) {
        const l = snap10(outLen);
        const isLeft = p.side === 'left';
        const x2 = p.x + (isLeft ? -l : l);
        await addWire([[p.x, p.y], [x2, p.y]], 'GND');
        await eda.sch_SourcePrimitiveComponent.addNetFlag({
          ...id, type: 'Ground', net: 'GND', x: x2, y: p.y, rotation: isLeft ? 270 : 90
        });
      }

      async function wireBusToFlag(pins, flagType, net, outLen = 20, dropLen = 20, sideOut = false) {
        if (!pins || pins.length === 0) return;
        const busNet = flagType === 'Power' ? net : 'GND';
        if (pins.length === 1) {
          if (flagType === 'Power') return wirePowerPin(pins[0], net, outLen, dropLen);
          return sideOut ? wireGroundSide(pins[0], outLen) : wireGroundPin(pins[0], outLen, dropLen);
        }
        const side = pins[0].side;
        const l = snap10(outLen);
        const busX = pins[0].x + (side === 'left' ? -l : l);
        const sorted = [...pins].sort((a, b) => a.y - b.y);
        for (const p of sorted) {
          await addWire([[p.x, p.y], [busX, p.y]], busNet);
        }
        const minY = sorted[0].y;
        const maxY = sorted[sorted.length - 1].y;
        if (flagType === 'Power') {
          const topY = maxY + snap10(dropLen);
          await addWire([[busX, minY], [busX, topY]], busNet);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net, x: busX, y: topY, rotation: 0 });
        } else if (sideOut) {
          await addWire([[busX, minY], [busX, maxY]], 'GND');
          const isLeft = side === 'left';
          const flagX = busX + (isLeft ? -10 : 10);
          await addWire([[busX, minY], [flagX, minY]], 'GND');
          await eda.sch_SourcePrimitiveComponent.addNetFlag({
            ...id, type: 'Ground', net: 'GND', x: flagX, y: minY, rotation: isLeft ? 270 : 90
          });
        } else {
          const botY = minY - snap10(dropLen);
          await addWire([[busX, maxY], [busX, botY]], 'GND');
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: busX, y: botY, rotation: 0 });
        }
      }

      // Vertical 2-pin part with label seated cleanly INSIDE the vertical wire (zero floating text!)
      async function addVertTwoPin(lcscId, des, x, y, topNet, botNet, topFlag = 'Power', botFlag = 'Ground') {
        const comp = await addDev(lcscId, des, snap10(x), snap10(y), 90);
        const pTop = comp.pins.reduce((a, b) => (a.y >= b.y ? a : b));
        const pBot = comp.pins.reduce((a, b) => (a.y <= b.y ? a : b));
        if (topFlag === 'Power') {
          await addWire([[pTop.x, pTop.y], [pTop.x, pTop.y + 20]], topNet);
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: topNet, x: pTop.x, y: pTop.y + 20, rotation: 0 });
        } else if (topFlag === 'Label') {
          const wLen = snap10(Math.max(40, Math.ceil((topNet.length * 4.5) / 10) * 10 + 10));
          await addWire([[pTop.x, pTop.y], [pTop.x, pTop.y + wLen]], topNet);
          await queueLabel(topNet, pTop.x, pTop.y + 10);
        }
        if (botFlag === 'Ground') {
          await addWire([[pBot.x, pBot.y], [pBot.x, pBot.y - 20]], 'GND');
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: botNet, x: pBot.x, y: pBot.y - 20, rotation: 0 });
        } else if (botFlag === 'Label') {
          const wLen = snap10(Math.max(40, Math.ceil((botNet.length * 4.5) / 10) * 10 + 10));
          await addWire([[pBot.x, pBot.y], [pBot.x, pBot.y - wLen]], botNet);
          await queueLabel(botNet, pBot.x, pBot.y - wLen + 10);
        }
        return { comp, pTop, pBot };
      }

      // Parallel decoupling capacitor bank with explicit shared net on all segmented wires (100% connected!)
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
        for (const item of placed) {
          await addWire([[item.pTop.x, item.pTop.y], [item.pTop.x, topBusY]], powerNet);
        }
        for (let i = 0; i < sortedTopXs.length - 1; i++) {
          await addWire([[sortedTopXs[i], topBusY], [sortedTopXs[i + 1], topBusY]], powerNet);
        }
        await addWire([[pwrX, topBusY], [pwrX, topBusY + 20]], powerNet);
        await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: powerNet, x: pwrX, y: topBusY + 20, rotation: 0 });

        const sortedBotXs = Array.from(new Set(placed.map(p => p.pBot.x))).sort((a, b) => a - b);
        for (const item of placed) {
          await addWire([[item.pBot.x, item.pBot.y], [item.pBot.x, botBusY]], 'GND');
        }
        for (let i = 0; i < sortedBotXs.length - 1; i++) {
          await addWire([[sortedBotXs[i], botBusY], [sortedBotXs[i + 1], botBusY]], 'GND');
        }
        await addWire([[pwrX, botBusY], [pwrX, botBusY - 20]], 'GND');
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
          await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[rL.x, rL.y], [rL.x - 30, rL.y], [rL.x - 30, rL.y + 20]] });
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: srcNet, x: rL.x - 30, y: rL.y + 20, rotation: 0 });
        } else {
          const wLen = snap10(Math.max(40, Math.ceil((srcNet.length * 4.5) / 10) * 10));
          await addWire([[rL.x, rL.y], [rL.x - wLen, rL.y]], srcNet);
          await queueLabel(srcNet, rL.x - wLen, rL.y);
        }
        if (rR.y === ledA.y) {
          await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[rR.x, rR.y], [ledA.x, ledA.y]] });
        } else {
          const midX = snap10((rR.x + ledA.x) / 2);
          await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[rR.x, rR.y], [midX, rR.y], [midX, ledA.y], [ledA.x, ledA.y]] });
        }
        await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[ledC.x, ledC.y], [ledC.x + 20, ledC.y], [ledC.x + 20, ledC.y - 20]] });
        await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: ledC.x + 20, y: ledC.y - 20, rotation: 0 });
      }

      // =====================================================================
      // ZONE 1 (Top-Left, X: 60..525, Y: 520..955): USB TYPE-C 5V & ESD
      // =====================================================================
      step = 'zone1_usbc';
      const usb1 = await addDev('C165948', 'USB1', 210, 740, 0);
      const usbEhPins = [];
      for (const p of usb1.pins) {
        const pn = String(p.pinName).toUpperCase();
        if (pn === 'EH') {
          usbEhPins.push(p);
        } else if (pn === 'GND') {
          if (p.y > 740) await wireGroundSide(p, 20);
          else await wireGroundPin(p, 30, 20);
        } else if (pn === 'VBUS') {
          if (p.y > 740) await wirePowerPin(p, 'VBUS_5V', 50, 30);
          else await wirePowerPin(p, 'VBUS_5V', 70, 20);
        } else if (pn === 'CC1') await stubSignal(p, 'USB_CC1', 40);
        else if (pn === 'CC2') await stubSignal(p, 'USB_CC2', 40);
        else if (pn === 'DP1' || pn === 'DP2' || pn === 'DP' || pn === 'D+') await stubSignal(p, 'USB_DP', 40);
        else if (pn === 'DN1' || pn === 'DN2' || pn === 'DN' || pn === 'DM' || pn === 'D-') await stubSignal(p, 'USB_DN', 40);
        else await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: usb1.pid, pinId: p.pinId, noConnect: true });
      }
      await wireBusToFlag(usbEhPins, 'Ground', 'GND', 10, 20, true);

      // R1/R2 CC pulldowns (labels seated 100% inside 4-grid vertical wire!) + C1 VBUS filter
      await addVertTwoPin('C27834', 'R1', 330, 600, 'USB_CC1', 'GND', 'Label', 'Ground');
      await addVertTwoPin('C27834', 'R2', 400, 600, 'USB_CC2', 'GND', 'Label', 'Ground');
      await addVertTwoPin('C19702', 'C1', 470, 600, 'VBUS_5V', 'GND', 'Power', 'Ground');

      const d1 = await addDev('C2687116', 'D1', 395, 840, 0);
      for (const p of d1.pins) {
        const num = String(p.pinNumber);
        if (num === '1' || num === '6') await stubSignal(p, 'USB_DP', 30);
        else if (num === '3' || num === '4') await stubSignal(p, 'USB_DN', 30);
        else if (num === '5') await wirePowerPin(p, 'VBUS_5V', 50, 30);
        else if (num === '2') await wireGroundPin(p, 50, 30);
      }

      // =====================================================================
      // ZONE 2 (Bottom-Left, X: 60..525, Y: 95..480): 5V -> 3.3V LDO + MERGED CAPS
      // =====================================================================
      step = 'zone2_power';
      const u1 = await addDev('C2891839', 'U1', 270, 330, 0);
      const u1Pin1 = u1.pins.find(p => String(p.pinNumber) === '1'); // GND
      const u1Pin2 = u1.pins.find(p => String(p.pinNumber) === '2'); // VOUT left
      const u1Pin3 = u1.pins.find(p => String(p.pinNumber) === '3'); // VIN left
      const u1Pin4 = u1.pins.find(p => String(p.pinNumber) === '4'); // VOUT right
      await wireGroundSide(u1Pin1, 20);
      await wirePowerPin(u1Pin2, 'VDD_3V3_SYS', 40, 30);
      // Directly wire C2 (10uF) to U1.VIN (shared VBUS_5V)!
      await addMergedCapBank([{ lcscId: 'C19702', des: 'C2', x: 130, y: 290 }], 'VBUS_5V', u1Pin3);
      // Directly wire C3 (22uF) + C4 (100nF) to U1.VOUT (shared VDD_3V3_SYS + shared GND)!
      await addMergedCapBank(
        [
          { lcscId: 'C45783', des: 'C3', x: 400, y: 300 },
          { lcscId: 'C28233', des: 'C4', x: 460, y: 300 }
        ],
        'VDD_3V3_SYS',
        u1Pin4
      );
      await addLedChain('R3', 'LED1', 'C72043', 210, 165, 'VDD_3V3_SYS', true);

      // =====================================================================
      // ZONE 3 (Top-Center, X: 550..1060, Y: 430..955): ESP32-S3 + MERGED DECOUPLING & EN RC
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
        'IO1': 'I2C_SDA',
        'IO2': 'I2C_SCL',
        'IO0': 'BOOT_KEY_N',
        'IO48': 'LED_AI_STAT'
      };
      for (const p of u2.pins) {
        const pn = String(p.pinName).toUpperCase();
        if (pn === '3V3') {
          u2VddPin = p;
        } else if (pn === 'GND') {
          if (p.side === 'right') espRightGnds.push(p);
          else await wireGroundSide(p, 20);
        } else if (espSignalMap[pn]) {
          await stubSignal(p, espSignalMap[pn], p.side === 'bottom' ? 30 : 50);
        } else {
          await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: u2.pid, pinId: p.pinId, noConnect: true });
        }
      }
      await wireBusToFlag(espRightGnds, 'Ground', 'GND', 20, 20, true);

      // Exact Senior-EE pattern: C6 (10uF) + C7 (100nF) solid-wired directly into U2.3V3, 1 shared VDD_3V3_SYS + 1 shared GND!
      await addMergedCapBank(
        [
          { lcscId: 'C19702', des: 'C6', x: 600, y: 740 },
          { lcscId: 'C28233', des: 'C7', x: 650, y: 740 }
        ],
        'VDD_3V3_SYS',
        u2VddPin
      );

      // Complete solid-wired EN RC Delay + Reset Switch circuit (clear 6-grid gap below C6/C7 GND!)
      const r4 = await addDev('C25804', 'R4', 600, 590, 90);
      const r4Top = r4.pins.reduce((a, b) => (a.y >= b.y ? a : b));
      const r4Bot = r4.pins.reduce((a, b) => (a.y <= b.y ? a : b));
      await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[r4Top.x, r4Top.y], [r4Top.x, r4Top.y + 20]] });
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: 'VDD_3V3_SYS', x: r4Top.x, y: r4Top.y + 20, rotation: 0 });

      const c5 = await addDev('C15849', 'C5', 600, 520, 90);
      const c5Top = c5.pins.reduce((a, b) => (a.y >= b.y ? a : b));
      const c5Bot = c5.pins.reduce((a, b) => (a.y <= b.y ? a : b));
      const enWireY = 560; // on 10-mil grid!
      await addWire([[r4Bot.x, r4Bot.y], [r4Bot.x, enWireY]], 'ESP_EN');
      await addWire([[r4Bot.x, enWireY], [c5Top.x, c5Top.y]], 'ESP_EN');
      await addWire([[600, enWireY], [650, enWireY]], 'ESP_EN');
      await queueLabel('ESP_EN', 610, enWireY);

      const sw1 = await addDev('C21262538', 'SW1', 680, 500, 0);
      for (const p of sw1.pins) {
        const num = String(p.pinNumber);
        if (num === '1') {
          await addWire([[p.x, p.y], [650, p.y]], 'ESP_EN');
          await addWire([[650, p.y], [650, enWireY]], 'ESP_EN');
        } else if (num === '3') {
          await addWire([[p.x, p.y], [c5Bot.x, p.y]], 'GND');
          if (p.y !== c5Bot.y) {
            await addWire([[c5Bot.x, p.y], [c5Bot.x, c5Bot.y]], 'GND');
          }
        } else {
          await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: sw1.pid, pinId: p.pinId, noConnect: true });
        }
      }
      await addWire([[c5Bot.x, 490], [c5Bot.x, 470]], 'GND');
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: 'GND', x: c5Bot.x, y: 470, rotation: 0 });

      // SW2 (BOOT / AI Wake)
      const sw2 = await addDev('C21262538', 'SW2', 1000, 510, 0);
      for (const p of sw2.pins) {
        const num = String(p.pinNumber);
        if (num === '1') await stubSignal(p, 'BOOT_KEY_N', 50);
        else if (num === '3') await wireGroundPin(p, 20, 20);
        else await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: sw2.pid, pinId: p.pinId, noConnect: true });
      }

      // =====================================================================
      // ZONE 4 (Bottom-Center, X: 550..875, Y: 95..385): OLED I2C + MERGED PULLUPS & AI LED
      // =====================================================================
      step = 'zone4_oled_led';
      const j1 = await addDev('C2691448', 'J1', 660, 285, 0);
      for (const p of j1.pins) {
        const num = String(p.pinNumber);
        if (num === '1') await wireGroundSide(p, 20);
        else if (num === '2') await wirePowerPin(p, 'VDD_3V3_SYS', 50, 30);
        else if (num === '3') await stubSignal(p, 'I2C_SCL', 40);
        else if (num === '4') await stubSignal(p, 'I2C_SDA', 40);
      }
      // R6 & R7 share ONE top VDD_3V3_SYS symbol via explicit shared net!
      const r6 = await addVertTwoPin('C23162', 'R6', 750, 300, 'VDD_3V3_SYS', 'I2C_SCL', 'None', 'Label');
      const r7 = await addVertTwoPin('C23162', 'R7', 810, 300, 'VDD_3V3_SYS', 'I2C_SDA', 'None', 'Label');
      const puBusY = r6.pTop.y + 10;
      await addWire([[r6.pTop.x, r6.pTop.y], [r6.pTop.x, puBusY]], 'VDD_3V3_SYS');
      await addWire([[r6.pTop.x, puBusY], [r7.pTop.x, puBusY]], 'VDD_3V3_SYS');
      await addWire([[r7.pTop.x, puBusY], [r7.pTop.x, r7.pTop.y]], 'VDD_3V3_SYS');
      await addWire([[r6.pTop.x, puBusY], [r6.pTop.x, puBusY + 20]], 'VDD_3V3_SYS');
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: 'VDD_3V3_SYS', x: r6.pTop.x, y: puBusY + 20, rotation: 0 });

      await addLedChain('R8', 'LED2', 'C72043', 660, 155, 'LED_AI_STAT', false);

      // =====================================================================
      // ZONE 5 (Top-Right, X: 1090..1545, Y: 700..955): I2S MEMS MIC + DIRECT DECOUPLING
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
        } else if (pn === 'VDD' || pn === 'CHIPEN') {
          mkRightVdds.push(p);
        }
      }
      await wireBusToFlag(mkLeftGnds, 'Ground', 'GND', 20, 20, false);
      // Merge MK1 VDD + CHIPEN and wire directly into C8 (100nF) with explicit VDD_3V3_SYS net!
      const mkSortedVdd = [...mkRightVdds].sort((a, b) => a.y - b.y);
      const mkBusX = mkSortedVdd[0].x + 50;
      for (const p of mkSortedVdd) {
        await addWire([[p.x, p.y], [mkBusX, p.y]], 'VDD_3V3_SYS');
      }
      await addWire([[mkBusX, mkSortedVdd[0].y], [mkBusX, mkSortedVdd[mkSortedVdd.length - 1].y]], 'VDD_3V3_SYS');
      const mkVddAnchor = { x: mkBusX, y: mkSortedVdd[mkSortedVdd.length - 1].y };
      await addMergedCapBank([{ lcscId: 'C28233', des: 'C8', x: 1470, y: 780 }], 'VDD_3V3_SYS', mkVddAnchor);

      // =====================================================================
      // ZONE 6 (Mid-Right, X: 1090..1545, Y: 430..665): I2S AMP + MERGED CAPS & DIRECT R5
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
          else u3RightGnds.push(p); // Sandwiched GND pins -> extend past all right-side signal labels & merge cleanly!
        } else if (pn === 'EP') {
          await wireGroundPin(p, 0, 20);
        } else {
          await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: u3.pid, pinId: p.pinId, noConnect: true });
        }
      }
      await wireBusToFlag(u3LeftGnds, 'Ground', 'GND', 10, 20, true);
      // Right-side sandwiched GND pins (Pin 15 & Pin 11): pull out 80 units (clearing 60-unit BCLK/LRC labels!) and merge into ONE clean Ground symbol
      await wireBusToFlag(u3RightGnds, 'Ground', 'GND', 80, 20, true);

      // Direct R5 (100k) pull-up wired straight into U3.SD_MODE# (cleanly spaced away from C9/C10!)
      const r5 = await addDev('C25803', 'R5', 1200, 600, 90);
      const r5Top = r5.pins.reduce((a, b) => (a.y >= b.y ? a : b));
      const r5Bot = r5.pins.reduce((a, b) => (a.y <= b.y ? a : b));
      await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[r5Top.x, r5Top.y], [r5Top.x, r5Top.y + 20]] });
      await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: 'VDD_3V3_SYS', x: r5Top.x, y: r5Top.y + 20, rotation: 0 });
      await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[r5Bot.x, r5Bot.y], [r5Bot.x, u3SdModePin.y], [u3SdModePin.x, u3SdModePin.y]] });

      // Merge U3 VDD (Pin 7 & 8) and wire directly into C9 (10uF) + C10 (100nF) with explicit VDD_3V3_SYS net!
      const u3SortedVdd = [...u3LeftVdds].sort((a, b) => a.y - b.y);
      const u3BusX = u3SortedVdd[0].x - 30;
      for (const p of u3SortedVdd) {
        await addWire([[p.x, p.y], [u3BusX, p.y]], 'VDD_3V3_SYS');
      }
      await addWire([[u3BusX, u3SortedVdd[0].y], [u3BusX, u3SortedVdd[u3SortedVdd.length - 1].y]], 'VDD_3V3_SYS');
      const u3VddAnchor = { x: u3BusX, y: u3SortedVdd[u3SortedVdd.length - 1].y };
      await addMergedCapBank(
        [
          { lcscId: 'C19702', des: 'C9', x: 1120, y: 490 },
          { lcscId: 'C28233', des: 'C10', x: 1170, y: 490 }
        ],
        'VDD_3V3_SYS',
        u3VddAnchor
      );

      const spk1 = await addDev('C9900014607', 'SPK1', 1500, 505, 0);
      for (const p of spk1.pins) {
        if (String(p.pinNumber) === '1') await stubSignal(p, 'SPK_OUTP', 40);
        else await stubSignal(p, 'SPK_OUTN', 40);
      }

      await new Promise(r => setTimeout(r, 1200));
      try { await eda.sch_Document.save(); } catch {}
      return { id, projUuid, schName: sch.name, pageName: page.name, wireQueue, labelQueue };
    } catch (e) {
      throw new Error('Failed at [' + step + ']: ' + (e && e.message ? e.message : String(e)));
    }
  `;

  const buildRes = await bridge.invoke(sessionId, buildCode, {}, 120000);
  if (!buildRes.ok) throw new Error('Build schematic failed: ' + JSON.stringify(buildRes.error));
  console.log('[ESP32-S3] Built schematic:', JSON.stringify({ projUuid: buildRes.value.projUuid, schName: buildRes.value.schName }));

  // Step 2: Draw all wires via native SCH_PrimitiveWire.create (clean T-junction dots, zero redundant net text),
  // attach all signal NetLabels cleanly on the wires, fix U2 display name, & overlay 8-vendor annotations
  const wireQueue = buildRes.value?.wireQueue || [];
  const labelQueue = buildRes.value?.labelQueue || [];
  const docId = buildRes.value?.id;
  const annotateCode = `
    const wires = __CLI__.args.wireQueue || [];
    const labels = __CLI__.args.labelQueue || [];
    const docId = __CLI__.args.docId;
    for (const flat of wires) {
      await eda.sch_PrimitiveWire.create(flat);
    }
    try { await eda.sch_Document.save(); } catch {}
    await new Promise(r => setTimeout(r, 500));
    for (const lb of labels) {
      await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...docId, net: lb.net, x: lb.x, y: lb.y });
    }

    // Fix IC/Module display name so schematic shows real part number instead of '2.4GHz'
    try {
      const comps = (await eda.sch_PrimitiveComponent.getAll()) || [];
      for (const c of comps) {
        const des = c.getState_Designator ? c.getState_Designator() : '';
        if (des === 'U2') {
          await eda.sch_PrimitiveComponent.modify(c, { name: 'ESP32-S3-WROOM-1-N16R8' });
        }
      }
    } catch (e) {}

    async function drawBox(minX, minY, maxX, maxY, title, color, dashed) {
      const w = maxX - minX;
      const h = maxY - minY;
      await eda.sch_PrimitiveRectangle.create(minX, maxY, w, h, 4, 0, color, 'none', 1, dashed ? 1 : 0, null, null);
      await eda.sch_PrimitiveText.create(minX + 8, maxY + 14, title, 0, color, 'Arial', 12, true, false, false, 3);
    }
    await eda.sch_PrimitiveText.create(
      800, 1020,
      'ESP32-S3 AI VOICE ASSISTANT  —  SCHEMATIC REV 2.0  (8-VENDOR + SENIOR EE STANDARD)',
      0, '#0F172A', 'Arial', 20, true, false, false, 4
    );
    await drawBox(60, 520, 525, 955, '01. USB TYPE-C 5V INPUT & ESD PROTECTION (90R DIFF)', '#0369A1', true);
    await drawBox(60, 95, 525, 480, '02. 5V -> 3.3V POWER REGULATION (1A LDO + MERGED CAPS)', '#B45309', true);
    await drawBox(550, 430, 1060, 955, '03. ESP32-S3-WROOM-1-N16R8 AI CORE & RESET/BOOT', '#1D4ED8', true);
    await drawBox(550, 95, 875, 385, '04. OLED I2C (4.7K PU) & AI LED', '#0F766E', true);
    await drawBox(1090, 700, 1545, 955, '05. I2S MEMS DIGITAL MIC (INMP441)', '#6D28D9', true);
    await drawBox(1090, 430, 1545, 665, '06. I2S CLASS-D AMP (MAX98357A) & SPK', '#BE123C', true);
    await drawBox(900, 250, 1545, 385, '07. POWER TOPOLOGY & ENGINEERING NOTES', '#0F172A', false);
    const notes = [
      'POWER TREE: USB-C VBUS_5V -> AMS1117-3.3 (U1, 1A) -> VDD_3V3_SYS (ESP32-S3 / MIC / AMP / OLED)',
      'TI THERMAL: LDO P = (5.0V - 3.3V) * 0.3A = 0.51W (Safe < 1W)  |  USB-C Sink: Independent 5.1k 1% Rd',
      'ESPRESSIF:  EN RC Delay R4=10k + C5=1uF (tau=10ms); Native USB IO19/20 + USBLC6-2SC6 ESD close to USB1',
      'AUDIO I2S:  INMP441 (WS=IO4, SCK=IO5, SD=IO6, L/R=GND) | MAX98357A (DIN=IO7, BCLK=IO15, LRC=IO16, 12dB)',
      'DISPLAY/UI: OLED I2C (SDA=IO1, SCL=IO2, 4.7k PU) | Wake/Boot=IO0 (BOOT_KEY_N) | AI Status LED=IO48',
      'SENIOR EE:  100mil Grid | Up-Power/Down-GND Symbols | Local Decoupling Hard-Wired | NetLabel Seated on Wire'
    ];
    let ny = 368;
    for (const line of notes) {
      await eda.sch_PrimitiveText.create(912, ny, line, 0, '#334155', 'Arial', 8.5, false, false, false, 1);
      ny -= 18;
    }
    await new Promise(r => setTimeout(r, 1200));
    try { await eda.sch_Document.save(); } catch {}
    return { ok: true };
  `;
  await bridge.invoke(sessionId, annotateCode, { wireQueue, labelQueue, docId }, 90000);

  // Step 3: Audit + Native DRC + Export PNG
  const snap = await bridge.captureSessionSnapshot(sessionId);
  const parsed = parseProtel2Netlist(snap.protel2Netlist);
  const graph = buildSemanticGraph(parsed, snap.projectName);
  const audit = runFullAuditWithStyle(graph, `live:${snap.projectName}`);

  console.log(
    `[ESP32-S3] Audit Summary -> components=${audit.summary.componentCount}, nets=${audit.summary.netCount}, nativeDrc=${snap.nativeDrcCount}, critical=${audit.summary.critical}, error=${audit.summary.error}, warning=${audit.summary.warning}, readability=${audit.summary.readabilityScore}`
  );

  const outDir = path.resolve('docs/assets');
  fs.mkdirSync(outDir, { recursive: true });
  const pngPath = path.join(outDir, 'esp32s3-ai-voice-schematic.png');
  const exportCode = `
    const drc = await eda.sch_Drc.check(true, false, true);
    const drcList = Array.isArray(drc) ? drc : [];
    const drcByRule = {};
    for (const item of drcList) {
      const k = (item.type || 'info') + ':' + (item.rule || 'unknown');
      drcByRule[k] = (drcByRule[k] || 0) + 1;
    }
    const drcErrors = drcList.filter(i => String(i.type).toLowerCase() === 'error').length;
    let base64 = '';
    const png = await eda.sch_ManufactureData.getPngFile('esp32s3_ai_voice_v2.png', { width: 2400 });
    if (png) {
      base64 = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.readAsDataURL(png);
      });
    }
    return { drcTotal: drcList.length, drcErrors, drcByRule, base64 };
  `;
  const expRes = await bridge.invoke(sessionId, exportCode, {}, 60000);
  if (expRes.ok && expRes.value) {
    console.log('[ESP32-S3] Native DRC Breakdown:', JSON.stringify({
      drcTotal: expRes.value.drcTotal,
      drcErrors: expRes.value.drcErrors,
      drcByRule: expRes.value.drcByRule
    }));
    if (expRes.value.base64) {
      fs.writeFileSync(pngPath, Buffer.from(expRes.value.base64, 'base64'));
      console.log(`[ESP32-S3] Exported PNG -> ${pngPath}`);
    }
  }
}

main().catch((err) => {
  console.error('[ESP32-S3] FATAL:', err);
  process.exit(1);
});
