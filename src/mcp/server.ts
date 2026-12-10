import fs from 'node:fs';
import path from 'node:path';
import {
  checkPinMapDrift,
  generateBspPinMap,
  renderPinMapDriftMarkdown,
  renderPinMapHeader,
  renderPinMapMarkdown
} from '../bsp/pinmap-generator.js';
import { EdaBridge } from '../eda/bridge.js';
import { parseEprj3Offline } from '../eda/eprj3.js';
import { clearHighlightsOnCanvas, highlightFindingsOnCanvas } from '../eda/highlight.js';
import { parseProtel2Netlist } from '../eda/netlist.js';
import { buildPatchPlan } from '../fix/patch-planner.js';
import { buildSemanticGraph } from '../graph/semantic-graph.js';
import { renderDesignGuideMarkdown } from '../knowledge/vendor-patterns.js';
import { renderMutationReportMarkdown, runMutationSelfProof } from '../benchmark/mutation-suite.js';
import { renderMarkdownReport } from '../report/markdown.js';
import { mergeCanvasAestheticAudit } from '../rules/canvas-aesthetic.js';
import { mergeNativeDrcViolations, runDeterministicAudit, runFullAuditWithStyle } from '../rules/engine.js';
import type { CanvasGeometrySnapshot, SemanticGraph } from '../types.js';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export const MCP_TOOLS = [
  {
    name: 'schguard_sessions',
    description: '列出当前已打开的嘉立创 EDA 专业版活跃会话（含 sessionId、工程标题与来源）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'schguard_audit',
    description: '对嘉立创 EDA 实时会话、离线 .eprj3 工程或 Protel2 网表执行深度电气审图、跨 8 大厂规范审计与原生 DRC 门禁检查。',
    inputSchema: {
      type: 'object',
      properties: {
        session: { type: 'string', description: '嘉立创 EDA 活跃会话 ID' },
        eprj3: { type: 'string', description: '离线 .eprj3 目录或 .esch2 文件路径' },
        netlist: { type: 'string', description: 'Protel2 网表文件路径' },
        styleAudit: { type: 'boolean', description: '是否启用第 7 域跨 8 大厂可读性审计（默认 true）' },
        format: { type: 'string', enum: ['markdown', 'json'], description: '输出格式（默认 markdown）' }
      }
    }
  },
  {
    name: 'schguard_fix_plan',
    description: '生成事务化自动修复 Patch Plan（Dry-Run 预览，不修改原工程），列出所有可自动修复的缺陷与补丁动作。',
    inputSchema: {
      type: 'object',
      properties: {
        session: { type: 'string', description: '嘉立创 EDA 活跃会话 ID' },
        eprj3: { type: 'string', description: '离线 .eprj3 路径' },
        netlist: { type: 'string', description: 'Protel2 网表路径' }
      }
    }
  },
  {
    name: 'schguard_highlight',
    description: '在嘉立创 EDA 原理图画布上用红/橙色虚线警示框高亮标记审图发现的问题器件（支持 clear=true 一键清除）。',
    inputSchema: {
      type: 'object',
      required: ['session'],
      properties: {
        session: { type: 'string', description: '嘉立创 EDA 活跃会话 ID' },
        clear: { type: 'boolean', description: '设为 true 时仅清除已有的 SchGuard 高亮框' }
      }
    }
  },
  {
    name: 'schguard_pinmap',
    description: '从原理图语义图自动生成嵌入式软件开发 BSP 引脚连接与控制方式手册（Markdown）或可直接 #include 的 board_pins.h 头文件。',
    inputSchema: {
      type: 'object',
      properties: {
        session: { type: 'string', description: '嘉立创 EDA 活跃会话 ID' },
        eprj3: { type: 'string', description: '离线 .eprj3 路径' },
        netlist: { type: 'string', description: 'Protel2 网表路径' },
        format: { type: 'string', enum: ['markdown', 'header', 'json'], description: '输出格式（默认 markdown）' }
      }
    }
  },
  {
    name: 'schguard_pinmap_check',
    description: '双向软硬漂移校验：反向比对已有嵌入式头文件 (board_pins.h) 与最新原理图，揪出引脚号错位、有效电平反转、孤儿宏及漏定义信号。',
    inputSchema: {
      type: 'object',
      required: ['headerPath'],
      properties: {
        session: { type: 'string', description: '嘉立创 EDA 活跃会话 ID' },
        eprj3: { type: 'string', description: '离线 .eprj3 路径' },
        netlist: { type: 'string', description: 'Protel2 网表路径' },
        headerPath: { type: 'string', description: '待比对的现有 board_pins.h 头文件绝对路径' }
      }
    }
  },
  {
    name: 'schguard_guide',
    description: '查询跨 8 大厂（NVIDIA/乐鑫/ST/Nordic/树莓派/TI/Coral/Radxa）原理图工程设计 6 大支柱方法论。',
    inputSchema: {
      type: 'object',
      properties: {
        pillar: { type: 'string', description: '可选支柱过滤：architecture / layout / naming / circuits / drc / handoff' }
      }
    }
  },
  {
    name: 'schguard_mutate',
    description: '运行 SchGuard-AI 20 项硬件缺陷变异注入自证套件，实时验证引擎 Precision / Recall / F1 检出率。',
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['markdown', 'json'], description: '输出格式（默认 markdown）' }
      }
    }
  }
];

