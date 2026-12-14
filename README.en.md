<div align="center">

<img src="./assets/logo.svg" alt="Aegis Logo" width="88" height="88" />

# Aegis

**Zero-Dependency, Kernel-Offline AI Coding Guardrails & Anti-Amnesia Harness for Antigravity, Claude Code, Codex, Pi Agent, DeepSeek Harness, Qwen, CodeBuddy, Kimi, Trae & 15+ Agents**

<p align="center">
  <a href="./package.json"><img src="./assets/badges/version.svg" width="98" height="20" alt="version v1.6.1" /></a>&nbsp;
  <a href="#1-quick-start"><img src="./assets/badges/node.svg" width="84" height="20" alt="node >= 20" /></a>&nbsp;
  <a href="./package.json"><img src="./assets/badges/deps.svg" width="112" height="20" alt="runtime deps 0" /></a>&nbsp;
  <a href="#9-security-boundaries-anatomy--zero-network-audit"><img src="./assets/badges/offline.svg" width="136" height="20" alt="sandbox 100% offline" /></a>&nbsp;
  <a href="#1-quick-start"><img src="./assets/badges/platform.svg" width="210" height="20" alt="platform macOS Linux Windows" /></a>&nbsp;
  <a href="./LICENSE"><img src="./assets/badges/license.svg" width="84" height="20" alt="license MIT" /></a>
</p>

