import fs from 'node:fs';
import path from 'node:path';
import type { NetPinRef, ParsedComponent, ParsedNet, ParsedNetlist } from '../types.js';
import { inferCategory, parseCapacitanceFarads, parseResistanceOhms, parseVoltageRatingV } from './netlist.js';

interface RawComponentRec {
  id: string;
  x?: number;
  y?: number;
  attrs: Record<string, string>;
}

interface RawPinRec {
  parentId: string;
  pinNumber: string;
  pinName: string;
  pinType: string;
  x: number;
  y: number;
}

interface RawWireSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  net?: string;
}

interface RawLabelRec {
  net: string;
  x: number;
  y: number;
}

function safeUnwrapJsonString(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') {
    const t = val.trim();
    if (t.startsWith('{') && t.endsWith('}')) {
      try {
        const obj = JSON.parse(t) as Record<string, unknown>;
        return String(obj.name || obj.title || obj.displayTitle || obj.value || t);
      } catch {
        return t;
      }
    }
    return t;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    return String(obj.name || obj.title || obj.displayTitle || obj.value || '');
  }
  return String(val);
}

function collectEschFiles(targetPath: string): string[] {
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    return [targetPath];
  }
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.esch2?$/i.test(entry.name)) {
        files.push(full);
      }
    }
  };
  walk(targetPath);
  return files;
}

function coordKey(x: number, y: number): string {
  return `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`;
}

/**
 * Offline parser for JLCEDA Pro / EasyEDA Pro `.eprj3` project folders and `.esch2` record streams.
 * Reconstructs components, attached ATTR records, and coordinate-connected netlists without needing the GUI running.
 */
