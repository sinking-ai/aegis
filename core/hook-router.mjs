import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  extractCommitMessagesFromGitCommand,
  tokenizeShellSegment,
  validateCommitMessage,
} from './commit-check.mjs';
import { DEFAULT_ARCH_CONFIG, scanArchitectureContent } from './arch-guard.mjs';
import { computeViolationFingerprint, loadBaselineSet } from './baseline.mjs';
import { DEFAULT_CONFIG, LEGACY_RAW_SECRET_PATTERNS, validPaths } from './config.mjs';
import { checkDataUpdate, isProtectedDataPath } from './data-protection.mjs';
import { resolveRepoRoot } from './git-utils.mjs';
import { loadGlobalCustomGuardrails } from './learn.mjs';
import { redactSecrets, scanSecretsInText } from './secret-guard.mjs';
import { getTaskScope, isPathAllowedByTaskScope } from './task-scope.mjs';

export const DEFAULT_HOOK_CONFIG = Object.freeze({
  frozenPaths: DEFAULT_CONFIG.frozenPaths,
  globalShellPaths: ['web/src/App.tsx', 'web/src/index.css'],
  forbidCopyPatterns: ['_copy.', '_bak.', '_old.', '2.py'],
  sensitiveFilePatterns: [
    /(?:^|\/)\.env(?:\..+)?$/,
    /(?:^|\/)\.config\.yaml$/,
    /(?:^|\/)id_rsa(?:\.pub)?$/,
    /(?:^|\/)id_ed25519(?:\.pub)?$/,
  ],
});

const PROTECTED_GUARDRAIL_EXACT = new Set([
  '.guardrails.json',
  'lefthook.yml',
  '.lefthook.yml',
  '.aegis/baseline.json',
  'hooks.json',
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.codex/hooks.json',
  '.codex/config.toml',
  '.gemini/settings.json',
  '.qwen/settings.json',
  '.codebuddy/settings.json',
  '.iflow/settings.json',
  '.kimi-code/config.toml',
  '.aider.conf.yml',
]);

const PROTECTED_GUARDRAIL_PREFIXES = [
  '.githooks/',
  '.git/hooks/',
  '.claude/hooks/',
  '.github/workflows/',
  '.clinerules/hooks/',
  '.pi/extensions/',
  '.opencode/plugins/',
];

const ANTI_CHEAT_COMMANDS = [
  {
    name: '禁止篡改或绕过 Git core.hooksPath',
    regex: /\bgit\b[^;|&]*(?:-c\s+core\.hooksPath\b|\bconfig\b[^;|&]*\bcore\.hooksPath\b)/,
  },
  {
    name: '禁止通过环境变量关闭门禁钩子 (LEFTHOOK=0 / HUSKY=0 / SKIP=... / AEGIS_SKIP=1)',
    regex: /\b(?:LEFTHOOK|HUSKY)\s*=\s*0\b|\b(?:AEGIS_SKIP|PRE_COMMIT_ALLOW_NO_CONFIG)\s*=\s*1\b|(?:^|[\s;|&])SKIP\s*=\s*[^\s;|&]+/,
  },
  {
    name: '禁止通过 Shell 命令删除或破坏护栏/钩子配置',
    regex: /\b(?:rm|mv|chmod)\b[^;|&]*(?:\.githooks\b|\.git\/hooks\b|\.guardrails\.json\b|lefthook\.yml\b|\.aegis\/baseline\.json\b)/,
  },
];

const DANGEROUS_OSS_COMMANDS = [
  {
    name: '禁止裸跑 tach show（不带 --mermaid 会把依赖图上传外部渲染服务）',
    regex: /\btach\s+show\b(?![^;|&]*--mermaid\b)/,
  },
  {
    name: '禁止运行 squawk upload（会调外部 API 发送评论）',
    regex: /\bsquawk\s+upload\b/,
  },
  {
    name: '禁止使用 @latest 动态拉取远程开源 MCP/工具',
    regex: /\b(?:npx|bunx)\s+(?:-y\s+)?gitnexus@latest\b/,
  },
];

const DESTRUCTIVE_COMMANDS = [
  {
    name: '高危 Git 硬重置 (git reset --hard)',
    regex: /\bgit\b[^;|&]*\breset\s+--hard\b/,
  },
  {
    name: '高危 Git 强制清理未跟踪文件 (git clean -f)',
    regex: /\bgit\b[^;|&]*\bclean\s+-[a-zA-Z]*f/,
  },
  {
    name: '高危 Git 强推分支 (git push --force / -f / +refspec)',
    regex: /\bgit\b[^;|&]*\bpush\b[^;|&]*(?:\s--force(?:-with-lease)?\b|\s-f\b|\s\+[A-Za-z0-9._/-]+)/,
  },
];

const READONLY_MUTATING_COMMANDS = [
  /(?:^|[^0-9&])>>?\s*[^\s&]/,
  /\bsed\s+(?:[^;|&]*\s)?-i\b/,
  /\bperl\s+(?:[^;|&]*\s)?-i\b/,
  /\brm\s+/,
  /\bmv\s+/,
  /\bcp\s+/,
  /\bchmod\s+/,
  /\bchown\s+/,
  /\btee\s+/,
  /\bgit\s+(?:commit|checkout|reset|clean|apply|stash|merge|rebase|push|pull)\b/,
  /\bnpm\s+(?:i|install|ci|uninstall)\b/,
  /\bgo\s+get\b/,
  /--cli\s+edit\b/,
];

