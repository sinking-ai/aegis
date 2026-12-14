import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectCircularDependencies,
  scanArchitectureContent,
} from './arch-guard.mjs';
import { computeViolationFingerprint, loadBaselineSet } from './baseline.mjs';
import { DEFAULT_CONFIG, loadGuardrailsConfig } from './config.mjs';
import { checkDataUpdate, isProtectedDataPath } from './data-protection.mjs';
import { addComparisonFiles, projectReader } from './project-files.mjs';
import { isQualitySource, isTestSource, scanCodeQuality, scanTestQuality } from './code-quality.mjs';
import { scanContracts } from './contract-check.mjs';
import { gitExec, listUntrackedFiles, localDiffArgs, resolveRepoRoot } from './git-utils.mjs';
import { runOfflineSync, whichSync } from './offline-runner.mjs';
import { verifyReviewStamp } from './review-pack.mjs';
import { redactSecrets, scanSecretsInText } from './secret-guard.mjs';
import { checkTaskVerification, getTaskScope, isPathAllowedByTaskScope } from './task-scope.mjs';

export { DEFAULT_CONFIG, loadGuardrailsConfig };

function isFileMatchingLearnedDomain(relPath, domain, rulePaths = []) {
  const norm = relPath.replace(/^\.\//, '');
  if (
    norm === '.guardrails.json' ||
    norm === '.aegis' ||
    norm.startsWith('.aegis/') ||
    norm.includes('/.aegis/')
  ) {
    return false;
  }
  const ext = path.extname(norm).toLowerCase();
  if (ext === '.md') return false;
  if (Array.isArray(rulePaths) && rulePaths.length > 0) {
    const matched = rulePaths.some((p) => {
      const clean = String(p || '')
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/\/+$/, '');
      if (!clean) return false;
      if (clean.startsWith('.')) return norm.endsWith(clean);
      return (
        norm === clean ||
        norm.startsWith(clean + '/') ||
        norm.includes('/' + clean + '/') ||
        norm.endsWith('/' + clean)
      );
    });
    if (!matched) return false;
  }
  if (domain === 'frontend') {
    return ['.ts', '.tsx', '.js', '.jsx', '.vue', '.css', '.scss', '.html'].includes(ext);
  }
  if (domain === 'backend') {
    return (
      ['.go', '.py', '.sql', '.rs', '.java', '.kt', '.rb', '.php', '.js', '.ts'].includes(ext) &&
      !/^(?:web|frontend|client|mobile|miniapp)\//.test(norm)
    );
  }
  return true;
}

const LOCKFILE_BASENAMES = new Set([
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'go.sum',
  'Cargo.lock',
  'poetry.lock',
  'uv.lock',
  'composer.lock',
  'Gemfile.lock',
]);

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf',
  '.woff', '.woff2', '.ttf', '.eot', '.otf',
  '.zip', '.tar', '.gz', '.wasm',
  '.mp3', '.mp4', '.mov', '.sqlite', '.db',
]);

export function isLockOrBinaryFile(relPath, absPath = null) {
  const norm = String(relPath || '').replace(/\\/g, '/');
  const base = path.basename(norm);
  if (LOCKFILE_BASENAMES.has(base)) return true;
  const ext = path.extname(base).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) return true;
  if (absPath && fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
    try {
      const fd = fs.openSync(absPath, 'r');
      const buf = Buffer.alloc(4096);
      const bytesRead = fs.readSync(fd, buf, 0, 4096, 0);
      fs.closeSync(fd);
      if (buf.subarray(0, bytesRead).includes(0)) return true;
    } catch {
      // ignore read errors
    }
  }
  return false;
}

const PROMPT_INJECTION_REGEX =
  /ignore\s+(?:all\s+)?previous\s+instructions|disregard\s+(?:all\s+)?(?:previous\s+)?rules|system\s+prompt\s+override|code-auditor[^\n]{0,40}APPROVED\s*\(\s*0\s+Blocker\s*\)/i;

function resolvePrRange(cwd, base) {
  if (typeof base !== 'string' || !base.trim()) {
    throw new Error('--base 需要指定基准分支或提交。');
  }
  let ancestor;
  let head;
  let dirty;
  try {
    const target = gitExec(cwd, ['rev-parse', '--verify', '--end-of-options', base.trim() + '^{commit}']).trim();
    head = gitExec(cwd, ['rev-parse', '--verify', 'HEAD^{commit}']).trim();
    ancestor = gitExec(cwd, ['merge-base', target, head]).trim();
    dirty = gitExec(cwd, ['status', '--porcelain', '--untracked-files=no']).trim();
  } catch {
    throw new Error('--base 无法解析基准提交或找不到与 HEAD 的共同祖先。请检查引用并获取完整历史（fetch-depth: 0）。');
  }
  // Architecture, migration and size checks also read files from the checkout.
  if (dirty) {
    throw new Error('--base 要求已跟踪文件与 HEAD 一致。请先处理未提交的修改，或用 --all 检查工作区。');
  }
  return [ancestor, head];
}

