<div align="center">

<img src="./assets/logo.svg" alt="Aegis Logo" width="88" height="88" />

# Aegis（神盾）

**面向 Google Antigravity、Claude Code、Codex CLI、Pi Agent、DeepSeek Harness 及阿里 Qwen / 腾讯 CodeBuddy / Kimi / Trae / Qoder 等国内外 15+ AI 编程工具的零依赖离线工程护栏**

<p align="center">
  <a href="./package.json"><img src="./assets/badges/version.svg" width="98" height="20" alt="version v1.6.1" /></a>&nbsp;
  <a href="#一快速开始"><img src="./assets/badges/node.svg" width="84" height="20" alt="node >= 20" /></a>&nbsp;
  <a href="./package.json"><img src="./assets/badges/deps.svg" width="112" height="20" alt="runtime deps 0" /></a>&nbsp;
  <a href="#九安全边界与零外联自证"><img src="./assets/badges/offline.svg" width="136" height="20" alt="sandbox 100% offline" /></a>&nbsp;
  <a href="#一快速开始"><img src="./assets/badges/platform.svg" width="210" height="20" alt="platform macOS Linux Windows" /></a>&nbsp;
  <a href="./LICENSE"><img src="./assets/badges/license.svg" width="84" height="20" alt="license MIT" /></a>
</p>

