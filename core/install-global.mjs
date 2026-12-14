import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGlobalBridgeSource } from './agent-adapters.mjs';
import { syncManagedFile } from './managed-files.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TPL_DIR = path.join(ROOT_DIR, 'templates');

// The standalone installation in ~/.aegis runs without the package manifest.
export const AEGIS_VERSION = '1.6.0';

export const SUPPORTED_GLOBAL_TARGETS = Object.freeze([
  'antigravity',
  'claude',
  'codex',
  'gemini',
  'qwen',
  'codebuddy',
  'iflow',
  'kimi',
  'pi',
  'opencode',
  'dsh',
]);

const CORE_GLOBAL_TARGETS = ['antigravity', 'claude', 'codex', 'dsh'];
const KIMI_BLOCK_START = '# >>> aegis-hooks-start >>>';
const KIMI_BLOCK_END = '# <<< aegis-hooks-end <<<';

function isAegisHookCommand(cmd) {
  const s = String(cmd || '');
  return (
    s.includes('aegis.mjs') &&
    /\bhook\s+(?:pre-tool-use|session-start|pre-invocation|user-prompt-submit|pulse|stop)\b/.test(s)
  );
}

function backupIfExists(filePath, dryRun, logs) {
  if (!fs.existsSync(filePath)) return;
  const bakPath = `${filePath}.aegis.bak`;
  if (!dryRun && !fs.existsSync(bakPath)) {
    fs.copyFileSync(filePath, bakPath);
  }
  logs.push(`backup: ${bakPath}`);
}

function mergeReferenceLine(filePath, refLine, dryRun, logs) {
  let current = '';
  if (fs.existsSync(filePath)) {
    current = fs.readFileSync(filePath, 'utf8');
    if (current.includes(refLine)) {
      logs.push(`unchanged: ${filePath}`);
      return;
    }
    backupIfExists(filePath, dryRun, logs);
  }
  const next = current.trim() ? `${current.trimEnd()}\n${refLine}\n` : `${refLine}\n`;
  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, next, 'utf8');
  }
  logs.push(`updated: ${filePath}`);
}

function mergeHookList(existingList, newEntry) {
  const list = Array.isArray(existingList) ? [...existingList] : [];
  const already = list.some((item) =>
    Array.isArray(item?.hooks) && item.hooks.some((h) => isAegisHookCommand(h?.command))
  );
  if (!already) {
    list.push(newEntry);
  }
  return list;
}

function resolveGlobalTargets(homeDir, rawTargets = 'auto') {
  const opt = String(rawTargets || 'auto').trim().toLowerCase();
  if (!opt || opt === 'auto') {
    const out = new Set(CORE_GLOBAL_TARGETS);
    if (fs.existsSync(path.join(homeDir, '.gemini', 'settings.json'))) out.add('gemini');
    if (fs.existsSync(path.join(homeDir, '.qwen'))) out.add('qwen');
    if (fs.existsSync(path.join(homeDir, '.codebuddy'))) out.add('codebuddy');
    if (fs.existsSync(path.join(homeDir, '.iflow'))) out.add('iflow');
    if (fs.existsSync(path.join(homeDir, '.kimi-code'))) out.add('kimi');
    if (fs.existsSync(path.join(homeDir, '.pi'))) out.add('pi');
    if (fs.existsSync(path.join(homeDir, '.config', 'opencode'))) out.add('opencode');
    return { targets: out, explicitDsh: fs.existsSync(path.join(homeDir, '.deepseek-harness')) };
  }
  if (opt === 'all') {
    return { targets: new Set(SUPPORTED_GLOBAL_TARGETS), explicitDsh: true };
  }
  const requested = opt
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const t of requested) {
    if (!SUPPORTED_GLOBAL_TARGETS.includes(t)) {
      throw new Error(
        `未知宿主目标 "${t}"，可选值: auto, all, ${SUPPORTED_GLOBAL_TARGETS.join(', ')}`
      );
    }
  }
  return { targets: new Set(requested), explicitDsh: requested.includes('dsh') };
}

function mergeJsonHooksFile(filePath, eventEntries, dryRun, logs) {
  let obj = {};
  if (fs.existsSync(filePath)) {
    obj = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    backupIfExists(filePath, dryRun, logs);
  }
  obj.hooks = obj.hooks || {};
  for (const [eventName, entry] of Object.entries(eventEntries)) {
    obj.hooks[eventName] = mergeHookList(obj.hooks[eventName], entry);
  }
  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  }
  logs.push(`updated: ${filePath}`);
}

