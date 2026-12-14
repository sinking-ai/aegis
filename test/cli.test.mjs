import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildReviewPacket, computeDiffHash, learnRule, listUntrackedFiles } from '../index.mjs';

const cli = fileURLToPath(new URL('../bin/aegis.mjs', import.meta.url));

function fixture(t, { initialCommit = true } = {}) {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-cli-'));
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const cwd = path.join(homeDir, 'repo');
  fs.mkdirSync(cwd);
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' }).toString().trim();
  git('init');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test User');
  if (initialCommit) git('commit', '--allow-empty', '-m', 'initial');
  const run = (...args) => spawnSync(process.execPath, [cli, ...args, '--home', homeDir], { cwd, encoding: 'utf8' });
  const check = (...args) => run('check', '--no-external', ...args);
  return { cwd, homeDir, git, run, check };
}

test('release: CLI、独立运行时、插件清单和 Git 钩子与 npm 包信息一致', (t) => {
  const { cwd, homeDir, run } = fixture(t);
  const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  const pkg = json(new URL('../package.json', import.meta.url));
  assert.equal(json(new URL('../plugin.json', import.meta.url)).version, pkg.version);
  assert.equal(run('--version').stdout.trim(), pkg.version);
  assert.equal(run('install-global', '--targets', 'antigravity').status, 0);
  const installed = path.join(homeDir, '.aegis', 'bin', 'aegis.mjs');
  assert.equal(execFileSync(process.execPath, [installed, '-v'], { cwd, encoding: 'utf8' }).trim(), pkg.version);
  const plugin = path.join(homeDir, '.gemini', 'config', 'plugins', 'aegis', 'plugin.json');
  assert.equal(json(plugin).version, pkg.version);
  assert.equal(run('init').status, 0);
  const hook = fs.readFileSync(path.join(cwd, '.githooks', 'pre-commit'), 'utf8');
  assert.ok(hook.includes('npm i -g ' + pkg.name + ' '));
});

test('check: 首次提交前 --all 同时覆盖未跟踪和已暂存后继续编辑的文件', (t) => {
  const { cwd, git, check } = fixture(t, { initialCommit: false });
  fs.writeFileSync(path.join(cwd, 'a.ts'), 'export const value = 1;\n');
  git('add', 'a.ts');
  fs.writeFileSync(path.join(cwd, 'a.ts'), 'debugger;\n');
  fs.writeFileSync(path.join(cwd, '订单.ts'), 'debugger;\n');
  assert.equal(readJson(check('--staged', '--json'), 0).summary.errors, 0);
  const all = readJson(check('--all', '--json'), 1);
  assert.deepEqual(all.diagnostics.map((d) => d.file).sort(), ['a.ts', '订单.ts']);

  const beforeEdit = computeDiffHash(cwd, { staged: false });
  fs.writeFileSync(path.join(cwd, 'a.ts'), 'debugger;\n// edited again\n');
  assert.notEqual(computeDiffHash(cwd, { staged: false }), beforeEdit);
  assert.match(buildReviewPacket(cwd), /a\.ts\s+\|\s+2\b/);
});

test('task verify: 工作区测试通过不能证明部分暂存的另一版代码通过', (t) => {
  const { cwd, git, run, check } = fixture(t);
  const source = path.join(cwd, 'sum.cjs');
  fs.writeFileSync(path.join(cwd, 'test.cjs'), "require('node:test')('sum', () => require('node:assert/strict').equal(require('./sum.cjs')(2, 3), 5));\n");
  fs.writeFileSync(source, 'module.exports = (a, b) => 0;\n');
  git('add', '.');
  git('commit', '-m', 'initial sum');
  fs.writeFileSync(source, 'module.exports = (a, b) => a - b;\n');
  git('add', 'sum.cjs');
  fs.writeFileSync(source, 'module.exports = (a, b) => a + b;\n');

  const strict = run('task', 'verify', '--staged', '--cmd', 'node --test test.cjs');
  assert.equal(strict.status, 1);
  assert.match(strict.stderr, /暂存区与工作区/);
  const result = run('task', 'verify', '--cmd', 'node --test test.cjs');
  assert.equal(result.status, 0, result.stderr);
  assert.match(git('show', ':sum.cjs'), /a - b/);
  assert.equal(check('--all', '--require-test').status, 0);
  const rejected = check('--staged', '--require-test');
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /实测|验收凭据/);
  assert.equal(run('review', '--stamp', '--staged', '--require-test').status, 1);

  git('add', 'sum.cjs');
  assert.equal(check('--staged', '--require-test').status, 0);
  assert.equal(run('review', '--stamp', '--staged', '--require-test').status, 0);
  assert.equal(run('task', 'verify', '--staged', '--cmd', 'node --test test.cjs').status, 0);
});

