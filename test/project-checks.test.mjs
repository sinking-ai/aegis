import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluatePreToolHook, runGuardrailsCheck } from '../index.mjs';

const cli = fileURLToPath(new URL('../bin/aegis.mjs', import.meta.url));
function fixture(t, config = {}) {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-checks-'));
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const cwd = path.join(homeDir, 'repo');
  fs.mkdirSync(cwd);
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim();
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text);
  };
  const commit = () => { git('add', '.'); git('commit', '-qm', 'sample'); };
  const check = (mode = {}) => runGuardrailsCheck(cwd, { homeDir, runExternalCli: false, ...mode });
  const run = (...args) => spawnSync(process.execPath, [cli, '--home', homeDir, ...args], { cwd, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Tests');
  write('.guardrails.json', JSON.stringify(config));
  return { cwd, homeDir, git, write, commit, check, run };
}

test('data: 保护嵌套设置和原有数据文件，区分暂存区、工作区与提交范围', (t) => {
  const { cwd, git, write, commit, check } = fixture(t);
  const original = '{"ui":{"privateLabel":false,"count":0}}';
  write('config/app.json', original);
  write('data/important.txt', 'existing');
  commit();
  write('config/app.json', '{"ui":{"count":1}}');
  git('mv', 'data/important.txt', 'other.txt');
  git('add', 'config/app.json');
  write('config/app.json', original);
  write('.guardrails.json', '{"protectedDataPaths":[]}');
  const staged = check();
  write('.guardrails.json', '{}');
  assert.deepEqual(staged.diagnostics.map(d => d.ruleId).sort(), ['data.json-loss', 'data.removed']);
  assert.doesNotMatch(JSON.stringify(staged), /privateLabel/);
  assert.deepEqual(check({ staged: false }).diagnostics.map(d => d.ruleId), ['data.removed']);
  git('commit', '-qm', 'move');
  git('restore', 'config/app.json');
  assert.equal(check({ base: 'HEAD~1' }).errors.length, 2);
  write('config/app.json', '{"ui":{"count":2,"extra":true}}');
  write('config/new.json', '{}');
  assert.equal(check({ staged: false }).ok, true);
  assert.equal(fs.existsSync(path.join(cwd, 'other.txt')), true);
});

test('data: 自定义目录的清空、删除、原有 JSON 损坏与合法更新', (t) => {
  const { write, commit, check, git } = fixture(t, { protectedDataPaths: ['state/'] });
  write('state/notes.txt', 'manual');
  write('state/log.json', '{"bad":,}');
  write('state/old.txt', 'entry');
  write('state/list.json', '{"users":[1,2]}');
  commit();
  write('state/notes.txt', '  ');
  write('state/log.json', '{}');
  write('state/list.json', '{"users":[]}');
  git('rm', 'state/old.txt');
  const result = check({ staged: false });
  assert.deepEqual(result.diagnostics.map(d => d.ruleId).sort(),
    ['data.emptied', 'data.invalid-json', 'data.json-loss', 'data.removed']);
});

test('data: 写前拦截有损整文件覆盖与删除，保留增量编辑和新文件创建', (t) => {
  const { cwd, homeDir, write } = fixture(t);
  const hook = (name, args) => evaluatePreToolHook({ tool_name: name, tool_input: args, cwd }, { cwd, homeDir });
  write('settings.json', '{"theme":"light","nested":{"key":"value"}}');
  write('config/project.yaml', 'owner: alice');
  assert.equal(hook('write_file', { path: 'config/project.yaml', content: 'owner: bob' }).decision, 'force_ask');
  assert.equal(hook('write_file', { path: 'config/project.yaml', content: 'owner: alice' }).decision, 'allow');
  assert.equal(hook('write_file', { path: 'settings.json', content: '{}' }).decision, 'deny');
  assert.equal(hook('apply_edits', { edits: [{ path: 'settings.json', create: '{}' }] }).decision, 'deny');
  const overwrite = (content) => hook('Write', { file_path: 'settings.json', content });
  assert.equal(overwrite('{}').decision, 'deny');
  fs.linkSync(path.join(cwd, 'settings.json'), path.join(cwd, 'shared'));
  assert.equal(overwrite('{"theme":"light","nested":{"key":"changed"}}').decision, 'deny');
  fs.unlinkSync(path.join(cwd, 'shared'));
  assert.equal(overwrite('').decision, 'deny');
  assert.equal(overwrite('{"theme":"dark","nested":{"key":"new"}}').decision, 'allow');
  assert.equal(hook('Edit', { file_path: 'settings.json', old_string: 'light', new_string: 'dark' }).decision, 'allow');
  assert.equal(hook('Write', { file_path: 'config/new.json', content: '{}' }).decision, 'allow');
  for (const command of ['rm settings.json', 'mv settings.json old.json', 'echo x > settings.json']) {
    assert.notEqual(hook('Bash', { command }).decision, 'allow', command);
  }
});
test('evidence: 版本查询、空操作、无测试、全部跳过都不能代替测试', (t) => {
  const { run, write, commit, cwd } = fixture(t);
  write('app.js', 'module.exports = 42;');
  write('skip.test.cjs', "require('node:test').skip('skip me', () => {});");
  write('empty.test.cjs', 'process.exit(0);');
  write('answer.test.cjs', "require('node:test')('answer', () => require('node:assert/strict').equal(require('./app.js'),42));");
  commit();
  write('.gitignore', 'ignored.test.cjs');
  write('ignored.test.cjs', "require('node:test')('ignored', () => require('node:assert/strict').equal(require('./app.js'),42));");
  write('smoke.cjs', "require('node:test')('smoke', () => {});");
  const proof = path.join(cwd, '.git', '.aegis-verify.json');
  const verify = (command) => run('task', 'verify', '--cmd', command);
  const result = verify('node --test answer.test.cjs');
  assert.equal(result.status, 0, result.stderr);
  for (const command of ['node --version', 'node -e "process.exit(0)"', 'node --test skip.test.cjs',
    'node --test empty.test.cjs', 'node --test smoke.cjs', 'node --test ignored.test.cjs', 'echo 2 passed', 'node --test answer.test.cjs && echo success']) {
    const res = verify(command);
    assert.notEqual(res.status, 0, command);
    assert.equal(fs.existsSync(proof), false);
  }
});

test('evidence: 空用例和恒真断言既不能签发凭据也不能通过增量检查', (t) => {
  const { run, write, commit, check, git } = fixture(t);
  commit();
  for (const [body, rule] of [['', 'test.empty'], ["require('node:assert/strict').ok(true)", 'test.trivial']]) {
    write('sample.test.cjs', "require('node:test')('sample', () => {" + body + "});");
    git('add', 'sample.test.cjs');
    assert.equal(run('task', 'verify', '--', 'node', '--test', 'sample.test.cjs').status, 1);
    assert.deepEqual(check().diagnostics.map(d => d.ruleId), [rule]);
  }
});

test('evidence: 项目最低通过数和命令列表在签发及读取时均生效', (t) => {
  const command = 'node --test example.test.cjs';
  const { run, write, commit, cwd, git, check } = fixture(t, {
    verification: { minPassedTests: 2, allowedCommands: [command] },
  });
  commit();
  write('answer.cjs', 'module.exports = 42;');
  const one = "require('node:test')('one', () => require('node:assert/strict').equal(require('./answer.cjs'), 42));\n";
  write('example.test.cjs', one);
  assert.equal(run('task', 'verify', '--cmd', command).status, 1);
  write('example.test.cjs', one + one.replace('one', 'two'));
  assert.equal(run('task', 'verify', '--cmd', 'node --test').status, 1);
  const res = run('task', 'verify', '--cmd', command);
  assert.equal(res.status, 0, res.stderr);
  const proof = path.join(cwd, '.git', '.aegis-verify.json');
  const saved = JSON.parse(fs.readFileSync(proof, 'utf8'));
  assert.equal(saved.evidence.passed, 2);
  assert.equal(check({ requireTest: true }).ok, false, '空暂存区不得复用含未跟踪文件的测试凭据');
  git('add', 'example.test.cjs', 'answer.cjs');
  assert.equal(check({ requireTest: true }).ok, true);
  assert.equal(run('review', '--stamp', '--require-regression').status, 1);
  saved.evidence.passed = 1;
  fs.writeFileSync(proof, JSON.stringify(saved));
  assert.equal(check({ requireTest: true }).ok, false);
});

test('error: 新增空处理和假成功进入 JSON 诊断，只读所选版本，支持显式降级', (t) => {
  const { run, write, git, commit } = fixture(t);
  write('api.ts', 'try { save() } catch (e) { throw e; }\n');
  commit();
  write('api.ts', 'try { save() } catch (e) {}\nload().catch(() => ({ok:true}));\n');
  git('add', 'api.ts');
  write('api.ts', 'try { save() } catch (e) { throw e; }\n');
  const report = JSON.parse(run('check', '--staged', '--no-external', '--json').stdout);
  assert.deepEqual(report.diagnostics.map(d => [d.ruleId, d.line]), [['error.swallowed', 1], ['error.false-success', 2]]);
  assert.equal(run('check', '--all', '--no-external').status, 0);
  write('.guardrails.json', '{"quality":{"errorHandling":"warning"}}');
  write('api.ts', 'try { save() } catch (e) {}\n');
  assert.equal(run('check', '--all', '--no-external').status, 0);
  assert.equal(run('check', '--all', '--no-external', '--strict-warnings').status, 1);
});
test('regression: 同一新增用例在基准提交断言失败、当前版本通过方可签发，不改用户索引', (t) => {
  const { cwd, git, write, commit, run, check } = fixture(t, { verification: { requireRegression: true } });
  write('register.cjs', '// Test setup');
  write('sum.cjs', 'module.exports = (a, b) => a - b;\n');
  commit();
  write('sum.cjs', 'module.exports = (a, b) => a + b;\n');
  write('sum.test.cjs', "require('node:test')('sums', () => require('node:assert/strict').equal(require('./sum.cjs')(2,3),5));\n");
  const before = git('status', '--porcelain');
  const command = 'node --test --require ./register.cjs sum.test.cjs';
  assert.equal(run('task', 'verify', '--cmd', command).status, 1);
  const res = run('task', 'verify', '--regression', 'HEAD', '--test-files', 'sum.test.cjs', '--cmd', command);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(git('status', '--porcelain'), before);
  const proof = JSON.parse(fs.readFileSync(path.join(cwd, '.git', '.aegis-verify.json'), 'utf8'));
  assert.equal(proof.regression.base, git('rev-parse', 'HEAD'));
  assert.equal(proof.regression.matched, 1);
  assert.doesNotMatch(JSON.stringify(proof), /sums|ERR_ASSERTION/);
  git('add', '.');
  assert.equal(check().ok, true);
  assert.equal(run('check', '--staged', '--no-external', '--require-regression').status, 0);
  delete proof.regression;
  fs.writeFileSync(path.join(cwd, '.git', '.aegis-verify.json'), JSON.stringify(proof));
  assert.equal(check().ok, false);
  assert.equal(run('review', '--stamp').status, 1);
});

test('regression: 拒绝旧版已通过、缺模块崩溃、用例改名、基准无效和越界路径', (t) => {
  const { write, commit, run, cwd } = fixture(t);
  write('value.cjs', 'module.exports = 0;');
  commit();
  write('value.cjs', 'module.exports = 1;');
  write('new.cjs', 'module.exports = 1;');
  const verify = (base = 'HEAD', file = 'bug.test.cjs') => run(
    'task', 'verify', '--regression', base, '--test-files', file, '--cmd', 'node --test bug.test.cjs'
  );
  for (const code of [
    "require('node:test')('same', () => require('node:assert').ok(require('./value.cjs') >= 0))",
    "require('node:test')('same', () => require('node:assert').ok(require('./new.cjs')))",
    "const v = require('./value.cjs'); require('node:test')('case'+v, () => require('node:assert').equal(v,1))",
  ]) {
    write('bug.test.cjs', code);
    assert.equal(verify().status, 1, code);
  }
  for (const [base, file] of [['unknown', 'bug.test.cjs'], ['HEAD', '../bug.test.cjs'], ['HEAD', 'value.cjs']]) {
    assert.equal(verify(base, file).status, 1);
  }
  assert.equal(fs.existsSync(path.join(cwd, '.git', '.aegis-verify.json')), false);
});
test('contracts: 单侧修改、两端同时改错、重命名及修复使用各自快照', (t) => {
  const { write, git, commit, check, run } = fixture(t, {
    contractChecks: [{ frontend: { file: 'web.ts', type: 'Order' }, backend: { file: 'schema.json' } }],
  });
  write('AGENTS.md', '# Test');
  const schema = unit => JSON.stringify({ type: 'object', properties: {
    amount: { type: 'integer', 'x-unit': unit }, state: { type: 'string', enum: ['open', 'done'] }
  }, required: ['amount', 'state'] });
  const client = unit => "interface Order {\n/** @unit " + unit + " */\namount: number;\nstate: 'done' | 'open';\n}\n";
  write('schema.json', schema('cent'));
  write('web.ts', client('cent'));
  commit();
  write('schema.json', schema('dollar'));
  git('add', 'schema.json');
  write('web.ts', client('dollar'));
  assert.deepEqual(check().diagnostics.map(d => d.ruleId), ['contract.unit']);
  assert.equal(check({ staged: false }).ok, true);
  write('web.ts', client('dollar').replace('amount: number', 'amount?: string').replace("'open'", "'closed'"));
  git('add', 'web.ts');
  assert.deepEqual(check().diagnostics.map(d => d.ruleId).sort(), ['contract.enum', 'contract.required', 'contract.type']);
  assert.equal(run('doctor', '--repo', '--json').status, 1);
  write('web.ts', client('dollar'));
  commit();
  assert.equal(check({ base: 'HEAD~1' }).ok, true);
  git('mv', 'schema.json', 'moved.json');
  assert.ok(check().diagnostics.some(d => d.ruleId === 'contract.missing'));
});

test('quality: 新代码与未改动文件的重复、过多分支可拦截，历史代码不重复报告', (t) => {
  const { write, git, commit, check } = fixture(t, {
    quality: { minDuplicateLines: 4, maxComplexity: 2, severity: 'error' },
  });
  const block = 'function existing(v) {\nif (v < 0) return 0;\nif (v > 10) return 10;\nconst rounded = Math.round(v);\nreturn rounded;\n}\n';
  write('original.js', block);
  commit();
  write('other.js', block.replace('existing', 'another'));
  assert.deepEqual(check({ staged: false }).diagnostics.map(d => d.ruleId).sort(), ['quality.complexity', 'quality.duplicate']);
  git('add', 'other.js');
  write('original.js', 'export const original = 0;\n');
  assert.deepEqual(check().diagnostics.map(d => d.ruleId).sort(), ['quality.complexity', 'quality.duplicate']);
  assert.deepEqual(check({ staged: false }).diagnostics.map(d => d.ruleId), ['quality.complexity']);
  git('restore', 'original.js');
  git('commit', '-qm', 'copy');
  assert.ok(check({ base: 'HEAD~1' }).diagnostics.some(d => d.ruleId === 'quality.duplicate'));
  write('unrelated.js', 'export const x = 1;\n');
  assert.equal(check({ staged: false }).ok, true);
});
test('policy: 错误阈值、严重级别和路径配置不能关闭检查', (t) => {
  const { write, run } = fixture(t);
  write('AGENTS.md', '# Example');
  for (const config of [
    { verification: { minPassedTests: 0 } },
    { verification: { allowedCommands: 'node --test' } },
    { verification: { requireRegression: 'false' } },
    { quality: { maxComplexity: -1 } },
    { quality: { errorHandling: 'sometimes' } },
    { protectedDataPaths: ['../outside'] },
  ]) {
    write('.guardrails.json', JSON.stringify(config));
    const result = run('doctor', '--repo', '--json');
    assert.equal(result.status, 1, JSON.stringify(config));
    assert.equal(JSON.parse(result.stdout).diagnostics[0].ruleId, 'repo.invalid-config');
    assert.equal(run('check', '--all', '--json', '--no-external').status, 1);
  }
});

test('regression: 不允许只改断言后用无关文件代替实际用例', (t) => {
  const { write, run, commit } = fixture(t);
  const example = "require('node:test')('actual', () => require('node:assert/strict').equal(require('./value.cjs'),2));";
  write('value.cjs', 'module.exports = 1;');
  write('actual.test.cjs', example);
  write('other.test.cjs', '// no tests');
  commit();
  write('actual.test.cjs', example.replace(',2)', ',1)'));
  const res = run('task', 'verify', '--regression', 'HEAD', '--test-files', 'other.test.cjs', '--cmd', 'node --test actual.test.cjs');
  assert.equal(res.status, 1);
  assert.match(res.stderr, /test-files/);
});

test('error: 仅删除原处理语句导致空 catch 也要拦截', (t) => {
  const { write, commit, check } = fixture(t);
  write('api.ts', 'try { save() } catch (e) {\n  throw e;\n}\n');
  commit();
  write('api.ts', 'try { save() } catch (e) {\n}\n');
  assert.deepEqual(check({ staged: false }).diagnostics.map(d => d.ruleId), ['error.swallowed']);
});

test('regression: 项目默认关闭时可单次强制，提交范围必须有与共同祖先匹配的证据', (t) => {
  const { git, write, commit, run, check } = fixture(t);
  write('base.cjs', 'module.exports = 1;');
  commit();
  write('base.cjs', 'module.exports = 2;');
  write('__tests__/case.cjs', "require('node:test')('version', () => require('node:assert').equal(require('../base.cjs'),2));");
  commit();
  assert.equal(check({ base: 'HEAD~1', requireRegression: true }).ok, false);
  const res = run('task', 'verify', '--regression', 'HEAD~1', '--test-files', '__tests__/case.cjs', '--', 'node', '--test', '__tests__/case.cjs');
  assert.equal(res.status, 0, res.stderr);
  assert.equal(check({ base: 'HEAD~1', requireRegression: true }).ok, true);
  assert.equal(check({ base: 'HEAD', requireRegression: true }).ok, false);
  assert.equal(git('status', '--porcelain'), '');
});
