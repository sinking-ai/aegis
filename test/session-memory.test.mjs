import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { getLearnedRule, learnRule, removeLearnedRule } from '../core/learn.mjs';
import {
  buildMemoryCapsule,
  clearHandoff,
  evaluatePulseHook,
  evaluateSessionStartHook,
  evaluateStopHook,
  loadHandoff,
  saveHandoff,
} from '../core/session-memory.mjs';
import { lockTaskScope, recordTaskVerification } from '../core/task-scope.mjs';

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initGitRepo(dir) {
  execFileSync('git', ['init'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'pipe' });
}

test('session-memory A (跨窗口防失忆): handoff 进度胶囊 + SessionStart 双向注入 + 占位符过滤与密钥脱敏', () => {
  const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const cliPath = path.join(pkgRoot, 'bin', 'aegis.mjs');
  const fakeHome = makeTmpDir('aegis-sm-a-home-');
  const repo = makeTmpDir('aegis-sm-a-repo-');
  try {
    initGitRepo(repo);
    fs.writeFileSync(
      path.join(repo, '.guardrails.json'),
      JSON.stringify({ projectScope: 'backend', frozenPaths: ['legacy/'] })
    );
    fs.writeFileSync(
      path.join(repo, 'AGENTS.md'),
      [
        '# Demo Repo',
        '| 能力域 | 本项目唯一标准入口 | 禁止的旁路写法 |',
        '| :--- | :--- | :--- |',
        '| 对象存储与路径 | `<填写存储路由封装>` | `<旁路>` |',
        '| 数据库短事务 | `pkg/db.WithShortTx` | `长事务` |',
        '- **L1**：`go test ./...`',
      ].join('\n'),
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'chore(init): seed repo'], { cwd: repo, stdio: 'pipe' });

    lockTaskScope(repo, { name: 'refund-api', allow: 'internal/order', type: 'feat' });
    learnRule({
      cwd: repo,
      target: 'project',
      domain: 'backend',
      title: '禁止手写裸 SQL 拼接',
      reason: '必须走 sqlc 参数化查询',
      forbidPattern: 'fmt\\.Sprintf\\("SELECT',
    });

    const leakSecret = ['ghp', 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R8'].join('_');
    const saved = saveHandoff(repo, {
      summary: `完成领域退款校验，token=${leakSecret}`,
      done: 'Domain refund window;Port interface',
      next: 'Implement Postgres repo;Add L2 integration test',
      notes: '不要修改 legacy/',
    });
    assert.equal(saved.handoff.summary.includes(leakSecret), false, 'Handoff must redact secrets');
    assert.match(saved.handoff.summary, /\*{4}\[REDACTED\]/);
    const statusOut = execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).trim();
    assert.equal(statusOut.includes('HANDOFF'), false);

    // 1. 无工作区时 SessionStart 返回空对象
    const noWsRes = evaluateSessionStartHook({ conversationId: 'no-ws' }, { homeDir: fakeHome });
    assert.deepEqual(noWsRes.response, {});

    // 2. Antigravity SessionStart 注入 <= 1500 字节且包含标准件、任务锁、交接单、踩坑教训（跳过 <填写...> 占位符）
    const agyStart = evaluateSessionStartHook(
      { conversationId: 'conv-agy-1', workspacePaths: [repo] },
      { homeDir: fakeHome }
    );
    const injected = agyStart.response.injectSteps?.[0]?.systemMessage?.systemMessage || '';
    assert.equal(Buffer.byteLength(injected, 'utf8') <= 1500, true);
    assert.match(injected, /pkg\/db\.WithShortTx/);
    assert.equal(injected.includes('<填写存储路由封装>'), false);
    assert.match(injected, /refund-api/);
    assert.match(injected, /Implement Postgres repo/);
    assert.match(injected, /禁止手写裸 SQL 拼接/);

    // 3. Claude Code SessionStart 返回 hookSpecificOutput.additionalContext
    const claudeStart = evaluateSessionStartHook(
      { session_id: 'claude-sess-1', hook_event_name: 'SessionStart', cwd: repo },
      { homeDir: fakeHome }
    );
    assert.equal(claudeStart.host, 'claude');
    assert.equal(claudeStart.response.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.match(claudeStart.response.hookSpecificOutput.additionalContext, /refund-api/);

    // 4. 验证 CLI `aegis handoff show` 与 `clear`
    const showOut = execFileSync('node', [cliPath, 'handoff', 'show', '--cwd', repo], { encoding: 'utf8' });
    assert.match(showOut, /Implement Postgres repo/);
    execFileSync('node', [cliPath, 'handoff', 'clear', '--cwd', repo], { encoding: 'utf8' });
    assert.equal(loadHandoff(repo), null);
    assert.deepEqual(clearHandoff(repo).removed, false);
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('shared handoff: 仅有 HANDOFF.md 时恢复原分支、交接内容及下一步，优先使用本地 JSON', (t) => {
  const homeDir = makeTmpDir('aegis-sm-shared-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const repo = path.join(homeDir, 'repo');
  fs.mkdirSync(repo);
  initGitRepo(repo);
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  git('commit', '--allow-empty', '-m', 'chore(init): seed repo');
  git('checkout', '-b', 'feature/refund');
  fs.writeFileSync(path.join(repo, 'draft.txt'), 'draft');
  const { mdPath, handoff } = saveHandoff(repo, {
    summary: '退款校验已完成\n等待联调',
    done: ['校验金额', '补充单测'],
    next: ['运行集成测试', '同步接口文档'],
    notes: '留意时区\n核对退款窗口',
    shared: true,
  });
  saveHandoff(repo, { summary: '本地新进度' });
  assert.equal(loadHandoff(repo).summary, '本地新进度');

  clearHandoff(repo);
  git('checkout', '-b', 'review/refund');
  const markdown = fs.readFileSync(mdPath, 'utf8').replace(/\r?\n/g, '\r\n');
  fs.writeFileSync(mdPath, markdown);
  const restored = loadHandoff(repo);
  assert.equal(restored.source, 'shared-md');
  for (const key of ['summary', 'done', 'next', 'notes', 'branch']) {
    assert.deepEqual(restored[key], handoff[key], key);
  }

  const { injectText } = evaluateSessionStartHook({ cwd: repo }, { homeDir });
  assert.match(injectText, /原分支:feature\/refund->当前:review\/refund/);
  assert.match(injectText, /Next: 运行集成测试 -> 同步接口文档/);
  assert.doesNotMatch(injectText, /draft\.txt|Verify Proof/);
  assert.ok(Buffer.byteLength(injectText) <= 1500);

  const { jsonPath } = saveHandoff(repo, { next: '重跑集成测试', shared: true });
  fs.writeFileSync(jsonPath, '{');
  const partial = loadHandoff(repo);
  assert.equal(partial.summary, '');
  assert.deepEqual(partial.next, ['重跑集成测试']);
  assert.deepEqual(partial.done, []);
  assert.equal(partial.notes, '');
});

test('shared handoff: 手写交接单保留四行摘要回退，并对原文和摘要脱敏', (t) => {
  const repo = makeTmpDir('aegis-sm-manual-');
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, '.aegis'));
  const secret = ['ghp', 'A'.repeat(36)].join('_');
  fs.writeFileSync(path.join(repo, '.aegis', 'HANDOFF.md'), `# 交接\n已完成\n\n待联调\n备注\n${secret}\n第五行`);
  const restored = loadHandoff(repo);
  assert.equal(restored.summary, '已完成 | 待联调 | 备注 | ghp_****[REDACTED]');
  assert.equal(restored.rawMarkdown.includes(secret), false);
  assert.deepEqual(restored.next, []);
});

test('learn show: 按 ID 查询单条脱敏经验，默认项目优先，可指定来源', (t) => {
  const homeDir = makeTmpDir('aegis-sm-show-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const cwd = path.join(homeDir, 'repo');
  fs.mkdirSync(cwd);
  const opts = { cwd, homeDir };
  const secret = ['ghp', 'B'.repeat(36)].join('_');
  const input = {
    ...opts,
    title: '退款校验',
    lesson: `重新验证退款窗口 ${secret}`,
    reason: `注意 ${secret}`,
    tags: [secret],
    pairedSync: { whenModified: 'api', requireNoticeOrUpdated: secret, strict: false },
  };
  const { rule } = learnRule({ ...input, target: 'global' });
  assert.equal(getLearnedRule(rule.id, opts).scope, 'global');
  assert.equal(getLearnedRule(rule.id, { ...opts, scope: 'project' }), null);
  learnRule({ ...input, title: '本项目退款校验' });
  const detail = getLearnedRule(rule.id, opts);
  assert.equal(detail.scope, 'project');
  assert.equal(detail.title, '本项目退款校验');
  assert.equal(detail.id, rule.id);
  assert.equal(detail.pairedSync.strict, false);
  assert.match(detail.lesson, /重新验证退款窗口 .*\[REDACTED\]/);
  assert.equal(JSON.stringify(detail).includes(secret), false);
  assert.equal(getLearnedRule(rule.id, { ...opts, scope: 'global' }).title, '退款校验');
  assert.equal(getLearnedRule('missing', opts), null);
  const capsule = buildMemoryCapsule(cwd, { homeDir });
  assert.ok(capsule.includes(`[${rule.id}] 本项目退款校验（注意 ghp_****[REDACTED]）`));
  assert.equal(capsule.includes(secret), false);
});

test('learn show: 长交接和长经验仍保留多个经验 ID、下一步及完工提醒，按 UTF-8 限长', (t) => {
  const homeDir = makeTmpDir('aegis-sm-index-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const cwd = path.join(homeDir, 'repo');
  fs.mkdirSync(cwd);
  const longText = '待确认🧪'.repeat(500);
  saveHandoff(cwd, { summary: longText, next: '验收确认', done: longText, notes: longText });
  const ids = ['退款', '下单', '订单', '联调'].map((title) => {
    const { rule } = learnRule({
      cwd,
      homeDir,
      title: title === '退款' ? title : title + longText,
      lesson: '仅详情可见' + title + longText,
    });
    return rule.id;
  });
  for (const [mode, budget, count] of [['full', 1500, 4], ['pulse', 850, 2]]) {
    const capsule = buildMemoryCapsule(cwd, { homeDir, mode });
    assert.ok(Buffer.byteLength(capsule) <= budget);
    assert.equal(ids.filter((id) => capsule.includes(id)).length, count);
    assert.match(capsule, /aegis learn show/);
    assert.match(capsule, /Next: 验收确认/);
    assert.match(capsule, /完工硬门禁.*aegis handoff save/);
    assert.doesNotMatch(capsule, /仅详情可见|\uFFFD/u);
  }
});

test('learn 写入: 项目配置解析失败时 CLI 退出且不创建经验库，修复后保留原配置', (t) => {
  const homeDir = makeTmpDir('aegis-sm-config-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const cwd = path.join(homeDir, 'repo');
  fs.mkdirSync(cwd);
  const config = path.join(cwd, '.guardrails.json');
  const agents = path.join(cwd, 'AGENTS.md');
  const original = '{"projectScope":"frontend","frozenPaths":["privateText/"],}';
  fs.writeFileSync(config, original);
  fs.writeFileSync(agents, '项目约定\n');
  const cli = fileURLToPath(new URL('../bin/aegis.mjs', import.meta.url));
  const add = () => execFileSync(process.execPath, [
    cli, 'learn', 'add', '--home', homeDir, '--title', '金额', '--lesson', '单位为分',
  ], { cwd, encoding: 'utf8', stdio: 'pipe' });
  assert.throws(add, (err) => {
    assert.match(err.stderr, /\.guardrails\.json/);
    assert.doesNotMatch(err.stderr + err.stdout, /privateText/);
    return err.status !== 0;
  });
  assert.equal(fs.readFileSync(config, 'utf8'), original);
  assert.equal(fs.readFileSync(agents, 'utf8'), '项目约定\n');
  assert.equal(fs.existsSync(path.join(cwd, '.aegis')), false);

  fs.writeFileSync(config, original.replace(',}', '}'));
  add();
  const saved = JSON.parse(fs.readFileSync(config, 'utf8'));
  assert.equal(saved.projectScope, 'frontend');
  assert.deepEqual(saved.frozenPaths, ['privateText/']);
  assert.equal(fs.existsSync(path.join(cwd, '.aegis/LESSONS.md')), true);
});

test('learn 写入: 项目和全局增删前校验经验库和配置，失败时保留全部文件', (t) => {
  const homeDir = makeTmpDir('aegis-sm-store-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const cwd = path.join(homeDir, 'repo');
  fs.mkdirSync(cwd);
  for (const target of ['project', 'global']) {
    const opts = { cwd, homeDir, target };
    const { rule, filesUpdated } = learnRule({ ...opts, title: '金额', lesson: '单位为分' });
    const config = filesUpdated.find((file) => file.endsWith('guardrails.json'));
    const registry = filesUpdated.find((file) => file.endsWith('learned-rules.json'));
    const add = () => learnRule({ ...opts, title: '时区', lesson: '使用 UTC' });
    const remove = () => removeLearnedRule({ ...opts, id: rule.id });
    const snapshot = () => filesUpdated.map((file) => fs.readFileSync(file, 'utf8'));
    for (const [file, bad] of [
      [config, 'privateText'],
      [config, '[]'],
      [config, '{"pairedSync":[null]}'],
      [registry, 'privateText'],
      [registry, '{"rules":{}}'],
    ]) {
      const original = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(file, bad);
      const before = snapshot();
      for (const change of [add, remove]) {
        assert.throws(change, (err) => err.message.includes(file) && !err.message.includes('privateText'));
        assert.deepEqual(snapshot(), before);
      }
      fs.writeFileSync(file, original);
    }
    fs.writeFileSync(config, '{"frozenPaths":["legacy/"]}');
    add();
    assert.deepEqual(JSON.parse(fs.readFileSync(config, 'utf8')).frozenPaths, ['legacy/']);

    fs.unlinkSync(config);
    fs.mkdirSync(config);
    const before = fs.readFileSync(registry, 'utf8');
    assert.throws(add, (err) => err.message.includes(config));
    assert.equal(fs.readFileSync(registry, 'utf8'), before);
  }
});

test('learn remove: 删除最后一条经验后只清理根 AGENTS.md 中的自动引用', (t) => {
  const repo = makeTmpDir('aegis-sm-clean-');
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  initGitRepo(repo);
  const cwd = path.join(repo, 'web');
  fs.mkdirSync(cwd);
  const agents = path.join(repo, 'AGENTS.md');
  const subAgents = path.join(cwd, 'AGENTS.md');
  const ref = '> 项目沉淀经验库：@.aegis/LESSONS.md';
  fs.writeFileSync(agents, '首行\r\n');
  fs.writeFileSync(subAgents, '子目录规范\n');
  const first = learnRule({ cwd: repo, title: '第一条', lesson: '金额单位' });
  const second = learnRule({ cwd, title: '第二条', lesson: '小数位数' });
  const handwritten = `${ref}（手写说明）\r\n@.aegis/LESSONS.md\r\n`;
  fs.appendFileSync(agents, handwritten);
  removeLearnedRule({ cwd, id: first.rule.id });
  const before = fs.readFileSync(agents, 'utf8');
  assert.ok(before.split(/\r?\n/).includes(ref));
  removeLearnedRule({ cwd, id: second.rule.id });
  const after = fs.readFileSync(agents, 'utf8');
  assert.equal(after.split(/\r?\n/).includes(ref), false);
  assert.equal(after, '首行\r\n' + handwritten);
  assert.equal(fs.readFileSync(subAgents, 'utf8'), '子目录规范\n');
  assert.equal(fs.existsSync(path.join(repo, '.aegis/LESSONS.md')), false);
});

test('session-memory B (历史对话脉冲唤醒与零干扰): 历史老窗口首次唤醒、Turn1 零重复、12轮脉冲与压缩重锚', () => {
  const fakeHome = makeTmpDir('aegis-sm-b-home-');
  const repo = makeTmpDir('aegis-sm-b-repo-');
  try {
    initGitRepo(repo);
    fs.writeFileSync(
      path.join(repo, '.guardrails.json'),
      JSON.stringify({ projectScope: 'backend', lifecycle: { pulseEveryInvocations: 12 } })
    );
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'chore(init): seed repo'], { cwd: repo, stdio: 'pipe' });

    // 1. 新会话走过 SessionStart 后，Turn 1 PreInvocation 必须静默不重复注入
    const ss = evaluateSessionStartHook(
      { conversationId: 'fresh-conv-1', workspacePaths: [repo] },
      { homeDir: fakeHome }
    );
    assert.equal(Boolean(ss.injectText), true);

    const turn1 = evaluatePulseHook(
      { conversationId: 'fresh-conv-1', workspacePaths: [repo], invocationNum: 1, initialNumSteps: 2 },
      { homeDir: fakeHome }
    );
    assert.equal(turn1.triggered, false);
    assert.deepEqual(turn1.response, {});

    // 2. 第 2~11 轮保持 0 注入，不破坏 Prefix Cache
    for (let inv = 2; inv <= 11; inv++) {
      const mid = evaluatePulseHook(
        { conversationId: 'fresh-conv-1', workspacePaths: [repo], invocationNum: inv, initialNumSteps: inv * 3 },
        { homeDir: fakeHome }
      );
      assert.equal(mid.triggered, false);
    }

    // 3. 第 13 轮达到漂移间隔 (13 - 1 >= 12)，触发轻量脉冲锚点
    const turn13 = evaluatePulseHook(
      { conversationId: 'fresh-conv-1', workspacePaths: [repo], invocationNum: 13, initialNumSteps: 45 },
      { homeDir: fakeHome }
    );
    assert.equal(turn13.triggered, true);
    assert.equal(turn13.reason, 'long-session-drift-pulse');
    assert.equal(turn13.mode, 'pulse');

    // 4. 第 14 轮发生上下文压缩 (initialNumSteps 从 45 骤降到 6)，立即重锚
    const turn14Compact = evaluatePulseHook(
      { conversationId: 'fresh-conv-1', workspacePaths: [repo], invocationNum: 14, initialNumSteps: 6 },
      { homeDir: fakeHome }
    );
    assert.equal(turn14Compact.triggered, true);
    assert.equal(turn14Compact.reason, 'post-compaction-reanchor');

    // 5. 第 15 轮外部新增了任务范围锁，立即检测指纹变化并注入最新锁范围
    lockTaskScope(repo, { name: 'new-slice', allow: 'internal/billing' });
    const turn15Scope = evaluatePulseHook(
      { conversationId: 'fresh-conv-1', workspacePaths: [repo], invocationNum: 15, initialNumSteps: 10 },
      { homeDir: fakeHome }
    );
    assert.equal(turn15Scope.triggered, true);
    assert.equal(turn15Scope.reason, 'task-or-handoff-updated');
    assert.match(turn15Scope.injectText, /internal\/billing/);

    // 6. 挂载前就打开的“历史老对话”（从未运行过 SessionStart）：首次 PreInvocation 立即全量唤醒
    const legacyWake = evaluatePulseHook(
      { conversationId: 'legacy-old-chat-99', workspacePaths: [repo], invocationNum: 28, initialNumSteps: 90 },
      { homeDir: fakeHome }
    );
    assert.equal(legacyWake.triggered, true);
    assert.equal(legacyWake.reason, 'historical-session-wakeup');
    assert.equal(legacyWake.mode, 'full');
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('session-memory C (Stop 完工防漏检门禁): 拦截未跟踪脏代码、纯问答零打扰、防死循环与修复放行', () => {
  const fakeHome = makeTmpDir('aegis-sm-c-home-');
  const repo = makeTmpDir('aegis-sm-c-repo-');
  try {
    initGitRepo(repo);
    fs.mkdirSync(path.join(repo, 'web/src/pages'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, '.guardrails.json'),
      JSON.stringify({ projectScope: 'frontend' })
    );
    fs.writeFileSync(path.join(repo, 'web/src/pages/Home.tsx'), 'export const Home = () => null;\n');
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'chore(init): seed frontend repo'], { cwd: repo, stdio: 'pipe' });

    // 1. 即使开窗时已有未提交改动，纯问答未新增任何改动时 Stop 绝不误报打扰
    fs.writeFileSync(path.join(repo, 'web/src/pages/Home.tsx'), 'export const Home = () => "dirty";\n');
    evaluateSessionStartHook({ conversationId: 'qa-conv', workspacePaths: [repo] }, { homeDir: fakeHome });
    const qaStop = evaluateStopHook(
      { conversationId: 'qa-conv', workspacePaths: [repo], terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      { homeDir: fakeHome }
    );
    assert.equal(qaStop.shouldBlock, false);
    assert.equal(qaStop.response.decision, 'allow');

    // 2. 在新会话内创建全新未跟踪违规文件（components/pages 绕过 services 裸调 fetch），Stop 必须拦停不准交差
    fs.writeFileSync(path.join(repo, 'web/src/pages/Home.tsx'), 'export const Home = () => null;\n');
    evaluateSessionStartHook({ conversationId: 'edit-conv', workspacePaths: [repo] }, { homeDir: fakeHome });
    fs.writeFileSync(
      path.join(repo, 'web/src/pages/Order.tsx'),
      "export async function load() { return fetch('/api/orders'); }\n"
    );

    const blockAgy = evaluateStopHook(
      { conversationId: 'edit-conv', workspacePaths: [repo], terminationReason: 'NO_TOOL_CALL', continuationActive: false },
      { homeDir: fakeHome }
    );
    assert.equal(blockAgy.shouldBlock, true);
    assert.equal(blockAgy.response.decision, 'continue');
    assert.match(blockAgy.response.reason, /完工防忘门禁/);
    assert.match(blockAgy.response.reason, /Order\.tsx/);

    // 3. Claude 协议下返回 decision: "block"，且 continuationActive / stop_hook_active / USER_CANCELED 严格防死循环
    const blockClaude = evaluateStopHook(
      { session_id: 'claude-stop-1', cwd: repo, stop_hook_active: false },
      { homeDir: fakeHome }
    );
    assert.equal(blockClaude.shouldBlock, true);
    assert.equal(blockClaude.response.decision, 'block');

    const loopGuardAgy = evaluateStopHook(
      { conversationId: 'edit-conv', workspacePaths: [repo], terminationReason: 'NO_TOOL_CALL', continuationActive: true },
      { homeDir: fakeHome }
    );
    assert.equal(loopGuardAgy.shouldBlock, false);
    assert.equal(loopGuardAgy.response.decision, 'allow');

    const loopGuardClaude = evaluateStopHook(
      { session_id: 'claude-stop-1', cwd: repo, stop_hook_active: true },
      { homeDir: fakeHome }
    );
    assert.equal(loopGuardClaude.shouldBlock, false);
    assert.deepEqual(loopGuardClaude.response, {});

    const canceledStop = evaluateStopHook(
      { conversationId: 'edit-conv', workspacePaths: [repo], terminationReason: 'USER_CANCELED', continuationActive: false },
      { homeDir: fakeHome }
    );
    assert.equal(canceledStop.shouldBlock, false);

    // 4. 修复 Order.tsx 并启用 requireVerifiedTest 后，未跑 task verify 仍拦截，跑完 verify 后正式放行
    fs.writeFileSync(
      path.join(repo, 'web/src/pages/Order.tsx'),
      "import { request } from '../services/request';\nexport const load = () => request('/api/orders');\n"
    );
    fs.writeFileSync(
      path.join(repo, '.guardrails.json'),
      JSON.stringify({ projectScope: 'frontend', requireVerifiedTest: true })
    );
    const missingVerifyStop = evaluateStopHook(
      { conversationId: 'edit-conv-verify', workspacePaths: [repo], terminationReason: 'NO_TOOL_CALL' },
      { homeDir: fakeHome }
    );
    assert.equal(missingVerifyStop.shouldBlock, true);
    assert.match(missingVerifyStop.response.reason, /真实验收凭据/);

    fs.writeFileSync(path.join(repo, 'order.test.cjs'),
      "require('node:test')('uses service', () => require('node:assert/strict').match(require('node:fs').readFileSync('web/src/pages/Order.tsx', 'utf8'), /services/));");
    assert.equal(recordTaskVerification(repo, { command: 'node --test order.test.cjs' }).ok, true);
    const passStop = evaluateStopHook(
      { conversationId: 'edit-conv-verify', workspacePaths: [repo], terminationReason: 'NO_TOOL_CALL' },
      { homeDir: fakeHome }
    );
    assert.equal(passStop.shouldBlock, false);
    assert.equal(passStop.response.decision, 'allow');
  } finally {
    fs.rmSync(fakeHome, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
