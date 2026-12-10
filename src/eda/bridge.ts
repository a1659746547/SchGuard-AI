import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CanvasGeometrySnapshot, EdaCliEnvelope, EdaDoctorInfo, EdaSessionInfo } from '../types.js';

export interface DetectedEdaClient {
  executable: string;
  distribution: 'lceda-pro' | 'easyeda-pro';
  version?: string;
}

export interface SessionSnapshot {
  projectName: string;
  projectUuid?: string;
  schematicName?: string;
  pageName?: string;
  protel2Netlist: string;
  nativeDrcCount?: number;
  nativeDrcViolations?: unknown[];
  canvasGeometry?: CanvasGeometrySnapshot;
}

const KNOWN_WINDOWS_PATHS: Array<{ dist: 'lceda-pro' | 'easyeda-pro'; exe: string }> = [
  { dist: 'lceda-pro', exe: 'C:/Program Files/lceda-pro/lceda-pro.exe' },
  { dist: 'easyeda-pro', exe: 'C:/Program Files/easyeda-pro/easyeda-pro.exe' },
  { dist: 'lceda-pro', exe: path.join(process.env.LOCALAPPDATA || '', 'Programs/lceda-pro/lceda-pro.exe') },
  { dist: 'easyeda-pro', exe: path.join(process.env.LOCALAPPDATA || '', 'Programs/easyeda-pro/easyeda-pro.exe') }
];

function runProcess(
  executable: string,
  args: string[],
  timeoutMs = 30000
): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {
        // ignore kill error
      }
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr, timedOut });
    });
  });
}

function parseJsonEnvelope<T>(rawStdout: string): EdaCliEnvelope<T> {
  const trimmed = rawStdout.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: { code: 'EMPTY_RESPONSE', message: 'EDA CLI returned empty stdout.' }
    };
  }
  // Find the last JSON object line in case Chromium logs leaked into stdout
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
      try {
        return JSON.parse(lines[i]) as EdaCliEnvelope<T>;
      } catch {
        // continue trying full text
      }
    }
  }
  try {
    return JSON.parse(trimmed) as EdaCliEnvelope<T>;
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'JSON_PARSE_ERROR',
        message: `Failed to parse CLI JSON output: ${(err as Error).message}`
      }
    };
  }
}

export class EdaBridge {
  private client: DetectedEdaClient | null = null;

  constructor(private readonly explicitExecutable?: string) {}

  async detectClient(): Promise<DetectedEdaClient> {
    if (this.client) return this.client;

    const candidates: Array<{ dist: 'lceda-pro' | 'easyeda-pro'; exe: string }> = [];
    if (this.explicitExecutable) {
      const dist = this.explicitExecutable.toLowerCase().includes('easyeda') ? 'easyeda-pro' : 'lceda-pro';
      candidates.push({ dist, exe: this.explicitExecutable });
    }
    if (process.platform === 'win32') {
      for (const item of KNOWN_WINDOWS_PATHS) {
        if (item.exe && fs.existsSync(item.exe)) {
          candidates.push(item);
        }
      }
    }
    candidates.push({ dist: 'lceda-pro', exe: 'lceda-pro' });
    candidates.push({ dist: 'easyeda-pro', exe: 'easyeda-pro' });

    for (const c of candidates) {
      try {
        const res = await runProcess(c.exe, ['--help'], 15000);
        if (!res.timedOut && res.exitCode === 0 && /(Usage:|Commands:)/m.test(res.stdout)) {
          const match = res.stdout.match(/(?:JLCEDA|EasyEDA)\s+Pro\s+([0-9][0-9A-Za-z._-]*)/i);
          this.client = {
            executable: c.exe,
            distribution: c.dist,
            version: match ? match[1] : undefined
          };
          return this.client;
        }
      } catch {
        // try next candidate
      }
    }

    throw new Error(
      '未检测到嘉立创 EDA 专业版 CLI（lceda-pro / easyeda-pro v4.1.70+）。请确认已安装桌面客户端。'
    );
  }

  async doctor(): Promise<{ client: DetectedEdaClient; envelope: EdaCliEnvelope<EdaDoctorInfo> }> {
    const client = await this.detectClient();
    const res = await runProcess(client.executable, ['doctor'], 15000);
    return { client, envelope: parseJsonEnvelope<EdaDoctorInfo>(res.stdout) };
  }

  async listSessions(): Promise<EdaCliEnvelope<EdaSessionInfo[]>> {
    const client = await this.detectClient();
    const res = await runProcess(client.executable, ['session', 'list'], 15000);
    return parseJsonEnvelope<EdaSessionInfo[]>(res.stdout);
  }

