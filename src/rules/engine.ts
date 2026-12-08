import type { AuditReport, ParsedComponent, ReviewFinding, SemanticGraph } from '../types.js';
import { runEnterpriseStyleAudit } from './style-audit.js';

interface IcVoltageSpec {
  pattern: RegExp;
  label: string;
  minV: number;
  maxV: number;
  replacementHint?: string;
}

const IC_VOLTAGE_SPECS: IcVoltageSpec[] = [
  {
    pattern: /\b(NE555|NA555|SA555|SE555|LM555)/i,
    label: 'NE555/LM555 双极型定时器',
    minV: 4.5,
    maxV: 16.0,
    replacementHint: '单节锂电 (3.0~4.2V) 场景请替换为 2V~15V CMOS 版本（如 TLC555QDRG4 / ICM7555）'
  },
  {
    pattern: /\b(TLC555|LMC555|ICM7555)/i,
    label: 'TLC555/ICM7555 CMOS 定时器',
    minV: 2.0,
    maxV: 15.0
  },
  {
    pattern: /\bTP4056/i,
    label: 'TP4056 锂电线性充电芯片',
    minV: 4.0,
    maxV: 8.0
  },
  {
    pattern: /\bSTM32F103/i,
    label: 'STM32F103 MCU',
    minV: 2.0,
    maxV: 3.6,
    replacementHint: '请通过 3.3V LDO/DC-DC 供电，切勿直接接入 5V 电源轨'
  },
  {
    pattern: /\bAMS1117[-_]?3\.?3/i,
    label: 'AMS1117-3.3 线性稳压器 (压差 1.1~1.3V)',
    minV: 4.5,
    maxV: 15.0,
    replacementHint: '单节锂电 (3.0~4.2V) 降 3.3V 请替换为低压差 LDO（如 ME6211C33 / RT9013-33，压差 <0.25V）'
  },
  {
    pattern: /\bESP32/i,
    label: 'ESP32 SoC',
    minV: 3.0,
    maxV: 3.6,
    replacementHint: '请使用 3.3V ≥500mA 稳压电源供电'
  }
];

function isGroundNet(graph: SemanticGraph, netName?: string): boolean {
  if (!netName) return false;
  return graph.groundNets.includes(netName);
}

function getRailByName(graph: SemanticGraph, netName?: string) {
  if (!netName) return undefined;
  return graph.powerRails.find((r) => r.netName === netName);
}

function findPinsByNamePattern(graph: SemanticGraph, designator: string, regex: RegExp) {
  const results: Array<{ pinNumber: string; pinName: string; netName: string }> = [];
  for (const [netName, net] of Object.entries(graph.nets)) {
    for (const p of net.pins) {
      if (p.designator === designator && regex.test(p.pinName)) {
        results.push({ pinNumber: p.pinNumber, pinName: p.pinName, netName });
      }
    }
  }
  return results;
}

