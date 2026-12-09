<p align="left">
  <img src="./assets/logo.svg" width="60" height="60" alt="Aegis Logo" />
</p>

# Aegis（神盾）

[![License: MIT](https://img.shields.io/badge/License-MIT-18181B.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-10B981.svg)](./package.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-18181B.svg)](./package.json)
[![Platforms](https://img.shields.io/badge/Platform-macOS%20%7C%20Linux%20%7C%20Windows-0EA5E9.svg)](#六全宿主兼容矩阵与快速上手)

简体中文 | [English](./README.en.md)

> **让 AI 编程从“写完就炸、越改越乱、前后端串味、敷衍提交、原地自审走过场”，变成“分端定规、事中硬拦截、三大工作流闭环、内核断网检查、写审物理隔离盖章”。**

`aegis` 是一个 **「本地离线 CLI 工具 + 多端原生 Agent 插件（Plugin）」五合一套件**（面向 **Google Antigravity**、**Claude Code**、**Codex CLI**，兼容 Cursor / Windsurf / Git Hooks），把 **CLI 检测引擎 + PreToolUse 硬拦截钩子 + 常驻 Rules + 物理只读 Subagent + 按需 Skills + 双层自进化经验库** 打包为 **纯 Node.js（`>= 20`）零外部依赖、零 MCP 上下文底座税** 的工程护栏。

> **用户怎么用（只有 3 步）**：① 本机 `./install.sh` 装 1 次 ➔ ② 进仓库 `aegis init` 适配当前项目端形态 ➔ ③ 日常正常对话开发（自动写前拦错）+ 完工独立只读审查 + 踩坑通过 `aegis learn` 一键变成永久 `0-Token` 硬拦截！

---

## 一、Aegis 主要是解决了什么问题？（对比衬托）

光靠在 `AGENTS.md` / `CLAUDE.md` 里用自然语言“提醒 AI”，上下文一长模型照样会忘、会偷懒、会绕过规则。`aegis` 专门消灭下面 **7 类真实工程灾难**：

| 痛点场景 | 没有 Aegis 时（原生 AI 裸奔）的典型翻车 | 启用 Aegis 后的硬核解决方式 |
| :--- | :--- | :--- |
| **1. 越界乱改与屎山增肥** | 改后端问题顺手去前端写正则擦屁股；改局部组件顺手污染全局 `App.tsx` / 样式表；往几千行巨石文件继续塞几百行；图省事复制 `*_copy.py` | **永久冻结锁 + 动态任务白名单锁（`aegis task lock`）+ 全局壳文件弹窗审批**；存量 `>1,500` 行巨石文件单次净增硬封顶 **`+30` 行**；新建 `*_copy.*` / `*_bak.*` 直接物理拒写 |
| **2. 架构腐化与数据库死锁** | 领域层直接 `import` ORM/Web 框架/配置导致换库改不动；纯查询硬套五层透传代码；迁移乱加 `TRIGGER`/外键；拿 SQLite 内存单测冒充生产 DB | **整洁架构向内依赖守卫（`arch-guard`）**物理封杀内层逆向 `import` ORM/框架/配置/跨模块私有实现 + 纯查询 `query/` 豁免；**SQL 宪法四禁** + **孤儿迁移核验** + **Go 显式行锁拦截** + 后端专属 `L1–L3` |
| **3. 前端裸奔与前后端规范串味** | 纯前端项目生成一堆 SQL 短事务废话；Monorepo 改后端白载前端规范；组件层绕过统一封装裸调 `fetch`、满屏 `: any`、`val \|\| '-'` 吞掉 `0`、`display: none` 假删面板 | **按 `backend / frontend / fullstack` 物理拆端**，并在全栈前端子目录投放专属 `AGENTS.md`；静态门禁精准拦截业务裸 `any`、组件裸 `fetch`/`axios`、`document.body` 全局监听、`debugger` 与 `admin` 硬编码 |
| **4. 工作流失序与敷衍水词提交** | 修 Bug 顺手乱重构还漏补回归测试；提交信息直接写 `fix bug` / `update` / `wip`；甚至把重构和修功能塞在同一次百文件提交里，事后无法回滚 | **三大研发工作流 SOP（`feat` / `fix` / `refactor`）** + **`PreToolUse` 与 `.githooks/commit-msg` 双重拦截**：强校验 `<type>(<scope>): <subject>`，物理封杀 `fix bug`/`update`/`wip` 与 `refactor` 夹带 `fix` 混提，拦截冲突标记与调试断点 |
| **5. 重复造轮子与安全泄密** | 同一个存储/上传/限流/请求封装造出四五套并存；代码里写死 `sk-proj-` / `AKIA` / 私钥或明文 `http://` 存储端点 | **「90% 全局底座 + 10% 项目薄适配卡」**强制登记唯一标准件；写前毫秒级拦截明文密钥；`aegis doctor` 全机脱敏体检 |
| **6. AI 遇到报错“钻空子作弊”** | 提交被卡时偷偷执行 `git commit --no-verify` 或 `LEFTHOOK=0` 跳过检查；报错行顺手塞 `//nolint` / `@ts-ignore` / `eslint-disable` 强行消音 | `PreToolUse` 钩子**物理封杀 `--no-verify` 与 `LEFTHOOK=0`**；Diff 门禁拦截一切未附带明确 `reason:` / `原因:` 说明的 Linter 豁免注释 |
| **7. 原地自审走过场 & 检查工具外联** | 同一会话原地自审自我合理化放行；第三方扫描器偷偷把依赖图或代码特征发到外网 | **写审物理隔离**：独立只读 `code-auditor` + **SHA-256 防篡改印章**（`.git/.aegis-stamp`）；外部开源 CLI 全部关进系统内核断网沙盒（`sandbox-exec` / `unshare -rn`） |

---

## 二、前后端开发标准物理分离（按端裁剪，不再串味）

| 规范维度 | 后端专项标准（`scope=backend`） | 前端/客户端专项标准（`scope=frontend`） | 前后端协同标准（`scope=fullstack`） |
| :--- | :--- | :--- | :--- |
| **规则文档** | [BACKEND_STANDARD.md](./templates/standards/BACKEND_STANDARD.md) + `PROJECT_AGENTS_BACKEND.tpl.md` | [FRONTEND_STANDARD.md](./templates/standards/FRONTEND_STANDARD.md) + `PROJECT_AGENTS_FRONTEND.tpl.md` | [COLLABORATION_STANDARD.md](./templates/standards/COLLABORATION_STANDARD.md) + 根全栈适配卡 + `server/AGENTS.md` & `web/AGENTS.md` |
| **核心硬红线** | **整洁架构向内依赖**（`domain/ports/usecase` 禁 `import` ORM/框架/配置/跨模块私有模型，纯查询 `query/` 豁免）、SQL 四禁、孤儿迁移注册、短事务超时与零外调、`SKIP LOCKED` 索引、`401/403` 0 重试、`usecase/Service` 鉴权下沉、`https://` 端点 | `pages/services/components` 三层隔离、禁业务裸 `any`、禁组件裸 `fetch`/`axios`、`0/false` 用 `??` 防误伤、禁 `admin` 硬编码、禁 `body` 监听与 `display: none`、`AbortController` 竞态取消 | **根因归位**（严禁前端写正则替后端脏数据擦屁股）、禁双轨字段互盖、已清理资源显式枚举、跨端变更四同步 |
| **专属 `L1–L3` 验收** | `L1` 构建/门禁 ➔ `L2` 同引擎真实 DB 迁移与零值落盘 + 独立进程三样本 ➔ `L3` 多角色 `403` 闭环 + `30~50` 并发压测 | `L1` `tsc --noEmit` + 打包/门禁 ➔ `L2` 空态/`0`/`false`/局部报错降级/`AbortController` 竞态 ➔ `L3` 真实后端 E2E + 多角色显隐核对 | 按变更涉及端同时满足对应标准与接口契约联调 |

执行 `aegis init` 时，CLI 会自动嗅探仓库特征（`--scope auto|backend|frontend|fullstack`）：**纯后端仓库不生成前端正则与前端 AST/壳路径，纯前端仓库完全剔除 `sql` 配置、Go 事务 AST 与 `gofmt`/`ruff` 钩子，全栈 Monorepo 自动在 `server/`、`backend/` 及 `web/`、`frontend/`、`client/`、`mobile/`、`miniapp/` 双向投放专属子目录 `AGENTS.md`**。

---

## 三、从接单拆解到规范提交：完整研发工作流 SOP

完整规则见 [TASK_BREAKDOWN_STANDARD.md](./templates/standards/TASK_BREAKDOWN_STANDARD.md) 与 [WORKFLOW_AND_COMMIT_STANDARD.md](./templates/standards/WORKFLOW_AND_COMMIT_STANDARD.md)，并已通过全局规则与钩子落地：

| 阶段 / 类型 | 必须执行的作业流程（SOP） | 硬约束与提交检查 |
| :--- | :--- | :--- |
| **`第 0 步：接单与拆单`<br>(`task-breakdown`)** | ① 先消歧义再按 **`S/M/L`** 分级 ➔ ② **只读三必查** ➔ ③ 自底向上拆单（后端复杂业务按 `Domain+单测 ➔ Ports ➔ UseCase ➔ 外层 ➔ 入口` 从里往外写；纯查询 `query/` 不硬塞三层）➔ ④ 运行 **`aegis task lock --allow ...`** 物理锁定本步写入目录 | 一步一验并用 `aegis task verify -- "<cmd>"` 绑定实测凭据；遇**假设推翻 / 连修 2 次未过 / 需越界**立即停手重规划 |
| **新功能开发 (`feat`)** | ① 先锁 `allowed_paths` 与跨端契约（禁私加依赖）➔ ② 查根 `AGENTS.md` 复用唯一标准件（触及 `>1500` 行老文件拆子文件，净增 `<=+30` 行）➔ ③ 正常/空/错/降级全状态实现 ➔ ④ 达标对应端 `L2/L3` 交付 | `<type>(<scope>): <subject>`（如 `feat(backend): ...`、`feat(frontend): ...`），首行 `<= 72` 字符 |
| **缺陷修复 (`fix`)** | ① 先复现定根因（严禁前端写正则替后端擦屁股或后端吞错返 `200`）➔ ② 最小爆炸半径修改（禁顺手重构或改全局壳）➔ ③ 同模块横向排雷 ➔ ④ **必须补齐防回归测试**并清零调试断点 | 必须说明修前问题对象（如 `fix(db): order batch lock updates by primary key`）；物理封杀 `fix bug` / `update` / `wip` / `修改` 等敷衍水词 |
| **结构重构 (`refactor`)** | ① 外部契约与业务行为 **100% 不变** ➔ ② 先跑绿已有回归基线再小步拆分 ➔ ③ **严禁在重构中顺手修 Bug 或加需求** | 强制与 `feat`/`fix` **拆为两次独立 `git commit`**；`refactor` 标题夹带 `fix bug` / `顺手修复` 等混提词会被门禁与 `code-auditor` 直接拦截 |

提交双道门禁：**① 事中 `PreToolUse` 钩子**（拦截 `git commit -m "fix bug"` 等违规报文及 `--no-verify`） + **② 仓库 `.githooks/commit-msg` & `pre-commit`**（校验提交报文、冲突标记 `<<<<<<<`、`debugger`/`breakpoint()` 及全部静态红线）。

---

## 四、四道纵深防线：每一层起到了什么作用？

```mermaid
flowchart LR
    L1["第 1 层: 分端适配卡 & SOP (事前立规)"] --> L2["第 2 层: PreToolUse 多协议钩子 (事中毫秒硬拦)"]
    L2 --> L3["第 3 层: check + check-commit (提交前断网守底)"]
    L3 --> L4["第 4 层: 只读 code-auditor + SHA-256 印章 (写审隔离)"]
```

| 防线层级 | 触发时机 | 起到的不可替代作用 |
| :--- | :--- | :--- |
| **第 1 层：分端规则与 SOP**<br>（`GLOBAL_AGENTS.md` + 根/子 `AGENTS.md`） | 会话启动 / 进入子目录时 | **“按端立规、指明唯一轮子、定好 feat/fix/refactor 动作顺序”**，全栈仓库用子目录 `AGENTS.md` 物理隔离前后端规则，省 Token 且不串味。 |
| **第 2 层：事中写前与提交前命令硬拦截**<br>（`PreToolUse` 多协议钩子） | 每次写文件或跑命令前（`< 5ms`） | **“当场按住 AI 的手”**：拦截冻结目录、拷贝文件、明文密钥；全局壳弹窗确认；物理封杀 `--no-verify`、`fix bug` 水词提交、`tach show` / `squawk upload` / `@latest`。 |
| **第 3 层：提交前内核断网双门禁**<br>（`aegis check` + `aegis check-commit`） | `git commit` 前 & CI 流水线 | **“就算上下文拉长模型全忘了，违规代码与水词提交也进不了历史”**：0 依赖扫描全端/后端/前端 diff 红线 + 提交报文规范 + 内核断网打包调用 `gitleaks`/`ast-grep`/`squawk`/`ruff`。 |
| **第 4 层：写审物理隔离与 SHA-256 印章**<br>（`code-auditor` + `aegis review --stamp`） | 编码完成准备交付前 | **“杜绝原地自审与审后偷改”**：全新只读审查官按端/按变更性质核查八大维度，输出 `0 Blocker` 后签发 `.git/.aegis-stamp`，审后偷改一行即作废。 |

---

## 五、仓库全景解剖：哪里是干什么的？

```text
aegis/
├── bin/aegis.mjs                      # 【总调度入口】CLI 路由器 (check / check-commit / review / init / doctor / install-global / hook)
├── core/                              # 【核心引擎层】纯 Node.js 标准库实现，0 第三方依赖
│   ├── hook-router.mjs                #   ├── [事中拦截] 兼容 Antigravity/MCP/Claude/Codex，写前硬拦 + 任务范围锁 + 整洁架构 + 提交报文
│   ├── arch-guard.mjs                 #   ├── [向内依赖] 0依赖整洁架构 import 方向守卫 (domain/ports/usecase 禁引 ORM/框架/配置/跨模块)
│   ├── task-scope.mjs                 #   ├── [任务范围] 动态 allowed_paths 写前物理锁与 Diff 绑定实测通过凭据 (.git/.aegis-verify.json)
│   ├── commit-check.mjs               #   ├── [提交校验] 强校验 <type>(<scope>): <subject>、反敷衍水词、反重构/修复混提
│   ├── verify-guardrails.mjs          #   ├── [分端门禁] 冲突/断点/密钥 + 任务边界 + 架构依赖 + 后端(SQL/锁) + 前端(any/fetch/observer) + 实测凭据
│   ├── offline-runner.mjs             #   ├── [物理断网] 注入防遥测变量并在 macOS sandbox-exec / Linux unshare -rn 下断网执行 CLI
│   ├── review-pack.mjs                #   ├── [审查印章] 生成审查上下文包（含任务锁与实测凭据状态），签发/核验 .git/.aegis-stamp
│   ├── learn.mjs                      #   ├── [自进化引擎] 双层沉淀(项目/全局~/.aegis/custom/)，软经验转 0-Token 物理拦截
│   ├── init-project.mjs               #   ├── [分端接入] 自动嗅探 backend/frontend/fullstack，生成专属适配卡、隔离卡与双 git hooks
│   ├── install-global.mjs             #   ├── [全局安装] 无损备份宿主配置，落地 ~/.aegis 并挂载三端（升级保留 custom/ 进化库）
│   └── doctor.mjs                     #   └── [安全体检] 只读排查三端挂载、脱敏密钥、全局沉淀条目数与沙盒状态
├── templates/                         # 【跨项目母版库】
│   ├── ENGINEERING_STANDARD.md        #   ├── 完整《全栈研发、多端协同、分级验收与独立 AI 审查通用规范》手册
│   ├── GLOBAL_AGENTS.md               #   ├── 6 段式精简全局指令（接单拆单/通用/后端/前端/协同/工作流与进化）
│   ├── standards/                     #   ├── 六件套分领域专项标准包
│   │   ├── TASK_BREAKDOWN_STANDARD.md #   │   ├── 接单消歧、S/M/L 分级、只读勘探、四要素派单卡与止损重规划
│   │   ├── BACKEND_STANDARD.md        #   │   ├── 纯后端红线与后端 L1–L3 验收标准
│   │   ├── FRONTEND_STANDARD.md       #   │   ├── 纯前端/客户端红线与前端 L1–L3 验收标准
│   │   ├── COLLABORATION_STANDARD.md  #   │   ├── 前后端协同契约、根因归位与四同步标准
│   │   ├── WORKFLOW_AND_COMMIT_STANDARD.md  ├── 新功能(feat) / 缺陷修复(fix) / 重构(refactor) SOP 与代码提交规范
│   │   └── SELF_EVOLUTION_STANDARD.md #   │   └── 双层自进化经验沉淀与软规则转 0-Token 硬门禁规范
│   ├── PROJECT_AGENTS*.tpl.md         #   ├── 分端项目根适配卡模板（纯后端 / 纯前端 / 全栈）
│   ├── BACKEND_SUBDIR_AGENTS.tpl.md   #   ├── 全栈仓库后端子目录（如 server/）物理隔离 AGENTS.md 模板
│   ├── FRONTEND_SUBDIR_AGENTS.tpl.md  #   ├── 全栈仓库前端子目录（如 web/）物理隔离 AGENTS.md 模板
│   ├── ast-rules-backend.yml / ast-rules-frontend.yml / universal-rules.yml  # 分端 AST 规则包
│   └── code-auditor.md / code-review-skill.md / task-breakdown-skill.md / aegis-learn-skill.md / guardrails.tpl.json
├── plugin.json & hooks.json           # 【原生插件外壳】供 Antigravity 直接识别挂载，跨平台动态定位 bin/aegis.mjs
├── rules/ & agents/ & skills/         # 【原生插件内容】全局规则、code-auditor 审查官与 code-review / task-breakdown / aegis-learn 三技能
├── index.mjs                          # 【编程导出接口】供 Node.js 脚本或 CI 流水线直接 import
├── install.sh & install.ps1           # 【跨平台安装器】macOS/Linux 与 Windows 一键安装脚本
└── test/aegis.test.mjs                # 【全链路自测】覆盖分端 init、commit 校验、前后端门禁、反误报、印章失效与隔离安装卸载
```

---

## 六、全宿主兼容矩阵与快速上手

| 宿主代理 / 环境 | 1. 全局与分端规则 | 2. `PreToolUse` 硬拦 | 3. 物理只读审查官 | 4. 提交门禁与报文核验 |
| :--- | :---: | :---: | :---: | :---: |
| **Google Antigravity** | 插件 `rules/AGENTS.md` + 子目录隔离 | 常规编辑 + `apply_edits` MCP + 命令 | `agents/code-auditor.md` | `aegis check` + `check-commit` |
| **Claude Code** | `~/.claude/CLAUDE.md` | 无损合并 `~/.claude/settings.json` | `~/.claude/agents/code-auditor.md` | `aegis check` + `check-commit` |
| **Codex CLI** | `~/.codex/AGENTS.md` + `high` 推理档 | 无损合并 `~/.codex/hooks.json` | 独立只读会话 + `review --packet` | `aegis check` + `check-commit` |
| **Cursor / 团队仓库** | 根 `AGENTS.md` + `web/AGENTS.md` | `.githooks/pre-commit` & `commit-msg` | `aegis review --packet` | `aegis check --staged` + `check-commit` |

```bash
# 1. 克隆仓库并完成本机体检与一键挂载（先预览，不满意随时 uninstall-global 还原）
git clone https://github.com/sinking-ai/aegis.git && cd aegis
node ./bin/aegis.mjs doctor
node ./bin/aegis.mjs install-global --dry-run
node ./bin/aegis.mjs install-global

# 2. 进入任意新/老仓库 5 秒接入（自动判断 backend / frontend / fullstack，也可显式 --scope）
cd /path/to/your-project
aegis init                 # 或 aegis init --scope frontend / backend / fullstack

# 3. 任务物理锁、实测绑定、独立审查与规范提交
aegis task lock --name "order-core" --allow "internal/order/domain,internal/order/ports"
aegis task verify -- npm test              # 绑定真实测试通过凭据到当前 Diff
aegis check --staged
aegis review --packet
aegis review --stamp --reviewer code-auditor
aegis task unlock
git commit -m "fix(frontend): abort stale tenant query on tab switch"

# 4. 双层自进化沉淀（把 AI 踩过的坑一键变为 0-Token 硬门禁，重装升级不丢失）
aegis learn add --project --domain backend --title "禁无时区时间" --reason "统一使用 clock.NowUTC()" --forbid "time\\.Now\\(\\)"
aegis learn promote <L-xxxxxxxx>       # 一键升格到个人全局 ~/.aegis/custom/，跨所有仓库生效
aegis learn list
```

---

## 七、双层自进化经验沉淀（越用越懂你，升级不丢）

见 [SELF_EVOLUTION_STANDARD.md](./templates/standards/SELF_EVOLUTION_STANDARD.md) 与内置 `aegis-learn` 技能：
- **项目共享层（`--project`）**：写入 `.aegis/learned-rules.json`、`.aegis/LESSONS.md` 与 `.guardrails.json`，随 Git 提交全团队共享。
- **个人全局层（`--global` / `promote`）**：独立存于 `~/.aegis/custom/`（升级或 `uninstall-global` 均永久保留）。
- **软经验转 `0-Token` 硬拦截**：通过 `--forbid` / `--pair` / `--freeze` 沉淀的反模式不占 AI 上下文 Token，直接由 `PreToolUse` 与 `aegis check` 物理拦截。

## 八、零外联安全承诺

`aegis` 本体不包含任何遥测、统计、自动更新检查或网络请求模块；在调用本机可选第三方开源 CLI（`gitleaks`、`ast-grep`、`squawk`、`ruff` 等）时，强制注入 `DO_NOT_TRACK=1`、`GOPROXY=off`、`TRIVY_DISABLE_TELEMETRY=true`，并在支持的宿主机内核（macOS Seatbelt `sandbox-exec` / Linux `unshare -rn`）下彻底封死外发网络。

## License

[MIT](./LICENSE)