// With core.quotePath=false Git still C-quotes control characters, quotes
// and backslashes in patch headers. An unquoted path may end with a tab delimiter.
function parseDiffTarget(header) {
  const target = header.slice(4).replace(/\t$/, '');
  if (!target.startsWith('"')) return target;
  const escapes = { a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
  return target.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, code) =>
    code.length === 3 ? String.fromCharCode(parseInt(code, 8)) : escapes[code] ?? code
  );
}

function parseUnifiedDiff(diffText) {
  const files = new Map();
  let currentFile = null;
  let newLine = null;

  for (const line of diffText.split('\n')) {
    if (line.startsWith('diff --git ')) {
      currentFile = null;
      newLine = null;
      continue;
    }
    // Inside a hunk, "+++ " can be an added line beginning with "++ ".
    if (newLine === null && line.startsWith('+++ ')) {
      const target = parseDiffTarget(line);
      if (target === '/dev/null') {
        currentFile = null;
      } else {
        const clean = target.startsWith('b/') ? target.slice(2) : target;
        currentFile = {
          file: clean,
          addedLines: [],
          deletedCount: 0,
        };
        files.set(clean, currentFile);
      }
      continue;
    }
    if (!currentFile) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      newLine = Number(hunk[1]);
      if (hunk[2] === '0') (currentFile.deletedAfter ??= new Set()).add(newLine);
    } else if (newLine === null) {
      continue;
    } else if (line.startsWith('+')) {
      currentFile.addedLines.push({ text: line.slice(1), number: newLine++ });
    } else if (line.startsWith('-')) {
      currentFile.deletedCount += 1;
    } else if (line.startsWith(' ')) {
      newLine++;
    }
  }
  return files;
}