function removeJsonHooksFile(filePath, eventNames, dryRun, logs) {
  if (!fs.existsSync(filePath)) return;
  const bin = JSON.stringify(path.join(path.dirname(filePath), '..', '.aegis/bin/aegis.mjs'));
  const raw = fs.readFileSync(filePath, 'utf8');
  if (!raw.includes('aegis.mjs')) return;
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch {
    logs.push(`preserved (invalid JSON, inspect hooks manually): ${filePath}`);
    return;
  }
  let changed = false;
  for (const ev of eventNames) {
    if (!Array.isArray(obj.hooks?.[ev])) continue;
    obj.hooks[ev] = obj.hooks[ev].flatMap((item) => {
      if (!Array.isArray(item?.hooks)) return [item];
      const hooks = item.hooks.filter((h) =>
        !(isAegisHookCommand(h?.command) && String(h.command).includes(bin))
      );
      if (hooks.length === item.hooks.length) return [item];
      changed = true;
      return hooks.length ? [{ ...item, hooks }] : [];
    });
  }
  if (changed) {
    if (!dryRun) fs.writeFileSync(filePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    logs.push(`cleaned: ${filePath}`);
  }
}

function mergeDelimitedTomlBlock(filePath, blockContent, dryRun, logs) {
  let current = '';
  if (fs.existsSync(filePath)) {
    current = fs.readFileSync(filePath, 'utf8');
    backupIfExists(filePath, dryRun, logs);
  }
  const wrapped = `${KIMI_BLOCK_START}\n${blockContent.trimEnd()}\n${KIMI_BLOCK_END}\n`;
  const blockRe = new RegExp(`${KIMI_BLOCK_START}[\\s\\S]*?${KIMI_BLOCK_END}\\n?`, 'g');
  const cleaned = current.replace(blockRe, '').trimEnd();
  const next = cleaned ? `${cleaned}\n\n${wrapped}` : wrapped;
  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, next, 'utf8');
  }
  logs.push(`updated: ${filePath}`);
}

function removeDelimitedTomlBlock(filePath, dryRun, logs) {
  if (!fs.existsSync(filePath)) return;
  const current = fs.readFileSync(filePath, 'utf8');
  const blockRe = new RegExp(`\\n?${KIMI_BLOCK_START}[\\s\\S]*?${KIMI_BLOCK_END}\\n?`, 'g');
  if (!blockRe.test(current)) return;
  const next = current.replace(blockRe, '\n').trim();
  if (!dryRun) {
    fs.writeFileSync(filePath, next ? `${next}\n` : '', 'utf8');
  }
  logs.push(`cleaned: ${filePath}`);
}

const AGY_TEMPLATES = {
  'rules/AGENTS.md': 'GLOBAL_AGENTS.md',
  'agents/code-auditor.md': 'code-auditor.md',
  'skills/code-review/SKILL.md': 'code-review-skill.md',
  'skills/task-breakdown/SKILL.md': 'task-breakdown-skill.md',
  'skills/aegis-learn/SKILL.md': 'aegis-learn-skill.md',
};

const BRIDGES = {
  pi: '.pi/agent/extensions/aegis.mjs',
  opencode: '.config/opencode/plugins/aegis.mjs',
  dsh: '.deepseek-harness/plugins/aegis.mjs',
};

function removePluginFiles(homeDir, options) {
  const plugin = path.join(homeDir, '.gemini/config/plugins/aegis');
  const files = ['plugin.json', 'hooks.json', 'rules/CUSTOM_LESSONS.md', ...Object.keys(AGY_TEMPLATES)];
  for (const name of files) {
    const file = path.join(plugin, name);
    const removed = syncManagedFile(homeDir, file, null, options);
    if (!removed || options.dryRun) continue;
    // Never recursively delete user files or a plugin installed from a Git checkout.
    for (let dir = path.dirname(file); dir !== path.dirname(plugin); dir = path.dirname(dir)) {
      if (!fs.lstatSync(dir).isDirectory() || fs.readdirSync(dir).length) break;
      fs.rmdirSync(dir);
    }
  }
}

