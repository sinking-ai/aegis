#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {
  checkBaselineStatus,
  saveBaseline,
  shrinkBaseline,
} from '../core/baseline.mjs';
import { validateCommitMessage } from '../core/commit-check.mjs';
import { formatDoctorReport, runDoctor, runRepoDoctor } from '../core/doctor.mjs';
import { runPreToolHookStdin } from '../core/hook-router.mjs';
import { initProject } from '../core/init-project.mjs';
import { AEGIS_VERSION, installGlobal, uninstallGlobal } from '../core/install-global.mjs';
import {
  getLearnedRule,
  learnRule,
  listLearnedRules,
  matchLearnedRules,
  promoteLearnedRule,
  removeLearnedRule,
} from '../core/learn.mjs';
import { buildReviewPacket, verifyReviewStamp, writeReviewStamp } from '../core/review-pack.mjs';
import {
  clearHandoff,
  formatHandoffMarkdown,
  loadHandoff,
  runPulseHookStdin,
  runSessionStartHookStdin,
  runStopHookStdin,
  saveHandoff,
} from '../core/session-memory.mjs';
import {
  checkTaskVerification,
  getTaskScope,
  lockTaskScope,
  recordTaskVerification,
  unlockTaskScope,
} from '../core/task-scope.mjs';
import { loadGuardrailsConfig, runGuardrailsCheck } from '../core/verify-guardrails.mjs';
import { runDiagnosticCommand } from './diagnostics.mjs';

function parseArgs(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--base=') || arg.startsWith('--format=')) {
      const separator = arg.indexOf('=');
      flags[arg.slice(2, separator)] = arg.slice(separator + 1);
    } else if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        if ((key === 'allow' || key === 'forbid') && flags[key] !== undefined) {
          flags[key] = Array.isArray(flags[key]) ? [...flags[key], next] : [flags[key], next];
        } else {
          flags[key] = next;
        }
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { flags, positionals };
}

function printHelp() {
  console.log(`aegis (aegis) — 零依赖本地离线工程护栏与跨 Agent 审查套件

用法:
  aegis --version | -v
  aegis check [--staged | --all | --base <ref>] [--json | --format text|json|github] [--strict-warnings] [--strict-stamp] [--require-test] [--require-regression] [--no-external] [--cwd <dir>] [--home <dir>]
    --require-regression  要求同一用例在基准失败、当前版本通过的凭据
    --base  检查与指定分支或提交的共同祖先到 HEAD 的已提交变更，适用于 PR 检查
  aegis check-commit [--file <msg-file> | --message <text>] [--cwd <dir>]
  aegis task lock --allow <p1,p2,...> [--forbid <p1,p2,...>] [--name <title>] [--type <feat|fix|refactor>] [--cwd <dir>]
  aegis task status [--json] [--cwd <dir>]
  aegis task unlock [--cwd <dir>]
  aegis task verify [--staged] [--regression <ref> --test-files <paths>] [--cwd <dir>] [--cmd <command>] [-- <command...>]
    --regression  将指定测试覆盖到临时基准副本，核对同名用例先失败再通过
    --staged  仅在暂存区与工作区内容一致时运行验证命令
  aegis handoff [save | show | clear] [--summary <text>] [--done "a;b"] [--next "c;d"] [--notes <text>] [--shared] [--json] [--cwd <dir>]
  aegis baseline [--save | --shrink | --check] [--force] [--json] [--cwd <dir>]
  aegis learn [add] --title <title> [--reason <text>] [--lesson <text>] [--forbid <regex>] [--pair <A:B>] [--freeze <path>] [--paths <p1,p2>] [--tags <t1,t2>] [--domain <general|backend|frontend|collaboration|workflow>] [--global | --project] [--cwd <dir>] [--home <dir>]
  aegis learn list [--project | --global | --all] [--json] [--cwd <dir>] [--home <dir>]
  aegis learn show <id> [--project | --global] [--json] [--cwd <dir>] [--home <dir>]
  aegis learn match [--query <text>] [--files <f1,f2>] [--limit <n>] [--json] [--cwd <dir>] [--home <dir>]
  aegis learn promote <id> [--cwd <dir>] [--home <dir>]
  aegis learn remove <id> [--global | --project] [--cwd <dir>] [--home <dir>]
  aegis review [--packet | --stamp | --verify-stamp] [--staged] [--require-test] [--require-regression] [--reviewer <name>] [--cwd <dir>]
  aegis init [--scope <auto|backend|frontend|fullstack>] [--adapters <auto|all|none|list>] [--force] [--dry-run] [--cwd <dir>]
  aegis doctor [--home <dir>] [--json]
  aegis doctor --repo [--cwd <dir>] [--json | --format text|json|github]
  aegis install-global [--targets <auto|all|list>] [--dry-run] [--home <dir>]
  aegis uninstall-global [--dry-run] [--home <dir>]
  aegis hook <pre-tool-use | session-start | pre-invocation | user-prompt-submit | stop> [--readonly] [--host <antigravity|claude|gemini|cline|exit2>] [--cwd <dir>] [--home <dir>]
`);
}

