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
  },
  {
    pattern: /\bNRF5[234]\d*/i,
    label: 'Nordic nRF52/nRF53/nRF54 BLE SoC',
    minV: 1.7,
    maxV: 3.6,
    replacementHint: '请使用 1.8V~3.3V 稳压供电（严禁直连 5V 电源轨）'
  },
  {
    pattern: /\bTLV62569/i,
    label: 'TLV62569 2A 同步降压 DC-DC',
    minV: 2.5,
    maxV: 5.5,
    replacementHint: '输入电压范围为 2.5V~5.5V，输出电压公式 Vout = 0.6V * (1 + R1/R2)'
  },
  {
    pattern: /\b(WS2812B|WS2812|SK6812)/i,
    label: 'WS2812B/SK6812 智能 RGB LED',
    minV: 3.7,
    maxV: 5.3,
    replacementHint: 'WS2812B 典型供电为 3.7V~5.3V（3.3V 供电易导致蓝灯不亮或偏色），建议改接 VSYS(3.7~4.2V) 或 5V 轨'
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
      // Skip explicit level shifters / optocouplers / isolators / passive ESD TVS arrays (e.g. USBLC6)
      if (/TXS010|TXB010|UM3204|RS010|NLSX4378|SN74AXC|SN74LVC|74HCT|ADUM|PC817|ISO|USBLC6|PRTR5V|SRV05|TPD[24]E|PESD|ESD\d|SMF05|TVS/i.test(`${comp.partName} ${comp.value}`)) continue;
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

function checkEsp32EnRcDelay(graph: SemanticGraph, findings: ReviewFinding[]) {
  for (const comp of Object.values(graph.components)) {
    if (comp.category !== 'ic') continue;
    if (!/\bESP32/i.test(`${comp.partName} ${comp.value}`)) continue;

    const enPins = findPinsByNamePattern(graph, comp.designator, /^(EN|CHIP_PU)$/i);
    if (enPins.length === 0) continue;

    for (const enPin of enPins) {
      const net = graph.nets[enPin.netName];
      if (!net) continue;
      let hasPullup = false;
      let hasDelayCap = false;

      for (const peer of net.pins) {
        if (peer.designator === comp.designator) continue;
        const peerComp = graph.components[peer.designator];
        if (!peerComp) continue;
        const otherNets = Object.values(graph.componentNets[peerComp.designator] || {}).filter((n) => n !== enPin.netName);
        if (peerComp.category === 'resistor' && otherNets.some((n) => Boolean(getRailByName(graph, n)))) {
          hasPullup = true;
        }
        if (peerComp.category === 'capacitor' && otherNets.some((n) => isGroundNet(graph, n))) {
          hasDelayCap = true;
        }
      }

      if (!hasPullup || !hasDelayCap) {
        const missingParts = [
          !hasPullup ? '10kΩ 上拉电阻至 3V3' : '',
          !hasDelayCap ? '0.1µF~1µF 延迟复位电容至 GND' : ''
        ].filter(Boolean);
        findings.push({
          id: `F-${findings.length + 1}`,
          ruleId: 'MCU-ESP-EN-RC-MISSING',
          domain: 'mcu_minimal_system',
          severity: 'error',
          title: `ESP32 (${comp.designator}) 的 ${enPin.pinName} 引脚缺少 RC 上电延迟复位电路`,
          designators: [comp.designator],
          nets: [enPin.netName],
          evidence: `参考乐鑫官方 ESP32-S3-DevKitC-1 与 ESP32-P4-Function-EV-Board 原理图规范，${comp.designator}.${enPin.pinName}（网络 ${enPin.netName}）必须配备 10kΩ 上拉电阻 + 0.1µF~1µF 对地电容形成上电复位延迟，当前缺少：${missingParts.join(' 与 ')}，易导致冷启动失败或掉电死机。`,
          recommendation: `在网络 ${enPin.netName} 上补全 ${missingParts.join(' 与 ')}（推荐 R=10kΩ 1%, C=1µF/16V）。`,
          autoFixable: false
        });
      }
    }
  }
}

function checkMultiPowerInputBackfeed(graph: SemanticGraph, findings: ReviewFinding[]) {
  const railToInputs = new Map<string, string[]>();
  for (const comp of Object.values(graph.components)) {
    const txt = `${comp.partName} ${comp.value} ${comp.footprint}`.toUpperCase();
    const isPowerInputConn =
      comp.category === 'usbc' ||
      (comp.category === 'connector' && /(MICRO[-_]?USB|USB[-_]?B|USB[-_]?02|DC[-_]?JACK|BARREL|PWR[-_]?IN)/i.test(txt));
    if (!isPowerInputConn) continue;

    const pwrNets = new Set<string>();
    for (const netName of Object.values(graph.componentNets[comp.designator] || {})) {
      const rail = getRailByName(graph, netName);
      if (rail && rail.nominalVoltageV !== null && rail.nominalVoltageV >= 4.5) {
        pwrNets.add(netName);
      }
    }
    for (const netName of pwrNets) {
      const list = railToInputs.get(netName) || [];
      if (!list.includes(comp.designator)) list.push(comp.designator);
      railToInputs.set(netName, list);
    }
  }

  for (const [railName, connectors] of railToInputs.entries()) {
    if (connectors.length >= 2) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'PWR-MULTI-INPUT-BACKFEED',
        domain: 'usbc_power_interface',
        severity: 'critical',
        title: `多路电源输入口（${connectors.join(' 与 ')}）直接并联至 ${railName}，存在严重防倒灌烧口风险`,
        designators: connectors,
        nets: [railName],
        evidence: `外部供电接口 ${connectors.join('、')} 的电源引脚直接短接在同一电源轨 ${railName} 上，中间缺少防倒灌隔离器件。参考乐鑫 ESP32-S3-DevKitC-1（1N5819 肖特基）、ESP32-P4（AO3401A 理想二极管）与树莓派 CM4IO 规范，同时接入两路电源或外部电源时电流将倒灌进电脑 USB 口引发烧毁。`,
        recommendation: `为 ${connectors.join(' 与 ')} 的供电入口分别串联低正向压降肖特基二极管（如 1N5819 / SS34）或 PMOS 理想二极管（如 AO3401A + LMBT3906）后再汇入 ${railName}。`,
        autoFixable: false
      });
    }
  }
}

