import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadGuardrailsConfig } from './config.mjs';
import { computeDiffHash, gitExec, hasHeadCommit, resolveGitDir, resolveRepoRoot } from './git-utils.mjs';
import { matchLearnedRules } from './learn.mjs';
import { verifyReviewStamp } from './review-pack.mjs';
import { redactSecrets } from './secret-guard.mjs';
import { checkTaskVerification, getTaskScope } from './task-scope.mjs';
import { runGuardrailsCheck } from './verify-guardrails.mjs';

const MAX_SESSION_FILES = 64;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const HANDOFF_TITLE = '# Aegis Cross-Window Handoff Capsule';
const COMPLETION_REMINDER =
  '[完工硬门禁] 改代码后停手前必过 aegis check（修Bug补回归单测）-> 独立只读 code-auditor 审查 -> 切窗/压缩前跑 aegis handoff save。';

export function truncateUtf8(text, maxBytes = 1500) {
  return clipUtf8(text, maxBytes, '\n... [truncated]');
}

function clipUtf8(text, maxBytes, suffix) {
  const input = String(text || '');
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) return '';
  const limit = Math.trunc(maxBytes);
  if (Buffer.byteLength(input, 'utf8') <= limit) return input;

  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  const budget = limit > suffixBytes + 16 ? limit - suffixBytes : limit;

  let used = 0;
  let cutIndex = 0;
  for (let i = 0; i < input.length; ) {
    const cp = input.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    const chBytes = cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    if (used + chBytes > budget) break;
    used += chBytes;
    i += step;
    cutIndex = i;
  }

  let sliced = input.slice(0, cutIndex);
  const lastNl = sliced.lastIndexOf('\n');
  if (lastNl > 0 && Buffer.byteLength(sliced.slice(0, lastNl), 'utf8') >= budget * 0.55) {
    sliced = sliced.slice(0, lastNl);
  }
  return limit > suffixBytes + 16 ? `${sliced}${suffix}` : sliced;
}

function parseListInput(input) {
  if (!input) return [];
  if (Array.isArray(input)) {
    return input.map((x) => redactSecrets(String(x || '').trim())).filter(Boolean);
  }
  return String(input)
    .split(/[;\n|]+/)
    .map((x) => redactSecrets(x.trim()))
    .filter(Boolean);
}

