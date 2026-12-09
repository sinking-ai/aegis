export const DEFAULT_COMMIT_CONFIG = Object.freeze({
  enforceConventional: true,
  requireScope: false,
  maxHeaderLength: 72,
  forbidFixupSquash: false,
  allowedTypes: [
    'feat',
    'fix',
    'refactor',
    'perf',
    'security',
    'db',
    'test',
    'docs',
    'build',
    'ci',
    'chore',
    'revert',
  ],
});

const VAGUE_SUBJECTS = new Set([
  'fix',
  'bug',
  'fix bug',
  'bugfix',
  'fix bugs',
  'update',
  'updates',
  'updated',
  'wip',
  'temp',
  'tmp',
  'test',
  'testing',
  'save',
  'minor',
  'change',
  'changes',
  'refactor',
  'init',
  'stuff',
  'misc',
  '修改',
  '更新',
  '修复',
  '修复bug',
  '修bug',
  '测试',
  '优化',
  '调整',
  '临时提交',
]);

const MIXED_REFACTOR_REGEX =
  /\b(?:and\s+fix|fix\s+bug|add\s+feature)\b|(?:顺便|顺手|同时)(?:修复|新增|开发)/i;

/**
 * Tokenizes shell-style arguments from a command segment while preserving quotes.
 */
export function tokenizeShellSegment(segment) {
  const tokens = [];
  let current = '';
  let quote = null;
  let escaped = false;
  let hasToken = false;

  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (escaped) {
      current += ch;
      escaped = false;
      hasToken = true;
      continue;
    }
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }
    if (quote === '"') {
      if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      hasToken = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }
  return tokens;
}

/**
 * Extracts commit message headers passed via `git commit -m` / `--message` flags.
 * Returns null if the command uses a file (`-F`), interactive editor, or no inline message.
 */
export function extractCommitMessagesFromGitCommand(cmd) {
  if (!cmd || typeof cmd !== 'string') return null;
  const segments = cmd.split(/(?:&&|\|\||;|\n)/);
  const messages = [];

  for (const seg of segments) {
    const tokens = tokenizeShellSegment(seg);
    const gitIdx = tokens.findIndex((t, idx) => {
      if (t !== 'git' && !t.endsWith('/git')) return false;
      return tokens.slice(idx + 1).includes('commit');
    });
    if (gitIdx === -1) continue;

    const commitIdx = tokens.indexOf('commit', gitIdx + 1);
    const args = tokens.slice(commitIdx + 1);
    let usesFile = false;
    const segMsgs = [];

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-F' || a === '--file' || a.startsWith('--file=') || a.startsWith('-F')) {
        usesFile = true;
        break;
      }
      if (a === '-m' || a === '--message') {
        if (i + 1 < args.length) {
          segMsgs.push(args[i + 1]);
          i++;
        }
        continue;
      }
      if (a.startsWith('--message=')) {
        segMsgs.push(a.slice('--message='.length));
        continue;
      }
      if (/^-[a-zA-Z]*m$/.test(a)) {
        if (i + 1 < args.length) {
          segMsgs.push(args[i + 1]);
          i++;
        }
        continue;
      }
      if (/^-[a-zA-Z]*m(.+)$/.test(a)) {
        const m = a.match(/^-[a-zA-Z]*m(.+)$/);
        if (m) segMsgs.push(m[1]);
      }
    }

    if (!usesFile && segMsgs.length > 0) {
      messages.push(segMsgs.join('\n\n'));
    }
  }

  return messages.length > 0 ? messages[0] : null;
}

function stripGitCommentLines(rawMessage) {
  return String(rawMessage || '')
    .split(/\r?\n/)
    .filter((line) => !line.startsWith('#'))
    .join('\n')
    .trim();
}

/**
 * Validates a commit message against Aegis Conventional Commits and anti-slop rules.
 */