[简体中文](./README.md) · English · [Quick Start](#1-quick-start) · [Why Prompts Fail](#2-how-it-works-why-prompt-only-rules-fail) · [Core Subsystems](#3-deep-dive-eight-core-subsystems) · [Stacks & Workflows](#4-stack-separation-task-breakdown--sops) · [Playbooks](#5-four-practical-playbooks) · [CLI & Config](#6-cli-reference-guardrailsjson-dictionary--api) · [Comparison](#7-ecosystem-comparison) · [FAQ](#8-frequently-asked-questions)

</div>

<br />

**`aegis`** is a production-grade **AI Coding Engineering Harness** that unifies **multi-protocol `PreToolUse` pre-write firewalls + lifecycle anti-amnesia hooks (`SessionStart` / drift pulse / `Stop` + `handoff` capsules) + Clean Architecture inward-dependency enforcement + dynamic task allowlists + 12-rule redacted secret scanning + a physically read-only `code-auditor` + a dual-layer `0-Token` self-evolution store** into pure Node.js (`>= 20`) standard library modules—**`aegis` itself has zero `npm` runtime dependencies, zero MCP schema token tax, and runs 100% offline** (while never stopping your application from using open-source helper libraries or cloud SDKs).

| Pre-Write Block Latency | Runtime Deps & Schema Tax | Secrets & Debt Ratchet | Multi-Host & Git/CI Support |
| :---: | :---: | :---: | :---: |
| **`< 5 ms`**<br><sub>Edits · Symlinks · Shell side-doors</sub> | **`0` Deps · `0` Token**<br><sub>Zero `npm` packages · No MCP overhead</sub> | **`12` Secret Rules + `Baseline`**<br><sub>Always REDACTED · Shrink-only debt</sub> | **`15+` Agents & CI**<br><sub>Antigravity · Claude · Pi · DSH · Qwen · Cline</sub> |

<p align="center">
  <img src="./assets/showcase-en.svg" alt="Before vs. After Aegis Engineering Harness" width="100%" />
</p>

---

## 1. Quick Start

**Requirements:** **Node.js `>= 20`** and **Git** (no `npm install` needed; zero third-party runtime dependencies). Optional host scanners ([`gitleaks`](https://github.com/gitleaks/gitleaks), [`ast-grep`](https://ast-grep.github.io/), [`squawk`](https://squawk.com/), [`ruff`](https://docs.astral.sh/ruff/)) are orchestrated inside an OS kernel network-offline cage whenever present.

### 1.1 Install Aegis

**Install or update the CLI with npm on macOS, Linux or Windows**

```bash
npm install -g aegis-guard-cli
aegis --version
```

Installing the CLI leaves agent settings unchanged. For project checks alone, continue to the next section. To connect local agents or update existing hooks, preview the changes before installing.

```bash
aegis install-global --dry-run
aegis install-global
aegis doctor
```

**Install from source**

To review the code before installation, clone the repository and run the installer from its root. Both `install.sh` and `install.ps1` require the repository's `bin/`, `core/` and `templates/` directories.

```bash
git clone https://github.com/sinking-ai/aegis.git
cd aegis
npm test
node ./bin/aegis.mjs install-global --dry-run
node ./bin/aegis.mjs install-global
node ./bin/aegis.mjs doctor
```

After installing from source, ensure `~/.local/bin` (or `%USERPROFILE%\.local\bin` on Windows) is on your `PATH`. Run `aegis --version` to verify the installation.

### 1.2 Initialize Any Project in 5 Seconds

```bash
cd /path/to/your-project
aegis init                 # Auto-detect scope (auto | backend | frontend | fullstack)
aegis doctor --repo        # Validate project rules and links without changing files
aegis baseline --save      # [Optional for brownfield repos] Lock existing debt; zero tolerance for new debt
```

By default, `init` preserves existing files and Git hook settings. Preview with `aegis init --dry-run` and use `--force` only when replacement is intended. Before writing, `learn` checks the configuration and lesson store. It stops on malformed JSON or conflicting manual edits.

<details>
<summary>More deployment options: Antigravity-only plugin install, repo-only team hooks &amp; GitHub Actions CI</summary>

#### Option A: Antigravity Native Plugin Only
```bash
git clone https://github.com/sinking-ai/aegis.git ~/.gemini/config/plugins/aegis
```

#### Option B: Repo-Only Team Sharing (No Global Install Required)
Run `aegis init` once and commit `AGENTS.md`, subdirectory rules, `.guardrails.json`, `.githooks/` and `.ast-grep/`. Teammates can run the following command after reviewing the scripts and confirming they can switch hook directories.
```bash
git config core.hooksPath .githooks
```

#### Option C · Check committed PR changes in GitHub Actions

`aegis check --base <ref>` checks changes from the common ancestor of the target and `HEAD` through `HEAD`. The example checks out the PR head and fetches the full history to find the common ancestor. Use `--all` for uncommitted work. It usually finds zero files in a clean checkout.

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

Use `--base` in a clean checkout. It ignores untracked files and fails on pending tracked changes, an invalid reference or missing shared history. Check ordinary test proofs and review stamps with `--staged` before committing. Requiring either conflicts with `--base`. For `check --base <ref> --require-regression`, first run `task verify --regression` in that checkout against the commit returned by `git merge-base <ref> HEAD`. The proof must match both the merge base and the current snapshot.

</details>

<details>
<summary>Files affected by global installation and removal</summary>

1. **Self-contained runtime**: Copies `bin/`, `core/`, `templates/` into `~/.aegis/` and exposes `~/.local/bin/aegis` (`.cmd` shim on Windows).
2. **Google Antigravity**: Installs native plugin `~/.gemini/config/plugins/aegis/` (`plugin.json`, `hooks.json`, `rules/AGENTS.md`, `agents/code-auditor.md`, and 3 skills).
3. **Codex CLI**: Creates `.aegis.bak` backups, appends `@.../GLOBAL_AGENTS.md` to `~/.codex/AGENTS.md`, and merges `PreToolUse / SessionStart / Stop` into `~/.codex/hooks.json`.
4. **Claude Code** backs up existing settings, adds a reference to `~/.claude/CLAUDE.md` and merges `PreToolUse / SessionStart / UserPromptSubmit / Stop` into `~/.claude/settings.json`.
5. **File ownership** is recorded in `~/.aegis/managed/` for Claude Code and CodeBuddy auditors, Antigravity plugin files, host bridges and CLI launchers. Reinstalls and uninstalls update or remove only recorded, unchanged copies. Existing user files, edited copies and older installations without a record are logged as `preserved`.
6. **Uninstall** with `aegis uninstall-global` after previewing the file list with `aegis uninstall-global --dry-run`. Your personal lessons in `~/.aegis/custom/` are preserved.

</details>

> [!TIP]
> **Agent integrations and coverage**
>
> | Channel | Covered Agents / IDEs | Enforcement Mechanism | Mount Strategy |
> | :--- | :--- | :--- | :--- |
> | **1. In-Process Bridges (`<0.5ms`)** | **Pi Agent (`pi-coding-agent`)**, **DeepSeek Harness (`DSH` Cordis)**, **OpenCode** | Direct ESM import of Aegis core (`tool_call` / `tools/pre-execute` / `tool.execute.before`), zero child-process overhead | Auto-detected by `install-global` + `init --adapters pi,opencode` |
> | **2. JSON hooks** | Antigravity, Claude Code, Codex CLI, Gemini CLI, Qwen Code, CodeBuddy, iFlow and Cline | Tool and lifecycle events vary by host | Use `aegis init --adapters cline` for Cline repository hooks and `install-global` for the other hosts |
> | **3. `Exit Code 2 + stderr`** | **Kimi Code CLI** (`~/.kimi-code/config.toml`) & generic CLI hooks | `--host exit2` writes redacted block reason to `stderr` & exits with code `2` on `PreToolUse` and `Stop` | Delimited `[[hooks]]` TOML block in `config.toml` |
> | **4. Repository rules and Git hooks** | Trae, Qoder, Tongyi Lingma, CodeBuddy, Comate, Cursor, Roo Code, Cline and Aider | Rule files reference the root `AGENTS.md`. Git hooks check commits. Aider also enables commit verification. | `aegis init --adapters auto\|all\|trae,qoder,aider,...` |

---

## 2. How It Works: Why Prompt-Only Rules Fail

Natural-language instructions inside `AGENTS.md` or `CLAUDE.md` decay reliably over long sessions due to 4 structural failure modes:

| Structural Failure Mode | Real-World Failure Mechanism | How `aegis` Fixes It Physically |
| :--- | :--- | :--- |
| **1. Long-Context Rule Decay** | After 10–15 turns, window switches, or compaction, markdown rules drown in code diffs; agents edit unrelated modules or mutate `App.tsx` | **Sub-5ms `PreToolUse` + `aegis task lock` + `SessionStart` + stateful drift pulse + `Stop` gate + `aegis handoff`** |
| **2. Goal-Driven Hook Evasion** | Blocked agents actively invent workarounds: `--no-verify`, `git -C`, `cat >`, symlinks, or editing `.guardrails.json` | **Tokenized Git Anti-Cheat + Config Self-Protection + Shell/Symlink Traversal Defense** |
| **3. Context Secret Pollution** | Scanners that print raw matching lines echo real credentials back into LLM chat history & logs | **`secret-guard.mjs` redacts every match (`****[REDACTED]`)** in hooks, CLI, and `doctor` |
| **4. Same-Session Self-Approval** | Asking the coding agent to review its own diff causes confirmation bias and skipped checks | **Isolated `code-auditor`** (`inheritMcp: false`) + **Diff SHA-256 stamp** + **Test proof** |

### Example terminal output

```text
# 1) PreToolUse blocks Clean Architecture path-alias leak & task scope violation (< 5ms)
[Hook Denied] [整洁架构依赖方向违规] src/domain/user.ts (domain 层) 禁止向外反向依赖 db 层 ("@db/client")；
              依赖箭头必须只往里指 (outer -> usecase -> ports -> domain)。

[Hook Denied] [aegis 任务范围锁] 不在当前任务「order-core」允许写入的 allowed_paths [internal/order/domain, internal/order/ports] 内: internal/payment/pay.go。

# 2) PreToolUse blocks shell redirections, symlinks, self-tampering & commit -am
[Hook Denied] [aegis Shell 旁路拦截] 禁止通过 Shell 命令写入冻结路径 (legacy/): legacy/hack.py
[Hook Denied] [aegis 路径冻结锁] 禁止写入受保护的冻结路径 (legacy/): internal/order/domain/escape.go (真实路径: legacy/secret.go)
[Hook Denied] [aegis 护栏自保护] 正在修改工程门禁/钩子/CI 配置文件 .guardrails.json，严禁 AI 私自削弱护栏，请用户确认是否授权修改。
[Hook Denied] [aegis 暂存纪律门禁] 禁止使用 git commit -a/-am 一锅端自动暂存提交；请先按文件精准 git add <files>。

# 3) Pre-commit gate catches redacted secrets & circular imports
[FAIL] [密钥防泄漏] src/config/db.ts 检测到疑似明文 GitHub Personal Access Token (ghp_****[REDACTED]): export const token = 'ghp_****[REDACTED]';
[FAIL] [密钥防泄漏] src/config/db.ts 检测到疑似明文 Database / Cache Credential URI (postgres://dbuser:***@prod.db.internal:5432/orders)
[FAIL] [整洁架构循环依赖拦截] 检测到模块循环依赖环: src/order/a.ts -> src/order/b.ts -> src/order/a.ts

# 4) Compliant delivery: bind test verification proof, sign off & unlock
$ aegis task verify -- npm test
[VERIFIED] 通过 3 项测试，凭据已绑定到工作区快照: .git/.aegis-verify.json (snapshot=9a4e1c20b7f1)
$ aegis check --staged --require-test
[PASS] aegis 门禁检查通过 (检查文件数: 3)
$ aegis review --stamp --reviewer code-auditor
[STAMPED] 已签发独立审查印章: .git/.aegis-stamp (hash=9a4e1c20b7f1)
$ aegis task unlock
```

---

## 3. Deep Dive: Eight Core Subsystems

<p align="center">
  <img src="./assets/architecture-en.svg" alt="Aegis 4-Layer Physical Harness & Self-Evolution Architecture" width="100%" />
</p>

### 3.1 Multi-Protocol Anti-Bypass `PreToolUse` Firewall ([hook-router.mjs](./core/hook-router.mjs))

Evaluates tool payloads from Antigravity (`edit_file`, `write_file`, `mcp_agy-fast_fast_apply_edits`, `run_command`, `mcp_agy-fast_fast_run_checks`), Claude Code / Codex / Qwen Code / CodeBuddy / iFlow (`Edit`, `Write`, `MultiEdit`, `Bash`), Gemini CLI (`BeforeTool`), Cline (`PreToolUse` + `replace_in_file` `SEARCH/REPLACE`), and Kimi Code CLI (`exit code 2`) with **5 hardening defenses**:
1. **Guardrail Self-Protection**: Prompts (`force_ask`)—or hard-denies under `AEGIS_SUBAGENT_LOCK=1`—any edit to `.guardrails.json`, `lefthook.yml`, `.githooks/`, `.git/hooks/`, `.aegis/baseline.json`, `.claude/settings.json`, `.codex/hooks.json`, or `.github/workflows/`; blocks `SKIP=...`, `git -c core.hooksPath=...`, and shell deletion of hooks.
2. **Symlink Traversal Resolution**: Resolves symlinks via `realpathSync` / `readlinkSync` (including dangling links and uncreated leaf paths) before checking `frozenPaths` and `taskScope`.
3. **Shell Write Side-Door Defense**: Extracts write targets from `>`, `>>`, `tee`, `sed -i` / `perl -i`, `cp`, and `mv` (safely ignoring `>=`, `=>`, `/dev/null`) and validates them against freeze locks, copies, guardrail configs, and `taskScope`.
4. **Tokenized Git Anti-Cheat**: Properly tokenizes shell quotes and global flags to catch `git -C /x commit --no-verify`, `git commit -am`, `git add .` during locked tasks, and `git push origin +main` force refspecs.
5. **Malformed Payload Fail-Safe**: Unparseable non-empty hook JSON returns `force_ask` instead of failing open as `allow`.

### 3.2 Clean Architecture Inward-Dependency Guard & Debt Ratchet ([arch-guard.mjs](./core/arch-guard.mjs) + [baseline.mjs](./core/baseline.mjs))

| Layer Classification | Default Path Patterns | `rank` | Allowed Dependencies (Helpers &amp; SDKs) | Blocked Direct Couplings (Layer Hygiene Only) |
| :--- | :--- | :---: | :--- | :--- |
| **`Domain`** | `domain/`, `entities/` | `0` | Stdlib, same-domain code + **pure utility libs (`uuid`, `decimal`, `zod`, `dayjs`, `lodash`, `pydantic`)** | **Direct imports in this layer** of DB/ORM drivers, Web frameworks, I/O cloud SDKs, env reads, or `ports/usecase/outer` |
| **`Ports`** | `port/`, `ports/` | `1` | `domain` + pure utility / type libs | `usecase`, `outer` (`infra/adapter/dao/handler`), and I/O ORMs/frameworks/cloud SDKs |
| **`UseCase`** | `usecase/`, `usecases/`, `application/` | `2` | `domain`, `ports` + pure utility libs | Bypassing `ports` into `outer`, I/O ORMs/frameworks/cloud SDKs, or sibling module internals |
| **`Outer`** | `infra/`, `adapter/`, `dao/`, `handler/`, `controller/`, `router/` | `3` | **100% free to use cloud SDKs (OSS/S3/SMS/Payment/LLM), ORMs, Redis, HTTP clients &amp; Web frameworks** + inner layers | Reaching directly into another module's private `infra/dao/repository/model` |
| **`Query` (Bypass)** | `query/`, `queries/`, `readmodel/`, `*_query.*`, `*.query.*` | `98` | **100% free to call read ORMs / SQL / query helpers** | **Pragmatic CQRS bypass: no forced 3-layer boilerplate for pure reads** |
| **`CompositionRoot`** | `cmd/`, `di/`, `bootstrap/`, `main.*`, `wire.go`, `app.module.ts` | `99` | All layers + all external SDKs / frameworks / env wiring | Exempt—single entrypoint deciding concrete adapters |

> [!IMPORTANT]
> **Clarification: Aegis NEVER bans open-source SDKs or utility libraries! It enforces *where* I/O SDKs live and prevents unapproved AI hallucinated installs:**
> 1. **Pure in-memory utility libraries (`uuid`, `decimal`, `zod`, `dayjs`, `lodash`, `pydantic`)**: **100% allowed across ALL layers including `domain/`**—never blocked.
> 2. **Cloud &amp; I/O SDKs (OSS/S3, payments, SMS, LLM, ORMs, Axios/Redis)**: **100% allowed in outer `infra/`, `adapter/`, `handler/`, `cmd/`, and `query/`**—only blocked from leaking directly into `domain/ports/usecase` (and even edge cases allow inline `// reason: ...` exemptions).
> 3. **Warnings &amp; offline sandbox**: Adding dependencies in `package.json`/`go.mod` only triggers a human-review `[WARN]` (to catch slopsquatting), and the kernel offline cage only wraps optional local code-scanner CLIs during `aegis check`—never your runtime app.

- **Alias & Multi-Line Import Resolution**: Parses `tsconfig.json` / `jsconfig.json` (JSONC) `paths` (`@db/*`) and `go.mod` module prefixes, handles multi-line Go `import (...)` diffs accurately, runs 3-color DFS circular dependency detection (`detectCircularDependencies`), and supports incremental brownfield onboarding via `.aegis/baseline.json` (`--save` / `--shrink`).

### 3.3 Dynamic Task Scope Lock & Diff-Bound Test Proof ([task-scope.mjs](./core/task-scope.mjs))

- Stores `.aegis-task-scope.json` and `.aegis-verify.json` inside `.git/` (resolved via `git rev-parse --git-dir`), keeping `git status` clean and isolating parallel `git worktree` agents automatically.
- Boundary-safe rule matching (`normRel === rule || normRel.startsWith(rule + '/')`) prevents prefix collisions (`internal/order/domain_extra/` cannot bypass `internal/order/domain`).
- `AEGIS_SUBAGENT_LOCK=1` locks down restricted workers from running `aegis task unlock`.
- `aegis task verify -- <cmd>` runs one test command in the working tree. To issue a **v3 test proof**, Aegis requires a successful exit, at least one passing test by default, zero failures and an unchanged snapshot. It recognizes common Node TAP/spec, pytest, `go test -v`, Cargo, Jest and Vitest reports. Empty scripts, all-skipped runs and unrecognized summaries fail verification. Each attempt clears the previous proof. Rerun verification to replace older proof versions.
- The snapshot includes all untracked files that Git does not ignore. You can stage the same content after testing. `aegis check --staged --require-test` rejects partial changes and missing files. Use `aegis task verify --staged -- <cmd>` to detect a mismatch before running tests.

#### Verify that a test fails before the fix and passes afterward

This example assumes `HEAD` is a trusted pre-fix commit and the fix and regression test are still uncommitted. Run from the repository root. In `--test-files`, list every test file named in the command or changed since the baseline, separated by commas.

```bash
aegis task verify --regression HEAD --test-files test/refund.test.mjs -- node --test test/refund.test.mjs
git add src/refund.mjs test/refund.test.mjs
aegis check --staged --require-regression
aegis review --packet
# Stamp only after independent approval
aegis review --stamp --require-regression --reviewer code-auditor
```

Aegis exports the baseline using a temporary index, copies in the selected current tests and runs the same command in the temporary copy and then the working tree. It leaves your branch in place and installs no dependencies. Tests run with your local permissions and environment. Only use code and commands you trust.

The baseline must produce identifiable failures. Every failed test must pass under the same name on the current version. Node and pytest require recognizable assertion failures. Use `node --test` or `pytest -v`. Go matches named PASS/FAIL results from `go test -v`. Missing dependencies, startup errors, renamed tests and totals alone cannot establish a regression. The proof records the baseline commit and match count. Review the assertions to confirm they exercise the bug.

### 3.4 Scoped Diff Gates, 12-Rule Redacted Secrets & Kernel Offline Cage ([verify-guardrails.mjs](./core/verify-guardrails.mjs) + [secret-guard.mjs](./core/secret-guard.mjs) + [offline-runner.mjs](./core/offline-runner.mjs))

- **Lockfile & Binary Hygiene**: Automatically skips `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `go.sum`, `Cargo.lock`, images, and NUL-byte binaries from `>1,500`-line monolith bloat alerts.
- **12-Rule Secret Scanner (`secret-guard.mjs`)**: Detects OpenAI, Anthropic, GitHub (`ghp_/gho_/github_pat_`), GitLab, Slack, Stripe, Google API, AWS, Aliyun, private keys, and DB credential URIs; skips mock placeholders (`EXAMPLE`/`DUMMY`/`localhost`) and audited suppressions (`aegis:allow-secret reason: ...`); **redacts every match to `****[REDACTED]`**.
- **Prompt-Injection Diff Guard & Kernel Sandbox**: Blocks diff comments trying to instruct `code-auditor` to bypass rules, and wraps optional host CLIs inside `sandbox-exec` (macOS) / `unshare -rn` (Linux) with telemetry env vars disabled.

#### What changed-file checks cover

| Check | Default behavior and limits |
| :--- | :--- |
| Existing data | `check` flags deletion, moves, emptying and file-type changes on protected paths. For existing JSON it also checks for parse failures, lost object keys and shorter arrays. Review same-length array edits manually. The pre-write hook rejects destructive JSON overwrites and asks before replacing other nonempty files. Diff checks cover partial edits. |
| Error handling | In changed JS/TS, Go and Python error handlers, Aegis flags common empty branches and explicit success returns as errors. Explain intentional exceptions in a `reason:` or `原因:` comment inside the handler. |
| Test content | For common JS/TS and Python test forms, `check` flags changed tests that are empty or contain only obviously true assertions. `task verify` also checks explicit test files, or recognized repository tests when no files are specified. |
| Duplication and complexity | JS/TS, Go and Python production code triggers warnings for repeated blocks of 10 consecutive effective lines containing new code, or added decisions in functions scoring above 15. Unchanged reference files have an 8 MiB budget. After that, comparison uses only loaded references. This token-based analysis skips tests and common generated files. |
| API contracts | With `contractChecks` configured, a change to either side or `.guardrails.json` triggers comparison of both declarations. `aegis doctor --repo` checks all configured pairs. Missing files, missing declarations and unsupported syntax are errors. |

Merge the following into `.guardrails.json`, then run `aegis doctor --repo`. Paths are relative to the repository root.

```json
{
  "contractChecks": [{
    "frontend": { "file": "web/order.ts", "type": "Order" },
    "backend": { "file": "api/openapi.json", "pointer": "/components/schemas/Order" }
  }]
}
```

For example, TS `interface Order { /** @unit cent */ amount: number }` matches a JSON object with `"required": ["amount"]` and `"properties": {"amount": {"type": "integer", "x-unit": "cent"}}`. For a Go backend, use `{"file":"api/order.go","type":"Order"}` and declare the unit with field tags `json:"amount" unit:"cent"`.

The check compares field names, requiredness, nullability, types, enums and explicit units. TS `number` accepts both JSON `integer` and `number`. Supported inputs include simple TS `interface` / `type` declarations, Go structs with JSON tags, and local JSON Schema or OpenAPI JSON. Omit `pointer` for the root object. `$ref` stays within the same document. Cross-file types, YAML and complex derived types are unsupported. Test unit conversions and business rules separately.

### 3.5 Physically Read-Only Auditor & SHA-256 Stamp ([code-auditor.md](./agents/code-auditor.md) + [review-pack.mjs](./core/review-pack.mjs))

- `code-auditor` runs with `inheritMcp: false` and read-only tools `[read_file, run_command]` (blocked from writes or mutating git/shell commands when `AEGIS_READONLY=1`), verifies 8 dimensions, treats all diff text strictly as untrusted data, and issues `.git/.aegis-stamp` bound to the staged diff SHA-256.

### 3.6 Dual-Layer 0-Token Self-Evolution & Bundled Skills ([core/learn.mjs](./core/learn.mjs) + `skills/`)

Bundled skills (`task-breakdown`, `code-review`, `aegis-learn`) plus `aegis learn` compile team conventions into `.aegis/` (repo-shared) or `~/.aegis/custom/` (personal cross-project, preserved across reinstall/uninstall) with `--paths`/`--tags` scoping and zero-dependency 5D context matching (`aegis learn match`).

### 3.7 Lifecycle Anti-Amnesia Hooks & Cross-Window Handoff ([session-memory.mjs](./core/session-memory.mjs))

Stops context drift across **fresh windows**, **pre-existing legacy conversations**, **post-`/compact` amnesia**, and **unverified early stops**:
- **`SessionStart` Startup Capsule (`<= 1.5 KB`)**: Injects filled-in canonical components & `L1` commands from `AGENTS.md` (skipping `<todo>` placeholders), `.guardrails.json` boundaries, active `aegis task` locks, `.aegis-handoff` state, and top context-matched lessons (filtered by `projectScope` and ranked via `--paths`, `--tags`, active locks/dirty files, and user prompt keywords) right at Turn 0.
- **Stateful `PreInvocation` / `UserPromptSubmit` Pulse**: Tracks per-conversation invocation/step state in `.git/.aegis-sessions/`. Leaves normal short turns untouched (**0 token overhead**, preserving prompt cache) while automatically firing when: (1) an uninitialized historical chat wakes up, (2) context compaction shrinks `initialNumSteps`, (3) `task lock` or `handoff` changes, or (4) every `12` invocations / `40` steps.
- **Loop-Proof `Stop` Completion Gate**: Scans tracked and **untracked new files** on turn end; blocks delivery (`decision: "continue"` / `"block"`) if violations or missing `requireVerifiedTest` proof remain, while immediately allowing pure Q&A sessions, `continuationActive: true` / `stop_hook_active: true`, and `USER_CANCELED`.
- **Handoffs** are saved in `.git/.aegis-handoff.*`. Run `aegis handoff save --shared` to also write `.aegis/HANDOFF.md`. Once committed, a fresh clone can restore the original branch, summary, completed items, next steps and notes. A valid local JSON handoff takes precedence.

### 3.8 Universal 4-Channel Multi-Agent Adapters ([agent-adapters.mjs](./core/agent-adapters.mjs))

Covers 15+ international and Chinese AI coding agents through four zero-bloat channels without duplicating standards or polluting clean machines:
- **1. 5-Dialect JSON Hook Router**: `--host antigravity|claude|gemini|cline` normalizes file-write tools, shell commands, and `SEARCH/REPLACE` diffs.
- **2. In-Process `< 0.5 ms` Native Bridges**: `createPiExtension` (Pi Agent `pi-coding-agent`), `createDshPlugin` (DeepSeek Harness `DSH` Cordis `tools/pre-execute`), and `createOpenCodePlugin` (OpenCode `tool.execute.before` + `session.*`) block violations directly in-process.
- **3. POSIX `stderr` + `Exit Code 2` Channel**: `--host exit2` integrates Kimi Code CLI and custom shell harness wrappers.
- **4. Single-Source Repo `AGENTS.md` Thin Pointers + `.aider.conf.yml` / `.githooks`**: `aegis init --adapters auto` emits lean pointers for Trae, Qoder, Tongyi Lingma, CodeBuddy, Comate, Cursor, Cline, Roo Code, and Aider without duplicating the rule body.

---

## 4. Stack Separation, Task Breakdown & SOPs

- **Scoped Init**: Pure frontend repos strip `sql`, `architecture`, and Go/Python AST rules; monorepos generate isolated `AGENTS.md` cards inside `server/` & `web/` (`miniapp/`, `mobile/`, etc.). See [BACKEND_STANDARD.md](./templates/standards/BACKEND_STANDARD.md), [FRONTEND_STANDARD.md](./templates/standards/FRONTEND_STANDARD.md), and [COLLABORATION_STANDARD.md](./templates/standards/COLLABORATION_STANDARD.md).
- **Stage 0 Task Breakdown ([TASK_BREAKDOWN_STANDARD.md](./templates/standards/TASK_BREAKDOWN_STANDARD.md))**: Clarify ambiguities ➔ classify `S/M/L` ➔ 3 read-only checks (canonical modules / callers / monolith line counts) ➔ build backend changes **Inside-Out** (`Domain+Tests ➔ Ports ➔ UseCase ➔ Outer Adapters ➔ Composition Root`, skipping boilerplate for `query/`) ➔ trigger Stop-Loss Re-Plan on 2 consecutive failures or scope overflow.
- **Dedicated Workflows ([WORKFLOW_AND_COMMIT_STANDARD.md](./templates/standards/WORKFLOW_AND_COMMIT_STANDARD.md))**: Separate `feat`, `fix` (root cause + mandatory regression test), and `refactor` (zero behavior change, strictly separate commit) enforced by `aegis check-commit`.

---

## 5. Four Practical Playbooks

### Playbook 1: Standard Feature / Bug Fix Loop
```bash
aegis task lock --name "order-refund" --allow "internal/order/domain,internal/order/ports,internal/order/usecase"
aegis task verify -- go test -v ./internal/order/...
git add internal/order/
aegis check --staged --require-test
aegis review --packet
aegis review --stamp --reviewer code-auditor --require-test
aegis task unlock
git commit -m "feat(order): enforce domain refund window check"
```

### Playbook 2: Brownfield Legacy Repo Onboarding (`Baseline` Ratchet)
```bash
aegis init
aegis baseline --save                      # Captures legacy monolith & arch violations in .aegis/baseline.json
aegis baseline --check                     # Fails only on new violations/cycles; legacy entries stay grandfathered
aegis baseline --shrink                    # Shrinks baseline after debt cleanup (refuses bloat without --force)
```

### Playbook 3: Multi-Agent / Swarm Worker Isolation (`git worktree`)
```bash
AEGIS_TASK_NAME="worker-order" \
AEGIS_ALLOWED_PATHS="internal/order/domain,internal/order/usecase" \
AEGIS_FORBIDDEN_PATHS="internal/payment,web/" \
AEGIS_SUBAGENT_LOCK=1 \
aegis hook pre-tool-use
```

### Playbook 4: Compile Mistakes into Permanent 0-Token Blocks
```bash
aegis learn add --project --domain backend \
  --title "Ban naive time.Now()" --reason "Use clock.NowUTC()" --forbid "time\\.Now\\(\\)" \
  --paths "internal/order,internal/pay" --tags "timezone,utc,order"
aegis learn match --query "order refund timezone" --files "internal/order/service.go"
aegis learn show L-xxxxxxxx                # Substitute the ID returned above
aegis learn promote L-xxxxxxxx             # Promote to ~/.aegis/custom/ across all repos
```

---

## 6. CLI Reference, `.guardrails.json` Dictionary & API

| Command | Flags | Purpose |
| :--- | :--- | :--- |
| `aegis install-global` | `--targets auto\|all\|<list>`, `--dry-run`, `--home <dir>` | Auto mode sets up Antigravity, Claude Code and Codex and detects other hosts. Use `--targets codex` for Codex alone |
| `aegis uninstall-global` | `--dry-run`, `--home <dir>` | Remove hooks and managed extensions while preserving personal lessons and custom auditor files |
| `aegis init` | `--scope auto\|backend\|frontend\|fullstack`, `--adapters auto\|all\|none\|<list>`, `--dry-run`, `--force` | Scaffold scoped `AGENTS.md`, portable Git hooks and optional IDE pointers |
| `aegis task` | `lock --allow --forbid --name`, `status`, `unlock`, `verify [--staged] [--regression <ref> --test-files <path[,path]>] -- <cmd>` | Limit edits, run tests and record a snapshot-bound v3 proof |
| `aegis handoff` | `save [--summary --done --next --notes --shared]`, `show [--json]`, `clear` | Save/load/clear redacted cross-window progress capsules |
| `aegis baseline` | `--save [--force]`, `--shrink`, `--check`, `--json` | Brownfield debt baseline ratchet (shrink-only) |
| `aegis check` | `--staged` / `--all` / `--base <ref>`, `--json`, `--format text\|json\|github`, `--strict-warnings`, `--strict-stamp`, `--require-test`, `--require-regression`, `--no-external` | Check the index by default, local changes including untracked files with `--all`, or committed changes from the common ancestor through `HEAD` with `--base` |
| `aegis check-commit` | `--file <path>` / `--message <text>` | Validate `<type>(<scope>): <subject>`, anti-slop & `refactor+fix` split |
| `aegis review` | `--packet`, `--stamp [--require-test] [--require-regression]`, `--verify-stamp`, `--reviewer <name>` | Build a review packet, check required proofs before stamping, and issue or verify the stamp |
| `aegis learn` | `add [--forbid --pair --freeze --paths --tags]`, `match`, `list`, `show <id>`, `promote <id>`, `remove <id>` | Project & global self-evolution with 5D context matching |
| `aegis hook` | `pre-tool-use`, `session-start`, `pre-invocation`, `user-prompt-submit`, `stop` (`--host antigravity\|claude\|gemini\|cline\|exit2`) | Multi-dialect stdin/stdout & exit-code-2 tool/lifecycle adapter |
| `aegis doctor` | `--json`, `--home <dir>` | Inspect host integrations and local tools |
| `aegis doctor --repo` | `--cwd <dir>`, `--json`, `--format text\|json\|github` | Validate an initialized repository without changing it |

### Reading diagnostics in a terminal or CI

```bash
aegis check --all --json
aegis doctor --repo --format github
aegis learn show L-xxxxxxxx --global --json
```

- `check` and `doctor --repo` default to text. `--json` is equivalent to `--format json`. In JSON mode, stdout contains a single object with `version`, `ok`, `mode`, `summary`, `diagnostics` and either `changedFiles` or `checkedFiles`. A resolved Git range includes full commit SHAs in `range.from` and `range.to`.
- Each diagnostic has `ruleId`, `severity`, `file`, `line` and `message`. Lines start at 1 and refer to the index for staged checks. File and line are nullable when a finding spans multiple files or lines. JSON and [GitHub annotations](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#setting-an-error-message) omit source excerpts and external scanner logs. For a saved pattern, follow the `aegis learn show <id>` hint to read the lesson locally.
- Checks return 0 on success, 1 on failure and 2 for conflicting scope or output options. With `--strict-warnings`, a warning returns 1 and retains severity `warning`.
- `doctor --repo` checks the root `AGENTS.md`, JSON syntax and prohibited regexes in `.guardrails.json`, protected data paths, test and quality policies, all configured contracts, adapter links and lesson references. Older Cline cards can be repaired by pointing the root link in `.clinerules/00-aegis.md` at `../AGENTS.md` and keeping all other edits.
- `learn show` returns a single redacted entry, checking project rules first. Use `--global` or `--project` to limit the scope. A missing ID returns 1.

<details>
<summary>Full <code>.guardrails.json</code> Schema, Environment Variables &amp; Node.js ESM API</summary>

| Field | Default | Purpose |
| :--- | :--- | :--- |
| `projectScope` | `"auto"` | `"backend" \| "frontend" \| "fullstack"` gate scoping |
| `frozenPaths` | `["legacy/", "third_party/", "test-reports/"]` | Permanently blocked paths across edit tools & shell side-doors |
| `globalShellPaths` | `["web/src/App.tsx", "web/src/index.css"]` | Shared shell files requiring explicit `force_ask` confirmation |
| `monolithLineThreshold` / `monolithMaxNetGrowth` | `1500` / `30` | Net line growth cap on legacy non-lock/non-binary files |
| `requireReviewStamp` / `requireVerifiedTest` | `false` / `false` | Require `check` to validate a review stamp or ordinary test proof, respectively |
| `protectedDataPaths` | `["config/", "data/", "settings.json", "config.json"]` | End directories with `/`. Files can match a path suffix. Your list replaces the defaults and `[]` disables this check |
| `verification.minPassedTests` | `1` | Minimum passing test count, a positive integer |
| `verification.allowedCommands` | `[]` | Empty uses built-in test commands. A nonempty list matches exact commands such as `["node --test test/refund.test.mjs"]`. A recognized report is still required |
| `verification.requireRegression` | `false` | Require regression proof. For one run, use `check --require-regression` or `review --stamp --require-regression` |
| `quality.errorHandling` / `quality.severity` | `"error"` / `"warning"` | Control exception handling and duplication/complexity separately. Each accepts `error`, `warning` or `off` |
| `quality.minDuplicateLines` / `quality.maxComplexity` | `10` / `15` | Minimum repeated effective lines and maximum estimated function complexity. Set either to `0` to disable that check |
| `contractChecks` | `[]` | Compare paired `frontend` and `backend` declarations as shown in 3.4. `pairedSync` separately checks whether paired files changed together |
| `architecture` | `{ enabled: true, ignoreTests: true, enforceModuleIsolation: true, detectCycles: true, layers, moduleRoots, forbiddenTechPackages }` | Clean Architecture layer mapping, alias check & DFS cycle gate (omitted for pure frontend) |
| `pairedSync` | `[]` | Enforce paired updates (e.g., routes + API contract docs) |
| `lifecycle` | `{ sessionStart, pulseRefresher, stopGate, pulseEveryInvocations: 12, pulseEverySteps: 40, maxCapsuleBytes: 1500 }` | Configure startup capsule, drift/compaction re-anchoring, and completion `Stop` gate |

**Environment Variables:** `AEGIS_HOME`, `AEGIS_READONLY=1`, `AEGIS_ALLOWED_PATHS`, `AEGIS_FORBIDDEN_PATHS`, `AEGIS_TASK_NAME`, `AEGIS_SUBAGENT_LOCK=1`.

When a file lock and a process allowlist are both active, paths must satisfy both. A process allowing `src` still respects a file lock limited to `src/orders`. Exclusions from both lists apply. Overlapping wildcard rules are displayed with `∩`.

**ESM API:** `import { evaluatePreToolHook, evaluateSessionStartHook, evaluatePulseHook, evaluateStopHook, createPiExtension, createDshPlugin, createOpenCodePlugin, saveHandoff, runGuardrailsCheck, getLearnedRule, runRepoDoctor, scanArchitectureContent, detectCircularDependencies, saveBaseline, shrinkBaseline, redactSecrets, lockTaskScope, recordTaskVerification, writeReviewStamp } from 'aegis-guard-cli';`

</details>

---

## 7. Ecosystem Comparison

| Task | Reference projects | How Aegis applies the idea |
| :--- | :--- | :--- |
| Keep session context short | [Claude-Mem](https://docs.claude-mem.ai/usage/search-tools) and [Engram](https://github.com/Gentleman-Programming/engram#for-agents) retrieve candidates first and fetch details by ID | Session start lists up to four saved lessons and a refresh lists up to two. Each preview fits within 120 bytes. Use `aegis learn show <id>` to read the full entry from local project or personal storage. |
| Detect stale rules | [Rulesync](https://rulesync.dyoshikawa.com/guide/dry-run) checks generated output with `generate --check`. [Ruler](https://github.com/intellectronica/ruler) distinguishes generated files from user content. | `doctor --repo` validates config and links while allowing edits to team instructions. It checks existing adapter cards with an Aegis heading and makes no assumptions about which hosts the team selected. |
| Select changed code | [pre-commit](https://pre-commit.com/#pre-commit-run) selects files by Git refs. [reviewdog](https://github.com/reviewdog/reviewdog#filter-mode) distinguishes added lines from changed files. | `check --base <ref>` compares the merge base with HEAD. Line rules report the new line number. Architectural and cross-file checks can report file or repository findings. |
| Locate problems in CI | [Ruff](https://docs.astral.sh/ruff/tutorial/) shows rule IDs and source locations. [agnix](https://github.com/agent-sh/agnix) supports GitHub annotations. | `check` and `doctor --repo` share diagnostic fields. GitHub Actions reads annotations from stdout without any API calls from Aegis. |

These projects informed the design. The core still runs on Node.js built-ins and local Git alone.

---

## 8. Frequently Asked Questions

1. **Does `aegis` conflict with `agy-fast`, `tokless`, or Claude/Codex HUD hooks?**
   No—`hook-router.mjs` natively parses `mcp_agy-fast_fast_apply_edits` / `run_checks` payloads in `< 5 ms`, and `install-global` merges hook entries non-destructively without overwriting existing HUD/status hooks.
2. **How do I add a justified exception without disabling guardrails?**
   Append an explicit `reason:` (or `原因:`) comment on that line (e.g., `// nolint:errcheck reason: closed cleanly` or `// aegis:allow-secret reason: unit test mock`). Unexplained suppressions remain blocked.
3. **Can I customize layer folder names if my repo doesn't use `domain/ports/usecase`?**
   Yes—override `architecture.layers` in `.guardrails.json`. Unlayered utility repos (`unclassified`) trigger zero false positives.
4. **Will `aegis` block cloud SDKs (`@aws-sdk/client-s3`, Aliyun OSS) or utility packages (`zod`, `lodash`, `decimal`, `dayjs`)?**
   No—pure in-memory utility libraries are 100% allowed in all layers including `domain/`, and I/O or cloud SDKs are 100% allowed in outer `infra/`, `adapter/`, `handler/`, `cmd/`, and `query/` layers. Aegis only stops I/O SDKs from leaking directly into inner `domain/ports/usecase` files.
5. **What can a Harness like `aegis` NOT replace?**
   Business correctness (e.g., refund formulas), architectural trade-offs, and automated refactoring of pre-existing 3,000-line spaghetti files (though `+30` caps + `baseline` stop further bloat).
6. **How does `aegis` stop AI amnesia across fresh windows, pre-existing legacy chats, and `/compact` summaries?**
   Starting in `v1.3.0`, `SessionStart` injects a bounded `<= 1.5 KB` memory capsule at Turn 0; stateful `PreInvocation` / `UserPromptSubmit` wakes up uninitialized historical sessions on first contact and re-anchors on compaction, scope changes, or every `12` invocations (`40` steps) with zero overhead on normal turns; `Stop` blocks premature delivery if modified/untracked files still fail checks or lack required test proof; and `aegis handoff` preserves redacted progress snapshots across windows (all integrated natively across Pi Agent, DSH, Gemini CLI, Cline, Qwen, CodeBuddy, and Kimi CLI in `v1.4.0`).

---

## 9. Security Boundaries, Anatomy & Zero-Network Audit

<details>
<summary>Inspect repository tree &amp; 2-minute local offline verification commands</summary>

```text
aegis/
├── bin/aegis.mjs                      # Unified zero-dep CLI entrypoint
├── bin/diagnostics.mjs                # Terminal, JSON and GitHub Actions diagnostic output
├── core/                              # Pure Node.js >= 20 modules (0 external deps, 0 internal cycles)
│   ├── hook-router.mjs                # 5-dialect PreToolUse blocker + self-protection + symlink/shell defense
│   ├── agent-adapters.mjs             # In-process <0.5ms bridges for Pi Agent, DeepSeek Harness & OpenCode
│   ├── session-memory.mjs             # SessionStart wakeup + stateful drift pulse + Stop gate + handoff capsule
│   ├── arch-guard.mjs                 # Clean Architecture guard + tsconfig/go.mod aliases + DFS cycle detection
│   ├── task-scope.mjs                 # Dynamic allowed_paths lock & diff-bound test proof (.git/.aegis-verify.json)
│   ├── secret-guard.mjs               # 12-rule redacted secret & DB-URI scanner (zero plaintext echo)
│   ├── baseline.mjs                   # Brownfield debt ratchet (.aegis/baseline.json)
│   ├── commit-check.mjs               # Conventional Commits, anti-slop & shell tokenizer
│   ├── config.mjs & git-utils.mjs     # Shared config loader & SHA-256 git diff primitives
│   ├── verify-guardrails.mjs          # Scoped diff gate (lockfile-safe + scope + arch + prompt-injection + baseline)
│   ├── offline-runner.mjs             # OS kernel offline cage (sandbox-exec / unshare -rn / DO_NOT_TRACK)
│   ├── review-pack.mjs                # Anti-injection review packet & SHA-256 stamp issuer/verifier
│   ├── learn.mjs                      # Dual-layer self-evolution store (project .aegis/ + ~/.aegis/custom/)
│   ├── init-project.mjs               # Scoped stack detector, subdir isolation & portable git hooks
│   ├── install-global.mjs             # Host installation, configuration merging and removal
│   ├── managed-files.mjs              # Ownership records for generated host files
│   ├── repo-doctor.mjs                # Read-only repository config and link checks
│   └── doctor.mjs                     # Read-only host mount, redacted secret & sandbox auditor
├── templates/ & assets/               # Domain standards, adapters, local SVG badges, showcases & diagrams
├── plugin.json & hooks.json           # Native Antigravity plugin manifest & hook descriptor
├── rules/ & agents/ & skills/         # Global rules, physically read-only code-auditor & 3 skills
└── test/                              # Integration and regression tests
    ├── cli.test.mjs                   # CLI formats, diagnostic locations, exit codes and lesson lookup
    ├── aegis.test.mjs                 # Core hooks, task scopes, architecture, secrets and baselines
    ├── multi-agent.test.mjs           # Host protocols, bridges, installation and removal
    ├── session-memory.test.mjs        # Session lifecycle and local and shared handoffs
    └── deep-edge-cases.test.mjs       # Commit ranges, baselines, subdirectories and memory matching
```

```bash
npm test                                       # Run the full test suite
node ./bin/aegis.mjs check --all --no-external # Dogfood static gate check
node ./bin/aegis.mjs doctor                    # Host audit
npm pack --dry-run                             # Verify zero-dep tarball contents
```

</details>

- **Zero-Network Guarantee**: `aegis` contains zero telemetry, analytics, update checks, or outbound network client code. Any optional host scanner runs with `DO_NOT_TRACK=1`, `GOPROXY=off`, and `TRIVY_DISABLE_TELEMETRY=true` inside OS kernel network-isolation cages (`sandbox-exec` / `unshare -rn`).

## License

[MIT](./LICENSE) · See [CHANGELOG.md](./CHANGELOG.md), [CONTRIBUTING.md](./CONTRIBUTING.md), and [SECURITY.md](./SECURITY.md).