function checkUsbcCcPulldown(graph: SemanticGraph, findings: ReviewFinding[]) {
  const usbcComps = Object.values(graph.components).filter((c) => c.category === 'usbc');
  for (const usb of usbcComps) {
    const ccPins = [
      ...findPinsByNamePattern(graph, usb.designator, /^CC1$/i),
      ...findPinsByNamePattern(graph, usb.designator, /^CC2$/i)
    ];

    // Also detect missing CC nets entirely if neither CC1 nor CC2 appears in any net
    const foundNames = new Set(ccPins.map((p) => p.pinName.toUpperCase()));
    for (const requiredPin of ['CC1', 'CC2']) {
      if (!foundNames.has(requiredPin)) {
        findings.push({
          id: `F-${findings.length + 1}`,
          ruleId: 'USBC-CC-MISSING',
          domain: 'usbc_power_interface',
          severity: 'critical',
          title: `Type-C 接口 ${usb.designator} 缺少 ${requiredPin} 5.1kΩ 下拉电阻`,
          designators: [usb.designator],
          nets: [requiredPin],
          evidence: `${usb.designator} (${usb.partName}) 的 ${requiredPin} 引脚未接入任何网络（悬空）。在 USB-C 规范中，受电端缺少独立 5.1kΩ 下拉电阻将导致 C-to-C 线缆与 PD 充电头无法识别设备并输出 5V。`,
          recommendation: `为 ${usb.designator} 的 ${requiredPin} 引脚补接一颗独立的 5.1kΩ (1%) 电阻下拉至 GND。`,
          autoFixable: true,
          suggestedPatch: {
            action: 'ADD_PULLDOWN_RESISTOR',
            params: { designator: usb.designator, pinName: requiredPin, resistanceOhms: 5100, lcscId: 'C27834' }
          }
        });
      }
    }

    // Check if CC1 and CC2 are shorted together onto the same net
    if (ccPins.length >= 2 && ccPins[0].netName === ccPins[1].netName) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'USBC-CC-SHORTED',
        domain: 'usbc_power_interface',
        severity: 'error',
        title: `Type-C 接口 ${usb.designator} 的 CC1 与 CC2 短接共用同一网络 (${ccPins[0].netName})`,
        designators: [usb.designator],
        nets: [ccPins[0].netName],
        evidence: `CC1 与 CC2 共用网络 ${ccPins[0].netName}，在接入带 E-Marker 芯片的 5A C-to-C 线缆时可能导致 VCONN 冲突或拒绝供电。`,
        recommendation: '拆分 CC1 与 CC2 网络，分别为每个引脚接入一颗独立 5.1kΩ 下拉电阻到 GND。',
        autoFixable: true
      });
    }

    // Check each CC pin has a ~5.1k resistor to GND
    for (const cc of ccPins) {
      const net = graph.nets[cc.netName];
      if (!net) continue;
      let validPulldown = false;
      let wrongResistorDes: string | undefined;
      for (const peer of net.pins) {
        if (peer.designator === usb.designator) continue;
        const comp = graph.components[peer.designator];
        if (!comp || comp.category !== 'resistor') continue;
        const otherNets = Object.values(graph.componentNets[comp.designator] || {}).filter((n) => n !== cc.netName);
        const goesToGnd = otherNets.some((n) => isGroundNet(graph, n));
        if (goesToGnd && comp.resistanceOhms !== undefined && comp.resistanceOhms >= 4300 && comp.resistanceOhms <= 5900) {
          validPulldown = true;
          break;
        } else if (goesToGnd) {
          wrongResistorDes = comp.designator;
        }
      }
      if (!validPulldown) {
        findings.push({
          id: `F-${findings.length + 1}`,
          ruleId: 'USBC-CC-INVALID-PULLDOWN',
          domain: 'usbc_power_interface',
          severity: 'critical',
          title: wrongResistorDes
            ? `Type-C ${usb.designator}.${cc.pinName} 下拉电阻 ${wrongResistorDes} 阻值不合规（需 5.1kΩ）`
            : `Type-C ${usb.designator}.${cc.pinName} 未检测到合规 5.1kΩ 下拉至 GND`,
          designators: wrongResistorDes ? [wrongResistorDes, usb.designator] : [usb.designator],
          nets: [cc.netName],
          evidence: wrongResistorDes
            ? `网络 ${cc.netName} 上的下拉电阻 ${wrongResistorDes} 阻值不在 5.1kΩ (±15%) 规范范围内，USB-C 主机端可能无法识别为标准 Rd 受电设备。`
            : `网络 ${cc.netName} 未找到阻值在 5.1kΩ (±15%) 范围内且另一端接地的下拉电阻。`,
          recommendation: wrongResistorDes
            ? `将 ${wrongResistorDes} 原地替换为 5.1kΩ (1%, 0805/0603, C27834) 电阻。`
            : `在网络 ${cc.netName} 与 GND 之间接入一颗 5.1kΩ (0805/0603, 1%) 下拉电阻。`,
          autoFixable: true,
          suggestedPatch: wrongResistorDes
            ? {
                action: 'REPLACE_COMPONENT',
                params: { designator: wrongResistorDes, targetLcscId: 'C27834', targetName: '0805W8F5101T5E (5.1kΩ)' }
              }
            : {
                action: 'ADD_PULLDOWN_RESISTOR',
                params: { designator: usb.designator, pinName: cc.pinName, resistanceOhms: 5100, lcscId: 'C27834' }
              }
        });
      }
    }
  }
}