async function resolveGraphFromArgs(
  args: Record<string, unknown>
): Promise<{
  graph: SemanticGraph;
  source: string;
  nativeDrcViolations?: unknown[];
  canvasGeometry?: CanvasGeometrySnapshot;
}> {
  const eprj3 = typeof args.eprj3 === 'string' ? args.eprj3 : undefined;
  const netlist = typeof args.netlist === 'string' ? args.netlist : undefined;
  const session = typeof args.session === 'string' ? args.session : undefined;

  if (eprj3) {
    const absPath = path.resolve(eprj3);
    const parsed = parseEprj3Offline(absPath);
    return {
      graph: buildSemanticGraph(parsed.netlist, parsed.projectName),
      source: `eprj3:${absPath}`
    };
  }
  if (netlist) {
    const absPath = path.resolve(netlist);
    const raw = fs.readFileSync(absPath, 'utf8');
    return {
      graph: buildSemanticGraph(parseProtel2Netlist(raw), path.basename(absPath)),
      source: absPath
    };
  }
  if (session) {
    const bridge = new EdaBridge();
    const snap = await bridge.captureSessionSnapshot(session);
    return {
      graph: buildSemanticGraph(parseProtel2Netlist(snap.protel2Netlist), snap.projectName),
      source: `session:${session} (${snap.projectName})`,
      nativeDrcViolations: snap.nativeDrcViolations,
      canvasGeometry: snap.canvasGeometry
    };
  }
  throw new Error('请至少提供 session、eprj3 或 netlist 参数之一');
}

