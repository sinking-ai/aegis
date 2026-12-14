import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadGuardrailsConfig } from '../core/config.mjs';
import { initProject } from '../core/init-project.mjs';
import { learnRule, removeLearnedRule } from '../core/learn.mjs';
import { syncManagedFile } from '../core/managed-files.mjs';

function fixture(t) {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-preserve-'));
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const cwd = path.join(homeDir, 'repo');
  fs.mkdirSync(cwd);
  return { cwd, homeDir };
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
}

test('init 保留已有的 Git 钩子路径、手改配置和脚本，显式 force 才覆盖', (t) => {
  const { cwd } = fixture(t);
  git(cwd, 'init');
  git(cwd, 'config', 'core.hooksPath', '.husky');
  const config = path.join(cwd, '.guardrails.json');
  const hook = path.join(cwd, '.githooks', 'pre-commit');
  fs.mkdirSync(path.dirname(hook));
  fs.writeFileSync(config, '{"projectScope":"backend"}');
  fs.writeFileSync(hook, '# custom');
  for (const dryRun of [true, false]) {
    const result = initProject(cwd, { dryRun });
    assert.ok(result.skipped.includes(config) && result.skipped.includes(hook));
    assert.ok(result.notes.some((line) => line.includes('保留') && line.includes('core.hooksPath')));
    assert.equal(git(cwd, 'config', '--get', 'core.hooksPath'), '.husky');
    assert.equal(fs.readFileSync(config, 'utf8'), '{"projectScope":"backend"}');
    assert.equal(fs.readFileSync(hook, 'utf8'), '# custom');
  }
  initProject(cwd, { force: true });
  assert.equal(git(cwd, 'config', '--get', 'core.hooksPath'), '.githooks');
  assert.match(fs.readFileSync(hook, 'utf8'), /check --staged/);
});

test('init 不让现有 .git/hooks 失效，也不自动启用仓库中手写的钩子', (t) => {
  for (const dir of ['.git/hooks', '.githooks']) {
    const { cwd } = fixture(t);
    git(cwd, 'init');
    const file = path.join(cwd, dir, 'pre-push');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    initProject(cwd);
    assert.throws(() => git(cwd, 'config', '--local', '--get', 'core.hooksPath'), { status: 1 });
    assert.equal(fs.readFileSync(file, 'utf8'), '#!/bin/sh\nexit 0\n');
  }
});

test('learn --freeze 保留隐式默认值，显式空列表仍然有效，最后一条引用删除时才解冻', (t) => {
  for (const explicit of [false, true]) {
    const options = fixture(t);
    const config = path.join(options.cwd, '.guardrails.json');
    if (explicit) fs.writeFileSync(config, '{"frozenPaths":[]}');
    const paths = () => loadGuardrailsConfig(options.cwd, options).frozenPaths;
    const original = paths();
    const add = (title) => learnRule({ ...options, title, frozenPath: 'orders/' }).rule.id;
    const first = add('业务侧冻结');
    assert.deepEqual(paths(), [...original, 'orders/']);
    const second = add('运维侧冻结');
    removeLearnedRule({ ...options, id: first });
    assert.deepEqual(paths(), [...original, 'orders/']);
    removeLearnedRule({ ...options, id: second });
    assert.deepEqual(paths(), original);
  }
});

test('learn 不覆盖独立维护的经验文档和手改的生成规则', (t) => {
  const options = fixture(t);
  const notes = path.join(options.cwd, '.aegis/LESSONS.md');
  fs.mkdirSync(path.dirname(notes));
  fs.writeFileSync(notes, '用户原有的笔记');
  const result = learnRule({ ...options, title: '自定义', forbidPattern: 'oldPattern' });
  assert.ok(fs.existsSync(notes), '学习新规则不得删除已有经验文档');
  assert.equal(fs.readFileSync(notes, 'utf8'), '用户原有的笔记');
  const config = path.join(options.cwd, '.guardrails.json');
  const saved = JSON.parse(fs.readFileSync(config, 'utf8'));
  saved.learnedForbidPatterns[0].pattern = 'editedPattern';
  fs.writeFileSync(config, JSON.stringify(saved));
  learnRule({ ...options, title: '独立修改', frozenPath: 'other/' });
  assert.deepEqual(JSON.parse(fs.readFileSync(config, 'utf8')).learnedForbidPatterns, saved.learnedForbidPatterns);
  assert.throws(() => removeLearnedRule({ ...options, id: result.rule.id }), /learnedForbidPatterns/);
  assert.throws(() => learnRule({ ...options, title: '新经验', lesson: '不覆盖' }), /LESSONS\.md/);
  assert.equal(fs.readFileSync(notes, 'utf8'), '用户原有的笔记');
});