const EDIT_TOOL_NAMES = new Set([
  'edit_file',
  'write_file',
  'mcp_agy-fast_fast_apply_edits',
  'apply_edits',
  'Edit',
  'Write',
  'MultiEdit',
  'write',
  'edit',
  'multiedit',
  'patch',
  'replace',
  'write_to_file',
  'replace_in_file',
  'apply_diff',
]);

const SHELL_TOOL_NAMES = new Set([
  'run_command',
  'mcp_agy-fast_fast_run_checks',
  'run_checks',
  'Bash',
  'bash',
  'shell',
  'run_shell_command',
  'execute_command',
  'run_commands',
]);

const SUPPORTED_HOOK_DIALECTS = new Set(['antigravity', 'claude', 'gemini', 'cline', 'exit2']);

function protectedPaths(raw) {
  return validPaths(raw) ? raw : DEFAULT_CONFIG.protectedDataPaths;
}

export function loadRepoGuardrailsConfig(cwd, options = {}) {
  const homeDir = options.homeDir || process.env.AEGIS_HOME || os.homedir();
  const globalCustom = loadGlobalCustomGuardrails(homeDir);
  const repoRoot = cwd ? resolveRepoRoot(cwd) : cwd;
  const merged = {
    projectScope: 'auto',
    protectedDataPaths: [...DEFAULT_CONFIG.protectedDataPaths],
    backendEnabled: true,
    architecture: {
      ...DEFAULT_ARCH_CONFIG,
      layers: { ...DEFAULT_ARCH_CONFIG.layers },
    },
    frozenPaths: Array.from(
      new Set([...DEFAULT_HOOK_CONFIG.frozenPaths, ...(globalCustom.frozenPaths || [])])
    ),
    globalShellPaths: [...DEFAULT_HOOK_CONFIG.globalShellPaths],
    forbidCopyPatterns: [...DEFAULT_HOOK_CONFIG.forbidCopyPatterns],
    forbidCodePatterns: [...DEFAULT_CONFIG.forbidCodePatterns],
    learnedForbidPatterns: [...(globalCustom.learnedForbidPatterns || [])],
    commit: null,
  };
  if (!repoRoot) return merged;
  const cfgPath = path.join(repoRoot, '.guardrails.json');
  if (!fs.existsSync(cfgPath)) return merged;
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (typeof raw.projectScope === 'string') merged.projectScope = raw.projectScope;
    merged.protectedDataPaths = protectedPaths(raw.protectedDataPaths);
    if (raw.backend && raw.backend.enabled === false) merged.backendEnabled = false;
    if (raw.architecture && typeof raw.architecture === 'object') {
      merged.architecture = {
        ...DEFAULT_ARCH_CONFIG,
        ...raw.architecture,
        layers: {
          ...DEFAULT_ARCH_CONFIG.layers,
          ...(raw.architecture.layers || {}),
        },
      };
    }
    if (Array.isArray(raw.frozenPaths)) {
      merged.frozenPaths = Array.from(
        new Set([...(globalCustom.frozenPaths || []), ...raw.frozenPaths])
      );
    }
    if (Array.isArray(raw.globalShellPaths)) merged.globalShellPaths = raw.globalShellPaths;
    if (Array.isArray(raw.forbidCopyPatterns)) merged.forbidCopyPatterns = raw.forbidCopyPatterns;
    if (Array.isArray(raw.forbidCodePatterns)) {
      merged.forbidCodePatterns = raw.forbidCodePatterns.filter((p) => !LEGACY_RAW_SECRET_PATTERNS.has(p));
    }
    if (Array.isArray(raw.learnedForbidPatterns)) {
      const byId = new Map();
      for (const r of [...merged.learnedForbidPatterns, ...raw.learnedForbidPatterns]) {
        if (r && r.pattern) byId.set(r.id || r.pattern, r);
      }
      merged.learnedForbidPatterns = Array.from(byId.values());
    }
    if (raw.commit && typeof raw.commit === 'object') merged.commit = raw.commit;
  } catch {
    // ignore malformed repo config in hook path
  }
  return merged;
}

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

function isCodeFileForForbidPatterns(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (
    norm === '.guardrails.json' ||
    norm === '.aegis' ||
    norm.startsWith('.aegis/') ||
    norm.includes('/.aegis/')
  ) {
    return false;
  }
  const ext = path.extname(norm).toLowerCase();
  return !['.md', '.json', '.yml', '.yaml', '.toml', '.svg', '.lock', '.txt'].includes(ext);
}

function resolveTargetAgainstRepo(targetPath, invokeCwd, repoRoot) {
  const raw = String(targetPath || '').trim();
  if (!raw) return raw;
  if (path.isAbsolute(raw)) return path.normalize(raw);
  const baseInvoke = path.resolve(invokeCwd || process.cwd());
  const baseRepo = path.resolve(repoRoot || baseInvoke);
  const fromInvoke = path.resolve(baseInvoke, raw);
  if (baseInvoke !== baseRepo) {
    const subRel = path.relative(baseRepo, baseInvoke).split(path.sep).join('/');
    const cleanTarget = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    if (
      !fs.existsSync(fromInvoke) &&
      (cleanTarget === subRel || cleanTarget.startsWith(subRel + '/') || fs.existsSync(path.resolve(baseRepo, raw)))
    ) {
      return path.resolve(baseRepo, raw);
    }
  }
  return fromInvoke;
}