function safeGitBranch(cwd) {
  try {
    if (!resolveGitDir(cwd)) return '';
    return gitExec(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  } catch {
    return '';
  }
}

function safeGitHeadCommit(cwd) {
  try {
    if (!resolveGitDir(cwd) || !hasHeadCommit(cwd)) return '';
    return redactSecrets(gitExec(cwd, ['log', '-1', '--oneline']).trim());
  } catch {
    return '';
  }
}

function safeGitStatusLines(cwd, maxLines = 15) {
  try {
    if (!resolveGitDir(cwd)) return [];
    const out = gitExec(cwd, ['status', '--porcelain']).trimEnd();
    if (!out) return [];
    return out
      .split('\n')
      .map((l) => l.trimEnd())
      .filter(Boolean)
      .slice(0, maxLines);
  } catch {
    return [];
  }
}

function hasStagedChanges(porcelainText) {
  return String(porcelainText || '')
    .split('\n')
    .some((line) => line.length >= 2 && line[0] !== ' ' && line[0] !== '?');
}

export function getHandoffPaths(cwd) {
  const repoRoot = resolveRepoRoot(cwd);
  const gitDir = resolveGitDir(repoRoot);
  const sharedMdPath = path.join(repoRoot, '.aegis', 'HANDOFF.md');
  if (gitDir) {
    return {
      localJsonPath: path.join(gitDir, '.aegis-handoff.json'),
      localMdPath: path.join(gitDir, '.aegis-handoff.md'),
      sharedMdPath,
    };
  }
  return {
    localJsonPath: path.join(repoRoot, '.aegis', 'handoff.json'),
    localMdPath: sharedMdPath,
    sharedMdPath,
  };
}

export function formatHandoffMarkdown(handoff) {
  if (!handoff) return '';
  const lines = [HANDOFF_TITLE, ''];
  if (handoff.updatedAt) lines.push(`- **Updated**: ${handoff.updatedAt}`);
  if (handoff.branch) lines.push(`- **Branch**: \`${handoff.branch}\``);
  if (handoff.headCommit) lines.push(`- **HEAD**: \`${handoff.headCommit}\``);
  if (handoff.taskScope) {
    lines.push(
      `- **Task Lock**: \`${handoff.taskScope.name}\` allow=[${(handoff.taskScope.allowedPaths || []).join(', ')}]`
    );
  }
  if (handoff.taskVerify) {
    lines.push(
      `- **Verify Proof**: ${handoff.taskVerify.valid ? `OK (${handoff.taskVerify.command})` : 'MISSING/STALE'}`
    );
  }
  if (handoff.summary) {
    lines.push('', '## Summary', handoff.summary);
  }
  if (handoff.done?.length) {
    lines.push('', '## Done', ...handoff.done.map((d) => `- ${d}`));
  }
  if (handoff.next?.length) {
    lines.push('', '## Next', ...handoff.next.map((n, i) => `${i + 1}. ${n}`));
  }
  if (handoff.notes) {
    lines.push('', '## Notes & Pitfalls', handoff.notes);
  }
  if (handoff.dirtyFiles?.length) {
    lines.push('', '## Dirty Snapshot', ...handoff.dirtyFiles.map((f) => `- \`${f}\``));
  }
  return lines.join('\n') + '\n';
}

export function saveHandoff(cwd, options = {}) {
  const { localJsonPath, localMdPath, sharedMdPath } = getHandoffPaths(cwd);
  const taskScope = getTaskScope(cwd);
  const verify = checkTaskVerification(cwd, { staged: false });
  const stamp = resolveGitDir(cwd) ? verifyReviewStamp(cwd, { staged: true }) : { valid: false };

  const handoff = {
    version: 1,
    updatedAt: new Date().toISOString(),
    branch: safeGitBranch(cwd),
    headCommit: safeGitHeadCommit(cwd),
    summary: redactSecrets(String(options.summary || '').trim()),
    done: parseListInput(options.done),
    next: parseListInput(options.next),
    notes: redactSecrets(String(options.notes || '').trim()),
    dirtyFiles: safeGitStatusLines(cwd, 15),
    taskScope: taskScope
      ? {
          name: taskScope.name,
          type: taskScope.type,
          allowedPaths: taskScope.allowedPaths,
          forbiddenPaths: taskScope.forbiddenPaths || [],
        }
      : null,
    taskVerify: {
      valid: Boolean(verify.valid),
      command: verify.proof?.command || '',
      verifiedAt: verify.proof?.verifiedAt || null,
    },
    reviewStampValid: Boolean(stamp.valid),
  };

  const mdContent = redactSecrets(formatHandoffMarkdown(handoff));
  fs.mkdirSync(path.dirname(localJsonPath), { recursive: true });
  fs.writeFileSync(localJsonPath, JSON.stringify(handoff, null, 2) + '\n', 'utf8');
  fs.writeFileSync(localMdPath, mdContent, 'utf8');

  const shared = Boolean(options.shared);
  if (shared && sharedMdPath !== localMdPath) {
    fs.mkdirSync(path.dirname(sharedMdPath), { recursive: true });
    fs.writeFileSync(sharedMdPath, mdContent, 'utf8');
  }

  return {
    handoff,
    jsonPath: localJsonPath,
    mdPath: shared ? sharedMdPath : localMdPath,
    shared,
  };
}

function parseSharedHandoff(raw) {
  const text = raw.replace(/\r\n/g, '\n');
  if (!text.startsWith(`${HANDOFF_TITLE}\n`)) {
    const summary = text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .slice(0, 4)
      .join(' | ');
    return { branch: '', summary, done: [], next: [], notes: '' };
  }

  // Only the sections emitted by formatHandoffMarkdown delimit handoff fields.
  const [header, ...blocks] = text.split(/^## (?=(?:Summary|Done|Next|Notes & Pitfalls|Dirty Snapshot)$)/m);
  const sections = new Map();
  for (const block of blocks) {
    const [name, ...body] = block.split('\n');
    sections.set(name, body.join('\n').trim());
  }
  const items = (name, marker) =>
    (sections.get(name) || '').split(marker).map((item) => item.trim()).filter(Boolean);
  return {
    branch: header.match(/^- \*\*Branch\*\*: `(.+)`$/m)?.[1] || '',
    summary: sections.get('Summary') || '',
    done: items('Done', /^- /m),
    next: items('Next', /^\d+\. /m),
    notes: sections.get('Notes & Pitfalls') || '',
  };
}

export function loadHandoff(cwd) {
  const { localJsonPath, sharedMdPath } = getHandoffPaths(cwd);
  if (fs.existsSync(localJsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(localJsonPath, 'utf8'));
      return { ...parsed, source: 'local' };
    } catch {
      // fall through to shared md
    }
  }
  if (fs.existsSync(sharedMdPath)) {
    try {
      const raw = redactSecrets(fs.readFileSync(sharedMdPath, 'utf8').trim());
      if (!raw) return null;
      const stat = fs.statSync(sharedMdPath);
      return {
        version: 1,
        updatedAt: stat.mtime.toISOString(),
        ...parseSharedHandoff(raw),
        rawMarkdown: raw,
        source: 'shared-md',
      };
    } catch {
      return null;
    }
  }
  return null;
}

export function clearHandoff(cwd, options = {}) {
  const { localJsonPath, localMdPath, sharedMdPath } = getHandoffPaths(cwd);
  const targets = [localJsonPath, localMdPath];
  if (options.shared && !targets.includes(sharedMdPath)) {
    targets.push(sharedMdPath);
  }
  const removed = [];
  for (const target of targets) {
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
      removed.push(target);
    }
  }
  return { removed: removed.length > 0, paths: removed };
}