function checkIcSupplyCompatibility(graph: SemanticGraph, findings: ReviewFinding[]) {
  for (const comp of Object.values(graph.components)) {
    const idText = `${comp.partName} ${comp.value}`;
    const spec = IC_VOLTAGE_SPECS.find((s) => s.pattern.test(idText));
    if (!spec) continue;

    // Inspect VDD/VCC pins specifically first, fallback to component voltage domain
    const pwrPins = findPinsByNamePattern(graph, comp.designator, /^(VCC|VDD|VIN|AVDD|DVDD|V\+)$/i);
    const candidateRails = pwrPins
      .map((p) => getRailByName(graph, p.netName))
      .filter((r): r is NonNullable<typeof r> => Boolean(r && r.nominalVoltageV !== null));

    const rail =
      candidateRails[0] ||
      (graph.componentVoltages[comp.designator]
        ? getRailByName(graph, graph.componentVoltages[comp.designator].rail)
        : undefined);
    if (!rail || rail.minVoltageV === null || rail.maxVoltageV === null || rail.nominalVoltageV === null) continue;

    if (rail.maxVoltageV < spec.minV || rail.nominalVoltageV < spec.minV) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'PWR-IC-UNDERVOLTAGE',
        domain: 'power_voltage',
        severity: 'critical',
        title: `${comp.designator} (${comp.partName}) 供电电压不足：${rail.netName} (${rail.minVoltageV}~${rail.maxVoltageV}V) 低于最低工作电压 ${spec.minV}V`,
        designators: [comp.designator],
        nets: [rail.netName],
        evidence: `${spec.label} 标称最低工作电压为 ${spec.minV}V，但电源树推导其供电网络 ${rail.netName} 标称电压仅 ${rail.nominalVoltageV}V（范围 ${rail.minVoltageV}V~${rail.maxVoltageV}V${rail.upstreamRail ? `，上游来自 ${rail.upstreamRail}` : ''}），实板将无法可靠起振或工作。`,
        recommendation: spec.replacementHint || `请提升 ${rail.netName} 供电电压至 ≥${spec.minV}V，或更换支持低压工作的替代型号。`,
        autoFixable: /\b(NE555|NA555|SA555|SE555|LM555)/i.test(idText),
        suggestedPatch: /\b(NE555|NA555|SA555|SE555|LM555)/i.test(idText)
          ? { action: 'REPLACE_COMPONENT', params: { designator: comp.designator, targetLcscId: 'C7707', targetName: 'TLC555QDRG4' } }
          : undefined
      });
    } else if (rail.maxVoltageV > spec.maxV) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'PWR-IC-OVERVOLTAGE',
        domain: 'power_voltage',
        severity: 'critical',
        title: `${comp.designator} (${comp.partName}) 存在过压烧毁风险：${rail.netName} 最高 ${rail.maxVoltageV}V > 上限 ${spec.maxV}V`,
        designators: [comp.designator],
        nets: [rail.netName],
        evidence: `${spec.label} 最大工作电压上限为 ${spec.maxV}V，而接入电源轨 ${rail.netName} 最高可达 ${rail.maxVoltageV}V。`,
        recommendation: spec.replacementHint || `请在供电前级增加稳压器件，将电压限制在 ${spec.minV}V~${spec.maxV}V 范围内。`,
        autoFixable: false
      });
    }
  }
}