function printVerification({ proof, proofPath }) {
  const regression = proof.regression ? `，其中 ${proof.regression.matched} 项在基准中失败` : '';
  console.log(`[VERIFIED] 通过 ${proof.evidence.passed} 项测试${regression}，凭据已绑定到工作区快照: ${proofPath} (snapshot=${proof.snapshotHash.slice(0, 12)})`);
}

async function main() {
  const rawArgv = process.argv.slice(2);
  const dashDashIdx = rawArgv.indexOf('--');
  const mainArgv = dashDashIdx >= 0 ? rawArgv.slice(0, dashDashIdx) : rawArgv;
  const passthroughCmd = dashDashIdx >= 0 ? rawArgv.slice(dashDashIdx + 1).join(' ').trim() : '';
  const { flags, positionals } = parseArgs(mainArgv);
  const cmd = positionals[0] || 'help';
  const cwd = flags.cwd ? path.resolve(String(flags.cwd)) : process.cwd();

  const homeDir = typeof flags.home === 'string' ? path.resolve(flags.home) : undefined;

  if (mainArgv[0] === '--version' || mainArgv[0] === '-v') {
    console.log(AEGIS_VERSION);
    return;
  }

  if (cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }

  if (cmd === 'hook') {
    const sub = positionals[1] || 'pre-tool-use';
    const explicitCwd = flags.cwd ? path.resolve(String(flags.cwd)) : undefined;
    const explicitHost = typeof flags.host === 'string' ? flags.host : undefined;
    if (sub === 'pre-tool-use') {
      await runPreToolHookStdin({
        readonly: Boolean(flags.readonly),
        cwd: explicitCwd,
        homeDir,
        host: explicitHost,
      });
      return;
    }
    if (sub === 'session-start') {
      await runSessionStartHookStdin({
        readonly: Boolean(flags.readonly),
        cwd: explicitCwd,
        homeDir,
        host: explicitHost,
      });
      return;
    }
    if (sub === 'pre-invocation' || sub === 'user-prompt-submit' || sub === 'pulse') {
      await runPulseHookStdin({
        readonly: Boolean(flags.readonly),
        cwd: explicitCwd,
        homeDir,
        host: explicitHost,
      });
      return;
    }
    if (sub === 'stop') {
      await runStopHookStdin({
        readonly: Boolean(flags.readonly),
        cwd: explicitCwd,
        homeDir,
        host: explicitHost,
      });
      return;
    }
    console.error(`未知 hook 子命令: ${sub}`);
    process.exitCode = 2;
    return;
  }

  if (cmd === 'handoff') {
    const sub = positionals[1] || 'save';
    if (sub === 'show') {
      const handoff = loadHandoff(cwd);
      if (flags.json) {
        console.log(JSON.stringify(handoff, null, 2));
        return;
      }
      if (!handoff) {
        console.log('[HANDOFF EMPTY] 当前无跨窗口交接单');
        return;
      }
      console.log(handoff.rawMarkdown || formatHandoffMarkdown(handoff));
      return;
    }
    if (sub === 'clear') {
      const res = clearHandoff(cwd, { shared: Boolean(flags.shared) });
      console.log(
        res.removed
          ? `[HANDOFF CLEARED] 已清理跨窗口交接单: ${res.paths.join(', ')}`
          : '[OK] 当前无跨窗口交接单'
      );
      return;
    }
    if (sub === 'save') {
      const res = saveHandoff(cwd, {
        summary: typeof flags.summary === 'string' ? flags.summary : '',
        done: typeof flags.done === 'string' ? flags.done : '',
        next: typeof flags.next === 'string' ? flags.next : '',
        notes: typeof flags.notes === 'string' ? flags.notes : '',
        shared: Boolean(flags.shared),
      });
      console.log(`[HANDOFF SAVED] 已保存跨窗口进度胶囊: ${res.mdPath}`);
      return;
    }
    console.error(`未知 handoff 子命令: ${sub}`);
    process.exitCode = 2;
    return;
  }

  if (cmd === 'check') {
    const mode = flags.base !== undefined ? 'base' : flags.all ? 'all' : 'staged';
    runDiagnosticCommand(flags, mode, () => runGuardrailsCheck(cwd, {
      base: flags.base,
      staged: mode === 'staged',
      strictWarnings: Boolean(flags['strict-warnings']),
      strictStamp: Boolean(flags['strict-stamp']),
      requireTest: Boolean(flags['require-test']),
      requireRegression: Boolean(flags['require-regression']),
      runExternalCli: !flags['no-external'],
      homeDir,
    }));
    return;
  }

  if (cmd === 'check-commit') {
    let rawMsg = '';
    if (typeof flags.message === 'string') {
      rawMsg = flags.message;
    } else {
      const msgFile = typeof flags.file === 'string' ? flags.file : positionals[1];
      if (!msgFile) {
        console.error('请提供提交信息文件 (--file <path>) 或提交内容 (--message <text>)');
        process.exitCode = 2;
        return;
      }
      const absMsgFile = path.isAbsolute(msgFile) ? msgFile : path.resolve(cwd, msgFile);
      rawMsg = fs.readFileSync(absMsgFile, 'utf8');
    }
    const cfg = loadGuardrailsConfig(cwd);
    const res = validateCommitMessage(rawMsg, cfg.commit || {});
    for (const warn of res.warnings) console.warn(`[WARN] ${warn}`);
    for (const err of res.errors) console.error(`[FAIL] ${err}`);
    if (!res.ok) {
      process.exitCode = 1;
    } else {
      console.log(`[PASS] 提交报文规范校验通过 (${res.parsed?.type || 'ok'})`);
    }
    return;
  }

  if (cmd === 'task') {
    const sub = positionals[1] || 'status';
    if (sub === 'lock' || sub === 'start') {
      const { scopePath, scope } = lockTaskScope(cwd, {
        name: typeof flags.name === 'string' ? flags.name : positionals[2] || 'active-task',
        type: typeof flags.type === 'string' ? flags.type : 'task',
        allow: flags.allow,
        forbid: flags.forbid,
      });
      console.log(
        `[LOCKED] 已激活任务写范围锁「${scope.name}」(${scopePath}): 允许 [${scope.allowedPaths.join(', ')}]`
      );
      return;
    }

    if (sub === 'unlock' || sub === 'clear') {
      const res = unlockTaskScope(cwd);
      console.log(
        res.removed
          ? `[UNLOCKED] 已解除任务写范围锁 (${res.scopePath})`
          : `[OK] 当前无激活的任务写范围锁`
      );
      return;
    }

    if (sub === 'status') {
      const scope = getTaskScope(cwd);
      const verify = checkTaskVerification(cwd, { staged: !flags.all });
      if (flags.json) {
        console.log(JSON.stringify({ scope, verify }, null, 2));
        return;
      }
      if (scope) {
        console.log(
          `[TASK LOCKED] ${scope.name} (source=${scope.source}): allow=[${scope.allowedPaths.join(', ')}]` +
            (scope.forbiddenPaths?.length ? ` forbid=[${scope.forbiddenPaths.join(', ')}]` : '')
        );
      } else {
        console.log('[TASK UNLOCKED] 当前未启用动态任务范围锁');
      }
      console.log(
        verify.valid
          ? `[VERIFY OK] ${verify.proof.command} (${verify.proof.verifiedAt})`
          : `[VERIFY MISSING] ${verify.reason}`
      );
      return;
    }

    if (sub === 'verify') {
      const cmdStr =
        passthroughCmd ||
        (typeof flags.cmd === 'string' ? flags.cmd : positionals.slice(2).join(' '));
      const res = recordTaskVerification(cwd, {
        command: cmdStr, staged: Boolean(flags.staged), homeDir,
        regression: flags.regression, testFiles: flags['test-files'],
      });
      if (res.stdout) process.stdout.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
      if (!res.ok) {
        console.error(`[FAIL] 验证未通过 (exit=${res.exitCode})，未签发实测凭据`);
        process.exitCode = res.exitCode || 1;
        return;
      }
      printVerification(res);
      return;
    }

    console.error(`未知 task 子命令: ${sub}`);
    process.exitCode = 2;
    return;
  }

  if (cmd === 'baseline') {
    const sub = positionals[1] || '';
    if (flags.save || sub === 'save') {
      const res = saveBaseline(cwd, { force: Boolean(flags.force) });
      console.log(`[BASELINE SAVED] 已生成存量债务基线 ${res.baselinePath} (${res.count} 条历史项；只准缩减，严禁新增)`);
      return;
    }
    if (flags.shrink || sub === 'shrink') {
      const res = shrinkBaseline(cwd);
      console.log(
        `[BASELINE SHRUNK] 已清理存量债务基线: ${res.beforeCount} -> ${res.afterCount} (消减 ${res.removedCount} 项)`
      );
      return;
    }
    const status = checkBaselineStatus(cwd);
    const baselineCount = status.baselineCount;
    const candidates = { length: status.currentDebtCount };
    const unresolvedNew = status.unresolvedNew;
    if (flags.json) {
      console.log(
        JSON.stringify(
          {
            baselineCount,
            currentDebtCount: candidates.length,
            newDebtOutsideBaseline: unresolvedNew,
          },
          null,
          2
        )
      );
    } else {
      console.log(
        `[BASELINE STATUS] 基线锁定 ${baselineCount} 项 | 当前存量 ${candidates.length} 项 | 基线外新增 ${unresolvedNew.length} 项`
      );
      for (const item of unresolvedNew.slice(0, 10)) {
        console.warn(`  - ${item.sample}`);
      }
    }
    if ((flags.check || sub === 'check') && unresolvedNew.length > 0) {
      process.exitCode = 1;
    }
    return;
  }

  if (cmd === 'learn') {
    const sub = positionals[1] || 'add';
    if (sub === 'show') {
      const id = positionals[2] || (typeof flags.id === 'string' ? flags.id : '');
      const scope = flags.global ? 'global' : flags.project ? 'project' : 'all';
      const invalid = !id || (flags.global && flags.project);
      const rule = invalid ? null : getLearnedRule(id, { cwd, homeDir, scope });
      if (!rule) {
        const error = invalid ? '用法 aegis learn show <id> [--project | --global]' : '指定范围内未找到该经验。';
        if (flags.json) console.log(JSON.stringify({ ok: false, error }));
        else console.error(error);
        process.exitCode = invalid ? 2 : 1;
        return;
      }
      if (flags.json) {
        console.log(JSON.stringify(rule, null, 2));
        return;
      }
      console.log(`[${rule.scope}:${rule.id}][${rule.domain}] ${rule.title}`);
      if (rule.lesson) console.log(rule.lesson);
      if (rule.reason && rule.reason !== rule.lesson && rule.reason !== rule.title) console.log('原因 · ' + rule.reason);
      if (rule.paths?.length) console.log('适用路径 · ' + rule.paths.join(', '));
      if (rule.tags?.length) console.log('标签 · ' + rule.tags.join(', '));
      if (rule.forbidPattern) console.log('禁用模式 · ' + rule.forbidPattern);
      if (rule.frozenPath) console.log('冻结路径 · ' + rule.frozenPath);
      if (rule.pairedSync) console.log(`同步更新 · ${rule.pairedSync.whenModified} → ${rule.pairedSync.requireNoticeOrUpdated}`);
      return;
    }
    if (sub === 'list') {
      const scope = flags.global ? 'global' : flags.project ? 'project' : 'all';
      const res = listLearnedRules({ cwd, homeDir, scope });
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      console.log(`=== 项目沉淀规则 (${res.projectRules.length} 条) ===`);
      for (const r of res.projectRules) {
        console.log(`  - [${r.id}][${r.domain}] ${r.title}${r.forbidPattern ? ` (forbid: ${r.forbidPattern})` : ''}`);
      }
      console.log(`=== 全局沉淀规则 (${res.globalRules.length} 条) ===`);
      for (const r of res.globalRules) {
        console.log(`  - [${r.id}][${r.domain}] ${r.title}${r.forbidPattern ? ` (forbid: ${r.forbidPattern})` : ''}`);
      }
      return;
    }

    if (sub === 'promote') {
      const id = positionals[2] || (typeof flags.id === 'string' ? flags.id : '');
      const res = promoteLearnedRule({ cwd, homeDir, id });
      console.log(`[PROMOTED] 已将经验 ${res.rule.id}「${res.rule.title}」升格到全局 ~/.aegis/custom/`);
      for (const w of res.warnings) console.warn(`[WARN] ${w}`);
      return;
    }

    if (sub === 'remove') {
      const id = positionals[2] || (typeof flags.id === 'string' ? flags.id : '');
      const target = flags.global ? 'global' : 'project';
      const res = removeLearnedRule({ cwd, homeDir, id, target });
      console.log(`[REMOVED] 已从 ${res.target} 移除经验 ${res.removed.id}「${res.removed.title}」`);
      return;
    }

    if (sub === 'match' || sub === 'search') {
      const cfg = loadGuardrailsConfig(cwd, { homeDir });
      const query =
        typeof flags.query === 'string'
          ? flags.query
          : positionals.slice(2).join(' ');
      const activePaths =
        typeof flags.files === 'string'
          ? flags.files
          : typeof flags.paths === 'string'
            ? flags.paths
            : [];
      const limit = flags.limit ? Number(flags.limit) : 5;
      const scope = flags.global ? 'global' : flags.project ? 'project' : 'all';
      const res = matchLearnedRules({
        cwd,
        homeDir,
        scope,
        projectScope: cfg.projectScope,
        query,
        activePaths,
        limit,
      });
      if (flags.json) {
        console.log(JSON.stringify(res, null, 2));
        return;
      }
      console.log(`=== 上下文精准匹配记忆 (${res.matched.length}/${res.totalCandidates} 条, scope=${cfg.projectScope}) ===`);
      for (const m of res.matched) {
        console.log(
          `  - [score=${m.score}][${m.origin}:${m.rule.id}][${m.rule.domain}] ${m.rule.title} (${m.reasons.join(', ')})`
        );
      }
      return;
    }

    if (sub === 'add') {
      const target = flags.global ? 'global' : 'project';
      const res = learnRule({
        cwd,
        homeDir,
        target,
        domain: typeof flags.domain === 'string' ? flags.domain : 'general',
        title: typeof flags.title === 'string' ? flags.title : '',
        reason: typeof flags.reason === 'string' ? flags.reason : '',
        lesson: typeof flags.lesson === 'string' ? flags.lesson : '',
        forbidPattern: typeof flags.forbid === 'string' ? flags.forbid : '',
        pairedSync: typeof flags.pair === 'string' ? flags.pair : null,
        frozenPath: typeof flags.freeze === 'string' ? flags.freeze : '',
        paths: typeof flags.paths === 'string' ? flags.paths : '',
        tags: typeof flags.tags === 'string' ? flags.tags : '',
        source: typeof flags.source === 'string' ? flags.source : 'manual',
      });
      console.log(
        `[LEARNED] 已沉淀至 ${res.target} (${res.rule.id}${res.deduplicated ? ', 幂等更新' : ''}): ${res.rule.title}`
      );
      for (const w of res.warnings) console.warn(`[WARN] ${w}`);
      return;
    }

    console.error(`未知 learn 子命令: ${sub}`);
    process.exitCode = 2;
    return;
  }

  if (cmd === 'review') {
    if (flags.stamp) {
      const { stampPath, stamp } = writeReviewStamp(cwd, {
        staged: !flags.all,
        reviewer: typeof flags.reviewer === 'string' ? flags.reviewer : 'code-auditor',
        requireTest: Boolean(flags['require-test']),
        requireRegression: Boolean(flags['require-regression']),
        homeDir,
      });
      console.log(`[STAMPED] 已签发独立审查印章: ${stampPath} (hash=${stamp.diffHash.slice(0, 12)})`);
      return;
    }
    if (flags['verify-stamp']) {
      const res = verifyReviewStamp(cwd, { staged: !flags.all });
      if (res.valid) {
        console.log(`[OK] ${res.reason} (hash=${res.stamp.diffHash.slice(0, 12)})`);
      } else {
        console.error(`[FAIL] ${res.reason}`);
        process.exitCode = 1;
      }
      return;
    }
    console.log(buildReviewPacket(cwd, { staged: Boolean(flags.staged) }));
    return;
  }

  if (cmd === 'init') {
    const scope = typeof flags.scope === 'string' ? flags.scope : 'auto';
    const adapters = typeof flags.adapters === 'string' ? flags.adapters : 'auto';
    const res = initProject(cwd, {
      force: Boolean(flags.force),
      dryRun: Boolean(flags['dry-run']),
      scope,
      adapters,
    });
    console.log(
      flags['dry-run']
        ? `=== dry-run 预览 (scope=${res.scope}) ===`
        : `=== 项目接入完成 (scope=${res.scope}) ===`
    );
    for (const f of res.written) console.log(`  + 写入: ${f}`);
    for (const f of res.skipped) console.log(`  = 跳过(已存在): ${f}`);
    for (const n of res.notes) console.log(`  * ${n}`);
    return;
  }

  if (cmd === 'doctor') {
    if (flags.repo) {
      runDiagnosticCommand(flags, 'repo', () => runRepoDoctor(cwd));
      return;
    }
    const report = runDoctor({
      homeDir: typeof flags.home === 'string' ? path.resolve(flags.home) : undefined,
    });
    if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatDoctorReport(report));
    }
    return;
  }

  if (cmd === 'install-global') {
    const res = installGlobal({
      homeDir: typeof flags.home === 'string' ? path.resolve(flags.home) : undefined,
      dryRun: Boolean(flags['dry-run']),
      targets: typeof flags.targets === 'string' ? flags.targets : 'auto',
    });
    console.log(res.dryRun ? '=== 全局挂载预览 (dry-run, 未修改磁盘) ===' : '=== 全局挂载完成 ===');
    for (const line of res.logs) console.log(`  - ${line}`);
    return;
  }

  if (cmd === 'uninstall-global') {
    const res = uninstallGlobal({
      homeDir: typeof flags.home === 'string' ? path.resolve(flags.home) : undefined,
      dryRun: Boolean(flags['dry-run']),
    });
    console.log(res.dryRun ? '=== 全局卸载预览 (dry-run) ===' : '=== 全局卸载完成 ===');
    for (const line of res.logs) console.log(`  - ${line}`);
    return;
  }

  console.error(`未知命令: ${cmd}`);
  printHelp();
  process.exitCode = 2;
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exitCode = 1;
});