export function detectHookDialect(payload, toolName = '', options = {}) {
  if (typeof options.host === 'string' && SUPPORTED_HOOK_DIALECTS.has(options.host)) {
    return options.host;
  }
  if (
    (payload && (payload.preToolUse || payload.taskStart || payload.taskResume || Array.isArray(payload.workspaceRoots))) ||
    ['write_to_file', 'replace_in_file', 'apply_diff', 'execute_command', 'run_commands'].includes(toolName)
  ) {
    return 'cline';
  }
  if (
    (payload &&
      (payload.hook_event_name === 'BeforeTool' ||
        payload.hook_event_name === 'AfterAgent' ||
        payload.hook_event_name === 'BeforeAgent')) ||
    ['run_shell_command', 'replace'].includes(toolName)
  ) {
    return 'gemini';
  }
  if (payload && payload.toolCall) return 'antigravity';
  if (
    toolName === 'Edit' ||
    toolName === 'Write' ||
    toolName === 'MultiEdit' ||
    toolName === 'Bash' ||
    toolName === 'Read'
  ) {
    return 'claude';
  }
  if (payload && (payload.hook_event_name || typeof payload.tool_name === 'string')) {
    return 'claude';
  }
  return 'antigravity';
}

function extractDiffAddedText(rawDiff) {
  const raw = String(rawDiff || '');
  if (!raw) return '';
  if (raw.includes('<<<<<<< SEARCH') && raw.includes('=======')) {
    const blocks = [];
    const re = /=======\r?\n([\s\S]*?)\r?\n>>>>>>>/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
      blocks.push(m[1]);
    }
    if (blocks.length > 0) return blocks.join('\n');
  }
  if (/^@@\s+/m.test(raw)) {
    return raw
      .split('\n')
      .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
      .map((l) => l.slice(1))
      .join('\n');
  }
  return raw;
}

function isHardSecurityAsk(reason) {
  const s = String(reason || '');
  return (
    s.includes('护栏自保护') ||
    s.includes('高危操作确认') ||
    s.includes('异常 JSON 载荷')
  );
}

function normalizeRelative(targetPath, cwd) {
  if (!targetPath || typeof targetPath !== 'string') return '';
  const base = cwd || process.cwd();
  const abs = path.isAbsolute(targetPath) ? path.normalize(targetPath) : path.resolve(base, targetPath);
  const rel = path.relative(base, abs).split(path.sep).join('/');
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
    return rel;
  }
  return abs.split(path.sep).join('/');
}

function writeContent(args) {
  const content = args.Content ?? args.content;
  return typeof content === 'string' ? content : '';
}

