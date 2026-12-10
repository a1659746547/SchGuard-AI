#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_BENCHMARK_CASES,
  renderBenchmarkMarkdown,
  runMultiModelBenchmark
} from './benchmark/runner.js';
import { renderMutationReportMarkdown, runMutationSelfProof } from './benchmark/mutation-suite.js';
import {
  checkPinMapDrift,
  generateBspPinMap,
  renderPinMapDriftMarkdown,
  renderPinMapHeader,
  renderPinMapMarkdown
} from './bsp/pinmap-generator.js';
import { EdaBridge } from './eda/bridge.js';
import { parseEprj3Offline } from './eda/eprj3.js';
import { clearHighlightsOnCanvas, highlightFindingsOnCanvas } from './eda/highlight.js';
import { startStdioMcpServer } from './mcp/server.js';
import { parseProtel2Netlist } from './eda/netlist.js';
import { EdaSessionFixDriver } from './fix/eda-executor.js';
import { buildPatchPlan } from './fix/patch-planner.js';
import { executeTransactionalFix } from './fix/transaction.js';
import { buildSemanticGraph } from './graph/semantic-graph.js';
import type { CanvasGeometrySnapshot, SemanticGraph } from './types.js';
import {
  SCHEMATIC_DESIGN_METHODOLOGY,
  VENDOR_REFERENCE_STANDARDS,
  renderDesignGuideMarkdown
} from './knowledge/vendor-patterns.js';
import {
  PROVIDER_PRESETS,
  listConfiguredProviders,
  resolveProvider,
  type ResolvedProviderConfig
} from './llm/providers.js';
import { enhanceAuditWithLlm } from './llm/reviewer.js';
import { renderHtmlReport } from './report/html.js';
import { renderMarkdownReport } from './report/markdown.js';
import { mergeCanvasAestheticAudit } from './rules/canvas-aesthetic.js';
import { mergeNativeDrcViolations, runDeterministicAudit, runFullAuditWithStyle } from './rules/engine.js';
import { applyNvidiaStyleAnnotations } from './style/nvidia-annotator.js';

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
  console.log(`SchGuard-AI v1.2.0 — 嘉立创 EDA 跨手册深度语义审图、事务修复、MCP 与软硬协同闭环 Agent

Usage:
  schguard mcp                                   启动零依赖 stdio MCP Server（支持 Claude Code / Cursor / Antigravity / Qoder）
  schguard doctor                                检查本机嘉立创 EDA CLI 与桥接状态
  schguard sessions                              列出当前运行中的嘉立创 EDA 会话
  schguard providers                             列出支持的 10 家全球模型厂商及环境变量配置状态
  schguard guide   [--pillar architecture|layout|naming|circuits|annotations|workflow] [--format markdown|json]
                                                 输出跨 8 大厂原理图工程设计方法论指南
  schguard pinmap  --session <id> | --netlist <file.net> | --eprj3 <dir_or_esch2>
                   [--format markdown|header|json] [--check <board_pins.h>] [--out <file>]
                                                 一键提取主控引脚映射/控制方式/board_pins.h，或反向校验固件引脚漂移
  schguard highlight --session <id> [--clear]    在嘉立创 EDA 画布上用红/橙框高亮定位审图缺陷器件（--clear 一键清除）
  schguard mutate  [--format markdown|json] [--out <file>]
                                                 运行 20 项硬件缺陷变异注入自证套件（输出 Precision / Recall / F1）
  schguard inspect --session <id> | --netlist <file.net> | --eprj3 <dir_or_esch2>
  schguard audit   --session <id> | --netlist <file.net> | --eprj3 <dir_or_esch2>
                   [--style-audit] [--provider <vendor|mock>] [--model <name>] [--api-key <key>] [--base-url <url>]
                   [--format markdown|html|json] [--out <file>]
  schguard fix     --session <id> [--dry-run | --apply] [--nvidia-style] [--simulate-conflict] [--export-png] [--out <result.json>]
  schguard fix     --netlist <file.net> | --eprj3 <dir_or_esch2> --dry-run [--out <plan.json>]
  schguard style   --session <id> [--title "PAGE TITLE"]  一键添加 NVIDIA 大厂风格虚线分区框、主标题与电源树/公式注释
  schguard benchmark [--providers all|mock|deepseek,qwen,...] [--model <name>] [--out <report.md>]
`);
}