test('task verify: 首次提交前先测后暂存，新文件内容及未跟踪依赖都计入验证', (t) => {
  const { cwd, git, run, check } = fixture(t, { initialCommit: false });
  git('config', 'diff.mnemonicPrefix', 'true');
  fs.writeFileSync(path.join(cwd, '测试.cjs'), "require('node:test')('value', () => require('node:assert/strict').equal(require('./value.cjs'), 1));\n");
  fs.writeFileSync(path.join(cwd, 'value.cjs'), 'module.exports = 1;\n');
  const result = run('task', 'verify', '--cmd', 'node --test 测试.cjs');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git('ls-files'), '');
  git('add', '测试.cjs');
  assert.equal(check('--staged', '--require-test').status, 1);
  git('add', 'value.cjs');
  assert.equal(check('--staged', '--require-test').status, 0);
  fs.writeFileSync(path.join(cwd, 'value.cjs'), 'module.exports = 2;\n');
  assert.equal(check('--all', '--require-test').status, 1);
  git('add', 'value.cjs');
  assert.equal(check('--staged', '--require-test').status, 1);
});

function writeFileTest(cwd) {
  fs.writeFileSync(path.join(cwd, 'file.test.cjs'),
    "require('node:test')('nonempty', () => require('node:assert').ok(require('node:fs').statSync('file.txt').size));");
}

test('task verify: 测试期间改写代码时不签发凭据，也不沿用旧凭据', (t) => {
  const { cwd, git, run } = fixture(t);
  fs.writeFileSync(path.join(cwd, 'change.cjs'), "require('node:fs').appendFileSync('file.txt', 'changed');\n");
  fs.writeFileSync(path.join(cwd, 'file.txt'), 'original');
  writeFileTest(cwd);
  git('add', '.');
  assert.equal(run('task', 'verify', '--cmd', 'node --test file.test.cjs').status, 0);
  const proof = path.join(cwd, '.git', '.aegis-verify.json');
  assert.equal(fs.existsSync(proof), true);
  const changed = run('task', 'verify', '--cmd', 'node --test change.cjs');
  assert.equal(changed.status, 1);
  assert.match(changed.stderr, /变动|变化|修改/);
  assert.equal(fs.existsSync(proof), false);
});

test('task verify: 旧版凭据无法证明暂存内容经过测试，须重新验证', (t) => {
  const { cwd, git, run, check } = fixture(t);
  fs.writeFileSync(path.join(cwd, 'file.txt'), 'staged');
  writeFileTest(cwd);
  git('add', '.');
  const stagedHash = computeDiffHash(cwd, { staged: true });
  const proof = { version: 1, command: 'node --version', exitCode: 0, stagedHash };
  fs.writeFileSync(path.join(cwd, '.git', '.aegis-verify.json'), JSON.stringify(proof));
  assert.equal(check('--staged', '--require-test').status, 1);
  assert.equal(run('task', 'verify', '--cmd', 'node --test file.test.cjs').status, 0);
  assert.equal(check('--staged', '--require-test').status, 0);
});