function extractEditsAndCommands(toolName, args, defaultCwd) {
  const edits = [];
  const commands = [];
  function addEdit(filePath, newContent, wholeFile = false) {
    if (filePath) edits.push({ filePath, newContent, cwd: defaultCwd, wholeFile });
  }
  const safeArgs = args && typeof args === 'object' ? args : {};

  if (toolName === 'edit_file') {
    const filePath = safeArgs.Path || safeArgs.path;
    const contents = [];
    if (typeof safeArgs.Replacement === 'string') contents.push(safeArgs.Replacement);
    if (Array.isArray(safeArgs.Edits)) {
      for (const e of safeArgs.Edits) {
        if (e && typeof e.Replacement === 'string') contents.push(e.Replacement);
      }
    }
    addEdit(filePath, contents.join('\n'));
  } else if (toolName === 'write_file') {
    const filePath = safeArgs.Path || safeArgs.path;
    addEdit(filePath, writeContent(safeArgs), true);
  } else if (
    toolName === 'mcp_agy-fast_fast_apply_edits' ||
    toolName === 'apply_edits' ||
    (toolName === 'call_mcp_tool' && safeArgs.ToolName === 'apply_edits')
  ) {
    const inner = toolName === 'call_mcp_tool' ? safeArgs.Arguments || {} : safeArgs;
    const batchCwd = inner.cwd || defaultCwd;
    let editList = inner.edits;
    if (typeof editList === 'string') {
      try {
        editList = JSON.parse(editList);
      } catch {
        editList = [];
      }
    }
    if (Array.isArray(editList)) {
      for (const item of editList) {
        if (!item || !item.path) continue;
        const chunks = [];
        if (typeof item.create === 'string') chunks.push(item.create);
        if (Array.isArray(item.hunks)) {
          for (const h of item.hunks) {
            if (h && typeof h.replacement === 'string') chunks.push(h.replacement);
          }
        }
        edits.push({ filePath: item.path, newContent: chunks.join('\n'), cwd: batchCwd, wholeFile: typeof item.create === 'string' });
      }
    }
  } else if (toolName === 'Edit' || toolName === 'Write' || toolName === 'MultiEdit') {
    const filePath = safeArgs.file_path || safeArgs.path;
    const chunks = [];
    if (typeof safeArgs.new_string === 'string') chunks.push(safeArgs.new_string);
    if (typeof safeArgs.content === 'string') chunks.push(safeArgs.content);
    if (Array.isArray(safeArgs.edits)) {
      for (const e of safeArgs.edits) {
        if (e && typeof e.new_string === 'string') chunks.push(e.new_string);
      }
    }
    addEdit(filePath, chunks.join('\n'), toolName === 'Write');
  } else if (EDIT_TOOL_NAMES.has(toolName)) {
    const filePath =
      safeArgs.Path ||
      safeArgs.file_path ||
      safeArgs.filePath ||
      safeArgs.path ||
      safeArgs.target_file;
    const chunks = [];
    if (typeof safeArgs.Content === 'string') chunks.push(safeArgs.Content);
    if (typeof safeArgs.content === 'string') chunks.push(safeArgs.content);
    if (typeof safeArgs.Replacement === 'string') chunks.push(safeArgs.Replacement);
    if (typeof safeArgs.new_string === 'string') chunks.push(safeArgs.new_string);
    if (typeof safeArgs.newText === 'string') chunks.push(safeArgs.newText);
    if (typeof safeArgs.diff === 'string') chunks.push(extractDiffAddedText(safeArgs.diff));
    if (typeof safeArgs.patch === 'string') chunks.push(extractDiffAddedText(safeArgs.patch));
    if (Array.isArray(safeArgs.Edits)) {
      for (const e of safeArgs.Edits) {
        if (e && typeof e.Replacement === 'string') chunks.push(e.Replacement);
      }
    }
    if (Array.isArray(safeArgs.edits)) {
      for (const e of safeArgs.edits) {
        if (!e) continue;
        if (typeof e.new_string === 'string') chunks.push(e.new_string);
        else if (typeof e.replacement === 'string') chunks.push(e.replacement);
        else if (typeof e.newText === 'string') chunks.push(e.newText);
      }
    }
    addEdit(filePath, chunks.join('\n'), ['write', 'write_to_file'].includes(toolName));
  }

  if (toolName === 'run_command') {
    if (typeof safeArgs.CommandLine === 'string') commands.push(safeArgs.CommandLine);
  } else if (toolName === 'Bash') {
    if (typeof safeArgs.command === 'string') commands.push(safeArgs.command);
  } else if (
    toolName === 'mcp_agy-fast_fast_run_checks' ||
    toolName === 'run_checks' ||
    (toolName === 'call_mcp_tool' && safeArgs.ToolName === 'run_checks')
  ) {
    const inner = toolName === 'call_mcp_tool' ? safeArgs.Arguments || {} : safeArgs;
    if (Array.isArray(inner.commands)) {
      for (const c of inner.commands) {
        if (c && typeof c.command === 'string') commands.push(c.command);
      }
    }
  } else if (SHELL_TOOL_NAMES.has(toolName)) {
    const singleCmd = safeArgs.CommandLine || safeArgs.command || safeArgs.cmd;
    if (typeof singleCmd === 'string' && singleCmd.trim()) {
      commands.push(singleCmd);
    }
    if (Array.isArray(safeArgs.commands)) {
      for (const c of safeArgs.commands) {
        if (typeof c === 'string' && c.trim()) commands.push(c);
        else if (c && typeof c.command === 'string' && c.command.trim()) commands.push(c.command);
      }
    }
  }

  return { edits, commands };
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

export function formatPreToolResponse(verdict, host) {
  if (host === 'claude') {
    if (verdict.decision === 'allow') return {};
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: verdict.decision === 'deny' ? 'deny' : 'ask',
        permissionDecisionReason: verdict.reason,
      },
    };
  }
  if (host === 'gemini') {
    if (verdict.decision === 'allow') return { decision: 'allow' };
    if (verdict.decision === 'deny' || isHardSecurityAsk(verdict.reason)) {
      return { decision: 'deny', reason: verdict.reason };
    }
    return { decision: 'allow', systemMessage: verdict.reason };
  }
  if (host === 'cline') {
    if (verdict.decision === 'allow') return { cancel: false };
    if (verdict.decision === 'deny' || isHardSecurityAsk(verdict.reason)) {
      return { cancel: true, errorMessage: verdict.reason };
    }
    return { cancel: false, contextModification: verdict.reason };
  }
  if (host === 'exit2') {
    if (verdict.decision === 'allow') return { exitCode: 0 };
    if (verdict.decision === 'deny' || isHardSecurityAsk(verdict.reason)) {
      return { exitCode: 2, reason: verdict.reason };
    }
    return { exitCode: 0, reason: verdict.reason };
  }
  if (verdict.decision === 'allow') return { decision: 'allow' };
  return { decision: verdict.decision, reason: verdict.reason };
}

function isProtectedGuardrailFile(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (PROTECTED_GUARDRAIL_EXACT.has(norm)) return true;
  return PROTECTED_GUARDRAIL_PREFIXES.some((p) => norm.startsWith(p));
}

