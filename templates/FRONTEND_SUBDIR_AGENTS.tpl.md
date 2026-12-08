# {{PROJECT_NAME}} — {{SUBDIR}}/ 前端专属规范卡（目录物理隔离）

> 本文件仅在AI代理进入 `{{SUBDIR}}/` 前端目录工作时生效；数据库与后端规则不在此展开，跨端契约请以仓库根 `AGENTS.md` 为准。

## 1. 前端职责分层与红线
- **三层隔离**：`pages/`（views）负责路由编排；`services/`（api）是唯一请求与缓存失效出口；`components/` 只收 Props 与回调，**严禁在页面或展示组件内直接裸调 `fetch` / `axios`**。
- **严格类型契约**：业务 TypeScript 严禁新增无边界 `any`（确需第三方兼容豁免，同行必写 `// reason: <原因>`）。
- **精确值与显式状态渲染**：区分 `null/undefined` 与 `0` / `false`（禁 `val || '-'`，统一 `val ?? '-'`）；已清理/失效资源渲染后端显式状态枚举，**严禁前端写正则替后端脏数据擦屁股**。
- **全局壳与副作用隔离**：禁止顺手改全局壳文件（{{GLOBAL_SHELL_FILES}}）；严禁向 `document.body` / `document.documentElement` 挂载 `MutationObserver`；下线旧组件彻底删码，禁 `display: 'none'` 假删；禁提交 `debugger`。
- **交互韧性与竞态**：异步请求只锁局部按钮/卡片（禁全屏遮罩锁整页），切换筛选/租户必用 `AbortController` 取消旧请求。

## 2. 本目录前端 L1–L3 验证
- **L1（静态类型与构建）**：`npx tsc --noEmit && npm run build` + 根目录 `aegis check --staged`
- **L2（状态边界与竞态）**：实测正常态 + 空态 + `0`/`false` 渲染 + 报错局部降级 + 快速切换请求取消
- **L3（真实后端 E2E）**：连接真实后端联调多角色显隐与零 Console 报错

## 3. 提交规范
- 使用 `feat(frontend): ...`、`fix(frontend): ...`、`refactor(frontend): ...`（重构与修复严格分两次提交，禁止 `fix bug` / `update` 等水词）。