function checkUsbDataEsdProtection(graph: SemanticGraph, findings: ReviewFinding[]) {
  const esdPattern = /(ESD|TVS|LESD|USBLC|PRTR5V|ECMF02|EMIF06|SR05|SMF05|PESD|TPD1E|TPD2E|TPD4E|NUP2105|BSDFN)/i;
  for (const comp of Object.values(graph.components)) {
    const txt = `${comp.partName} ${comp.value} ${comp.footprint}`.toUpperCase();
    const isUsb = comp.category === 'usbc' || (comp.category === 'connector' && /USB/i.test(txt));
    if (!isUsb) continue;

    const dataPins = findPinsByNamePattern(graph, comp.designator, /^(DP|DN|DM|D\+|D-|DP1|DN1|DP2|DN2)$/i);
    if (dataPins.length === 0) continue;

    const activeDataNets = new Set<string>();
    let hasEsd = false;

    for (const dp of dataPins) {
      const net = graph.nets[dp.netName];
      if (!net || net.pins.length < 2) continue;
      // Only check if the USB data line actually connects to an IC / bridge / MCU
      const connectsToActive = net.pins.some((p) => {
        if (p.designator === comp.designator) return false;
        const c = graph.components[p.designator];
        return c && (c.category === 'ic' || c.category === 'resistor');
      });
      if (!connectsToActive) continue;
      activeDataNets.add(dp.netName);

      for (const peer of net.pins) {
        const peerComp = graph.components[peer.designator];
        if (!peerComp) continue;
        if (esdPattern.test(`${peerComp.partName} ${peerComp.value} ${peerComp.footprint}`)) {
          hasEsd = true;
        }
      }
    }

    if (activeDataNets.size > 0 && !hasEsd) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'USB-ESD-MISSING',
        domain: 'usbc_power_interface',
        severity: 'warning',
        title: `USB 接口 ${comp.designator} 通信差分线（${Array.from(activeDataNets).join(', ')}）缺少 TVS/ESD 静电防护`,
        designators: [comp.designator],
        nets: Array.from(activeDataNets),
        evidence: `接口 ${comp.designator} 的高速数据线 ${Array.from(activeDataNets).join('/')} 已接至后端器件，但未检测到任何低结电容 TVS/ESD 防护器件。参考乐鑫、NVIDIA 与 ST 官方参考设计，外露 USB 接口必须紧贴母座放置低容值 ESD 器件（如 LESD5D5.0CT1G / USBLC6-2SC6）防止热插拔静电击穿 PHY。`,
        recommendation: `紧贴 ${comp.designator} 的 D+/D- 与 VBUS 引脚补加低结电容 TVS/ESD 阵列（如 USBLC6-2SC6 或 LESD5D5.0CT1G）。`,
        autoFixable: false
      });
    }
  }
}

function checkCrystalLoadCaps(graph: SemanticGraph, findings: ReviewFinding[]) {
  for (const comp of Object.values(graph.components)) {
    const txt = `${comp.partName} ${comp.value} ${comp.footprint}`.toUpperCase();
    const isXtal =
      (/^(Y|X)\d+/i.test(comp.designator) && /(MHZ|KHZ|XTAL|CRYSTAL|32\.768)/i.test(txt)) ||
      /\b(XTAL|CRYSTAL)\b/i.test(txt);
    if (!isXtal) continue;

    const compNets = Object.values(graph.componentNets[comp.designator] || {});
    // Skip active crystal oscillators that have a power rail pin
    if (compNets.some((n) => Boolean(getRailByName(graph, n)))) continue;

    const sigNets = Array.from(new Set(compNets.filter((n) => !isGroundNet(graph, n))));
    if (sigNets.length === 0) continue;

    let loadCapCount = 0;
    for (const netName of sigNets) {
      const net = graph.nets[netName];
      if (!net) continue;
      for (const peer of net.pins) {
        const peerComp = graph.components[peer.designator];
        if (!peerComp || peerComp.category !== 'capacitor') continue;
        const otherNets = Object.values(graph.componentNets[peerComp.designator] || {}).filter((n) => n !== netName);
        if (otherNets.some((n) => isGroundNet(graph, n))) {
          loadCapCount++;
          break;
        }
      }
    }

    if (loadCapCount < Math.min(2, sigNets.length)) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'XTAL-LOAD-CAP-MISSING',
        domain: 'mcu_minimal_system',
        severity: 'warning',
        title: `无源晶振 ${comp.designator} (${comp.value || comp.partName}) 缺少匹配负载电容`,
        designators: [comp.designator],
        nets: sigNets,
        evidence: `参考 Nordic nRF52840-DK、乐鑫 ESP32-P4 与 ST STM32H747I 官方设计，无源晶振 ${comp.designator} 的振荡引脚（${sigNets.join(', ')}）两侧均需配接对地负载电容（典型 12pF~22pF NP0/C0G），当前仅检测到 ${loadCapCount} 侧电容，易导致停振或频偏超标（BLE/USB 通信失败）。`,
        recommendation: `根据晶振标称负载电容 CL 按公式 C1 = C2 ≈ 2 × (CL - Cstray) 在 ${sigNets.join(' 与 ')} 对 GND 各补接一颗 NP0/C0G 电容（常用 12pF~22pF）。`,
        autoFixable: false
      });
    }
  }
}