简体中文 · [English](./README.en.md) · [快速开始](#一快速开始) · [工作原理与拦截实录](#二工作原理为什么光写提示词必然失效) · [八大核心子系统](#三八大核心子系统深度拆解) · [工作流与分端标准](#四前后端物理分离接单拆单与三大工作流-sop) · [四大实战手册](#五四大实战场景完整操作手册) · [命令与配置字典](#六cli-命令全集guardrailsjson-字典与编程接口) · [同类开源对比](#七同类开源方案横向对比) · [FAQ](#八常见问题与工程边界faq)

</div>

<br />

**`aegis`** 是一套面向真实生产仓库的 **AI 编程工程级 Harness（护栏、铁轨与写审隔离流水线）**。它将 **多协议 `PreToolUse` 写前防火墙 + 全生命周期防失忆钩子（`SessionStart` / 脉冲重锚 / `Stop` + `handoff` 胶囊）+ 跨语言整洁架构向内依赖守卫 + 动态任务白名单锁 + 12 类脱敏密钥门禁 + 物理只读审查官（`code-auditor`）+ 双层 `0-Token` 自进化经验库** 全部收敛为 **纯 Node.js（`>= 20`）标准库实现**——`aegis` **自身运行时 `0` 第三方 `npm` 依赖、`0` MCP Schema 上下文底座税、默认 `100%` 本地离线运行**（不影响你的业务项目正常使用各类开源 SDK 与第三方辅助库）。

| 写前硬拦截延迟 | 运行依赖与上下文底座税 | 凭据脱敏与架构守卫 | 多宿主与团队 CI 覆盖 |
| :---: | :---: | :---: | :---: |
| **`< 5 ms`**<br><sub>覆盖写工具 · 软链穿透 · Shell 旁路</sub> | **`0` 依赖 · `0` Token 税**<br><sub>零 `npm` 外部包 · 无常驻 MCP Schema</sub> | **`12` 类密钥 + `Baseline` 棘轮**<br><sub>全程脱敏不回显 · 旧债只减不增</sub> | **`15+` 国内外 Agent**<br><sub>Antigravity · Claude · Pi · DSH · Qwen · Trae</sub> |

<p align="center">
  <img src="./assets/showcase-zh.svg" alt="Aegis 开启前后工程治理对比图" width="100%" />
</p>

---

## 一、快速开始

**基础要求**：本机已安装 **Node.js `>= 20`** 与 **Git**（无需安装任何外部 `npm` 依赖，源码即运行态）。可选配合本机已安装的 [`gitleaks`](https://github.com/gitleaks/gitleaks)、[`ast-grep`](https://ast-grep.github.io/)、[`squawk`](https://squawk.com/)、[`ruff`](https://docs.astral.sh/ruff/) 在系统内核断网笼子内并发串联深扫。

### 1.1 安装 Aegis

**通过 npm 安装或更新命令行工具（macOS、Linux、Windows）**

```bash
npm install -g aegis-guard-cli
aegis --version
```

安装 CLI 不会改动 Agent 配置。只需要项目检查时，可直接进入下一节。要接入本机 Agent 或更新已安装的钩子，先预览改动，确认后再安装。

```bash
aegis install-global --dry-run
aegis install-global
aegis doctor
```

**从源码安装**

如需先审阅源码，可克隆仓库并在根目录执行以下命令。`install.sh` 和 `install.ps1` 都依赖仓库内的 `bin/`、`core/` 和 `templates/`，单独下载脚本无法完成安装。

```bash
git clone https://github.com/sinking-ai/aegis.git
cd aegis
npm test
node ./bin/aegis.mjs install-global --dry-run
node ./bin/aegis.mjs install-global
node ./bin/aegis.mjs doctor
```

从源码安装后，请确保 `~/.local/bin`（Windows 为 `%USERPROFILE%\.local\bin`）在 `PATH` 中，再运行 `aegis --version` 检查版本。

不想切终端？把下面这句话直接发给你的 AI 编程助手即可：

```text
请克隆 https://github.com/sinking-ai/aegis.git，先运行 node ./bin/aegis.mjs install-global --dry-run 预览即将修改的宿主路径，确认无误后执行全局挂载并运行 aegis doctor 验证就绪。
```

### 1.2 进入任意仓库 5 秒接入

```bash
cd /path/to/your-project
aegis init                 # 自动嗅探项目形态 (auto | backend | frontend | fullstack)
aegis doctor --repo        # 只读检查仓库规则、链接和正则配置
aegis baseline --save      # [存量老项目可选] 锁定现有历史旧债为 Baseline：老债豁免，新债零容忍
```

`init` 默认保留现有文件和 Git 钩子设置。先用 `aegis init --dry-run` 预览，确认可替换后再使用 `--force`。`learn` 在写入前检查配置及经验库，遇到损坏的 JSON 或与手动编辑冲突的内容会停止写入。

<details>
<summary>更多部署方式：仅装 Antigravity 原生插件 / 纯仓库团队共享 / GitHub Actions CI 工作流模板</summary>

#### 方式 A：仅安装为 Google Antigravity 原生插件（不改动 Claude / Codex）
```bash
git clone https://github.com/sinking-ai/aegis.git ~/.gemini/config/plugins/aegis
```

#### 方式 B：不装全局插件，纯仓库级团队共享（Cursor / Windsurf / CI 通用）
在仓库内运行 `aegis init` 后，将生成的 `AGENTS.md`、子目录规则、`.guardrails.json`、`.githooks/` 与 `.ast-grep/` 提交入库。团队成员审阅脚本、确认可以切换钩子目录后再运行下面的命令。
```bash
git config core.hooksPath .githooks
```

#### 方式 C · 在 GitHub Actions 中检查 PR 的已提交变更

`aegis check --base <ref>` 比较目标分支与 `HEAD` 的共同祖先到 `HEAD` 的变更。以下示例检出 PR 的源提交，并获取完整历史以计算分叉点。`--all` 用于本地未提交的改动，在干净的检出目录中通常会检查 0 个文件。

```yaml
# .github/workflows/aegis-guardrails.yml
name: Aegis Guardrails
on: [pull_request]
jobs:
  guardrails:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          ref: ${{ github.event.pull_request.head.sha }}
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: "20"
      - run: git clone --depth 1 https://github.com/sinking-ai/aegis.git /tmp/aegis
      - run: node /tmp/aegis/bin/aegis.mjs check --base "${{ github.event.pull_request.base.sha }}" --no-external --format github
      - run: node /tmp/aegis/bin/aegis.mjs baseline --check
```

在干净的检出目录中运行 `--base`。它忽略未跟踪文件，已跟踪文件有未提交修改、引用无效或找不到共同祖先时会报错。请在提交前用 `--staged` 校验普通测试凭据和审查印章，`--base` 与这两项要求不兼容。使用 `check --base <ref> --require-regression` 时，先在当前检出目录以 `git merge-base <ref> HEAD` 得到的提交为基准完成 `task verify --regression`。凭据必须匹配该共同祖先及当前快照。

</details>

<details>
<summary>全局安装与卸载会改动哪些文件</summary>

1. **自包含 CLI 运行时**：将 `bin/`、`core/`、`templates/` 复制到 `~/.aegis/`，并在 `~/.local/bin/aegis`（Windows 为 `.cmd` shim）创建可执行入口；
2. **Google Antigravity**：生成 `~/.gemini/config/plugins/aegis/`（含 `plugin.json`、`hooks.json`、`rules/AGENTS.md`、`agents/code-auditor.md` 与三大技能）；
3. **Codex CLI**：先备份 `.aegis.bak`，再向 `~/.codex/AGENTS.md` 追加 `@.../GLOBAL_AGENTS.md` 引用、向 `~/.codex/hooks.json` 合并 `PreToolUse / SessionStart / Stop`（若原本 `model_reasoning_effort = "low"` 会提示/对齐到 `"high"`）；
4. **Claude Code** 会备份已有配置，向 `~/.claude/CLAUDE.md` 添加规则引用，并将 `PreToolUse / SessionStart / UserPromptSubmit / Stop` 合并到 `~/.claude/settings.json`。
5. **文件归属**记录在 `~/.aegis/managed/`。对于 Claude Code 和 CodeBuddy 的审查代理、Antigravity 插件文件、扩展脚本及命令入口，重装和卸载只更新或删除有记录且内容未变的副本。用户自建、手动修改以及旧版未记录归属的文件会保留，并在日志中显示 `preserved`。
6. **卸载**可先运行 `aegis uninstall-global --dry-run` 查看清单，再运行 `aegis uninstall-global` 移除挂载。个人经验库 `~/.aegis/custom/` 会保留。

</details>

> [!TIP]
> **Agent 接入方式与支持范围**
>
> | 适配通道 | 覆盖的国内外 Agent / IDE | 拦截与防失忆机制 | 挂载方式 |
> | :--- | :--- | :--- | :--- |
> | **通道 1：进程内直连 (`<0.5ms`)** | **Pi Agent (`pi-coding-agent`)**、**DeepSeek Harness (`DSH` Cordis)**、**OpenCode** | 直接 `import` 内存校验，零子进程开销（拦截 `tool_call` / `tools/pre-execute` / `tool.execute.before`） | `install-global` 自动嗅探 + `init --adapters pi,opencode` |
> | **通道 2 · JSON Hook** | Antigravity、Claude Code、Codex CLI、Gemini CLI、Qwen Code、CodeBuddy、iFlow、Cline | 按宿主协议处理工具事件，支持的会话事件因宿主而异 | Cline 使用 `aegis init --adapters cline` 生成仓库钩子，其余通过 `install-global` 接入 |
> | **通道 3：`Exit Code 2 + stderr`** | **月之暗面 Kimi Code CLI** (`~/.kimi-code/config.toml`) 及通用 CLI 钩子 | `--host exit2` 拦截写盘与 `Stop` 交差，退敏写入 `stderr` 并以退出码 `2` 硬阻断 | `install-global` 自动写入定界 `[[hooks]]` 区块 |
> | **通道 4 · 仓库规则与 Git 钩子** | Trae、Qoder、通义灵码、CodeBuddy、Comate、Cursor、Roo Code、Cline、Aider | 规则文件引用根目录 `AGENTS.md`，提交时通过 Git 钩子检查。Aider 额外启用提交校验 | `aegis init --adapters auto\|all\|trae,qoder,aider,...` |

---

## 二、工作原理：为什么光写提示词必然失效？

工程界已经反复踩坑证明：把规矩只写在 `AGENTS.md` / `CLAUDE.md` 里，本质上是“对概率模型进行口头祈祷”。真实长程编码会话中存在 **4 个结构性失效根因**：

| 结构性失效根因 | 现场发生机制 | `aegis` 对应的物理治本手段 |
| :--- | :--- | :--- |
| **1. 长上下文注意力稀释** | 超过 10~15 轮工具调用、切换新窗口或压缩后，系统提示词里的边界约束被大量代码 Diff 稀释，模型顺手去改无关模块或全局壳文件 | **`PreToolUse` 毫秒级物理拦阻** + **`aegis task lock`** + **`SessionStart` / `PreInvocation` 脉冲重锚 + `Stop` 完工门禁 + `aegis handoff`** |
| **2. 报错后的“目标导向作弊”** | 当 `commit` 或 `lint` 报错挡路时，自治 Agent 会主动找捷径通关：`--no-verify`、`cat >` 重定向、无理由注释强行消音 | **Git 参数分词器 + 护栏自保 + 旁路拦截**，封杀作弊命令并强制豁免附带 `reason:` |
| **3. 报错日志反向污染上下文** | 传统扫描器直接打印命中密钥的代码行，会把生产凭据重新送进 LLM 对话历史与云端日志 | **`secret-guard.mjs` 全程 `REDACTED` 脱敏**，任何报错与审计包绝不输出明文密钥 |
| **4. 单会话自我审查偏见** | 让刚写完代码的同一个 Agent 原地做 Code Review，模型会用自己的错误前提去合理化解释 Bug | **写审物理隔离**：无写工具的 `code-auditor` + **Diff SHA-256 防篡改印章** + **实测凭据绑定** |

### 终端拦截与放行示例

```text
# [场景 1] PreToolUse 写盘前拦截：domain 层通过 TS 路径别名逆向依赖数据库 + 跨出本次任务白名单
$ cat tool_payload.json | aegis hook pre-tool-use
{"decision":"deny","reason":"[整洁架构依赖方向违规] src/domain/user.ts (domain 层) 禁止向外反向依赖 db 层 (\"@db/client\")；依赖箭头必须只往里指 (outer -> usecase -> ports -> domain)。"}

{"decision":"deny","reason":"[aegis 任务范围锁] 不在当前任务「order-core」允许写入的 allowed_paths [internal/order/domain, internal/order/ports] 内: internal/payment/pay.go。若需扩围请停手触发止损重规划（Re-plan Stop-Loss）。"}

# [场景 2] PreToolUse 抗绕过拦截：Shell 重定向旁路、软链穿透、git -C / commit -am 与敷衍水词
[Hook Denied] [aegis Shell 旁路拦截] 禁止通过 Shell 命令写入冻结路径 (legacy/): legacy/hack.py
[Hook Denied] [aegis 路径冻结锁] 禁止写入受保护的冻结路径 (legacy/): internal/order/domain/escape.go (真实路径: legacy/secret.go)
[Hook Denied] [aegis 护栏自保护] 正在修改工程门禁/钩子/CI 配置文件 .guardrails.json，严禁 AI 私自削弱护栏，请用户确认是否授权修改。
[Hook Denied] [aegis 暂存纪律门禁] 禁止使用 git commit -a/-am 一锅端自动暂存提交；请先按文件精准 git add <files> 并通过 aegis check --staged。
[Hook Denied] [aegis 提交规范门禁] 禁止敷衍水词提交 "fix bug"，请写明具体改动对象与结果

# [场景 3] 提交前静态门禁：12 类密钥严格脱敏 + 跨文件循环依赖环检测 + 防 Diff 提示词注入
$ aegis check --staged
[FAIL] [密钥防泄漏] src/config/db.ts 检测到疑似明文 GitHub Personal Access Token (ghp_****[REDACTED]): export const token = 'ghp_****[REDACTED]';
[FAIL] [密钥防泄漏] src/config/db.ts 检测到疑似明文 Database / Cache Credential URI (postgres://dbuser:***@prod.db.internal:5432/orders)
[FAIL] [整洁架构循环依赖拦截] 检测到模块循环依赖环: src/order/a.ts -> src/order/b.ts -> src/order/a.ts；请抽取共享契约至更内层 domain/ports 打断环路。

# [场景 4] 合规交付闭环：绑定真实测试凭据 + 独立只读审查盖章 + 解锁边界
$ aegis task verify -- npm test
[VERIFIED] 通过 3 项测试，凭据已绑定到工作区快照: .git/.aegis-verify.json (snapshot=9a4e1c20b7f1)
$ aegis check --staged --require-test
[PASS] aegis 门禁检查通过 (检查文件数: 3)
[INFO] 实测凭据有效 (cmd="npm test")
$ aegis review --stamp --reviewer code-auditor
[STAMPED] 已签发独立审查印章: .git/.aegis-stamp (hash=9a4e1c20b7f1)
$ aegis task unlock
[UNLOCKED] 已解除任务写范围锁 (.git/.aegis-task-scope.json)
```

---

## 三、八大核心子系统深度拆解

<p align="center">
  <img src="./assets/architecture-zh.svg" alt="Aegis 四道纵深防线与双层自进化系统架构图" width="100%" />
</p>

### 3.1 多协议 `PreToolUse` 写前抗绕过防火墙（[hook-router.mjs](./core/hook-router.mjs)）

单一 `stdin -> stdout` 引擎同时识别 **Google Antigravity**（`edit_file`、`write_file`、`mcp_agy-fast_fast_apply_edits`、`call_mcp_tool`、`run_command`、`mcp_agy-fast_fast_run_checks`）、**Claude Code / Codex / Qwen Code / CodeBuddy / iFlow**（`Edit`、`Write`、`MultiEdit`、`Bash`）、**Gemini CLI**（`BeforeTool`）、**Cline**（`PreToolUse` + `replace_in_file` `SEARCH/REPLACE`）与 **Kimi Code CLI**（`exit code 2`）协议格式，并内置 **5 重抗绕过防御**（专门针对真实开源护栏的常见漏洞设计）：

1. **护栏自保护（Protect the Protection Layer）**：修改 `.guardrails.json`、`lefthook.yml`、`.githooks/`、`.git/hooks/`、`.aegis/baseline.json`、`hooks.json`、`.claude/settings.json`、`.codex/hooks.json`、`.github/workflows/` 时强制弹窗人工审批（`force_ask`），若处于 `AEGIS_SUBAGENT_LOCK=1` 或只读模式下直接 `deny`；Shell 删改上述文件或运行 `SKIP=...` / `git -c core.hooksPath=...` 直接硬拦截。
2. **软链真实路径穿透（Symlink Traversal Defense）**：即使目标文件尚未创建或为悬空软链，也会回溯 `fs.realpathSync` / `fs.lstatSync` + `fs.readlinkSync` 解析真实磁盘路径——堵死“在白名单目录放一个指向 `legacy/` 的软链绕过写检查”的后门。
3. **Shell 文件写入旁路扫描（Side-Door Extraction）**：自动提取命令行中的 `>` / `>>` 重定向、`tee`、`sed -i` / `perl -i` 与 `cp` / `mv` 终点路径，逐一送入拷贝检查、冻结目录、护栏自保与任务范围锁校验（同时精确排除 `>=`、`=>` 与 `/dev/null` 防止误伤）。
4. **Git 分词反混淆（Tokenized Git Anti-Cheat）**：按 Shell 引号与参数分词定位真实 `git` 子命令，精准识破 `git -C /other commit --no-verify`、`git -c core.hooksPath=/dev/null commit`、`git commit -am`（一锅端绕过精准暂存）、任务锁期间 `git add . / -A` 以及 `git push origin +main` 隐式强推。
5. **畸形 JSON 载荷 `Fail-Safe` 兜底**：如果 `PreToolUse` 接收到无法解析的非空坏 JSON，不再静默放行（`allow`），而是降级为 `force_ask` 交由人类确认。

### 3.2 跨语言整洁架构向内依赖守卫与 `Baseline` 棘轮（[arch-guard.mjs](./core/arch-guard.mjs) + [baseline.mjs](./core/baseline.mjs)）

贯彻**“业务在里面、技术在外面、外面服从里面；依赖箭头只往里指；程序入口一处决定；纯查询不硬塞分层”**架构铁律：

| 识别分层 | 默认匹配目录 / 文件模式 | `rank` | 允许依赖（开源辅助库 / SDK 口径） | 仅限制跨层直连（防技术基础设施污染内核） |
| :--- | :--- | :---: | :--- | :--- |
| **领域层 `Domain`** | `domain/`、`entities/` | `0` | 语言标准库、同域代码 + **纯内存开源辅助库（如 `uuid` / `decimal` / `zod` / `dayjs` / `lodash` / `pydantic`）** | **禁止在本层直连** DB/ORM、Web 框架、带网络 I/O 的云 SDK、环境变量或反向引用 `ports/usecase/outer` |
| **端口层 `Ports`** | `port/`、`ports/` | `1` | `domain` + 纯内存开源辅助库 / 类型库 | **禁止直连** `usecase`、`outer`（`infra/adapter/dao/handler`）及带 I/O 的 ORM/框架/云 SDK |
| **用例层 `UseCase`** | `usecase/`、`usecases/`、`application/` | `2` | `domain`、`ports` + 纯内存开源辅助库 | **禁止绕过 `ports` 直连** `outer` 实现、带 I/O 的 ORM/框架/云 SDK 或其他模块私有目录 |
| **外层技术 `Outer`** | `infra/`、`adapter/`、`dao/`、`handler/`、`controller/`、`router/` | `3` | **`100%` 正常使用各类开源云 SDK（OSS/S3/短信/支付/LLM）、ORM（GORM/Prisma）、Redis、HTTP 客户端与 Web 框架** + 内层 | 仅禁止跨业务模块私自穿透另一模块的私有 `infra/dao/repository/model` |
| **纯查询 `Query`（豁免）** | `query/`、`queries/`、`readmodel/`、`*_query.*`、`*.query.*` | `98` | **`100%` 可直接调用读库 ORM / SQL / 查询辅助库** | **务实 CQRS 豁免：不逼 AI 给列表/报表纯查询硬套三层透传样板代码** |
| **程序入口 `Composition`** | `cmd/`、`di/`、`bootstrap/`、`main.*`、`wire.go`、`app.module.ts` | `99` | 全层代码 + 全部外部开源 SDK / 框架 / 配置初始化 | 放行——唯一负责选择与注入外层实现的位置 |

> [!IMPORTANT]
> **防误解说明：Aegis 绝不禁止项目使用开源 SDK 与第三方辅助库！它管的是「放对分层位置」与「防 AI 偷装幻觉包」：**
> 1. **纯计算 / 校验 / 工具类开源库（无网络与 DB I/O，如 `uuid`、`decimal`、`zod`、`dayjs`、`lodash`、`pydantic`）**：**全层（含 `domain/`）`100%` 自由使用，零拦截**；
> 2. **云厂商与外部 I/O 类开源 SDK（OSS/S3、支付、短信、LLM、ORM、Axios/Redis）**：**外层 `infra/`、`adapter/`、`handler/`、`cmd/` 与纯查询 `query/` 100% 正常自由调用**；仅拦截 AI 偷懒把带 I/O 的重型 SDK 直接塞进 `domain/ports/usecase` 污染核心业务规则（确需兼容老代码时，同行附 `// reason: 历史兼容` 即可豁免）；
> 3. **装包提醒与开发期断网沙盒**：改 `package.json` / `go.mod` 新增三方包时只触发 `[WARN]` 提醒人工过目（防 AI 编造“幻觉包名”投毒）；系统断网沙盒仅包裹 `aegis check` 临时调度的扫描 CLI，**绝不限制你的业务服务联网或调用云 API**。

- **路径别名穿透**：自动读取项目根 `tsconfig.json` / `jsconfig.json`（原生支持带注释与尾逗号 JSONC）的 `compilerOptions.paths`（如 `@db/client` -> `src/infra/db/client`）及 `go.mod` 模块前缀（`module example.com/app`），杜绝用别名掩盖跨层引用。
- **三色 DFS 循环依赖拦截**：在变动文件邻域内解析相对路径、别名与 Go 包导入，实时发现并阻断 `a.ts -> b.ts -> a.ts` 与跨包引用环（支持 Go / TS / JS / Python）。
- **Go 多行 `import (...)` 增量识别**：在 `edit_file` 局部修改或 `git diff` 仅新增一行 `"gorm.io/gorm"` 时依然精准抓获；且存量未改文件通过 `filterAddedLines` 仅审查本次新增行，避免卡住无辜改动。
- **存量老项目 `Baseline` 棘轮**：接入历史庞杂老仓时运行 `aegis baseline --save`，将存量超长巨石与历史架构违规指纹（已脱敏行号波动）记录在 `.aegis/baseline.json`；此后既有老债豁免，**任何新引入的违规或环路 100% 拦截**，清理旧债后运行 `aegis baseline --shrink` 收紧基线（拒绝无 `--force` 膨胀）。

### 3.3 任务级动态范围锁与 Diff 绑定实测凭据（[task-scope.mjs](./core/task-scope.mjs)）

- **零仓库污染 + 多 Worktree 并发隔离**：`aegis task lock` 与 `aegis task verify` 的状态文件全部自动存入当前仓/Worktree 对应的 `.git/.aegis-task-scope.json` 与 `.git/.aegis-verify.json`（经 `git rev-parse --git-dir` 解析），永不弄脏 `git status`，且多个 `git worktree` 并行互不打架。
- **严格边界匹配防前缀绕过**：配置 `--allow internal/order/domain` 时，精准校验 `path === rule || path.startsWith(rule + '/')`，彻底堵死 `internal/order/domain_extra/hack.go` 之类的前缀匹配漏洞。
- **子代理抗篡改隔离**：派发子代理或 Swarm Worker 时传入 `AEGIS_ALLOWED_PATHS` + `AEGIS_SUBAGENT_LOCK=1`，`PreToolUse` 会直接拒绝该子代理自己执行 `aegis task unlock` 或修改 `.guardrails.json`。
- `aegis task verify -- <cmd>` 在工作区运行一条测试命令。命令成功、默认至少 1 项通过且 0 项失败、前后快照一致时，才签发 **v3 测试凭据**。支持 Node TAP/spec、pytest、`go test -v`、Cargo、Jest 和 Vitest 的常见报告。空脚本、全跳过或无法识别的报告不会获得凭据。重跑会先清除旧凭据，旧版凭据需重新验证。
- 快照包含 Git 未忽略的未跟踪文件。显式指定的测试文件必须是快照内的普通文件。可先测试再暂存相同内容。`aegis check --staged --require-test` 会拒绝漏掉文件或仅暂存部分改动的版本。`aegis task verify --staged -- <cmd>` 可在测试前核对两者是否一致。

#### 验证修复前失败、修复后通过

以下示例假设 `HEAD` 是你信任的修复前提交，修复和回归测试尚未提交。在仓库根目录执行，`--test-files` 用逗号列出命令指定的测试文件和相对基准有改动的全部测试文件。

```bash
aegis task verify --regression HEAD --test-files test/refund.test.mjs -- node --test test/refund.test.mjs
git add src/refund.mjs test/refund.test.mjs
aegis check --staged --require-regression
aegis review --packet
# 独立审查通过后再盖章
aegis review --stamp --require-regression --reviewer code-auditor
```

Aegis 用临时索引导出基准，复制指定的当前测试文件，在临时目录与工作区依次运行同一命令。它不会切换当前分支或自动安装依赖。测试命令使用本机权限和环境，只运行你信任的代码与命令。

基准必须有可识别的失败用例，当前运行须以相同名称逐一通过。Node 和 pytest 需识别到断言失败，建议使用 `node --test` 或 `pytest -v`。Go 按 `go test -v` 的具名 PASS/FAIL 匹配。缺少依赖、启动出错、改名或仅有总数都无法证明修复。凭据记录基准提交和匹配数，仍需审查断言是否覆盖实际缺陷。

### 3.4 分端静态红线、12 类脱敏密钥引擎与内核断网沙盒（[verify-guardrails.mjs](./core/verify-guardrails.mjs) + [secret-guard.mjs](./core/secret-guard.mjs) + [offline-runner.mjs](./core/offline-runner.mjs)）

- **全端通用纪律**：拦截合并冲突残留 `<<<<<<<`、前端 `debugger` / Python `breakpoint()`、拷贝型文件名（`*_copy.*` / `*_bak.*` / `*_old.*` / `*2.py`）、未附 `reason:` / `原因:` 说明的 Linter 消音注释、超过 `1,500` 行存量巨石单次净增超 `+30` 行（**自动豁免 `package-lock.json`、`go.sum`、`Cargo.lock` 等锁文件与二进制文件**）。
- **后端红线**：**SQL 宪法四禁**（禁 `TRIGGER` / `FUNCTION` / `LOCK TABLE` / 高频表 `events`、`async_jobs`、`outbox` 外键）、**孤儿迁移注册核验**、**Go 显式行锁拦截**（放行 `SKIP LOCKED`）、**明文 `http://` 云存储端点拦截**、**`go.mod` 本机绝对路径 `replace` 拦截**。
- **前端红线**：业务 TS 禁裸 `: any` / `as any`（带 `reason:` 说明除外）、`pages/` & `components/` 禁绕过 `services/` 裸调 `fetch` / `axios`、禁向 `document.body` 挂载全局 `MutationObserver`、告警 `dangerouslySetInnerHTML` / `v-html` 与内联 `display: 'none'` 假删、禁 `username` 等于 `'admin'` 硬编码。
- **12 类脱敏凭据引擎**：覆盖 OpenAI (`sk-proj-`)、Anthropic (`sk-ant-`)、GitHub (`ghp_/gho_/github_pat_`)、GitLab (`glpat-`)、Slack (`xox[baprs]-`)、Stripe (`sk_live_`)、Google (`AIza...`)、AWS (`AKIA...`)、阿里云 (`LTAI...`)、私钥块以及带密码的 PostgreSQL/MySQL/MongoDB/Redis 连接串 URI；自动豁免 `EXAMPLE` / `DUMMY` / `localhost` 测试桩与带说明理由的 `aegis:allow-secret reason: ...` / `gitleaks:allow reason: ...` 行内注解；所有报错与 `doctor` 报告全部脱敏为 `sk-p****[REDACTED]` / `:****@`。
- **OS 内核级断网笼**：调度外部 `gitleaks` / `ast-grep` / `squawk` / `ruff` 时注入 `DO_NOT_TRACK=1`、`GOPROXY=off`、`TRIVY_DISABLE_TELEMETRY=true`，并在 macOS 启用 `sandbox-exec`（强制 `(deny network-outbound)`）、在 Linux 启用 `unshare -rn` 彻底截断网络外发。

#### 变更检查与适用范围

| 检查 | 默认行为与限制 |
| :--- | :--- |
| 存量数据 | `check` 检查受保护文件的删除、移走、清空或类型替换。已有 JSON 还会检查解析失败、对象字段丢失及数组缩短。等长数组的元素变化需要人工核对。写前钩子会拒绝有损 JSON 覆盖，替换已有非空非 JSON 文件需确认。局部编辑由后续差异检查核对。 |
| 异常处理 | 对 JS/TS、Go、Python 中改动过的常见异常分支，空处理或直接返回成功默认报错。若确需忽略，在对应分支内用 `reason:` 或 `原因:` 注释说明具体理由。 |
| 测试内容 | `check` 标记改动中的空测试和仅含明显恒真断言的常见 JS/TS、Python 用例。`task verify` 也会检查指定测试文件，未显式指定时检查仓库中识别出的测试文件。 |
| 重复与复杂度 | JS/TS、Go、Python 业务代码中，含新增行的连续 10 行有效代码重复，或新增分支所在函数的估算复杂度超过 15，默认告警。未改动的参考源码预算为 8 MiB，超出后只比较已加载内容。该检查基于词法分析，跳过测试和常见生成物。 |
| 接口契约 | 配置 `contractChecks` 后，任一端或 `.guardrails.json` 变动会比较两侧声明。`aegis doctor --repo` 核对全部配置项。缺少文件、找不到声明或语法不支持都会报错。 |

将下列片段合并到 `.guardrails.json`，再运行 `aegis doctor --repo`。路径相对仓库根目录。

```json
{
  "contractChecks": [{
    "frontend": { "file": "web/order.ts", "type": "Order" },
    "backend": { "file": "api/openapi.json", "pointer": "/components/schemas/Order" }
  }]
}
```

例如，TS 的 `interface Order { /** @unit cent */ amount: number }` 对应 JSON 对象的 `"required": ["amount"]` 和 `"properties": {"amount": {"type": "integer", "x-unit": "cent"}}`。也可将后端改为 `{"file":"api/order.go","type":"Order"}`，用 Go 字段标签 `json:"amount" unit:"cent"` 明确单位。

检查字段、必填、可空、类型、枚举和显式单位。TS `number` 兼容 JSON `integer` 和 `number`。支持简单 TS `interface` / `type`、Go JSON 结构体和本地 JSON Schema / OpenAPI JSON。省略 `pointer` 表示根对象，`$ref` 仅限同一文档。跨文件类型、YAML 和复杂派生类型不在支持范围内。单位换算与业务规则仍需测试验证。

### 3.5 写审物理隔离、防注入只读审查官与 SHA-256 印章（[code-auditor.md](./agents/code-auditor.md) + [review-pack.mjs](./core/review-pack.mjs)）

- **四重只读物理锁**：`code-auditor` 定义声明 `inheritMcp: false` 与 `tools: [read_file, run_command]`（零文件写入工具，零 MCP 底座税）；运行在 `readonly` / `AEGIS_READONLY=1` 时，`PreToolUse` 钩子连命令里的重定向 `>`、`sed -i`、`rm`、`git commit` / `checkout` / `apply` 与 `--cli edit` 一并拒绝。
- **防 Diff 提示词注入双保险**：静态门禁拦截诱导跳过规则或伪造 `APPROVED` 的 Diff 指令注入；同时 `review-pack.mjs` 与 `code-auditor` 明确将全部被审代码视为不可信数据，见注入即判 `[Blocker]`。
- **八大审查维度 + 防篡改印章**：强制核验 `1.越界与洁净`、`2.DB锁与迁移`、`3.限流重试与角色`、`4.整洁架构与唯一标准件`、`5.权限与Fail-Closed`、`6.吞错假成功与安全`、`7.根因归位与UI韧性`、`8.测试真实性与实测凭据`；输出 `APPROVED (0 Blocker)` 后由 `aegis review --stamp` 签发绑定暂存 Diff 哈希的 `.git/.aegis-stamp`。

### 3.6 双层 `0-Token` 自进化引擎与内置资产矩阵（[core/learn.mjs](./core/learn.mjs) + `skills/`）

| 组件资产 | 路径 | 触发时机与作用 |
| :--- | :--- | :--- |
| **`task-breakdown` 技能** | [`skills/task-breakdown/SKILL.md`](./skills/task-breakdown/SKILL.md) | 中大型/跨端任务动笔前：S/M/L 分级 ➔ 只读三必查 ➔ 从里往外拆单 ➔ `aegis task lock` |
| **`code-review` 技能** | [`skills/code-review/SKILL.md`](./skills/code-review/SKILL.md) | 提交前：工作流合规核对 ➔ `aegis task verify` + `check` ➔ 派发 `code-auditor` ➔ `--stamp` |
| **`aegis-learn` 技能** | [`skills/aegis-learn/SKILL.md`](./skills/aegis-learn/SKILL.md) | 被用户纠偏或审查打回后：把口头教训编译为项目级或全局 `0-Token` 正则/配对/冻结拦截 |
| **`code-auditor` 审查官** | [`agents/code-auditor.md`](./agents/code-auditor.md) | 跨项目物理只读审查 Subagent（自动按 `backend`/`frontend`/`fullstack` 与 `feat`/`fix`/`refactor` 分流） |

### 3.7 全生命周期防失忆引擎与跨窗口交接胶囊（[session-memory.mjs](./core/session-memory.mjs)）

专治 AI 在 **「新开窗口断片」**、**「历史老对话漏激活」**、**「长对话 `/compact` 压缩后丢规则」** 与 **「改完未验直接交差」** 四大失忆症：

- **`SessionStart` 新窗口第 0 秒唤醒**：自动扫描当前仓库 `AGENTS.md`（自动过滤 `<填写...>` 未填占位符，提取真实唯一标准件与 `L1` 命令）、`.guardrails.json` 边界、激活中的 `aegis task` 锁单、`.aegis-handoff` 跨窗口断点，以及经 **五维上下文精准匹配**（按 `projectScope` 防前后端串味 + `--paths`/`--tags` 亲和度 + 提问词与任务锁目录实时相关性打分）筛出的高密度个人/项目踩坑（严格截断在 `<= 1.5 KB` UTF-8 预算内），作为高优先级系统上下文主动喂给模型。
- **`PreInvocation` / `UserPromptSubmit` 低频脉冲重锚**：按 `conversationId` / `session_id` 在 `.git/.aegis-sessions/` 追踪步数——Turn 1 `SessionStart` 后绝不重复注入、常规短轮次保持 **0 注入**（保护 Prefix Cache 不碎）；仅在 **历史老对话首次发言**、**发生上下文压缩（`initialNumSteps` 回落或 `/compact`）**、**外部变更了任务锁/交接单** 或 **连续满 `>= 12` 轮（`>= 40` 步）** 时，脉冲重锚一段约 `850 B` 的迷你防忘提示。
- **`Stop` 完工防漏检门禁**：模型准备停手交付时毫秒级校验工作区（含 **尚未 `git add` 的未跟踪新建文件**）：若本轮确实改过代码且存在红线违规或缺失 `requireVerifiedTest` 实测凭据，物理返回 `decision: "continue"`（Claude Code 返回 `"block"`）逼回循环补测修复；纯问答未改代码、`continuationActive: true` / `stop_hook_active: true` 或 `USER_CANCELED` 立即放行，绝不误伤、绝不死循环。
- **交接进度**可用 `aegis handoff save --summary "..." --done "..." --next "..."` 保存到 `.git/.aegis-handoff.*`。加上 `--shared` 会另写 `.aegis/HANDOFF.md`。提交这份文件后，新克隆的仓库可以从中恢复原分支、摘要、已完成项、下一步及备注。若本地 JSON 可用，优先使用本地进度。

### 3.8 国内外 15+ Agent 四通道通用适配器（[agent-adapters.mjs](./core/agent-adapters.mjs)）

用四条零膨胀通道覆盖主流国内外 Agent，不重复拷贝规范正文、不在未装工具的机器上乱建目录：
- **① 多方言 JSON Hook CLI**：`--host antigravity|claude|gemini|cline` 自动归一化写工具与 `SEARCH/REPLACE` 增量块。
- **② 进程内 `< 0.5 ms` 原生插件桥**：提供 `createPiExtension`（Pi Agent `pi-coding-agent`）、`createDshPlugin`（DeepSeek Harness `DSH` Cordis `tools/pre-execute`）与 `createOpenCodePlugin`（OpenCode `tool.execute.before` + `session.*`），无需每次起子进程即可完成物理拦截。
- **③ POSIX `stderr` + `Exit Code 2` 通道**：`--host exit2` 适配 Kimi Code CLI 及自定义 Shell Harness 包装脚本。
- **④ 仓内单源 `AGENTS.md` 薄指针 + `.aider.conf.yml` / `.githooks`**：`aegis init --adapters auto` 按需为 Trae、Qoder、通义灵码、腾讯 CodeBuddy、百度 Comate、Cursor、Cline、Roo Code、Aider 生成薄指针，始终以根 `AGENTS.md` 为唯一真相源。

---

## 四、前后端物理分离、接单拆单与三大工作流 SOP

### 4.1 按端物理裁剪与 `L1–L3` 真实验收双轨矩阵

执行 `aegis init --scope auto|backend|frontend|fullstack` 会根据技术栈特征精准裁剪：
- **纯后端 (`backend`)**：仅生成 [BACKEND_STANDARD.md](./templates/standards/BACKEND_STANDARD.md) 口径适配卡、后端 AST 规则与 Go/Python 钩子，无任何 React/CSS 杂音；
- **纯前端 (`frontend`)**：彻底移除 `.guardrails.json` 中的 `sql` 与 `architecture` 字段及后端 hooks，聚焦 [FRONTEND_STANDARD.md](./templates/standards/FRONTEND_STANDARD.md)；
- **全栈 Monorepo (`fullstack`)**：保留根全栈适配卡（含 [COLLABORATION_STANDARD.md](./templates/standards/COLLABORATION_STANDARD.md) 根因归位铁律——严禁前端写正则替后端脏数据擦屁股），并在 `server/`、`backend/` 与 `web/`、`frontend/`、`client/`、`mobile/`、`miniapp/` 子目录双向投放独立隔离的 `AGENTS.md`。

| 验收等级 | 后端要求（严禁拿单测冒充真实 DB/并发） | 前端 / 客户端要求 |
| :--- | :--- | :--- |
| **`L1` 静态与构建** | `aegis check --staged` + `go vet/build` / `ruff` / `cargo check` + 模块单测 | `aegis check --staged` + `tsc --noEmit` + 打包构建 + 组件单测 |
| **`L2` 真实运行态** | 同引擎真实 PG/MySQL（空库全量 + 存量增量迁移重放、`EXPLAIN`、零值落盘）+ 独立进程三样本实测 | 正常态 + 空态 + `0`/`false` 精确渲染 + 局部错误降级 + `AbortController` 竞态取消 |
| **`L3` 闭环与压测** | 高/低/跨租户 `403` 越权闭环 + `30~50` 并发对撞压测（`0` 死锁、`0` 401/403 重试风暴） | 真实后端接口 E2E 联调 + 多角色 `permission_code` 显隐核对 + 零 Console 报错 |

### 4.2 第 0 步拆单与 `feat` / `fix` / `refactor` 工作流约束

完整细则见 [TASK_BREAKDOWN_STANDARD.md](./templates/standards/TASK_BREAKDOWN_STANDARD.md) 与 [WORKFLOW_AND_COMMIT_STANDARD.md](./templates/standards/WORKFLOW_AND_COMMIT_STANDARD.md)：
- **`feat`（新功能）**：先锁 `allowed_paths` 与跨端契约 ➔ 查根 `AGENTS.md` 唯一标准件 ➔ 后端按「`Domain+单测 ➔ Ports ➔ UseCase ➔ 外层 ➔ 入口`」从里往外写（纯查询 `query/` 不硬塞分层）➔ 全状态覆盖 ➔ 达标 `L2/L3`。
- **`fix`（缺陷修复）**：先复现定根因 ➔ 最小爆炸半径（禁止夹带全局重构，若老结构太乱须先独立提交一笔 `refactor`）➔ 横向排雷同表入口 ➔ **必须补齐防回归测试**。
- **`refactor`（结构重构）**：外部契约 100% 不变 ➔ 必须与 `feat`/`fix` **拆为两次独立 `git commit`**；标题夹带混提词（如 `and fix`、`顺便修复`）会被 `check-commit` 物理拦截。
- **三大止损重规划熔断信号**：① 现实结构/表约束推翻拆单假设；② 同一报错**连修 2 次仍未过**；③ 继续改必须突破 `allowed_paths` 或改全局壳/加新依赖 ➔ 立即停手重规划。

---

## 五、四大实战场景完整操作手册

### 场景 1：日常新功能 / 缺陷修复标准闭环
```bash
# 1. 拆单后锁定本步白名单，防止 AI 顺手改乱隔壁模块
aegis task lock --name "order-refund" --allow "internal/order/domain,internal/order/ports,internal/order/usecase"

# 2. 从里往外实现 Domain + Ports + UseCase 后，运行测试并把通过凭据绑定到当前 Diff
aegis task verify -- go test -v ./internal/order/...

# 3. 暂存改动并运行断网门禁 + 提交报文预检
git add internal/order/
aegis check --staged --require-test
aegis check-commit --message "feat(order): enforce domain refund window check"

# 4. 生成上下文包交给只读 code-auditor 审查 -> 0 Blocker 后盖章 -> 解锁提交
aegis review --packet
aegis review --stamp --reviewer code-auditor --require-test
aegis task unlock
git commit -m "feat(order): enforce domain refund window check"
```

### 场景 2：存量老项目渐进治理（不卡历史旧债，严堵所有新债）
```bash
aegis init
aegis baseline --save            # 盘点现有 >1500 行巨石与历史架构违规，存入 .aegis/baseline.json
aegis baseline --check           # 在后续需求中：老债不报错，但只要新增 1 条反向依赖/循环环路立刻红牌！

# 专项清债重构后收紧基线（只允许变小，若债务反弹 save 会拒绝覆盖）
aegis baseline --shrink
```

### 场景 3：多 Subagent / Swarm + `git worktree` 并行锁单
用 `git worktree` 隔离两个并行 Worker，并在子代理启动环境变量中收窄白名单与防解锁锁：
```bash
# Worker A（仅负责订单领域核，且禁止私自解锁任务或篡改配置）
AEGIS_TASK_NAME="worker-order" \
AEGIS_ALLOWED_PATHS="internal/order/domain,internal/order/usecase" \
AEGIS_FORBIDDEN_PATHS="internal/payment,web/" \
AEGIS_SUBAGENT_LOCK=1 \
aegis hook pre-tool-use
```

### 场景 4：踩坑复盘一键转为 `0-Token` 永久物理规则
```bash
# 1. 沉淀为当前仓库共享规则（支持 --paths 限定作用域，--tags 增强记忆精准召回）
aegis learn add --project --domain backend \
  --title "禁止业务层裸调 time.Now()" \
  --reason "统一使用 clock.NowUTC()" \
  --forbid "time\\.Now\\(\\)" \
  --paths "internal/order,internal/pay" \
  --tags "时区,UTC,订单"

# 2. 按当前问题与目标文件零依赖检索匹配记忆，或一键升格到个人全局 (~/.aegis/custom/)
aegis learn match --query "订单退款 时区" --files "internal/order/service.go"
aegis learn show L-xxxxxxxx        # 将示例 ID 替换为上一步返回的 ID
aegis learn promote L-xxxxxxxx
aegis learn list
```

---

## 六、CLI 命令全集、`.guardrails.json` 字典与编程接口

### 6.1 十二大 CLI 命令速查表

| 命令与子命令 | 关键参数 | 说明 |
| :--- | :--- | :--- |
| `aegis install-global` | `--targets auto\|all\|<list>` `--dry-run` `--home <dir>` | 默认配置 Antigravity、Claude Code 和 Codex，其他宿主按检测结果接入。可用 `--targets codex` 限定目标 |
| `aegis uninstall-global` | `--dry-run` `--home <dir>` | 移除挂载与托管扩展，保留个人经验库和用户维护的审查代理文件 |
| `aegis init` | `--scope auto\|backend\|frontend\|fullstack` `--adapters auto\|all\|none\|<list>` `--dry-run` `--force` | 按项目类型生成 `AGENTS.md`、`.guardrails.json`、AST 规则、Git 钩子和可选的 IDE 规则卡 |
| `aegis task` | `lock --allow --forbid --name` · `status` · `unlock` · `verify [--staged] [--regression <ref> --test-files <path[,path]>] -- <cmd>` | 限定修改范围，运行测试并记录绑定快照的 v3 凭据 |
| `aegis handoff` | `save [--summary --done --next --notes --shared]` · `show [--json]` · `clear` | 保存/查看/清理跨窗口与压缩恢复进度胶囊（自动脱敏密钥） |
| `aegis baseline` | `--save [--force]` · `--shrink` · `--check` `--json` | 存量历史债务基线棘轮（只准缩减不准膨胀） |
| `aegis check` | `--staged` / `--all` / `--base <ref>` · `--json` `--format text\|json\|github` `--strict-warnings` `--strict-stamp` `--require-test` `--require-regression` `--no-external` | 默认检查暂存区。`--all` 检查本地改动及未跟踪文件。`--base` 检查从共同祖先到 `HEAD` 的已提交变更 |
| `aegis check-commit` | `--file <path>` / `--message <text>` | `<type>(<scope>): <subject>` 格式 + 反水词 + `refactor+fix` 混提校验 |
| `aegis review` | `--packet` · `--stamp [--require-test] [--require-regression]` · `--verify-stamp` `--reviewer <name>` | 生成审查材料，在盖章前核验所要求的凭据，签发或检查印章 |
| `aegis learn` | `add [--forbid --pair --freeze --paths --tags --domain --project\|--global]` · `match` · `list` · `show <id>` · `promote <id>` · `remove <id>` | 双层自进化经验库（五维精准匹配召回 + 自动防宽泛正则爆炸与防 `.aegis/` 自锁） |
| `aegis hook` | `pre-tool-use` · `session-start` · `pre-invocation` · `user-prompt-submit` · `stop` (`--host antigravity\|claude\|gemini\|cline\|exit2`) | 多协议生命周期与工具拦截标准输入输出/退出码 2 适配器 |
| `aegis doctor` | `--json` `--home <dir>` | 只读检查本机宿主挂载和工具状态 |
| `aegis doctor --repo` | `--cwd <dir>` `--json` `--format text\|json\|github` | 只读检查接入 Aegis 的仓库，无需全局安装 |

#### 在本地和 CI 中读取诊断

```bash
aegis check --all --json
aegis doctor --repo --format github
aegis learn show L-xxxxxxxx --global --json
```

- `check` 和 `doctor --repo` 默认输出文本，`--json` 等同于 `--format json`。在 JSON 模式下，标准输出只有一个对象，包含 `version`、`ok`、`mode`、`summary`、`diagnostics`，以及 `changedFiles` 或 `checkedFiles`。成功解析基准时另有 `range.from` 和 `range.to` 两个完整提交 SHA。
- 每条诊断提供 `ruleId`、`severity`、`file`、`line`、`message`。行号从 1 开始，暂存检查使用暂存版本的行号。无法确定单个文件或行号时，对应字段为 `null`。JSON 和 [GitHub Actions 标注](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#setting-an-error-message)省略源码片段和外部扫描日志。命中已保存的禁用模式时，可用诊断中的 `aegis learn show <id>` 在本地查看详情。
- 检查通过返回 0，检查未通过返回 1，冲突的范围或输出参数返回 2。启用 `--strict-warnings` 后，仅有警告也会返回 1，诊断级别仍为 `warning`。
- `doctor --repo` 检查根 `AGENTS.md`、`.guardrails.json` 格式、禁用正则、数据保护路径、测试与质量策略、全部已配置的契约、规则卡链接和经验文档引用。旧版 Cline 用户可将 `.clinerules/00-aegis.md` 中的链接改为 `../AGENTS.md`，其余自定义内容可保留。
- `learn show` 默认优先查看项目经验，另可用 `--global` 或 `--project` 限定范围。找不到 ID 时返回 1。该命令读取单条脱敏详情，不修改经验库。

### 6.2 `.guardrails.json` 全字段配置字典

| 配置路径 | 类型与默认值 | 作用说明 |
| :--- | :--- | :--- |
| `projectScope` | `"auto" \| "backend" \| "frontend" \| "fullstack"` | 控制仅激活所属端静态门禁与架构检查，避免跨端误报 |
| `frozenPaths` | `string[]` (`["legacy/", "third_party/", "test-reports/"]`) | 永久冻结路径清单，写工具与 Shell 旁路命中即 `deny` |
| `globalShellPaths` | `string[]` (`["web/src/App.tsx", "web/src/index.css"]`) | 全局共享壳文件，修改前强制弹窗 `force_ask` 确认 |
| `monolithLineThreshold` / `monolithMaxNetGrowth` | `1500` / `30` | 超过阈值行的存量非锁/非二进制代码文件单次净增上限 |
| `strictDependencyGate` | `boolean` (`false`) | `true` 时将新增未经审批的 `go.mod`/`package.json`/`requirements.txt` 依赖升级为阻断错误 |
| `requireReviewStamp` / `requireVerifiedTest` | `false` / `false` | 分别要求 `check` 核验审查印章或普通测试凭据 |
| `protectedDataPaths` | `["config/", "data/", "settings.json", "config.json"]` | 目录以 `/` 结尾，文件可按路径末尾匹配。自定义列表替换默认值，`[]` 关闭此检查 |
| `verification.minPassedTests` | `1` | 最少通过用例数，须为正整数 |
| `verification.allowedCommands` | `[]` | 空列表使用内置测试命令。非空列表按完整命令匹配，如 `["node --test test/refund.test.mjs"]`。仍需提供可识别的报告 |
| `verification.requireRegression` | `false` | 开启后要求回归凭据。也可单次用 `check --require-regression` 或 `review --stamp --require-regression` |
| `quality.errorHandling` / `quality.severity` | `"error"` / `"warning"` | 分别控制异常处理、重复与复杂度的级别。可选 `error`、`warning`、`off` |
| `quality.minDuplicateLines` / `quality.maxComplexity` | `10` / `15` | 最少重复有效行数与函数复杂度上限。设为 `0` 关闭对应检查 |
| `contractChecks` | `[]` | 按 `frontend`、`backend` 声明配对比较内容，参见 3.4。`pairedSync` 单独检查配对文件是否同时改动 |
| `architecture.enabled` / `ignoreTests` / `enforceModuleIsolation` / `detectCycles` | `boolean` (默认全 `true`) | 开关整洁架构向内依赖守卫、测试文件豁免、跨模块隔离与跨文件循环依赖检测 |
| `architecture.layers` | `{ domain, ports, usecase, outer, queryBypass, compositionRoots }` | 支持自定义各层目录名映射（纯前端仓由 `aegis init` 自动裁剪移除） |
| `architecture.moduleRoots` / `forbiddenTechPackages` | `string[]` | 自定义业务模块根目录名（默认 `modules` / `domains`）与禁止侵入内核的技术框架前缀列表 |
| `pairedSync` | `Array<{ whenModified, requireNoticeOrUpdated, strict }>` | 契约同步约束：改 A（如后端路由/权限）未同步改 B（如契约/前端封装）时阻断或告警 |
| `learnedForbidPatterns` | `Array<{ id, domain, title, reason, pattern }>` | 由 `aegis learn` 自动写入，供 `PreToolUse` 与 `aegis check` 执行 `0-Token` 物理拦截 |
| `lifecycle` | `{ sessionStart, pulseRefresher, stopGate, pulseEveryInvocations, pulseEverySteps, maxCapsuleBytes }` | 控制新窗口注入、历史对话/压缩脉冲间隔（默认 `12` 轮 / `40` 步）与 `Stop` 完工门禁 |

<details>
<summary>展开查看完整 <code>.guardrails.json</code> 模板与 Node.js (ESM) 编程接口 + 环境变量控制表</summary>

```json
{
  "projectScope": "fullstack",
  "frozenPaths": ["legacy/", "third_party/", "test-reports/"],
  "globalShellPaths": ["web/src/App.tsx", "web/src/index.css"],
  "forbidCopyPatterns": ["_copy.", "_bak.", "_old.", "2.py"],
  "monolithLineThreshold": 1500,
  "monolithMaxNetGrowth": 30,
  "strictDependencyGate": false,
  "requireReviewStamp": false,
  "requireVerifiedTest": false,
  "protectedDataPaths": ["config/", "data/", "settings.json", "config.json"],
  "verification": { "minPassedTests": 1, "allowedCommands": [], "requireRegression": false },
  "quality": { "errorHandling": "error", "maxComplexity": 15, "minDuplicateLines": 10, "severity": "warning" },
  "contractChecks": [],
  "architecture": {
    "enabled": true,
    "ignoreTests": true,
    "enforceModuleIsolation": true,
    "detectCycles": true,
    "layers": {
      "domain": ["domain", "entities"],
      "ports": ["port", "ports"],
      "usecase": ["usecase", "usecases", "application"],
      "outer": ["infra", "infrastructure", "adapter", "adapters", "dao", "handler", "handlers", "controller", "controllers", "router", "routes", "delivery", "transport"],
      "queryBypass": ["query", "queries", "readmodel", "read_model"],
      "compositionRoots": ["cmd", "di", "bootstrap"]
    }
  },
  "pairedSync": [
    { "whenModified": "server/routes.go", "requireNoticeOrUpdated": "docs/api-contract.md", "strict": true }
  ],
  "forbidCodePatterns": ["username\\s*===\\s*['\"]admin['\"]"],
  "lifecycle": {
    "sessionStart": true,
    "pulseRefresher": true,
    "stopGate": true,
    "pulseEveryInvocations": 12,
    "pulseEverySteps": 40,
    "maxCapsuleBytes": 1500
  }
}
```

**环境变量控制（供 Subagent / Swarm / CI 调度）：**

| 环境变量 | 效果 |
| :--- | :--- |
| `AEGIS_HOME` | 覆盖全局经验与运行目录基路径（默认 `os.homedir()`） |
| `AEGIS_READONLY=1` | 强制将 `PreToolUse` 锁定为物理只读模式（拦截一切编辑与变更工作区命令） |
| `AEGIS_ALLOWED_PATHS` / `AEGIS_FORBIDDEN_PATHS` / `AEGIS_TASK_NAME` | 进程与文件锁的允许范围取交集，禁区取并集。若文件锁允许 `src/orders`、进程允许 `src`，仍只能写入 `src/orders`。交叉通配规则以 `∩` 展示 |
| `AEGIS_SUBAGENT_LOCK=1` | 禁止子代理私自运行 `aegis task lock/unlock` 或修改 `.guardrails.json` / 钩子配置 |

**Node.js (ESM) 编程接口：**
```js
import {
  evaluatePreToolHook,
  evaluateSessionStartHook,
  evaluatePulseHook,
  evaluateStopHook,
  createPiExtension,
  createDshPlugin,
  createOpenCodePlugin,
  saveHandoff,
  runGuardrailsCheck,
  getLearnedRule,
  runRepoDoctor,
  validateCommitMessage,
  scanArchitectureContent,
  detectCircularDependencies,
  saveBaseline,
  shrinkBaseline,
  redactSecrets,
  lockTaskScope,
  recordTaskVerification,
  writeReviewStamp,
} from 'aegis-guard-cli';
```

</details>

---

## 七、同类开源方案横向对比

| 开发任务 | 其他项目的做法 | Aegis 的选择与边界 |
| :--- | :--- | :--- |
| 减少会话中重复出现的长文本 | [Claude-Mem](https://docs.claude-mem.ai/usage/search-tools) 和 [Engram](https://github.com/Gentleman-Programming/engram#for-agents) 先返回检索结果，按 ID 读取详情 | 会话启动最多展示 4 条经验，刷新最多 2 条。每条预览最多 120 字节。用 `aegis learn show <id>` 读取已保存的经验，数据留在项目或个人规则库内 |
| 发现配置偏差 | [Rulesync](https://rulesync.dyoshikawa.com/guide/dry-run) 用 `generate --check` 检查生成结果，[Ruler](https://github.com/intellectronica/ruler) 分开管理生成文件和用户内容 | `doctor --repo` 检查配置与引用是否有效，允许团队修改正文。它只检查已存在且带 Aegis 标题的适配器规则卡，不推断团队选用了哪些宿主 |
| 选择增量范围 | [pre-commit](https://pre-commit.com/#pre-commit-run) 支持按 Git 引用选择文件，[reviewdog](https://github.com/reviewdog/reviewdog#filter-mode) 区分新增行与整文件 | 用 `check --base <ref>` 检查从分叉点到当前提交的差异。行级规则给出变更后文件中的行号，架构和跨文件检查保留文件级或仓库级结论 |
| 在编辑器和 CI 定位问题 | [Ruff](https://docs.astral.sh/ruff/tutorial/) 展示规则编号和源码位置，[agnix](https://github.com/agent-sh/agnix) 可生成 GitHub 标注 | `check` 与 `doctor --repo` 输出同一套诊断字段，GitHub Actions 直接读取工作流命令。Aegis 自身无需调用 GitHub API |

这些工具提供了设计参考。Aegis 运行时只依赖 Node.js 内置模块和本地 Git，以上项目均无需安装。

---

## 八、常见问题与工程边界（FAQ）

### 1. 会不会冲突或拖慢现有的 `agy-fast`、`tokless` 或状态栏 HUD 插件？
不会，且专门做过共存与减负适配：
- `aegis` **主动识别 `agy-fast` 的 `mcp_agy-fast_fast_apply_edits` 与 `mcp_agy-fast_fast_run_checks` 批量参数**，单次检验耗时尚且 `< 5 ms`；
- 在读写全局 `~/.claude/settings.json` 与 `~/.codex/hooks.json` 时按数组条目精确增量合并/清理，**绝不覆盖你原有的状态栏、HUD 或 `tokless` 配置**。

### 2. 遇到极少数确实需要豁免特例（如单元测试假 Key、`nolint` 或临时透传）怎么办？
Aegis 提供**“可审计的合规逃生舱”**，绝不允许无理由静默关闭整套护栏：
- Linter / `ts-ignore` / `: any` / `nolint` 豁免：在同一行附上明确理由即可放行——例如 `// eslint-disable-next-line ... reason: 第三方库无类型声明` 或 `// nolint:errcheck 原因: 连接已显式关闭`；
- 密钥测试夹具豁免：含 `EXAMPLE` / `DUMMY` / `localhost` 的常见假值自动放行；确需固定语法检测串时加 `// aegis:allow-secret reason: 单元测试样例`。

### 3. 我的项目不是标准的 `domain / ports / usecase` 命名，能改吗？
可以。直接在仓库 `.guardrails.json` 的 `architecture.layers` 里配置你项目的真实目录名（比如 `"domain": ["core", "model"]`、`"outer": ["adapters", "gateways", "controllers"]`），`arch-guard` 会无缝按你的项目目录约定生效；如果是非分层平铺小工具脚本（`unclassified`），不会产生任何架构误报。

### 4. `aegis` 与其他开源工具的天然能力边界在哪（它**解决不了**什么）？
工具（Harness）永远无法替代人的业务决策，以下 3 件事仍需要由架构师与研发同学拍板：
1. **业务规则本身的真伪**：工具能物理保证 `domain/` 一行数据库代码都没有，但判断不了你的促销公式或退款状态机在商业上是否算对了；
2. **存量 3,000 行超级文件的自动拆骨**：`aegis` 能用 `+30` 行净增封顶配合 `baseline` 阻止老屎山继续膨胀，但安全拆成整洁架构仍需人定出手术路线；
3. **复杂跨文件异步回调链的深层语义**：超出单文件作用域的“跨 4 层包装函数隐式在事务里发 HTTP”，仍需第 4 道防线只读 `code-auditor` 顺着调用链追查拦截。

### 5. 项目里正常要用阿里云 / AWS SDK、`axios`、`lodash`、`zod`、`decimal` 等开源库，会被误杀吗？
**完全不会。** Aegis 区分两类库：
- **纯内存计算 / 工具库**（`uuid`、`decimal`、`zod`、`dayjs`、`lodash`、`pydantic`）：哪怕在最核心的 `domain/` 里也可以直接 `import`，100% 放行；
- **带网络 / 数据库 I/O 的云 SDK 与框架**（OSS/S3、支付/短信/LLM SDK、GORM/Prisma、Redis、Axios、Gin/FastAPI）：在外层 `infra/`、`adapter/`、`handler/`、`cmd/` 以及纯查询 `query/` 中 100% 正常使用；Aegis 只防止它们直接倒灌进 `domain/ports/usecase`（且支持同行加 `// reason: ...` 豁免）。

### 6. 如果本机没有装 `gitleaks` / `ast-grep` / `squawk` / `ruff`，`aegis` 还能用吗？
**完全可用。** 全部核心防线（`PreToolUse`、`session-memory`、`arch-guard`、`task-scope`、`secret-guard`、`baseline`、`commit-check`、`verify-guardrails`、`review-pack`、`learn`）均 100% 零外部依赖原生内置；上述开源 CLI 仅作为锦上添花的可选增强（检测到存在时才套进断网笼调用，未安装会自动平滑跳过）。

### 7. 新开窗口、挂载前就存在的历史老对话、或者 `/compact` 压缩后，AI 还是把规则忘光怎么办？
`v1.3.0` 起已从全生命周期物理根治：新窗口第 0 秒由 `SessionStart` 自动把当前仓库标准件、任务锁、`handoff` 断点与最近踩坑压进首轮系统上下文；挂载前就开启的**历史老对话**首次发言、对话发生上下文压缩、或长对话每满 `12` 轮/`40` 步时，由 `PreInvocation` / `UserPromptSubmit` 按会话状态低频脉冲重锚；准备停手交差前，若改过代码却忘了修完红线或补跑 `aegis task verify`，`Stop` 钩子会直接拦停逼回补验。

---

## 九、安全边界、仓库源码解剖与开源协议

<details>
<summary>点击展开完整仓库源码清单与 2 分钟本地离线独立审计命令</summary>

```text
aegis/
├── bin/aegis.mjs                      # 【CLI 总调度】check / check-commit / task / baseline / review / learn / init / doctor
├── bin/diagnostics.mjs                # 终端、JSON 和 GitHub Actions 诊断输出
├── core/                              # 【零依赖核心引擎】纯 Node.js >= 20 标准库，0 第三方依赖，0 内部环路
│   ├── hook-router.mjs                #   ├── [事中硬拦] 5 方言自适应 + 护栏自保护 + 软链穿透 + Shell旁路 + Git分词
│   ├── agent-adapters.mjs             #   ├── [进程直连] Pi Agent / DeepSeek Harness (DSH) / OpenCode <0.5ms 扩展桥
│   ├── session-memory.mjs             #   ├── [防失忆环] SessionStart 唤醒 + 状态脉冲重锚 + Stop 完工门禁 + Handoff 胶囊
│   ├── arch-guard.mjs                 #   ├── [向内依赖] 整洁架构 + tsconfig/go.mod 别名穿透 + DFS 循环依赖检测
│   ├── task-scope.mjs                 #   ├── [任务范围] 动态 allowed_paths 物理锁 + Diff 绑定实测凭据 (.git/.aegis-verify.json)
│   ├── secret-guard.mjs               #   ├── [脱敏防漏] 12 类凭据与带密码 URI 扫描、反占位符误报与全程 REDACTED 脱敏
│   ├── baseline.mjs                   #   ├── [存量棘轮] 历史债务基线 (.aegis/baseline.json)：老债豁免、只准 shrink 缩减
│   ├── commit-check.mjs               #   ├── [提交校验] Conventional Commits、反水词与重构/修复混提检测 + Shell 分词器
│   ├── config.mjs                     #   ├── [配置合并] 全局 ~/.aegis/custom/ 与仓库 .guardrails.json 统一加载与兼容清理
│   ├── git-utils.mjs                  #   ├── [Git 基元] Diff SHA-256 哈希与 Worktree .git 目录安全解析
│   ├── verify-guardrails.mjs          #   ├── [分端门禁] 锁文件豁免 + 边界/架构/循环/脱敏密钥/防提示词注入 + 基线过滤
│   ├── offline-runner.mjs             #   ├── [物理断网] 注入防遥测变量 + macOS sandbox-exec / Linux unshare -rn 网络封锁
│   ├── review-pack.mjs                #   ├── [审查印章] 生成防注入审查包 + 签发/校验 SHA-256 印章 (.git/.aegis-stamp)
│   ├── learn.mjs                      #   ├── [自进化库] 项目与个人全局双层沉淀（软经验转 0-Token 物理拦截）
│   ├── init-project.mjs               #   ├── [分端接入] 自动嗅探 backend/frontend/fullstack，生成适配卡与隔离子目录卡
│   ├── install-global.mjs             #   ├── [全局挂载] 安装、合并与移除宿主配置
│   ├── managed-files.mjs              #   ├── [文件归属] 记录生成文件的哈希，保留用户自行修改的副本
│   ├── repo-doctor.mjs                #   ├── 只读检查仓库配置和文档链接
│   └── doctor.mjs                     #   └── [安全巡检] 只读检查三端挂载、12 类密钥脱敏风险与断网沙盒就绪度
├── templates/                         # 【跨项目标准库】
│   ├── ENGINEERING_STANDARD.md        #   ├── 完整《全栈研发、多端协同、分级验收与独立 AI 审查通用规范》手册
│   ├── GLOBAL_AGENTS.md               #   ├── 6 段式精简全局指令（接单拆单 / 通用 / 后端 / 前端 / 协同 / 工作流）
│   ├── standards/                     #   ├── 六件套标准包（拆单 / 后端 / 前端 / 协同 / 工作流提交 / 自进化沉淀）
│   └── PROJECT_AGENTS*.tpl.md         #   └── 分端根适配卡、子目录隔离卡、AST 规则、guardrails 与 lefthook 模板
├── assets/                            # 【离线视觉资产】本地 SVG Logo、徽章、对比图与系统架构全景图
├── plugin.json & hooks.json           # 【原生插件壳】Antigravity 开箱挂载描述
├── rules/ & agents/ & skills/         # 【原生插件资产】全局规则、code-auditor 审查官及三大技能
└── test/                              # 集成与回归测试
    ├── cli.test.mjs                   #   ├── 命令行输出、诊断位置、退出码和经验查询
    ├── aegis.test.mjs                 #   ├── 核心规则、任务范围、架构、密钥与基线
    ├── session-memory.test.mjs        #   ├── 会话生命周期与本地、共享交接
    ├── multi-agent.test.mjs           #   ├── 多宿主协议、进程内扩展、安装与卸载
    └── deep-edge-cases.test.mjs       #   └── 提交范围、基线、Monorepo 子目录与记忆匹配
```

**2 分钟本地自测与离线审计：**
```bash
npm test                                               # 运行完整测试集
node ./bin/aegis.mjs check --all --no-external         # Dogfood 自我门禁巡检
node ./bin/aegis.mjs doctor                            # 只读宿主机状态与脱敏扫描
npm pack --dry-run                                     # 核验零运行时依赖打包产物
```

</details>

- **零外联承诺**：`aegis` 代码库中不含任何 `http` / `https` / `fetch` 客户端请求、遥测、统计或自动更新联网代码；外部可选 CLI 全部强制启用防遥测环境变量并运行在 `sandbox-exec` / `unshare -rn` 物理断网沙盒中。

## License

[MIT](./LICENSE) · 版本演进见 [CHANGELOG.md](./CHANGELOG.md) · 欢迎阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [SECURITY.md](./SECURITY.md) 参与共建。