function checkCapacitorVoltageMargin(graph: SemanticGraph, findings: ReviewFinding[]) {
  for (const comp of Object.values(graph.components)) {
    if (comp.category !== 'capacitor' || comp.voltageRatingV === undefined) continue;
    const vDomain = graph.componentVoltages[comp.designator];
    if (!vDomain) continue;

    if (comp.voltageRatingV <= vDomain.maxV) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'CAP-OVERVOLTAGE',
        domain: 'component_margin',
        severity: 'critical',
        title: `电容 ${comp.designator} 耐压不足 (${comp.voltageRatingV}V ≤ ${vDomain.rail} 最高 ${vDomain.maxV}V)`,
        designators: [comp.designator],
        nets: [vDomain.rail],
        evidence: `${comp.designator} (${comp.value || comp.partName}) 额定耐压仅 ${comp.voltageRatingV}V，所在电源轨 ${vDomain.rail} 最高工作电压可达 ${vDomain.maxV}V，存在击穿短路或严重 DC-Bias 容值衰减风险。`,
        recommendation: `请将 ${comp.designator} 替换为耐压 ≥ ${Math.ceil(vDomain.maxV * 2)}V（推荐 16V 或 25V）的同容值电容。`,
        autoFixable: true,
        suggestedPatch: {
          action: 'REPLACE_CAPACITOR_HIGHER_VOLTAGE',
          params: { designator: comp.designator, minRatingV: Math.ceil(vDomain.maxV * 2) }
        }
      });
    } else if (comp.voltageRatingV < vDomain.maxV * 1.5) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'CAP-LOW-DERATING',
        domain: 'component_margin',
        severity: 'warning',
        title: `电容 ${comp.designator} 耐压降额裕量偏低 (${comp.voltageRatingV}V vs ${vDomain.rail} ${vDomain.maxV}V)`,
        designators: [comp.designator],
        nets: [vDomain.rail],
        evidence: `${comp.designator} 额定耐压 ${comp.voltageRatingV}V 小于电源轨最高电压 ${vDomain.maxV}V 的 1.5 倍安全降额线，MLCC 电容将出现明显直流偏置衰减。`,
        recommendation: `建议升级为 ≥ ${Math.ceil(vDomain.maxV * 2)}V 耐压规格。`,
        autoFixable: true
      });
    }
  }
}

function checkPartCategoryMismatch(graph: SemanticGraph, findings: ReviewFinding[]) {
  for (const comp of Object.values(graph.components)) {
    const des = comp.designator.toUpperCase();
    const fp = comp.footprint.toUpperCase();
    const text = `${comp.partName} ${comp.value} ${comp.footprint}`.toUpperCase();

    // Classic AI search hallucination: Capacitor designator C* assigned a Fuse footprint (F0805)
    if (/^C\d+/.test(des) && (/^F\d{4}\b|FUSE/.test(fp) || comp.category === 'fuse')) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'PART-CAP-IS-FUSE',
        domain: 'part_selection_polarity',
        severity: 'critical',
        title: `选型张冠李戴：电容位号 ${comp.designator} 误绑保险丝器件/封装 (${comp.footprint})`,
        designators: [comp.designator],
        nets: Object.values(graph.componentNets[comp.designator] || {}),
        evidence: `${comp.designator} 位号为电容，但封装为 ${comp.footprint}（料号/型号：${comp.partName}），实际为贴片保险丝而非电容！接入电源与地之间将直接造成上电短路。`,
        recommendation: `立即将 ${comp.designator} 替换为真实贴片电容封装（如 C0805 / C0603）及对应立创合规电容料号。`,
        autoFixable: true,
        suggestedPatch: {
          action: 'REPLACE_COMPONENT',
          params: { designator: comp.designator, expectedCategory: 'capacitor' }
        }
      });
    }

    // Classic AI search hallucination: Transistor Q* assigned a Diode (e.g., BAV99)
    if (/^Q\d+/.test(des) && /\b(BAV99|BAT54|1N4148|BAV70)\b/.test(text)) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'PART-TRANSISTOR-IS-DIODE',
        domain: 'part_selection_polarity',
        severity: 'critical',
        title: `选型张冠李戴：晶体管位号 ${comp.designator} 误选为二极管 (${comp.partName})`,
        designators: [comp.designator],
        nets: Object.values(graph.componentNets[comp.designator] || {}),
        evidence: `${comp.designator} 位号为三极管/MOS，但绑定的器件 ${comp.partName} 是二极管阵列，电路无法正常工作。`,
        recommendation: `请替换为正确的三极管/MOS 料号（例如 S8050 SOT-23 C2146）。`,
        autoFixable: true
      });
    }
  }
}