function parseSingleAgentsFileHighlights(agentsPath) {
  if (!fs.existsSync(agentsPath)) {
    return { hasAgentsMd: false, l1Cmd: '', canonicals: [] };
  }
  let raw = '';
  try {
    raw = fs.readFileSync(agentsPath, 'utf8');
  } catch {
    return { hasAgentsMd: false, l1Cmd: '', canonicals: [] };
  }

  let l1Cmd = '';
  const l1Match = raw.match(/L1[^:\n]*[：:]\s*`([^`\n]+)`/);
  if (l1Match) {
    const candidate = l1Match[1].trim();
    if (candidate && !candidate.startsWith('<') && !candidate.includes('{{')) {
      l1Cmd = candidate;
    }
  }

  const canonicals = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = trimmed
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length < 2) continue;
    if (/^[:\-\s]+$/.test(cells[0]) || cells[0].includes('能力域') || cells[0].includes('Domain')) continue;
    const domain = cells[0].replace(/\*\*/g, '').trim();
    const entry = cells[1].replace(/`/g, '').trim();
    if (
      !entry ||
      entry.startsWith('<') ||
      entry.includes('<填写') ||
      entry.toLowerCase().includes('<todo') ||
      entry.toLowerCase().includes('<specify')
    ) {
      continue;
    }
    canonicals.push(`${domain}:${entry}`);
    if (canonicals.length >= 4) break;
  }

  return { hasAgentsMd: true, l1Cmd, canonicals };
}

function extractRepoAgentsHighlights(cwd, repoRoot = resolveRepoRoot(cwd)) {
  const rootInfo = parseSingleAgentsFileHighlights(path.join(repoRoot, 'AGENTS.md'));
  if (path.resolve(cwd) !== path.resolve(repoRoot)) {
    const subInfo = parseSingleAgentsFileHighlights(path.join(cwd, 'AGENTS.md'));
    if (subInfo.hasAgentsMd) {
      const mergedCanonicals = Array.from(new Set([...subInfo.canonicals, ...rootInfo.canonicals])).slice(0, 4);
      return {
        hasAgentsMd: true,
        l1Cmd: subInfo.l1Cmd || rootInfo.l1Cmd,
        canonicals: mergedCanonicals,
      };
    }
  }
  return rootInfo;
}

function extractPorcelainPaths(lines) {
  const out = [];
  for (const line of lines || []) {
    const body = String(line || '').replace(/^[!?MADRCU\s]{2}\s+/, '').trim();
    if (!body) continue;
    const arrowIdx = body.lastIndexOf(' -> ');
    out.push(arrowIdx >= 0 ? body.slice(arrowIdx + 4).trim() : body);
  }
  return out;
}

function fitCapsule(lines, maxBytes) {
  // Reserve the reminder and separators. Short entries release their unused bytes
  // to the longer ones, preserving the original display order.
  let remaining = maxBytes - Buffer.byteLength(COMPLETION_REMINDER) - lines.length;
  if (remaining <= 0) return truncateUtf8(COMPLETION_REMINDER, maxBytes);
  const parts = lines.map((line) => redactSecrets(line));
  const order = parts.map((text, i) => ({ i, bytes: Buffer.byteLength(text) }));
  order.sort((a, b) => a.bytes - b.bytes);
  for (const [rank, { i }] of order.entries()) {
    const share = Math.floor(remaining / (order.length - rank));
    parts[i] = clipUtf8(parts[i], share, '…');
    remaining -= Buffer.byteLength(parts[i]);
  }
  return [...parts, COMPLETION_REMINDER].filter(Boolean).join('\n');
}

