import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { computeDiffHash, resolveGitDir } from './review-pack.mjs';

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

  const tightenedAllowed = envAllowed.filter((p) =>
    fileScope.allowedPaths.some(
      (fp) => matchScopeRule(p, fp) || matchScopeRule(fp, p)
    )
  );
  return {
    ...fileScope,
    name: env.AEGIS_TASK_NAME ? String(env.AEGIS_TASK_NAME) : fileScope.name,
    allowedPaths: tightenedAllowed.length > 0 ? tightenedAllowed : ['__AEGIS_EMPTY_INTERSECTION__'],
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

  for (const allow of scope.allowedPaths) {
    if (allow === '__AEGIS_EMPTY_INTERSECTION__') continue;
    if (matchScopeRule(normRel, allow)) {
      return { allowed: true, matchedRule: allow };
    }
  }

  return {
    allowed: false,
    reason: `不在当前任务「${scope.name || 'active'}」允许写入的 allowed_paths [${scope.allowedPaths.join(', ')}] 内`,
  };
}

export function recordTaskVerification(cwd, options = {}) {
  const command = String(options.command || '').trim();
  if (!command) {
    throw new Error('请提供要记录实测凭据的验证命令，例如: aegis task verify -- "npm test"');
  }

  const res = spawnSync(command, {
    cwd,
    shell: true,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });

  const proofPath = getTaskVerifyPath(cwd);
  if (res.status !== 0) {
    if (fs.existsSync(proofPath)) {
      fs.unlinkSync(proofPath);
    }
    return {
      ok: false,
      exitCode: res.status ?? 1,
      proofPath,
      proof: null,
      stdout: res.stdout || '',
      stderr: res.stderr || '',
    };
  }

  const stagedHash = computeDiffHash(cwd, { staged: true });
  const worktreeHash = computeDiffHash(cwd, { staged: false });
  const proof = {
    version: 1,
    command,
    exitCode: 0,
    stagedHash,
    worktreeHash,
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

  const currentHash = computeDiffHash(cwd, { staged });
  const matches = currentHash === proof.stagedHash || currentHash === proof.worktreeHash;
  if (!matches) {
    return {
      valid: false,
      reason: '代码在最近一次实测通过后又发生了修改，请重新运行 aegis task verify -- "<测试命令>"',
      proof,
    };
  }

  return {
    valid: true,
    reason: '实测通过凭据有效且匹配当前代码 Diff',
    proof,
  };
}
