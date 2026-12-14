import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createDshPlugin,
  createOpenCodePlugin,
  createPiExtension,
} from '../core/agent-adapters.mjs';
import { runDoctor, runRepoDoctor } from '../core/doctor.mjs';
import { evaluatePreToolHook, formatPreToolResponse } from '../core/hook-router.mjs';
import { initProject } from '../core/init-project.mjs';
import { installGlobal, uninstallGlobal } from '../core/install-global.mjs';
import { evaluateSessionStartHook, evaluateStopHook } from '../core/session-memory.mjs';
import { lockTaskScope } from '../core/task-scope.mjs';

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function initGitRepo(dir) {
  execFileSync('git', ['init'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'pipe' });
}

test('repo doctor: Cline 和 Cursor 的链接分别从各自的规则文件指向仓库根目录', (t) => {
  const repo = makeTmpDir('aegis-repo-links-');
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  initProject(repo, { adapters: 'cline,cursor' });
  for (const file of ['.clinerules/00-aegis.md', '.cursor/rules/aegis.mdc']) {
    const link = fs.readFileSync(path.join(repo, file), 'utf8').match(/\[AGENTS\.md\]\(([^)]+)\)/);
    assert.equal(path.resolve(repo, path.dirname(file), link[1]), path.join(repo, 'AGENTS.md'));
  }
});

test('repo doctor: 在子目录只读检查 Aegis 规则与经验链接，忽略用户正文和未启用的宿主', (t) => {
  const repo = makeTmpDir('aegis-repo-doctor-');
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  initGitRepo(repo);
  const subdir = path.join(repo, 'src', 'nested');
  fs.mkdirSync(subdir, { recursive: true });
  initProject(repo, { adapters: 'cline,cursor' });
  const cline = '.clinerules/00-aegis.md';
  const card = path.join(repo, cline);
  const custom = '# User rules\r\nKeep this file.\r\n';
  fs.writeFileSync(path.join(repo, '.cursor/rules/aegis.mdc'), custom);
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), custom + '> 项目沉淀经验库：@.aegis/LESSONS.md\r\n');
  fs.mkdirSync(path.join(repo, '.aegis'));
  const lessons = path.join(repo, '.aegis/LESSONS.md');
  fs.writeFileSync(lessons, '# Lessons\n');
  const clean = runRepoDoctor(subdir);
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.diagnostics, []);
  assert.ok(clean.checkedFiles.includes(cline));
  assert.ok(clean.checkedFiles.includes('.aegis/LESSONS.md'));
  assert.ok(clean.checkedFiles.every((file) => !path.isAbsolute(file)));

  fs.unlinkSync(lessons);
  const broken = fs.readFileSync(card, 'utf8').replace('../AGENTS.md', '../../private-value.md');
  fs.writeFileSync(card, broken);
  const result = runRepoDoctor(subdir);
  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map(({ file, line }) => [file, line]), [['AGENTS.md', 3], [cline, 3]]);
  assert.doesNotMatch(JSON.stringify(result), /private-value/);
  assert.equal(fs.readFileSync(card, 'utf8'), broken);
  assert.equal(fs.existsSync(lessons), false);
  assert.equal(fs.readFileSync(path.join(repo, '.cursor/rules/aegis.mdc'), 'utf8'), custom);
});

