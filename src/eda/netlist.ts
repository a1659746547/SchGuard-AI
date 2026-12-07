import type { ComponentCategory, NetPinRef, ParsedComponent, ParsedNet, ParsedNetlist } from '../types.js';

export function parseResistanceOhms(text: string): number | undefined {
  const s = text.trim();
  // Match forms like 5.1k, 5.1kΩ, 2.2K, 33k, 100R, 4.7M, 100Ω, 2R2, 4K7
  const rNotation = s.match(/\b(\d+)([RrKkMm])(\d+)\b/);
  if (rNotation) {
    const val = parseFloat(`${rNotation[1]}.${rNotation[3]}`);
    const unit = rNotation[2].toUpperCase();
    if (unit === 'R') return val;
    if (unit === 'K') return val * 1e3;
    if (unit === 'M') return val * 1e6;
  }

  const std = s.match(/(?:^|\b)(\d+(?:\.\d+)?)\s*([kKmM])?\s*(?:Ω|ohm|R)?(?:\b|$)/);
  if (std) {
    const num = parseFloat(std[1]);
    const prefix = (std[2] || '').toUpperCase();
    if (prefix === 'K') return num * 1e3;
    if (prefix === 'M') return num * 1e6;
    if (/(?:Ω|ohm|R)\b/i.test(s)) return num;
  }

  // Match 4-digit EIA resistor part code like 0805W8F5101T5E (510 * 10^1 = 5100)
  const eia = s.match(/(?:0402|0603|0805|1206)[A-Z0-9]{2,3}(\d{3})(\d)[A-Z]/i);
  if (eia) {
    return parseInt(eia[1], 10) * Math.pow(10, parseInt(eia[2], 10));
  }
  return undefined;
}

export function parseCapacitanceFarads(text: string): number | undefined {
  const m = text.match(/(\d+(?:\.\d+)?)\s*(pF|nF|uF|µF|μF|mF)/i);
  if (!m) return undefined;
  const val = parseFloat(m[1]);
  const u = m[2].toLowerCase();
  if (u === 'pf') return val * 1e-12;
  if (u === 'nf') return val * 1e-9;
  if (u === 'uf' || u === 'µf' || u === 'μf') return val * 1e-6;
  if (u === 'mf') return val * 1e-3;
  return undefined;
}

export function parseVoltageRatingV(text: string): number | undefined {
  // Explicit voltage like 4V, 6.3V, 10V, 16V, 25V, 50V, 100V
  const m = text.match(/\b(\d+(?:\.\d+)?)\s*V(?:DC)?\b/i);
  if (m) {
    const v = parseFloat(m[1]);
    if (v >= 1 && v <= 1000) return v;
  }
  // Samsung CL21A106KAYNNNE / Murata GRM style voltage letter heuristics if explicitly present
  if (/CL\d{2}[A-Z]\d{3}[A-Z]P/i.test(text)) return 10;
  if (/CL\d{2}[A-Z]\d{3}[A-Z]Q/i.test(text)) return 6.3;
  if (/CL\d{2}[A-Z]\d{3}[A-Z]O/i.test(text)) return 16;
  if (/CL\d{2}[A-Z]\d{3}[A-Z]A/i.test(text)) return 25;
  if (/CL\d{2}[A-Z]\d{3}[A-Z]B/i.test(text)) return 50;
  return undefined;
}

