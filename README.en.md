<p align="left">
  <img src="./assets/logo.svg" width="60" height="60" alt="Aegis Logo" />
</p>

# Aegis

[![License: MIT](https://img.shields.io/badge/License-MIT-18181B.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-10B981.svg)](./package.json)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-18181B.svg)](./package.json)
[![Platforms](https://img.shields.io/badge/Platform-macOS%20%7C%20Linux%20%7C%20Windows-0EA5E9.svg)](#6-compatibility--quick-start)

[简体中文](./README.md) | English

> **Turn unconstrained AI coding into deterministic engineering: split Backend vs. Frontend standards, structured Feature/Fix/Refactor workflows, strict Conventional Commits, kernel-offline diff gates, and physically isolated code reviews.**

`aegis` is a **5-in-1 local CLI toolkit + native Agent Plugin** (for **Google Antigravity**, **Claude Code**, **Codex CLI**, plus Cursor / Windsurf / Git Hooks) bundling **deterministic CLI gates + PreToolUse hooks + persistent Rules + read-only Subagent + on-demand Skills + a dual-layer self-evolution store**—built in **zero-dependency Node.js (`>= 20`), 100% offline, with zero MCP schema tax**.

> **3-Step Workflow**: Install globally once (`./install.sh`) ➔ Run `aegis init` per repo ➔ Code normally with real-time pre-write blocking, isolated `code-auditor` sign-off, and `aegis learn` to turn every fixed mistake into a permanent 0-Token guardrail.

---

## 1. What Problems Does Aegis Solve? (Before vs. After)

| Failure Mode | Without Aegis (Unconstrained AI) | With Aegis (Deterministic Enforcement) |
| :--- | :--- | :--- |
| **1. Scope Creep & Monolith Bloat** | Backend bugs patched via frontend regex; local UI edits mutate global `App.tsx`; huge files grow unchecked; agents create `*_copy.py` duplicates | **Permanent Freeze Locks + Dynamic Task Allowlists (`aegis task lock`) + Global Shell Confirmation**; `>1,500`-line monoliths capped at **`+30` net lines**; `*_copy.*` duplicates hard-blocked |
| **2. Architecture Drift & DB Deadlocks** | Domain layers directly import ORMs/web frameworks/env vars; boilerplate layers forced on pure reads; migrations add triggers/hot-table FKs; SQLite masks Postgres/MySQL bugs | **Clean Architecture Inward-Dependency Guard (`arch-guard`)** blocking outward ORM/framework/config/cross-module imports + CQRS `query/` bypass; **SQL Four-Bans** + **Orphan Migration Gate** + **Backend `L1–L3` tiers** |
| **3. Frontend Bloat & Backend/Frontend Mixing** | Frontend-only repos get database rules; UI components call raw `fetch`/`axios`, sprinkle `: any`, clobber `0` with `val \|\| '-'`, or fake-delete with `display: none` | **Physical Backend / Frontend Separation** (`backend` / `frontend` / `fullstack`) + isolated `<frontend>/AGENTS.md`; static gate blocks bare `any`, component `fetch`/`axios`, `document.body` observers, `debugger`, and `admin` hardcoding |
| **4. Messy Workflows & Sloppy Commits** | Bug fixes silently refactor 50 files without regression tests; commits say `fix bug` / `update` / `wip`; refactors mix in feature changes | **Dedicated `feat` / `fix` / `refactor` SOPs** + **`PreToolUse` & `.githooks/commit-msg` enforcement**: validates `<type>(<scope>): <subject>`, blocks vague messages & mixed `refactor+fix` commits, and blocks conflict markers / debuggers |
| **5. Reinventing Wheels & Secret Leaks** | 4–5 competing upload/storage implementations; hardcoded `sk-proj-` / `AKIA` keys or plaintext `http://` storage endpoints | **90% Global Core + 10% Repo Adapter Card** registers canonical modules; millisecond pre-write secret blocker; `aegis doctor` redacted host audit |
| **6. Hook Bypassing & Self-Review Bias** | AI runs `git commit --no-verify` or inserts bare `//nolint` / `@ts-ignore`; same session rubber-stamps its own code; scanners phone home telemetry | Physical `--no-verify` & `LEFTHOOK=0` blocker; **Physically Read-Only `code-auditor`** + **SHA-256 Diff Stamp** (`.git/.aegis-stamp`) + **OS Kernel Offline Sandbox** (`sandbox-exec` / `unshare -rn`) |

---

## 2. Physical Separation of Backend & Frontend Standards

| Dimension | Backend Standard (`scope=backend`) | Frontend / Client Standard (`scope=frontend`) | Full-Stack Collaboration (`scope=fullstack`) |
| :--- | :--- | :--- | :--- |
| **Blueprints** | [BACKEND_STANDARD.md](./templates/standards/BACKEND_STANDARD.md) + `PROJECT_AGENTS_BACKEND.tpl.md` | [FRONTEND_STANDARD.md](./templates/standards/FRONTEND_STANDARD.md) + `PROJECT_AGENTS_FRONTEND.tpl.md` | [COLLABORATION_STANDARD.md](./templates/standards/COLLABORATION_STANDARD.md) + `server/AGENTS.md` & `web/AGENTS.md` |
| **Core Guardrails** | **Clean Architecture inward dependencies** (`domain/ports/usecase` never import ORM/framework/env/cross-module internals; `query/` bypass), SQL Four-Bans, registered idempotent migrations, short tx timeouts, zero I/O inside tx, `SKIP LOCKED` index discipline, 0-retry on `401/403/400`, `usecase/Service` auth, `https://` storage | `pages/services/components` isolation, no bare `any`, no raw `fetch`/`axios` in components, `??` instead of `\|\|` for `0`/`false`, runtime `permission_code`, no `document.body` observer / `display: none`, `AbortController` race cancellation | **Root-cause placement** (no frontend regex patching backend dirty data), single source of truth, explicit resource state enums, 4-way cross-end sync |
| **`L1–L3` Tiers** | `L1` vet/build/gate ➔ `L2` real same-engine DB + isolated worker samples ➔ `L3` multi-tenant `403` + 30–50 concurrency collision | `L1` `tsc --noEmit` + build/gate ➔ `L2` empty/`0`/`false`/local-error/`AbortController` states ➔ `L3` real-backend E2E + role UI audit | Verified across each affected stack tier |

`aegis init` auto-detects project scope (`--scope auto|backend|frontend|fullstack`), strips unrelated `.guardrails.json`, AST rules, and `lefthook.yml` blocks (no `sql` or `gofmt`/`ruff` in pure frontend repos; no frontend `admin` patterns in pure backend repos), and places isolated `AGENTS.md` files inside both backend (`server/`, `backend/`) and frontend (`web/`, `frontend/`, `client/`, `mobile/`, `miniapp/`) subdirectories in monorepos.

---

## 3. From Task Intake Breakdown to Commit Enforcement

See [TASK_BREAKDOWN_STANDARD.md](./templates/standards/TASK_BREAKDOWN_STANDARD.md) and [WORKFLOW_AND_COMMIT_STANDARD.md](./templates/standards/WORKFLOW_AND_COMMIT_STANDARD.md):

- **Stage 0 Task Breakdown (`task-breakdown`)**: Clarify ambiguities first, classify complexity (`S` 1–2 files direct, `M` 3–5 steps, `L` orthogonal atomic commits), inspect canonical modules/callers/line counts before planning, build backend features **Inside-Out** (`Domain+Tests ➔ Ports ➔ UseCase ➔ Outer Adapters ➔ Composition Root`, skipping unnecessary layers for pure `query/` reads), lock write scope via **`aegis task lock --allow ...`**, bind test runs with **`aegis task verify -- "<cmd>"`**, and trigger **Stop-Loss Re-Plan** if assumptions break or a bug fails twice.
- **New Feature (`feat`)**: Lock `allowed_paths` & API contract upfront ➔ reuse canonical modules from `AGENTS.md` (split subfiles to keep `>1500`-line monolith net growth `<= +30`) ➔ implement empty/error/loading/degraded states ➔ pass tier `L2/L3`.
- **Bug Fix (`fix`)**: Reproduce & fix at the root cause (never mask backend bugs in frontend regex or swallow errors returning `200`) ➔ minimal blast radius (if cleanup is needed first, land a separate `refactor` commit beforehand) ➔ check sibling callers ➔ **mandatory regression test**.
- **Refactor (`refactor`)**: 100% identical external contract & behavior; **strictly separated into its own atomic `git commit`** (`aegis check-commit` blocks `refactor` commits mixing `fix` / `feat`).
- **Commit Format**: Mandatory `<type>(<scope>): <subject>` (`<= 72` chars), enforced by both `PreToolUse` and `.githooks/commit-msg` (rejects `fix bug`, `update`, `wip`, etc.).

---

## 4. Four Defense-in-Depth Layers

```mermaid
flowchart LR
    L1["Layer 1: Scoped Rules & SOPs (Prevention)"] --> L2["Layer 2: PreToolUse Hook (<5ms Pre-Write Block)"]
    L2 --> L3["Layer 3: Kernel-Offline Check + Commit Gate"]
    L3 --> L4["Layer 4: Read-Only code-auditor + SHA-256 Stamp"]
```

---

## 5. Repository Anatomy: Where Everything Lives & What It Does

```text
aegis/
├── bin/aegis.mjs                      # [CLI Router] Dispatches check, check-commit, review, init, doctor, install-global, hook
├── core/                              # [Zero-Dep Engine] Pure Node.js standard library modules
│   ├── hook-router.mjs                #   ├── Multi-protocol PreToolUse blocker + dynamic task lock + arch guard + commit check
│   ├── arch-guard.mjs                 #   ├── Zero-dep Clean Architecture inward-dependency & cross-module isolation guard
│   ├── task-scope.mjs                 #   ├── Dynamic allowed_paths task lock & diff-bound test verification proof (.aegis-verify.json)
│   ├── commit-check.mjs               #   ├── Conventional Commit validator, anti-slop filter, and mixed refactor+fix detector
│   ├── verify-guardrails.mjs          #   ├── Scoped git-diff engine (task scope + arch + backend SQL/locks + frontend + test proof)
│   ├── offline-runner.mjs             #   ├── OS kernel offline sandbox runner (sandbox-exec / unshare -rn / DO_NOT_TRACK)
│   ├── review-pack.mjs                #   ├── Review packet builder & SHA-256 .git/.aegis-stamp issuer/verifier
│   ├── learn.mjs                      #   ├── Dual-layer self-evolution engine (project + ~/.aegis/custom/ 0-Token blockers)
│   ├── init-project.mjs               #   ├── Scoped stack detector (backend/frontend/fullstack), subdir isolation, dual git hooks
│   ├── install-global.mjs             #   ├── Safe multi-host installer/uninstaller (preserves HUD hooks & ~/.aegis/custom/)
│   └── doctor.mjs                     #   └── Read-only host auditor (mount drift, redacted secrets, learned rule count)
├── templates/                         # [Portable Blueprints] Split standards/ (6 packs incl. Self-Evolution), adapters & AST rules
├── plugin.json & hooks.json           # [Native Plugin] Portable Antigravity plugin manifest & dynamic path-resolving hook
├── rules/ & agents/ & skills/         # [Plugin Assets] Global rules, read-only code-auditor, code-review, task-breakdown & aegis-learn
├── index.mjs                          # [ESM API] Programmatic exports
├── install.sh & install.ps1           # [Installers] macOS/Linux & Windows setup scripts
└── test/aegis.test.mjs                # [Test Suite] Unit & integration suite
```

---

## 6. Compatibility & Quick Start

| Host / Environment | Scoped Rules | `PreToolUse` Blocking | Read-Only Reviewer | Pre-Commit & Commit-Msg |
| :--- | :---: | :---: | :---: | :---: |
| **Google Antigravity** | Native `rules/AGENTS.md` + subdirs | Standard + `apply_edits` MCP + Shell | `agents/code-auditor.md` | `aegis check` + `check-commit` |
| **Claude Code** | `~/.claude/CLAUDE.md` | Non-destructive merge into `settings.json` | `~/.claude/agents/code-auditor.md` | `aegis check` + `check-commit` |
| **Codex CLI** | `~/.codex/AGENTS.md` + `high` effort | Non-destructive merge into `hooks.json` | Isolated readonly session | `aegis check` + `check-commit` |
| **Cursor / Any Git Repo** | Root + `web/AGENTS.md` | Portable `.githooks/pre-commit` & `commit-msg` | `aegis review --packet` | `aegis check --staged` + `check-commit` |

```bash
git clone https://github.com/sinking-ai/aegis.git && cd aegis
node ./bin/aegis.mjs doctor
node ./bin/aegis.mjs install-global --dry-run
node ./bin/aegis.mjs install-global

cd /path/to/your-project
aegis init --scope auto    # auto | backend | frontend | fullstack
aegis task lock --name "order-core" --allow "internal/order/domain,internal/order/ports"
aegis task verify -- npm test
aegis check --staged
aegis review --stamp --reviewer code-auditor
aegis task unlock
git commit -m "fix(frontend): abort stale tenant query on tab switch"

# Persist learned mistakes as 0-Token hard guardrails (project-shared or global ~/.aegis/custom/)
aegis learn add --project --domain backend --title "Ban naive time.Now" --reason "Use clock.NowUTC()" --forbid "time\\.Now\\(\\)"
aegis learn promote <L-xxxxxxxx>
```

## 7. Dual-Layer Self-Evolution (`aegis learn` + `aegis-learn`)

See [SELF_EVOLUTION_STANDARD.md](./templates/standards/SELF_EVOLUTION_STANDARD.md): persist repo-specific conventions in `.aegis/` + `.guardrails.json`, or personal cross-project guardrails in `~/.aegis/custom/` (preserved across upgrades and uninstalls), turning anti-patterns directly into zero-Token `PreToolUse` and `aegis check` blocks.

## 8. Zero-Network Guarantee

`aegis` contains no telemetry, analytics, or update-check network calls. Optional third-party CLIs (`gitleaks`, `ast-grep`, `squawk`, `ruff`) are invoked with `DO_NOT_TRACK=1`, `GOPROXY=off`, and `TRIVY_DISABLE_TELEMETRY=true` inside OS kernel network-isolation cages (`sandbox-exec` / `unshare -rn`) whenever supported.

## License

[MIT](./LICENSE)
