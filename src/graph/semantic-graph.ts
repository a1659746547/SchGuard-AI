import type {
  ParsedComponent,
  ParsedNetlist,
  PowerRail,
  SemanticGraph,
  SubcircuitSlice
} from '../types.js';

interface InferredVoltage {
  minV: number;
  nomV: number;
  maxV: number;
  kind: PowerRail['kind'];
}

function inferVoltageFromNetName(netName: string): InferredVoltage | null {
  const n = netName.toUpperCase();
  if (/^(GND|AGND|DGND|PGND|VSS|GND_.*|.*_GND)$/.test(n)) {
    return { minV: 0, nomV: 0, maxV: 0, kind: 'ground' };
  }
  if (/VBUS|USB_5V|5V_IN|\+5V|5V0|VCC_5V|5V/.test(n)) {
    return { minV: 4.75, nomV: 5.0, maxV: 5.5, kind: 'power_input' };
  }
  if (/VBAT|BAT\+|BATT|LI_?BAT|3V7/.test(n)) {
    return { minV: 3.0, nomV: 3.7, maxV: 4.2, kind: 'battery' };
  }
  if (/3V3|\+3\.3V|3\.3V|VDD_3V3|VCC_3V3/.test(n)) {
    return { minV: 3.15, nomV: 3.3, maxV: 3.45, kind: 'regulated' };
  }
  if (/1V8|\+1\.8V|1\.8V|VDD_1V8/.test(n)) {
    return { minV: 1.7, nomV: 1.8, maxV: 1.9, kind: 'regulated' };
  }
  if (/12V|\+12V/.test(n)) {
    return { minV: 11.4, nomV: 12.0, maxV: 12.6, kind: 'power_input' };
  }
  if (/20V|\+20V/.test(n)) {
    return { minV: 19.0, nomV: 20.0, maxV: 21.0, kind: 'power_input' };
  }
  if (/^(VCC|VDD|AVDD|DVDD|SYS_PWR|VSYS)$/.test(n)) {
    return { minV: -1, nomV: -1, maxV: -1, kind: 'unknown_power' };
  }
  return null;
}

