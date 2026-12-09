import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  extractCommitMessagesFromGitCommand,
  validateCommitMessage,
} from './commit-check.mjs';
import { DEFAULT_ARCH_CONFIG, scanArchitectureContent } from './arch-guard.mjs';
import { loadGlobalCustomGuardrails } from './learn.mjs';
import { getTaskScope, isPathAllowedByTaskScope } from './task-scope.mjs';

export const DEFAULT_HOOK_CONFIG = Object.freeze({
  frozenPaths: ['legacy/', 'third_party/', 'test-reports/'],
  globalShellPaths: ['web/src/App.tsx', 'web/src/index.css'],
  forbidCopyPatterns: ['_copy.', '_bak.', '_old.', '2.py'],
  sensitiveFilePatterns: [
    /(?:^|\/)\.env(?:\..+)?$/,
    /(?:^|\/)\.config\.yaml$/,
    /(?:^|\/)id_rsa(?:\.pub)?$/,
    /(?:^|\/)id_ed25519(?:\.pub)?$/,
  ],
});

const SECRET_PATTERNS = [
  { name: 'OpenAI/Project API Key', regex: /sk-proj-[A-Za-z0-9_-]{20,}/ },
  { name: 'Anthropic API Key', regex: /sk-ant-[A-Za-z0-9_-]{20,}/ },
  { name: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Aliyun AccessKey ID', regex: /\bLTAI[A-Za-z0-9]{12,20}\b/ },
  { name: 'Private Key Block', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

const ANTI_CHEAT_COMMANDS = [
  {
    name: '禁止使用 --no-verify 或 -n 跳过 Git 提交门禁',
    regex: /\bgit\s+commit\b[^;|&]*(?:\s--no-verify\b|\s-[a-df-zA-Z]*n\b)/,
  },
  {
    name: '禁止通过环境变量关闭门禁钩子 (LEFTHOOK=0 / HUSKY=0 / AEGIS_SKIP=1)',
    regex: /\b(?:LEFTHOOK|HUSKY)\s*=\s*0\b|\bAEGIS_SKIP\s*=\s*1\b/,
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
    regex: /\bgit\s+reset\s+--hard\b/,
  },
  {
    name: '高危 Git 强制清理未跟踪文件 (git clean -f)',
    regex: /\bgit\s+clean\s+-[a-zA-Z]*f/,
  },
  {
    name: '高危 Git 强推分支 (git push --force / -f)',
    regex: /\bgit\s+push\b[^;|&]*(?:\s--force(?:-with-lease)?\b|\s-f\b)/,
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
]);

const SHELL_TOOL_NAMES = new Set([
  'run_command',
  'mcp_agy-fast_fast_run_checks',
  'run_checks',
  'Bash',
]);

export function loadRepoGuardrailsConfig(cwd, options = {}) {
  const homeDir = options.homeDir || process.env.AEGIS_HOME || os.homedir();
  const globalCustom = loadGlobalCustomGuardrails(homeDir);
  const merged = {
    projectScope: 'auto',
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
    learnedForbidPatterns: [...(globalCustom.learnedForbidPatterns || [])],
    commit: null,
  };
  if (!cwd) return merged;
  const cfgPath = path.join(cwd, '.guardrails.json');
  if (!fs.existsSync(cfgPath)) return merged;
  try {
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (typeof raw.projectScope === 'string') merged.projectScope = raw.projectScope;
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

function isFileMatchingLearnedDomain(relPath, domain) {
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

function detectHostProtocol(payload, toolName) {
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

function extractEditsAndCommands(toolName, args, defaultCwd) {
  const edits = [];
  const commands = [];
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
    if (filePath) edits.push({ filePath, newContent: contents.join('\n'), cwd: defaultCwd });
  } else if (toolName === 'write_file') {
    const filePath = safeArgs.Path || safeArgs.path;
    const newContent = typeof safeArgs.Content === 'string' ? safeArgs.Content : '';
    if (filePath) edits.push({ filePath, newContent, cwd: defaultCwd });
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
        edits.push({ filePath: item.path, newContent: chunks.join('\n'), cwd: batchCwd });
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
    if (filePath) edits.push({ filePath, newContent: chunks.join('\n'), cwd: defaultCwd });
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
  if (verdict.decision === 'allow') return { decision: 'allow' };
  return { decision: verdict.decision, reason: verdict.reason };
}

export function evaluatePreToolHook(rawOrObj, options = {}) {
  try {
    let payload = rawOrObj;
    if (typeof rawOrObj === 'string') {
      if (!rawOrObj.trim()) {
        return { decision: 'allow', host: 'antigravity' };
      }
      payload = JSON.parse(rawOrObj);
    }
    if (!payload || typeof payload !== 'object') {
      return { decision: 'allow', host: 'antigravity' };
    }

    const toolCall = payload.toolCall || payload;
    const toolName = toolCall.name || toolCall.tool_name || '';
    const args = toolCall.args || toolCall.tool_input || {};
    const host = detectHostProtocol(payload, toolName);
    const cwd = options.cwd || payload.cwd || process.cwd();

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
    const repoCfgForCommands =
      commands.length > 0 ? loadRepoGuardrailsConfig(cwd, { homeDir: options.homeDir }) : null;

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

      if (/\bgit\s+commit\b/.test(cmd)) {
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

    let askReason = null;

    for (const edit of edits) {
      const editCwd = edit.cwd || cwd;
      const cfg = loadRepoGuardrailsConfig(editCwd, { homeDir: options.homeDir });
      const relPath = normalizeRelative(edit.filePath, editCwd);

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
        if (matchesPrefixOrSegment(relPath, frozen)) {
          return {
            decision: 'deny',
            host,
            reason: `[aegis 路径冻结锁] 禁止写入受保护的冻结路径 (${frozen}): ${relPath}`,
          };
        }
      }

      const taskScope = getTaskScope(editCwd);
      const scopeVerdict = isPathAllowedByTaskScope(relPath, taskScope);
      if (!scopeVerdict.allowed) {
        return {
          decision: 'deny',
          host,
          reason: `[aegis 任务范围锁] ${scopeVerdict.reason}: ${relPath}。若需扩围请停手触发止损重规划（Re-plan Stop-Loss）。`,
        };
      }

      if (edit.newContent) {
        for (const sec of SECRET_PATTERNS) {
          if (sec.regex.test(edit.newContent)) {
            return {
              decision: 'deny',
              host,
              reason: `[aegis 密钥防泄漏] 检测到写入内容包含疑似明文 ${sec.name}，已硬拦截: ${relPath}`,
            };
          }
        }

        if (cfg.projectScope !== 'frontend' && cfg.backendEnabled && cfg.architecture?.enabled !== false) {
          const archErrors = scanArchitectureContent(relPath, edit.newContent, cfg.architecture, {
            isSnippet: true,
          });
          if (archErrors.length > 0) {
            return {
              decision: 'deny',
              host,
              reason: archErrors[0],
            };
          }
        }

        for (const rule of cfg.learnedForbidPatterns || []) {
          if (!rule?.pattern || !isFileMatchingLearnedDomain(relPath, rule.domain)) continue;
          try {
            if (new RegExp(rule.pattern).test(edit.newContent)) {
              return {
                decision: 'deny',
                host,
                reason: `[aegis 自进化经验拦截 ${rule.id}] ${rule.title}: ${rule.reason}`,
              };
            }
          } catch {
            // ignore broken custom regex
          }
        }
      }

      for (const shellFile of cfg.globalShellPaths) {
        if (matchesPrefixOrSegment(relPath, shellFile)) {
          askReason = `[aegis 全局壳文件保护] 修改全局共享文件 ${relPath} 易污染全站页面，请确认已在任务范围内。`;
        }
      }

      for (const envPat of DEFAULT_HOOK_CONFIG.sensitiveFilePatterns) {
        if (envPat.test(relPath)) {
          askReason = `[aegis 凭据文件保护] 正在修改本地环境/配置敏感文件 ${relPath}，请确认不要提交至 Git。`;
        }
      }
    }

    if (askReason) {
      return { decision: 'force_ask', host, reason: askReason };
    }

    return { decision: 'allow', host };
  } catch {
    return { decision: 'allow', host: 'antigravity' };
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
  const out = formatPreToolResponse(verdict, verdict.host);
  process.stdout.write(JSON.stringify(out) + '\n');
}
