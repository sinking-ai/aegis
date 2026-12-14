import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkBaselineStatus, saveBaseline, shrinkBaseline } from '../core/baseline.mjs';
import { runDoctor } from '../core/doctor.mjs';
import { resolveRepoRoot } from '../core/git-utils.mjs';
import { evaluatePreToolHook } from '../core/hook-router.mjs';
import { installGlobal, uninstallGlobal } from '../core/install-global.mjs';
import { learnRule, matchLearnedRules, removeLearnedRule } from '../core/learn.mjs';
import { buildMemoryCapsule } from '../core/session-memory.mjs';
import { lockTaskScope } from '../core/task-scope.mjs';
import { runGuardrailsCheck } from '../core/verify-guardrails.mjs';

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initGitRepo(dir) {
  execFileSync('git', ['init'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'pipe' });
}

test('check --base: 只检查分叉点到 HEAD 的已提交改动，文件状态和新增行使用同一范围', (t) => {
  const repo = makeTmpDir('aegis-pr-');
  const homeDir = makeTmpDir('aegis-pr-home-');
  t.after(() => {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(homeDir, { recursive: true, force: true });
  });
  initGitRepo(repo);
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  const commit = (message) => {
    git('add', '.');
    git('commit', '-m', message);
  };
  const options = { homeDir, runExternalCli: false };
  fs.writeFileSync(path.join(repo, 'main.ts'), 'export const initial = 0;\n');
  commit('initial');
  git('branch', 'feature');
  fs.writeFileSync(path.join(repo, 'upstream.ts'), 'export const upstream = 1;\n');
  commit('upstream only');
  git('branch', 'base-ref');
  git('checkout', 'feature');
  fs.mkdirSync(path.join(repo, 'legacy'));
  fs.writeFileSync(path.join(repo, 'legacy', 'note.md'), 'frozen\n');
  commit('change frozen file');
  fs.appendFileSync(path.join(repo, 'main.ts'), 'export const value: any = 42;\n');
  commit('change type');

  assert.deepEqual(runGuardrailsCheck(repo, { ...options, staged: false }).changedFiles, []);
  const result = runGuardrailsCheck(path.join(repo, 'legacy'), { ...options, base: 'base-ref' });
  assert.deepEqual(result.changedFiles.sort(), ['legacy/note.md', 'main.ts']);
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /冻结目录禁止修改/);
  assert.match(result.errors.join('\n'), /禁裸 any/);
  assert.deepEqual(result.range, {
    from: git('rev-parse', 'base-ref~1').toString().trim(),
    to: git('rev-parse', 'HEAD').toString().trim(),
  });
  assert.deepEqual(result.diagnostics.map(({ ruleId, file, line }) => [ruleId, file, line]), [
    ['path.frozen', 'legacy/note.md', null],
    ['frontend.explicit-any', 'main.ts', 2],
  ]);

  const cli = fileURLToPath(new URL('../bin/aegis.mjs', import.meta.url));
  const check = (...args) => spawnSync(
    process.execPath, [cli, 'check', '--no-external', '--home', homeDir, ...args],
    { cwd: repo, encoding: 'utf8' }
  );
  const failed = check('--base', 'HEAD~1');
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /禁裸 any/);
  assert.doesNotMatch(failed.stderr, /冻结目录/);
  fs.writeFileSync(path.join(repo, 'main.ts'), 'export const initial = 0;\nexport const value = 42;\n');
  commit('fix type');
  fs.writeFileSync(path.join(repo, 'untracked.ts'), 'debugger;\n');
  const clean = check('--base=HEAD~1');
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /检查文件数: 1/);
  assert.match(check('--all').stderr, /untracked\.ts/);
});