test('baseline: 中文路径的历史问题在文本、JSON、GitHub 标注中均按基线豁免', (t) => {
  const { cwd, git, run, check } = fixture(t);
  fs.mkdirSync(path.join(cwd, 'domain'));
  fs.writeFileSync(path.join(cwd, 'domain/订单.ts'), "import axios from 'axios';\n");
  git('config', 'core.quotePath', 'true');
  git('add', 'domain');
  const before = readJson(check('--json'), 1);
  assert.equal(before.diagnostics[0].ruleId, 'architecture.boundary');
  assert.equal(run('baseline', '--save').status, 0);
  assert.deepEqual(readJson(check('--json'), 0).diagnostics, []);
  assert.equal(check().status, 0);
  const gh = check('--format', 'github');
  assert.equal(gh.status, 0);
  assert.doesNotMatch(gh.stdout, /::error/);
});

function readJson(result, status) {
  assert.equal(result.status, status, result.stderr + result.stdout);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

test('check: JSON 和 GitHub 标注准确定位中文未跟踪文件，不输出源代码', (t) => {
  const { cwd, check, git } = fixture(t);
  git('config', 'core.quotePath', 'true');
  const name = '新页面,100%.ts';
  const secret = ['ghp', 'Z'.repeat(36)].join('_');
  fs.writeFileSync(path.join(cwd, name), `// demo\nconst myData: any = 1;\nconst token = "${secret}";\n`);
  assert.deepEqual(listUntrackedFiles(cwd), [name]);
  const json = check('--all', '--json');
  const report = readJson(json, 1);
  assert.equal(report.mode, 'all');
  assert.equal(report.ok, false);
  assert.deepEqual(report.summary, { files: 1, errors: 2, warnings: 0 });
  assert.deepEqual(report.changedFiles, [name]);
  assert.deepEqual(report.diagnostics.map((d) => [d.ruleId, d.file, d.line]), [
    ['frontend.explicit-any', name, 2], ['secret.detected', name, 3],
  ]);
  const annotations = check('--all', '--format', 'github');
  assert.equal(annotations.status, 1);
  assert.equal(annotations.stderr, '');
  assert.match(annotations.stdout, /::error file=新页面%2C100%25\.ts,line=2,title=frontend\.explicit-any::/);
  for (const res of [json, annotations]) {
    assert.equal(res.stdout.includes(secret), false);
    assert.equal(res.stdout.includes('myData'), false);
  }
  assert.match(check('--all').stderr, /新页面,100%\.ts:2/);
});

test('check: 重命名后以目标文件名定位暂存内容，正确处理 Git 路径转义', (t) => {
  const { cwd, git, check } = fixture(t);
  const original = 'old.ts';
  const name = process.platform === 'win32' ? '订单 详情.ts' : '订单\t"明细"\n详情.ts';
  const source = 'export const value = 1;\nexport const count = 2;\n';
  fs.writeFileSync(path.join(cwd, original), source);
  git('add', original);
  git('commit', '-m', 'add original');
  git('mv', original, name);
  fs.appendFileSync(path.join(cwd, name), 'debugger;\n');
  git('add', name);
  const report = readJson(check('--json'), 1);
  assert.deepEqual(report.changedFiles, [name]);
  assert.deepEqual(report.diagnostics.map((d) => [d.file, d.line, d.ruleId]), [[name, 3, 'code.debugger']]);
  const annotations = check('--format', 'github');
  assert.equal(annotations.status, 1);
  assert.equal(annotations.stdout.trim().split('\n').length, 2);
  assert.ok(annotations.stdout.includes('file=' + name.replace('\n', '%0A') + ',line=3'));
});

test('check: JSON 覆盖空变更、严格告警、提交范围、错误参数与配置解析失败', (t) => {
  const { cwd, git, check } = fixture(t);
  const empty = readJson(check('--format=json'), 0);
  assert.equal(empty.mode, 'staged');
  assert.deepEqual(empty.diagnostics, []);
  assert.equal(empty.summary.files, 0);
  const from = git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(cwd, 'package.json'), '{\n  "dependencies": {\n    "demo": "^1.2.3"\n  }\n}\n');
  git('add', 'package.json');
  assert.equal(readJson(check('--json'), 0).summary.warnings, 1);
  assert.equal(readJson(check('--json', '--strict-warnings'), 1).ok, false);
  git('commit', '-m', 'test dependency warning');
  const range = readJson(check('--base', from, '--json'), 0);
  assert.equal(range.mode, 'base');
  assert.deepEqual(range.range, { from, to: git('rev-parse', 'HEAD') });
  assert.equal(range.diagnostics[0].line, 3);
  assert.equal(readJson(check('--base', 'HEAD', '--all', '--json'), 2).ok, false);
  assert.equal(readJson(check('--base', 'bad-ref', '--json'), 1).ok, false);
  assert.equal(check('--format', 'bad').status, 2);
  fs.writeFileSync(path.join(cwd, '.guardrails.json'), 'privateText');
  const invalid = readJson(check('--json'), 1);
  assert.equal(invalid.ok, false);
  assert.equal(JSON.stringify(invalid).includes('privateText'), false);
  const text = check();
  assert.equal(text.status, 1);
  assert.doesNotMatch(text.stderr, /privateText/);
  assert.match(text.stderr, /aegis doctor --repo/);
});