function checkLedPolarity(graph: SemanticGraph, findings: ReviewFinding[]) {
  const leds = Object.values(graph.components).filter((c) => c.category === 'led');
  for (const led of leds) {
    const anodePins = findPinsByNamePattern(graph, led.designator, /^(\+|A|ANODE)$/i);
    const cathodePins = findPinsByNamePattern(graph, led.designator, /^(-|K|C|CATHODE)$/i);
    if (anodePins.length === 0 || cathodePins.length === 0) continue;

    const anodeNet = anodePins[0].netName;
    const cathodeNet = cathodePins[0].netName;
    const anodeRail = getRailByName(graph, anodeNet);
    const cathodeRail = getRailByName(graph, cathodeNet);

    // Check if Anode is tied directly to GND or active-low sink (CHRG# / STDBY#), OR Cathode is tied to positive rail while Anode isn't higher
    const anodeIsLowSink = isGroundNet(graph, anodeNet) || /CHRG|STDBY|LED_.*LOW/i.test(anodeNet);
    const cathodeIsHighRail = Boolean(cathodeRail && (cathodeRail.nominalVoltageV ?? 0) > 1.5);

    if (anodeIsLowSink || (cathodeIsHighRail && !anodeRail)) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'LED-POLARITY-REVERSED',
        domain: 'part_selection_polarity',
        severity: 'critical',
        title: `指示灯 ${led.designator} 疑似极性反接（阳极接 ${anodeNet}，阴极接 ${cathodeNet}）`,
        designators: [led.designator],
        nets: [anodeNet, cathodeNet],
        evidence: `${led.designator} 阳极引脚 (${anodePins[0].pinNumber}:${anodePins[0].pinName}) 接在低电位/开漏灌电流网络 ${anodeNet}，而阴极 (${cathodePins[0].pinNumber}:${cathodePins[0].pinName}) 接在 ${cathodeNet}，LED 处于反偏截止状态将始终不亮。`,
        recommendation: `将 ${led.designator} 旋转 180° 或对调阳极/阴极连线，使阳极朝向高电位、阴极朝向 GND 或开漏灌电流端。`,
        autoFixable: true,
        suggestedPatch: {
          action: 'ROTATE_COMPONENT_180',
          params: { designator: led.designator }
        }
      });
    }
  }
}