export function validateCommitMessage(rawMessage, options = {}) {
  const config = {
    ...DEFAULT_COMMIT_CONFIG,
    ...(options || {}),
  };
  const errors = [];
  const warnings = [];

  const cleaned = stripGitCommentLines(rawMessage);
  if (!cleaned) {
    return {
      ok: false,
      errors: ['提交说明不能为空'],
      warnings,
      parsed: null,
    };
  }

  const lines = cleaned.split(/\r?\n/);
  const header = lines[0].trim();

  if (
    /^Merge\s+(?:branch|pull request|remote-tracking|tag)\b/.test(header) ||
    /^Revert\s+"/.test(header)
  ) {
    return {
      ok: true,
      errors,
      warnings,
      parsed: { type: 'merge-or-revert', scope: null, subject: header },
    };
  }

  if (/^(?:fixup|squash)!\s*/.test(header)) {
    if (config.forbidFixupSquash) {
      errors.push('禁止提交未压缩整理的 fixup! / squash! 临时提交');
    } else {
      warnings.push('检测到 fixup!/squash! 临时提交，合入主干前请执行 git rebase --autosquash');
    }
    return {
      ok: errors.length === 0,
      errors,
      warnings,
      parsed: { type: 'fixup', scope: null, subject: header },
    };
  }

  const maxLen = Number(config.maxHeaderLength) > 0 ? Number(config.maxHeaderLength) : 72;
  const headerLen = [...header].length;
  if (headerLen > maxLen) {
    errors.push(`提交首行过长 (${headerLen} > ${maxLen} 字符)，请精简首行并将细节写入正文`);
  }

  if (config.enforceConventional === false) {
    return {
      ok: errors.length === 0,
      errors,
      warnings,
      parsed: { type: null, scope: null, subject: header },
    };
  }

  const match = header.match(/^([a-z]+)(?:\(([^)]+)\))?!?:\s*(.+)$/);
  if (!match) {
    errors.push(
      '提交格式不符合 <type>(<scope>): <subject> 规范（示例: feat(backend): add short-tx lock timeout 或 fix(frontend): abort stale query on tab switch）'
    );
    return { ok: false, errors, warnings, parsed: null };
  }

  const [, type, scope = null, subjectRaw] = match;
  const subject = subjectRaw.trim();

  if (!config.allowedTypes.includes(type)) {
    errors.push(`未知提交类型 "${type}"，允许类型: ${config.allowedTypes.join(', ')}`);
  }

  if (scope !== null) {
    if (!/^[a-zA-Z0-9_./-]+$/.test(scope)) {
      errors.push(`提交 scope "${scope}" 格式不合法，仅允许字母、数字、_ . / -`);
    }
  } else if (config.requireScope) {
    errors.push('必须填写 (<scope>) 标明所属端或模块（如 backend / frontend / api / db / ui）');
  } else if (type === 'feat' || type === 'fix' || type === 'refactor') {
    warnings.push(`建议补充 (<scope>) 标明影响端或模块，例如 ${type}(backend): ... 或 ${type}(frontend): ...`);
  }

  const normalizedSubject = subject.toLowerCase().replace(/\s+/g, ' ');
  if (VAGUE_SUBJECTS.has(normalizedSubject)) {
    errors.push(`禁止敷衍水词提交 "${subject}"，请写明具体改动对象与结果`);
  } else if (/^[0-9\W_]+$/.test(subject)) {
    errors.push(`提交描述 "${subject}" 不能仅由数字或标点组成`);
  } else {
    const compact = subject.replace(/\s+/g, '');
    const hasCjk = /[\u4e00-\u9fff]/.test(compact);
    const minLen = hasCjk ? 3 : 6;
    if ([...compact].length < minLen) {
      errors.push(
        `提交描述 "${subject}" 过短（至少 ${minLen} 个有效字符），请写清变更意图`
      );
    }
  }

  if (/[.。]$/.test(subject)) {
    warnings.push('提交标题末尾无需加句号');
  }

  if (type === 'refactor' && MIXED_REFACTOR_REGEX.test(subject)) {
    errors.push(
      '[原子分提红线] refactor 提交必须保持外部业务行为 100% 不变，严禁在重构提交中夹带缺陷修复或新功能，请拆分为两次独立 git commit'
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    parsed: { type, scope, subject },
  };
}
