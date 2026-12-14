import assert from 'node:assert/strict';
import test from 'node:test';
import { isQualitySource, isTestSource, scanCodeQuality, scanTestQuality } from '../core/code-quality.mjs';

function scan(entries, config = {}) {
  const files = new Map(entries.map(([file, content, added]) => [
    file, { content, addedLines: new Set(added ?? content.split('\n').map((_, i) => i + 1)) },
  ]));
  const results = [];
  scanCodeQuality({
    files,
    config: { errorHandling: 'error', maxComplexity: 15, minDuplicateLines: 10, severity: 'warning', ...config },
    report: (ruleId, message, detail, file, line, severity) =>
      results.push({ ruleId, message, detail, file, line, severity }),
  });
  return results;
}

test('quality: 仅选择支持的业务源码，排除夹具、生成文件和构建目录', () => {
  for (const file of ['app.ts', 'web/App.tsx', 'core/fetch.mjs', 'main.go', 'app/models.py']) {
    assert.equal(isQualitySource(file), true, file);
  }
  for (const file of [
    'test/helper.ts', 'x/__tests__/a.js', 'app/fixtures/model.py', 'src/fetch.test.ts',
    'test_model.py', 'src/error_test.go', 'vendor/other.go', 'app/bundle.min.js', 'dist/app.js',
    'lib/types.d.ts', 'generated/client.ts', 'src\\build\\app.js', 'node_modules/x/a.ts', 'README.md',
  ]) assert.equal(isQualitySource(file), false, file);
});

test('error handling: catches empty handlers, empty returns and rejected promises with precise locations', () => {
  const src = [
    'try { write() } catch (err) { /* TODO */ }',
    'try { write() } catch { return; }',
    'fetchData().catch(',
    '  (err) => {}',
    ');',
    'fetchData().catch(() => undefined);',
    'fetchData().catch(function ignored(err) { });',
  ].join('\n');
  const results = scan([['api.ts', src]]);
  assert.deepEqual(results.map((r) => r.line), [1, 2, 3, 6, 7]);
  assert.ok(results.every((r) => r.ruleId === 'error.swallowed' && r.severity === 'error'));
});

test('error handling: detects explicit success in error branches without echoing source', () => {
  const js = [
    'try { check() } catch { return true; }',
    'try { check() } catch (err) { logger.warn(err); return { ok: true, data: "privateText" }; }',
    'try { check() } catch (err) { return res.status(200).json({}); }',
    'query().catch(err => ({ success: true }));',
  ].join('\n');
  const go = [
    'if err := db.Save(); err != nil { return nil }',
    'if err != nil { return true, nil }',
    'if err != nil { w.WriteHeader(http.StatusOK) }',
  ].join('\n');
  const results = scan([['api.ts', js], ['main.go', go]]);
  assert.deepEqual(results.map((r) => r.line), [1, 2, 3, 4, 1, 2, 3]);
  assert.ok(results.every((r) => r.ruleId === 'error.false-success'));
  assert.doesNotMatch(JSON.stringify(results), /privateText/);
});

test('error handling: Python except suites use indentation and ignore strings and comments', () => {
  const src = [
    '"""except OSError: pass"""',
    '# except: pass',
    'try: fetch()',
    'except OSError:',
    '    # TODO',
    '    pass',
    'try: fetch()',
    'except: pass',
    'try: fetch()',
    'except TimeoutError as err:',
    '    logger.error(err)',
    '    raise',
    'try: fetch()',
    'except OSError: pass  # 原因: 清理不存在的缓存是幂等的',
  ].join('\r\n');
  const results = scan([['api.py', src]]);
  assert.deepEqual(results.map((r) => r.line), [4, 8]);
});

test('error handling: avoids non-code, explicit failures, intentional fallbacks and unrelated returns', () => {
  const src = [
    '// catch (err) {}',
    '/*',
    'catch (err) {}',
    '*/',
    'const text = "try {} catch {}";',
    'const tpl = `',
    'try {} catch (err) {}',
    '`;',
    'const rx = /catch (err) {}/;',
    'try { update() } catch (e) { throw new Error("save failed", { cause: e }); }',
    'try { update() } catch (e) { return { ok: false, error: e } }',
    'try { update() } catch (e) { return false; }',
    'try { update() } catch (e) { /* reason: optional telemetry */ }',
    'try { update() } catch (e) { logger.error(e); }',
    'try { update() } catch (e) { if (isDuplicate(e)) return true; throw e; }',
    'try { update() } catch (e) { if (isDuplicate(e))\n return true; }',
    'try { update() } catch (e) { return run(() => { return true; }); }',
    'try { update() } catch (e) { return true && retry(); }',
    'get().catch(reportError);',
    'get().catch(err => Promise.reject(err));',
  ].join('\n');
  const go = 'if err != nil { return nil, err }\nif err != nil { return false, nil }';
  assert.deepEqual(scan([['api.ts', src], ['main.go', go]]), []);
});

