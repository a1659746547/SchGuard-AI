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
    // Reuse existing alive user/cli session if available, avoid spawning extra windows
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
      await new Promise(r => setTimeout(r, 1200));

      step = 'createProject';
      const ts = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
      const projUuid = await eda.dmt_Project.createProject(
        'ESP32S3_AI_Voice_Pro_' + ts,
        'esp32s3-ai-voice-pro-' + ts,
        undefined,
        undefined,
        'ESP32-S3 AI Voice Assistant Schematic (8-Vendor Industrial Standard)'
      );
      await eda.dmt_Project.waitForReady(projUuid, 30000);
      await eda.dmt_Project.openProject(projUuid);
      await eda.dmt_Project.waitForReady(projUuid, 30000);

      step = 'createSchematic';
      const schUuid = await eda.dmt_Schematic.createSchematic('ESP32S3_AI_Voice_Main');
      await eda.dmt_Project.waitForReady(projUuid, 30000);

      let sch = null;
      for (let i = 0; i < 20; i++) {
        const schs = await eda.dmt_Schematic.getAllSchematicsInfo();
        const found = (schs || []).find(s => s && s.uuid === schUuid) || (schs || []).find(Boolean);
        if (found && found.page && found.page.length > 0) { sch = found; break; }
        await new Promise(r => setTimeout(r, 400));
      }
      if (!sch) throw new Error('Schematic page did not become ready');
      const page = sch.page[0];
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

      async function stubLabel(p, net, len = 40) {
        const l = snap10(len);
        const dx = p.side === 'left' ? -l : p.side === 'right' ? l : 0;
        const dy = p.side === 'top' ? l : p.side === 'bottom' ? -l : 0;
        const x2 = p.x + dx;
        const y2 = p.y + dy;
        await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[p.x, p.y], [x2, y2]] });
        await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...id, net, x: x2, y: y2 });
      }

      async function addVertTwoPin(lcscId, des, x, y, topNet, botNet, topFlag = 'Power', botFlag = 'Ground') {
        const comp = await addDev(lcscId, des, snap10(x), snap10(y), 90);
        const pTop = comp.pins.reduce((a, b) => (a.y >= b.y ? a : b));
        const pBot = comp.pins.reduce((a, b) => (a.y <= b.y ? a : b));
        await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[pTop.x, pTop.y], [pTop.x, pTop.y + 20]] });
        if (topFlag === 'Power') {
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: topNet, x: pTop.x, y: pTop.y + 20, rotation: 0 });
        } else {
          await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...id, net: topNet, x: pTop.x, y: pTop.y + 20 });
        }
        await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[pBot.x, pBot.y], [pBot.x, pBot.y - 20]] });
        if (botFlag === 'Ground') {
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Ground', net: botNet, x: pBot.x, y: pBot.y - 20, rotation: 0 });
        } else {
          await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...id, net: botNet, x: pBot.x, y: pBot.y - 20 });
        }
        return comp;
      }

      async function addLedChain(resDes, ledDes, ledLcsc, xRes, y, srcNet, srcIsPower) {
        const r = await addDev('C21190', resDes, snap10(xRes), snap10(y), 0);
        const led = await addDev(ledLcsc, ledDes, snap10(xRes) + 100, snap10(y), 180);
        const rL = r.pins.reduce((a, b) => (a.x <= b.x ? a : b));
        const rR = r.pins.reduce((a, b) => (a.x >= b.x ? a : b));
        const ledA = led.pins.find(p => String(p.pinName).toUpperCase() === 'A') || led.pins.reduce((a, b) => (a.x <= b.x ? a : b));
        const ledC = led.pins.find(p => String(p.pinName).toUpperCase() === 'C') || led.pins.reduce((a, b) => (a.x >= b.x ? a : b));

        await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[rL.x, rL.y], [rL.x - 30, rL.y]] });
        if (srcIsPower) {
          await eda.sch_SourcePrimitiveWire.add({ ...id, line: [[rL.x - 30, rL.y], [rL.x - 30, rL.y + 20]] });
          await eda.sch_SourcePrimitiveComponent.addNetFlag({ ...id, type: 'Power', net: srcNet, x: rL.x - 30, y: rL.y + 20, rotation: 0 });
        } else {
          await eda.sch_SourcePrimitiveAttribute.addNetLabel({ ...id, net: srcNet, x: rL.x - 30, y: rL.y });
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
      // ZONE 1 (Top-Left, X: 70..520, Y: 530..960): USB TYPE-C 5V & ESD
      // =====================================================================
      step = 'zone1_usbc';
      const usb1 = await addDev('C165948', 'USB1', 190, 740, 0);
      for (const p of usb1.pins) {
        const pn = String(p.pinName).toUpperCase();
        if (pn === 'VBUS') await stubLabel(p, 'VBUS_5V', 50);
        else if (pn === 'GND' || pn === 'EH') await stubLabel(p, 'GND', 30);
        else if (pn === 'CC1') await stubLabel(p, 'USB_CC1', 50);
        else if (pn === 'CC2') await stubLabel(p, 'USB_CC2', 50);
        else if (pn === 'DP1' || pn === 'DP2' || pn === 'DP' || pn === 'D+') await stubLabel(p, 'USB_DP', 50);
        else if (pn === 'DN1' || pn === 'DN2' || pn === 'DN' || pn === 'DM' || pn === 'D-') await stubLabel(p, 'USB_DN', 50);
        else await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: usb1.pid, pinId: p.pinId, noConnect: true });
      }

      await addVertTwoPin('C27834', 'R1', 330, 620, 'USB_CC1', 'GND', 'Label', 'Ground');
      await addVertTwoPin('C27834', 'R2', 400, 620, 'USB_CC2', 'GND', 'Label', 'Ground');
      await addVertTwoPin('C19702', 'C1', 470, 620, 'VBUS_5V', 'GND', 'Power', 'Ground');

      const d1 = await addDev('C2687116', 'D1', 395, 840, 0);
      for (const p of d1.pins) {
        const num = String(p.pinNumber);
        if (num === '1' || num === '6') await stubLabel(p, 'USB_DP', 30);
        else if (num === '3' || num === '4') await stubLabel(p, 'USB_DN', 30);
        else if (num === '5') await stubLabel(p, 'VBUS_5V', 30);
        else if (num === '2') await stubLabel(p, 'GND', 30);
      }

      // =====================================================================
      // ZONE 2 (Bottom-Left, X: 70..520, Y: 100..490): 5V -> 3.3V LDO & PWR LED
      // =====================================================================
      step = 'zone2_power';
      const u1 = await addDev('C2891839', 'U1', 270, 340, 0);
      for (const p of u1.pins) {
        const num = String(p.pinNumber);
        if (num === '1') await stubLabel(p, 'GND', 30);
        else if (num === '3') await stubLabel(p, 'VBUS_5V', 40);
        else if (num === '2' || num === '4') await stubLabel(p, 'VDD_3V3_SYS', 40);
      }
      await addVertTwoPin('C19702', 'C2', 130, 330, 'VBUS_5V', 'GND', 'Power', 'Ground');
      await addVertTwoPin('C45783', 'C3', 400, 330, 'VDD_3V3_SYS', 'GND', 'Power', 'Ground');
      await addVertTwoPin('C28233', 'C4', 470, 330, 'VDD_3V3_SYS', 'GND', 'Power', 'Ground');
      await addLedChain('R3', 'LED1', 'C72043', 210, 170, 'VDD_3V3_SYS', true);

      // =====================================================================
      // ZONE 3 (Top-Center, X: 550..1060, Y: 430..960): ESP32-S3-WROOM-1 CORE
      // =====================================================================
      step = 'zone3_esp32s3';
      const u2 = await addDev('C2913202', 'U2', 845, 735, 0);
      const espPinMap = {
        'GND': 'GND',
        '3V3': 'VDD_3V3_SYS',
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
        if (espPinMap[pn]) {
          await stubLabel(p, espPinMap[pn], p.side === 'bottom' ? 30 : 50);
        } else {
          await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: u2.pid, pinId: p.pinId, noConnect: true });
        }
      }

      await addVertTwoPin('C19702', 'C6', 590, 840, 'VDD_3V3_SYS', 'GND', 'Power', 'Ground');
      await addVertTwoPin('C28233', 'C7', 650, 840, 'VDD_3V3_SYS', 'GND', 'Power', 'Ground');
      await addVertTwoPin('C25804', 'R4', 590, 690, 'VDD_3V3_SYS', 'ESP_EN', 'Power', 'Label');
      await addVertTwoPin('C15849', 'C5', 650, 690, 'ESP_EN', 'GND', 'Label', 'Ground');

      async function addSwitch(des, x, y, sigNet) {
        const sw = await addDev('C21262538', des, snap10(x), snap10(y), 0);
        for (const p of sw.pins) {
          const num = String(p.pinNumber);
          if (num === '1') await stubLabel(p, sigNet, 30);
          else if (num === '3') await stubLabel(p, 'GND', 30);
          else await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: sw.pid, pinId: p.pinId, noConnect: true });
        }
      }
      await addSwitch('SW1', 640, 500, 'ESP_EN');
      await addSwitch('SW2', 990, 500, 'BOOT_KEY_N');

      // =====================================================================
      // ZONE 4 (Bottom-Center, X: 550..870, Y: 100..390): OLED I2C & AI LED
      // =====================================================================
      step = 'zone4_oled_led';
      const j1 = await addDev('C2691448', 'J1', 660, 295, 0);
      const j1Map = { '1': 'GND', '2': 'VDD_3V3_SYS', '3': 'I2C_SCL', '4': 'I2C_SDA' };
      for (const p of j1.pins) {
        await stubLabel(p, j1Map[String(p.pinNumber)], 50);
      }
      await addVertTwoPin('C23162', 'R6', 750, 300, 'VDD_3V3_SYS', 'I2C_SCL', 'Power', 'Label');
      await addVertTwoPin('C23162', 'R7', 820, 300, 'VDD_3V3_SYS', 'I2C_SDA', 'Power', 'Label');
      await addLedChain('R8', 'LED2', 'C72043', 650, 160, 'LED_AI_STAT', false);

      // =====================================================================
      // ZONE 5 (Top-Right, X: 1090..1540, Y: 700..960): I2S MEMS MIC INMP441
      // =====================================================================
      step = 'zone5_mic';
      const mk1 = await addDev('C5438445', 'MK1', 1285, 810, 0);
      for (const p of mk1.pins) {
        const pn = String(p.pinName).toUpperCase();
        if (pn === 'SCK') await stubLabel(p, 'I2S_MIC_SCK', 50);
        else if (pn === 'SD') await stubLabel(p, 'I2S_MIC_SD', 50);
        else if (pn === 'WS') await stubLabel(p, 'I2S_MIC_WS', 50);
        else if (pn === 'L/R' || pn === 'GND') await stubLabel(p, 'GND', 30);
        else if (pn === 'VDD' || pn === 'CHIPEN') await stubLabel(p, 'VDD_3V3_SYS', 40);
      }
      await addVertTwoPin('C28233', 'C8', 1480, 810, 'VDD_3V3_SYS', 'GND', 'Power', 'Ground');

      // =====================================================================
      // ZONE 6 (Mid-Right, X: 1090..1540, Y: 430..665): I2S AMP MAX98357A
      // =====================================================================
      step = 'zone6_amp';
      const u3 = await addDev('C910544', 'U3', 1305, 545, 0);
      for (const p of u3.pins) {
        const pn = String(p.pinName).toUpperCase();
        if (pn === 'DIN') await stubLabel(p, 'I2S_SPK_DIN', 40);
        else if (pn === 'BCLK') await stubLabel(p, 'I2S_SPK_BCLK', 40);
        else if (pn === 'LRCLK') await stubLabel(p, 'I2S_SPK_LRC', 40);
        else if (pn === 'GAIN_SLOT' || pn === 'GND' || pn === 'EP') await stubLabel(p, 'GND', 20);
        else if (pn === 'SD_MODE#') await stubLabel(p, 'AMP_SD_MODE_N', 40);
        else if (pn === 'VDD') await stubLabel(p, 'VDD_3V3_SYS', 40);
        else if (pn === 'OUTP') await stubLabel(p, 'SPK_OUTP', 40);
        else if (pn === 'OUTN') await stubLabel(p, 'SPK_OUTN', 40);
        else await eda.sch_SourcePin.setNoConnect({ ...id, primitiveId: u3.pid, pinId: p.pinId, noConnect: true });
      }
      await addVertTwoPin('C25803', 'R5', 1140, 590, 'VDD_3V3_SYS', 'AMP_SD_MODE_N', 'Power', 'Label');
      await addVertTwoPin('C19702', 'C9', 1120, 480, 'VDD_3V3_SYS', 'GND', 'Power', 'Ground');
      await addVertTwoPin('C28233', 'C10', 1170, 480, 'VDD_3V3_SYS', 'GND', 'Power', 'Ground');

      const spk1 = await addDev('C9900014607', 'SPK1', 1500, 505, 0);
      for (const p of spk1.pins) {
        if (String(p.pinNumber) === '1') await stubLabel(p, 'SPK_OUTP', 30);
        else await stubLabel(p, 'SPK_OUTN', 30);
      }

      // =====================================================================
      // ENTERPRISE 8-VENDOR DASHED BOXES & DESIGN NOTES (STRICTLY INSIDE A4!)
      // =====================================================================
      step = 'annotations';
      async function drawBox(minX, minY, maxX, maxY, title, color = '#1D4ED8', dashed = true) {
        const w = maxX - minX;
        const h = maxY - minY;
        // SCH_PrimitiveRectangle.create(topLeftX, topLeftY, width, height, cornerRadius, lineWidth, color, fillColor, lineType, ...)
        await eda.sch_PrimitiveRectangle.create(
          minX, maxY, w, h, 4, 1.5, color, 'none', dashed ? 1 : 0, 1, null, null
        );
        await eda.sch_PrimitiveText.create(
          minX + 8, maxY + 14, title, 0, color, 'Arial', 12, true, false, false, 3
        );
      }

      // Main Centered Banner inside A4 top margin
      await eda.sch_PrimitiveText.create(
        800, 1015,
        'ESP32-S3 AI VOICE ASSISTANT  —  SCHEMATIC REV 1.0  (8-VENDOR INDUSTRIAL STANDARD)',
        0, '#0F172A', 'Arial', 20, true, false, false, 4
      );

      await drawBox(70, 530, 520, 955, '01. USB TYPE-C 5V INPUT & ESD PROTECTION (90R DIFF)', '#0369A1', true);
      await drawBox(70, 95, 520, 485, '02. 5V -> 3.3V POWER REGULATION (1A LDO + PWR LED)', '#B45309', true);
      await drawBox(550, 430, 1060, 955, '03. ESP32-S3-WROOM-1-N16R8 AI CORE & RESET/BOOT', '#1D4ED8', true);
      await drawBox(550, 95, 870, 385, '04. OLED I2C (4.7K PU) & AI LED', '#0F766E', true);
      await drawBox(1090, 700, 1540, 955, '05. I2S MEMS DIGITAL MIC (INMP441)', '#6D28D9', true);
      await drawBox(1090, 430, 1540, 660, '06. I2S CLASS-D AMP (MAX98357A) & SPK', '#BE123C', true);

      // Zone 7: Compact Power Topology & Design Notes box neatly above the A4 title block (X: 900..1540, Y: 255..385)
      await drawBox(900, 255, 1540, 385, '07. POWER TOPOLOGY & 8-VENDOR DESIGN NOTES', '#0F172A', false);
      const notes = [
        'POWER TREE: USB-C VBUS_5V -> AMS1117-3.3 (U1, 1A) -> VDD_3V3_SYS (ESP32-S3 / MIC / AMP / OLED)',
        'TI THERMAL: LDO P = (5.0V - 3.3V) * 0.3A = 0.51W (Safe < 1W)  |  USB-C Sink: Independent 5.1k 1% Rd',
        'ESPRESSIF:  EN RC Delay R4=10k + C5=1uF (tau=10ms); Native USB IO19/20 + USBLC6-2SC6 ESD close to USB1',
        'AUDIO I2S:  INMP441 (WS=IO4, SCK=IO5, SD=IO6, L/R=GND) | MAX98357A (DIN=IO7, BCLK=IO15, LRC=IO16, 12dB)',
        'DISPLAY/UI: OLED I2C (SDA=IO1, SCL=IO2, 4.7k PU) | Wake/Boot=IO0 (BOOT_KEY_N) | AI Status LED=IO48',
        'ST/NORDIC:  USB_DP/DN 90R diff pair; SPK_OUTP/OUTN wide short trace; Unused GPIOs marked No-Connect (0 DRC)'
      ];
      let ny = 368;
      for (const line of notes) {
        await eda.sch_PrimitiveText.create(912, ny, line, 0, '#334155', 'Arial', 8.5, false, false, false, 1);
        ny -= 18;
      }

      await new Promise(r => setTimeout(r, 1500));
      try { await eda.sch_Document.save(); } catch {}
      return { projUuid, schName: sch.name, pageName: page.name };
    } catch (e) {
      throw new Error('Failed at [' + step + ']: ' + (e && e.message ? e.message : String(e)));
    }
  `;

  const buildRes = await bridge.invoke(sessionId, buildCode, {}, 120000);
  if (!buildRes.ok) throw new Error('Build schematic failed: ' + JSON.stringify(buildRes.error));
  console.log('[ESP32-S3] Built schematic:', JSON.stringify(buildRes.value));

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
    try { await eda.sch_Document.save(); } catch {}
    const drc = await eda.sch_Drc.check(true, false, true);
    const drcList = Array.isArray(drc) ? drc : [];
    const drcByRule = {};
    for (const item of drcList) {
      const k = (item.type || 'info') + ':' + (item.rule || 'unknown');
      drcByRule[k] = (drcByRule[k] || 0) + 1;
    }
    const drcErrors = drcList.filter(i => String(i.type).toLowerCase() === 'error').length;
    let base64 = '';
    const png = await eda.sch_ManufactureData.getPngFile('esp32s3_ai_voice.png', { width: 2400 });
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
