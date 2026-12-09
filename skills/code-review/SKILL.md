---
name: code-review
description: 执行 Aegis 分端（后端/前端/全栈）研发工作流核对、代码提交规范校验、写审隔离审查与 L1/L2/L3 分级验收流程。
---

# Code Review, Workflow & Commit Verification (Aegis)

1. **核对本次任务工作流边界（`feat` / `fix` / `refactor`）**
   - `feat`：确认先查了唯一标准件、没增肥巨石文件（`<= +30` 行）、跨端契约同步；
   - `fix`：确认直击根因（无前端正则擦屁股或后端吞错）、最小爆炸半径、**已补齐防回归测试**；
   - `refactor`：确认外部行为 100% 不变且**未混入功能修改或修 Bug**（混提必须拆两次提交）。

2. **运行内核断网静态门禁、绑定实测凭据与提交规范预检**
   ```bash
   aegis task verify -- "<L1/L2 测试命令>"
   aegis check --staged
   aegis check-commit --message "<type>(<scope>): <subject>"
   ```
   （若尚未暂存，可先使用 `aegis check --all` 自检工作区全部改动；`aegis task verify` 会将测试通过凭据绑定到当前 Diff 哈希。）

3. **生成审查上下文包（可选快速汇总）**
   ```bash
   aegis review --packet
   ```

4. **调用独立物理只读审查官 `code-auditor`**
   - 严禁在当前编码会话中原地自审。
   - 必须通过 `invoke_subagent` 调用 `code-auditor`（或在独立只读会话中使用 `templates/code-auditor.md`）。
   - 只要报告中存在 `>= 1` 条 `[Blocker]`，必须回到编码流程逐条修复并重跑 `aegis check` 与二次复审。

5. **签发防漏审印章并解锁任务边界（当 `code-auditor` 输出 `APPROVED (0 Blocker)` 后）**
   ```bash
   aegis review --stamp --reviewer code-auditor
   aegis task unlock
   ```
   印章会绑定当前 Diff 的 SHA-256 哈希与最近实测通过凭据到 `.git/.aegis-stamp`；如果之后又改动了任何代码，旧印章自动失效。

6. **按所属端核对 `L1 / L2 / L3` 真实验收等级并如实汇报**
   - **后端 `L1–L3`**：`L1` 构建/静态门禁 ➔ `L2` 同引擎真实 DB 迁移与零值落盘 + 独立进程三样本 ➔ `L3` 多角色跨租户 `403` 闭环 + `30~50` 并发压测；
   - **前端 `L1–L3`**：`L1` `tsc --noEmit` + 打包/门禁 ➔ `L2` 正常/空态/`0`/`false`/报错局部降级/竞态取消 ➔ `L3` 真实后端联调 E2E + 多角色显隐与零 Console 异常。
