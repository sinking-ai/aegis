---
name: task-breakdown
description: 执行 Aegis 任务接单消歧、S/M/L 复杂度分级、只读勘探三必查、自底向上原子拆单、四要素派单卡与中途止损重规划（Re-plan Stop-Loss）流程。接到中大型、跨端或高危研发任务动笔前使用。
---

# Task Breakdown & Pre-Execution Scoping (Aegis)

1. **先消歧义再定级（`S / M / L`）**
   - 需求口径有歧义、涉及删改存量数据、权限不明确或需要新增第三方依赖时，**先问用户再动手**。
   - `S 级`（1~2 文件，无表/契约变化）：锁边界直改，不做机械大拆；
   - `M 级`（单端 3~8 文件）：拆为 `3~5` 个可验证步骤；
   - `L 级`（跨端 / DB 迁移 / `>1500` 行巨石 / 并发锁重构）：拆为多笔独立原子 Commit；并行 Subagent/Swarm 的写入 `allowed_paths` 必须正交不重叠。

2. **动笔前只读勘探三必查（禁止没看家底先排计划）**
   - 读仓库根 `AGENTS.md`（及对应子目录 `AGENTS.md`），找出要复用的唯一公共标准件；
   - 查目标函数/表/接口的上下游调用链爆炸半径；
   - 查待改文件行数水位：若 `>1,500` 行且需大改，第 1 个子任务先拆成“抽离子文件纯 `refactor` 提交”。

3. **按「可独立验证的原子提交」自底向上拆单**
   - 顺序：`1. 前置纯 refactor（按需，0 行为变化）` ➔ `2. 幂等 SQL 迁移与跨端接口契约` ➔ `3. 后端实现（复杂业务按 Domain+单测 ➔ Ports ➔ UseCase ➔ 外层 infra/handler ➔ 入口组装「从里往外写」；无业务规则的纯查询 query/ 豁免硬塞三层）+ L2/L3` ➔ `4. 前端实现 + L2/L3`。
   - 为自己或派生子代理写出**四要素派单卡**：`① 目标与指定标准件`、`② allowed_paths / forbidden_paths`、`③ 专项红线`、`④ DoD 与校验命令`；动笔前执行 `aegis task lock --name "<子任务>" --allow "<allowed_paths>"` 激活写前物理锁（派单给子代理时可附带 `AEGIS_ALLOWED_PATHS` 与 `AEGIS_SUBAGENT_LOCK=1`）。

4. **一步一验 & 三大止损熔断（Re-plan Stop-Loss）**
   - 每步完运行 `aegis task verify -- "<校验命令>"` 记录绑定当前 Diff 的实测通过凭据；交付提交后运行 `aegis task unlock`；
   - 一旦遇到 **① 现实假设推翻**、**② 同一报错连修 2 次未过**、**③ 必须突破原 `allowed_paths` 或改全局壳/新加依赖**，立即停手重规划或向用户请示，严禁硬打补丁；
   - 准备暂停、执行 `/compact` 或换新窗口接手前，运行 `aegis handoff save --summary "..." --next "..."` 将当前进度、锁单与待办写入跨窗口胶囊，由 `SessionStart` / `PreInvocation` 自动接续。