function checkLevelShifterRailOrder(graph: SemanticGraph, findings: ReviewFinding[]) {
  const shifterPattern = /\b(TXS010[248]|TXB010[48]|UM3204|RS010[24]|NLSX4378|SN74AXC)/i;
  for (const comp of Object.values(graph.components)) {
    if (comp.category !== 'ic') continue;
    if (!shifterPattern.test(`${comp.partName} ${comp.value}`)) continue;

    const lowSidePins = findPinsByNamePattern(graph, comp.designator, /^(VCCA|VL|VCCA1|VCCA2)$/i);
    const highSidePins = findPinsByNamePattern(graph, comp.designator, /^(VCCB|VCC|VCCB1|VCCB2)$/i);
    if (lowSidePins.length === 0 || highSidePins.length === 0) continue;

    const lowRail = getRailByName(graph, lowSidePins[0].netName);
    const highRail = getRailByName(graph, highSidePins[0].netName);
    if (!lowRail || !highRail || lowRail.nominalVoltageV === null || highRail.nominalVoltageV === null) continue;

    if (lowRail.nominalVoltageV > highRail.nominalVoltageV + 0.1) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'LEVEL-SHIFTER-RAIL-INVERTED',
        domain: 'power_voltage',
        severity: 'critical',
        title: `电平转换器 ${comp.designator} (${comp.partName}) 高低压电源轨接反：${lowSidePins[0].pinName}(${lowRail.netName}=${lowRail.nominalVoltageV}V) > ${highSidePins[0].pinName}(${highRail.netName}=${highRail.nominalVoltageV}V)`,
        designators: [comp.designator],
        nets: [lowRail.netName, highRail.netName],
        evidence: `参考 Radxa ROCK 5B (P5/P15 UM3204H 显式标注 VCCA≤VCCB)、TI BeagleBone AI-64 (P23 TXS0104E) 与 Google Coral (P8/P15 NLSX4378 VL≤VCC) 规范，双向自动电平转换器必须严格满足低压侧 ${lowSidePins[0].pinName} ≤ 高压侧 ${highSidePins[0].pinName}。当前 ${lowRail.nominalVoltageV}V > ${highRail.nominalVoltageV}V 将导致内部体二极管导通、总线锁死甚至烧毁低压 SoC 引脚。`,
        recommendation: `将 ${comp.designator} 的 ${lowSidePins[0].pinName} 改接至低压轨 ${highRail.netName} (${highRail.nominalVoltageV}V)，${highSidePins[0].pinName} 改接至高压轨 ${lowRail.netName} (${lowRail.nominalVoltageV}V)，并同步对调 A/B 两侧信号线。`,
        autoFixable: false
      });
    }
  }
}

function checkStm32VcapPin(graph: SemanticGraph, findings: ReviewFinding[]) {
  for (const comp of Object.values(graph.components)) {
    if (comp.category !== 'ic') continue;
    if (!/\bSTM32/i.test(`${comp.partName} ${comp.value}`)) continue;

    const vcapPins = findPinsByNamePattern(graph, comp.designator, /^VCAP\d*$/i);
    if (vcapPins.length === 0) continue;

    for (const vcap of vcapPins) {
      const net = graph.nets[vcap.netName];
      if (!net) continue;

      const rail = getRailByName(graph, vcap.netName);
      if (rail && rail.nominalVoltageV !== null && rail.nominalVoltageV >= 1.5) {
        findings.push({
          id: `F-${findings.length + 1}`,
          ruleId: 'MCU-STM32-VCAP-MISSING',
          domain: 'mcu_minimal_system',
          severity: 'critical',
          title: `STM32 (${comp.designator}) 的 ${vcap.pinName} 内核稳压引脚误接电源轨 ${vcap.netName} (${rail.nominalVoltageV}V)`,
          designators: [comp.designator],
          nets: [vcap.netName],
          evidence: `参考 ST 官方 STM32H747I-DISCO (MB1248 P4/P16) 原理图规范，${vcap.pinName} 是内部 1.2V LDO 稳压输出退耦端，严禁直接短接至 ${vcap.netName} (${rail.nominalVoltageV}V) 外部供电轨，上电将直接击穿内核。`,
          recommendation: `立即断开 ${comp.designator}.${vcap.pinName} 与 ${vcap.netName} 的连接，改接一颗 2.2µF 低 ESR (<600mΩ) 陶瓷电容到 GND。`,
          autoFixable: false
        });
        continue;
      }

      let hasCapToGnd = false;
      for (const peer of net.pins) {
        if (peer.designator === comp.designator) continue;
        const peerComp = graph.components[peer.designator];
        if (!peerComp || peerComp.category !== 'capacitor') continue;
        const otherNets = Object.values(graph.componentNets[peerComp.designator] || {}).filter((n) => n !== vcap.netName);
        if (otherNets.some((n) => isGroundNet(graph, n))) {
          hasCapToGnd = true;
          break;
        }
      }

      if (!hasCapToGnd) {
        findings.push({
          id: `F-${findings.length + 1}`,
          ruleId: 'MCU-STM32-VCAP-MISSING',
          domain: 'mcu_minimal_system',
          severity: 'critical',
          title: `STM32 (${comp.designator}) 的 ${vcap.pinName} 引脚缺少对地低 ESR 退耦电容`,
          designators: [comp.designator],
          nets: [vcap.netName],
          evidence: `参考 ST 官方 STM32H747I-DISCO (MB1248 P4 & P16 明确标注 Ceramic capacitor Low ESR <600m ohm, 2.2uF)，${comp.designator}.${vcap.pinName}（网络 ${vcap.netName}）未检测到对地滤波电容，将导致内部内核稳压器振荡、MCU 无法起振或随机复位。`,
          recommendation: `紧贴 ${comp.designator}.${vcap.pinName} 补接一颗 2.2µF 低 ESR (<600mΩ) X7R/X5R 陶瓷电容至 GND。`,
          autoFixable: true,
          suggestedPatch: {
            action: 'ADD_DECOUPLING_CAP',
            params: { designator: comp.designator, powerNet: vcap.netName, capacitance: '2.2uF', lcscId: 'C49257' }
          }
        });
      }
    }
  }
}