export function buildMemoryCapsule(cwd, options = {}) {
  const repoRoot = resolveRepoRoot(cwd);
  const mode = options.mode === 'pulse' ? 'pulse' : 'full';
  const triggerReason = options.triggerReason || 'session-start';
  const cfg = loadGuardrailsConfig(repoRoot, { homeDir: options.homeDir });
  const maxBytes =
    options.maxBytes || (mode === 'pulse' ? 850 : Number(cfg.lifecycle?.maxCapsuleBytes) || 1500);

  const hasGuardrailsFile = fs.existsSync(path.join(repoRoot, '.guardrails.json'));
  const taskScope = getTaskScope(repoRoot);
  const handoff = loadHandoff(repoRoot);
  const agentsInfo = extractRepoAgentsHighlights(cwd, repoRoot);
  const currentBranch = safeGitBranch(repoRoot);

  const lines = [`[Aegis 防失忆护栏 | ${triggerReason}]`];

  if (hasGuardrailsFile) {
    const frozen = (cfg.frozenPaths || []).slice(0, 4).join(', ');
    const shells = (cfg.globalShellPaths || []).slice(0, 3).join(', ');
    let repoSummary = `仓库规范: scope=${cfg.projectScope} | 禁区=[${frozen || '无'}]`;
    if (shells) repoSummary += ` | 全局壳=[${shells}]`;
    if (agentsInfo.l1Cmd) repoSummary += ` | L1=${agentsInfo.l1Cmd}`;
    lines.push(repoSummary);
  } else {
    lines.push('仓库规范: 当前未配置 .guardrails.json（全局红线已生效；重要仓库建议运行 aegis init）');
  }

  if (mode === 'full') {
    if (agentsInfo.canonicals.length > 0) {
      lines.push(`唯一标准件: ${agentsInfo.canonicals.join(' ; ')}`);
    } else if (agentsInfo.hasAgentsMd) {
      lines.push('唯一标准件: 动笔写存储/鉴权/请求/事务前，必先读仓库 AGENTS.md 标准件表');
    }
  }

  if (taskScope) {
    const verify = checkTaskVerification(repoRoot, { staged: false });
    const forbidPart = taskScope.forbiddenPaths?.length
      ? ` | forbid=[${taskScope.forbiddenPaths.join(', ')}]`
      : '';
    lines.push(
      `[任务锁 ACTIVE] ${taskScope.name}: allow=[${taskScope.allowedPaths.join(', ')}]${forbidPart} | 实测=${verify.valid ? '已绑定' : '待验证'}`
    );
  }

  if (handoff) {
    const branchWarn =
      currentBranch && handoff.branch && handoff.branch !== currentBranch
        ? ` (原分支:${handoff.branch}->当前:${currentBranch})`
        : '';
    lines.push(`[跨窗交接${branchWarn}] ${handoff.summary || '存在未完结断点'}`);
    if (handoff.next?.length) lines.push(`Next: ${handoff.next.join(' -> ')}`);
    if (mode === 'full' && handoff.done?.length) lines.push(`Done: ${handoff.done.slice(0, 3).join(', ')}`);
    if (handoff.notes) lines.push(`留意: ${handoff.notes}`);
  }

  const dirtyPaths = extractPorcelainPaths(safeGitStatusLines(repoRoot, 15));
  const activePaths = Array.from(
    new Set([
      ...(Array.isArray(options.activePaths) ? options.activePaths : []),
      ...(taskScope?.allowedPaths || []),
      ...(handoff?.taskScope?.allowedPaths || []),
      ...dirtyPaths,
    ])
  );
  const contextQuery = [
    options.query || '',
    taskScope?.name || '',
    handoff?.summary || '',
    ...(handoff?.next || []),
  ]
    .filter(Boolean)
    .join(' ');
  const lessonLimit = mode === 'pulse' ? 2 : 4;
  const matchRes = matchLearnedRules({
    cwd: repoRoot,
    homeDir: options.homeDir,
    scope: 'all',
    projectScope: cfg.projectScope,
    query: contextQuery,
    activePaths,
    limit: lessonLimit,
    preferLessons: true,
  });
  if (matchRes.matched.length > 0) {
    lines.push('[历史踩坑必避] 详情请运行 aegis learn show <id>');
    for (const { rule } of matchRes.matched) {
      const id = rule.id ? `[${rule.id}] ` : '';
      const reason = rule.reason && rule.reason !== rule.title && rule.reason !== rule.lesson
        ? `（${rule.reason}）` : '';
      const preview = redactSecrets(`${id}${rule.title}${reason}`).replace(/\s+/g, ' ');
      lines.push(clipUtf8(preview, 120, '…'));
    }
  }

  return fitCapsule(lines, maxBytes);
}

