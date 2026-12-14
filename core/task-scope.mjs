import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { computeVerificationHash, resolveGitDir } from './git-utils.mjs';
import { loadGuardrailsConfig } from './config.mjs';
import { isTestCommand, parseTestResults, validEvidence } from './verification-results.mjs';
import { checkTestSources, matchRegression, runRegressionBase } from './regression.mjs';

function normalizeRulePath(rule) {
  const cleaned = String(rule || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
  if (!cleaned || cleaned === '.' || cleaned === '/' || cleaned.startsWith('..') || cleaned.includes('/../')) {
    throw new Error(`非法路径边界规则 "${rule}"：必须是仓库内相对路径，禁止为空或使用 ".." 越界`);
  }
  return cleaned;
}

function normalizeRelFile(relPath) {
  return String(relPath || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
}

function parseRuleList(input) {
  if (!input) return [];
  const rawList = Array.isArray(input) ? input : String(input).split(',');
  const out = [];
  for (const item of rawList) {
    for (const part of String(item).split(',')) {
      const trimmed = part.trim();
      if (trimmed) out.push(normalizeRulePath(trimmed));
    }
  }
  return Array.from(new Set(out));
}

function matchScopeRule(normRel, rule) {
  if (!rule) return false;
  if (rule.includes('*')) {
    const escaped = rule
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '__DOUBLE_STAR__')
      .replace(/\*/g, '[^/]*')
      .replace(/__DOUBLE_STAR__/g, '.*');
    return new RegExp(`^${escaped}$`).test(normRel);
  }
  return normRel === rule || normRel.startsWith(`${rule}/`);
}

function intersectAllowedPaths(filePaths, envPaths) {
  const paths = new Set();
  let needsGroups = false;
  for (const envRule of envPaths) {
    for (const fileRule of filePaths) {
      if (fileRule === envRule || (!fileRule.includes('*') && matchScopeRule(envRule, fileRule))) {
        paths.add(envRule);
      } else if (!envRule.includes('*') && matchScopeRule(fileRule, envRule)) {
        paths.add(fileRule);
      } else if (fileRule.includes('*') || envRule.includes('*')) {
        // 交叉通配模式不一定能合并为一条规则。这里只展示约束，校验时用真实路径分别匹配。
        const filePrefix = fileRule.split('*', 1)[0];
        const envPrefix = envRule.split('*', 1)[0];
        if (!filePrefix.startsWith(envPrefix) && !envPrefix.startsWith(filePrefix)) continue;
        paths.add(`${fileRule} ∩ ${envRule}`);
        needsGroups = true;
      }
    }
  }
  return {
    allowedPaths: paths.size ? [...paths] : ['__AEGIS_EMPTY_INTERSECTION__'],
    ...(needsGroups ? { allowedPathGroups: [filePaths, envPaths] } : {}),
  };
}

export function getTaskScopePath(cwd) {
  const gitDir = resolveGitDir(cwd);
  if (gitDir) {
    return path.join(gitDir, '.aegis-task-scope.json');
  }
  return path.join(cwd, '.aegis', 'active-task.json');
}

export function getTaskVerifyPath(cwd) {
  const gitDir = resolveGitDir(cwd);
  if (gitDir) {
    return path.join(gitDir, '.aegis-verify.json');
  }
  return path.join(cwd, '.aegis', 'last-verify.json');
}

export function lockTaskScope(cwd, options = {}) {
  const allowedPaths = parseRuleList(options.allowedPaths || options.allow);
  if (allowedPaths.length === 0) {
    throw new Error('锁定任务边界必须至少指定一条 --allow <path1,path2> 允许写入路径');
  }
  const forbiddenPaths = parseRuleList(options.forbiddenPaths || options.forbid);
  const scope = {
    version: 1,
    name: String(options.name || 'active-task').trim() || 'active-task',
    type: String(options.type || 'task').trim() || 'task',
    allowedPaths,
    forbiddenPaths,
    lockedAt: new Date().toISOString(),
  };
  const scopePath = getTaskScopePath(cwd);
  fs.mkdirSync(path.dirname(scopePath), { recursive: true });
  fs.writeFileSync(scopePath, JSON.stringify(scope, null, 2) + '\n', 'utf8');
  return { scopePath, scope };
}

export function getTaskScope(cwd, options = {}) {
  const env = options.env || process.env;
  let fileScope = null;
  const scopePath = getTaskScopePath(cwd);
  if (fs.existsSync(scopePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(scopePath, 'utf8'));
      if (parsed && Array.isArray(parsed.allowedPaths) && parsed.allowedPaths.length > 0) {
        fileScope = {
          version: parsed.version || 1,
          name: parsed.name || 'active-task',
          type: parsed.type || 'task',
          allowedPaths: parsed.allowedPaths,
          forbiddenPaths: Array.isArray(parsed.forbiddenPaths) ? parsed.forbiddenPaths : [],
          lockedAt: parsed.lockedAt || null,
          source: 'file',
        };
      }
    } catch {
      fileScope = null;
    }
  }

  const envAllowRaw = String(env.AEGIS_ALLOWED_PATHS || '').trim();
  if (!envAllowRaw) return fileScope;

  const envAllowed = parseRuleList(envAllowRaw);
  const envForbidden = parseRuleList(env.AEGIS_FORBIDDEN_PATHS || '');
  if (!fileScope) {
    return {
      version: 1,
      name: String(env.AEGIS_TASK_NAME || 'env-scoped-task'),
      type: String(env.AEGIS_TASK_TYPE || 'task'),
      allowedPaths: envAllowed,
      forbiddenPaths: envForbidden,
      lockedAt: null,
      source: 'env',
    };
  }

  return {
    ...fileScope,
    name: env.AEGIS_TASK_NAME ? String(env.AEGIS_TASK_NAME) : fileScope.name,
    ...intersectAllowedPaths(fileScope.allowedPaths, envAllowed),
    forbiddenPaths: Array.from(new Set([...(fileScope.forbiddenPaths || []), ...envForbidden])),
    source: 'file+env',
  };
}

