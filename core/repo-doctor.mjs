import fs from 'node:fs';
import path from 'node:path';
import { resolveRepoRoot } from './git-utils.mjs';
import { THIN_RULE_POINTERS } from './init-project.mjs';
import { scanContracts } from './contract-check.mjs';
import { projectReader } from './project-files.mjs';
import { policyError } from './config.mjs';

const AGENTS = 'AGENTS.md';
const CONFIG = '.guardrails.json';
const LESSONS = '.aegis/LESSONS.md';

// 直接检查仓库原始配置，避免默认值掩盖错误，也不将正则原文带入诊断。
function checkConfig(text, report, root) {
  let config;
  try {
    config = JSON.parse(text);
  } catch {
    report('repo.invalid-json', CONFIG, null, '配置文件不是有效的 JSON。');
    return;
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    report('repo.invalid-config', CONFIG, null, '配置文件的顶层必须是 JSON 对象。');
    return;
  }
  const invalid = policyError(config);
  if (invalid) report('repo.invalid-config', CONFIG, null, invalid);
  scanContracts({
    contractChecks: config.contractChecks, changedFiles: [CONFIG], readFile: projectReader(root, null),
    report: (id, message, _detail, file, line) => report(id, file, line, message),
  });
  for (const key of ['forbidCodePatterns', 'learnedForbidPatterns']) {
    if (!Object.hasOwn(config, key)) continue;
    if (!Array.isArray(config[key])) {
      report('repo.invalid-config', CONFIG, null, key + ' 必须是数组。');
      continue;
    }
    for (const [index, rule] of config[key].entries()) {
      const pattern = key === 'forbidCodePatterns' ? rule : rule?.pattern;
      const field = `${key}[${index}]${key === 'forbidCodePatterns' ? '' : '.pattern'}`;
      if (typeof pattern !== 'string' || pattern.length === 0) {
        report('repo.invalid-config', CONFIG, null, field + ' 必须是非空字符串。');
        continue;
      }
      try {
        new RegExp(pattern);
      } catch {
        report('repo.invalid-regex', CONFIG, null, field + ' 的正则表达式无效。');
      }
    }
  }
}

function checkPointer(file, text, report) {
  const lines = text.split(/\r?\n/);
  const heading = lines.findIndex((line) => line.startsWith('# Aegis Guardrails Pointer ('));
  if (heading < 0) return; // 用户自定义规则可能使用相同的文件名。
  const index = lines.findIndex((line, i) => i > heading && line.includes('[AGENTS.md]'));
  const target = lines[index]?.match(/\[AGENTS\.md\]\(([^)]+)\)/)?.[1];
  const expected = path.posix.relative(path.posix.dirname(file), AGENTS);
  if (!target || path.posix.normalize(target) !== expected) {
    report(
      'repo.broken-pointer',
      file,
      (index < 0 ? heading : index) + 1,
      `规则文件应链接到仓库根目录的 AGENTS.md，请使用 ${expected}。`
    );
  }
}

export function runRepoDoctor(cwd = process.cwd()) {
  const root = resolveRepoRoot(cwd);
  const checkedFiles = [];
  const diagnostics = [];
  function report(ruleId, file, line, message) {
    diagnostics.push({ ruleId, severity: 'error', file, line, message });
  }

  // 只读取已知的仓库内普通文件，Markdown 中的目标路径不直接用于文件访问。
  function isRepoFile(file) {
    const absolute = path.join(root, file);
    try {
      const relative = path.relative(fs.realpathSync(root), fs.realpathSync(absolute));
      if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) return false;
      return fs.statSync(absolute).isFile();
    } catch {
      return false;
    }
  }

  function read(file, optional = false) {
    const absolute = path.join(root, file);
    if (optional && !fs.existsSync(absolute)) return null;
    checkedFiles.push(file);
    if (!isRepoFile(file)) {
      report('repo.missing-file', file, null, '缺少可读取的仓库内文件。');
      return null;
    }
    try {
      return fs.readFileSync(absolute, 'utf8');
    } catch {
      report('repo.unreadable-file', file, null, '无法读取文件，请检查访问权限。');
      return null;
    }
  }

  const agents = read(AGENTS);
  if (agents !== null) {
    if (!agents.trim()) report('repo.empty-agents', AGENTS, null, '仓库根目录的 AGENTS.md 为空。');
    const lessonLine = agents.split(/\r?\n/).findIndex((line) =>
      /(?:^|[\s：:])@\.aegis\/LESSONS\.md(?:\s|$)|\]\((?:\.\/)?\.aegis\/LESSONS\.md\)/.test(line)
    );
    if (lessonLine >= 0) {
      checkedFiles.push(LESSONS);
      if (!isRepoFile(LESSONS)) {
        report('repo.broken-lessons', AGENTS, lessonLine + 1, '项目经验引用缺少对应的 .aegis/LESSONS.md。');
      }
    }
  }
  const config = read(CONFIG);
  if (config !== null) checkConfig(config, report, root);
  for (const { file } of Object.values(THIN_RULE_POINTERS)) {
    const card = read(file, true);
    if (card !== null) checkPointer(file, card, report);
  }
  return { ok: diagnostics.length === 0, checkedFiles, diagnostics };
}