  async invoke<T = unknown>(
    sessionId: string,
    code: string,
    args?: Record<string, unknown>,
    timeoutMs = 60000
  ): Promise<EdaCliEnvelope<T>> {
    const client = await this.detectClient();
    const tmpFile = path.join(os.tmpdir(), `schguard-invoke-${Date.now()}-${Math.random().toString(16).slice(2)}.js`);
    fs.writeFileSync(tmpFile, code, 'utf8');

    try {
      const cliArgs = [
        'invoke',
        '--session',
        sessionId,
        '--timeout',
        String(timeoutMs),
        '--code-file',
        tmpFile.replace(/\\/g, '/')
      ];
      if (args !== undefined) {
        cliArgs.push('--args', JSON.stringify(args));
      }
      const res = await runProcess(client.executable, cliArgs, timeoutMs + 5000);
      if (res.timedOut) {
        return {
          ok: false,
          error: { code: 'CLIENT_TIMEOUT', message: `CLI invoke exceeded ${timeoutMs}ms` }
        };
      }
      return parseJsonEnvelope<T>(res.stdout);
    } finally {
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        // ignore cleanup error
      }
    }
  }

  async captureSessionSnapshot(sessionId: string): Promise<SessionSnapshot> {
    const script = `
      const projectInfo = await eda.dmt_Project.getCurrentProjectInfo();
      const schInfo = await eda.dmt_Schematic.getCurrentSchematicInfo();
      const pageInfo = await eda.dmt_Schematic.getCurrentSchematicPageInfo();
      const protel2Netlist = await eda.sch_Netlist.getNetlist('Protel2');
      let drcViolations = [];
      try {
        const drc = await eda.sch_Drc.check(true, false, true);
        if (Array.isArray(drc)) drcViolations = drc;
      } catch (e) {}

      let canvasGeometry = undefined;
      try {
        const rawComps = (await eda.sch_PrimitiveComponent.getAll()) || [];
        const parts = [];
        const netFlags = [];
        for (const c of rawComps) {
          const ctype = c.getState_ComponentType ? String(c.getState_ComponentType()).toLowerCase() : '';
          if (ctype === 'netflag') {
            netFlags.push({
              net: String(c.getState_Net ? c.getState_Net() : c.getState_Name() || ''),
              x: Number(c.getState_X() || 0),
              y: Number(c.getState_Y() || 0),
              rot: Number(c.getState_Rotation() || 0)
            });
          } else {
            const rawPins = (await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(c.getState_PrimitiveId())) || [];
            parts.push({
              designator: String(c.getState_Designator() || ''),
              name: String(c.getState_Name() || ''),
              x: Number(c.getState_X() || 0),
              y: Number(c.getState_Y() || 0),
              rot: Number(c.getState_Rotation() || 0),
              pins: rawPins.map(p => ({
                num: String(p.getState_PinNumber() || ''),
                name: String(p.getState_PinName() || ''),
                x: Number(p.getState_X() || 0),
                y: Number(p.getState_Y() || 0)
              }))
            });
          }
        }
        const rawWires = (await eda.sch_PrimitiveWire.getAll()) || [];
        const wires = rawWires.map(w => ({
          net: String(w.getState_Net ? w.getState_Net() : ''),
          points: (w.getState_Line ? w.getState_Line() : []).flat().map(Number)
        }));
        const rawTexts = (await eda.sch_PrimitiveText.getAll()) || [];
        const texts = rawTexts.map(t => ({
          content: String(t.getState_Content() || ''),
          x: Number(t.getState_X() || 0),
          y: Number(t.getState_Y() || 0),
          fontSize: Number(t.getState_FontSize ? t.getState_FontSize() : 10)
        }));
        const rawRects = (await eda.sch_PrimitiveRectangle.getAll()) || [];
        const boxes = rawRects.map(r => ({
          x: Number(r.getState_TopLeftX() || 0),
          y: Number(r.getState_TopLeftY() || 0),
          w: Number(r.getState_Width() || 0),
          h: Number(r.getState_Height() || 0),
          lineType: Number(r.getState_LineType ? r.getState_LineType() : 0)
        }));
        canvasGeometry = { parts, netFlags, wires, texts, boxes };
      } catch (e) {}

      return {
        projectName: projectInfo ? (projectInfo.friendlyName || projectInfo.name || 'Untitled') : 'Untitled',
        projectUuid: projectInfo ? projectInfo.uuid : undefined,
        schematicName: schInfo ? schInfo.name : undefined,
        pageName: pageInfo ? pageInfo.name : undefined,
        protel2Netlist: protel2Netlist || '',
        nativeDrcCount: drcViolations.length,
        nativeDrcViolations: drcViolations,
        canvasGeometry
      };
    `;
    const res = await this.invoke<SessionSnapshot>(sessionId, script, undefined, 45000);
    if (!res.ok || !res.value) {
      throw new Error(
        `读取会话 ${sessionId} 快照失败: ${res.error?.code ?? 'UNKNOWN'} - ${res.error?.message ?? 'No data'}`
      );
    }
    return res.value;
  }
}
