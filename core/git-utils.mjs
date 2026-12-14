import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function safeRealpath(target) {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

export function resolveRepoRoot(cwd) {
  const start = path.resolve(cwd || process.cwd());
  const stopBoundaries = new Set([
    path.resolve(os.tmpdir()),
    safeRealpath(os.tmpdir()),
    path.resolve(os.homedir()),
    safeRealpath(os.homedir()),
  ]);

  let cursor = start;
  while (cursor) {
    if (stopBoundaries.has(cursor) || stopBoundaries.has(safeRealpath(cursor))) {
      break;
    }
    try {
      if (fs.existsSync(path.join(cursor, '.git'))) {
        return cursor;
      }
    } catch {
      // ignore permission errors while walking up
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
  return start;
}

export function gitExec(cwd, args, { env, encoding = 'utf8' } = {}) {
  return execFileSync('git', args, {
    cwd,
    env,
    encoding,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 20 * 1024 * 1024,
  });
}

export function listUntrackedFiles(cwd) {
  try {
    const out = gitExec(cwd, ['ls-files', '--others', '--exclude-standard', '-z']);
    return out.split('\0').filter(Boolean);
  } catch {
    return [];
  }
}

export function resolveGitDir(cwd) {
  try {
    const out = gitExec(cwd, ['rev-parse', '--git-dir']).trim();
    return path.resolve(cwd, out);
  } catch {
    return null;
  }
}

export function hasHeadCommit(cwd) {
  try {
    gitExec(cwd, ['rev-parse', '--verify', 'HEAD']);
    return true;
  } catch {
    return false;
  }
}

// Before the first commit, compare the working tree against the empty tree.
// An empty stdin computes its ID for this repository's hash format without writing it.
export function localDiffArgs(cwd, staged) {
  if (staged) return ['--cached'];
  return [hasHeadCommit(cwd) ? 'HEAD' : gitExec(cwd, ['hash-object', '-t', 'tree', '--stdin']).trim()];
}

// Unlike session change detection, a test proof must survive git add of the
// exact same content. Compare both views to the same tree, without status flags.
export function computeVerificationHash(cwd, { staged = false } = {}) {
  const root = resolveRepoRoot(cwd);
  const base = hasHeadCommit(root)
    ? gitExec(root, ['rev-parse', 'HEAD^{tree}']).trim()
    : gitExec(root, ['hash-object', '-t', 'tree', '--stdin']).trim();
  const args = [
    'diff', '--full-index', '--no-prefix', '--no-renames', '--no-color', '--no-ext-diff',
    '--no-textconv', '--ignore-submodules=none', ...(staged ? ['--cached'] : []), base, '--',
  ];
  const digest = (env) => {
    const diff = gitExec(root, args, { env, encoding: 'buffer' });
    return crypto.createHash('sha256').update(base).update('\0').update(diff).digest('hex');
  };
  if (staged || !gitExec(root, ['ls-files', '--others', '--exclude-standard', '-z'])) {
    return digest();
  }

  // Make untracked files visible to git diff without staging them in the user's index.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aegis-verify-'));
  try {
    const index = path.resolve(root, gitExec(root, ['rev-parse', '--git-path', 'index']).trimEnd());
    const env = { ...process.env, GIT_INDEX_FILE: path.join(tmp, 'index') };
    if (fs.existsSync(index)) fs.copyFileSync(index, env.GIT_INDEX_FILE);
    gitExec(root, ['-c', `core.hooksPath=${tmp}`, 'add', '--intent-to-add', '--all', '--', '.'], { env });
    return digest(env);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export function computeDiffHash(cwd, { staged = true } = {}) {
  const status = gitExec(cwd, ['status', '--porcelain']);
  const diff = gitExec(cwd, ['diff', ...localDiffArgs(cwd, staged), '--no-color', '--']);

  const relevantStatus = staged
    ? status
        .split('\n')
        .filter((line) => line.length >= 2 && line[0] !== ' ' && line[0] !== '?')
        .join('\n')
    : status;

  const untrackedDigest = staged
    ? ''
    : listUntrackedFiles(cwd)
        .map((rel) => {
          const abs = path.join(cwd, rel);
          try {
            const st = fs.statSync(abs);
            if (!st.isFile()) return `untracked:${rel}:nonfile`;
            if (st.size <= 2 * 1024 * 1024) {
              const sha = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
              return `untracked:${rel}:${st.size}:${sha}`;
            }
            return `untracked:${rel}:${st.size}:${Math.trunc(st.mtimeMs)}`;
          } catch {
            return `untracked:${rel}:missing`;
          }
        })
        .join('\n');

  return crypto
    .createHash('sha256')
    .update(relevantStatus + '\n---\n' + diff + (untrackedDigest ? '\n---\n' + untrackedDigest : ''), 'utf8')
    .digest('hex');
}