export async function handleMcpRequest(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
  const id = req.id ?? null;

  if (req.method === 'notifications/initialized' || req.method === 'notifications/cancelled') {
    return null;
  }

  if (req.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'schguard-ai', version: '1.2.0' }
      }
    };
  }

  if (req.method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (req.method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  }

  if (req.method === 'tools/call') {
    const params = req.params || {};
    const toolName = String(params.name || '');
    const args = (params.arguments && typeof params.arguments === 'object'
      ? params.arguments
      : {}) as Record<string, unknown>;

    try {
      let textOutput = '';

      if (toolName === 'schguard_sessions') {
        const bridge = new EdaBridge();
        const sessions = await bridge.listSessions();
        textOutput = JSON.stringify(sessions, null, 2);
      } else if (toolName === 'schguard_audit') {
        const { graph, source, nativeDrcViolations, canvasGeometry } = await resolveGraphFromArgs(args);
        const styleAudit = args.styleAudit !== false;
        let report = styleAudit ? runFullAuditWithStyle(graph, source) : runDeterministicAudit(graph, source);
        if (nativeDrcViolations && nativeDrcViolations.length > 0) {
          report = mergeNativeDrcViolations(report, nativeDrcViolations);
        }
        if (styleAudit && canvasGeometry) {
          report = mergeCanvasAestheticAudit(report, canvasGeometry);
        }
        textOutput = args.format === 'json' ? JSON.stringify(report, null, 2) : renderMarkdownReport(report);
      } else if (toolName === 'schguard_fix_plan') {
        const { graph, source } = await resolveGraphFromArgs(args);
        const report = runDeterministicAudit(graph, source);
        const plan = buildPatchPlan(report);
        textOutput = JSON.stringify(plan, null, 2);
      } else if (toolName === 'schguard_highlight') {
        const session = String(args.session || '');
        if (!session) throw new Error('schguard_highlight 需要 session 参数');
        const bridge = new EdaBridge();
        if (args.clear === true) {
          const cleared = await clearHighlightsOnCanvas(bridge, session);
          textOutput = JSON.stringify(cleared, null, 2);
        } else {
          const { graph, source, nativeDrcViolations } = await resolveGraphFromArgs(args);
          let report = runFullAuditWithStyle(graph, source);
          if (nativeDrcViolations && nativeDrcViolations.length > 0) {
            report = mergeNativeDrcViolations(report, nativeDrcViolations);
          }
          const hl = await highlightFindingsOnCanvas(bridge, session, report, true);
          textOutput = JSON.stringify(hl, null, 2);
        }
      } else if (toolName === 'schguard_pinmap') {
        const { graph } = await resolveGraphFromArgs(args);
        const pinReport = generateBspPinMap(graph);
        const fmt = String(args.format || 'markdown').toLowerCase();
        textOutput =
          fmt === 'json'
            ? JSON.stringify(pinReport, null, 2)
            : fmt === 'header'
              ? renderPinMapHeader(pinReport)
              : renderPinMapMarkdown(pinReport);
      } else if (toolName === 'schguard_pinmap_check') {
        const headerPath = String(args.headerPath || '');
        if (!headerPath || !fs.existsSync(headerPath)) {
          throw new Error(`找不到头文件: ${headerPath}`);
        }
        const { graph } = await resolveGraphFromArgs(args);
        const pinReport = generateBspPinMap(graph);
        const headerText = fs.readFileSync(headerPath, 'utf8');
        const drift = checkPinMapDrift(pinReport, headerText, path.basename(headerPath));
        textOutput = renderPinMapDriftMarkdown(drift);
      } else if (toolName === 'schguard_guide') {
        const pillar = typeof args.pillar === 'string' ? args.pillar : undefined;
        textOutput = renderDesignGuideMarkdown(pillar);
      } else if (toolName === 'schguard_mutate') {
        const mutReport = runMutationSelfProof();
        textOutput =
          args.format === 'json' ? JSON.stringify(mutReport, null, 2) : renderMutationReportMarkdown(mutReport);
      } else {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown MCP tool: ${toolName}` }
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: textOutput }]
        }
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: `Error: ${err instanceof Error ? err.message : String(err)}` }]
        }
      };
    }
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${req.method}` }
  };
}

/**
 * 启动零依赖 stdio MCP Server（同时兼容 Content-Length 帧与换行分隔 JSON-RPC 2.0 帧）。
 */
export function startStdioMcpServer(): void {
  let buffer = Buffer.alloc(0);
  let useContentLength = false;

  const sendMessage = (msg: JsonRpcResponse) => {
    const json = JSON.stringify(msg);
    if (useContentLength) {
      const len = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${len}\r\n\r\n${json}`);
    } else {
      process.stdout.write(`${json}\n`);
    }
  };

  const processMessage = async (rawJson: string) => {
    try {
      const req = JSON.parse(rawJson) as JsonRpcRequest;
      const resp = await handleMcpRequest(req);
      if (resp) sendMessage(resp);
    } catch (err) {
      sendMessage({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: `Parse error: ${err instanceof Error ? err.message : String(err)}` }
      });
    }
  };

  process.stdin.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);

    while (buffer.length > 0) {
      const headerIdx = buffer.indexOf('Content-Length:');
      if (headerIdx === 0) {
        useContentLength = true;
        const sepIdx = buffer.indexOf('\r\n\r\n');
        if (sepIdx === -1) break;
        const headerStr = buffer.subarray(0, sepIdx).toString('utf8');
        const match = headerStr.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.subarray(sepIdx + 4);
          continue;
        }
        const contentLen = Number.parseInt(match[1], 10);
        const bodyStart = sepIdx + 4;
        if (buffer.length < bodyStart + contentLen) break;
        const body = buffer.subarray(bodyStart, bodyStart + contentLen).toString('utf8');
        buffer = buffer.subarray(bodyStart + contentLen);
        void processMessage(body);
      } else {
        const nlIdx = buffer.indexOf('\n');
        if (nlIdx === -1) break;
        const line = buffer.subarray(0, nlIdx).toString('utf8').trim();
        buffer = buffer.subarray(nlIdx + 1);
        if (line) void processMessage(line);
      }
    }
  });
}