export function buildSemanticGraph(netlist: ParsedNetlist, projectName?: string): SemanticGraph {
  const components: Record<string, ParsedComponent> = {};
  const nets: Record<string, (typeof netlist.nets)[number]> = {};
  const componentNets: Record<string, Record<string, string>> = {};

  for (const c of netlist.components) {
    components[c.designator] = c;
    componentNets[c.designator] = {};
  }

  for (const net of netlist.nets) {
    nets[net.name] = net;
    for (const pin of net.pins) {
      if (!componentNets[pin.designator]) {
        componentNets[pin.designator] = {};
      }
      componentNets[pin.designator][pin.pinNumber] = net.name;
    }
  }

  // Step 1: Identify ground nets and initial named power rails
  const groundNets: string[] = [];
  const railMap = new Map<string, PowerRail>();

  for (const net of netlist.nets) {
    const v = inferVoltageFromNetName(net.name);
    if (!v) continue;
    if (v.kind === 'ground') {
      groundNets.push(net.name);
      continue;
    }
    const connectedComps = Array.from(new Set(net.pins.map((p) => p.designator)));
    railMap.set(net.name, {
      netName: net.name,
      nominalVoltageV: v.nomV >= 0 ? v.nomV : null,
      minVoltageV: v.minV >= 0 ? v.minV : null,
      maxVoltageV: v.maxV >= 0 ? v.maxV : null,
      kind: v.kind,
      sourceComponents: [],
      sinkComponents: connectedComps
    });
  }

  // Step 2: Propagate voltages across switches / jumpers / fuses / 0R resistors (e.g. VBAT -> SW1 -> VCC)
  for (const comp of Object.values(components)) {
    const isPassThrough =
      comp.category === 'switch' ||
      comp.category === 'fuse' ||
      (comp.category === 'resistor' && comp.resistanceOhms !== undefined && comp.resistanceOhms <= 1);
    if (!isPassThrough) continue;

    const pinNets = Array.from(new Set(Object.values(componentNets[comp.designator] || {})));
    const knownRailName = pinNets.find((n) => {
      const r = railMap.get(n);
      return r && r.nominalVoltageV !== null;
    });
    if (!knownRailName) continue;
    const knownRail = railMap.get(knownRailName)!;

    for (const otherNet of pinNets) {
      if (otherNet === knownRailName || groundNets.includes(otherNet)) continue;
      const existing = railMap.get(otherNet);
      if (existing && existing.nominalVoltageV === null) {
        existing.nominalVoltageV = knownRail.nominalVoltageV;
        existing.minVoltageV = knownRail.minVoltageV;
        existing.maxVoltageV = knownRail.maxVoltageV;
        existing.kind = 'switched';
        existing.upstreamRail = knownRailName;
        existing.sourceComponents.push(comp.designator);
      }
    }
  }

  // Step 2b: Link multi-stage power tree edges across Chargers (TP4056/BQ24) & Regulators/LDOs (AMS1117/ME6211/TPS/MP/SY)
  for (const comp of Object.values(components)) {
    if (comp.category !== 'ic') continue;
    const text = `${comp.partName} ${comp.value}`.toUpperCase();
    const isCharger = /\b(TP4056|TP4057|BQ24|IP5306|MCP73831)/.test(text);
    const isRegulator = /\b(AMS1117|LM1117|ME6211|XC6206|RT9013|RT9193|HT7333|SY8089|MP1584|TPS54|TPS63|LM2596|XL4015|ETA3410)/.test(text);
    if (!isCharger && !isRegulator) continue;

    // Inspect pin names across nets to find input rail and output rail
    let inRailName: string | undefined;
    let outRailName: string | undefined;
    for (const net of netlist.nets) {
      if (groundNets.includes(net.name) || !railMap.has(net.name)) continue;
      for (const p of net.pins) {
        if (p.designator !== comp.designator) continue;
        const pn = p.pinName.toUpperCase();
        if (/^(VIN|IN|VCC|VBUS|PVIN|AVIN|SUPPLY)$/.test(pn)) {
          inRailName = net.name;
        } else if (/^(VOUT|OUT|BAT|VBAT|VO|SW|LX)$/.test(pn)) {
          outRailName = net.name;
        }
      }
    }

    if (inRailName && outRailName && inRailName !== outRailName) {
      const outRail = railMap.get(outRailName);
      if (outRail) {
        if (!outRail.upstreamRail) outRail.upstreamRail = inRailName;
        if (!outRail.sourceComponents.includes(comp.designator)) {
          outRail.sourceComponents.push(comp.designator);
        }
      }
    }
  }

  // Step 3: Map each component to its primary power rail voltage domain
  const componentVoltages: SemanticGraph['componentVoltages'] = {};
  for (const comp of Object.values(components)) {
    const pNets = Object.values(componentNets[comp.designator] || {});
    for (const n of pNets) {
      const rail = railMap.get(n);
      if (rail && rail.nominalVoltageV !== null && rail.minVoltageV !== null && rail.maxVoltageV !== null) {
        const existing = componentVoltages[comp.designator];
        if (!existing || rail.maxVoltageV > existing.maxV) {
          componentVoltages[comp.designator] = {
            rail: rail.netName,
            minV: rail.minVoltageV,
            nomV: rail.nominalVoltageV,
            maxV: rail.maxVoltageV
          };
        }
      }
    }
  }

  // Step 4: Partition components into functional subcircuit slices for scalable LLM context
  const buckets: Record<SubcircuitSlice['domain'], Set<string>> = {
    power_usbc: new Set(),
    charger_battery: new Set(),
    mcu_logic: new Set(),
    bus_interface: new Set(),
    driver_indicator: new Set(),
    misc: new Set()
  };

  // Pre-compute non-power nets attached to LED/BJT/MOSFET drivers so series current-limiting/gate resistors
  // are grouped with their driver module instead of the upstream power rail module.
  const driverSignalNets = new Set<string>();
  const powerAndGndNames = new Set([...railMap.keys(), ...groundNets]);
  for (const comp of Object.values(components)) {
    if (comp.category === 'led' || comp.category === 'bjt' || comp.category === 'mosfet') {
      for (const n of Object.values(componentNets[comp.designator] || {})) {
        if (!powerAndGndNames.has(n)) driverSignalNets.add(n);
      }
    }
  }

  for (const comp of Object.values(components)) {
    const text = `${comp.partName} ${comp.value} ${comp.footprint}`.toUpperCase();
    const attachedNetList = Object.values(componentNets[comp.designator] || {});
    const attachedNets = attachedNetList.join(' ').toUpperCase();
    const sharesDriverSignal = attachedNetList.some((n) => driverSignalNets.has(n));

    if (
      comp.category === 'led' ||
      comp.category === 'bjt' ||
      comp.category === 'mosfet' ||
      (comp.category === 'resistor' && sharesDriverSignal)
    ) {
      buckets.driver_indicator.add(comp.designator);
    } else if (
      /STM32|ESP32|RP2040|GD32|AIR32|ATMEGA|555/.test(text) ||
      (comp.category === 'ic' && !/LDO|AMS1117|ME6211|TP4056|TP4057|BQ24/.test(text))
    ) {
      buckets.mcu_logic.add(comp.designator);
    } else if (/TP4056|TP4057|BQ24|PH2\.0|BAT/.test(text) || /VBAT|PROG|CHRG|STDBY/.test(attachedNets)) {
      buckets.charger_battery.add(comp.designator);
    } else if (comp.category === 'usbc' || /CC1|CC2|VBUS/.test(attachedNets)) {
      buckets.power_usbc.add(comp.designator);
    } else if (/SDA|SCL|UART|TXD|RXD|MOSI|MISO|CAN/.test(attachedNets)) {
      buckets.bus_interface.add(comp.designator);
    } else {
      buckets.misc.add(comp.designator);
    }
  }

  const sliceTitles: Record<SubcircuitSlice['domain'], string> = {
    power_usbc: 'Type-C 与输入供电模块',
    charger_battery: '锂电充电与电池管理模块',
    mcu_logic: '主控 / 逻辑与定时核心模块',
    bus_interface: '通信总线与外设接口模块',
    driver_indicator: '功率驱动与指示灯模块',
    misc: '辅助无源器件模块'
  };

  const slices: SubcircuitSlice[] = [];
  for (const [domain, compSet] of Object.entries(buckets) as Array<[SubcircuitSlice['domain'], Set<string>]>) {
    if (compSet.size === 0) continue;
    const compArr = Array.from(compSet);
    const sliceNetSet = new Set<string>();
    for (const des of compArr) {
      for (const n of Object.values(componentNets[des] || {})) {
        sliceNetSet.add(n);
      }
    }
    slices.push({
      id: `slice_${domain}`,
      name: sliceTitles[domain],
      domain,
      components: compArr,
      nets: Array.from(sliceNetSet)
    });
  }

  // Step 5: Track components missing key metadata (for graceful degradation in Case 3)
  const missingParamComponents: string[] = [];
  for (const comp of Object.values(components)) {
    if (!comp.partName && !comp.value) {
      missingParamComponents.push(comp.designator);
    } else if (comp.category === 'capacitor' && comp.voltageRatingV === undefined) {
      missingParamComponents.push(comp.designator);
    }
  }

  return {
    projectName,
    components,
    nets,
    componentNets,
    powerRails: Array.from(railMap.values()),
    groundNets,
    componentVoltages,
    slices,
    missingParamComponents
  };
}