function resolveRealRelative(targetPath, cwd) {
  const relPath = normalizeRelative(targetPath, cwd);
  const base = cwd || process.cwd();
  const absTarget = path.isAbsolute(targetPath) ? path.normalize(targetPath) : path.resolve(base, targetPath);

  let realRelPath = relPath;
  let escapesRepo = false;
  try {
    const realBase = fs.realpathSync(base);
    // Check dangling symlink leaf directly first
    try {
      const st = fs.lstatSync(absTarget);
      if (st.isSymbolicLink()) {
        const linkRaw = fs.readlinkSync(absTarget);
        const resolvedLink = path.resolve(path.dirname(absTarget), linkRaw);
        const parentReal = fs.existsSync(path.dirname(resolvedLink))
          ? path.join(fs.realpathSync(path.dirname(resolvedLink)), path.basename(resolvedLink))
          : resolvedLink;
        const r = path.relative(realBase, parentReal).split(path.sep).join('/');
        realRelPath = r;
        escapesRepo = r.startsWith('..') || path.isAbsolute(r);
        return { relPath, realRelPath, escapesRepo };
      }
    } catch {
      // leaf does not exist yet; walk up to deepest existing ancestor
    }

    let cursor = absTarget;
    const tail = [];
    while (cursor && !fs.existsSync(cursor)) {
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      tail.unshift(path.basename(cursor));
      cursor = parent;
    }
    if (cursor && fs.existsSync(cursor)) {
      const resolvedReal = path.join(fs.realpathSync(cursor), ...tail);
      const r = path.relative(realBase, resolvedReal).split(path.sep).join('/');
      realRelPath = r;
      escapesRepo = r.startsWith('..') || path.isAbsolute(r);
    }
  } catch {
    // fallback to lexical relPath
  }
  return { relPath, realRelPath, escapesRepo };
}

function fileCommandTargets([command, ...args]) {
  const paths = args.filter(arg => !arg.startsWith('-'));
  if (command === 'cp' && paths.length >= 2) return paths.slice(-1);
  return ['rm', 'unlink', 'mv', 'rmdir', 'truncate'].includes(command) ? paths : [];
}