test('check: 沉淀规则命中时，CI 只提示用安全的经验 ID 查看详情', (t) => {
  const { cwd, homeDir, check } = fixture(t);
  const { rule } = learnRule({ cwd, homeDir, title: '私有规则标题', forbidPattern: 'legacyMethod' });
  fs.writeFileSync(path.join(cwd, 'app.ts'), 'legacyMethod();\n');
  const report = readJson(check('--all', '--json'), 1);
  const diagnostic = report.diagnostics.find((d) => d.ruleId === 'code.learned-pattern');
  assert.ok(diagnostic.message.includes('aegis learn show ' + rule.id));
  const github = check('--all', '--format', 'github');
  assert.ok(github.stdout.includes('aegis learn show ' + rule.id));
  assert.doesNotMatch(github.stdout, /私有规则标题|legacyMethod/);
});

test('learn show: 按 ID 查看单条脱敏经验，可选项目或全局，未找到时非零退出', (t) => {
  const { cwd, homeDir, run } = fixture(t);
  const secret = ['ghp', 'Q'.repeat(36)].join('_');
  const options = { cwd, homeDir, lesson: `检查配置 ${secret}`, tags: 'config', paths: 'web' };
  const { rule } = learnRule({ ...options, title: '项目配置', target: 'project' });
  learnRule({ ...options, title: '全局配置', target: 'global' });
  const show = (...args) => run('learn', 'show', rule.id, ...args);
  const result = readJson(show('--json'), 0);
  assert.equal(result.title, '项目配置');
  assert.equal(result.scope, 'project');
  assert.equal(JSON.stringify(result).includes(secret), false);
  assert.equal(readJson(show('--global', '--json'), 0).title, '全局配置');
  const human = show('--project');
  assert.match(human.stdout, /检查配置.*REDACTED/);
  assert.equal(human.stdout.includes(secret), false);
  assert.equal(show('--project', '--global').status, 2);
  assert.equal(run('learn', 'show').status, 2);
  assert.equal(readJson(run('learn', 'show', 'L-unknown', '--json'), 1).ok, false);
});

test('doctor --repo: 只读检查仓库指针，失败可供 CI 识别', (t) => {
  const { cwd, run } = fixture(t);
  assert.equal(run('init', '--adapters', 'cline,cursor').status, 0);
  const valid = readJson(run('doctor', '--repo', '--json'), 0);
  assert.equal(valid.ok, true);
  assert.equal(valid.homeDir, undefined);
  const file = '.clinerules/00-aegis.md';
  const abs = path.join(cwd, file);
  const broken = fs.readFileSync(abs, 'utf8').replace('](../AGENTS.md)', '](../../AGENTS.md)');
  fs.writeFileSync(abs, broken);
  const drift = readJson(run('doctor', '--repo', '--json'), 1);
  assert.ok(drift.diagnostics.some((d) => d.file === file));
  assert.equal(fs.readFileSync(abs, 'utf8'), broken);
});