function checkI2cPullups(graph: SemanticGraph, findings: ReviewFinding[]) {
  const i2cNets = Object.values(graph.nets).filter((n) => /(?:^|_)(I2C\d*_)?(SDA|SCL)(?:$|_)/i.test(n.name));
  for (const net of i2cNets) {
    let hasPullup = false;
    for (const pin of net.pins) {
      const comp = graph.components[pin.designator];
      if (!comp || comp.category !== 'resistor') continue;
      const peerNets = Object.values(graph.componentNets[comp.designator] || {}).filter((x) => x !== net.name);
      const goesToPower = peerNets.some((pn) => {
        const rail = getRailByName(graph, pn);
        return Boolean(rail && rail.kind !== 'ground');
      });
      if (goesToPower && (comp.resistanceOhms === undefined || (comp.resistanceOhms >= 1000 && comp.resistanceOhms <= 22000))) {
        hasPullup = true;
        break;
      }
    }
    if (!hasPullup) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'BUS-I2C-NO-PULLUP',
        domain: 'bus_protocol',
        severity: 'error',
        title: `I2C 总线网络 ${net.name} 缺少上拉电阻`,
        designators: Array.from(new Set(net.pins.map((p) => p.designator))),
        nets: [net.name],
        evidence: `I2C 总线为开漏输出结构，但网络 ${net.name} 未检测到连接至正电源轨的上拉电阻（典型 2.2kΩ~10kΩ），总线上电后将无法拉高导致通信失败。`,
        recommendation: `在 ${net.name} 与对应逻辑电源轨（如 3V3）之间补充一颗 4.7kΩ 上拉电阻。`,
        autoFixable: true,
        suggestedPatch: {
          action: 'ADD_PULLUP_RESISTOR',
          params: { netName: net.name, resistanceOhms: 4700 }
        }
      });
    }
  }
}

function checkUartCrossover(graph: SemanticGraph, findings: ReviewFinding[]) {
  for (const net of Object.values(graph.nets)) {
    const txPins = net.pins.filter((p) => /\b(TX|TXD|UART\d*_TX|USART\d*_TX)\b/i.test(p.pinName));
    const rxPins = net.pins.filter((p) => /\b(RX|RXD|UART\d*_RX|USART\d*_RX)\b/i.test(p.pinName));

    const uniqueTxDevs = new Set(txPins.map((p) => p.designator));
    const uniqueRxDevs = new Set(rxPins.map((p) => p.designator));

    if (uniqueTxDevs.size >= 2 && uniqueRxDevs.size === 0) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'BUS-UART-TX-TO-TX',
        domain: 'bus_protocol',
        severity: 'critical',
        title: `UART 网络 ${net.name} 出现 TX-to-TX 直连冲突 (${Array.from(uniqueTxDevs).join(' ↔ ')})`,
        designators: Array.from(uniqueTxDevs),
        nets: [net.name],
        evidence: `网络 ${net.name} 将多个器件的发送端 (${txPins.map((p) => `${p.designator}.${p.pinName}`).join(', ')}) 直接短接在一起，既无法收发通信，还会造成双推挽输出对顶拉大电流。`,
        recommendation: '请将 UART 通信对端的 TX 与 RX 交叉连接（A.TX ↔ B.RX，A.RX ↔ B.TX）。',
        autoFixable: true,
        suggestedPatch: { action: 'SWAP_UART_TX_RX', params: { netName: net.name, designators: Array.from(uniqueTxDevs) } }
      });
    } else if (uniqueRxDevs.size >= 2 && uniqueTxDevs.size === 0) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'BUS-UART-RX-TO-RX',
        domain: 'bus_protocol',
        severity: 'error',
        title: `UART 网络 ${net.name} 出现 RX-to-RX 直连（无发送驱动端）`,
        designators: Array.from(uniqueRxDevs),
        nets: [net.name],
        evidence: `网络 ${net.name} 仅连接了多个接收端 (${rxPins.map((p) => `${p.designator}.${p.pinName}`).join(', ')})，缺少 TX 驱动源。`,
        recommendation: '请检查 UART 交叉连接关系，确保 TX 与 RX 配对。',
        autoFixable: true
      });
    }
  }
}