test('learn remove 不删除手改过的契约同步约束', (t) => {
  const options = fixture(t);
  const { rule } = learnRule({ ...options, title: '契约', pairedSync: 'api.ts:spec.json' });
  const config = path.join(options.cwd, '.guardrails.json');
  const saved = JSON.parse(fs.readFileSync(config, 'utf8'));
  saved.pairedSync[0].strict = false;
  fs.writeFileSync(config, JSON.stringify(saved));
  assert.throws(() => removeLearnedRule({ ...options, id: rule.id }), /pairedSync/);
  assert.deepEqual(JSON.parse(fs.readFileSync(config, 'utf8')), saved);
});

for (const target of ['project', 'global']) {
  test(`learn ${target} 保留手工冻结路径及独立配置的规则，包括先增后删的同名路径`, (t) => {
    const options = { ...fixture(t), target };
    const config = target === 'project'
      ? path.join(options.cwd, '.guardrails.json')
      : path.join(options.homeDir, '.aegis/custom/global-guardrails.json');
    const original = { frozenPaths: ['manual/'], learnedForbidPatterns: [{ id: 'manual', pattern: 'manualRule' }] };
    fs.mkdirSync(path.dirname(config), { recursive: true });
    fs.writeFileSync(config, JSON.stringify(original));
    const params = { ...options, title: '同名路径', frozenPath: 'manual/' };
    const { rule } = learnRule(params);
    assert.equal(learnRule(params).deduplicated, true);
    removeLearnedRule({ ...options, id: rule.id });
    const after = JSON.parse(fs.readFileSync(config, 'utf8'));
    assert.deepEqual(after.frozenPaths, original.frozenPaths);
    assert.deepEqual(after.learnedForbidPatterns, original.learnedForbidPatterns);
  });

  test(`learn ${target} 增删前识别手改的经验文档，保留原文和登记表`, (t) => {
    const options = { ...fixture(t), target };
    const result = learnRule({ ...options, title: '金额', lesson: '单位为分' });
    const lessons = result.filesUpdated.find((file) => file.endsWith('LESSONS.md'));
    fs.appendFileSync(lessons, '\n用户手写\n');
    const snapshot = () => result.filesUpdated.map((file) => fs.readFileSync(file, 'utf8'));
    const before = snapshot();
    assert.throws(() => learnRule({ ...options, title: '币种', lesson: '人民币' }), /LESSONS\.md/);
    assert.throws(() => removeLearnedRule({ ...options, id: result.rule.id }), /LESSONS\.md/);
    assert.deepEqual(snapshot(), before);
  });
}

test('init、learn 和托管文件同步不会经由链接目录写入其他位置', (t) => {
  const { cwd, homeDir } = fixture(t);
  const outside = path.join(homeDir, 'other');
  fs.mkdirSync(outside);
  for (const name of ['.githooks', '.aegis', '.pi']) {
    fs.symlinkSync(outside, path.join(cwd, name), 'junction');
  }
  initProject(cwd, { adapters: 'none' });
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.throws(() => learnRule({ cwd, homeDir, title: '示例', lesson: '正文' }), /\.aegis/);
  assert.equal(syncManagedFile(homeDir, path.join(cwd, '.pi', 'aegis.mjs'), 'content'), false);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('托管文件的非标准登记内容不得在安装和卸载时覆盖或删除', (t) => {
  const { homeDir } = fixture(t);
  const file = path.join(homeDir, 'agent.md');
  const record = path.join(homeDir, '.aegis/managed/agent.md.sha256');
  fs.mkdirSync(path.dirname(record), { recursive: true });
  fs.writeFileSync(record, 'manual');
  for (const content of [null, 'update']) {
    assert.equal(syncManagedFile(homeDir, file, content), false);
    assert.ok(fs.existsSync(record), '不得删除未识别的登记文件');
    assert.equal(fs.readFileSync(record, 'utf8'), 'manual');
    assert.equal(fs.existsSync(file), false);
  }
});