function checkLdoHighDropoutThermal(graph: SemanticGraph, findings: ReviewFinding[]) {
  const ldoPattern = /\b(AMS1117|LD1117|LM1117|ME6211|TPS74801|LDK120|XC6206|SGM2212|RT9013)/i;
  for (const comp of Object.values(graph.components)) {
    if (comp.category !== 'ic') continue;
    if (!ldoPattern.test(`${comp.partName} ${comp.value}`)) continue;

    const inPins = findPinsByNamePattern(graph, comp.designator, /^(VIN|IN|VDD_IN|VI)$/i);
    const outPins = findPinsByNamePattern(graph, comp.designator, /^(VOUT|OUT|VO)$/i);
    if (inPins.length === 0 || outPins.length === 0) continue;

    const inRail = getRailByName(graph, inPins[0].netName);
    const outRail = getRailByName(graph, outPins[0].netName);
    if (!inRail || !outRail || inRail.nominalVoltageV === null || outRail.nominalVoltageV === null) continue;

    const dropoutV = Number((inRail.nominalVoltageV - outRail.nominalVoltageV).toFixed(2));
    if (dropoutV >= 4.0) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'PWR-LDO-HIGH-DROPOUT-HEAT',
        domain: 'power_voltage',
        severity: 'warning',
        title: `LDO 芯片 ${comp.designator} (${comp.partName}) 压差过高（${inRail.nominalVoltageV}V → ${outRail.nominalVoltageV}V，ΔV=${dropoutV}V），存在严重发热风险`,
        designators: [comp.designator],
        nets: [inRail.netName, outRail.netName],
        evidence: `参考 TI BeagleBone AI-64 (P32 TPS74801 热耗校核规范)：线性稳压器功耗 P = (VIN - VOUT) × I_LOAD = ${dropoutV}V × I_LOAD，温升 ΔT = P × RθJA。在 ${dropoutV}V 压差下，仅 200mA 负载即可产生 ${(dropoutV * 0.2).toFixed(2)}W 热量，极易触发热关断或烤焦 PCB。`,
        recommendation: `若负载电流 >100mA，请将 ${comp.designator} 替换为高效率同步降压 DC-DC（如 MP1584 / TPS5430 / TLV62569），或在原理图旁标注最大允许电流与散热铺铜面积。`,
        autoFixable: false
      });
    }
  }
}