export function unlockTaskScope(cwd) {
  const scopePath = getTaskScopePath(cwd);
  if (fs.existsSync(scopePath)) {
    fs.unlinkSync(scopePath);
    return { removed: true, scopePath };
  }
  return { removed: false, scopePath };
}

export function isPathAllowedByTaskScope(relPath, scope) {
  if (!scope || !Array.isArray(scope.allowedPaths) || scope.allowedPaths.length === 0) {
    return { allowed: true };
  }
  if (path.isAbsolute(String(relPath || ''))) {
    return { allowed: false, reason: '禁止写入仓库根目录之外的路径' };
  }
  const normRel = normalizeRelFile(relPath);
  if (!normRel || normRel === '..' || normRel.startsWith('../')) {
    return { allowed: false, reason: '禁止写入仓库根目录之外的路径' };
  }

  // 允许 .git 内部或 .aegis 元数据（learned rule 等除外业务码由 learn 自管，此处仍遵循白名单）
  for (const forb of scope.forbiddenPaths || []) {
    if (matchScopeRule(normRel, forb)) {
      return {
        allowed: false,
        matchedRule: forb,
        reason: `命中当前任务显式禁区 (${forb})`,
      };
    }
  }

  const groups = scope.allowedPathGroups || [scope.allowedPaths];
  const matches = groups.map((rules) =>
    rules.find((rule) => rule !== '__AEGIS_EMPTY_INTERSECTION__' && matchScopeRule(normRel, rule))
  );
  if (matches.length && matches.every(Boolean)) {
    return { allowed: true, matchedRule: matches.join(' ∩ ') };
  }

  return {
    allowed: false,
    reason: `不在当前任务「${scope.name || 'active'}」允许写入的 allowed_paths [${scope.allowedPaths.join(', ')}] 内`,
  };
}