test('error handling: only changed handlers are reported, respecting severity and opt-out', () => {
  const entries = [['src/main.mjs', 'try {} catch {}\ntry {} catch (e) {\n  return true;\n}', [3]]];
  const warnings = scan(entries, { errorHandling: 'warning' });
  assert.deepEqual(warnings.map((r) => [r.severity, r.line]), [['warning', 3]]);
  assert.deepEqual(scan(entries, { errorHandling: 'off' }), []);
  assert.deepEqual(scan([['test/unit.js', 'try {} catch {}']]), []);
});

test('quality: measures decision points per function, including methods and block arrows', () => {
  const js = [
    'function a(x) { if (x) return true; return false; }',
    'const b = (x) => { if (x && active) return x; return false; };',
    'class C { run(x: string): boolean { if (x) return x ? true : false; } }',
    'function outer() {',
    '  if (a) return a;',
    '  function inner() { if (b) return b; }',
    '}',
  ].join('\n');
  const found = scan([['service.ts', js]], { maxComplexity: 2 });
  assert.deepEqual(found.map((r) => [r.ruleId, r.line, r.severity]), [
    ['quality.complexity', 2, 'warning'], ['quality.complexity', 3, 'warning'],
  ]);
  assert.match(found[0].message, /3/);
});

test('quality: reports new branches, not unrelated edits in historically complex functions', () => {
  const src = [
    'function service(a, b) {',
    '  if (a) return a;',
    '  if (b) return b;',
    '  return "if (a || b) {}";',
    '}',
    '// if (a && b || b) {}',
  ].join('\n');
  const config = { maxComplexity: 2, severity: 'error' };
  assert.deepEqual(scan([['api.js', src, [4, 6]]], config), []);
  assert.deepEqual(scan([['api.js', src, [3]]], config).map((r) => [r.severity, r.line]), [['error', 3]]);
  assert.deepEqual(scan([['api.js', src]], { maxComplexity: 0 }), []);
  assert.deepEqual(scan([['api.js', src]], { ...config, severity: 'off' }), []);
});

test('quality: identifies duplicated bodies under different function names, one finding per block', () => {
  const lines = [
    'const value = getData(payload);',
    'const normalized = normalize(value);',
    'save(normalized);',
    'audit(normalized);',
    'return normalized;',
  ];
  const original = ['function first(payload) {', ...lines, '}'].join('\n');
  const copied = ['function second(payload) {', '// formatting differs', ...lines.map((l) => '  ' + l), '}'].join('\n');
  const opts = { minDuplicateLines: 3 };
  const entries = [['new.js', copied], ['old.ts', original, []]];
  const found = scan(entries, opts);
  assert.equal(found.length, 1);
  assert.equal(found[0].ruleId, 'quality.duplicate');
  assert.equal(found[0].file, 'new.js');
  assert.equal(found[0].line, 3);
  assert.match(found[0].detail, /old\.ts:2/);
  assert.doesNotMatch(JSON.stringify(found), /normalize\(value\)/);
  assert.deepEqual(scan(entries, { minDuplicateLines: 0 }), []);
  assert.deepEqual(scan(entries, { ...opts, severity: 'off' }), []);
  assert.deepEqual(scan([['old.ts', original, []], ['new.js', copied, [1]]], opts), []);
  const within = scan([['api.js', original + '\n' + copied]], opts);
  assert.equal(within.length, 1);
  assert.equal(within[0].line, 10);
});

test('quality: ignores self-overlap, fixture files, repeated imports and comments', () => {
  const code = ['import a from "one";', 'import b from "two";', 'import c from "three";',
    '// import abc', 'process(x);', 'process(x);', 'process(x);', 'process(x);'].join('\n');
  const files = [['src/a.ts', code], ['src/b.ts', code], ['test/fixtures/a.ts', code]];
  assert.deepEqual(scan(files, { minDuplicateLines: 3 }), []);
});

test('error handling: deletion-only hunks are checked inside the handler, not next to it', () => {
  const content = 'try { write(); } catch (err) {\n}\ntry { run(); } catch {\n}\n';
  const run = (deletedAfter) => {
    const results = [];
    const files = new Map([['src/save.ts', { content, addedLines: new Set(), deletedAfter: new Set(deletedAfter) }]]);
    scanCodeQuality({ files, report: (rule, m, d, file, line) => results.push([rule, line]) });
    return results;
  };
  assert.deepEqual(run([1]), [['error.swallowed', 1]]);
  assert.deepEqual(run([0, 2, 4]), []);
});

test('quality: thresholds far above the input size skip duplicate comparison', () => {
  const content = 'function f(x) {\n  if (x) return x;\n  return null;\n}';
  assert.deepEqual(scan([['a.js', content], ['b.js', content]], {
    minDuplicateLines: Number.MAX_SAFE_INTEGER, maxComplexity: Number.MAX_SAFE_INTEGER,
  }), []);
});