const SUPPORTED_LIFECYCLE_HOSTS = new Set(['antigravity', 'claude', 'gemini', 'cline', 'exit2']);

export function detectLifecycleHost(payload, options = {}) {
  if (typeof options.host === 'string' && SUPPORTED_LIFECYCLE_HOSTS.has(options.host)) {
    return options.host;
  }
  if (
    payload &&
    (payload.taskStart || payload.taskResume || payload.preToolUse || Array.isArray(payload.workspaceRoots))
  ) {
    return 'cline';
  }
  if (
    payload &&
    (payload.hook_event_name === 'BeforeAgent' ||
      payload.hook_event_name === 'AfterAgent' ||
      payload.hook_event_name === 'BeforeTool')
  ) {
    return 'gemini';
  }
  if (
    payload &&
    (typeof payload.hook_event_name === 'string' ||
      typeof payload.session_id === 'string' ||
      Object.prototype.hasOwnProperty.call(payload, 'stop_hook_active'))
  ) {
    return 'claude';
  }
  return 'antigravity';
}

export function resolveHookWorkspace(payload, options = {}) {
  if (typeof options.cwd === 'string' && options.cwd.trim()) {
    return path.resolve(options.cwd);
  }
  if (typeof payload?.cwd === 'string' && payload.cwd.trim()) {
    return path.resolve(payload.cwd);
  }
  if (
    Array.isArray(payload?.workspacePaths) &&
    typeof payload.workspacePaths[0] === 'string' &&
    payload.workspacePaths[0].trim()
  ) {
    return path.resolve(payload.workspacePaths[0]);
  }
  if (
    Array.isArray(payload?.workspace_paths) &&
    typeof payload.workspace_paths[0] === 'string' &&
    payload.workspace_paths[0].trim()
  ) {
    return path.resolve(payload.workspace_paths[0]);
  }
  if (
    Array.isArray(payload?.workspaceRoots) &&
    typeof payload.workspaceRoots[0] === 'string' &&
    payload.workspaceRoots[0].trim()
  ) {
    return path.resolve(payload.workspaceRoots[0]);
  }
  return null;
}

function getSessionStateDir(cwd) {
  const gitDir = resolveGitDir(cwd);
  if (gitDir) {
    return path.join(gitDir, '.aegis-sessions');
  }
  const cwdHash = crypto.createHash('sha1').update(path.resolve(cwd)).digest('hex').slice(0, 12);
  return path.join(os.tmpdir(), 'aegis-sessions', cwdHash);
}

function getSessionStatePath(cwd, sessionId) {
  const safeKey = crypto.createHash('sha1').update(String(sessionId || 'default')).digest('hex').slice(0, 20);
  return path.join(getSessionStateDir(cwd), `${safeKey}.json`);
}

