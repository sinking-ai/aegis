import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkTaskVerification, getTaskScope } from './task-scope.mjs';

function gitExec(cwd, args) {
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

export function getStampPath(cwd) {
  const gitDir = resolveGitDir(cwd);
  if (!gitDir) return null;
  return path.join(gitDir, '.aegis-stamp');
}

export function writeReviewStamp(cwd, options = {}) {
  const {
    staged = true,
    reviewer = 'code-auditor',
    notes = 'APPROVED (0 Blocker)',
    requireTest = false,
  } = options;
  const stampPath = getStampPath(cwd);
  if (!stampPath) {
    throw new Error('当前目录不是有效的 Git 仓库，无法写入审查印章。');
  }
  const verifyRes = checkTaskVerification(cwd, { staged });
  if (requireTest && !verifyRes.valid) {
    throw new Error(verifyRes.reason);
  }
  const diffHash = computeDiffHash(cwd, { staged });
  const stamp = {
    version: 1,
    reviewer,
    notes,
    staged,
    diffHash,
    verifiedCommand: verifyRes.valid ? verifyRes.proof.command : null,
    stampedAt: new Date().toISOString(),
  };
  fs.writeFileSync(stampPath, JSON.stringify(stamp, null, 2) + '\n', 'utf8');
  return { stampPath, stamp };
}

export function verifyReviewStamp(cwd, options = {}) {
  const { staged = true } = options;
  const stampPath = getStampPath(cwd);
  if (!stampPath || !fs.existsSync(stampPath)) {
    return {
      valid: false,
      reason: '未找到独立审查印章 (.git/.aegis-stamp)。请先调用 code-auditor 审定并通过 aegis review --stamp 签发印章。',
      stamp: null,
    };
  }
  let stamp;
  try {
    stamp = JSON.parse(fs.readFileSync(stampPath, 'utf8'));
  } catch {
    return { valid: false, reason: '审查印章文件损坏，请重新审查并签发。', stamp: null };
  }

  const currentHash = computeDiffHash(cwd, { staged: Boolean(stamp.staged ?? staged) });
  if (stamp.diffHash !== currentHash) {
    return {
      valid: false,
      reason: '代码自上次审查盖章后已发生变动（Diff 哈希不匹配），请重新运行独立审查并更新印章。',
      stamp,
    };
  }
  return { valid: true, reason: '审查印章校验通过', stamp };
}

export function buildReviewPacket(cwd, options = {}) {
  const { staged = false } = options;
  const useStaged = staged || !hasHeadCommit(cwd);
  const diffArgs = useStaged ? ['diff', '--cached'] : ['diff', 'HEAD'];

  const statusOut = gitExec(cwd, ['status', '--short']).trim();
  const statOut = gitExec(cwd, [...diffArgs, '--stat']).trim();
  const numStatOut = gitExec(cwd, [...diffArgs, '--numstat']).trim();

  const agentsPath = path.join(cwd, 'AGENTS.md');
  let agentsExcerpt = '(仓库根目录未找到 AGENTS.md)';
  if (fs.existsSync(agentsPath)) {
    const lines = fs.readFileSync(agentsPath, 'utf8').split('\n');
    agentsExcerpt = lines.slice(0, 80).join('\n');
  }

  const monolithWarnings = [];
  if (numStatOut) {
    for (const line of numStatOut.split('\n')) {
      const parts = line.split('\t');
      if (parts.length < 3) continue;
      const added = Number(parts[0]) || 0;
      const deleted = Number(parts[1]) || 0;
      const file = parts[2];
      const abs = path.join(cwd, file);
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const total = fs.readFileSync(abs, 'utf8').split('\n').length;
        if (total > 1500) {
          monolithWarnings.push(`- \`${file}\`: 全文件 ${total} 行，本次净增 ${added - deleted >= 0 ? '+' : ''}${added - deleted} 行 (+${added}/-${deleted})`);
        }
      }
    }
  }

  const activeScope = getTaskScope(cwd);
  const scopeSummary = activeScope
    ? `- **当前任务范围锁** (\`${activeScope.name}\`, source=\`${activeScope.source}\`): 仅允许 \`${activeScope.allowedPaths.join('`, `')}\``
    : '- **当前任务范围锁**: 未激活（使用仓库静态边界）';
  const verifyCheck = checkTaskVerification(cwd, { staged: useStaged });
  const verifySummary = verifyCheck.valid
    ? `- **实测通过凭据**: ✅ 已绑定当前 Diff (\`${verifyCheck.proof.command}\`, ${verifyCheck.proof.verifiedAt})`
    : `- **实测通过凭据**: ⚠️ 未绑定/已失效 (${verifyCheck.reason})`;

  return [
    '# Aegis 独立审查上下文包',
    '',
    '## 1. 仓库状态 (`git status --short`)',
    '```text',
    statusOut || '(clean)',
    '```',
    '',
    '## 2. 变更摘要 (`git diff --stat`)',
    '```text',
    statOut || '(no diff)',
    '```',
    '',
    '## 3. 存量巨石文件提示 (>1500 行)',
    monolithWarnings.length ? monolithWarnings.join('\n') : '- 无 >1500 行文件变动',
    '',
    '## 3.5 任务边界锁与实测凭据状态',
    scopeSummary,
    verifySummary,
    '',
    '## 4. 项目适配卡 (`AGENTS.md` 前 80 行)',
    '```markdown',
    agentsExcerpt,
    '```',
    '',
    '## 5. 审查官操作指引',
    '- 请运行只读 `git diff` 逐行核对，并追查未修改的上下游调用方与同表写入口。',
    '- 严格对照 `code-auditor` 八大红线输出结论；`0 Blocker` 后执行 `aegis review --stamp` 盖章。',
  ].join('\n');
}
