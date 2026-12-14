import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitExec, resolveRepoRoot } from './git-utils.mjs';
import { parseTestResults } from './verification-results.mjs';
import { tokenizeShellSegment } from './commit-check.mjs';
import { scanTestQuality, isTestSource } from './code-quality.mjs';
import { projectReader } from './project-files.mjs';

function isCaseFile(file) {
  return isTestSource(file) || /(?:^|\/)(?:test_[^/]+\.py|[^/]+_test\.(?:go|py)|[^/]+\.(?:test|spec)\.[cm]?[jt]sx?)$/.test(file);
}

const SETUP_OPTIONS = new Set(['--require', '-r', '--import', '--loader', '--experimental-loader', '--config', '-c']);

function explicitTests(root, cwd, command) {
  const normalized = process.platform === 'win32' ? command.replaceAll('\\', '/') : command;
  return tokenizeShellSegment(normalized).slice(1)
    .filter((_, index, args) => !SETUP_OPTIONS.has(args[index - 1]))
    .map(arg => arg.split('::')[0])
    .filter(arg => !arg.startsWith('-') && !arg.includes('*') && /\.(?:[cm]?[jt]sx?|py|go)$/.test(arg))
    .map(arg => path.relative(root, path.resolve(cwd, arg)).split(path.sep).join('/'));
}

function changedTests(root, base) {
  const changes = gitExec(root, ['diff', '--name-only', '--no-renames', '-z', base, '--']);
  const added = gitExec(root, ['ls-files', '--others', '--exclude-standard', '-z']);
  return (changes + added).split('\0').filter(isCaseFile);
}

function assertInSnapshot(root, file) {
  if (file.startsWith('../') || path.isAbsolute(file)) throw new Error('测试文件必须在当前仓库中。');
  const src = path.join(root, file);
  const relative = path.relative(fs.realpathSync(root), fs.realpathSync(src)).split(path.sep).join('/');
  if (relative !== file || !fs.lstatSync(src).isFile()) throw new Error('测试文件必须是仓库内的普通文件。');
  const tracked = gitExec(root, ['--literal-pathspecs', 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', file]);
  if (!tracked.split('\0').includes(file)) throw new Error('测试文件未包含在验证快照中。');
}

export function checkTestSources(cwd, command) {
  const root = resolveRepoRoot(cwd);
  const explicit = explicitTests(root, cwd, command);
  const files = explicit.length ? explicit : gitExec(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0');
  const read = projectReader(root, null);
  for (const file of files) {
    if (!explicit.length && !isCaseFile(file)) continue;
    if (explicit.length) assertInSnapshot(root, file);
    const content = read(file);
    if (content === null) continue;
    scanTestQuality({ file, content, explicit: explicit.length > 0, report: (_id, message, _detail, name, line) => {
      throw new Error(name + ':' + line + ' ' + message);
    } });
  }
}

function testFiles(root, files) {
  const names = Array.isArray(files) ? files : String(files || '').split(',');
  return names.map((name) => {
    const file = name.trim().replaceAll('\\', '/');
    if (!isCaseFile(file) || path.isAbsolute(file) || file.includes(':') || /(?:^|\/)(?:\.{1,2}|\.git)(?:\/|$)/i.test(file)) {
      throw new Error('--test-files 必须指定仓库内的测试文件，使用逗号分隔。');
    }
    assertInSnapshot(root, file);
    return file;
  });
}

function overlayTest(root, temp, file) {
  let target = temp;
  for (const part of file.split('/')) {
    target = path.join(target, part);
    if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('基准中的测试路径含符号链接，无法安全复制用例。');
    }
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(root, file), target);
}

// Export the baseline with a disposable index. Do not reset the caller's
// checkout, install dependencies, or invoke a command from repository config.
export function runRegressionBase(cwd, ref, files, run, command) {
  const root = resolveRepoRoot(cwd);
  if (typeof ref !== 'string' || !ref.trim()) throw new Error('--regression 需要 Git 基准引用。');
  const base = gitExec(root, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim();
  const names = testFiles(root, files);
  if (!names.length) throw new Error('回归验证必须指定测试文件。');
  const explicit = explicitTests(root, cwd, command);
  if ([...changedTests(root, base), ...explicit].some(file => !names.includes(file))) {
    throw new Error('--test-files 必须包含命令指定及相对基准有改动的所有测试文件，以保持两次运行的用例一致。');
  }
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-regression-'));
  try {
    const copy = path.join(temp, 'repo');
    fs.mkdirSync(copy);
    const env = { ...process.env, GIT_INDEX_FILE: path.join(temp, 'index') };
    const options = ['-c', 'core.hooksPath=' + temp];
    gitExec(root, [...options, 'read-tree', base], { env });
    const prefix = copy.split(path.sep).join('/') + '/';
    gitExec(root, [...options, 'checkout-index', '--all', '--prefix=' + prefix], { env });
    for (const file of names) overlayTest(root, copy, file);
    const directory = path.join(copy, path.relative(root, path.resolve(cwd)));
    const result = run(directory);
    const parsed = parseTestResults(result, directory);
    if (!result.status || !parsed?.failing.length || parsed.evidence.failed !== parsed.failing.length) {
      const counts = parsed ? `报告失败 ${parsed.evidence.failed} 项，可匹配 ${parsed.failing.length} 项。` : '未得到可识别的测试报告。';
      throw new Error('基准运行必须报告可识别的失败用例。' + counts + '全通过、跳过或环境错误不能证明回归。');
    }
    return { base, ...parsed };
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

export function matchRegression(previous, current) {
  const passed = new Set(current.passing);
  const failed = new Set(previous.failing);
  if (previous.evidence.format !== current.evidence.format || failed.size !== previous.failing.length ||
      previous.passing.some(name => failed.has(name)) || previous.failing.some(name => !passed.has(name))) {
    throw new Error('基准中失败的每个用例都必须在当前版本以相同名称通过。');
  }
  return { base: previous.base, matched: failed.size };
}
