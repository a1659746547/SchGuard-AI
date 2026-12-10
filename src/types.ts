export type Severity = 'critical' | 'error' | 'warning' | 'info';

export type ComponentCategory =
  | 'usbc'
  | 'ic'
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'fuse'
  | 'led'
  | 'diode'
  | 'bjt'
  | 'mosfet'
  | 'switch'
  | 'connector'
  | 'crystal'
  | 'unknown';

export interface CanvasPinGeom {
  num: string;
  name: string;
  x: number;
  y: number;
}

export interface CanvasPartGeom {
  designator: string;
  name: string;
  x: number;
  y: number;
  rot: number;
  pins: CanvasPinGeom[];
}

export interface CanvasNetFlagGeom {
  net: string;
  x: number;
  y: number;
  rot: number;
}

export interface CanvasWireGeom {
  net: string;
  points: number[];
}

export interface CanvasTextGeom {
  content: string;
  x: number;
  y: number;
  fontSize: number;
}

export interface CanvasBoxGeom {
  x: number;
  y: number; // topLeftY
  w: number;
  h: number;
  lineType: number; // 1 = dashed
}

export interface CanvasGeometrySnapshot {
  parts: CanvasPartGeom[];
  netFlags: CanvasNetFlagGeom[];
  wires: CanvasWireGeom[];
  texts: CanvasTextGeom[];
  boxes: CanvasBoxGeom[];
}

export interface ParsedComponent {
  designator: string;
  footprint: string;
  value: string;
  partName: string;
  lcscId?: string;
  category: ComponentCategory;
  resistanceOhms?: number;
  capacitanceFarads?: number;
  voltageRatingV?: number;
  attributes: Record<string, string>;
}

export interface NetPinRef {
  designator: string;
  pinNumber: string;
  pinName: string;
  pinType: string;
}

export interface ParsedNet {
  name: string;
  pins: NetPinRef[];
}

export interface ParsedNetlist {
  components: ParsedComponent[];
  nets: ParsedNet[];
}

export interface PowerRail {
  netName: string;
  nominalVoltageV: number | null;
  minVoltageV: number | null;
  maxVoltageV: number | null;
  kind: 'ground' | 'power_input' | 'battery' | 'regulated' | 'switched' | 'unknown_power';
  sourceComponents: string[];
  sinkComponents: string[];
  upstreamRail?: string;
}

export interface SubcircuitSlice {
  id: string;
  name: string;
  domain: 'power_usbc' | 'charger_battery' | 'mcu_logic' | 'bus_interface' | 'driver_indicator' | 'misc';
  components: string[];
  nets: string[];
}

export interface SemanticGraph {
  projectName?: string;
  components: Record<string, ParsedComponent>;
  nets: Record<string, ParsedNet>;
  componentNets: Record<string, Record<string, string>>; // designator -> pinNumber -> netName
  powerRails: PowerRail[];
  groundNets: string[];
  componentVoltages: Record<string, { rail: string; minV: number; nomV: number; maxV: number }>;
  slices: SubcircuitSlice[];
  missingParamComponents: string[];
}

export interface ReviewFinding {
  id: string;
  ruleId: string;
  domain:
    | 'power_voltage'
    | 'usbc_power_interface'
    | 'component_margin'
    | 'bus_protocol'
    | 'part_selection_polarity'
    | 'mcu_minimal_system'
    | 'schematic_readability'
    | 'native_drc'
    | 'data_quality';
  severity: Severity;
  title: string;
  designators: string[];
  nets: string[];
  evidence: string;
  recommendation: string;
  autoFixable: boolean;
  sourceEngine?: 'deterministic' | 'llm' | 'hybrid';
  suggestedPatch?: {
    action: string;
    params: Record<string, unknown>;
  };
}

export interface LlmRunMetadata {
  providerId: string;
  vendorName: string;
  model: string;
  durationMs: number;
  promptTokens?: number;
  completionTokens?: number;
  llmFindingsAdded: number;
  specCardsInjected: string[];
  error?: string;
}

export interface AuditReport {
  tool: string;
  version: string;
  timestamp: string;
  source: string;
  llm?: LlmRunMetadata;
  summary: {
    componentCount: number;
    netCount: number;
    powerRailCount: number;
    sliceCount: number;
    readabilityScore?: number;
    findingsTotal: number;
    critical: number;
    error: number;
    warning: number;
    info: number;
    autoFixableCount: number;
  };
  designNotes?: string[];
  powerRails: PowerRail[];
  slices: SubcircuitSlice[];
  findings: ReviewFinding[];
}

export interface EdaCliEnvelope<T = unknown> {
  ok: boolean;
  value?: T;
  error?: {
    code: string;
    message: string;
    cause?: unknown;
  };
  logs?: string[];
  durationMs?: number;
}

export interface EdaSessionInfo {
  sessionId: string;
  renderId?: number;
  status?: string;
  headless?: boolean;
  origin: 'cli' | 'user' | string;
  path: string | null;
  title: string;
}

export interface EdaDoctorInfo {
  endpoint: string;
  connected: boolean;
  bridgeVersion: string | null;
  versionMatch?: boolean;
}