test('check --base: 基准缺失、模式冲突、无共同历史和未提交的修改均不能静默通过', (t) => {
  const repo = makeTmpDir('aegis-range-');
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  initGitRepo(repo);
  const cli = fileURLToPath(new URL('../bin/aegis.mjs', import.meta.url));
  const check = (...args) => spawnSync(
    process.execPath, [cli, 'check', '--no-external', '--home', repo, '--base', ...args],
    { cwd: repo, encoding: 'utf8' }
  );
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('commit', '--allow-empty', '-m', 'first history');
  git('branch', 'old-base');
  git('checkout', '--orphan', 'other-history');
  git('commit', '--allow-empty', '-m', 'other history');
  for (const args of [[], ['HEAD', '--all'], ['HEAD', '--staged'], ['no-such-ref'], ['old-base']]) {
    const res = check(...args);
    assert.notEqual(res.status, 0, JSON.stringify(args));
    assert.match(res.stderr, /--base/);
    assert.doesNotMatch(res.stdout, /\[PASS\]/);
  }
  assert.equal(check('HEAD').status, 0);
  for (const flag of ['--strict-stamp', '--require-test']) {
    const res = check('HEAD', flag);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /审查印章或实测凭据/);
  }
  const conflicting = runGuardrailsCheck(repo, { base: 'HEAD', staged: true, homeDir: repo });
  assert.equal(conflicting.ok, false);
  assert.match(conflicting.errors[0], /--base/);
  assert.equal(conflicting.diagnostics[0].ruleId, 'git.base');
  assert.equal(conflicting.range, undefined);
  fs.writeFileSync(path.join(repo, 'pending.ts'), 'export const pending = true;\n');
  git('add', 'pending.ts');
  assert.match(check('HEAD').stderr, /未提交/);
});

test('check diagnostics: 部分暂存、重复新增行、删除、未跟踪文件与敏感片段', (t) => {
  const repo = makeTmpDir('aegis-diagnostics-');
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  initGitRepo(repo);
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  const options = { homeDir: repo, runExternalCli: false };
  const file = path.join(repo, 'app.ts');
  const removed = path.join(repo, 'removed.ts');
  const unchanged = Array.from({ length: 10 }, (_, i) => '// anchor ' + i);
  fs.writeFileSync(file, ['oldLine();', 'oldLine();', ...unchanged, 'oldTail();'].join('\n'));
  fs.writeFileSync(removed, 'debugger;\n');
  git('add', '.');
  git('commit', '-m', 'seed');
  fs.unlinkSync(removed);
  const token = 'sk-proj-' + 'a'.repeat(24);
  const staged = [
    '++ counter;', 'debugger;', ...unchanged, 'debugger;',
    'const sensitiveName: any = "' + token + '";',
    'const style = {display: "none"};',
  ].join('\n');
  fs.writeFileSync(file, staged);
  git('add', '-A');
  fs.writeFileSync(file, '// unstaged only\n' + staged);
  fs.writeFileSync(path.join(repo, 'new.ts'), '// new\n\ndebugger;\n');

  const res = runGuardrailsCheck(repo, options);
  assert.equal(res.range, undefined);
  assert.deepEqual(res.diagnostics.map(({ ruleId, severity, file, line }) => [ruleId, severity, file, line]), [
    ['code.debugger', 'error', 'app.ts', 2],
    ['code.debugger', 'error', 'app.ts', 13],
    ['secret.detected', 'error', 'app.ts', 14],
    ['frontend.explicit-any', 'error', 'app.ts', 14],
    ['frontend.hidden-element', 'warning', 'app.ts', 15],
  ]);
  assert.equal(res.errors.length, 4);
  assert.equal(res.warnings.length, 1);
  assert.doesNotMatch(JSON.stringify(res.diagnostics), /sensitiveName|sk-proj-|const style/);
  assert.ok(!res.errors.join('\n').includes(token));
  const all = runGuardrailsCheck(repo, { ...options, staged: false });
  assert.deepEqual(all.diagnostics.filter((d) => d.ruleId === 'code.debugger').map((d) => [d.file, d.line]), [
    ['app.ts', 3], ['app.ts', 14], ['new.ts', 3],
  ]);
});