export function inferCategory(designator: string, footprint: string, partName: string, value: string): ComponentCategory {
  const des = designator.toUpperCase();
  const fp = footprint.toUpperCase();
  const combined = `${partName} ${value} ${footprint}`.toUpperCase();

  if (/TYPE-C|USB[-_]?C/.test(combined)) return 'usbc';
  if (/^F\d{4}\b|FUSE/.test(fp) || /FUSE|PPTC/.test(combined)) return 'fuse';
  if (/^LED\d*/.test(des) || /LED0\d{3}|LED[-_]/.test(fp) || /\bLED\b/.test(combined)) return 'led';
  if (/^R\d+/.test(des) || /^R0\d{3}\b/.test(fp)) return 'resistor';
  if (/^C\d+/.test(des) || /^C0\d{3}\b|CAP-/.test(fp)) return 'capacitor';
  if (/^L\d+/.test(des) || /^L0\d{3}\b|IND-/.test(fp)) return 'inductor';
  if (/^D\d+/.test(des) || /DIODE|BAV99|1N4148|SS34|BAT54/.test(combined)) return 'diode';
  if (/^Q\d+/.test(des)) {
    if (/AO340|SI230|IRF|MOS|NMOS|PMOS|BSS138|2N7002/.test(combined)) return 'mosfet';
    return 'bjt';
  }
  if (/^SW\d+|^S\d+|^K\d+/.test(des) || /SW-/.test(fp)) return 'switch';
  if (/^Y\d+|^X\d+/.test(des) || /XTAL|CRYSTAL/.test(combined)) return 'crystal';
  if (/^J\d+|^P\d+|^CN\d+|^H\d+|^USB\d*/.test(des) || /CONN-/.test(fp)) return 'connector';
  if (/^U\d+|^IC\d+/.test(des)) return 'ic';
  return 'unknown';
}

/**
 * Parses EasyEDA / JLCEDA Protel2 text netlist format:
 *   [
 *   R1
 *   R0805
 *   0805W8F5101T5E
 *   5.1kΩ
 *   ...
 *   ]
 *   (
 *   GND
 *   USB1-A1B12 TYPE-C-31-M-12-GND Passive
 *   R1-1 0805W8F5101T5E-1 Input
 *   )
 */
export function parseProtel2Netlist(raw: string): ParsedNetlist {
  const lines = raw.split(/\r?\n/).map((l) => l.trim());
  const components: ParsedComponent[] = [];
  const nets: ParsedNet[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line === '[') {
      const block: string[] = [];
      i++;
      while (i < lines.length && lines[i] !== ']') {
        block.push(lines[i]);
        i++;
      }
      // Protel2 component block:
      // [0]: Designator, [1]: Footprint, [2]: PartName / Comment, [3..]: optional value/LCSC/extra
      const designator = block[0] || '';
      const footprint = block[1] || '';
      const partName = block[2] || '';
      const value = block[3] || partName;
      if (designator) {
        const joined = block.join(' ');
        const lcscMatch = joined.match(/\b(C\d{4,})\b/);
        const category = inferCategory(designator, footprint, partName, value);
        const comp: ParsedComponent = {
          designator,
          footprint,
          partName,
          value,
          lcscId: lcscMatch ? lcscMatch[1] : undefined,
          category,
          resistanceOhms: category === 'resistor' ? parseResistanceOhms(`${value} ${partName}`) : undefined,
          capacitanceFarads: category === 'capacitor' ? parseCapacitanceFarads(`${value} ${partName}`) : undefined,
          voltageRatingV: parseVoltageRatingV(`${value} ${partName} ${joined}`),
          attributes: {}
        };
        components.push(comp);
      }
    } else if (line === '(') {
      const block: string[] = [];
      i++;
      while (i < lines.length && lines[i] !== ')') {
        if (lines[i]) block.push(lines[i]);
        i++;
      }
      if (block.length >= 1) {
        const netName = block[0];
        const pins: NetPinRef[] = [];
        for (let j = 1; j < block.length; j++) {
          const pinLine = block[j];
          // Format: <Designator>-<PinNum> <PartAndPinName> <PinType>
          const tokens = pinLine.split(/\s+/);
          if (tokens.length < 1) continue;
          const refToken = tokens[0];
          const dashIdx = refToken.indexOf('-');
          if (dashIdx <= 0) continue;
          const designator = refToken.slice(0, dashIdx);
          const pinNumber = refToken.slice(dashIdx + 1);
          const pinType = tokens.length >= 3 ? tokens[tokens.length - 1] : 'Passive';
          const mid = tokens.slice(1, tokens.length >= 3 ? -1 : undefined).join(' ');
          // Extract pin name after '-' separator; preserve '-' itself for tokens like "NCD0805R1--"
          let pinName: string;
          if (mid.endsWith('--')) {
            pinName = '-';
          } else {
            const lastDash = mid.lastIndexOf('-');
            pinName = lastDash >= 0 ? mid.slice(lastDash + 1) : mid || pinNumber;
          }
          pins.push({ designator, pinNumber, pinName, pinType });
        }
        nets.push({ name: netName, pins });
      }
    }
    i++;
  }

  return { components, nets };
}