test('error handling: recognizes unconditional JSON responses and preserves named Go error returns', () => {
  const js = [
    'try { write() } catch (e) { return res.json({ success: true }); }',
    'try { write() } catch (e) { return res.json({ success: false }); }',
    'query().catch(() => void 0);',
    'try { write() } catch (e) {',
    '  logger.error(e)',
    '  return true',
    '}',
  ].join('\n');
  const go = 'func write() (err error) {\n if err != nil { return }\n return nil\n}';
  const found = scan([['api.ts', js], ['save.go', go]]);
  assert.deepEqual(found.map((r) => [r.file, r.line]), [['api.ts', 1], ['api.ts', 3], ['api.ts', 4]]);
});

test('quality: handles Go and Python functions, without counting nested methods or handlers twice', () => {
  const py = 'def choose(value):\n    if value and allowed(value):\n        return value\n    return None';
  const go = 'func handler(value string) (string, error) {\n if ok && enabled { return value, nil }\n return "", err\n}';
  const found = scan([['api.py', py], ['server.go', go]], { maxComplexity: 2 });
  assert.deepEqual(found.map((r) => [r.file, r.line]), [['api.py', 2], ['server.go', 2]]);
});

function scanTests(file, content, addedLines = null, deletedAfter) {
  const results = [];
  scanTestQuality({ file, content, addedLines, deletedAfter,
    report(ruleId, message, detail, file, line, severity) {
      assert.doesNotMatch(message + detail, /privateName/);
      assert.equal(severity, 'error');
      results.push([ruleId, line]);
    },
  });
  return results;
}

test('test quality: select only supported tests and skip fixtures and generated files', () => {
  for (const file of ['feature.test.cjs', 'test/smoke.mjs', 'src/pay.spec.ts', 'tests\\ui.jsx', 'test_total.py']) {
    assert.equal(isTestSource(file), true, file);
  }
  for (const file of ['src/app.js', 'dist/test/ui.js', 'tests/fixtures/user.test.js', 'src/sample.py', 'vendor/test_a.py']) {
    assert.equal(isTestSource(file), false, file);
  }
});

test('test quality: empty or missing callbacks and standalone literal assertions', () => {
  const content = [
    "test('privateName');",
    "it('empty', async () => { /* TODO */ });",
    "test('always', function (t) { assert.ok(true); });",
    "it('constant', () => assert.equal(1, 1));",
    "test('constant', t => { expect(true).toBe(true); });",
    "require('node:test')('empty', () => {});",
    "require('node:test')('inline', () => require('node:assert/strict').equal(1, 1));",
    "test('two', { timeout: 50 }, () => { assert.ok(true); assert.strictEqual('a', 'a'); });",
  ].join('\n');
  assert.deepEqual(scanTests('payment.test.cjs', content), [
    ['test.empty', 1], ['test.empty', 2], ['test.trivial', 3], ['test.trivial', 4],
    ['test.trivial', 5], ['test.empty', 6], ['test.trivial', 7], ['test.trivial', 8],
  ]);
});

test('test quality: no findings for fixtures, skipped, dynamic or integration tests', () => {
  const content = [
    "const fixture = \"test('x', () => {})\";",
    "const direct = `test('x', () => assert.ok(true))`;",
    "// it('fake');",
    "test.skip('slow', () => {});",
    "it.todo('later');",
    "describe.skip('ignored', () => { it('later', () => {}); });",
    "test('later', { skip: true }, () => {});",
    "test('later', { 'todo': true }, () => {});",
    "const service = { test() { return read(); } };",
    "test('done', check);",
    "test('dynamic', () => assert.ok(ready));",
    "test('dynamic', () => assert.equal(actual, actual));",
    "it('dynamic', () => expect(getValue()).toBe(true));",
    "it('integration', async () => { await runSmokeCheck(); });",
    "it('mixed', () => { assert.ok(true); assert.equal(value(), 2); });",
    "test('intentional failure', () => assert.equal(0, 1));",
    "function business() { return pattern.test('abc') }",
  ].join('\n');
  assert.deepEqual(scanTests('app.spec.ts', content), []);
  assert.deepEqual(scanTests('src/app.js', "test('name')"), []);
});

test('test quality: scope by changed lines, including a removed assertion', () => {
  const content = "test('old', () => {});\ntest('new', () => {\n assert.ok(true);\n});";
  assert.deepEqual(scanTests('test/api.js', content, new Set()), []);
  assert.deepEqual(scanTests('test/api.js', content, new Set([3])), [['test.trivial', 3]]);
  const empty = content.replace(' assert.ok(true);\n', '');
  assert.deepEqual(scanTests('test/api.js', empty, new Set(), new Set([2])), [['test.empty', 2]]);
});

test('test quality: Python empty and constant tests, excluding non-test helpers and skips', () => {
  const content = [
    "def test_empty(): pass",
    "def test_constant():",
    "    assert True",
    "def test_same(): assert 1 == 1",
    "def test_real(): assert fetch(1) == 1",
    "@pytest.mark.skip(reason='later')",
    "def test_skip(): pass",
    "def helper(): pass",
  ].join('\n');
  assert.deepEqual(scanTests('test_flow.py', content), [
    ['test.empty', 1], ['test.trivial', 2], ['test.trivial', 4],
  ]);
});