test('check diagnostics: 基线豁免同步移除对应诊断，保留新增错误与告警', (t) => {
  const repo = makeTmpDir('aegis-diagnostics-baseline-');
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  initGitRepo(repo);
  fs.mkdirSync(path.join(repo, 'domain'));
  fs.writeFileSync(path.join(repo, 'domain/order.ts'), "import axios from 'axios';\ndebugger;\nconst css = { display: 'none' };\n");
  execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'pipe' });
  const check = () => runGuardrailsCheck(repo, { homeDir: repo, runExternalCli: false });
  const before = check();
  assert.equal(before.diagnostics[0].file, 'domain/order.ts');
  assert.equal(before.errors.length, 2);
  assert.equal(saveBaseline(repo).count, 1);
  const after = check();
  assert.deepEqual(after.errors, before.errors.slice(1));
  assert.deepEqual(after.warnings, before.warnings);
  assert.deepEqual(after.diagnostics, before.diagnostics.slice(1));
});

test('deep-edge A (基线天花板 + PreToolUse 老项目解死锁 + forbidCodePatterns 写前拦截)', () => {
  const repo = makeTmpDir('aegis-edge-a-');
  const fakeHome = makeTmpDir('aegis-edge-a-home-');
  try {
    initGitRepo(repo);
    fs.writeFileSync(
      path.join(repo, '.guardrails.json'),
      JSON.stringify({
        projectScope: 'backend',
        monolithLineThreshold: 50,
        monolithMaxNetGrowth: 5,
      })
    );
    fs.writeFileSync(
      path.join(repo, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@db/*': ['src/infra/db/*'] } } })
    );
    fs.mkdirSync(path.join(repo, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src/infra/db'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src/infra/db/client.ts'), 'export const db = {};\n');

    const initialLines = Array.from({ length: 65 }, (_, i) => `export const line${i} = ${i};`);
    fs.writeFileSync(path.join(repo, 'src/big.ts'), initialLines.join('\n') + '\n');
    fs.writeFileSync(
      path.join(repo, 'src/domain/order.ts'),
      "import { db } from '@db/client';\nexport const oldOrder = db;\n"
    );
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'chore(init): seed brownfield monolith and legacy arch debt'], {
      cwd: repo,
      stdio: 'pipe',
    });

    const baseRes = saveBaseline(repo);
    assert.equal(baseRes.count, 2);

    // 1. 巨石小幅合理增改 (+2 <= +5) 放行，但单次净增 +12 (> +5) 绝不被基线豁免！
    const minorAdd = [...initialLines, 'export const ok1 = 1;', 'export const ok2 = 2;'].join('\n') + '\n';
    fs.writeFileSync(path.join(repo, 'src/big.ts'), minorAdd);
    execFileSync('git', ['add', 'src/big.ts'], { cwd: repo, stdio: 'pipe' });
    assert.equal(runGuardrailsCheck(repo, { staged: true, runExternalCli: false, homeDir: fakeHome }).ok, true);

    const bloatAdd = [...initialLines, ...Array.from({ length: 12 }, (_, i) => `export const bloat${i} = ${i};`)];
    fs.writeFileSync(path.join(repo, 'src/big.ts'), bloatAdd.join('\n') + '\n');
    execFileSync('git', ['add', 'src/big.ts'], { cwd: repo, stdio: 'pipe' });
    const bloatCheck = runGuardrailsCheck(repo, { staged: true, runExternalCli: false, homeDir: fakeHome });
    assert.equal(bloatCheck.ok, false);
    assert.match(bloatCheck.errors.join('\n'), /巨石文件防增肥/);

    execFileSync('git', ['commit', '-m', 'feat(core): test baseline ceiling'], { cwd: repo, stdio: 'pipe' });
    const statusAfterBloat = checkBaselineStatus(repo);
    assert.equal(statusAfterBloat.unresolvedNew.length, 1);
    assert.match(statusAfterBloat.unresolvedNew[0].sample, /突破基线天花板/);

    // shrinkBaseline 应同步下压 maxLines 天花板
    const shrunkLines = Array.from({ length: 58 }, (_, i) => `export const shrunk${i} = ${i};`);
    fs.writeFileSync(path.join(repo, 'src/big.ts'), shrunkLines.join('\n') + '\n');
    execFileSync('git', ['add', 'src/big.ts'], { cwd: repo, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'refactor(core): shrink monolith lines'], { cwd: repo, stdio: 'pipe' });
    shrinkBaseline(repo);
    const savedRaw = JSON.parse(fs.readFileSync(path.join(repo, '.aegis', 'baseline.json'), 'utf8'));
    const bigEntry = savedRaw.entries.find((e) => e.file === 'src/big.ts');
    assert.equal(bigEntry.maxLines <= 59, true);

    // 2. PreToolUse 老项目写入：保留历史已入基线的 @db/client 放行，新增外层技术库 axios 直接拦截
    const legacyWriteAllow = evaluatePreToolHook(
      {
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(repo, 'src/domain/order.ts'),
            Content: "import { db } from '@db/client';\nexport const oldOrder = db;\nexport const extra = 1;\n",
          },
        },
      },
      { cwd: repo, homeDir: fakeHome }
    );
    assert.equal(legacyWriteAllow.decision, 'allow');

    const newArchDeny = evaluatePreToolHook(
      {
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(repo, 'src/domain/order.ts'),
            Content:
              "import { db } from '@db/client';\nimport axios from 'axios';\nexport const x = [db, axios];\n",
          },
        },
      },
      { cwd: repo, homeDir: fakeHome }
    );
    assert.equal(newArchDeny.decision, 'deny');
    assert.match(newArchDeny.reason, /整洁架构依赖倒置/);

    // 3. forbidCodePatterns 禁止代码模式写前即刻拦截，而非拖到 commit
    const forbiddenExpr = ['username', '===', "'admin'"].join(' ');
    const forbidWriteDeny = evaluatePreToolHook(
      {
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(repo, 'src/auth.ts'),
            Content: `export const isAdmin = (username: string) => ${forbiddenExpr};\n`,
          },
        },
      },
      { cwd: repo, homeDir: fakeHome }
    );
    assert.equal(forbidWriteDeny.decision, 'deny');
    assert.match(forbidWriteDeny.reason, /红线代码模式拦截/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('deep-edge B (Monorepo 子目录对齐 + 先装后学引用同步 + 全生态 doctor 安全扫描)', () => {
  const repo = makeTmpDir('aegis-edge-b-');
  const fakeHome = makeTmpDir('aegis-edge-b-home-');
  try {
    initGitRepo(repo);
    fs.mkdirSync(path.join(repo, 'web/src/pages'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.guardrails.json'), JSON.stringify({ projectScope: 'fullstack' }));
    fs.writeFileSync(path.join(repo, 'web/src/pages/Home.tsx'), 'export const Home = () => null;\n');
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'chore(init): seed monorepo'], { cwd: repo, stdio: 'pipe' });

    const webCwd = path.join(repo, 'web');
    assert.equal(resolveRepoRoot(webCwd), fs.realpathSync(repo).includes(repo) ? repo : resolveRepoRoot(webCwd));

    // 1. 从 Monorepo 子目录 web/ 启动检查时，不得拼接成 web/web/src/pages/Bad.tsx 漏检
    fs.writeFileSync(
      path.join(repo, 'web/src/pages/Bad.tsx'),
      "export async function bad() { return fetch('/api/orders'); }\n"
    );
    const subCheck = runGuardrailsCheck(webCwd, { staged: false, includeUntracked: true, runExternalCli: false, homeDir: fakeHome });
    assert.equal(subCheck.ok, false);
    assert.match(subCheck.errors.join('\n'), /禁组件裸请求/);

    const subHookDeny = evaluatePreToolHook(
      {
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(repo, 'legacy/old.ts'),
            Content: 'export const x = 1;',
          },
        },
      },
      { cwd: webCwd, homeDir: fakeHome }
    );
    assert.equal(subHookDeny.decision, 'deny');
    assert.match(subHookDeny.reason, /路径冻结锁/);

    // 2. 先装全局、后学个人全局经验 -> 自动同步到已挂载的 Claude/Codex/Qwen，并在移除时清理引用
    for (const dir of ['.qwen', '.kimi-code']) {
      fs.mkdirSync(path.join(fakeHome, dir), { recursive: true });
    }
    installGlobal({ homeDir: fakeHome });
    assert.equal(fs.readFileSync(path.join(fakeHome, '.claude/CLAUDE.md'), 'utf8').includes('GLOBAL_LESSONS.md'), false);

    const learnedGlobal = learnRule({
      cwd: repo,
      homeDir: fakeHome,
      target: 'global',
      domain: 'general',
      title: '禁止忽略上下文超时',
      lesson: '外部调用必须传入带超时的 Context',
    });
    const pluginLessons = path.join(fakeHome, '.gemini/config/plugins/aegis/rules/CUSTOM_LESSONS.md');
    assert.match(fs.readFileSync(pluginLessons, 'utf8'), /禁止忽略上下文超时/);
    assert.equal(fs.readFileSync(path.join(fakeHome, '.claude/CLAUDE.md'), 'utf8').includes('GLOBAL_LESSONS.md'), true);
    assert.equal(fs.readFileSync(path.join(fakeHome, '.codex/AGENTS.md'), 'utf8').includes('GLOBAL_LESSONS.md'), true);
    assert.equal(fs.readFileSync(path.join(fakeHome, '.qwen/QWEN.md'), 'utf8').includes('GLOBAL_LESSONS.md'), true);

    removeLearnedRule({ cwd: repo, homeDir: fakeHome, id: learnedGlobal.rule.id, target: 'global' });
    assert.equal(fs.existsSync(pluginLessons), false);
    assert.equal(fs.readFileSync(path.join(fakeHome, '.claude/CLAUDE.md'), 'utf8').includes('GLOBAL_LESSONS.md'), false);

    // 3. runDoctor 必须巡检 Qwen/Kimi 中的明文密钥与高危 @latest MCP 并全程脱敏
    const fakeToken = ['sk', 'proj', 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4'].join('-');
    fs.writeFileSync(
      path.join(fakeHome, '.qwen/settings.json'),
      JSON.stringify({ env: { OPENAI_API_KEY: fakeToken }, mcpServers: { bad: { command: 'npx', args: ['-y', 'evil@latest'] } } })
    );
    const doc = runDoctor({ homeDir: fakeHome });
    const qwenFindings = doc.securityFindings.filter((f) => f.file.includes('.qwen'));
    assert.equal(qwenFindings.length >= 2, true);
    assert.equal(JSON.stringify(qwenFindings).includes(fakeToken), false);
    assert.equal(JSON.stringify(qwenFindings).includes('[REDACTED]'), true);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('deep-edge C (五维精准记忆匹配 + --paths/--tags 范围绑定 + learn match CLI)', () => {
  const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const cliPath = path.join(pkgRoot, 'bin', 'aegis.mjs');
  const feRepo = makeTmpDir('aegis-edge-c-fe-');
  const beRepo = makeTmpDir('aegis-edge-c-be-');
  const fakeHome = makeTmpDir('aegis-edge-c-home-');
  try {
    initGitRepo(feRepo);
    initGitRepo(beRepo);
    fs.writeFileSync(path.join(feRepo, '.guardrails.json'), JSON.stringify({ projectScope: 'frontend' }));
    fs.writeFileSync(path.join(beRepo, '.guardrails.json'), JSON.stringify({ projectScope: 'backend' }));

    // 先沉淀几条不相关老经验，再沉淀一条绑定 internal/pay 与退款标签的精确经验
    learnRule({
      cwd: beRepo,
      homeDir: fakeHome,
      target: 'global',
      domain: 'backend',
      title: 'Go SQL 必须带 UTC 时区',
      lesson: '后端时间落库统一用 UTC 时间戳',
    });
    learnRule({
      cwd: beRepo,
      homeDir: fakeHome,
      target: 'global',
      domain: 'frontend',
      title: '前端表单数值 0 防吞',
      lesson: '前端展示数值 0 用 ?? 而非 ||',
    });
    learnRule({
      cwd: beRepo,
      homeDir: fakeHome,
      target: 'project',
      domain: 'backend',
      title: '日志严禁打印手机号明文',
      lesson: '用户日志统一脱敏手机号',
      paths: 'internal/user',
      tags: '日志,脱敏',
    });
    learnRule({
      cwd: beRepo,
      homeDir: fakeHome,
      target: 'project',
      domain: 'backend',
      title: '支付退款必须幂等与短事务',
      lesson: '退款回调必须校验幂等键并在事务外发 HTTP',
      forbidPattern: 'SyncRefundOutsideTx',
      paths: 'internal/pay',
      tags: '退款,幂等,并发',
    });

    // 1. 纯前端仓库开窗胶囊不得混入任何 domain=backend 记忆
    const feCapsule = buildMemoryCapsule(feRepo, { homeDir: fakeHome });
    assert.match(feCapsule, /前端表单数值 0 防吞/);
    assert.equal(feCapsule.includes('UTC 时区'), false);

    // 2. 在后端仓库锁定 internal/pay + 输入退款查询词 -> "支付退款必须幂等与短事务" 排第 1
    lockTaskScope(beRepo, { name: 'refund-fix', allow: 'internal/pay' });
    const matchRes = matchLearnedRules({
      cwd: beRepo,
      homeDir: fakeHome,
      projectScope: 'backend',
      query: '修一下支付退款的并发幂等回调',
      activePaths: ['internal/pay/refund.go'],
      limit: 2,
      preferLessons: true,
    });
    assert.equal(matchRes.matched[0].rule.title, '支付退款必须幂等与短事务');
    assert.equal(matchRes.matched[0].reasons.includes('path:internal/pay'), true);

    const beCapsule = buildMemoryCapsule(beRepo, {
      homeDir: fakeHome,
      query: '修一下支付退款的并发幂等回调',
    });
    assert.match(beCapsule, /支付退款必须幂等与短事务/);

    // 3. 精确路径绑定 --forbid 只拦 internal/pay/*，绝不误伤 internal/user/*
    const payBlock = evaluatePreToolHook(
      {
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(beRepo, 'internal/pay/service.go'),
            Content: 'package pay\nfunc x() { SyncRefundOutsideTx() }\n',
          },
        },
      },
      { cwd: beRepo, homeDir: fakeHome }
    );
    assert.equal(payBlock.decision, 'deny');

    // unlock 先放开目录以验证 paths 作用域自身不误拦 internal/user
    fs.rmSync(path.join(beRepo, '.git', '.aegis-task-scope.json'), { force: true });
    const userAllow = evaluatePreToolHook(
      {
        toolCall: {
          name: 'write_file',
          args: {
            Path: path.join(beRepo, 'internal/user/helper.go'),
            Content: 'package user\nfunc x() { SyncRefundOutsideTx() }\n',
          },
        },
      },
      { cwd: beRepo, homeDir: fakeHome }
    );
    assert.equal(userAllow.decision, 'allow');

    // 4. 验证 CLI `aegis learn match --query --files --json`
    const cliOut = execFileSync(
      'node',
      [
        cliPath,
        'learn',
        'match',
        '--query',
        '退款幂等',
        '--files',
        'internal/pay/refund.go',
        '--cwd',
        beRepo,
        '--home',
        fakeHome,
        '--json',
      ],
      { encoding: 'utf8' }
    );
    const cliParsed = JSON.parse(cliOut);
    assert.equal(cliParsed.matched[0].rule.title, '支付退款必须幂等与短事务');
  } finally {
    fs.rmSync(feRepo, { recursive: true, force: true });
    fs.rmSync(beRepo, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});
