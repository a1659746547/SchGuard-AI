#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { EdaBridge } from './eda/bridge.js';
import { parseProtel2Netlist } from './eda/netlist.js';
import { buildSemanticGraph } from './graph/semantic-graph.js';
import { runDeterministicAudit } from './rules/engine.js';
import { renderMarkdownReport } from './report/markdown.js';

function parseArgs(argv: string[]) {
  const command = argv[0] || 'help';
  const flags: Record<string, string> = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = 'true';
      }
    }
  }
  return { command, flags };
}

function printHelp() {
  console.log(`SchGuard-AI v0.1.0 — 嘉立创 EDA 跨手册深度语义审图与自动修复闭环 Agent

Usage:
  schguard doctor                                检查本机嘉立创 EDA CLI 与桥接状态
  schguard sessions                              列出当前运行中的嘉立创 EDA 会话
  schguard inspect --session <id>                从实时会话提取语义图、电源树与子电路切片
  schguard inspect --netlist <file.net>          从离线 Protel2 网表提取语义图与电源树
  schguard audit   --session <id> [--format markdown|json] [--out <file>]
  schguard audit   --netlist <file.net> [--format markdown|json] [--out <file>]
`);
}

async function loadGraphFromFlags(flags: Record<string, string>) {
  if (flags.netlist) {
    const absPath = path.resolve(flags.netlist);
    if (!fs.existsSync(absPath)) {
      throw new Error(`网表文件不存在: ${absPath}`);
    }
    const raw = fs.readFileSync(absPath, 'utf8');
    const parsed = parseProtel2Netlist(raw);
    const graph = buildSemanticGraph(parsed, path.basename(absPath));
    return { graph, source: absPath };
  }

  if (flags.session) {
    const bridge = new EdaBridge(flags.eda);
    const snap = await bridge.captureSessionSnapshot(flags.session);
    if (!snap.protel2Netlist.trim()) {
      throw new Error(`会话 ${flags.session} 未返回有效网表，请确认已打开原理图文档。`);
    }
    const parsed = parseProtel2Netlist(snap.protel2Netlist);
    const graph = buildSemanticGraph(parsed, snap.projectName);
    return { graph, source: `session:${flags.session} (${snap.projectName})` };
  }

  throw new Error('请提供 --session <session-id> 或 --netlist <file.net>');
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));

  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }

  const bridge = new EdaBridge(flags.eda);

  if (command === 'doctor') {
    const res = await bridge.doctor();
    console.log(JSON.stringify(res, null, 2));
    if (!res.envelope.ok || !res.envelope.value?.connected) {
      process.exitCode = 1;
    }
    return;
  }

  if (command === 'sessions') {
    const res = await bridge.listSessions();
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === 'inspect') {
    const { graph } = await loadGraphFromFlags(flags);
    console.log(JSON.stringify(graph, null, 2));
    return;
  }

  if (command === 'audit') {
    const { graph, source } = await loadGraphFromFlags(flags);
    const report = runDeterministicAudit(graph, source);
    const format = (flags.format || 'markdown').toLowerCase();
    const output = format === 'json' ? JSON.stringify(report, null, 2) : renderMarkdownReport(report);

    if (flags.out) {
      const outPath = path.resolve(flags.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, output, 'utf8');
      console.log(`审查报告已保存至: ${outPath}`);
    } else {
      console.log(output);
    }
    return;
  }

  console.error(`未知命令: ${command}`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`[SchGuard-AI Error] ${(err as Error).message}`);
  process.exitCode = 1;
});
