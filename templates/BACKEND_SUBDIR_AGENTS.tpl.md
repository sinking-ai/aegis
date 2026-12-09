# {{PROJECT_NAME}} — {{SUBDIR}}/ 后端专属规范卡（目录物理隔离）

> 本文件仅在 AI 代理进入 `{{SUBDIR}}/` 后端目录工作时生效；前端 CSS/React 规则不在此加载，跨端契约请以仓库根 `AGENTS.md` 为准。

## 1. 后端分层与并发安全红线
- **整洁架构向内依赖**：`domain / ports / usecase` 内核严禁反向 `import` ORM/Web 框架/配置/跨模块私有模型，实现只在程序入口（Composition Root）注入；复杂业务从里往外写，**无业务规则的纯查询（`query/`）不硬塞三层**；写权限与 `ScopeGuard` 下沉至 `usecase / Service` 并做到 `Fail-Closed`。
- **任务边界锁**：中大型/并行任务动笔前先运行 `aegis task lock --allow <目录>`，完成后跑 `aegis task verify -- "<测试命令>"`。
- **SQL 四禁与幂等迁移**：迁移中严禁新增 `TRIGGER`、`FUNCTION / PROCEDURE`、`LOCK TABLE` 与高频表外键；新增 `.sql` 必须同次注册进迁移清单且空库/存量库双向幂等。
- **短事务净空与显式锁/零值**：写事务必须带短超时与退避重试，闭包内严禁发起 HTTP / LLM / 存储 I/O 或 `O(N^2)` 循环；批量锁按主键升序；`SKIP LOCKED` 禁跨状态 `OR`；ORM 写非零默认值的零值（`false`/`0`）必须显式指定字段。
- **限流与熔断**：仅最外层队列维护重试；遇 `401 / 403 / 400` 强制 `0` 重试快速熔断；等待前置任务释放重槽位；外部存储强制 `https://`；严禁跳过执行返 `200`。

## 2. 本目录后端 L1–L3 验证
- **L1（静态与构建）**：语言静态检查/构建 + 根目录 `aegis check --staged`
- **L2（真实 DB 与独立进程）**：同引擎真实 PostgreSQL/MySQL 迁移重放 + 零值落盘 + 独立进程三样本实测
- **L3（多角色与并发压测）**：跨租户 `403` 闭环 + `30~50` 并发对撞压测

## 3. 提交规范
- 使用 `feat(backend): ...`、`fix(backend): ...`、`db(...): ...`、`refactor(backend): ...`（重构与修复严格分两次提交，禁止 `fix bug` / `update` 等水词）。