async function loadGraphFromFlags(
  flags: Record<string, string>
): Promise<{
  graph: SemanticGraph;
  source: string;
  nativeDrcViolations?: unknown[];
  canvasGeometry?: CanvasGeometrySnapshot;
}> {
  if (flags.eprj3) {
    const absPath = path.resolve(flags.eprj3);
    const parsed = parseEprj3Offline(absPath);
    const graph = buildSemanticGraph(parsed.netlist, parsed.projectName);
    return { graph, source: `eprj3:${absPath} (${parsed.sheetFiles.length} sheets)` };
  }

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
    return {
      graph,
      source: `session:${flags.session} (${snap.projectName})`,
      nativeDrcViolations: snap.nativeDrcViolations,
      canvasGeometry: snap.canvasGeometry
    };
  }

  throw new Error('请提供 --session <session-id>、--eprj3 <path> 或 --netlist <file.net>');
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

  if (command === 'providers') {
    console.log('支持的 10 家全球模型厂商 (+ offline mock):\n');
    for (const p of Object.values(PROVIDER_PRESETS)) {
      const configured = p.id === 'mock' ? 'built-in' : process.env[p.apiKeyEnv] ? '✅ 已配置' : '⬜ 未配置';
      console.log(
        `  ${p.id.padEnd(10)} | ${p.vendorName.padEnd(26)} | 默认模型: ${p.defaultModel.padEnd(26)} | ENV: ${p.apiKeyEnv.padEnd(18)} | ${configured}`
      );
    }
    return;
  }

  if (command === 'inspect') {
    const { graph } = await loadGraphFromFlags(flags);
    console.log(JSON.stringify(graph, null, 2));
    return;
  }

  if (command === 'audit') {
    const { graph, source, nativeDrcViolations, canvasGeometry } = await loadGraphFromFlags(flags);
    let report =
      flags['style-audit'] === 'true'
        ? runFullAuditWithStyle(graph, source)
        : runDeterministicAudit(graph, source);

    if (nativeDrcViolations && nativeDrcViolations.length > 0) {
      report = mergeNativeDrcViolations(report, nativeDrcViolations);
    }
    if (flags['style-audit'] === 'true' && canvasGeometry) {
      report = mergeCanvasAestheticAudit(report, canvasGeometry);
    }

    if (flags.provider) {
      const providerConfig = resolveProvider(flags.provider, {
        apiKey: flags['api-key'],
        model: flags.model,
        baseUrl: flags['base-url']
      });
      report = await enhanceAuditWithLlm(graph, report, providerConfig);
    }

    const format = (flags.format || 'markdown').toLowerCase();
    const output =
      format === 'json'
        ? JSON.stringify(report, null, 2)
        : format === 'html'
          ? renderHtmlReport(report)
          : renderMarkdownReport(report);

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

  if (command === 'fix') {
    const { graph, source } = await loadGraphFromFlags(flags);
    const report = runDeterministicAudit(graph, source);
    const plan = buildPatchPlan(report);

    const applyMode = flags.apply === 'true';
    const dryRun = !applyMode || flags['dry-run'] === 'true';

    if ((flags.netlist || flags.eprj3) && applyMode) {
      throw new Error('离线网表 / 离线 .eprj3 模式仅支持 --dry-run 预览 Patch Plan；真实写回请使用 --session <session-id> --apply');
    }

    if (flags.netlist || flags.eprj3) {
      const text = JSON.stringify(plan, null, 2);
      if (flags.out) {
        const outPath = path.resolve(flags.out);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, text, 'utf8');
        console.log(`Patch Plan 已保存至: ${outPath}`);
      } else {
        console.log(text);
      }
      return;
    }

    const driver = new EdaSessionFixDriver(bridge, flags.session);
    const txResult = await executeTransactionalFix(plan, driver, {
      dryRun,
      simulateConflict: flags['simulate-conflict'] === 'true',
      snapshotDir: path.resolve('snapshots'),
      reportDir: path.resolve('reports'),
      exportPng: flags['export-png'] === 'true',
      strictDrcGate: true
    });

    const outJson = JSON.stringify(txResult, null, 2);
    if (flags.out) {
      const outPath = path.resolve(flags.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, outJson, 'utf8');
      console.log(`事务执行结果已保存至: ${outPath}`);
    } else {
      console.log(outJson);
    }

    if (txResult.status === 'committed' && flags['nvidia-style'] === 'true') {
      const freshSnap = await bridge.captureSessionSnapshot(flags.session);
      const freshGraph = buildSemanticGraph(parseProtel2Netlist(freshSnap.protel2Netlist), freshSnap.projectName);
      const styleRes = await applyNvidiaStyleAnnotations(bridge, flags.session, freshGraph, flags.title);
      console.error(`[SchGuard-AI] NVIDIA 大厂风格分区框与注释已应用: boxes=${styleRes.boxesDrawn}, drcErrors=${styleRes.drcErrors}`);
    }

    if (txResult.status === 'failed') {
      process.exitCode = 1;
    }
    return;
  }

  if (command === 'style') {
    if (!flags.session) {
      throw new Error('schguard style 需要指定实时嘉立创 EDA 会话：--session <session-id>');
    }
    const { graph } = await loadGraphFromFlags(flags);
    const res = await applyNvidiaStyleAnnotations(bridge, flags.session, graph, flags.title);
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  if (command === 'guide') {
    const pillar = flags.pillar;
    const fmt = (flags.format || 'markdown').toLowerCase();
    if (fmt === 'json') {
      const items = pillar
        ? SCHEMATIC_DESIGN_METHODOLOGY.filter((m) => m.pillar === pillar.toLowerCase())
        : SCHEMATIC_DESIGN_METHODOLOGY;
      console.log(JSON.stringify({ vendors: VENDOR_REFERENCE_STANDARDS, methodology: items }, null, 2));
    } else {
      console.log(renderDesignGuideMarkdown(pillar));
    }
    return;
  }

  if (command === 'mcp') {
    startStdioMcpServer();
    return;
  }

  if (command === 'mutate') {
    const mutReport = runMutationSelfProof();
    const fmt = (flags.format || 'markdown').toLowerCase();
    const output = fmt === 'json' ? JSON.stringify(mutReport, null, 2) : renderMutationReportMarkdown(mutReport);
    if (flags.out) {
      const outPath = path.resolve(flags.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, output, 'utf8');
      console.log(`变异注入自证报告已保存至: ${outPath}`);
    } else {
      console.log(output);
    }
    if (mutReport.falseNegatives > 0 || mutReport.falsePositives > 0) {
      process.exitCode = 1;
    }
    return;
  }

  if (command === 'highlight') {
    if (!flags.session) {
      throw new Error('schguard highlight 需要指定实时嘉立创 EDA 会话：--session <session-id>');
    }
    if (flags.clear === 'true') {
      const cleared = await clearHighlightsOnCanvas(bridge, flags.session);
      console.log(JSON.stringify(cleared, null, 2));
      return;
    }
    const { graph, source, nativeDrcViolations, canvasGeometry } = await loadGraphFromFlags(flags);
    let report = runFullAuditWithStyle(graph, source);
    if (nativeDrcViolations && nativeDrcViolations.length > 0) {
      report = mergeNativeDrcViolations(report, nativeDrcViolations);
    }
    if (canvasGeometry) {
      report = mergeCanvasAestheticAudit(report, canvasGeometry);
    }
    const hlRes = await highlightFindingsOnCanvas(bridge, flags.session, report, true);
    console.log(JSON.stringify(hlRes, null, 2));
    return;
  }

  if (command === 'pinmap') {
    const { graph } = await loadGraphFromFlags(flags);
    const bsp = generateBspPinMap(graph);
    const fmt = (flags.format || 'markdown').toLowerCase();

    if (flags.check) {
      const hdrPath = path.resolve(flags.check);
      if (!fs.existsSync(hdrPath)) {
        throw new Error(`待校验的固件头文件不存在: ${hdrPath}`);
      }
      const hdrContent = fs.readFileSync(hdrPath, 'utf8');
      const drift = checkPinMapDrift(bsp, hdrContent, path.basename(hdrPath));
      const output = fmt === 'json' ? JSON.stringify(drift, null, 2) : renderPinMapDriftMarkdown(drift);
      if (flags.out) {
        const outPath = path.resolve(flags.out);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, output, 'utf8');
        console.log(`软硬引脚漂移校验报告已保存至: ${outPath}`);
      } else {
        console.log(output);
      }
      if (!drift.inSync) process.exitCode = 1;
      return;
    }

    const output =
      fmt === 'json'
        ? JSON.stringify(bsp, null, 2)
        : fmt === 'header' || fmt === 'h' || fmt === 'c'
          ? renderPinMapHeader(bsp)
          : renderPinMapMarkdown(bsp);
    if (flags.out) {
      const outPath = path.resolve(flags.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, output, 'utf8');
      console.log(`嵌入式 BSP 引脚手册/头文件已生成: ${outPath}`);
    } else {
      console.log(output);
    }
    return;
  }

  if (command === 'benchmark') {
    const spec = flags.providers || 'all';
    let configs: ResolvedProviderConfig[] = [];
    if (spec === 'all') {
      configs = listConfiguredProviders();
      if (configs.length === 0) {
        console.log('未检测到任何已配置 API Key 的在线模型厂商，自动回退使用内置 mock 评测演示（可用 --providers deepseek,qwen 指定）。');
        configs = [resolveProvider('mock')];
      }
    } else {
      const ids = spec.split(',').map((s) => s.trim()).filter(Boolean);
      for (const id of ids) {
        configs.push(
          resolveProvider(id, {
            apiKey: flags['api-key'],
            model: ids.length === 1 ? flags.model : undefined,
            baseUrl: ids.length === 1 ? flags['base-url'] : undefined
          })
        );
      }
    }

    const benchReport = await runMultiModelBenchmark(configs, DEFAULT_BENCHMARK_CASES);
    const md = renderBenchmarkMarkdown(benchReport);

    if (flags.out) {
      const outPath = path.resolve(flags.out);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, md, 'utf8');
      const jsonPath = outPath.replace(/\.md$/i, '.json');
      fs.writeFileSync(jsonPath, JSON.stringify(benchReport, null, 2), 'utf8');
      console.log(`多模型评测报告已保存至:\n  Markdown: ${outPath}\n  JSON:     ${jsonPath}`);
    } else {
      console.log(md);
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