function testRunner(command) {
  const env = { ...process.env };
  for (const key of ['NODE_TEST_CONTEXT', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE']) delete env[key];
  return (cwd) => spawnSync(command, {
    cwd, env, shell: true, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024,
  });
}

function verificationFailure(res, results, policy, changed, proofPath) {
  const insufficient = res.status === 0 && !validEvidence(results?.evidence, policy);
  if (!changed && !insufficient && res.status === 0) return null;
  return {
    ok: false,
    exitCode: res.status || 1,
    proofPath,
    proof: null,
    stdout: res.stdout || '',
    stderr: (res.stderr || '') + (changed ? '验证期间工作区内容发生变化，请重新运行测试。\n' : '') +
      (insufficient ? `无法确认至少 ${policy.minPassedTests} 项测试通过，请检查测试报告、失败或跳过的用例。\n` : ''),
  };
}

export function recordTaskVerification(cwd, options = {}) {
  const command = String(options.command || '').trim();
  if (!command) {
    throw new Error('请提供要记录实测凭据的验证命令，例如: aegis task verify -- "npm test"');
  }

  const proofPath = getTaskVerifyPath(cwd);
  fs.rmSync(proofPath, { force: true });
  const policy = loadGuardrailsConfig(cwd, options).verification;
  if (!isTestCommand(command, policy)) {
    throw new Error('请使用单条测试命令，例如 node --test、npm test、go test -v 或 pytest。自定义命令需要配置 verification.allowedCommands。');
  }
  const snapshotHash = computeVerificationHash(cwd);
  if (options.staged && computeVerificationHash(cwd, { staged: true }) !== snapshotHash) {
    throw new Error('暂存区与工作区内容不同，无法对暂存版本执行测试。请先核对未暂存和未跟踪的文件。');
  }

  const run = testRunner(command);
  if (!options.regression && (policy.requireRegression || options.testFiles)) {
    throw new Error('请使用 --regression <ref> --test-files <测试文件> 验证修复前后的行为。');
  }
  checkTestSources(cwd, command);
  const previous = options.regression && runRegressionBase(cwd, options.regression, options.testFiles, run, command);
  const res = run(cwd);
  const changed = res.status === 0 && computeVerificationHash(cwd) !== snapshotHash;
  const results = parseTestResults(res, cwd);
  const failure = verificationFailure(res, results, policy, changed, proofPath);
  if (failure) return failure;

  const proof = {
    version: 3,
    evidence: results.evidence,
    ...(previous ? { regression: matchRegression(previous, results) } : {}),
    command,
    exitCode: 0,
    snapshotHash,
    verifiedAt: new Date().toISOString(),
  };

  fs.mkdirSync(path.dirname(proofPath), { recursive: true });
  fs.writeFileSync(proofPath, JSON.stringify(proof, null, 2) + '\n', 'utf8');

  return {
    ok: true,
    exitCode: 0,
    proofPath,
    proof,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
  };
}

function validRegression(regression, base) {
  return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(regression?.base) &&
    Number.isSafeInteger(regression.matched) && regression.matched > 0 &&
    (!base || base === regression.base);
}

export function checkTaskVerification(cwd, options = {}) {
  const { staged = true } = options;
  const proofPath = getTaskVerifyPath(cwd);
  if (!fs.existsSync(proofPath)) {
    return {
      valid: false,
      reason: '未找到实测通过凭据 (.git/.aegis-verify.json)，请先运行 aegis task verify -- "<测试命令>"',
      proof: null,
    };
  }

  let proof;
  try {
    proof = JSON.parse(fs.readFileSync(proofPath, 'utf8'));
  } catch {
    return {
      valid: false,
      reason: '实测凭据文件损坏，请重新运行 aegis task verify -- "<测试命令>"',
      proof: null,
    };
  }

  const policy = options.policy ?? loadGuardrailsConfig(cwd, { ...options, useIndex: staged }).verification;
  if (proof?.version !== 3 || proof.exitCode !== 0 || !proof.snapshotHash ||
      !isTestCommand(proof.command, policy) || !validEvidence(proof.evidence, policy)) {
    return { valid: false, reason: '实测凭据已过期或损坏，请重新运行 aegis task verify。', proof: null };
  }
  if ((options.requireRegression || policy.requireRegression) &&
      (!validRegression(proof.regression, options.regressionBase) || proof.regression.matched > proof.evidence.passed)) {
    return { valid: false, reason: '缺少与基准匹配的回归实测凭据，请运行 aegis task verify --regression。', proof };
  }
  if (computeVerificationHash(cwd, { staged }) !== proof.snapshotHash) {
    return {
      valid: false,
      reason: staged
        ? '暂存区与实测通过的工作区内容不同，请核对暂存内容或重新运行测试。'
        : '工作区内容在最近一次实测通过后发生了变化，请重新运行测试。',
      proof,
    };
  }

  return {
    valid: true,
    reason: '实测通过凭据有效且匹配当前代码 Diff',
    proof,
  };
}
