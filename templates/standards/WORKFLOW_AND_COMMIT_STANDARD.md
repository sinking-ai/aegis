# 三大研发工作流 SOP 与代码提交硬规范（Workflow & Commit Standard）

> 不管做**新功能开发**、**缺陷修复**还是**结构重构**，所有 AI Agent 与人类开发者均必须遵守本流程；提交报文与工作区洁净度由 `PreToolUse`、`aegis check --staged` 与 `.githooks/commit-msg` 物理把关。

---

## 一、三大研发工作流标准作业程序（SOP）

### 1. 新功能开发 SOP（`feat` 四步法）
1. **境界与契约先行**：动笔前先列出本次 `allowed_paths` 与 `forbidden_paths`（纯后端锁前端目录，纯前端锁后端与全局壳）；涉及前后端联调先对齐接口路径、字段类型与显式状态枚举；未经用户审批严禁在依赖清单私加第三方包。
2. **查表复用唯一标准件（拒绝塞进巨石文件）**：先读仓库根 `AGENTS.md` 复用已有标准入口；若必须改动 `> 1,500` 行存量文件，仅在原文件留薄胶水（净增 `<= +30` 行），新功能逻辑拆入独立职责子文件。
3. **全状态完备实现**：
   - 后端补齐 `Service` 层权限与作用域守卫（`Fail-Closed`）、短事务超时、幂等迁移及注册；
   - 前端实现正常态 + 空态 + 错误局部降级态 + `0`/`false` 精准渲染 + 竞态取消。
4. **按端验收后交付**：按对应 `L2 / L3` 清单实测并如实标注最高实测等级。

### 2. 缺陷修复 SOP（`fix` 四步法）
1. **先复现、定根因（严禁表面擦屁股）**：必须先复现问题并定位产生故障的第一现场。后端脏数据在后端生成源头与数据迁移清洗，严禁前端写正则打补丁，严禁后端吞错或跳过执行直接返回 `200`。
2. **最小爆炸半径（严禁借修 Bug 夹带重构）**：修复仅改动定位根因所需的最小范围文件，严禁顺手全局格式化、重命名无关符号或改动全局壳文件；若发现旧结构实在无法干净下刀，**必须先停下来提一笔纯 `refactor` Commit，再提一笔纯 `fix` Commit**。
3. **横向同类扫雷**：修好当前缺陷后，立即排查同一模块或共享同一张表/同一标准件的上下游调用方是否存在同类隐患。
4. **强制补齐防回归测试**：每一次缺陷修复**必须**附带能精准复现原问题（修前失败、修后通过）的自动化单元测试或端到端回归验证，并清理调试断点（`debugger` / `breakpoint()`）。

### 3. 结构重构隔离 SOP（`refactor` 三不准）
1. **外部契约 100% 不变**：只调整文件拆分、公共函数抽离或依赖解耦，不改变接口路由、返回值结构、错误码语义与可见业务行为。
2. **严禁夹带私货**：重构提交中严禁同时“顺手修一个 Bug”或“顺便加一个新需求”（`aegis check-commit` 会直接拦截含混提描述的 `refactor` 报文）。
3. **先验证回归测试绿灯再重构**：确保已有单测或行为基准全绿后再切小步拆分，拆完立即复跑验证一致。

---

## 二、Git 工作区与代码提交硬规范

### 1. 工作区与暂存区纪律
- **单一主工作区 + `git worktree`**：并行分支统一通过 `git worktree add` 派生，禁止本机拷贝多份过期目录；严禁创建 `*_copy.*` / `*_bak.*`。
- **精准暂存，拒绝无脑 `git add .`**：提交前必须执行 `git status --short` 与 `git diff --check`，按文件路径显式 `git add <file1> <file2>`，严禁混入 `.env`、`id_rsa`、临时调试脚本、未解决冲突标记（`<<<<<<<`）或断点残留。

### 2. Commit Message 格式强制规范（物理校验）
所有手工提交必须符合 Conventional Commits：

```text
<type>(<scope>): <subject>

[可选正文：说明为什么要这样改、改动了哪条边界、达到了哪级 L1/L2/L3 验收]
```

| 允许 `type` | 适用场景 | 推荐 `scope` 示例 |
| :--- | :--- | :--- |
| `feat` | 新功能开发 | `backend` / `frontend` / `api` / `auth` / `upload` |
| `fix` | 缺陷修复（必须含根因定位与回归测试） | `backend` / `frontend` / `db` / `ui` / `concurrency` |
| `refactor` | 纯结构重构（严禁混入新功能或修复） | `core` / `services` / `components` |
| `perf` | 性能优化与并发锁调优 | `db` / `worker` / `web` |
| `security` | 权限守卫、验签、XSS/注入防护、脱敏修复 | `auth` / `storage` / `web` |
| `db` | 数据库迁移脚本与索引变更（注意不可含业务大改） | `migrations` / `schema` |
| `test` | 补充或修复自动化测试（禁止削弱断言） | `api` / `e2e` / `unit` |
| `docs` / `build` / `ci` / `chore` / `revert` | 文档、构建、CI 流水线、工程配置或回滚 | `aegis` / `ci` / `deps` |

- **正例（放行）**：
  - `feat(backend): add short-tx timeout and key-ordered batch lock`
  - `fix(frontend): abort stale tenant query on tab switch`
  - `refactor(upload): extract direct upload scheduler without behavior change`
- **反例（`PreToolUse` 与 `.githooks/commit-msg` 直接物理拒绝）**：
  - `fix bug` / `fix: bug` / `fix(api): update` / `wip` / `修改` / `更新`（无具体对象与意图的敷衍水词）
  - `update login flow`（缺少 `<type>:` 前缀）
  - `refactor(core): split file and fix auth bug`（违反原子分提铁律，重构夹带修 Bug）
  - 首行超过 `72` 个字符

### 3. 提交前 5 步标准动作
1. 核查修改边界与上下游调用方爆炸半径（`aegis review --packet`）。
2. 执行 `aegis check --staged`（零依赖红线 + 内核断网开源扫描 `0` 报错）。
3. 跑通对应端 `L1` 构建/类型检查与防回归测试（及变更要求的 `L2/L3` 实测）。
4. 调用物理只读 `code-auditor` 审查 `git diff` 拿到 `APPROVED (0 Blocker)` 并运行 `aegis review --stamp`。
5. 执行 `git commit -m "<type>(<scope>): <subject>"`（自动触发 `.githooks/pre-commit` 与 `.githooks/commit-msg` 双重物理核验）。