function copyDirRecursive(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export function installGlobal(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const dryRun = Boolean(options.dryRun);
  const keepCodexEffort = Boolean(options.keepCodexEffort);
  const nodeBin = options.nodeBin || 'node';
  const { targets, explicitDsh } = resolveGlobalTargets(homeDir, options.targets);
  const logs = [];

  // 1. 将自包含运行时 (bin/ core/ templates/ index.mjs) 落地到 ~/.aegis/，不依赖克隆源码目录保留
  const globalStore = path.join(homeDir, '.aegis');
  const stagedBinPath = path.join(globalStore, 'bin', 'aegis.mjs');
  const stagedIndexPath = path.join(globalStore, 'index.mjs');
  const globalRulesPath = path.join(globalStore, 'GLOBAL_AGENTS.md');
  const globalStdPath = path.join(globalStore, 'ENGINEERING_STANDARD.md');
  const dshAdapterPath = path.join(globalStore, 'adapters', 'dsh-aegis.mjs');

  const hookBase = `${nodeBin} ${JSON.stringify(stagedBinPath)}`;
  const hookCommand = `${hookBase} hook pre-tool-use`;
  const sessionStartCommand = `${hookBase} hook session-start`;
  const preInvocationCommand = `${hookBase} hook pre-invocation`;
  const userPromptSubmitCommand = `${hookBase} hook user-prompt-submit`;
  const stopHookCommand = `${hookBase} hook stop`;

  if (!dryRun) {
    copyDirRecursive(path.join(ROOT_DIR, 'bin'), path.join(globalStore, 'bin'));
    copyDirRecursive(path.join(ROOT_DIR, 'core'), path.join(globalStore, 'core'));
    copyDirRecursive(path.join(ROOT_DIR, 'templates'), path.join(globalStore, 'templates'));
    fs.copyFileSync(path.join(ROOT_DIR, 'index.mjs'), stagedIndexPath);
    fs.copyFileSync(path.join(TPL_DIR, 'GLOBAL_AGENTS.md'), globalRulesPath);
    fs.copyFileSync(path.join(TPL_DIR, 'ENGINEERING_STANDARD.md'), globalStdPath);
    fs.mkdirSync(path.dirname(dshAdapterPath), { recursive: true });
    fs.writeFileSync(dshAdapterPath, buildGlobalBridgeSource('dsh', stagedIndexPath), 'utf8');
    if (process.platform !== 'win32') {
      fs.chmodSync(stagedBinPath, 0o755);
    }
  }
  logs.push(`staged runtime: ${globalStore}`);
  logs.push(`synced: ${globalRulesPath}`);
  logs.push(`synced: ${globalStdPath}`);
  logs.push(`staged adapter: ${dshAdapterPath}`);

  const customLessonsPath = path.join(globalStore, 'custom', 'GLOBAL_LESSONS.md');
  const hasCustomLessons =
    fs.existsSync(customLessonsPath) && fs.readFileSync(customLessonsPath, 'utf8').trim();
  const mergeGlobalRefs = (targetFile) => {
    mergeReferenceLine(targetFile, `@${globalRulesPath}`, dryRun, logs);
    if (hasCustomLessons) {
      mergeReferenceLine(targetFile, `@${customLessonsPath}`, dryRun, logs);
    }
  };

  // 2. 安装 Antigravity 全局插件 ~/.gemini/config/plugins/aegis/
  if (targets.has('antigravity')) {
    const agyPluginDir = path.join(homeDir, '.gemini', 'config', 'plugins', 'aegis');
    const agyPluginJson = {
      name: 'aegis',
      displayName: 'Aegis — 全栈工程边界、内核断网门禁与独立只读审查套件',
      version: AEGIS_VERSION,
      description:
        '全通道 PreToolUse 硬拦截 + SessionStart/PreInvocation/Stop 防失忆闭环 + 国内外全生态 Agent 适配 + 物理只读 code-auditor',
      disabled: false,
    };
    const agyHooksJson = {
      'aegis-pre-tool': {
        enabled: true,
        PreToolUse: [
          {
            matcher:
              'edit_file|write_file|mcp_agy-fast_fast_apply_edits|apply_edits|call_mcp_tool|run_command|mcp_agy-fast_fast_run_checks|run_checks',
            hooks: [{ type: 'command', command: hookCommand, timeout: 10 }],
          },
        ],
      },
      'aegis-lifecycle': {
        enabled: true,
        SessionStart: [{ type: 'command', command: sessionStartCommand, timeout: 5 }],
        PreInvocation: [{ type: 'command', command: preInvocationCommand, timeout: 5 }],
        Stop: [{ type: 'command', command: stopHookCommand, timeout: 10 }],
      },
    };
    const files = {
      'plugin.json': JSON.stringify(agyPluginJson, null, 2) + '\n',
      'hooks.json': JSON.stringify(agyHooksJson, null, 2) + '\n',
      'rules/CUSTOM_LESSONS.md': hasCustomLessons ? fs.readFileSync(customLessonsPath) : null,
    };
    for (const [name, template] of Object.entries(AGY_TEMPLATES)) {
      files[name] = fs.readFileSync(path.join(TPL_DIR, template));
    }
    for (const [name, content] of Object.entries(files)) {
      syncManagedFile(homeDir, path.join(agyPluginDir, name), content, { dryRun, logs });
    }
  }

  // 3. 对齐 Codex (~/.codex)
  if (targets.has('codex')) {
    const codexDir = path.join(homeDir, '.codex');
    mergeGlobalRefs(path.join(codexDir, 'AGENTS.md'));

    const codexConfigPath = path.join(codexDir, 'config.toml');
    if (!keepCodexEffort && fs.existsSync(codexConfigPath)) {
      const rawToml = fs.readFileSync(codexConfigPath, 'utf8');
      if (/^\s*model_reasoning_effort\s*=\s*["']low["']/m.test(rawToml)) {
        backupIfExists(codexConfigPath, dryRun, logs);
        const nextToml = rawToml.replace(
          /^(\s*model_reasoning_effort\s*=\s*)["']low["']/m,
          '$1"high"'
        );
        if (!dryRun) fs.writeFileSync(codexConfigPath, nextToml, 'utf8');
        logs.push(`upgraded reasoning_effort -> high: ${codexConfigPath}`);
      }
    }

    mergeJsonHooksFile(
      path.join(codexDir, 'hooks.json'),
      {
        PreToolUse: {
          matcher: 'Edit|Write|MultiEdit|Bash',
          hooks: [{ type: 'command', command: hookCommand, timeout: 10 }],
        },
        SessionStart: {
          matcher: '',
          hooks: [{ type: 'command', command: sessionStartCommand, timeout: 5 }],
        },
        Stop: {
          matcher: '',
          hooks: [{ type: 'command', command: stopHookCommand, timeout: 10 }],
        },
      },
      dryRun,
      logs
    );
  }

  // 4. 对齐 Claude Code (~/.claude)
  if (targets.has('claude')) {
    const claudeDir = path.join(homeDir, '.claude');
    mergeGlobalRefs(path.join(claudeDir, 'CLAUDE.md'));

    syncManagedFile(
      homeDir, path.join(claudeDir, 'agents/code-auditor.md'),
      fs.readFileSync(path.join(TPL_DIR, 'code-auditor.md')), { dryRun, logs }
    );

    mergeJsonHooksFile(
      path.join(claudeDir, 'settings.json'),
      {
        PreToolUse: {
          matcher: 'Edit|Write|MultiEdit|Bash',
          hooks: [{ type: 'command', command: hookCommand, timeout: 10 }],
        },
        SessionStart: {
          matcher: '',
          hooks: [{ type: 'command', command: sessionStartCommand, timeout: 5 }],
        },
        UserPromptSubmit: {
          matcher: '',
          hooks: [{ type: 'command', command: userPromptSubmitCommand, timeout: 5 }],
        },
        Stop: {
          matcher: '',
          hooks: [{ type: 'command', command: stopHookCommand, timeout: 10 }],
        },
      },
      dryRun,
      logs
    );
  }

  // 5. 按需智能挂载国内外开源 Agent（仅宿主已存在或显式 --targets 指定时写入）
  if (targets.has('gemini')) {
    const geminiDir = path.join(homeDir, '.gemini');
    mergeGlobalRefs(path.join(geminiDir, 'GEMINI.md'));
    mergeJsonHooksFile(
      path.join(geminiDir, 'settings.json'),
      {
        BeforeTool: {
          matcher: 'write_file|replace|edit_file|run_shell_command',
          hooks: [{ name: 'aegis-before-tool', type: 'command', command: `${hookCommand} --host gemini`, timeout: 10 }],
        },
        SessionStart: {
          matcher: '*',
          hooks: [{ name: 'aegis-session-start', type: 'command', command: `${sessionStartCommand} --host gemini`, timeout: 5 }],
        },
        AfterAgent: {
          matcher: '*',
          hooks: [{ name: 'aegis-after-agent', type: 'command', command: `${stopHookCommand} --host gemini`, timeout: 10 }],
        },
      },
      dryRun,
      logs
    );
  }

  if (targets.has('qwen')) {
    const qwenDir = path.join(homeDir, '.qwen');
    mergeGlobalRefs(path.join(qwenDir, 'QWEN.md'));
    mergeJsonHooksFile(
      path.join(qwenDir, 'settings.json'),
      {
        PreToolUse: {
          matcher: 'Edit|Write|MultiEdit|Bash|write_file|replace|run_shell_command',
          hooks: [{ type: 'command', command: `${hookCommand} --host claude`, timeout: 10 }],
        },
        UserPromptSubmit: {
          matcher: '',
          hooks: [{ type: 'command', command: `${userPromptSubmitCommand} --host claude`, timeout: 5 }],
        },
        Stop: {
          matcher: '',
          hooks: [{ type: 'command', command: `${stopHookCommand} --host claude`, timeout: 10 }],
        },
      },
      dryRun,
      logs
    );
  }

  if (targets.has('codebuddy')) {
    const cbDir = path.join(homeDir, '.codebuddy');
    mergeGlobalRefs(path.join(cbDir, 'CODEBUDDY.md'));
    syncManagedFile(
      homeDir, path.join(cbDir, 'agents/code-auditor.md'),
      fs.readFileSync(path.join(TPL_DIR, 'code-auditor.md')), { dryRun, logs }
    );
    mergeJsonHooksFile(
      path.join(cbDir, 'settings.json'),
      {
        PreToolUse: {
          matcher: 'Edit|Write|MultiEdit|Bash',
          hooks: [{ type: 'command', command: `${hookCommand} --host claude`, timeout: 10 }],
        },
        SessionStart: {
          matcher: '',
          hooks: [{ type: 'command', command: `${sessionStartCommand} --host claude`, timeout: 5 }],
        },
        UserPromptSubmit: {
          matcher: '',
          hooks: [{ type: 'command', command: `${userPromptSubmitCommand} --host claude`, timeout: 5 }],
        },
        Stop: {
          matcher: '',
          hooks: [{ type: 'command', command: `${stopHookCommand} --host claude`, timeout: 10 }],
        },
      },
      dryRun,
      logs
    );
  }

  if (targets.has('iflow')) {
    const iflowDir = path.join(homeDir, '.iflow');
    mergeGlobalRefs(path.join(iflowDir, 'IFLOW.md'));
    mergeJsonHooksFile(
      path.join(iflowDir, 'settings.json'),
      {
        PreToolUse: {
          matcher: 'Edit|Write|MultiEdit|Bash|write_file|replace|run_shell_command',
          hooks: [{ type: 'command', command: `${hookCommand} --host claude`, timeout: 10 }],
        },
      },
      dryRun,
      logs
    );
  }

  if (targets.has('kimi')) {
    const kimiDir = path.join(homeDir, '.kimi-code');
    mergeGlobalRefs(path.join(kimiDir, 'AGENTS.md'));
    const kimiToml = [
      '[[hooks]]',
      'event = "PreToolUse"',
      'matcher = "Bash|Write|Edit|write_file|edit"',
      `command = ${JSON.stringify(`${hookCommand} --host exit2`)}`,
      'timeout = 10',
      '',
      '[[hooks]]',
      'event = "Stop"',
      'matcher = "*"',
      `command = ${JSON.stringify(`${stopHookCommand} --host exit2`)}`,
      'timeout = 10',
    ].join('\n');
    mergeDelimitedTomlBlock(path.join(kimiDir, 'config.toml'), kimiToml, dryRun, logs);
  }

  if (targets.has('pi')) mergeGlobalRefs(path.join(homeDir, '.pi/agent/AGENTS.md'));
  if (targets.has('opencode')) mergeGlobalRefs(path.join(homeDir, '.config/opencode/AGENTS.md'));
  for (const [host, relative] of Object.entries(BRIDGES)) {
    if (!targets.has(host) || (host === 'dsh' && !explicitDsh)) continue;
    syncManagedFile(homeDir, path.join(homeDir, relative), buildGlobalBridgeSource(host, stagedIndexPath), { dryRun, logs });
  }

  const binDir = path.join(homeDir, '.local/bin');
  if (process.platform === 'win32') {
    const shim = `@echo off\r\nnode "${stagedBinPath}" %*\r\n`;
    syncManagedFile(homeDir, path.join(binDir, 'aegis.cmd'), shim, { dryRun, logs });
  } else {
    syncManagedFile(homeDir, path.join(binDir, 'aegis'), stagedBinPath, { dryRun, logs, symlink: true });
  }

  const customArchiveDir = path.join(homeDir, '.aegis', 'custom');
  if (fs.existsSync(customArchiveDir)) {
    logs.push(`preserved user learned archive: ${customArchiveDir}`);
  }

  return { dryRun, homeDir, logs };
}

export function uninstallGlobal(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const dryRun = Boolean(options.dryRun);
  const logs = [];

  removePluginFiles(homeDir, { dryRun, logs });

  const globalRulesRef = `@${path.join(homeDir, '.aegis', 'GLOBAL_AGENTS.md')}`;
  const customLessonsRef = `@${path.join(homeDir, '.aegis', 'custom', 'GLOBAL_LESSONS.md')}`;
  for (const mdFile of [
    path.join(homeDir, '.codex', 'AGENTS.md'),
    path.join(homeDir, '.claude', 'CLAUDE.md'),
    path.join(homeDir, '.gemini', 'GEMINI.md'),
    path.join(homeDir, '.qwen', 'QWEN.md'),
    path.join(homeDir, '.codebuddy', 'CODEBUDDY.md'),
    path.join(homeDir, '.iflow', 'IFLOW.md'),
    path.join(homeDir, '.kimi-code', 'AGENTS.md'),
    path.join(homeDir, '.pi', 'agent', 'AGENTS.md'),
    path.join(homeDir, '.config', 'opencode', 'AGENTS.md'),
  ]) {
    if (fs.existsSync(mdFile)) {
      const current = fs.readFileSync(mdFile, 'utf8');
      const next = current
        .split('\n')
        .filter((l) => l.trim() !== globalRulesRef && l.trim() !== customLessonsRef)
        .join('\n');
      if (next === current) continue;
      if (!dryRun) fs.writeFileSync(mdFile, next);
      logs.push(`cleaned: ${mdFile}`);
    }
  }

  removeJsonHooksFile(
    path.join(homeDir, '.codex', 'hooks.json'),
    ['PreToolUse', 'SessionStart', 'Stop'],
    dryRun,
    logs
  );
  removeJsonHooksFile(
    path.join(homeDir, '.claude', 'settings.json'),
    ['PreToolUse', 'SessionStart', 'UserPromptSubmit', 'Stop'],
    dryRun,
    logs
  );
  removeJsonHooksFile(
    path.join(homeDir, '.gemini', 'settings.json'),
    ['BeforeTool', 'SessionStart', 'AfterAgent'],
    dryRun,
    logs
  );
  removeJsonHooksFile(
    path.join(homeDir, '.qwen', 'settings.json'),
    ['PreToolUse', 'UserPromptSubmit', 'Stop'],
    dryRun,
    logs
  );
  removeJsonHooksFile(
    path.join(homeDir, '.codebuddy', 'settings.json'),
    ['PreToolUse', 'SessionStart', 'UserPromptSubmit', 'Stop'],
    dryRun,
    logs
  );
  removeJsonHooksFile(
    path.join(homeDir, '.iflow', 'settings.json'),
    ['PreToolUse'],
    dryRun,
    logs
  );
  removeDelimitedTomlBlock(path.join(homeDir, '.kimi-code', 'config.toml'), dryRun, logs);

  for (const host of ['claude', 'codebuddy']) {
    syncManagedFile(homeDir, path.join(homeDir, `.${host}`, 'agents/code-auditor.md'), null, { dryRun, logs });
  }
  for (const relative of Object.values(BRIDGES)) {
    syncManagedFile(homeDir, path.join(homeDir, relative), null, { dryRun, logs });
  }
  syncManagedFile(homeDir, path.join(homeDir, '.local/bin/aegis'), null, { dryRun, logs, symlink: true });
  syncManagedFile(homeDir, path.join(homeDir, '.local/bin/aegis.cmd'), null, { dryRun, logs });

  const customArchiveDir = path.join(homeDir, '.aegis', 'custom');
  if (fs.existsSync(customArchiveDir)) {
    logs.push(`preserved user learned archive: ${customArchiveDir}`);
  }

  return { dryRun, homeDir, logs };
}