test('repo doctor: 缺失文件、JSON 格式与禁用正则错误可定位且不回显配置内容', (t) => {
  const repo = makeTmpDir('aegis-repo-config-');
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const missing = runRepoDoctor(repo);
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.diagnostics.map((d) => d.file), ['AGENTS.md', '.guardrails.json']);
  assert.deepEqual(fs.readdirSync(repo), []);
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Custom\n');
  const config = path.join(repo, '.guardrails.json');
  for (const raw of ['{"private-value": ', 'null', '[]', '{"forbidCodePatterns":"private-value"}']) {
    fs.writeFileSync(config, raw);
    const report = runRepoDoctor(repo);
    assert.equal(report.ok, false);
    assert.equal(report.diagnostics[0].file, '.guardrails.json');
    assert.doesNotMatch(JSON.stringify(report), /private-value/);
  }
  fs.writeFileSync(config, JSON.stringify({
    forbidCodePatterns: ['valid', 'private-value['],
    learnedForbidPatterns: [{ pattern: 'private-value(' }],
  }));
  const invalid = runRepoDoctor(repo);
  assert.equal(invalid.diagnostics.length, 2);
  assert.ok(invalid.diagnostics.every((d) => d.ruleId && d.severity === 'error'));
  assert.doesNotMatch(JSON.stringify(invalid), /private-value/);
  fs.writeFileSync(config, '{}');
  assert.equal(runRepoDoctor(repo).ok, true);
});