function extractShellWriteTargets(cmd) {
  const targets = [];
  const segments = String(cmd || '').split(/(?:&&|\|\||;|\n)/);
  for (const seg of segments) {
    const redirRe = /(?:^|[^0-9&>=-])>>?\s*(['"]?)([^\s'";|&>=]+)\1/g;
    let m;
    while ((m = redirRe.exec(seg)) !== null) {
      const t = m[2];
      if (t && t !== '/dev/null' && !t.startsWith('&')) targets.push(t);
    }
    const teeRe = /\btee\s+(?:-a\s+)?(['"]?)([^\s'";|&]+)\1/g;
    while ((m = teeRe.exec(seg)) !== null) {
      if (m[2] && m[2] !== '/dev/null') targets.push(m[2]);
    }
    const inplaceRe = /\b(?:sed|perl)\s+[^;|&]*\s-i(?:[^\s]*)?\s+(?:'[^']*'\s+|"[^"]*"\s+)?(['"]?)([^\s'";|&]+)\1/g;
    while ((m = inplaceRe.exec(seg)) !== null) {
      if (m[2] && !m[2].startsWith('-')) targets.push(m[2]);
    }
    targets.push(...fileCommandTargets(tokenizeShellSegment(seg)));
  }
  return Array.from(new Set(targets));
}

function checkGitCommandBypass(cmd, activeTaskScope) {
  const segments = String(cmd || '').split(/(?:&&|\|\||;|\n)/);
  for (const seg of segments) {
    const tokens = tokenizeShellSegment(seg);
    const gitIdx = tokens.findIndex((t) => t === 'git' || t.endsWith('/git'));
    if (gitIdx === -1) continue;

    let subIdx = -1;
    let skipNext = false;
    for (let i = gitIdx + 1; i < tokens.length; i++) {
      if (skipNext) {
        skipNext = false;
        continue;
      }
      const tok = tokens[i];
      if (tok === '-C' || tok === '-c' || tok === '--git-dir' || tok === '--work-tree') {
        skipNext = true;
        continue;
      }
      if (tok.startsWith('-')) continue;
      subIdx = i;
      break;
    }
    if (subIdx === -1) continue;
    const subCmd = tokens[subIdx];
    const subArgs = tokens.slice(subIdx + 1);

    if (subCmd === 'commit') {
      let skipMsgVal = false;
      for (const a of subArgs) {
        if (skipMsgVal) {
          skipMsgVal = false;
          continue;
        }
        if (a === '-m' || a === '--message' || a === '-F' || a === '--file') {
          skipMsgVal = true;
          continue;
        }
        if (a.startsWith('--message=') || a.startsWith('--file=')) continue;
        if (a === '--no-verify' || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(a)) {
          return '[aegis 防作弊门禁] 禁止使用 --no-verify 或 -n 跳过 Git 提交门禁';
        }
        if (a === '--all' || /^-[a-zA-Z]*a[a-zA-Z]*$/.test(a)) {
          return '[aegis 暂存纪律门禁] 禁止使用 git commit -a/-am 一锅端自动暂存提交；请先按文件精准 git add <files> 并通过 aegis check --staged。';
        }
      }
    }

    if (subCmd === 'add' && activeTaskScope) {
      if (subArgs.some((a) => a === '.' || a === '-A' || a === '--all' || a === '*')) {
        return `[aegis 任务范围锁] 当前任务处于 allowed_paths 锁定状态，禁止 git add . / -A 盲目全量暂存，请仅 git add 授权路径内的文件 (${activeTaskScope.allowedPaths.join(', ')})。`;
      }
    }
  }
  return null;
}

function shellDataWarning(absolute, rel, real, paths) {
  if (fs.existsSync(absolute) && [rel, real].some(name => isProtectedDataPath(name, paths))) {
    return `[aegis 高危操作确认] Shell 命令可能覆盖或移除已有数据，请确认目标: ${rel}`;
  }
  return null;
}

function readExistingData(absolute, escapesRepo) {
  try {
    const stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
    if (!stat) return undefined;
    if (escapesRepo || !stat.isFile() || stat.nlink > 1 || stat.size > 20 * 1024 * 1024) return null;
    return fs.readFileSync(absolute, 'utf8');
  } catch {
    return null;
  }
}

function checkEditScope(edit, absolute, rel, real, escapesRepo, cfg, taskScope) {
  const verdict = isPathAllowedByTaskScope(real, taskScope);
  if (!verdict.allowed) {
    return { allowed: false, reason: `[aegis 任务范围锁] ${verdict.reason}: ${rel}。若需扩围请停手触发止损重规划（Re-plan Stop-Loss）。` };
  }
  if (!edit.wholeFile || ![rel, real].some(name => isProtectedDataPath(name, cfg.protectedDataPaths))) return verdict;
  const before = readExistingData(absolute, escapesRepo);
  if (before === undefined) return verdict;
  const issue = checkDataUpdate(real, before, edit.newContent);
  if (issue) return { allowed: false, reason: `[aegis 存量数据保护] ${rel} ${issue[1]}` };
  if (before.trim() && before !== edit.newContent && !/\.json$/i.test(real)) {
    return { allowed: true, warning: `[aegis 存量数据保护] 请确认整文件覆盖不会丢失已有数据: ${rel}` };
  }
  return verdict;
}

export function evaluatePreToolHook(rawOrObj, options = {}) {
  const defaultHost = detectHookDialect(null, '', options);
  try {
    let payload = rawOrObj;
    if (typeof rawOrObj === 'string') {
      if (!rawOrObj.trim()) {
        return { decision: 'allow', host: defaultHost };
      }
      try {
        payload = JSON.parse(rawOrObj);
      } catch {
        return {
          decision: 'force_ask',
          host: defaultHost,
          reason: '[aegis 钩子安全兜底] PreToolUse 收到无法解析的异常 JSON 载荷，为防 Fail-Open 绕过请人工确认。',
        };
      }
    }
    if (!payload || typeof payload !== 'object') {
      return { decision: 'allow', host: defaultHost };
    }

    const clinePre = payload.preToolUse && typeof payload.preToolUse === 'object' ? payload.preToolUse : null;
    const toolCall = payload.toolCall || payload.tool_call || clinePre || payload;
    const toolName = String(toolCall.name || toolCall.tool_name || toolCall.toolName || toolCall.tool || '');
    const args = toolCall.args || toolCall.tool_input || toolCall.parameters || toolCall.input || toolCall.params || {};
    const host = detectHookDialect(payload, toolName, options);
    const payloadWorkspace =
      Array.isArray(payload.workspacePaths) &&
      typeof payload.workspacePaths[0] === 'string' &&
      payload.workspacePaths[0].trim()
        ? payload.workspacePaths[0]
        : Array.isArray(payload.workspace_paths) &&
            typeof payload.workspace_paths[0] === 'string' &&
            payload.workspace_paths[0].trim()
          ? payload.workspace_paths[0]
          : Array.isArray(payload.workspaceRoots) &&
              typeof payload.workspaceRoots[0] === 'string' &&
              payload.workspaceRoots[0].trim()
            ? payload.workspaceRoots[0]
            : undefined;
    const cwd = options.cwd || payload.cwd || payloadWorkspace || process.cwd();

    const isReadOnlyMode = Boolean(
      options.readonly ||
        process.env.AEGIS_READONLY === '1' ||
        payload.agentName === 'code-auditor'
    );

    const isMcpWriteCall =
      toolName === 'call_mcp_tool' &&
      args &&
      (args.ToolName === 'apply_edits' || args.ToolName === 'run_checks');

    if (isReadOnlyMode) {
      if (EDIT_TOOL_NAMES.has(toolName) || (toolName === 'call_mcp_tool' && args?.ToolName === 'apply_edits')) {
        return {
          decision: 'deny',
          host,
          reason: '[aegis 只读审查锁] 物理只读审查官 (code-auditor) 严禁调用任何文件写入/编辑工具。',
        };
      }
    }

    if (!EDIT_TOOL_NAMES.has(toolName) && !SHELL_TOOL_NAMES.has(toolName) && !isMcpWriteCall) {
      return { decision: 'allow', host };
    }

    const { edits, commands } = extractEditsAndCommands(toolName, args, cwd);
    const repoRootForCommands = commands.length > 0 ? resolveRepoRoot(cwd) : cwd;
    const repoCfgForCommands =
      commands.length > 0 ? loadRepoGuardrailsConfig(repoRootForCommands, { homeDir: options.homeDir }) : null;
    const activeTaskScopeForCommands = commands.length > 0 ? getTaskScope(repoRootForCommands) : null;

    const prompts = [];
    for (const cmd of commands) {
      if (isReadOnlyMode) {
        for (const pattern of READONLY_MUTATING_COMMANDS) {
          if (pattern.test(cmd)) {
            return {
              decision: 'deny',
              host,
              reason: `[aegis 只读审查锁] 审查模式下禁止执行可能修改工作区/Git状态的命令: ${cmd.slice(0, 120)}`,
            };
          }
        }
      }

      if (process.env.AEGIS_SUBAGENT_LOCK === '1') {
        if (/\baegis(?:\.mjs)?\s+task\s+(?:unlock|clear|lock|start)\b|\.aegis-task-scope\.json/.test(cmd)) {
          return {
            decision: 'deny',
            host,
            reason: '[aegis 子代理范围锁] 受限子代理严禁自行解锁或篡改任务范围 (aegis task)。',
          };
        }
      }

      for (const rule of ANTI_CHEAT_COMMANDS) {
        if (rule.regex.test(cmd)) {
          return {
            decision: 'deny',
            host,
            reason: `[aegis 防作弊门禁] ${rule.name}`,
          };
        }
      }

      const gitBypassReason = checkGitCommandBypass(cmd, activeTaskScopeForCommands);
      if (gitBypassReason) {
        return {
          decision: 'deny',
          host,
          reason: gitBypassReason,
        };
      }

      if (/\bgit\b[^;|&]*\bcommit\b/.test(cmd)) {
        const inlineMsg = extractCommitMessagesFromGitCommand(cmd);
        if (inlineMsg !== null) {
          const msgCheck = validateCommitMessage(inlineMsg, repoCfgForCommands?.commit || {});
          if (!msgCheck.ok) {
            return {
              decision: 'deny',
              host,
              reason: `[aegis 提交规范门禁] ${msgCheck.errors.join('；')}`,
            };
          }
        }
      }

      const shellTargets = extractShellWriteTargets(cmd);
      for (const rawTarget of shellTargets) {
        const absTarget = resolveTargetAgainstRepo(rawTarget, cwd, repoRootForCommands);
        const { relPath: sRel, realRelPath: sReal, escapesRepo } = resolveRealRelative(absTarget, repoRootForCommands);
        for (const copyPat of repoCfgForCommands?.forbidCopyPatterns || []) {
          if (path.basename(sRel).includes(copyPat)) {
            return {
              decision: 'deny',
              host,
              reason: `[aegis 反拷贝红线] Shell 命令禁止写入复制粘贴型文件 (${copyPat}): ${sRel}`,
            };
          }
        }
        for (const frozen of repoCfgForCommands?.frozenPaths || []) {
          if (matchesPrefixOrSegment(sRel, frozen) || matchesPrefixOrSegment(sReal, frozen)) {
            return {
              decision: 'deny',
              host,
              reason: `[aegis Shell 旁路拦截] 禁止通过 Shell 命令写入冻结路径 (${frozen}): ${sRel}`,
            };
          }
        }
        if (isProtectedGuardrailFile(sRel) || isProtectedGuardrailFile(sReal)) {
          return {
            decision: 'deny',
            host,
            reason: `[aegis 护栏自保护] 禁止通过 Shell 命令篡改工程门禁/钩子配置: ${sRel}`,
          };
        }
        prompts.push(shellDataWarning(absTarget, sRel, sReal, repoCfgForCommands.protectedDataPaths));
        if (activeTaskScopeForCommands) {
          if (escapesRepo) {
            return {
              decision: 'deny',
              host,
              reason: `[aegis 软链逃逸拦截] Shell 目标路径越过仓库软链边界: ${sRel} -> ${sReal}`,
            };
          }
          const sv = isPathAllowedByTaskScope(sReal, activeTaskScopeForCommands);
          if (!sv.allowed) {
            return {
              decision: 'deny',
              host,
              reason: `[aegis Shell 旁路拦截] ${sv.reason}: ${sRel}`,
            };
          }
        }
      }

      for (const rule of DANGEROUS_OSS_COMMANDS) {
        if (rule.regex.test(cmd)) {
          return {
            decision: 'deny',
            host,
            reason: `[aegis 零外联守卫] ${rule.name}`,
          };
        }
      }

      for (const rule of DESTRUCTIVE_COMMANDS) {
        if (rule.regex.test(cmd)) {
          return {
            decision: 'force_ask',
            host,
            reason: `[aegis 高危命令确认] 检测到 ${rule.name}，请用户确认是否执行。`,
          };
        }
      }
    }

    for (const edit of edits) {
      const rawEditCwd = edit.cwd || cwd;
      const editCwd = resolveRepoRoot(rawEditCwd);
      const cfg = loadRepoGuardrailsConfig(editCwd, { homeDir: options.homeDir });
      const absEditPath = resolveTargetAgainstRepo(edit.filePath, rawEditCwd, editCwd);
      const { relPath, realRelPath, escapesRepo } = resolveRealRelative(absEditPath, editCwd);

      for (const copyPat of cfg.forbidCopyPatterns) {
        if (path.basename(relPath).includes(copyPat)) {
          return {
            decision: 'deny',
            host,
            reason: `[aegis 反拷贝红线] 禁止创建或写入复制粘贴型文件 (${copyPat}): ${relPath}`,
          };
        }
      }

      for (const frozen of cfg.frozenPaths) {
        if (matchesPrefixOrSegment(relPath, frozen) || matchesPrefixOrSegment(realRelPath, frozen)) {
          return {
            decision: 'deny',
            host,
            reason: `[aegis 路径冻结锁] 禁止写入受保护的冻结路径 (${frozen}): ${relPath}${realRelPath !== relPath ? ` (真实路径: ${realRelPath})` : ''}`,
          };
        }
      }

      const taskScope = getTaskScope(editCwd);
      if (taskScope && escapesRepo) {
        return {
          decision: 'deny',
          host,
          reason: `[aegis 软链逃逸拦截] 禁止在任务锁定期间通过软链或相对路径写入仓库外: ${relPath} -> ${realRelPath}`,
        };
      }
      const scopeVerdict = checkEditScope(edit, absEditPath, relPath, realRelPath, escapesRepo, cfg, taskScope);
      prompts.push(scopeVerdict.warning);
      if (!scopeVerdict.allowed) {
        return {
          decision: 'deny',
          host,
          reason: scopeVerdict.reason,
        };
      }

      if (isProtectedGuardrailFile(relPath) || isProtectedGuardrailFile(realRelPath)) {
        if (process.env.AEGIS_SUBAGENT_LOCK === '1') {
          return {
            decision: 'deny',
            host,
            reason: `[aegis 护栏自保护] 受限子代理严禁修改工程门禁/钩子配置文件: ${relPath}`,
          };
        }
        prompts.push(`[aegis 护栏自保护] 正在修改工程门禁/钩子/CI 配置文件 ${relPath}，严禁 AI 私自削弱护栏，请用户确认是否授权修改。`);
      }

      if (edit.newContent) {
        const secretFindings = scanSecretsInText(edit.newContent, { relPath });
        if (secretFindings.length > 0) {
          const first = secretFindings[0];
          return {
            decision: 'deny',
            host,
            reason: `[aegis 密钥防泄漏] 检测到写入内容包含疑似明文 ${first.ruleName} (${first.matchPreview})，已硬拦截并脱敏: ${relPath}`,
          };
        }

        if (cfg.projectScope !== 'frontend' && cfg.backendEnabled && cfg.architecture?.enabled !== false) {
          const archErrors = scanArchitectureContent(relPath, edit.newContent, cfg.architecture, {
            isSnippet: true,
            cwd: editCwd,
          });
          if (archErrors.length > 0) {
            const baselineSet = loadBaselineSet(editCwd);
            const unbaselinedErr = archErrors.find(
              (err) => baselineSet.size === 0 || !baselineSet.has(computeViolationFingerprint(err).id)
            );
            if (unbaselinedErr) {
              return {
                decision: 'deny',
                host,
                reason: unbaselinedErr,
              };
            }
          }
        }

        if (isCodeFileForForbidPatterns(relPath) && Array.isArray(cfg.forbidCodePatterns) && cfg.forbidCodePatterns.length > 0) {
          const compiledCodePatterns = [];
          for (const pat of cfg.forbidCodePatterns) {
            if (!pat) continue;
            try {
              compiledCodePatterns.push({ pat, rx: new RegExp(pat) });
            } catch {
              // ignore malformed regex
            }
          }
          if (compiledCodePatterns.length > 0) {
            for (const line of String(edit.newContent).split('\n')) {
              const trimmed = line.trim();
              if (!trimmed) continue;
              const isComment =
                trimmed.startsWith('//') ||
                trimmed.startsWith('/*') ||
                trimmed.startsWith('*') ||
                trimmed.startsWith('#') ||
                trimmed.startsWith('<!--');
              if (isComment || /(?:reason:|原因:)/i.test(line)) continue;
              for (const { rx } of compiledCodePatterns) {
                if (rx.test(line)) {
                  return {
                    decision: 'deny',
                    host,
                    reason: `[aegis 红线代码模式拦截] ${relPath} 命中禁止模式 ${rx}: ${redactSecrets(trimmed.slice(0, 100))}`,
                  };
                }
              }
            }
          }
        }

        for (const rule of cfg.learnedForbidPatterns || []) {
          if (!rule?.pattern || !isFileMatchingLearnedDomain(relPath, rule.domain, rule.paths)) continue;
          try {
            if (new RegExp(rule.pattern).test(edit.newContent)) {
              return {
                decision: 'deny',
                host,
                reason: `[aegis 自进化经验拦截 ${rule.id}] ${rule.title}: ${redactSecrets(rule.reason)}`,
              };
            }
          } catch {
            // ignore broken custom regex
          }
        }
      }

      for (const shellFile of cfg.globalShellPaths) {
        if (matchesPrefixOrSegment(relPath, shellFile)) {
          prompts.push(`[aegis 全局壳文件保护] 修改全局共享文件 ${relPath} 易污染全站页面，请确认已在任务范围内。`);
        }
      }

      for (const envPat of DEFAULT_HOOK_CONFIG.sensitiveFilePatterns) {
        if (envPat.test(relPath)) {
          prompts.push(`[aegis 凭据文件保护] 正在修改本地环境/配置敏感文件 ${relPath}，请确认不要提交至 Git。`);
        }
      }
    }

    const askReason = prompts.find(Boolean);
    if (askReason) {
      return { decision: 'force_ask', host, reason: askReason };
    }

    return { decision: 'allow', host };
  } catch {
    return { decision: 'force_ask', host: defaultHost, reason: '[aegis] 无法完成写入前检查，请先核对操作。' };
  }
}

function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', () => resolve(''));
  });
}

export async function runPreToolHookStdin(options = {}) {
  const raw = await readStdin();
  const verdict = evaluatePreToolHook(raw, options);
  const effectiveHost = options.host === 'exit2' ? 'exit2' : verdict.host;
  if (effectiveHost === 'exit2') {
    const exitVerdict = formatPreToolResponse(verdict, 'exit2');
    if (exitVerdict.reason) {
      process.stderr.write(exitVerdict.reason + '\n');
    }
    if (exitVerdict.exitCode === 2) {
      process.exitCode = 2;
    }
    return;
  }
  const out = formatPreToolResponse(verdict, effectiveHost);
  process.stdout.write(JSON.stringify(out) + '\n');
}
