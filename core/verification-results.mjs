import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

// Only accept a single test invocation. Additional runners must be named
// explicitly and still produce one of the supported result formats.
export function isTestCommand(command, policy) {
  if (typeof command !== 'string' || /[;&|<>$\x60\r\n]/.test(command)) return false;
  if (policy.allowedCommands.length) return policy.allowedCommands.includes(command);
  return /^(?:node(?:\.exe)?\s+--test|(?:npm|yarn|pnpm|bun)(?:\.cmd)?\s+(?:run\s+)?(?:test(?::[\w-]+)?|t)|(?:python3?\s+-m\s+)?pytest|go\s+test|cargo\s+test|vitest|jest)(?:\s|$)/i.test(command);
}

function namedCase(name, cwd) {
  if (!name || / # (?:SKIP|TODO)\b/i.test(name)) return false;
  if (!/\.[cm]?[jt]sx?$/i.test(name)) return true;
  // Node reports an empty file as one pass named after the script. A title
  // such as "loads config.js" should still count when it isn't a file.
  if (!cwd || path.win32.isAbsolute(name) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(name)) return false;
  return !fs.existsSync(path.join(cwd, name));
}

function summary(format, passed, failed, passing = [], failing = []) {
  return { evidence: { format, passed, failed }, passing, failing };
}

function nodeSummary(format, output, passing, failing) {
  const counters = format === 'tap'
    ? /^# (tests|pass|fail|cancelled|skipped|todo) (\d+)$/gm
    : /^ℹ (tests|pass|fail|cancelled|skipped|todo) (\d+)$/gm;
  const counts = {};
  for (const [, key, value] of output.matchAll(counters)) {
    if (Object.hasOwn(counts, key)) return null;
    counts[key] = Number(value);
  }
  const { tests, pass, fail, cancelled = 0, skipped = 0, todo = 0 } = counts;
  if (cancelled || tests !== pass + fail + skipped + todo || passing.length > pass) return null;
  return summary(format, passing.length, fail, passing, failing);
}

// Inspect only direct YAML fields of this test. An error message or stack
// mentioning "AssertionError" does not establish an assertion failure.
function tapDetails(lines, index, indent) {
  const prefix = indent + '  ';
  // Count only leaf cases, including on Node versions without a type field.
  if (/^ +1\.\.\d+$/.test(lines[index - 2])) return { type: 'suite' };
  const fields = {};
  if (lines[index] !== prefix + '---') return fields;
  for (let i = index + 1; i < lines.length && lines[i].startsWith(prefix); i++) {
    const line = lines[i].slice(prefix.length);
    if (line === '...') break;
    const field = /^(type|code|name): ['"]?([\w]+)['"]?$/.exec(line);
    if (field) fields[field[1]] = field[2];
  }
  return fields;
}

function parseTap(output, cwd) {
  if (!/^1\.\.\d+$/m.test(output)) return null;
  const lines = output.split('\n');
  const passing = [];
  const failing = [];
  const parents = new Map();
  for (const [i, line] of lines.entries()) {
    const start = /^( *)# Subtest: (.+)$/.exec(line);
    if (start) parents.set(start[1], start[2]);
    const row = /^( *)(not )?ok \d+ - (.+)$/.exec(line);
    if (!row) continue;
    const [, indent, negative, name] = row;
    parents.delete(indent);
    const fields = tapDetails(lines, i + 1, indent);
    if (fields.type === 'suite' || !namedCase(name, cwd)) continue;
    const fullName = [...parents.values(), name].join(' > ');
    if (!negative) passing.push(fullName);
    else if (fields.code === 'ERR_ASSERTION' || fields.name === 'AssertionError') failing.push(fullName);
  }
  return nodeSummary('tap', output, passing, failing);
}

function parseSpec(output, cwd) {
  const [run, errors = ''] = output.split(/^✖ failing tests:$/m);
  const assertions = new Set();
  for (const [, title] of errors.matchAll(/^test at .+\n✖ (.+)\n +AssertionError(?: \[ERR_ASSERTION\])?:/gm)) {
    assertions.add(title);
  }
  const passing = [];
  const failing = [];
  const parents = new Map();
  for (const line of run.split('\n')) {
    const start = /^( *)▶ (.+)$/.exec(line);
    if (start) parents.set(start[1], start[2]);
    const row = /^( *)(✔|✖) ((.+?) \([\d.]+ms\))$/.exec(line);
    if (!row) continue;
    const [, indent, state, title, name] = row;
    if (parents.delete(indent) || !namedCase(name, cwd)) continue;
    const fullName = [...parents.values(), name].join(' > ');
    if (state === '✔') passing.push(fullName);
    else if (assertions.delete(title)) failing.push(fullName);
  }
  return nodeSummary('node-spec', run, passing, failing);
}

function parsePytest(output) {
  const match = output.match(/^(?:=+ )?((?:\d+ (?:passed|failed|errors?|skipped|warnings?|deselected|xfailed|xpassed)(?:, )?)+) in [\d.]+s\b/m);
  if (!match) return null;
  const passing = [];
  const failing = [];
  for (const [, name] of output.matchAll(/^(\S+::.+?) PASSED(?:\s|$)/gm)) passing.push(name);
  for (const [, name] of output.matchAll(/^FAILED (\S+::.+?) - (?:assert |AssertionError)/gm)) failing.push(name);
  const passed = Number(/(\d+) passed/.exec(match[1])?.[1] || 0);
  const failed = Number(/(\d+) failed/.exec(match[1])?.[1] || 0);
  const errors = Number(/(\d+) errors?/.exec(match[1])?.[1] || 0);
  return summary('pytest', passed, failed + errors, passing, failing);
}

function parseGo(output) {
  if (!/^(?:PASS|FAIL)$/m.test(output) || /^(?:panic:|fatal error:)/m.test(output)) return null;
  const passing = [];
  const failing = [];
  for (const [, state, name] of output.matchAll(/^--- (PASS|FAIL): (\S+) \([\d.]+s\)$/gm)) {
    (state === 'PASS' ? passing : failing).push(name);
  }
  if (!passing.length && !failing.length) return null;
  return summary('go', passing.length, failing.length, passing, failing);
}

function parseJs(output) {
  if (!/^[ \t]*Test (?:Suites:|Files)[ \t]+\d+/m.test(output)) return null;
  const tests = /^[ \t]*Tests:?[ \t]+(.+?)(?:, \d+ total| \(\d+\))[ \t]*$/m.exec(output);
  if (!tests) return null;
  const passed = Number(/(\d+) passed/.exec(tests[1])?.[1] || 0);
  const failed = Number(/(\d+) failed/.exec(tests[1])?.[1] || 0);
  return summary('js', passed, failed);
}

export function parseTestResults(result, cwd) {
  const output = stripVTControlCharacters((result.stdout || '') + '\n' + (result.stderr || '')).replaceAll('\r', '');
  if (/^TAP version \d+$/m.test(output)) return parseTap(output, cwd);
  if (/^ℹ tests \d+$/m.test(output)) return parseSpec(output, cwd);
  const rust = [...output.matchAll(/^test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed;/gm)];
  if (rust.length) {
    const sum = (column) => rust.reduce((n, m) => n + Number(m[column]), 0);
    return summary('cargo', sum(1), sum(2));
  }
  return parsePytest(output) ?? parseGo(output) ?? parseJs(output);
}

export function validEvidence(evidence, policy) {
  return Number.isSafeInteger(policy?.minPassedTests) && policy.minPassedTests >= 1 &&
    ['tap', 'node-spec', 'pytest', 'go', 'cargo', 'js'].includes(evidence?.format) &&
    Number.isSafeInteger(evidence.passed) && evidence.passed >= policy.minPassedTests && evidence.failed === 0;
}