test('multi-agent A (多方言协议归一化): Gemini CLI / Cline SEARCH-REPLACE / Qwen / Kimi exit2 精准拦截与响应格式', () => {
  const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const cliPath = path.join(pkgRoot, 'bin', 'aegis.mjs');
  const repo = makeTmpDir('aegis-ma-a-');
  const fakeHome = makeTmpDir('aegis-ma-a-home-');
  try {
    initGitRepo(repo);
    fs.mkdirSync(path.join(repo, 'src/domain'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'web/src'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, '.guardrails.json'),
      JSON.stringify({ projectScope: 'fullstack', frozenPaths: ['legacy/'], globalShellPaths: ['web/src/App.tsx'] })
    );
    fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Repo Rules\n- **L1**：`npm test`\n');
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'chore(init): seed repo'], { cwd: repo, stdio: 'pipe' });

    // 1. Gemini CLI BeforeTool (replace & run_shell_command) + AfterAgent Stop 门禁
    const geminiReplace = evaluatePreToolHook(
      {
        hook_event_name: 'BeforeTool',
        tool_name: 'replace',
        tool_input: { file_path: 'legacy/old.go', new_string: 'package legacy' },
        cwd: repo,
      },
      { homeDir: fakeHome }
    );
    assert.equal(geminiReplace.host, 'gemini');
    assert.equal(geminiReplace.decision, 'deny');
    assert.deepEqual(formatPreToolResponse(geminiReplace, 'gemini').decision, 'deny');

    const geminiShellPass = evaluatePreToolHook(
      {
        hook_event_name: 'BeforeTool',
        tool_name: 'run_shell_command',
        tool_input: { command: 'npm test' },
        cwd: repo,
      },
      { homeDir: fakeHome }
    );
    assert.equal(geminiShellPass.host, 'gemini');
    assert.equal(geminiShellPass.decision, 'allow');

    // 创建违规未跟踪文件后，Gemini AfterAgent 返回 decision: 'deny' 逼回自修
    fs.mkdirSync(path.join(repo, 'web/src/pages'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, 'web/src/pages/Bad.tsx'),
      "export const f = () => fetch('/api/bad');\n"
    );
    const geminiAfterAgent = evaluateStopHook(
      { hook_event_name: 'AfterAgent', session_id: 'gem-1', cwd: repo },
      { homeDir: fakeHome }
    );
    assert.equal(geminiAfterAgent.host, 'gemini');
    assert.equal(geminiAfterAgent.shouldBlock, true);
    assert.equal(geminiAfterAgent.response.decision, 'deny');
    fs.rmSync(path.join(repo, 'web/src/pages'), { recursive: true, force: true });

    // 2. Cline preToolUse: replace_in_file 仅扫描 ======= ... >>>>>>> 新增行，删旧密钥不误报，新增越权才拦截
    const clineDeleteOld = evaluatePreToolHook(
      {
        workspaceRoots: [repo],
        preToolUse: {
          toolName: 'replace_in_file',
          parameters: {
            path: 'src/domain/order.ts',
            diff: '<<<<<<< SEARCH\nimport "gorm.io/gorm"\n=======\nexport const clean = true;\n>>>>>>> REPLACE',
          },
        },
      },
      { homeDir: fakeHome }
    );
    assert.equal(clineDeleteOld.host, 'cline');
    assert.equal(clineDeleteOld.decision, 'allow');
    assert.deepEqual(formatPreToolResponse(clineDeleteOld, 'cline'), { cancel: false });

    const clineAddLeak = evaluatePreToolHook(
      {
        workspaceRoots: [repo],
        preToolUse: {
          toolName: 'replace_in_file',
          parameters: {
            path: 'src/domain/order.ts',
            diff: '<<<<<<< SEARCH\nexport const clean = true;\n=======\nimport { db } from "gorm.io/gorm";\n>>>>>>> REPLACE',
          },
        },
      },
      { homeDir: fakeHome }
    );
    assert.equal(clineAddLeak.decision, 'deny');
    const clineDenyOut = formatPreToolResponse(clineAddLeak, 'cline');
    assert.equal(clineDenyOut.cancel, true);
    assert.match(clineDenyOut.errorMessage, /整洁架构依赖倒置/);

    const clineShellWarn = evaluatePreToolHook(
      {
        workspaceRoots: [repo],
        preToolUse: {
          toolName: 'write_to_file',
          parameters: { path: 'web/src/App.tsx', content: 'export const App = () => null;' },
        },
      },
      { homeDir: fakeHome }
    );
    const clineWarnOut = formatPreToolResponse(clineShellWarn, 'cline');
    assert.equal(clineWarnOut.cancel, false);
    assert.match(clineWarnOut.contextModification, /全局壳文件保护/);

    const clineStart = evaluateSessionStartHook(
      { taskStart: { taskId: 'cline-t1' }, workspaceRoots: [repo] },
      { homeDir: fakeHome }
    );
    assert.equal(clineStart.host, 'cline');
    assert.equal(clineStart.response.cancel, false);
    assert.match(clineStart.response.contextModification, /npm test/);

    // 3. Kimi Code CLI --host exit2：拦截返回 exit code 2 + 脱敏 stderr，放行返回 exit code 0
    const badToken = ['ghp', 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R8'].join('_');
    const kimiBlock = spawnSync(
      'node',
      [cliPath, 'hook', 'pre-tool-use', '--host', 'exit2', '--cwd', repo, '--home', fakeHome],
      {
        input: JSON.stringify({
          tool_name: 'Write',
          tool_input: { file_path: 'src/ok.ts', content: `export const k = "${badToken}";\n` },
        }),
        encoding: 'utf8',
      }
    );
    assert.equal(kimiBlock.status, 2);
    assert.equal(kimiBlock.stdout.trim(), '');
    assert.equal(kimiBlock.stderr.includes(badToken), false, 'Kimi exit2 stderr must redact secrets');
    assert.match(kimiBlock.stderr, /\*{4}\[REDACTED\]/);

    const kimiAllow = spawnSync(
      'node',
      [cliPath, 'hook', 'pre-tool-use', '--host', 'exit2', '--cwd', repo, '--home', fakeHome],
      {
        input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'npm test' } }),
        encoding: 'utf8',
      }
    );
    assert.equal(kimiAllow.status, 0);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('multi-agent B (进程内 <0.5ms 原生扩展): Pi Agent / DeepSeek Harness (DSH) / OpenCode 直连内核拦截', async () => {
  const repo = makeTmpDir('aegis-ma-b-');
  const fakeHome = makeTmpDir('aegis-ma-b-home-');
  try {
    initGitRepo(repo);
    fs.mkdirSync(path.join(repo, 'src/allowed'), { recursive: true });
    fs.mkdirSync(path.join(repo, 'src/other'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.guardrails.json'), JSON.stringify({ projectScope: 'backend', frozenPaths: ['legacy/'] }));
    execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'chore(init): seed repo'], { cwd: repo, stdio: 'pipe' });
    lockTaskScope(repo, { name: 'pi-slice', allow: 'src/allowed' });

    // 1. Pi Agent Extension API 完整生命周期
    const piHandlers = new Map();
    const notifications = [];
    const fakePi = {
      on(eventName, fn) {
        piHandlers.set(eventName, fn);
      },
    };
    const fakePiCtx = {
      cwd: repo,
      sessionId: 'pi-sess-1',
      ui: {
        notify(msg) {
          notifications.push(msg);
        },
        async confirm() {
          return false;
        },
      },
    };
    createPiExtension({ homeDir: fakeHome })(fakePi);

    await piHandlers.get('session_start')({}, fakePiCtx);
    const beforeOut = await piHandlers.get('before_agent_start')(
      { systemPrompt: 'Base', prompt: 'Implement task' },
      fakePiCtx
    );
    assert.match(beforeOut.systemPromptAppend, /pi-slice/);
    assert.match(beforeOut.systemPrompt, /src\/allowed/);

    const piBlockWrite = await piHandlers.get('tool_call')(
      { toolName: 'write', input: { path: 'src/other/bad.ts', content: 'export const x = 1;' } },
      fakePiCtx
    );
    assert.equal(piBlockWrite.block, true);
    assert.match(piBlockWrite.reason, /allowed_paths/);

    const piAllowWrite = await piHandlers.get('tool_call')(
      { toolName: 'edit', input: { path: 'src/allowed/good.ts', newText: 'export const ok = 1;' } },
      fakePiCtx
    );
    assert.equal(piAllowWrite, undefined);

    fs.writeFileSync(path.join(repo, 'src/other/sneaky.ts'), 'export const s = 1;\n');
    const piEnd = await piHandlers.get('agent_end')({}, fakePiCtx);
    assert.equal(piEnd.shouldBlock, true);
    assert.equal(notifications.length, 1);
    fs.rmSync(path.join(repo, 'src/other/sneaky.ts'));

    // 2. DeepSeek Harness (DSH) Cordis 插件管道 (ctx.on('tools/pre-execute'))
    let dshHandler = null;
    const dshPlugin = createDshPlugin({ cwd: repo, homeDir: fakeHome });
    assert.equal(dshPlugin.name, 'aegis-guard');
    dshPlugin.apply({
      on(ev, fn) {
        if (ev === 'tools/pre-execute') dshHandler = fn;
      },
    });
    const dshDenied = await dshHandler(
      { toolName: 'bash', args: { command: 'git commit --no-verify -m x' }, cwd: repo },
      async () => ({ kind: 'allow' })
    );
    assert.equal(dshDenied.kind, 'deny');
    assert.match(dshDenied.reason, /--no-verify/);

    const dshAllowed = await dshHandler(
      { toolName: 'write', args: { path: 'src/allowed/dsh.ts', content: 'export const ok = 2;' }, cwd: repo },
      async () => ({ kind: 'allow', passedNext: true })
    );
    assert.equal(dshAllowed.kind, 'allow');
    assert.equal(dshAllowed.passedNext, true);

    // 3. OpenCode Plugin (tool.execute.before + session.*)
    const ocFactory = createOpenCodePlugin({ cwd: repo, homeDir: fakeHome });
    const ocHooks = await ocFactory({ directory: repo });
    await assert.rejects(
      () =>
        ocHooks['tool.execute.before'](
          { tool: 'edit' },
          { args: { path: 'legacy/x.ts', content: 'x' } }
        ),
      /路径冻结锁/
    );
    await ocHooks['tool.execute.before'](
      { tool: 'write' },
      { args: { path: 'src/allowed/oc.ts', content: 'export const ok = 3;' } }
    );
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('code-auditor: 只装 Codex 或重装 Claude / CodeBuddy 均保留已有同名文件', (t) => {
  const homeDir = makeTmpDir('aegis-existing-auditors-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const template = fs.readFileSync(new URL('../templates/code-auditor.md', import.meta.url), 'utf8');
  const originals = [
    [path.join(homeDir, '.claude', 'agents', 'code-auditor.md'), '# My own agent\n'],
    // 旧版本未记录归属，内容与模板相同也不能直接接管。
    [path.join(homeDir, '.codebuddy', 'agents', 'code-auditor.md'), template],
  ];
  for (const [file, content] of originals) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  for (const targets of ['codex', 'claude,codebuddy']) {
    const install = installGlobal({ homeDir, targets });
    for (const [file, content] of originals) {
      assert.equal(fs.readFileSync(file, 'utf8'), content);
      if (targets !== 'codex') {
        assert.ok(install.logs.some((line) => line.includes('preserved') && line.includes(file)));
      }
    }
    uninstallGlobal({ homeDir });
    for (const [file, content] of originals) assert.equal(fs.readFileSync(file, 'utf8'), content);
  }
});

test('code-auditor: 重装、预览及卸载区分托管文件和安装后手动修改的文件', (t) => {
  const homeDir = makeTmpDir('aegis-managed-auditors-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const claude = path.join(homeDir, '.claude', 'agents', 'code-auditor.md');
  const buddy = path.join(homeDir, '.codebuddy', 'agents', 'code-auditor.md');
  const options = { homeDir, targets: 'claude,codebuddy' };
  installGlobal({ ...options, dryRun: true });
  assert.deepEqual(fs.readdirSync(homeDir), []);
  installGlobal(options);
  const original = fs.readFileSync(claude, 'utf8');
  assert.equal(fs.readFileSync(buddy, 'utf8'), original);
  fs.writeFileSync(buddy, '# Customized\n');
  const preview = uninstallGlobal({ homeDir, dryRun: true });
  assert.ok(preview.logs.includes(`removed: ${claude}`));
  assert.ok(preview.logs.some((line) => line.includes('preserved') && line.includes(buddy)));
  assert.equal(fs.readFileSync(claude, 'utf8'), original);
  installGlobal(options);
  assert.equal(fs.readFileSync(buddy, 'utf8'), '# Customized\n');
  uninstallGlobal({ homeDir });
  assert.equal(fs.existsSync(claude), false);
  assert.equal(fs.readFileSync(buddy, 'utf8'), '# Customized\n');

  // 卸载后用户新建文件，即使内容相同也不能再按旧记录删除。
  fs.writeFileSync(claude, original);
  uninstallGlobal({ homeDir });
  assert.equal(fs.readFileSync(claude, 'utf8'), original);
});

test('install-global: 保留已有命令、插件目录中的用户文件和手动修改的扩展', (t) => {
  const homeDir = makeTmpDir('aegis-owned-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const plugin = path.join(homeDir, '.gemini/config/plugins/aegis');
  const userFiles = [
    path.join(homeDir, '.local/bin/aegis'),
    path.join(homeDir, '.local/bin/aegis.cmd'),
    path.join(plugin, 'rules/AGENTS.md'),
    path.join(plugin, 'notes.md'),
    path.join(homeDir, '.config/opencode/plugins/aegis.mjs'),
  ];
  for (const file of userFiles) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'user content\n');
  }
  const assertIntact = () => {
    for (const file of userFiles) assert.equal(fs.readFileSync(file, 'utf8'), 'user content\n', file);
  };
  installGlobal({ homeDir, targets: 'codex' });
  uninstallGlobal({ homeDir });
  assertIntact();

  const options = { homeDir, targets: 'antigravity,pi,opencode' };
  installGlobal(options);
  assertIntact();
  const extension = path.join(homeDir, '.pi/agent/extensions/aegis.mjs');
  fs.appendFileSync(extension, '// keep this edit\n');
  const agent = path.join(plugin, 'agents/code-auditor.md');
  fs.writeFileSync(agent, 'customized');
  installGlobal(options);
  uninstallGlobal({ homeDir });
  assertIntact();
  assert.match(fs.readFileSync(extension, 'utf8'), /keep this edit/);
  assert.equal(fs.readFileSync(agent, 'utf8'), 'customized');
  assert.equal(fs.existsSync(path.join(plugin, 'hooks.json')), false);
});

test('uninstall-global: 保留同组的用户 Hook 和无关宿主的配置格式', (t) => {
  const homeDir = makeTmpDir('aegis-mixed-hooks-');
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const other = path.join(homeDir, '.claude');
  fs.mkdirSync(other);
  const settings = '{"hooks":{"Stop":[{"hooks":[{"command":"manual"}]}]}}';
  fs.writeFileSync(path.join(other, 'settings.json'), settings);
  fs.writeFileSync(path.join(other, 'CLAUDE.md'), 'original');
  installGlobal({ homeDir, targets: 'codex' });
  const file = path.join(homeDir, '.codex/hooks.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  const manual = { type: 'command', command: 'my-review' };
  config.hooks.Stop[0].hooks.push(manual);
  fs.writeFileSync(file, JSON.stringify(config));
  uninstallGlobal({ homeDir });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).hooks.Stop[0].hooks, [manual]);
  assert.equal(fs.readFileSync(path.join(other, 'settings.json'), 'utf8'), settings);
  assert.equal(fs.readFileSync(path.join(other, 'CLAUDE.md'), 'utf8'), 'original');
});

test('multi-agent C (零垃圾目录智能挂载 & 国内/外多 IDE 薄指针 + Aider 防跳钩子)', async () => {
  const cleanHome = makeTmpDir('aegis-ma-c-clean-');
  const populatedHome = makeTmpDir('aegis-ma-c-pop-');
  const repo = makeTmpDir('aegis-ma-c-repo-');
  try {
    // 1. 干净假 HOME 跑 auto 模式绝不乱建未安装 Agent 目录
    installGlobal({ homeDir: cleanHome });
    for (const absent of ['.qwen', '.codebuddy', '.iflow', '.kimi-code', '.pi', '.deepseek-harness', '.config/opencode']) {
      assert.equal(fs.existsSync(path.join(cleanHome, absent)), false, `Must not create unused ${absent}`);
    }
    assert.equal(fs.existsSync(path.join(cleanHome, '.gemini', 'settings.json')), false);
    assert.equal(fs.existsSync(path.join(cleanHome, '.aegis', 'adapters', 'dsh-aegis.mjs')), true);

    // 2. 预装全生态目录的假 HOME 自动嗅探挂载 + 生成的 ESM 桥可真实 import + doctor 全识别 + 干净卸载
    for (const dir of ['.qwen', '.codebuddy', '.iflow', '.kimi-code', '.pi/agent', '.config/opencode', '.deepseek-harness']) {
      fs.mkdirSync(path.join(populatedHome, dir), { recursive: true });
    }
    fs.mkdirSync(path.join(populatedHome, '.gemini'), { recursive: true });
    fs.writeFileSync(path.join(populatedHome, '.gemini', 'settings.json'), JSON.stringify({ theme: 'dark' }));
    fs.writeFileSync(path.join(populatedHome, '.kimi-code', 'config.toml'), 'model = "kimi-k2"\n');

    installGlobal({ homeDir: populatedHome });

    assert.equal(fs.readFileSync(path.join(populatedHome, '.qwen', 'settings.json'), 'utf8').includes('aegis.mjs'), true);
    assert.equal(fs.readFileSync(path.join(populatedHome, '.codebuddy', 'settings.json'), 'utf8').includes('aegis.mjs'), true);
    assert.equal(fs.existsSync(path.join(populatedHome, '.codebuddy', 'agents', 'code-auditor.md')), true);
    assert.equal(fs.readFileSync(path.join(populatedHome, '.iflow', 'settings.json'), 'utf8').includes('aegis.mjs'), true);
    assert.equal(fs.readFileSync(path.join(populatedHome, '.gemini', 'settings.json'), 'utf8').includes('AfterAgent'), true);
    assert.match(fs.readFileSync(path.join(populatedHome, '.kimi-code', 'config.toml'), 'utf8'), /--host exit2/);

    // 动态 import 生成的 Pi / OpenCode / DSH 全局桥文件
    const piMod = await import(pathToFileURL(path.join(populatedHome, '.pi', 'agent', 'extensions', 'aegis.mjs')).href);
    assert.equal(typeof piMod.default, 'function');
    const dshMod = await import(pathToFileURL(path.join(populatedHome, '.deepseek-harness', 'plugins', 'aegis.mjs')).href);
    assert.equal(dshMod.name, 'aegis-guard');
    assert.equal(typeof dshMod.apply, 'function');
    const ocMod = await import(pathToFileURL(path.join(populatedHome, '.config', 'opencode', 'plugins', 'aegis.mjs')).href);
    assert.equal(typeof ocMod.default, 'function');

    const doc = runDoctor({ homeDir: populatedHome });
    for (const key of ['geminiCli', 'qwenCode', 'codeBuddy', 'iflowCli', 'kimiCli', 'piAgent', 'openCode', 'deepseekHarness']) {
      assert.equal(doc.ecosystemMounts[key].detected, true, `${key} should be detected`);
      assert.equal(doc.ecosystemMounts[key].mounted, true, `${key} should be mounted`);
    }

    uninstallGlobal({ homeDir: populatedHome });
    assert.equal(fs.existsSync(path.join(populatedHome, '.codebuddy', 'agents', 'code-auditor.md')), false);
    assert.equal(fs.existsSync(path.join(populatedHome, '.pi', 'agent', 'extensions', 'aegis.mjs')), false);
    assert.equal(fs.existsSync(path.join(populatedHome, '.config', 'opencode', 'plugins', 'aegis.mjs')), false);
    assert.equal(fs.existsSync(path.join(populatedHome, '.deepseek-harness', 'plugins', 'aegis.mjs')), false);
    assert.equal(fs.readFileSync(path.join(populatedHome, '.kimi-code', 'config.toml'), 'utf8').trim(), 'model = "kimi-k2"');
    assert.equal(JSON.parse(fs.readFileSync(path.join(populatedHome, '.gemini', 'settings.json'), 'utf8')).hooks.BeforeTool.length, 0);

    // 3. 仓库按需 adapters（Trae / Qoder / 灵码 / CodeBuddy / Comate / Cursor / Cline / Roo / Aider / Pi / OpenCode）零个人路径泄漏
    initGitRepo(repo);
    fs.writeFileSync(path.join(repo, 'go.mod'), 'module example.com/demo\n\ngo 1.24\n');
    const initRes = initProject(repo, { adapters: 'all' });
    assert.equal(initRes.adapters.length, 11);
    assert.deepEqual(runRepoDoctor(repo).diagnostics, []);
    for (const rel of [
      '.trae/rules/aegis.md',
      '.qoder/rules/aegis.md',
      '.lingma/rules/aegis.md',
      '.codebuddy/rules/aegis.md',
      '.comate/rules/aegis.mdr',
      '.cursor/rules/aegis.mdc',
      '.roo/rules/aegis.md',
      '.clinerules/00-aegis.md',
      '.clinerules/hooks/PreToolUse',
      '.clinerules/hooks/TaskStart',
      '.aider.conf.yml',
      '.pi/extensions/aegis.mjs',
      '.opencode/plugins/aegis.mjs',
    ]) {
      const abs = path.join(repo, rel);
      assert.equal(fs.existsSync(abs), true, `Expected ${rel}`);
      assert.equal(fs.readFileSync(abs, 'utf8').includes(os.homedir()), false, `${rel} must not leak homedir`);
    }
    const aiderCfg = fs.readFileSync(path.join(repo, '.aider.conf.yml'), 'utf8');
    assert.match(aiderCfg, /git-commit-verify:\s*true/);
    assert.match(aiderCfg, /read:\n\s+- AGENTS\.md/);
  } finally {
    fs.rmSync(cleanHome, { recursive: true, force: true });
    fs.rmSync(populatedHome, { recursive: true, force: true });
    fs.rmSync(repo, { recursive: true, force: true });
  }
});
