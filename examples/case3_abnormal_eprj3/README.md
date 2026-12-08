# 案例 3（异常与边界场景）：离线 `.eprj3` 残缺工程、空图与冲突回滚

## 场景说明
验证 `SchGuard-AI` 在非理想异常工况下的鲁棒性与安全性：
1. **残缺/私有库 `.eprj3` 工程**（`broken_board.eprj3`）：包含缺少耐压与立创料号的私有符号 `C99`，同时 `USB1.CC1` 接了错误阻值 `10kΩ` 下拉电阻 `R1`、`USB1.CC2` 完全悬空；
2. **空原理图工程**（`empty_board.eprj3`）：0 器件 0 网络；
3. **写回冲突自动回滚**：通过 `--simulate-conflict` 注入故障，验证原子回滚恢复原工程。

## 运行命令

```bash
# 1. 离线直读残缺 .eprj3 工程目录并执行审图（无需启动 EDA 客户端）
node dist/src/cli.js audit --eprj3 examples/case3_abnormal_eprj3/broken_board.eprj3 --format markdown

# 2. 预览补丁计划：验证对错阻值 R1 (10kΩ) 生成原地替换 5.1kΩ 补丁，对悬空 CC2 生成新增 5.1kΩ 补丁
node dist/src/cli.js fix --eprj3 examples/case3_abnormal_eprj3/broken_board.eprj3 --dry-run

# 3. 离线直读空原理图工程（验证不崩溃、0 误报）
node dist/src/cli.js audit --eprj3 examples/case3_abnormal_eprj3/empty_board.eprj3 --format json
```

## 预期结果
- `broken_board.eprj3`：准确检出 `USBC-CC-MISSING (CC2)`、`USBC-CC-INVALID-PULLDOWN (R1=10kΩ)`，并对缺失耐压的 `C99` 触发保守降级提示 `DATA-MISSING-METADATA`（不编造参数）；
- `empty_board.eprj3`：正常返回 `componentCount=0, findingsTotal=0`，不报错不崩溃。
