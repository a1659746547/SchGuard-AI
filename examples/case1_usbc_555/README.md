# 案例 1（正常场景）：Type-C 锂电 555 呼吸灯板（5 类致命隐性坑）

## 场景说明
一块包含 Type-C 5V 输入、TP4056 锂电池充电管理、拨动总开关与 555 呼吸灯驱动的典型板卡。
原生原理图 DRC 可保持 0 Error，但人为埋入了 5 类会导致**打板变砖或上电烧板**的隐性逻辑硬伤：
1. `USB1.CC1 / CC2` 漏接独立 `5.1kΩ` 下拉电阻（C-to-C 线无 5V 供电）；
2. 单节锂电 `VBAT → SW1 → VCC (3.0~4.2V)` 直驱最低工作电压 `4.5V` 的 `NE555DR`（锂电不起振）；
3. `VBUS_5V` 输入滤波电容 `C1` 误选 `4V` 耐压规格（过压击穿）；
4. 定时电容 `C5` 因模糊搜库误绑保险丝封装 `F0805`（选型张冠李戴）；
5. 充电指示灯 `LED1` 阳阴极反接（常灭）。

## 运行命令

```bash
# 1. 深度审图并输出 Markdown 报告
node dist/src/cli.js audit --netlist examples/case1_usbc_555/board.net --format markdown

# 2. 结合跨手册 LLM（离线 mock 或任意已配置厂商如 deepseek）输出 HTML 报告
node dist/src/cli.js audit --netlist examples/case1_usbc_555/board.net --provider mock --format html --out reports/case1.html

# 3. 预览事务自动修复补丁计划（Dry-Run）
node dist/src/cli.js fix --netlist examples/case1_usbc_555/board.net --dry-run

# 4. 在本地嘉立创 EDA 专业版真机跑通 5 坑自动修图 + 冲突自动回滚闭环
node scripts/e2e-live-demo.mjs
```

## 预期结果
- 电源树自动推导：`VBUS_5V (5V) → U1(TP4056) → VBAT (3.7V) → SW1 → VCC (3.7V)`；
- 审图 100% 检出全部 5 类（6 条）Critical 缺陷；
- Dry-Run 生成 6 项可执行补丁（2 项补 5.1kΩ 下拉 + 3 项安全重建替换 + 1 项 180° 翻转 LED）；
- 真机 E2E 闭环执行后达成：`Critical 5 → 0`，原生严格 DRC `0 Error / 0 Warning`。