export function parseEprj3Offline(targetPath: string): {
  projectName: string;
  sheetFiles: string[];
  netlist: ParsedNetlist;
} {
  const abs = path.resolve(targetPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`找不到 .eprj3 工程或 .esch2 文件: ${abs}`);
  }

  let projectName = path.basename(abs).replace(/\.(eprj3|esch2?)$/i, '');
  const stat = fs.statSync(abs);
  if (stat.isDirectory()) {
    const projJson = path.join(abs, 'project.json');
    if (fs.existsSync(projJson)) {
      try {
        const meta = JSON.parse(fs.readFileSync(projJson, 'utf8')) as { friendlyName?: string; name?: string };
        projectName = meta.friendlyName || meta.name || projectName;
      } catch {
        // fallback to folder name
      }
    }
  }

  const sheetFiles = collectEschFiles(abs);
  const compMap = new Map<string, RawComponentRec>();
  const attrOrphans = new Map<string, Record<string, string>>();
  const pins: RawPinRec[] = [];
  const wires: RawWireSeg[] = [];
  const labels: RawLabelRec[] = [];

  for (const file of sheetFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const lines = content.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('{')) continue;
      let rec: Record<string, unknown>;
      try {
        rec = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }

      const type = String(rec.type || '').toUpperCase();
      const id = String(rec.id || '');

      if (type === 'COMPONENT' && id) {
        const attrs: Record<string, string> = {};
        if (rec.attrs && typeof rec.attrs === 'object') {
          for (const [k, v] of Object.entries(rec.attrs as Record<string, unknown>)) {
            attrs[k] = safeUnwrapJsonString(v);
          }
        }
        if (attrOrphans.has(id)) {
          Object.assign(attrs, attrOrphans.get(id)!);
          attrOrphans.delete(id);
        }
        compMap.set(id, {
          id,
          x: typeof rec.x === 'number' ? rec.x : undefined,
          y: typeof rec.y === 'number' ? rec.y : undefined,
          attrs
        });
      } else if (type === 'ATTR') {
        const parentId = String(rec.parentId || '');
        const key = String(rec.key || '');
        const value = safeUnwrapJsonString(rec.value);
        if (key && parentId) {
          const host = compMap.get(parentId);
          if (host) {
            host.attrs[key] = value;
          } else {
            const bucket = attrOrphans.get(parentId) || {};
            bucket[key] = value;
            attrOrphans.set(parentId, bucket);
          }
        }
        // Net label stored as ATTR with key === 'Net' and coordinates
        if (key.toLowerCase() === 'net' && value && typeof rec.x === 'number' && typeof rec.y === 'number') {
          labels.push({ net: value, x: rec.x, y: rec.y });
        }
      } else if (type === 'PIN') {
        const parentId = String(rec.parentId || '');
        if (parentId && typeof rec.x === 'number' && typeof rec.y === 'number') {
          pins.push({
            parentId,
            pinNumber: String(rec.pinNumber || rec.number || '1'),
            pinName: String(rec.pinName || rec.name || rec.pinNumber || '1'),
            pinType: String(rec.pinType || 'Passive'),
            x: rec.x,
            y: rec.y
          });
        }
      } else if (type === 'LINE' || type === 'WIRE') {
        if (
          typeof rec.startX === 'number' &&
          typeof rec.startY === 'number' &&
          typeof rec.endX === 'number' &&
          typeof rec.endY === 'number'
        ) {
          wires.push({
            x1: rec.startX,
            y1: rec.startY,
            x2: rec.endX,
            y2: rec.endY,
            net: typeof rec.net === 'string' ? rec.net : undefined
          });
        } else if (Array.isArray(rec.points) && rec.points.length >= 2) {
          const pts = rec.points as Array<[number, number]>;
          for (let i = 0; i + 1 < pts.length; i++) {
            wires.push({
              x1: pts[i][0],
              y1: pts[i][1],
              x2: pts[i + 1][0],
              y2: pts[i + 1][1],
              net: typeof rec.net === 'string' ? rec.net : undefined
            });
          }
        }
      } else if ((type === 'NET_LABEL' || type === 'NETFLAG' || type === 'NET_FLAG') && typeof rec.x === 'number' && typeof rec.y === 'number') {
        const net = String(rec.net || rec.value || rec.name || '');
        if (net) labels.push({ net, x: rec.x, y: rec.y });
      }
    }
  }

  // Convert raw components to ParsedComponent[]
  const components: ParsedComponent[] = [];
  const idToDes = new Map<string, string>();
  for (const raw of compMap.values()) {
    const a = raw.attrs;
    const designator = a['Designator'] || a['DESIGNATOR'] || '';
    if (!designator) continue;
    idToDes.set(raw.id, designator);

    const footprint = a['FootprintName'] || a['Footprint'] || a['FOOTPRINT'] || '';
    const partName = a['DeviceName'] || a['Device'] || a['Manufacturer Part'] || a['PARTTYPE'] || a['Name'] || '';
    const value = a['Value'] || a['Resistance'] || a['Capacitance'] || partName;
    const lcscId = a['Supplier Part'] || a['LCSC Part'] || undefined;
    const specText = [value, partName, a['Voltage Rating'] || '', a['DESCRIPTION'] || ''].filter(Boolean).join(' ');
    const category = inferCategory(designator, footprint, partName, specText);

    components.push({
      designator,
      footprint,
      partName,
      value,
      lcscId,
      category,
      resistanceOhms: category === 'resistor' ? parseResistanceOhms(specText) : undefined,
      capacitanceFarads: category === 'capacitor' ? parseCapacitanceFarads(specText) : undefined,
      voltageRatingV: parseVoltageRatingV(a['Voltage Rating'] || specText),
      attributes: a
    });
  }

  // Union-Find over coordinate nodes + named net nodes to reconstruct connectivity
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    let cur = k;
    while (parent.has(cur) && parent.get(cur) !== cur) cur = parent.get(cur)!;
    parent.set(k, cur);
    return cur;
  };
  const unite = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  for (const w of wires) {
    const k1 = `pt:${coordKey(w.x1, w.y1)}`;
    const k2 = `pt:${coordKey(w.x2, w.y2)}`;
    unite(k1, k2);
    if (w.net) unite(k1, `net:${w.net}`);
  }
  for (const lb of labels) {
    unite(`pt:${coordKey(lb.x, lb.y)}`, `net:${lb.net}`);
  }
  for (const p of pins) {
    find(`pt:${coordKey(p.x, p.y)}`);
  }

  // Group pins & explicit net names per connected component
  const groupNames = new Map<string, string>();
  const groupPins = new Map<string, NetPinRef[]>();

  for (const key of parent.keys()) {
    if (key.startsWith('net:')) {
      const root = find(key);
      if (!groupNames.has(root)) {
        groupNames.set(root, key.slice(4));
      }
    }
  }
  for (const p of pins) {
    const des = idToDes.get(p.parentId);
    if (!des) continue;
    const root = find(`pt:${coordKey(p.x, p.y)}`);
    const arr = groupPins.get(root) || [];
    arr.push({
      designator: des,
      pinNumber: p.pinNumber,
      pinName: p.pinName,
      pinType: p.pinType
    });
    groupPins.set(root, arr);
  }

  const nets: ParsedNet[] = [];
  let autoIdx = 1;
  for (const [root, pinList] of groupPins.entries()) {
    const explicitName = groupNames.get(root);
    // Floating single pin with no wire/label does not form a real electrical net
    if (pinList.length < 2 && !explicitName) continue;
    const name = explicitName || `$EPRJ_N${autoIdx++}`;
    nets.push({ name, pins: pinList });
  }

  return {
    projectName,
    sheetFiles,
    netlist: { components, nets }
  };
}