function checkCrossVoltageDomainSignals(graph: SemanticGraph, findings: ReviewFinding[]) {
  const powerAndGround = new Set([
    ...graph.groundNets,
    ...graph.powerRails.map((r) => r.netName)
  ]);

  for (const net of Object.values(graph.nets)) {
    if (powerAndGround.has(net.name)) continue;

    // Gather active ICs attached to this signal net (excluding passive resistors/caps/level shifters)
    const icParticipants: Array<{ designator: string; nomV: number; maxV: number; rail: string; partName: string }> = [];
    const seen = new Set<string>();
    for (const pin of net.pins) {
      if (seen.has(pin.designator)) continue;
      seen.add(pin.designator);
      const comp = graph.components[pin.designator];
      if (!comp || comp.category !== 'ic') continue;
      // Skip explicit level shifters / optocouplers / isolators
      if (/TXS010|TXB010|SN74LVC|74HCT|ADUM|PC817|ISO/i.test(`${comp.partName} ${comp.value}`)) continue;
      const vDom = graph.componentVoltages[comp.designator];
      if (!vDom) continue;
      icParticipants.push({
        designator: comp.designator,
        nomV: vDom.nomV,
        maxV: vDom.maxV,
        rail: vDom.rail,
        partName: comp.partName
      });
    }

    if (icParticipants.length < 2) continue;
    icParticipants.sort((a, b) => a.nomV - b.nomV);
    const low = icParticipants[0];
    const high = icParticipants[icParticipants.length - 1];

    // Significant voltage domain mismatch (>= 1.2V difference, e.g., 5V <-> 3.3V or 3.3V <-> 1.8V)
    if (high.nomV - low.nomV >= 1.2) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'PWR-CROSS-DOMAIN-IO',
        domain: 'power_voltage',
        severity: 'critical',
        title: `跨电压域直连风险：网络 ${net.name} 将 ${high.designator}(${high.rail}=${high.nomV}V) 与 ${low.designator}(${low.rail}=${low.nomV}V) 直接相连`,
        designators: [low.designator, high.designator],
        nets: [net.name],
        evidence: `${high.designator} (${high.partName}) 工作在 ${high.nomV}V 电压域，${low.designator} (${low.partName}) 工作在 ${low.nomV}V 电压域，两者在信号网 ${net.name} 上未经电平转换或分压电阻直接相连，可能导致低压器件 IO 钳位二极管过流烧毁或高电平逻辑门限不兼容。`,
        recommendation: `在 ${net.name} 路径上增加双向电平转换器（如 TXS0102 / BSS138 MOS 电路）或确认低压引脚具备对应耐压容忍度。`,
        autoFixable: false
      });
    }
  }
}

function checkMcuDecoupling(graph: SemanticGraph, findings: ReviewFinding[]) {
  const mcuPattern = /\b(STM32|ESP32|GD32|AIR32|RP2040|ATMEGA|NRF52|CH32)/i;
  for (const comp of Object.values(graph.components)) {
    if (comp.category !== 'ic') continue;
    if (!mcuPattern.test(`${comp.partName} ${comp.value}`)) continue;

    const vDom = graph.componentVoltages[comp.designator];
    if (!vDom) continue;
    const pwrNet = graph.nets[vDom.rail];
    if (!pwrNet) continue;

    // Look for at least one decoupling capacitor (typically 10nF~1uF, or any cap between power rail and GND)
    let hasDecouplingCap = false;
    for (const peer of pwrNet.pins) {
      const peerComp = graph.components[peer.designator];
      if (!peerComp || peerComp.category !== 'capacitor') continue;
      const otherNets = Object.values(graph.componentNets[peerComp.designator] || {}).filter((n) => n !== vDom.rail);
      if (otherNets.some((n) => isGroundNet(graph, n))) {
        hasDecouplingCap = true;
        break;
      }
    }

    if (!hasDecouplingCap) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'MCU-MISSING-DECOUPLING',
        domain: 'mcu_minimal_system',
        severity: 'error',
        title: `主控 ${comp.designator} (${comp.partName}) 供电轨 ${vDom.rail} 缺少电源去耦电容`,
        designators: [comp.designator],
        nets: [vDom.rail],
        evidence: `主控 ${comp.designator} 的供电网络 ${vDom.rail} 与 GND 之间未检测到任何去耦电容（典型需每组 VDD/VSS 配 100nF X7R 电容），高频开关噪声易导致死机、ADC 漂移或复位异常。`,
        recommendation: `在 ${comp.designator} 的 ${vDom.rail} 与 GND 之间就近补接至少一颗 100nF (0603/0805, ≥16V) 去耦电容。`,
        autoFixable: true,
        suggestedPatch: {
          action: 'ADD_DECOUPLING_CAP',
          params: { designator: comp.designator, powerNet: vDom.rail, capacitance: '100nF', lcscId: 'C28233' }
        }
      });
    }
  }
}