function checkSdCardPullups(graph: SemanticGraph, findings: ReviewFinding[]) {
  for (const comp of Object.values(graph.components)) {
    const txt = `${comp.partName} ${comp.value} ${comp.footprint}`.toUpperCase();
    const isSdSocket =
      (comp.category === 'connector' || comp.category === 'ic' || comp.category === 'unknown') &&
      /(MICRO[-_]?SD|TF[-_]?CARD|SD[-_]?CARD|SD[-_]?SLOT|SDMMC|TFCARD)/i.test(txt);
    if (!isSdSocket) continue;

    const sdSigPins = findPinsByNamePattern(graph, comp.designator, /^(CMD|DAT0|DAT1|DAT2|DAT3|SD_CMD|SD_D[0-3])$/i);
    if (sdSigPins.length === 0) continue;

    const activeNets = new Set<string>();
    let pulledUpCount = 0;

    for (const sp of sdSigPins) {
      const net = graph.nets[sp.netName];
      if (!net || net.pins.length < 2) continue;
      activeNets.add(sp.netName);

      const hasPullup = net.pins.some((peer) => {
        if (peer.designator === comp.designator) return false;
        const peerComp = graph.components[peer.designator];
        if (!peerComp || peerComp.category !== 'resistor') return false;
        const otherNets = Object.values(graph.componentNets[peerComp.designator] || {}).filter((n) => n !== sp.netName);
        return otherNets.some((n) => Boolean(getRailByName(graph, n)));
      });
      if (hasPullup) pulledUpCount++;
    }

    if (activeNets.size > 0 && pulledUpCount === 0) {
      findings.push({
        id: `F-${findings.length + 1}`,
        ruleId: 'SD-CARD-PULLUP-MISSING',
        domain: 'bus_protocol',
        severity: 'warning',
        title: `MicroSD / TF 卡座 ${comp.designator} 信号线（${Array.from(activeNets).join(', ')}）缺少上拉电阻`,
        designators: [comp.designator],
        nets: Array.from(activeNets),
        evidence: `参考乐鑫 ESP32-P4 (51kΩ)、ST STM32H747I (P10 47kΩ+EMIF06)、TI BeagleBone (P20 47kΩ+33Ω) 与 Radxa ROCK 5B (P26 10kΩ+22Ω) 规范，SD/TF 卡的 CMD 与 DAT0~DAT3 线均需上拉电阻至 SDIO 电源域，当前未检测到任何上拉电阻，极易导致读卡初始化/挂载失败。`,
        recommendation: `为 ${comp.designator} 的 ${Array.from(activeNets).join('、')} 各补接一颗 10kΩ~47kΩ 上拉电阻至对应 3.3V/1.8V SDIO 供电轨，并建议紧贴卡座加低容 ESD。`,
        autoFixable: true,
        suggestedPatch: {
          action: 'ADD_PULLUP_RESISTOR',
          params: { nets: Array.from(activeNets), powerNet: '3V3', resistanceOhms: 47000, lcscId: 'C25819' }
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

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function normalizeNetForTypo(name: string): string {
  return name
    .toUpperCase()
    .replace(/SCLK/g, 'SCK')
    .replace(/RESET/g, 'RST')
    .replace(/RES_N/g, 'RST_N')
    .replace(/[_-]/g, '');
}

/**
 * 检查单端悬空网标是否与板上另一条网标仅差 1~2 个字符（如 I2S_SCK vs I2S_SCLK、LCD_RST vs LCD_RES），
 * 这是人工和 AI 画原理图最高频的“跨区/跨页拼写断连”致命坑，原生 DRC 通常不报 Error。
 */
function checkSimilarSingletonNetTypos(graph: SemanticGraph, findings: ReviewFinding[]) {
  const powerAndGround = new Set([...graph.groundNets, ...graph.powerRails.map((r) => r.netName)]);
  const namedNets = Object.values(graph.nets).filter(
    (n) =>
      n.name &&
      !powerAndGround.has(n.name) &&
      !/^(\$1N|NET|N\$|NC|UNCONNECTED)/i.test(n.name) &&
      n.name.length >= 4
  );

  // Single-component nets (all pins belong to 1 component -> dangling single-ended net!)
  const singletons = namedNets.filter((n) => new Set(n.pins.map((p) => p.designator)).size === 1);
  const reportedPairs = new Set<string>();

  for (const sNet of singletons) {
    const sUp = sNet.name.toUpperCase();
    const sNorm = normalizeNetForTypo(sNet.name);
    for (const other of namedNets) {
      if (other.name === sNet.name) continue;
      const oUp = other.name.toUpperCase();
      // Ignore intentional differential / numbered bus siblings like USB_DP vs USB_DN, CC1 vs CC2, DAT0 vs DAT1
      if (
        (sUp.endsWith('P') && oUp.endsWith('N') && sUp.slice(0, -1) === oUp.slice(0, -1)) ||
        (sUp.endsWith('N') && oUp.endsWith('P') && sUp.slice(0, -1) === oUp.slice(0, -1)) ||
        (sUp.replace(/\d+$/, '') === oUp.replace(/\d+$/, '') && /\d+$/.test(sUp) && /\d+$/.test(oUp))
      ) {
        continue;
      }

      const oNorm = normalizeNetForTypo(other.name);
      const isAliasMatch = sNorm === oNorm;
      const isCloseTypo = !isAliasMatch && sUp.length >= 5 && oUp.length >= 5 && levenshtein(sUp, oUp) === 1;
      if (!isAliasMatch && !isCloseTypo) continue;

      const pairKey = [sNet.name, other.name].sort().join('::');
      if (reportedPairs.has(pairKey)) continue;
      reportedPairs.add(pairKey);

      const desList = Array.from(new Set([...sNet.pins.map((p) => p.designator), ...other.pins.map((p) => p.designator)]));
      findings.push({
        id: `NET-TYPO-${pairKey}`,
        ruleId: 'NET-TYPO-SIMILAR-SINGLETON',
        domain: 'bus_protocol',
        severity: 'critical',
        title: `疑似网标拼写不一致导致断连：单端网络 ${sNet.name} 与 ${other.name} 高度相似`,
        designators: desList,
        nets: [sNet.name, other.name],
        evidence: `网络 ${sNet.name} 仅连接了单个器件 (${sNet.pins.map((p) => p.designator).join(',')})，与板上另一条网络 ${other.name} 仅差 1 字符或属于常见缩写别名（如 SCK/SCLK、RST/RES），极可能是拼写笔误导致整条信号断连。`,
        recommendation: `请核对并统一两处网标名称（统一为 ${other.name} 或 ${sNet.name}），确保跨模块电气连通。`,
        autoFixable: false
      });
    }
  }
}

/**
 * 检查 AGND（模拟地）是否经 0Ω 电阻、磁珠或短接点单点桥接至主 GND。
 * 若原理图使用了 AGND 却忘了放桥接器件，音频/ADC 回路彻底浮空无声，原生 DRC 0 报错。
 */
function checkAgndBridge(graph: SemanticGraph, findings: ReviewFinding[]) {
  const agndName = Object.keys(graph.nets).find((n) => /^AGND$/i.test(n));
  const dgndName = Object.keys(graph.nets).find((n) => /^(GND|DGND)$/i.test(n));
  if (!agndName || !dgndName) return;

  const agndNet = graph.nets[agndName];
  const dgndNet = graph.nets[dgndName];
  const agndDevs = new Set(agndNet.pins.map((p) => p.designator));
  const dgndDevs = new Set(dgndNet.pins.map((p) => p.designator));

  let hasBridge = false;
  for (const des of agndDevs) {
    if (!dgndDevs.has(des)) continue;
    const comp = graph.components[des];
    if (!comp) continue;
    const isZeroOhm = comp.category === 'resistor' && comp.resistanceOhms !== undefined && comp.resistanceOhms <= 10;
    const isBeadOrInductor =
      comp.category === 'inductor' || /^(FB|L|NT|JP|SB|SH)\d+/i.test(des) || /0Ω|0R|BEAD|SHORT|TIE/i.test(`${comp.value} ${comp.partName}`);
    if (isZeroOhm || isBeadOrInductor) {
      hasBridge = true;
      break;
    }
  }

  if (!hasBridge) {
    findings.push({
      id: 'PWR-AGND-UNBRIDGED',
      ruleId: 'PWR-AGND-UNBRIDGED',
      domain: 'power_voltage',
      severity: 'critical',
      title: `模拟地 ${agndName} 孤立浮空：未检测到与主地 ${dgndName} 的 0Ω 电阻/磁珠单点桥接`,
      designators: Array.from(agndDevs).slice(0, 6),
      nets: [agndName, dgndName],
      evidence: `原理图同时存在 ${agndName} 与 ${dgndName} 两个地网络，但两者之间未检测到 0Ω 电阻、磁珠或 Net-Tie 单点桥接器件。实板将导致模拟/音频地回路完全断路，麦克风或高精度 ADC 无法工作。`,
      recommendation: `在 ${agndName} 与 ${dgndName} 之间就近补接一颗 0Ω 电阻（0402/0603）或铁氧体磁珠实现单点接地桥接。`,
      autoFixable: false
    });
  }
}

/**
 * 检查经上拉电阻（或 5V LED+电阻）引入的跨压域灌电风险：
 * 例如将 3.3V MCU 的 I2C/GPIO 引脚上拉到了 5V 电源轨（或 5V LED 经 CHRG# 灌电至 3.3V IO）。
 */
function checkPullupCrossDomain(graph: SemanticGraph, findings: ReviewFinding[]) {
  const powerAndGround = new Set([...graph.groundNets, ...graph.powerRails.map((r) => r.netName)]);

  for (const net of Object.values(graph.nets)) {
    if (powerAndGround.has(net.name)) continue;

    // Find lowest-voltage active IC connected directly to this signal net
    const lowIcs: Array<{ designator: string; nomV: number; rail: string; partName: string }> = [];
    for (const p of net.pins) {
      const comp = graph.components[p.designator];
      if (!comp || comp.category !== 'ic') continue;
      if (/TXS010|TXB010|UM3204|RS010|NLSX4378|SN74AXC|SN74LVC|74HCT|ADUM|PC817|ISO|USBLC6|PRTR5V|SRV05|TPD[24]E|PESD|ESD\d|SMF05|TVS/i.test(`${comp.partName} ${comp.value}`)) {
        continue;
      }
      const vDom = graph.componentVoltages[comp.designator];
      if (!vDom || vDom.nomV > 3.6) continue;
      // Only flag low-voltage MCU/SoC/digital ICs (<= 3.6V)
      if (!/\b(ESP32|STM32|NRF5[234]|RP2040|GD32|CH32|ATMEGA|RK35|TDA4|I2C|EEPROM|INA219|SHT3)/i.test(`${comp.partName} ${comp.value}`)) {
        continue;
      }
      lowIcs.push({ designator: comp.designator, nomV: vDom.nomV, rail: vDom.rail, partName: comp.partName });
    }
    if (lowIcs.length === 0) continue;

    // Check if any pull-up resistor (<= 100k) or LED on this net pulls up directly to a higher voltage rail (>= low.nomV + 1.2V)
    const lowest = lowIcs.sort((a, b) => a.nomV - b.nomV)[0];
    for (const p of net.pins) {
      const comp = graph.components[p.designator];
      if (!comp) continue;
      if (comp.category !== 'resistor' && comp.category !== 'led') continue;
      // Skip large divider resistors (>= 100k) on ADC sense nets (intentional resistor dividers)
      if (comp.category === 'resistor' && /ADC|SENSE|DIV|MEAS|VBAT/i.test(net.name)) continue;

      const otherNets = Object.values(graph.componentNets[comp.designator] || {}).filter((n) => n !== net.name);
      for (const otherNetName of otherNets) {
        const rail = getRailByName(graph, otherNetName);
        if (!rail || rail.nominalVoltageV === null) continue;
        if (rail.nominalVoltageV - lowest.nomV >= 1.2) {
          findings.push({
            id: `PWR-PULLUP-CROSS-${comp.designator}-${net.name}`,
            ruleId: 'PWR-PULLUP-CROSS-DOMAIN',
            domain: 'power_voltage',
            severity: 'critical',
            title: `跨压域上拉灌电风险：${comp.designator} 将网络 ${net.name} 上拉至 ${rail.netName}(${rail.nominalVoltageV}V)，而 ${lowest.designator} 仅工作在 ${lowest.nomV}V`,
            designators: [comp.designator, lowest.designator],
            nets: [net.name, rail.netName],
            evidence: `${comp.designator} (${comp.value || comp.partName}) 将信号网 ${net.name} 连接至高压轨 ${rail.netName} (${rail.nominalVoltageV}V)，但该网络直连低压芯片 ${lowest.designator} (${lowest.partName}, 供电 ${lowest.rail}=${lowest.nomV}V)。高阻/开漏态下高压轨将通过 ${comp.designator} 向低压 IO 灌入过压电流，存在锁死或烧毁风险。`,
            recommendation: `将 ${comp.designator} 的上拉电源改接至与 ${lowest.designator} 同压域的 ${lowest.rail} (${lowest.nomV}V)，或增加电平隔离（如 N-MOS / 双向电平转换器）。`,
            autoFixable: false
          });
          break;
        }
      }
    }
  }
}

function checkUsbSeriesResistors(graph: SemanticGraph, findings: ReviewFinding[]) {
  const usbNetRegex = /^(USB_?D[PNM]|USB_?D[+-]|USBD[PN]|D[+-]_?USB)/i;
  for (const [netName, net] of Object.entries(graph.nets)) {
    if (!usbNetRegex.test(netName)) continue;
    for (const pin of net.pins) {
      const comp = graph.components[pin.designator];
      if (!comp || comp.category !== 'resistor') continue;
      const ohms = comp.resistanceOhms;
      if (ohms !== undefined && ohms > 68) {
        findings.push({
          id: `USB-SERIES-R-HIGH-${comp.designator}`,
          ruleId: 'USB-SERIES-RESISTOR-OUT-OF-RANGE',
          domain: 'usbc_power_interface',
          severity: 'critical',
          title: `USB 差分线串联电阻 ${comp.designator} 阻值过大 (${comp.value} / ${ohms}Ω，标准应为 22Ω~33Ω)`,
          designators: [comp.designator],
          nets: [netName],
          evidence: `电阻 ${comp.designator} (${comp.partName}, ${comp.value}) 串联在 USB 数据网络 ${netName} 上，实测阻值 ${ohms}Ω 远超 USB Full-Speed 串联匹配标准值 (22Ω~33Ω，常见误选原因为把 4 位编码 2700=270Ω 误当作 27Ω)。实板将导致 USB 信号严重衰减、枚举失败。`,
          recommendation: `请将 ${comp.designator} 替换为 22Ω 或 27Ω 贴片电阻（注意 27Ω 编码为 27R0/270J，而非 2700）。`,
          autoFixable: false
        });
      }
    }
  }
}

function checkTransistorPinShort(graph: SemanticGraph, findings: ReviewFinding[]) {
  const transistorRegex =
    /\b(AO340\d|SI230\d|2N7002|BSS138|DMG230\d|IRLML\d+|S8050|S8550|MMBT390[46]|SS8050|SS8550|MOSFET|PMOS|NMOS)\b/i;

  for (const comp of Object.values(graph.components)) {
    const text = `${comp.partName} ${comp.value} ${comp.footprint}`;
    const isTransistor =
      comp.category === 'mosfet' || /^Q\d+$/i.test(comp.designator) || transistorRegex.test(text);
    if (!isTransistor) continue;

    const drainNets = new Set<string>();
    const sourceNets = new Set<string>();
    const gateNets = new Set<string>();

    for (const [netName, net] of Object.entries(graph.nets)) {
      for (const p of net.pins) {
        if (p.designator !== comp.designator) continue;
        const pn = p.pinName.toUpperCase();
        if (/^(D|DRAIN|C|COLLECTOR)$/i.test(pn)) drainNets.add(netName);
        else if (/^(S|SOURCE|E|EMITTER)$/i.test(pn)) sourceNets.add(netName);
        else if (/^(G|GATE|B|BASE)$/i.test(pn)) gateNets.add(netName);
      }
    }

    for (const dNet of drainNets) {
      if (sourceNets.has(dNet)) {
        findings.push({
          id: `MOSFET-DS-SHORTED-${comp.designator}`,
          ruleId: 'MOSFET-DS-SHORTED',
          domain: 'part_selection_polarity',
          severity: 'critical',
          title: `${comp.designator} (${comp.partName || comp.value}) 漏极(D)/集电极(C)与源极(S)/发射极(E)短接在同一网络 ${dNet}`,
          designators: [comp.designator],
          nets: [dNet],
          evidence: `网表显示 ${comp.designator} 的 D/C 引脚与 S/E 引脚同时连接在网络 ${dNet}（常见原因为旋转器件后未按实测引脚坐标布线，导致导线穿芯将两脚短接），将导致开关失效或电源切换路径彻底断开。`,
          recommendation: `请断开 ${comp.designator} 的穿芯短接线，确认 D(漏极) 与 S(源极) 分别连接至正确的上游电源与下游输出网络（如 P-MOS 电源切换应为 D=VBAT、S=VSYS、G=VBUS+下拉）。`,
          autoFixable: false
        });
      }
    }

    for (const gNet of gateNets) {
      if (sourceNets.has(gNet)) {
        findings.push({
          id: `MOSFET-GS-SHORTED-${comp.designator}`,
          ruleId: 'MOSFET-GS-SHORTED',
          domain: 'part_selection_polarity',
          severity: 'error',
          title: `${comp.designator} (${comp.partName || comp.value}) 栅极(G)/基极(B)与源极(S)/发射极(E)短接在 ${gNet}`,
          designators: [comp.designator],
          nets: [gNet],
          evidence: `网表显示 ${comp.designator} 的控制端 (G/B) 与参考端 (S/E) 处于同一网络 ${gNet}（Vgs=0V / Vbe=0V），晶体管将被永久关断无法导通。`,
          recommendation: `请核对 ${comp.designator} 的引脚编号与布线，将控制信号正确连接至 G/B 脚。`,
          autoFixable: false
        });
      }
    }
  }
}

export function runDeterministicAudit(graph: SemanticGraph, sourceLabel: string): AuditReport {
  const findings: ReviewFinding[] = [];

  checkUsbcCcPulldown(graph, findings);
  checkMultiPowerInputBackfeed(graph, findings);
  checkUsbDataEsdProtection(graph, findings);
  checkUsbSeriesResistors(graph, findings);
  checkIcSupplyCompatibility(graph, findings);
  checkCapacitorVoltageMargin(graph, findings);
  checkPartCategoryMismatch(graph, findings);
  checkLedPolarity(graph, findings);
  checkTransistorPinShort(graph, findings);
  checkI2cPullups(graph, findings);
  checkUartCrossover(graph, findings);
  checkCrossVoltageDomainSignals(graph, findings);
  checkPullupCrossDomain(graph, findings);
  checkAgndBridge(graph, findings);
  checkSimilarSingletonNetTypos(graph, findings);
  checkLevelShifterRailOrder(graph, findings);
  checkLdoHighDropoutThermal(graph, findings);
  checkSdCardPullups(graph, findings);
  checkMcuDecoupling(graph, findings);
  checkStm32VcapPin(graph, findings);
  checkEsp32EnRcDelay(graph, findings);
  checkCrystalLoadCaps(graph, findings);
  checkMissingMetadata(graph, findings);

  // Enterprise readability & 8-vendor schematic standards audit (score + design notes + optional style tips)
  const styleAudit = runEnterpriseStyleAudit(graph);

  const counts = {
    critical: findings.filter((f) => f.severity === 'critical').length,
    error: findings.filter((f) => f.severity === 'error').length,
    warning: findings.filter((f) => f.severity === 'warning').length,
    info: findings.filter((f) => f.severity === 'info').length
  };

  return {
    tool: 'SchGuard-AI',
    version: '1.4.0',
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

interface NativeDrcPrimitiveRef {
  name?: string;
  primitiveId?: string;
}

interface NativeDrcViolation {
  type?: string;
  rule?: string;
  primitives?: NativeDrcPrimitiveRef[];
}

/**
 * 将嘉立创 EDA 原生严格 DRC 违规（如 MISSFOOTPRINT / MISSDEVICE / SHOWDANDLING / ATTRMATCHCODE）
 * 强制并入 SchGuard-AI 审计报告与健康评分，防止“转不了 PCB 却拿高分”的假绿盲区。
 */
export function mergeNativeDrcViolations(
  report: AuditReport,
  nativeDrcViolations?: unknown[]
): AuditReport {
  if (!Array.isArray(nativeDrcViolations) || nativeDrcViolations.length === 0) {
    return report;
  }

  const extraFindings: ReviewFinding[] = [];
  let scorePenalty = 0;

  for (let i = 0; i < nativeDrcViolations.length; i++) {
    const item = nativeDrcViolations[i] as NativeDrcViolation;
    const rawType = String(item?.type ?? '').toLowerCase();
    const rule = String(item?.rule ?? 'UNKNOWN').toUpperCase();
    const names = Array.isArray(item?.primitives)
      ? item.primitives
          .map((p) => String(p?.name ?? p?.primitiveId ?? '').trim())
          .filter(Boolean)
      : [];
    const targetList = names.length > 0 ? names : ['未命名图元'];

    if (rawType === 'fatalerror' || rule === 'MISSFOOTPRINT' || rule === 'MISSDEVICE') {
      scorePenalty += 10;
      extraFindings.push({
        id: `EDA-DRC-FATAL-${rule}-${i + 1}`,
        ruleId: `EDA-DRC-${rule}`,
        domain: 'native_drc',
        severity: 'critical',
        title: `原生严格 DRC 致命错误 [${rule}]：${targetList.join(', ')} 缺少器件或 PCB 封装`,
        designators: targetList,
        nets: [],
        evidence: `嘉立创 EDA 原生 DRC 返回 ${item.type}/${rule}。缺失器件属性或 PCB 封装将直接导致无法转 PCB 与贴片生产。`,
        recommendation:
          '严禁在原理图中放置无封装纯符号。请通过 eda.lib_Device.search 检索真实立创商城器件（带 deviceUuid + libraryUuid）原地替换并重跑 DRC。',
        autoFixable: false
      });
    } else if (rawType === 'error' || rule === 'SHOWDANDLING' || rule === 'SHOWFLOATING' || rule === 'CHECKFLOATPIN') {
      scorePenalty += 6;
      const isDangling = rule === 'SHOWDANDLING' || rule === 'SHOWFLOATING' || rule === 'CHECKFLOATPIN';
      extraFindings.push({
        id: `EDA-DRC-ERR-${rule}-${i + 1}`,
        ruleId: `EDA-DRC-${rule}`,
        domain: 'native_drc',
        severity: 'error',
        title: isDangling
          ? `原生严格 DRC 断连/悬空错误 [${rule}]：${targetList.join(', ')}`
          : `原生严格 DRC 错误 [${rule}]：${targetList.join(', ')}`,
        designators: targetList,
        nets: [],
        evidence: isDangling
          ? `嘉立创 EDA 原生 DRC 返回 ${item.type || 'warn'}/${rule}，存在悬空导线或引脚未接通（常见原因为对带 .5 半格小数的引脚坐标做了 Math.round 四舍五入或盲猜坐标）。`
          : `嘉立创 EDA 原生 DRC 返回 error/${rule}，存在断连、悬空线头、引脚冲突或未标 No-Connect 等语法错误。`,
        recommendation: isDangling
          ? '请直接使用 getAllPinsByPrimitiveId() 返回的原始浮点坐标（严禁四舍五入）重新连接对应引脚，确保 SHOWDANDLING / SHOWFLOATING 严格为 0。'
          : '检查对应引脚连线、T 型节点或补充 No-Connect 标记，确保原生严格 DRC 归零。',
        autoFixable: false
      });
    } else {
      scorePenalty += 2;
      extraFindings.push({
        id: `EDA-DRC-WARN-${rule}-${i + 1}`,
        ruleId: `EDA-DRC-${rule}`,
        domain: 'native_drc',
        severity: 'warning',
        title: `原生 DRC 警告 [${rule}]：${targetList.join(', ')}`,
        designators: targetList,
        nets: [],
        evidence: `嘉立创 EDA 原生 DRC 返回 ${item.type || 'warn'}/${rule}（常见原因为修改了元件参数/阻值但未匹配真实立创物料编码）。`,
        recommendation: '核对对应器件的立创料号与参数是否一致，避免 BOM 下单错料。',
        autoFixable: false
      });
    }
  }

  const merged = [...extraFindings, ...report.findings];
  const nextScore = Math.max(0, (report.summary.readabilityScore ?? 100) - scorePenalty);

  return {
    ...report,
    summary: {
      ...report.summary,
      readabilityScore: nextScore,
      findingsTotal: merged.length,
      critical: merged.filter((f) => f.severity === 'critical').length,
      error: merged.filter((f) => f.severity === 'error').length,
      warning: merged.filter((f) => f.severity === 'warning').length,
      info: merged.filter((f) => f.severity === 'info').length,
      autoFixableCount: merged.filter((f) => f.autoFixable).length
    },
    findings: merged
  };
}
