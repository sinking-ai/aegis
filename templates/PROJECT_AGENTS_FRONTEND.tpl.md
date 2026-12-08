# {{PROJECT_NAME}}（纯前端 / 客户端工程适配卡）

> 本仓库遵循全局工程、工作流与提交规范 `~/.aegis/ENGINEERING_STANDARD.md` 及前端专项标准；本文只声明本项目的前端边界、标准件入口与验收命令。

## 1. 仓库定位与边界
- **项目形态 / 技术栈**：`frontend` ｜ {{TECH_STACK}}
- **唯一权威工作区**：`{{REPO_PATH}}`（并行分支统一用 `git worktree`，禁止多副本开发）
- **有效前端目录**：{{ACTIVE_DIRS}}
- **永久冻结 / 禁止写入目录**：`legacy/`、`third_party/`、`test-reports/`（未经当轮明确授权严禁改动）
- **全局壳保护文件（改动需确认）**：{{GLOBAL_SHELL_FILES}}

## 2. 本项目「前端唯一公共标准件」清单（严禁造第二套）
| 能力域 | 本项目唯一标准入口 | 禁止的旁路写法 |
| :--- | :--- | :--- |
| 统一请求与鉴权注入 | `<填写 src/services/request.ts 与 api 模块>` | `<在 pages/ 或 components/ 内裸调 fetch / axios>` |
| 权限与菜单按钮守卫 | `<填写后端 permission_code 运行时守卫钩子>` | `<硬编码 username === 'admin' 或静态角色列表>` |
| 状态管理与缓存失效 | `<填写统一 Query/Store 失效入口>` | `<散落手动硬刷新或局部状态撕裂>` |
| 请求竞态取消与忙碌态 | `<填写 AbortController 封装与局部 Loading 组件>` | `<切换筛选不取消旧请求、全屏遮罩锁死整页>` |
| 跨端媒体与存储封装 | `<填写封面路径识别工具与安全 Storage 封装>` | `<混入非本端框架机制、往本地 Storage 塞大对象>` |

## 3. 本项目前端分级验收命令（L1 / L2 / L3）
- **L1（类型与构建门禁）**：`{{L1_CMD}}`
- **L2（状态边界与竞态实测）**：`<填写组件/页面集成测试：覆盖正常态 + 空态 + 0/false 渲染 + 接口报错局部降级 + AbortController 竞态取消>`
- **L3（真实联调 E2E）**：`<填写连接真实后端的多角色 E2E 脚本，核对权限按钮显隐、Console 0 报错与零内部术语泄漏>`

## 4. 接单拆单、工作流与代码提交约定
- **接单与拆单**：中大型任务先查上表标准件与上下游调用链再按 `S/M/L` 拆单（子代理 Brief 必带 `allowed_paths` 与 DoD 验证命令；连败 2 次或越界立即停手重规划）。
- **新功能 (`feat`)**：`pages / services / components` 职责隔离，禁止新增无边界 `any`，必须补全空/错/加载/降级态与 `0`/`false` 防误伤（用 `??` 替代 `||`）。
- **缺陷修复 (`fix`)**：严禁前端写正则替后端脏数据擦屁股；最小范围修改，严禁顺手改全局壳，**必须补齐防回归测试**；禁 `display: none` 假删旧面板与 `document.body` 全局监听。
- **结构重构 (`refactor`)**：保证 UI 行为与接口调用 100% 不变，严禁和业务修复/新功能混在同一次 `git commit`。
- **提交规范**：强制 `<type>(<scope>): <subject>`（如 `fix(ui): abort stale query on tab switch`），禁止 `fix bug`/`update`/`wip` 等水词；提交前必过 `aegis check --staged`、独立只读 `code-auditor` (`0 Blocker`) 与 `aegis review --stamp`。