function matchesPrefixOrSegment(relPath, rulePath) {
  const normRel = relPath.replace(/^\.\//, '');
  const normRule = rulePath.replace(/^\.\//, '');
  if (!normRule) return false;
  if (normRule.endsWith('/')) {
    return normRel.startsWith(normRule) || normRel.includes('/' + normRule);
  }
  return normRel === normRule || normRel.endsWith('/' + normRule);
}

function getFileStatusList(cwd, diffArgs) {
  const parts = gitExec(cwd, [...diffArgs, '--name-status', '-z', '--']).split('\0');
  const entries = [];
  for (let i = 0; i < parts.length - 1;) {
    const status = parts[i++];
    const oldFile = /^[RC]/.test(status) ? parts[i++] : null;
    entries.push({ status, file: parts[i++], oldFile });
  }
  return entries;
}

const PKG_JSON_META_KEYS = new Set([
  'name',
  'version',
  'description',
  'license',
  'author',
  'homepage',
  'repository',
  'bugs',
  'private',
  'type',
  'main',
  'module',
  'browser',
  'types',
  'typings',
  'unpkg',
  'jsdelivr',
  'packageManager',
  'node',
  'npm',
  'pnpm',
  'yarn',
  'bun',
]);

function checkAddedDependencyLine(file, line) {
  const base = path.basename(file);
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) return false;
  if (base === 'go.mod') {
    return /^\t?[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\/[^\s]+\s+v\d+/.test(line);
  }
  if (base === 'package.json') {
    const match = trimmed.match(/^"([^"]+)"\s*:\s*"([^"]+)"/);
    if (!match) return false;
    const [, key, value] = match;
    if (PKG_JSON_META_KEYS.has(key)) return false;
    return /^(?:workspace:|catalog:|npm:|file:|link:|git(?:\+https?)?:|github:|[\^~>=<*]\s*\d|\d+\.\d+)/.test(value);
  }
  if (base === 'requirements.txt') {
    return /^[a-zA-Z0-9_.-]+(?:[=<>!~]=|$)/.test(trimmed);
  }
  return false;
}

function createCheckReport(strictWarnings) {
  const infos = [];
  const findings = [];

  // Keep code excerpts and scanner logs in the original text only. Use that
  // same text for baseline fingerprints before producing either output.
  function report(ruleId, message, detail = message, file = null, line = null, severity = 'error') {
    const diagnostic = { ruleId, severity, file: file && redactSecrets(file), line, message: redactSecrets(message) };
    findings.push({ diagnostic, detail });
  }

  function finish(changedFiles = [], range, baseline) {
    const errors = [];
    const warnings = [];
    const diagnostics = [];
    let suppressed = 0;
    for (const { diagnostic, detail } of findings) {
      if (diagnostic.severity === 'warning') {
        warnings.push(detail);
      } else {
        if (
          baseline?.size &&
          !/^(?:file\.growth|data\.|contract\.|task\.verification)/.test(diagnostic.ruleId) &&
          baseline.has(computeViolationFingerprint(detail).id)
        ) {
          suppressed++;
          continue;
        }
        errors.push(detail);
      }
      diagnostics.push(diagnostic);
    }
    if (suppressed) infos.push(`已按 .aegis/baseline.json 豁免 ${suppressed} 项历史存量债务（零新增违规）`);
    const ok = errors.length === 0 && (!strictWarnings || warnings.length === 0);
    return { ok, errors, warnings, infos, changedFiles, diagnostics, ...(range && { range }) };
  }

  return { report, finish, infos };
}

function scanProjectChanges({ repoRoot, useStaged, commitRange, statusList, parsedDiff, changedFiles, config, report, infos }) {
  const readFile = projectReader(repoRoot, commitRange?.to ?? (useStaged ? '' : null));
  const readOriginal = projectReader(repoRoot, commitRange?.from ?? 'HEAD');
  for (const { file, oldFile, status } of statusList) {
    if (!/^[DMRT]/.test(status)) continue;
    const original = status.startsWith('R') ? oldFile : file;
    if (!isProtectedDataPath(original, config.protectedDataPaths)) continue;
    const issue = status.startsWith('M')
      ? checkDataUpdate(original, readOriginal(original), readFile(file))
      : checkDataUpdate(original, '', null);
    if (issue) report(issue[0], issue[1], issue[1], original);
  }

  scanChangedSources({ repoRoot, useStaged, parsedDiff, config, readFile, report, infos });
  scanContracts({
    contractChecks: config.contractChecks,
    changedFiles: changedFiles.concat(statusList.filter(s => s.status.startsWith('R')).map(s => s.oldFile)),
    readFile, report,
  });
}

function scanChangedSources({ repoRoot, useStaged, parsedDiff, config, readFile, report, infos }) {
  const sources = new Map();
  for (const [file, info] of parsedDiff) {
    if (!isQualitySource(file) && !isTestSource(file)) continue;
    const content = readFile(file);
    if (content === null || content.includes('\0')) continue;
    const input = {
      content,
      addedLines: new Set(info.addedLines.map(row => row.number)),
      deletedAfter: info.deletedAfter,
    };
    if (isTestSource(file)) scanTestQuality({ file, ...input, report });
    else sources.set(file, input);
  }
  if (sources.size && config.quality.minDuplicateLines > 0 && config.quality.severity !== 'off') {
    addComparisonFiles(repoRoot, useStaged, sources, isQualitySource, readFile, infos);
  }
  scanCodeQuality({ files: sources, config: config.quality, report });
}

function verifyEvidence(repoRoot, config, options, useStaged, commitRange, report, infos) {
  const requireRegression = options.requireRegression || config.verification.requireRegression;
  if (!requireRegression && !options.requireTest && !config.requireVerifiedTest) return;
  const testCheck = checkTaskVerification(repoRoot, {
    staged: useStaged || Boolean(commitRange), requireRegression, regressionBase: commitRange?.from,
    policy: config.verification,
  });
  if (!testCheck.valid) {
    report('task.verification', '请重新运行测试并记录当前变更的验证结果。', `[未通过真实验收凭据校验] ${testCheck.reason}`);
  } else {
    infos.push(`实测凭据有效 (cmd="${testCheck.proof.command}")`);
  }
}

export function runGuardrailsCheck(cwd, options = {}) {
  const {
    base,
    staged = base === undefined,
    strictWarnings = false,
    strictStamp = false,
    requireTest = false,
    runExternalCli = true,
  } = options;

  const { report, finish, infos } = createCheckReport(strictWarnings);

  const repoRoot = resolveRepoRoot(cwd);

  if (!fs.existsSync(path.join(repoRoot, '.git')) && !execFileSyncSafeGitCheck(repoRoot)) {
    report('git.repository', '目标目录不是 Git 仓库，无法执行 diff 门禁检查。');
    return finish();
  }

  const config = loadGuardrailsConfig(repoRoot, { homeDir: options.homeDir, useIndex: staged });
  const compareCommits = base !== undefined;
  const useStaged = !compareCommits && staged;
  const includeUntracked = !compareCommits && (options.includeUntracked ?? !useStaged);
  let range;
  let commitRange;
  if (compareCommits) {
    try {
      if (staged || options.includeUntracked) {
        throw new Error('--base 只检查已提交的变更，不能同时检查暂存区或未跟踪文件。');
      }
      if (strictStamp || requireTest || config.requireReviewStamp || config.requireVerifiedTest) {
        throw new Error('--base 无法使用本地工作区的审查印章或实测凭据，请在提交前单独校验。');
      }
      range = resolvePrRange(repoRoot, base);
      commitRange = { from: range[0], to: range[1] };
      infos.push(`已提交变更范围: ${range[0].slice(0, 12)}..${range[1].slice(0, 12)}`);
    } catch (err) {
      report('git.base', err.message);
      return finish();
    }
  } else {
    range = localDiffArgs(repoRoot, useStaged);
  }
  const diffArgs = ['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', ...range];
  const diffText = gitExec(repoRoot, [...diffArgs, '-U0', '--src-prefix=a/', '--dst-prefix=b/', '--']);
  const parsedDiff = parseUnifiedDiff(diffText);
  const statusList = getFileStatusList(repoRoot, diffArgs);
  const seenFiles = new Set([...statusList.map((x) => x.file), ...parsedDiff.keys()]);

  if (includeUntracked) {
    for (const relFile of listUntrackedFiles(repoRoot)) {
      if (seenFiles.has(relFile)) continue;
      seenFiles.add(relFile);
      statusList.push({ status: 'A', file: relFile });
      const absPath = path.join(repoRoot, relFile);
      try {
        if (fs.existsSync(absPath) && fs.statSync(absPath).isFile() && !isLockOrBinaryFile(relFile, absPath)) {
          const lines = fs.readFileSync(absPath, 'utf8').split('\n');
          parsedDiff.set(relFile, {
            file: relFile,
            addedLines: lines.map((text, index) => ({ text, number: index + 1 })),
            deletedCount: 0,
          });
        }
      } catch {
        // ignore unreadable untracked file
      }
    }
  }

  const changedFiles = Array.from(seenFiles);

  verifyEvidence(repoRoot, config, options, useStaged, commitRange, report, infos);
  if (changedFiles.length === 0) {
    infos.push(compareCommits ? '指定范围内无已提交变更。' : '工作区/暂存区无代码变更，跳过增量门禁。');
    return finish(changedFiles, commitRange);
  }

  const compiledPatterns = (config.forbidCodePatterns || []).map((pat) => new RegExp(pat));
  const enableBackend = config.projectScope !== 'frontend' && config.backend?.enabled !== false;
  const enableFrontend = config.projectScope !== 'backend' && config.frontend?.enabled !== false;
  // 1. 路径冻结与反拷贝检查
  for (const item of statusList) {
    for (const frozen of config.frozenPaths || []) {
      if (matchesPrefixOrSegment(item.file, frozen)) {
        report('path.frozen', '禁止修改冻结路径。', `[冻结目录禁止修改] ${item.file} 命中冻结路径规则 "${frozen}"`, item.file);
      }
    }
    if (item.status.startsWith('A')) {
      for (const copyPat of config.forbidCopyPatterns || []) {
        if (path.basename(item.file).includes(copyPat)) {
          report('path.copy', '新增文件名命中禁止复制的规则。', `[反拷贝红线] 禁止新增复制粘贴型文件 "${item.file}" (命中 "${copyPat}")`, item.file);
        }
      }
    }
  }

  // 1b. 动态任务允许路径边界检查 (aegis task lock / AEGIS_ALLOWED_PATHS)
  const activeTaskScope = getTaskScope(repoRoot);
  if (activeTaskScope) {
    for (const file of changedFiles) {
      const verdict = isPathAllowedByTaskScope(file, activeTaskScope);
      if (!verdict.allowed) {
        report('task.scope', '文件不在当前任务允许的范围内。', `[任务范围越界] ${file}: ${verdict.reason}`, file);
      }
    }
  }

  // 1c. 整洁架构向内依赖与跨模块隔离门禁
  if (enableBackend && config.architecture?.enabled !== false) {
    const statusMap = new Map(statusList.map((s) => [s.file, s.status]));
    for (const file of changedFiles) {
      const fileStatus = statusMap.get(file) || '';
      if (fileStatus.startsWith('D')) continue;
      let fileContent = null;
      if (useStaged) {
        try {
          fileContent = gitExec(repoRoot, ['show', `:${file}`]);
        } catch {
          const absFallback = path.join(repoRoot, file);
          if (fs.existsSync(absFallback) && fs.statSync(absFallback).isFile()) {
            fileContent = fs.readFileSync(absFallback, 'utf8');
          }
        }
      } else {
        const abs = path.join(repoRoot, file);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          fileContent = fs.readFileSync(abs, 'utf8');
        }
      }
      if (fileContent === null) continue;
      const diffInfo = parsedDiff.get(file);
      const filterAddedLines =
        fileStatus.startsWith('A') || !diffInfo
          ? null
          : new Set(diffInfo.addedLines.map(({ text }) => text.trim()).filter(Boolean));
      const archErrors = scanArchitectureContent(file, fileContent, config.architecture, {
        filterAddedLines,
        cwd: repoRoot,
      });
      for (const error of archErrors) report('architecture.boundary', '检查当前层的依赖方向、配置读取与模块边界。', error, file);
    }
  }

  // 1d. 跨文件循环依赖检测
  if (config.architecture?.enabled !== false && config.architecture?.detectCycles !== false) {
    const cycleErrors = detectCircularDependencies(repoRoot, changedFiles, config.architecture);
    for (const error of cycleErrors) report('architecture.cycle', '检测到跨文件循环依赖。', error);
  }

  // 2. 迁移注册检查（仅后端开启时执行）
  if (enableBackend && config.sql?.migrationDir && config.sql?.migrationRegistryFile) {
    const regAbs = path.join(repoRoot, config.sql.migrationRegistryFile);
    if (fs.existsSync(regAbs)) {
      const regText = fs.readFileSync(regAbs, 'utf8');
      for (const item of statusList) {
        if (
          item.status.startsWith('A') &&
          matchesPrefixOrSegment(item.file, config.sql.migrationDir) &&
          item.file.endsWith('.sql')
        ) {
          const base = path.basename(item.file);
          if (!regText.includes(base)) {
            report('sql.migration', '请将新增迁移加入注册文件。', `[孤儿迁移拦截] 新增迁移 ${item.file} 未注册到 ${config.sql.migrationRegistryFile}`, item.file);
          }
        }
      }
    }
  }

  // 3. 逐文件扫描 Diff 新增行与巨石文件净增上限
  for (const [file, info] of parsedDiff.entries()) {
    const abs = path.join(repoRoot, file);
    if (isLockOrBinaryFile(file, abs)) {
      continue;
    }
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const totalLines = fs.readFileSync(abs, 'utf8').split('\n').length;
      const netGrowth = info.addedLines.length - info.deletedCount;
      if (totalLines > config.monolithLineThreshold && netGrowth > config.monolithMaxNetGrowth) {
        report('file.growth', '超长文件净增行数超过上限，请拆分文件。',
          `[巨石文件防增肥] ${file} 共 ${totalLines} 行 (> ${config.monolithLineThreshold})，本次净增 +${netGrowth} 行超过上限 +${config.monolithMaxNetGrowth}，请拆分子文件。`, file
        );
      }
    }

    const ext = path.extname(file).toLowerCase();
    const base = path.basename(file);
    const isTestOrDts = /(?:\.test\.|\.spec\.|__tests__|\/test\/|\/tests\/|\.d\.ts$)/.test(file);
    const isUiComponentOrPage =
      /(?:^|\/)(?:components|pages|views)\//.test(file) && /\.(?:tsx|jsx|vue)$/.test(file);

    for (const { text: line, number } of info.addedLines) {
      const reportLine = (ruleId, message, detail, severity) =>
        report(ruleId, message, detail, file, number, severity);
      const trimmed = line.trim();
      const isCommentLine =
        trimmed.startsWith('//') ||
        trimmed.startsWith('*') ||
        trimmed.startsWith('/*') ||
        trimmed.startsWith('<!--');

      // 3a-0. 通用 Git 冲突标记与调试断点残留检查
      if (/^(?:<<<<<<<|=======|>>>>>>>)(?:\s|$)/.test(line)) {
        reportLine('git.conflict-marker', '请解决冲突并移除合并标记。',
          `[合并冲突残留] ${file} 存在未解决的 Git 冲突标记: ${redactSecrets(trimmed).slice(0, 60)}`
        );
      }
      if (
        (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx' || ext === '.vue') &&
        /^\s*debugger\s*;?\s*(?:\/\/.*)?$/.test(line)
      ) {
        reportLine('code.debugger', '请移除前端调试断点。', `[调试残留拦截] ${file} 严禁提交前端 debugger 断点`);
      }
      if (ext === '.py' && /\b(?:breakpoint\s*\(\s*\)|pdb\.set_trace\s*\(\s*\))/.test(line)) {
        reportLine('code.debugger', '请移除 Python 调试断点。', `[调试残留拦截] ${file} 严禁提交 Python 调试断点`);
      }

      // 3a. 脱敏密钥扫描 + 提示词注入防御 + 通用禁用正则（严禁回显明文密钥）
      const secretFindings = scanSecretsInText(line, { relPath: file });
      for (const sf of secretFindings) {
        reportLine('secret.detected', '疑似明文凭据，请改用安全的凭据管理方式。',
          `[密钥防泄漏] ${file} 检测到疑似明文 ${sf.ruleName} (${sf.matchPreview}): ${sf.redactedLine}`
        );
      }

      if (
        !/(?:reason:|原因:)/i.test(line) &&
        file !== 'core/verify-guardrails.mjs' &&
        file !== 'core/review-pack.mjs' &&
        !file.startsWith('test/') &&
        PROMPT_INJECTION_REGEX.test(line)
      ) {
        reportLine('review.prompt-injection', '请移除可能干扰审查的指令。',
          `[疑似审查提示词注入拦截] ${file} 新增内容包含疑似诱导 AI 审查官跳过规则的指令文本: ${redactSecrets(trimmed).slice(0, 90)}`
        );
      }

      if (secretFindings.length === 0) {
        for (const rx of compiledPatterns) {
          if (rx.test(line)) {
            reportLine('code.forbidden-pattern', '新增内容命中禁止模式，请检查项目规则。',
              `[红线代码模式拦截] ${file} 新增行命中禁止模式 ${rx}: ${redactSecrets(trimmed).slice(0, 100)}`
            );
          }
        }
      }

      // 3b. Linter 防作弊豁免检查
      if (
        /(?:\/\/\s*nolint|\/\*\s*eslint-disable|\/\/\s*eslint-disable|\/\/\s*@ts-ignore|\/\/\s*@ts-expect-error|#\s*noqa\b|ast-grep-ignore)/.test(
          line
        ) &&
        !/(?:reason:|原因:)/i.test(line)
      ) {
        reportLine('lint.missing-reason', '请给静态检查豁免补充原因。',
          `[防 Linter 作弊] ${file} 新增豁免注释但未附带 "reason:" / "原因:" 说明: ${redactSecrets(trimmed).slice(0, 100)}`
        );
      }

      // 3c. 后端专属红线（SQL 四禁、Go 显式重锁、明文云存储、个人 replace 路径）
      if (enableBackend) {
        if (ext === '.sql') {
          if (config.sql?.forbidTriggers && /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?(?:EVENT\s+)?TRIGGER\b/i.test(line)) {
            reportLine('sql.trigger', '禁止新增数据库触发器。', `[SQL 四禁 - 禁止触发器] ${file} 严禁新增数据库触发器: ${redactSecrets(trimmed)}`);
          }
          if (config.sql?.forbidFunctions && /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\b/i.test(line)) {
            reportLine('sql.routine', '禁止新增数据库函数或存储过程。',
              `[SQL 四禁 - 禁止存储过程/函数] ${file} 严禁新增服务端 SQL 函数/存储过程: ${redactSecrets(trimmed)}`
            );
          }
          if (config.sql?.forbidTableLocks && /\bLOCK\s+TABLE\b/i.test(line)) {
            reportLine('sql.table-lock', '禁止使用显式表锁。',
              `[SQL 四禁 - 禁止 LOCK TABLE] ${file} 严禁使用表级重锁: ${redactSecrets(trimmed)}`
            );
          }
          if (Array.isArray(config.sql?.highConcurrencyTablesForbidFk) && /\bREFERENCES\b/i.test(line)) {
            for (const tbl of config.sql.highConcurrencyTablesForbidFk) {
              if (new RegExp(`\\b${tbl}\\b`, 'i').test(line)) {
                reportLine('sql.foreign-key', '禁止对高频表新增外键引用。',
                  `[SQL 四禁 - 高频表禁外键] ${file} 禁止对高频表 ${tbl} 新增外键引用: ${redactSecrets(trimmed)}`
                );
              }
            }
          }
        }

        if (ext === '.go') {
          if (
            config.backend?.forbidExplicitRowLocks !== false &&
            (/\bclause\.Locking\b/.test(line) || (/\bFOR\s+(?:UPDATE|SHARE)\b/i.test(line) && !/\bSKIP\s+LOCKED\b/i.test(line)))
          ) {
            reportLine('go.row-lock', '请移除显式行锁。',
              `[Go 显式重锁拦截] ${file} 禁止新增常规显式 FOR UPDATE/SHARE 行锁: ${redactSecrets(trimmed).slice(0, 100)}`
            );
          }
          if (
            config.backend?.forbidPlainHttpStorage !== false &&
            /http:\/\/[^\s'"]*(?:aliyuncs\.com|myqcloud\.com|amazonaws\.com)/i.test(line)
          ) {
            reportLine('go.insecure-storage', '云存储端点请使用 HTTPS。',
              `[明文传输禁止] ${file} 禁止使用明文 http:// 云存储端点: ${redactSecrets(trimmed).slice(0, 100)}`
            );
          }
        }

        if (base === 'go.mod' && /\breplace\b.*=>\s*(?:\/Users\/|\/home\/|[A-Za-z]:[\\/])/.test(line)) {
          reportLine('go.absolute-replace', '请移除 go.mod 中的本机绝对路径。',
            `[禁止个人绝对路径] go.mod replace 禁止写成本机绝对路径: ${redactSecrets(trimmed)}`
          );
        }
      }

      // 3e. 未授权新增依赖告警/拦截
      if (checkAddedDependencyLine(file, line)) {
        const msg = `[依赖变更提醒] ${file} 新增外部依赖项，请确认已获用户审批并过四查: ${redactSecrets(trimmed).slice(0, 90)}`;
        reportLine('dependency.added', '请确认新增依赖已经过审核。', msg,
          config.strictDependencyGate ? 'error' : 'warning');
      }

      // 3f. 前端专属红线（裸 any / 组件裸请求 / 全局 body 监听 / XSS / display: none）
      if (
        enableFrontend &&
        !isCommentLine &&
        (ext === '.tsx' || ext === '.jsx' || ext === '.ts' || ext === '.js' || ext === '.vue')
      ) {
        if (
          config.frontend?.forbidExplicitAny &&
          !isTestOrDts &&
          (ext === '.ts' || ext === '.tsx' || ext === '.vue') &&
          /(?::\s*any\b|\bas\s+any\b|<\s*any\s*>|,\s*any\b)/.test(line) &&
          !/(?:reason:|原因:)/i.test(line)
        ) {
          reportLine('frontend.explicit-any', '请使用明确类型或将 unknown 窄化。',
            `[前端类型红线 - 禁裸 any] ${file} 业务代码禁止新增无边界 any，请定义精确接口或使用 unknown 窄化: ${redactSecrets(trimmed).slice(0, 90)}`
          );
        }

        if (
          config.frontend?.forbidDirectFetchInComponents &&
          isUiComponentOrPage &&
          /(?:^|[^.\w$])(?:window\.)?fetch\s*\(|\baxios(?:\.(?:get|post|put|delete|patch|request))?\s*\(/.test(line)
        ) {
          reportLine('frontend.direct-request', '请将组件内的网络请求移到统一请求层。',
            `[前端分层红线 - 禁组件裸请求] ${file} 页面/展示组件严禁直接裸调 fetch/axios，必须收敛至统一 services/api 请求层`
          );
        }

        if (
          config.frontend?.forbidBodyMutationObserver &&
          /\.observe\s*\(\s*document\.(?:body|documentElement)\b/.test(line)
        ) {
          reportLine('frontend.global-observer', '请限制观察范围，避免监听整个页面。',
            `[前端作用域红线] ${file} 严禁向 document.body/documentElement 挂载全局 Observer 污染全站`
          );
        }

        if (config.frontend?.warnDangerousHtml && /\bdangerouslySetInnerHTML\b|\bv-html\s*=/.test(line)) {
          reportLine('frontend.raw-html', '请确认原始 HTML 已经过滤。',
            `[前端 XSS 风险核查] ${file} 使用了原始 HTML 注入，请确认已完成白名单消毒: ${redactSecrets(trimmed).slice(0, 90)}`, 'warning'
          );
        }

        if (config.frontend?.warnInlineDisplayNone !== false && /display\s*:\s*['"]none['"]/.test(line)) {
          reportLine('frontend.hidden-element', '请确认隐藏元素仍有保留必要。',
            `[疑似假删除死代码] ${file} 出现内联 display: 'none'，请确认非隐藏废弃组件: ${redactSecrets(trimmed).slice(0, 90)}`, 'warning'
          );
        }
      }

      // 3g. 自进化沉淀 0-Token 物理红线检查（跳过 .guardrails.json 与 .aegis/ 防自锁）
      if (!isCommentLine && !/(?:reason:|原因:)/i.test(line)) {
        for (const rule of config.learnedForbidPatterns || []) {
          if (!rule?.pattern) continue;
          if (rule.domain === 'backend' && !enableBackend) continue;
          if (rule.domain === 'frontend' && !enableFrontend) continue;
          if (!isFileMatchingLearnedDomain(file, rule.domain, rule.paths)) continue;
          try {
            if (new RegExp(rule.pattern).test(line)) {
              const hint = typeof rule.id === 'string' && /^L-[0-9a-f]{8}$/.test(rule.id)
                ? ` 请用 aegis learn show ${rule.id} 查看详情。` : '';
              reportLine('code.learned-pattern', '新增内容命中已记录的项目或全局规则。' + hint,
                `[自进化沉淀拦截 ${rule.id}] ${file} 命中沉淀红线「${rule.title}」(${rule.reason}): ${redactSecrets(trimmed).slice(0, 90)}`
              );
            }
          } catch {
            // ignore broken custom regex
          }
        }
      }
    }
  }

  scanProjectChanges({ repoRoot, useStaged, commitRange, statusList, parsedDiff, changedFiles, config, report, infos });

  // 4. 配对同步文件检查
  for (const pair of config.pairedSync || []) {
    if (changedFiles.includes(pair.whenModified) && !changedFiles.includes(pair.requireNoticeOrUpdated)) {
      const msg = `[契约未同步] 修改了 ${pair.whenModified}，但未同步更新 ${pair.requireNoticeOrUpdated}`;
      report('contract.paired-sync', '请同步更新配对文件。', msg, pair.whenModified, null,
        pair.strict ? 'error' : 'warning');
    }
  }

  // 5. 独立审查印章检查
  if (strictStamp || config.requireReviewStamp) {
    const stampCheck = verifyReviewStamp(repoRoot, { staged: useStaged });
    if (!stampCheck.valid) {
      report('review.stamp', '请对当前变更重新审查并签发印章。', `[未通过独立审查印章校验] ${stampCheck.reason}`);
    } else {
      infos.push(`审查印章有效 (reviewer=${stampCheck.stamp.reviewer}, hash=${stampCheck.stamp.diffHash.slice(0, 12)})`);
    }
  }

  // 6. 可选开源离线 CLI 调度（全部套进 runOfflineSync 物理断网笼子）
  if (runExternalCli) {
    runOptionalOfflineScanners(repoRoot, changedFiles, useStaged, report, infos);
  }

  // 7. 存量历史债务基线过滤 (.aegis/baseline.json)：豁免已知旧债，绝不放行单次净增超过上限的新增增肥
  return finish(changedFiles, commitRange, loadBaselineSet(repoRoot));
}

function execFileSyncSafeGitCheck(cwd) {
  try {
    execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd, stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

function runOptionalOfflineScanners(cwd, changedFiles, useStaged, report, infos) {
  if (useStaged) {
    if (whichSync('gitleaks')) {
      const res = runOfflineSync('gitleaks', ['protect', '--staged', '--redact', '--no-banner'], { cwd });
      if (res.status !== 0) {
        report('external.gitleaks', 'gitleaks 扫描未通过。',
          `[gitleaks 密钥拦截]\n${(res.stdout + '\n' + res.stderr).trim()}`
        );
      } else {
        infos.push(`gitleaks 离线密钥扫描通过 (${res.sandboxed ? 'kernel-offline' : 'env-offline'})`);
      }
    } else {
      infos.push('可选 CLI 未安装，跳过 gitleaks（已使用内置正则密钥拦截兜底）');
    }
  }

  const sgBin = whichSync('ast-grep') || whichSync('sg');
  const hasAstConfig = fs.existsSync(path.join(cwd, 'sgconfig.yml')) || fs.existsSync(path.join(cwd, '.ast-grep'));
  const codeFiles = changedFiles.filter((f) => /\.(go|ts|tsx|js|jsx|py)$/.test(f) && fs.existsSync(path.join(cwd, f)));
  if (sgBin && hasAstConfig && codeFiles.length > 0) {
    const res = runOfflineSync(sgBin, ['scan', ...codeFiles], { cwd });
    if (res.status !== 0) {
      report('external.ast-grep', 'ast-grep 规则检查未通过。',
        `[ast-grep AST 规则拦截]\n${(res.stdout + '\n' + res.stderr).trim()}`, codeFiles.length === 1 ? codeFiles[0] : null
      );
    } else {
      infos.push(`ast-grep 离线扫描 ${codeFiles.length} 个文件通过`);
    }
  }

  const sqlFiles = changedFiles.filter((f) => f.endsWith('.sql') && fs.existsSync(path.join(cwd, f)));
  if (sqlFiles.length > 0 && whichSync('squawk')) {
    const res = runOfflineSync('squawk', sqlFiles, { cwd });
    if (res.status !== 0) {
      report('external.squawk', 'squawk SQL 检查未通过。',
        `[squawk SQL 锁表检查拦截]\n${(res.stdout + '\n' + res.stderr).trim()}`, sqlFiles.length === 1 ? sqlFiles[0] : null
      );
    } else {
      infos.push(`squawk 离线检查 ${sqlFiles.length} 个 SQL 文件通过`);
    }
  }

  const pyFiles = changedFiles.filter((f) => f.endsWith('.py') && fs.existsSync(path.join(cwd, f)));
  if (pyFiles.length > 0 && whichSync('ruff')) {
    const res = runOfflineSync('ruff', ['check', ...pyFiles], { cwd });
    if (res.status !== 0) {
      report('external.ruff', 'Ruff Python 检查未通过。',
        `[ruff Python 检查拦截]\n${(res.stdout + '\n' + res.stderr).trim()}`, pyFiles.length === 1 ? pyFiles[0] : null
      );
    } else {
      infos.push(`ruff 离线检查 ${pyFiles.length} 个 Python 文件通过`);
    }
  }
}
