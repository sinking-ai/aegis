import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';

export function gitExec(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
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

export function computeDiffHash(cwd, { staged = true } = {}) {
  const status = gitExec(cwd, ['status', '--porcelain']);
  let diff = '';
  if (staged || !hasHeadCommit(cwd)) {
    diff = gitExec(cwd, ['diff', '--cached', '--no-color']);
  } else {
    diff = gitExec(cwd, ['diff', 'HEAD', '--no-color']);
  }

  const relevantStatus = staged
    ? status
        .split('\n')
        .filter((line) => line.length >= 2 && line[0] !== ' ' && line[0] !== '?')
        .join('\n')
    : status;

  return crypto
    .createHash('sha256')
    .update(relevantStatus + '\n---\n' + diff, 'utf8')
    .digest('hex');
}
