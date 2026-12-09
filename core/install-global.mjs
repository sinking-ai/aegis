import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TPL_DIR = path.join(ROOT_DIR, 'templates');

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

function removeHookFromList(existingList) {
  if (!Array.isArray(existingList)) return [];
  return existingList.filter(
    (item) => !(Array.isArray(item?.hooks) && item.hooks.some((h) => isAegisHookCommand(h?.command)))
  );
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
  const logs = [];

  // 1. 将自包含运行时 (bin/ core/ templates/) 落地到 ~/.aegis/，不依赖克隆源码目录保留
  const globalStore = path.join(homeDir, '.aegis');
  const stagedBinPath = path.join(globalStore, 'bin', 'aegis.mjs');
  const globalRulesPath = path.join(globalStore, 'GLOBAL_AGENTS.md');
  const globalStdPath = path.join(globalStore, 'ENGINEERING_STANDARD.md');
  const hookCommand = `${nodeBin} ${JSON.stringify(stagedBinPath)} hook pre-tool-use`;
  const sessionStartCommand = `${nodeBin} ${JSON.stringify(stagedBinPath)} hook session-start`;
  const preInvocationCommand = `${nodeBin} ${JSON.stringify(stagedBinPath)} hook pre-invocation`;
  const userPromptSubmitCommand = `${nodeBin} ${JSON.stringify(stagedBinPath)} hook user-prompt-submit`;
  const stopHookCommand = `${nodeBin} ${JSON.stringify(stagedBinPath)} hook stop`;

  if (!dryRun) {
    copyDirRecursive(path.join(ROOT_DIR, 'bin'), path.join(globalStore, 'bin'));
    copyDirRecursive(path.join(ROOT_DIR, 'core'), path.join(globalStore, 'core'));
    copyDirRecursive(path.join(ROOT_DIR, 'templates'), path.join(globalStore, 'templates'));
    fs.copyFileSync(path.join(TPL_DIR, 'GLOBAL_AGENTS.md'), globalRulesPath);
    fs.copyFileSync(path.join(TPL_DIR, 'ENGINEERING_STANDARD.md'), globalStdPath);
    if (process.platform !== 'win32') {
      fs.chmodSync(stagedBinPath, 0o755);
    }
  }
  logs.push(`staged runtime: ${globalStore}`);
  logs.push(`synced: ${globalRulesPath}`);
  logs.push(`synced: ${globalStdPath}`);

  // 2. 安装 Antigravity 全局插件 ~/.gemini/config/plugins/aegis/
  const agyPluginDir = path.join(homeDir, '.gemini', 'config', 'plugins', 'aegis');
  const agyPluginJson = {
    name: 'aegis',
    displayName: 'Aegis — 全栈工程边界、内核断网门禁与独立只读审查套件',
    version: '1.3.0',
    description:
      '全通道 PreToolUse 硬拦截 + SessionStart/PreInvocation/Stop 防失忆闭环 + 物理只读 code-auditor 审查官 + L1-L3 分级验收规范',
    disabled: false,
  };
  const agyHooksJson = {
    'aegis-pre-tool': {
      enabled: true,
      PreToolUse: [
        {
          matcher:
            'edit_file|write_file|mcp_agy-fast_fast_apply_edits|apply_edits|call_mcp_tool|run_command|mcp_agy-fast_fast_run_checks|run_checks',
          hooks: [
            {
              type: 'command',
              command: hookCommand,
              timeout: 10,
            },
          ],
        },
      ],
    },
    'aegis-lifecycle': {
      enabled: true,
      SessionStart: [
        {
          type: 'command',
          command: sessionStartCommand,
          timeout: 5,
        },
      ],
      PreInvocation: [
        {
          type: 'command',
          command: preInvocationCommand,
          timeout: 5,
        },
      ],
      Stop: [
        {
          type: 'command',
          command: stopHookCommand,
          timeout: 10,
        },
      ],
    },
  };
  if (!dryRun) {
    fs.mkdirSync(path.join(agyPluginDir, 'rules'), { recursive: true });
    fs.mkdirSync(path.join(agyPluginDir, 'agents'), { recursive: true });
    fs.mkdirSync(path.join(agyPluginDir, 'skills', 'code-review'), { recursive: true });
    fs.mkdirSync(path.join(agyPluginDir, 'skills', 'task-breakdown'), { recursive: true });
    fs.mkdirSync(path.join(agyPluginDir, 'skills', 'aegis-learn'), { recursive: true });
    fs.writeFileSync(path.join(agyPluginDir, 'plugin.json'), JSON.stringify(agyPluginJson, null, 2) + '\n');
    fs.writeFileSync(path.join(agyPluginDir, 'hooks.json'), JSON.stringify(agyHooksJson, null, 2) + '\n');
    fs.copyFileSync(path.join(TPL_DIR, 'GLOBAL_AGENTS.md'), path.join(agyPluginDir, 'rules', 'AGENTS.md'));
    fs.copyFileSync(path.join(TPL_DIR, 'code-auditor.md'), path.join(agyPluginDir, 'agents', 'code-auditor.md'));
    fs.copyFileSync(path.join(TPL_DIR, 'code-review-skill.md'), path.join(agyPluginDir, 'skills', 'code-review', 'SKILL.md'));
    fs.copyFileSync(path.join(TPL_DIR, 'task-breakdown-skill.md'), path.join(agyPluginDir, 'skills', 'task-breakdown', 'SKILL.md'));
    fs.copyFileSync(path.join(TPL_DIR, 'aegis-learn-skill.md'), path.join(agyPluginDir, 'skills', 'aegis-learn', 'SKILL.md'));
    const customLessonsSrc = path.join(globalStore, 'custom', 'GLOBAL_LESSONS.md');
    if (fs.existsSync(customLessonsSrc) && fs.readFileSync(customLessonsSrc, 'utf8').trim()) {
      fs.copyFileSync(customLessonsSrc, path.join(agyPluginDir, 'rules', 'CUSTOM_LESSONS.md'));
    }
  }
  logs.push(`plugin: ${agyPluginDir}`);

  // 3. 对齐 Codex (~/.codex)
  const codexDir = path.join(homeDir, '.codex');
  const customLessonsPath = path.join(globalStore, 'custom', 'GLOBAL_LESSONS.md');
  mergeReferenceLine(path.join(codexDir, 'AGENTS.md'), `@${globalRulesPath}`, dryRun, logs);
  if (fs.existsSync(customLessonsPath) && fs.readFileSync(customLessonsPath, 'utf8').trim()) {
    mergeReferenceLine(path.join(codexDir, 'AGENTS.md'), `@${customLessonsPath}`, dryRun, logs);
  }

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

  const codexHooksPath = path.join(codexDir, 'hooks.json');
  let codexHooks = { hooks: {} };
  if (fs.existsSync(codexHooksPath)) {
    codexHooks = JSON.parse(fs.readFileSync(codexHooksPath, 'utf8'));
    backupIfExists(codexHooksPath, dryRun, logs);
  }
  codexHooks.hooks = codexHooks.hooks || {};
  codexHooks.hooks.PreToolUse = mergeHookList(codexHooks.hooks.PreToolUse, {
    matcher: 'Edit|Write|MultiEdit|Bash',
    hooks: [{ type: 'command', command: hookCommand, timeout: 10 }],
  });
  codexHooks.hooks.SessionStart = mergeHookList(codexHooks.hooks.SessionStart, {
    matcher: '',
    hooks: [{ type: 'command', command: sessionStartCommand, timeout: 5 }],
  });
  codexHooks.hooks.Stop = mergeHookList(codexHooks.hooks.Stop, {
    matcher: '',
    hooks: [{ type: 'command', command: stopHookCommand, timeout: 10 }],
  });
  if (!dryRun) {
    fs.mkdirSync(codexDir, { recursive: true });
    fs.writeFileSync(codexHooksPath, JSON.stringify(codexHooks, null, 2) + '\n');
  }
  logs.push(`updated: ${codexHooksPath}`);

  // 4. 对齐 Claude Code (~/.claude)
  const claudeDir = path.join(homeDir, '.claude');
  mergeReferenceLine(path.join(claudeDir, 'CLAUDE.md'), `@${globalRulesPath}`, dryRun, logs);
  if (fs.existsSync(customLessonsPath) && fs.readFileSync(customLessonsPath, 'utf8').trim()) {
    mergeReferenceLine(path.join(claudeDir, 'CLAUDE.md'), `@${customLessonsPath}`, dryRun, logs);
  }

  const claudeAuditorPath = path.join(claudeDir, 'agents', 'code-auditor.md');
  if (!dryRun) {
    fs.mkdirSync(path.dirname(claudeAuditorPath), { recursive: true });
    fs.copyFileSync(path.join(TPL_DIR, 'code-auditor.md'), claudeAuditorPath);
  }
  logs.push(`agent: ${claudeAuditorPath}`);

  const claudeSettingsPath = path.join(claudeDir, 'settings.json');
  let claudeSettings = {};
  if (fs.existsSync(claudeSettingsPath)) {
    claudeSettings = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));
    backupIfExists(claudeSettingsPath, dryRun, logs);
  }
  claudeSettings.hooks = claudeSettings.hooks || {};
  claudeSettings.hooks.PreToolUse = mergeHookList(claudeSettings.hooks.PreToolUse, {
    matcher: 'Edit|Write|MultiEdit|Bash',
    hooks: [{ type: 'command', command: hookCommand, timeout: 10 }],
  });
  claudeSettings.hooks.SessionStart = mergeHookList(claudeSettings.hooks.SessionStart, {
    matcher: '',
    hooks: [{ type: 'command', command: sessionStartCommand, timeout: 5 }],
  });
  claudeSettings.hooks.UserPromptSubmit = mergeHookList(claudeSettings.hooks.UserPromptSubmit, {
    matcher: '',
    hooks: [{ type: 'command', command: userPromptSubmitCommand, timeout: 5 }],
  });
  claudeSettings.hooks.Stop = mergeHookList(claudeSettings.hooks.Stop, {
    matcher: '',
    hooks: [{ type: 'command', command: stopHookCommand, timeout: 10 }],
  });
  if (!dryRun) {
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(claudeSettingsPath, JSON.stringify(claudeSettings, null, 2) + '\n');
  }
  logs.push(`updated: ${claudeSettingsPath}`);

  // 5. 跨平台安装 ~/.local/bin/aegis (Unix 软链 / Windows .cmd shim)
  if (process.platform === 'win32') {
    const winCmdPath = path.join(homeDir, '.local', 'bin', 'aegis.cmd');
    if (!dryRun) {
      fs.mkdirSync(path.dirname(winCmdPath), { recursive: true });
      fs.writeFileSync(winCmdPath, `@echo off\r\nnode "${stagedBinPath}" %*\r\n`, 'utf8');
    }
    logs.push(`win-shim: ${winCmdPath} -> ${stagedBinPath}`);
  } else {
    const localBinLink = path.join(homeDir, '.local', 'bin', 'aegis');
    if (!dryRun) {
      fs.mkdirSync(path.dirname(localBinLink), { recursive: true });
      try {
        if (fs.lstatSync(localBinLink)) fs.unlinkSync(localBinLink);
      } catch {
        // ignore missing
      }
      fs.symlinkSync(stagedBinPath, localBinLink);
    }
    logs.push(`symlink: ${localBinLink} -> ${stagedBinPath}`);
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

  const agyPluginDir = path.join(homeDir, '.gemini', 'config', 'plugins', 'aegis');
  if (fs.existsSync(agyPluginDir)) {
    if (!dryRun) fs.rmSync(agyPluginDir, { recursive: true, force: true });
    logs.push(`removed: ${agyPluginDir}`);
  }

  const globalRulesRef = `@${path.join(homeDir, '.aegis', 'GLOBAL_AGENTS.md')}`;
  const customLessonsRef = `@${path.join(homeDir, '.aegis', 'custom', 'GLOBAL_LESSONS.md')}`;
  for (const mdFile of [
    path.join(homeDir, '.codex', 'AGENTS.md'),
    path.join(homeDir, '.claude', 'CLAUDE.md'),
  ]) {
    if (fs.existsSync(mdFile)) {
      const next = fs
        .readFileSync(mdFile, 'utf8')
        .split('\n')
        .filter((l) => l.trim() !== globalRulesRef && l.trim() !== customLessonsRef)
        .join('\n');
      if (!dryRun) fs.writeFileSync(mdFile, next.trim() ? `${next.trimEnd()}\n` : '');
      logs.push(`cleaned: ${mdFile}`);
    }
  }

  const codexHooksPath = path.join(homeDir, '.codex', 'hooks.json');
  if (fs.existsSync(codexHooksPath)) {
    const obj = JSON.parse(fs.readFileSync(codexHooksPath, 'utf8'));
    let changed = false;
    for (const ev of ['PreToolUse', 'SessionStart', 'Stop']) {
      if (obj.hooks?.[ev]) {
        obj.hooks[ev] = removeHookFromList(obj.hooks[ev]);
        changed = true;
      }
    }
    if (changed) {
      if (!dryRun) fs.writeFileSync(codexHooksPath, JSON.stringify(obj, null, 2) + '\n');
      logs.push(`cleaned: ${codexHooksPath}`);
    }
  }

  const claudeSettingsPath = path.join(homeDir, '.claude', 'settings.json');
  if (fs.existsSync(claudeSettingsPath)) {
    const obj = JSON.parse(fs.readFileSync(claudeSettingsPath, 'utf8'));
    let changed = false;
    for (const ev of ['PreToolUse', 'SessionStart', 'UserPromptSubmit', 'Stop']) {
      if (obj.hooks?.[ev]) {
        obj.hooks[ev] = removeHookFromList(obj.hooks[ev]);
        changed = true;
      }
    }
    if (changed) {
      if (!dryRun) fs.writeFileSync(claudeSettingsPath, JSON.stringify(obj, null, 2) + '\n');
      logs.push(`cleaned: ${claudeSettingsPath}`);
    }
  }

  const claudeAuditor = path.join(homeDir, '.claude', 'agents', 'code-auditor.md');
  if (fs.existsSync(claudeAuditor)) {
    if (!dryRun) fs.rmSync(claudeAuditor, { force: true });
    logs.push(`removed: ${claudeAuditor}`);
  }

  for (const binItem of [
    path.join(homeDir, '.local', 'bin', 'aegis'),
    path.join(homeDir, '.local', 'bin', 'aegis.cmd'),
  ]) {
    try {
      if (fs.lstatSync(binItem)) {
        if (!dryRun) fs.unlinkSync(binItem);
        logs.push(`removed: ${binItem}`);
      }
    } catch {
      // ignore
    }
  }

  const customArchiveDir = path.join(homeDir, '.aegis', 'custom');
  if (fs.existsSync(customArchiveDir)) {
    logs.push(`preserved user learned archive: ${customArchiveDir}`);
  }

  return { dryRun, homeDir, logs };
}