function pruneSessionDir(dir) {
  try {
    if (!fs.existsSync(dir)) return;
    const now = Date.now();
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.json'))
      .map((e) => {
        const fullPath = path.join(dir, e.name);
        const st = fs.statSync(fullPath);
        return { fullPath, mtimeMs: st.mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    entries.forEach((entry, idx) => {
      if (idx >= MAX_SESSION_FILES || now - entry.mtimeMs > SESSION_TTL_MS) {
        fs.unlinkSync(entry.fullPath);
      }
    });
  } catch {
    // best effort cleanup only
  }
}

function loadSessionState(cwd, sessionId) {
  if (!sessionId) return null;
  const p = getSessionStatePath(cwd, sessionId);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function saveSessionState(cwd, sessionId, state) {
  if (!sessionId) return;
  const p = getSessionStatePath(cwd, sessionId);
  const dir = path.dirname(p);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(p, JSON.stringify(state, null, 2) + '\n', 'utf8');
  pruneSessionDir(dir);
}

function computeSafeRepoHashes(cwd) {
  if (!resolveGitDir(cwd)) {
    return { isGit: false, worktreeHash: '', stagedHash: '' };
  }
  try {
    return {
      isGit: true,
      worktreeHash: computeDiffHash(cwd, { staged: false }),
      stagedHash: computeDiffHash(cwd, { staged: true }),
    };
  } catch {
    return { isGit: true, worktreeHash: '', stagedHash: '' };
  }
}

function computeContextFingerprint(cwd) {
  const scope = getTaskScope(cwd);
  const handoff = loadHandoff(cwd);
  return crypto
    .createHash('sha1')
    .update(
      JSON.stringify({
        scope: scope
          ? {
              name: scope.name,
              allowed: scope.allowedPaths,
              forbid: scope.forbiddenPaths || [],
            }
          : null,
        handoffAt: handoff?.updatedAt || null,
      })
    )
    .digest('hex')
    .slice(0, 16);
}

function parseRawHookPayload(rawOrObj) {
  if (typeof rawOrObj !== 'string') {
    return rawOrObj && typeof rawOrObj === 'object' ? rawOrObj : null;
  }
  if (!rawOrObj.trim()) return null;
  try {
    const parsed = JSON.parse(rawOrObj);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function formatContextInjectResponse(host, text, claudeEventName) {
  if (!text) return host === 'cline' ? { cancel: false } : {};
  if (host === 'cline') {
    return { cancel: false, contextModification: text };
  }
  if (host === 'claude' || host === 'gemini') {
    return {
      hookSpecificOutput: {
        hookEventName: claudeEventName,
        additionalContext: text,
      },
    };
  }
  if (host === 'exit2') {
    return { text };
  }
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: text,
        },
      },
    ],
  };
}

export function evaluateSessionStartHook(rawOrObj, options = {}) {
  const payload = parseRawHookPayload(rawOrObj);
  if (!payload) {
    return { host: detectLifecycleHost(null, options), injectText: '', response: {} };
  }
  const host = detectLifecycleHost(payload, options);
  const cwd = resolveHookWorkspace(payload, options);
  const isReadOnly = Boolean(
    options.readonly || process.env.AEGIS_READONLY === '1' || payload.agentName === 'code-auditor'
  );
  if (!cwd || !fs.existsSync(cwd) || isReadOnly) {
    return { host, injectText: '', response: {} };
  }
  const repoRoot = resolveRepoRoot(cwd);

  const cfg = loadGuardrailsConfig(repoRoot, { homeDir: options.homeDir });
  if (cfg.lifecycle?.sessionStart === false) {
    return { host, injectText: '', response: {} };
  }

  const triggerReason = payload.source === 'compact' ? 'post-compact-start' : 'session-start';
  const capsule = buildMemoryCapsule(cwd, {
    mode: 'full',
    triggerReason,
    homeDir: options.homeDir,
    query: String(payload.lastUserInput || payload.prompt || '').trim(),
  });

  const sessionId = String(payload.conversationId || payload.session_id || payload.taskId || '');
  if (sessionId) {
    const hashes = computeSafeRepoHashes(repoRoot);
    const steps = Number(payload.initialNumSteps || 0);
    saveSessionState(repoRoot, sessionId, {
      sessionId,
      initialized: true,
      createdAt: new Date().toISOString(),
      lastInjectedAt: Date.now(),
      lastInjectedReason: triggerReason,
      lastInjectedInvocation: 1,
      lastInjectedSteps: steps,
      lastSeenInvocation: 0,
      lastSeenSteps: steps,
      baselineWorktreeHash: hashes.worktreeHash,
      baselineStagedHash: hashes.stagedHash,
      lastContextFingerprint: computeContextFingerprint(repoRoot),
      lastBlockedDiffKey: '',
    });
  }

  return {
    host,
    injectText: capsule,
    response: formatContextInjectResponse(host, capsule, 'SessionStart'),
  };
}

export function evaluatePulseHook(rawOrObj, options = {}) {
  const payload = parseRawHookPayload(rawOrObj);
  if (!payload) {
    return { host: detectLifecycleHost(null, options), triggered: false, reason: 'empty', injectText: '', response: {} };
  }
  const host = detectLifecycleHost(payload, options);
  const cwd = resolveHookWorkspace(payload, options);
  const isReadOnly = Boolean(
    options.readonly || process.env.AEGIS_READONLY === '1' || payload.agentName === 'code-auditor'
  );
  if (!cwd || !fs.existsSync(cwd) || isReadOnly) {
    return { host, triggered: false, reason: 'skip', injectText: '', response: {} };
  }
  const repoRoot = resolveRepoRoot(cwd);

  const cfg = loadGuardrailsConfig(repoRoot, { homeDir: options.homeDir });
  if (cfg.lifecycle?.pulseRefresher === false) {
    return { host, triggered: false, reason: 'disabled', injectText: '', response: {} };
  }

  const sessionId = String(payload.conversationId || payload.session_id || payload.taskId || 'default-session');
  const invocationNum = Number(payload.invocationNum || 0);
  const initialNumSteps = Number(payload.initialNumSteps || 0);
  const userPrompt = String(payload.lastUserInput || payload.prompt || '').trim();
  const currentFp = computeContextFingerprint(repoRoot);
  const state = loadSessionState(repoRoot, sessionId);

  const claudeEventName = payload.hook_event_name || 'UserPromptSubmit';
  const effectiveInv = invocationNum > 0 ? invocationNum : (state?.lastSeenInvocation || 0) + 1;
  const isCompaction = Boolean(
    payload.source === 'compact' ||
      /^\/compact\b/i.test(userPrompt) ||
      (initialNumSteps > 0 && state?.lastSeenSteps > 0 && initialNumSteps < state.lastSeenSteps)
  );

  let triggerReason = '';
  let mode = 'pulse';

  if (!state || !state.initialized) {
    triggerReason = 'historical-session-wakeup';
    mode = 'full';
  } else if (
    state.lastSeenInvocation === 0 &&
    invocationNum <= 1 &&
    !isCompaction &&
    currentFp === state.lastContextFingerprint
  ) {
    saveSessionState(repoRoot, sessionId, {
      ...state,
      lastSeenInvocation: effectiveInv,
      lastSeenSteps: initialNumSteps || state.lastSeenSteps || 0,
    });
    return { host, triggered: false, reason: 'session-start-fresh', injectText: '', response: {} };
  } else if (isCompaction) {
    triggerReason = 'post-compaction-reanchor';
    mode = 'pulse';
  } else if (currentFp !== state.lastContextFingerprint) {
    triggerReason = 'task-or-handoff-updated';
    mode = 'pulse';
  } else {
    const invDelta = effectiveInv - (state.lastInjectedInvocation || 1);
    const stepDelta =
      initialNumSteps > 0 ? initialNumSteps - (state.lastInjectedSteps || 0) : 0;
    const everyInv = Number(cfg.lifecycle?.pulseEveryInvocations) || 12;
    const everySteps = Number(cfg.lifecycle?.pulseEverySteps) || 40;
    if (invDelta >= everyInv || (initialNumSteps > 0 && stepDelta >= everySteps)) {
      triggerReason = 'long-session-drift-pulse';
      mode = 'pulse';
    }
  }

  if (!triggerReason) {
    saveSessionState(repoRoot, sessionId, {
      ...state,
      lastSeenInvocation: effectiveInv,
      lastSeenSteps: initialNumSteps || state.lastSeenSteps || 0,
    });
    return { host, triggered: false, reason: 'no-drift', injectText: '', response: {} };
  }

  const capsule = buildMemoryCapsule(cwd, {
    mode,
    triggerReason,
    homeDir: options.homeDir,
    query: userPrompt,
  });

  const baseHashes = state?.initialized ? null : computeSafeRepoHashes(repoRoot);
  saveSessionState(repoRoot, sessionId, {
    ...(state || {}),
    sessionId,
    initialized: true,
    createdAt: state?.createdAt || new Date().toISOString(),
    lastInjectedAt: Date.now(),
    lastInjectedReason: triggerReason,
    lastInjectedInvocation: effectiveInv,
    lastInjectedSteps: initialNumSteps,
    lastSeenInvocation: effectiveInv,
    lastSeenSteps: initialNumSteps,
    baselineWorktreeHash: state?.initialized ? state.baselineWorktreeHash : baseHashes.worktreeHash,
    baselineStagedHash: state?.initialized ? state.baselineStagedHash : baseHashes.stagedHash,
    lastContextFingerprint: currentFp,
    lastBlockedDiffKey: state?.lastBlockedDiffKey || '',
  });

  return {
    host,
    triggered: true,
    reason: triggerReason,
    mode,
    injectText: capsule,
    response: formatContextInjectResponse(host, capsule, claudeEventName),
  };
}

export function evaluateStopHook(rawOrObj, options = {}) {
  const payload = parseRawHookPayload(rawOrObj);
  const host = detectLifecycleHost(payload, options);
  const allowStop = (reason = 'ok') => {
    let response = { decision: 'allow' };
    if (host === 'claude' || host === 'exit2') response = {};
    else if (host === 'cline') response = { cancel: false };
    return {
      shouldBlock: false,
      host,
      reason,
      errors: [],
      response,
    };
  };

  if (!payload) return allowStop('empty');

  const cwd = resolveHookWorkspace(payload, options);
  const isReadOnly = Boolean(
    options.readonly || process.env.AEGIS_READONLY === '1' || payload.agentName === 'code-auditor'
  );
  if (!cwd || !fs.existsSync(cwd) || isReadOnly) {
    return allowStop('skip-workspace-or-readonly');
  }

  if (payload.continuationActive === true || payload.stop_hook_active === true) {
    return allowStop('continuation-active');
  }

  if (
    typeof payload.terminationReason === 'string' &&
    payload.terminationReason !== '' &&
    payload.terminationReason !== 'NO_TOOL_CALL'
  ) {
    return allowStop(`terminal-${payload.terminationReason}`);
  }

  const repoRoot = resolveRepoRoot(cwd);

  const cfg = loadGuardrailsConfig(repoRoot, { homeDir: options.homeDir });
  if (cfg.lifecycle?.stopGate === false) {
    return allowStop('disabled');
  }

  if (!resolveGitDir(repoRoot)) {
    return allowStop('not-git');
  }

  let porcelain = '';
  try {
    // The leading space is the index column for unstaged changes.
    porcelain = gitExec(repoRoot, ['status', '--porcelain']).trimEnd();
  } catch {
    return allowStop('git-status-failed');
  }
  if (!porcelain) {
    return allowStop('clean-workspace');
  }

  const hashes = computeSafeRepoHashes(repoRoot);
  const diffKey = `${hashes.worktreeHash}:${hashes.stagedHash}`;
  const sessionId = String(payload.conversationId || payload.session_id || payload.taskId || '');
  const state = sessionId ? loadSessionState(repoRoot, sessionId) : null;

  if (
    state?.initialized &&
    hashes.worktreeHash === state.baselineWorktreeHash &&
    hashes.stagedHash === state.baselineStagedHash
  ) {
    return allowStop('no-session-changes');
  }

  if (state?.lastBlockedDiffKey && state.lastBlockedDiffKey === diffKey) {
    return allowStop('already-blocked-same-diff');
  }

  const worktreeRes = runGuardrailsCheck(repoRoot, {
    staged: false,
    includeUntracked: true,
    runExternalCli: false,
    homeDir: options.homeDir,
  });
  const stagedRes = hasStagedChanges(porcelain)
    ? runGuardrailsCheck(repoRoot, {
        staged: true,
        runExternalCli: false,
        homeDir: options.homeDir,
      })
    : null;

  const allErrors = Array.from(
    new Set([...(worktreeRes.errors || []), ...(stagedRes?.errors || [])])
  );

  if (allErrors.length === 0) {
    return allowStop('guardrails-passed');
  }

  if (sessionId) {
    saveSessionState(repoRoot, sessionId, {
      ...(state || {
        sessionId,
        initialized: false,
        baselineWorktreeHash: '',
        baselineStagedHash: '',
      }),
      lastBlockedDiffKey: diffKey,
    });
  }

  const topErrors = allErrors.slice(0, 5).map((e, i) => `${i + 1}. ${e}`).join('\n');
  const overflow =
    allErrors.length > 5
      ? `\n... 其余 ${allErrors.length - 5} 项请运行 aegis check --all 查看`
      : '';
  const reason = redactSecrets(
    `[aegis 完工防忘门禁] 检测到当前工作区存在 ${allErrors.length} 项未通过的工程护栏或缺失的实测凭据，请修复并运行 \`aegis check --all\` 验证通过后再交付：\n${topErrors}${overflow}`
  );

  let blockedResponse = { decision: 'continue', reason };
  if (host === 'claude') blockedResponse = { decision: 'block', reason };
  else if (host === 'gemini') blockedResponse = { decision: 'deny', reason };
  else if (host === 'cline') blockedResponse = { cancel: true, errorMessage: reason };
  else if (host === 'exit2') blockedResponse = { exitCode: 2, reason };

  return {
    shouldBlock: true,
    host,
    reason,
    errors: allErrors,
    response: blockedResponse,
  };
}

function readStdinUtf8() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(data));
  });
}

export async function runSessionStartHookStdin(options = {}) {
  const raw = await readStdinUtf8();
  const res = evaluateSessionStartHook(raw, options);
  if (res.host === 'exit2') {
    if (res.injectText) process.stdout.write(res.injectText + '\n');
    return;
  }
  process.stdout.write(JSON.stringify(res.response) + '\n');
}

export async function runPulseHookStdin(options = {}) {
  const raw = await readStdinUtf8();
  const res = evaluatePulseHook(raw, options);
  if (res.host === 'exit2') {
    if (res.injectText) process.stdout.write(res.injectText + '\n');
    return;
  }
  process.stdout.write(JSON.stringify(res.response) + '\n');
}

export async function runStopHookStdin(options = {}) {
  const raw = await readStdinUtf8();
  const res = evaluateStopHook(raw, options);
  if (res.host === 'exit2') {
    if (res.shouldBlock && res.reason) {
      process.stderr.write(res.reason + '\n');
      process.exitCode = 2;
    }
    return;
  }
  process.stdout.write(JSON.stringify(res.response) + '\n');
}