function checkMissingMetadata(graph: SemanticGraph, findings: ReviewFinding[]) {
  if (graph.missingParamComponents.length === 0) return;
  findings.push({
    id: `F-${findings.length + 1}`,
    ruleId: 'DATA-MISSING-METADATA',
    domain: 'data_quality',
    severity: 'info',
    title: `发现 ${graph.missingParamComponents.length} 颗器件缺少耐压/关键电气属性（已保守降级）`,
    designators: graph.missingParamComponents,
    nets: [],
    evidence: `器件 ${graph.missingParamComponents.join(', ')} 在网表中未包含显式额定耐压或完整型号属性。为防止 AI 幻觉编造参数，引擎已跳过对这些器件的强约束耐压判定。`,
    recommendation: '建议在嘉立创 EDA 中绑定完整立创料号或补充耐压/型号属性后再次执行审查，或由工程师人工核对。',
    autoFixable: false
  });
}

export function runDeterministicAudit(graph: SemanticGraph, sourceLabel: string): AuditReport {
  const findings: ReviewFinding[] = [];

  checkUsbcCcPulldown(graph, findings);
  checkIcSupplyCompatibility(graph, findings);
  checkCapacitorVoltageMargin(graph, findings);
  checkPartCategoryMismatch(graph, findings);
  checkLedPolarity(graph, findings);
  checkI2cPullups(graph, findings);
  checkUartCrossover(graph, findings);
  checkCrossVoltageDomainSignals(graph, findings);
  checkMcuDecoupling(graph, findings);
  checkMissingMetadata(graph, findings);

  // Enterprise readability & NVIDIA-style schematic standards audit (score + design notes + optional style tips)
  const styleAudit = runEnterpriseStyleAudit(graph);

  const counts = {
    critical: findings.filter((f) => f.severity === 'critical').length,
    error: findings.filter((f) => f.severity === 'error').length,
    warning: findings.filter((f) => f.severity === 'warning').length,
    info: findings.filter((f) => f.severity === 'info').length
  };

  return {
    tool: 'SchGuard-AI',
    version: '0.5.0',
    timestamp: new Date().toISOString(),
    source: sourceLabel,
    summary: {
      componentCount: Object.keys(graph.components).length,
      netCount: Object.keys(graph.nets).length,
      powerRailCount: graph.powerRails.length,
      sliceCount: graph.slices.length,
      readabilityScore: styleAudit.readabilityScore,
      findingsTotal: findings.length,
      ...counts,
      autoFixableCount: findings.filter((f) => f.autoFixable).length
    },
    designNotes: styleAudit.designNotes,
    powerRails: graph.powerRails,
    slices: graph.slices,
    findings
  };
}

export function runFullAuditWithStyle(graph: SemanticGraph, sourceLabel: string): AuditReport {
  const base = runDeterministicAudit(graph, sourceLabel);
  const styleAudit = runEnterpriseStyleAudit(graph);
  const allFindings = [...base.findings, ...styleAudit.styleFindings];
  return {
    ...base,
    summary: {
      ...base.summary,
      readabilityScore: styleAudit.readabilityScore,
      findingsTotal: allFindings.length,
      info: allFindings.filter((f) => f.severity === 'info').length
    },
    designNotes: styleAudit.designNotes,
    findings: allFindings
  };
}
