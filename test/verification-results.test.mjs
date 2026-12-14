import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseTestResults, validEvidence } from '../core/verification-results.mjs';

const parse = (stdout) => parseTestResults({ stdout });
const valid = (result, minPassedTests = 1) => validEvidence(result?.evidence, { minPassedTests });

for (const reporter of ['tap', 'spec']) {
  test(`Node ${reporter} 按所在套件区分同名用例，忽略跳过、待办及套件汇总`, (t) => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-reporter-'));
    t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const run = (body) => {
      fs.writeFileSync(path.join(cwd, 'cases.test.cjs'), `
        const { describe, it } = require('node:test');
        const assert = require('node:assert/strict');
        describe('outer', () => {
          describe('first', () => {
            it('amount', () => { ${body} });
            it.skip('skipped', () => {});
            it.todo('todo');
          });
          describe('second', () => it('amount', () => assert.ok(true)));
        });
      `);
      const result = spawnSync(process.execPath, ['--test', '--test-reporter=' + reporter, 'cases.test.cjs'],
        { cwd, env, encoding: 'utf8' });
      return parseTestResults(result, cwd);
    };
    const before = run('assert.equal(1, 2)');
    const after = run('assert.equal(2, 2)');
    assert.equal(before.failing.length, 1);
    assert.equal(before.passing.length, 1);
    assert.equal(valid(before), false);
    assert.notEqual(before.failing[0], before.passing[0]);
    assert.deepEqual(after.passing, [...before.failing, ...before.passing]);
    assert.equal(valid(after, 2), true);
    assert.equal(valid(after, 3), false);
    const crashed = run("throw new Error('AssertionError ERR_ASSERTION')");
    assert.equal(crashed.evidence.failed, 1);
    assert.deepEqual(crashed.failing, []);
  });

  test(`Node ${reporter} 区分文件名与用例标题，父级包装不重复计数`, (t) => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-parents-'));
    t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    fs.writeFileSync(path.join(cwd, 'empty script.test.cjs'), '// no registered tests');
    fs.writeFileSync(path.join(cwd, 'checks.test.cjs'), `
      const test = require('node:test');
      const assert = require('node:assert/strict');
      test('loads config.js', () => assert.equal(typeof require('node:fs').readFileSync, 'function'));
      test('wrapper', async t => {
        await t.test('child', () => assert.ok(process.version.startsWith('v')));
      });
    `);
    const result = spawnSync(process.execPath, ['--test', '--test-reporter=' + reporter,
      'checks.test.cjs', 'empty script.test.cjs'], { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const parsed = parseTestResults(result, cwd);
    assert.deepEqual(parsed?.passing, ['loads config.js', 'wrapper > child']);
    assert.equal(valid(parsed, 2), true);
    assert.equal(valid(parsed, 3), false);
  });
}

test('没有 type 字段的 TAP 也能区分套件和用例', () => {
  const report = parse([
    'TAP version 13', '# Subtest: suite', '    # Subtest: child', '    ok 1 - child',
    '    1..1', 'ok 1 - suite', '1..1', '# tests 1', '# suites 1', '# pass 1', '# fail 0',
  ].join('\r\n'));
  assert.deepEqual(report?.passing, ['suite > child']);
});

test('不为零通过、空脚本、缺失汇总、取消和无效阈值签发凭据', () => {
  const tap = 'TAP version 13\nok 1 - check\n1..1\n# tests 1\n# pass 1\n# fail 0\n';
  const passed = parse(tap.replaceAll('\n', '\r\n'));
  assert.equal(valid(passed), true);
  for (const min of [0, -1, 0.5, null, '1', NaN]) assert.equal(valid(passed, min), false);
  for (const output of [
    'TAP version 13\n1..0\n# tests 0\n# pass 0\n# fail 0',
    tap.replace('check', 'test.cjs'), tap.replace('# fail 0', ''), tap.replace('# tests 1', '# tests 0'),
    tap.replace('# tests 1', '# tests 2') + '# cancelled 1\n',
    'Tests: 1 passed', '2 passed', '--- PASS: fake (0.00s)', 'ℹ tests 1\n✔ good (1ms)\nℹ pass 1',
  ]) assert.equal(Boolean(valid(parse(output))), false, output);
});

test('识别 pytest、Go、Cargo、Jest 和 Vitest 汇总，允许 ANSI 和 stderr', () => {
  for (const [format, text] of [
    ['pytest', '..   [100%]\n2 passed in 0.03s'],
    ['go', '=== RUN   TestA\n--- PASS: TestA (0.00s)\n=== RUN   TestB\n--- PASS: TestB (0.00s)\nPASS\nok example 0.1s'],
    ['cargo', 'test result: ok. 1 passed; 0 failed; 0 ignored;\ntest result: ok. 1 passed; 0 failed; 0 ignored;'],
    ['js', 'Test Suites: 1 passed, 1 total\nTests:       2 passed, 2 total'],
    ['js', ' Test Files  1 passed (1)\n      Tests  2 passed (2)'],
  ]) {
    const parsed = parseTestResults({ stderr: '\x1b[32m' + text + '\x1b[0m' });
    assert.deepEqual(parsed?.evidence, { format, passed: 2, failed: 0 });
  }
  const py = parse('FAILED test_api.py::test_total - assert 2 == 3\n1 failed, 1 passed, 1 error in 0.12s');
  assert.deepEqual(py.failing, ['test_api.py::test_total']);
  assert.equal(py.evidence.failed, 2);
  assert.equal(valid(parse('Test Suites: 1 failed, 1 total\nTests: 1 failed, 2 passed, 3 total')), false);
});
