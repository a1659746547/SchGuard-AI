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
4. **执行深度电气审图（支持实时会话、离线网表与 10 家全球模型厂商）**
   ```bash
   schguard audit --session <session-id> --format html --out reports/audit.html
   ```
5. **执行事务化自动修复与闭环复验（先预览，再安全写回，失败自动回滚）**
   ```bash
   schguard fix --session <session-id> --dry-run
   schguard fix --session <session-id> --apply --export-png
   ```

## 执行规范
- 默认以只读模式执行 `inspect` / `audit`，不修改用户当前打开的 `origin:user` 工程。
- 自动修复前务必先 `--dry-run` 确认 Patch Plan，写回后自动保存快照并强制通过原生严格 DRC 门禁复验，触发冲突时自动原子回滚。
