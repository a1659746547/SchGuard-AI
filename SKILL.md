---
name: schguard-ai
description: >-
  Run deep schematic semantic review, power-tree/voltage-domain analysis, and
  transactional auto-fix closed-loop verification on JLCEDA Pro / EasyEDA Pro
  projects via SchGuard-AI CLI. Use before ordering PCBs or after AI-generated
  schematic edits to catch functional bugs missed by native DRC.
---

# SchGuard-AI Skill

使用 `SchGuard-AI` 对嘉立创 EDA 专业版原理图进行打板前深度语义排雷与闭环修复。

## 核心命令

1. **检查嘉立创 EDA CLI 连接状态**
   ```bash
   schguard doctor
   ```
2. **查看当前打开的 EDA 会话**
   ```bash
   schguard sessions
   ```
3. **提取语义图、电源树与功能子电路切片**
   ```bash
   schguard inspect --session <session-id>
   ```
4. **执行深度电气审图（支持实时会话或离线网表）**
   ```bash
   schguard audit --session <session-id> --format markdown
   ```

## 执行规范
- 默认以只读模式执行 `inspect` / `audit`，不修改用户当前打开的 `origin:user` 工程。
- 自动修复功能（M3 起）必须在生成 Patch Plan 与快照后执行，并强制重跑原生严格 DRC 复验。
