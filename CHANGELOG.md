# Changelog

All notable changes to **Aegis (`aegis-guard`)** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.4.0] - 2026-12-09 — Universal Domestic & International Multi-Agent Ecosystem

### Added
- **5 Normalized Hook CLI Dialects** (`core/hook-router.mjs`, `core/session-memory.mjs`): unified `--protocol auto|antigravity|claude|gemini|cline|exit2` handling across Google Antigravity, Claude Code / Codex / Qwen Code / CodeBuddy / Qoder / iFlow, Gemini CLI (`BeforeTool` / `AfterAgent`), Cline (`PreToolUse` / `TaskStart` / `TaskResume` / `TaskCancel` + `replace_in_file` `SEARCH/REPLACE` diff parser), and Kimi Code CLI (`stderr` + exit code `2`).
- **In-Process `< 0.5 ms` Native Plugin Bridges** (`core/agent-adapters.mjs`): added `createPiExtension` (Pi Agent `pi-coding-agent`), `createDshPlugin` (DeepSeek Harness `DSH` Cordis `tools/pre-execute`), and `createOpenCodePlugin` (OpenCode `tool.execute.before` + `session.*`), plus `buildGlobalBridgeSource` and portable zero-personal-path `buildPortableRepoBridgeSource`.
- **Smart Non-Polluting Global & Repo Adapters**:
  - `aegis install-global --targets auto|all|<list>` detects installed agents cleanly without creating empty directories on unconfigured hosts and supports full clean `uninstallGlobal`.
  - `aegis init --adapters auto|all|none|<list>` generates thin `AGENTS.md` pointers for Trae, Qoder, Tongyi Lingma, CodeBuddy, Baidu Comate, Cursor, Windsurf, Cline, Roo Code, Aider (`.aider.conf.yml` with `git-commit-verify: true`), Pi Agent, and OpenCode without duplicating standard text.
  - `aegis doctor` now includes `ecosystemMounts` health status.
- **Multi-Agent Test Suite**: added `test/multi-agent.test.mjs` (3 suites, bringing total coverage to `21/21`).

## [1.3.0] - 2026-12-09 — Lifecycle Anti-Amnesia Engine & Cross-Window Handoff

### Added
- **Lifecycle Anti-Amnesia Engine** (`core/session-memory.mjs`):
  - `SessionStart` startup memory capsule (`<= 1.5 KB` UTF-8 budget, skipping `<填写...>` / `<todo>` placeholders).
  - Stateful `PreInvocation` / `UserPromptSubmit` drift pulse tracked per conversation in `.git/.aegis-sessions/` (`0-Token` silent on normal short turns; pulses on uninitialized legacy chat wake-up, `/compact` step drop, task lock/handoff changes, or every `12` invocations / `40` steps).
  - Loop-proof `Stop` completion gate scanning tracked and untracked new files (`core/git-utils.mjs` `listUntrackedFiles`), respecting `continuationActive` / `stop_hook_active` / `USER_CANCELED` and skipping pure Q&A turns on pre-existing dirty repos.
- **Cross-Window Handoff Capsules**: `aegis handoff save|show|clear` stores redacted state inside `.git/.aegis-handoff.*` (zero `git status` clutter; optional `--shared` writes `.aegis/HANDOFF.md`).
- **Lifecycle Test Suite**: added `test/session-memory.test.mjs` (3 suites).

## [1.2.0] - 2026-12-09 — Clean Architecture Guard, Debt Ratchet, Redacted Secrets & Task Lock

### Added
- **Cross-Language Clean Architecture Guard** (`core/arch-guard.mjs`): enforces inward-only dependencies (`Domain -> Ports -> UseCase -> Outer -> Entry`), exempts pure utility libraries, resolves `tsconfig.json` / `jsconfig.json` / `go.mod` aliases, and detects cross-file circular imports via DFS.
- **Brownfield Debt Ratchet** (`core/baseline.mjs`): `.aegis/baseline.json` supports `--save`, `--check`, and `--shrink` to grandfather legacy violations while blocking new debt.
- **Dynamic Task Scope Lock & Diff-Bound Verification** (`core/task-scope.mjs`): `aegis task lock|verify|status|unlock` enforces `allowed_paths` pre-write boundaries and binds test pass proof to staged/working diff SHA-256 hashes (`.git/.aegis-verify.json`).
- **12-Rule Redacted Secret Scanner** (`core/secret-guard.mjs`): detects tokens, private keys, and credential URIs with placeholder exemptions and strict `REDACTED` output masking.
- **5 Anti-Bypass `PreToolUse` Defenses** (`core/hook-router.mjs`): guardrail self-protection, symlink traversal resolution, shell write side-door inspection, tokenized git anti-cheat, and fail-safe `force_ask` on malformed hook payloads.

## [1.1.0] - 2026-12-08 — Stack-Scoped Standards, Stage-0 Task Breakdown & Dual-Layer Self-Evolution

### Added
- **Stack-Scoped Project Initialization**: `aegis init --scope auto|backend|frontend|fullstack` prunes backend SQL/architecture or frontend noise and generates isolated subdirectory `AGENTS.md` cards for monorepos.
- **Six-Pack Engineering Standards & Commit Gate**: `templates/standards/*.md`, `aegis check-commit` (`Conventional Commits`, anti-filler filter, `refactor` commit purity), and bundled skills (`task-breakdown`, `code-review`, `aegis-learn`).
- **Dual-Layer `0-Token` Self-Evolution** (`core/learn.mjs`): `aegis learn add|list|promote|remove` compiles team conventions into `.aegis/` or `~/.aegis/custom/`.

## [1.0.0] - 2026-12-08 — Initial Zero-Dependency Offline Release

### Added
- Pure Node.js (`>= 20`) zero-dependency `aegis` CLI core, OS kernel offline cage (`sandbox-exec` / `unshare -rn`), physically read-only `code-auditor` + SHA-256 review stamp (`.git/.aegis-stamp`), and `aegis doctor`.
