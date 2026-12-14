# Changelog

All notable changes to **Aegis (`aegis-guard-cli`)** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.6.1] - 2026-12-15

### Fixed
- The quick starts now cover installation from npm and a full source checkout. The shell and PowerShell installers require files from the repository and cannot run from a downloaded script alone.
- Release previews can inspect an already published tarball without triggering npm's duplicate version check.

### Changed
- Stable GitHub Releases now publish a tested tarball to npm through GitHub Actions using trusted publishing and provenance.

## [1.6.0] - 2026-12-14

### Added
- The npm package name is `aegis-guard-cli`. The command stays `aegis`. Run `aegis --version` or `aegis -v` to verify the installed version.
- `aegis learn show <id>` reads a single redacted lesson from the project or global store. Session previews include lesson IDs and leave room for next steps and the completion reminder.
- `aegis doctor --repo` checks project configuration, regular expressions, Aegis adapter links and lesson references without modifying the repository.
- `aegis check` and `aegis doctor --repo` support JSON and GitHub Actions annotations. Line-level checks report the file, line and rule ID. Machine-readable output excludes source excerpts and scanner logs.

### Fixed
- Cline rule cards now link to the root `AGENTS.md` via `../AGENTS.md`. Removing the last project lesson clears the generated reference while preserving manual edits.
- Untracked files and baseline scans preserve non-ASCII paths. Git-quoted paths resolve to the correct file even after renaming. Before the first commit, `check --all`, review packets and change hashes account for edits made after staging.
- Text diagnostics hide invalid configuration contents and redact credentials before shortening source excerpts, including lines that trigger multiple rules.

## [1.5.1] - 2026-12-14

### Fixed
- Global installs and uninstalls track generated host files by hash. User files, modified copies, older copies without ownership records and unrelated hooks in the same group are preserved. Uninstall removes individual managed Antigravity files and leaves other directory contents intact.
- CI checks committed changes with `aegis check --base <ref>` or `runGuardrailsCheck(cwd, { base })`. Both file status and added lines use the common ancestor through HEAD. Local `--staged` and `--all` modes keep their original scope.
- Shared handoffs restore the original branch, summary, completed work, next steps and notes in fresh clones. Local JSON still takes precedence.
- Task paths must satisfy both the file lock and the process allowlist, including overlapping wildcard rules. Both sets of exclusions apply.
- The Chinese and English guides now distinguish repository rules from host hooks and use the CLI's `--host` option.

## [1.5.0] - 2026-12-09 — Context-Aware 5D Memory Matching & Deep Guardrail Hardening

### Added
- **5D Context-Aware Local Memory Matching Engine** (`core/learn.mjs`, `core/session-memory.mjs`, `bin/aegis.mjs`):
  - `aegis learn add` now supports `--paths <p1,p2>` (directory/extension affinity & scoped `--forbid` enforcement) and `--tags <t1,t2>`.
  - `matchLearnedRules` & `aegis learn match [--query <text>] [--files <f1,f2>]` combine zero-dependency `projectScope` domain filtering, project-over-global precedence, active `task lock`/dirty path affinity, bilingual EN+CJK keyword scoring, and capsule hygiene (physical regex rules yield narrative slots to text lessons unless directly relevant).
  - `SessionStart` and `PreInvocation`/`UserPromptSubmit` capsules pass `lastUserInput`/`prompt`, active task locks, and dirty files directly into `matchLearnedRules`.

### Fixed
- **Monolith Baseline Ceiling Ratchet** (`core/baseline.mjs`, `core/verify-guardrails.mjs`): stored legacy `maxLines` ceilings on `.aegis/baseline.json` entries and prevented baseline suppression of incremental `> +30` monolith bloat in `runGuardrailsCheck` and `checkBaselineStatus`.
- **Brownfield `PreToolUse` Deadlock** (`core/hook-router.mjs`): `PreToolUse` architecture checks now honor `.aegis/baseline.json` fingerprints so whole-file writes to grandfathered legacy files only block *new* architecture violations.
- **Monorepo Subdirectory Alignment** (`core/git-utils.mjs`, `core/config.mjs`, `core/verify-guardrails.mjs`, `core/hook-router.mjs`, `core/session-memory.mjs`): added fast `resolveRepoRoot(cwd)` so running from subdirectories (`web/`, `server/`) resolves root `.guardrails.json`, `.aegis/`, and relative git paths without `web/web/` path-join misses.
- **Pre-Write `forbidCodePatterns` Enforcement** (`core/hook-router.mjs`): `PreToolUse` now blocks `forbidCodePatterns` (such as hardcoded admin-user checks) immediately before disk write.
- **Post-Install Live Global Lesson Sync & Multi-Host Audit** (`core/learn.mjs`, `core/doctor.mjs`): `aegis learn add/remove --global` automatically syncs `@~/.aegis/custom/GLOBAL_LESSONS.md` references across already-mounted hosts, and `runDoctor` audits `.gemini`, `.qwen`, `.codebuddy`, `.iflow`, `.kimi-code`, `.config/opencode`, and `.claude/settings.local.json` (catching JSON `npx -y ...@latest` and redacting secrets).
- **Adversarial Edge-Case Suite**: added `test/deep-edge-cases.test.mjs` (`24/24` total suites).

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
