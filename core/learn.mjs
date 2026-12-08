import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LEARNED_DOMAINS = Object.freeze([
  'general',
  'backend',
  'frontend',
  'collaboration',
  'workflow',
]);

const SAFE_REGEX_BASELINES = ['', 'const safeIdentifier = 1;', 'package main'];
const SOFT_LESSON_BLOAT_THRESHOLD = 30;

function resolveHomeDir(homeDir) {
  return homeDir || process.env.AEGIS_HOME || os.homedir();
}

function getStorePaths(target, cwd, homeDir) {
  if (target === 'global') {
    const baseDir = path.join(resolveHomeDir(homeDir), '.aegis', 'custom');
    return {
      baseDir,
      registryPath: path.join(baseDir, 'learned-rules.json'),
      lessonsPath: path.join(baseDir, 'GLOBAL_LESSONS.md'),
      guardrailsPath: path.join(baseDir, 'global-guardrails.json'),
    };
  }
  const baseDir = path.join(cwd, '.aegis');
  return {
    baseDir,
    registryPath: path.join(baseDir, 'learned-rules.json'),
    lessonsPath: path.join(baseDir, 'LESSONS.md'),
    guardrailsPath: path.join(cwd, '.guardrails.json'),
  };
}

function readJsonSafe(filePath, fallback) {
  if (!fs.existsSync(filePath)) return structuredClone(fallback);
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return structuredClone(fallback);
  }
}

function normalizePairedSync(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const idx = raw.indexOf(':');
    if (idx <= 0 || idx >= raw.length - 1) {
      throw new Error('pairedSync 格式必须为 "<whenModified>:<requireNoticeOrUpdated>"');
    }
    const whenModified = raw.slice(0, idx).trim();
    const requireNoticeOrUpdated = raw.slice(idx + 1).trim();
    if (!whenModified || !requireNoticeOrUpdated) {
      throw new Error('pairedSync 的源路径与同步路径均不能为空');
    }
    return { whenModified, requireNoticeOrUpdated, strict: true };
  }
  if (typeof raw === 'object' && raw.whenModified && raw.requireNoticeOrUpdated) {
    return {
      whenModified: String(raw.whenModified).trim(),
      requireNoticeOrUpdated: String(raw.requireNoticeOrUpdated).trim(),
      strict: raw.strict !== false,
    };
  }
  throw new Error('pairedSync 参数不合法');
}

function validateSafeForbidPattern(pattern) {
  if (!pattern || typeof pattern !== 'string') return;
  let rx;
  try {
    rx = new RegExp(pattern);
  } catch (err) {
    throw new Error(`无效的正则表达式: ${err.message}`);
  }
  const matchedBaselines = SAFE_REGEX_BASELINES.filter((sample) => rx.test(sample));
  if (rx.test('') || matchedBaselines.length === SAFE_REGEX_BASELINES.length) {
    throw new Error('[安全防误伤] 禁用正则过于宽泛，会误拦正常代码，请收窄匹配特征');
  }
}

function renderLessonsMarkdown(target, rules) {
  const lessonRules = rules.filter((r) => Boolean(r.lesson));
  if (lessonRules.length === 0) return '';
  const heading =
    target === 'global'
      ? '# Aegis Global Learned Lessons (个人全局沉淀经验库)'
      : '# Aegis Project Learned Lessons (本项目团队沉淀经验库)';
  const hint =
    target === 'global'
      ? '> 本文件存放于 `~/.aegis/custom/`，重装或升级 Aegis 时永久保留；仅记录高密度经验，反模式应尽量通过 `--forbid` 转为 0-Token 物理拦截。'
      : '> 本文件随仓库提交共享，仅记录需 AI 注意的高密度架构经验；具体反模式优先通过 `--forbid` 同步到 `.guardrails.json` 实现 0-Token 物理拦截。';

  const lines = lessonRules.map(
    (r) => `- [${r.id}][${r.domain}] **${r.title}**: ${r.lesson}`
  );
  return `${heading}\n\n${hint}\n\n${lines.join('\n')}\n`;
}

function syncMountedHostLessons(homeDir, lessonsContent) {
  const resolvedHome = resolveHomeDir(homeDir);
  const agyRulesDir = path.join(resolvedHome, '.gemini', 'config', 'plugins', 'aegis', 'rules');
  const updated = [];
  if (fs.existsSync(agyRulesDir)) {
    const customLessonsTarget = path.join(agyRulesDir, 'CUSTOM_LESSONS.md');
    if (lessonsContent) {
      fs.writeFileSync(customLessonsTarget, lessonsContent, 'utf8');
      updated.push(customLessonsTarget);
    } else if (fs.existsSync(customLessonsTarget)) {
      fs.rmSync(customLessonsTarget, { force: true });
      updated.push(customLessonsTarget);
    }
  }
  return updated;
}

function syncLearnedArtifacts(target, cwd, homeDir, rules, removedRule = null) {
  const paths = getStorePaths(target, cwd, homeDir);
  const filesUpdated = [];

  fs.mkdirSync(paths.baseDir, { recursive: true });
  fs.writeFileSync(
    paths.registryPath,
    JSON.stringify({ version: 1, rules }, null, 2) + '\n',
    'utf8'
  );
  filesUpdated.push(paths.registryPath);

  // 1. 同步 LESSONS.md / GLOBAL_LESSONS.md
  const lessonsContent = renderLessonsMarkdown(target, rules);
  if (lessonsContent) {
    fs.writeFileSync(paths.lessonsPath, lessonsContent, 'utf8');
    filesUpdated.push(paths.lessonsPath);

    if (target === 'project') {
      const repoAgentsPath = path.join(cwd, 'AGENTS.md');
      if (fs.existsSync(repoAgentsPath)) {
        const agentsText = fs.readFileSync(repoAgentsPath, 'utf8');
        if (!agentsText.includes('.aegis/LESSONS.md')) {
          const refBlock = '\n> 项目沉淀经验库：@.aegis/LESSONS.md\n';
          fs.writeFileSync(repoAgentsPath, agentsText.trimEnd() + '\n' + refBlock, 'utf8');
          filesUpdated.push(repoAgentsPath);
        }
      }
    }
  } else if (fs.existsSync(paths.lessonsPath)) {
    fs.rmSync(paths.lessonsPath, { force: true });
    filesUpdated.push(paths.lessonsPath);
  }

  if (target === 'global') {
    filesUpdated.push(...syncMountedHostLessons(homeDir, lessonsContent));
  }

  // 2. 同步物理拦截规则到 .guardrails.json 或 ~/.aegis/custom/global-guardrails.json
  const guard = readJsonSafe(paths.guardrailsPath, {});
  guard.learnedForbidPatterns = rules
    .filter((r) => Boolean(r.forbidPattern))
    .map((r) => ({
      id: r.id,
      domain: r.domain,
      title: r.title,
      reason: r.reason,
      pattern: r.forbidPattern,
    }));

  const currentIds = new Set(rules.map((r) => r.id));
  const preservedPaired = Array.isArray(guard.pairedSync)
    ? guard.pairedSync.filter((p) => !p.learnedId || currentIds.has(p.learnedId))
    : [];
  for (const r of rules) {
    if (!r.pairedSync) continue;
    const already = preservedPaired.some(
      (p) =>
        p.whenModified === r.pairedSync.whenModified &&
        p.requireNoticeOrUpdated === r.pairedSync.requireNoticeOrUpdated
    );
    if (!already) {
      preservedPaired.push({ ...r.pairedSync, learnedId: r.id });
    }
  }
  if (preservedPaired.length > 0 || Array.isArray(guard.pairedSync)) {
    guard.pairedSync = preservedPaired;
  }

  if (target === 'global') {
    guard.frozenPaths = Array.from(
      new Set(rules.filter((r) => Boolean(r.frozenPath)).map((r) => r.frozenPath))
    );
  } else {
    const existingFrozen = Array.isArray(guard.frozenPaths) ? [...guard.frozenPaths] : [];
    const remainingLearnedFrozen = new Set(
      rules.filter((r) => Boolean(r.frozenPath)).map((r) => r.frozenPath)
    );
    const filteredFrozen =
      removedRule?.frozenPath && !remainingLearnedFrozen.has(removedRule.frozenPath)
        ? existingFrozen.filter((f) => f !== removedRule.frozenPath)
        : existingFrozen;
    for (const f of remainingLearnedFrozen) {
      if (!filteredFrozen.includes(f)) filteredFrozen.push(f);
    }
    if (filteredFrozen.length > 0 || Array.isArray(guard.frozenPaths)) {
      guard.frozenPaths = filteredFrozen;
    }
  }

  fs.mkdirSync(path.dirname(paths.guardrailsPath), { recursive: true });
  fs.writeFileSync(paths.guardrailsPath, JSON.stringify(guard, null, 2) + '\n', 'utf8');
  filesUpdated.push(paths.guardrailsPath);

  return filesUpdated;
}

/**
 * Only reads `<homeDir>/.aegis/custom/global-guardrails.json` without creating files.
 */
export function loadGlobalCustomGuardrails(homeDir) {
  const guardPath = path.join(resolveHomeDir(homeDir), '.aegis', 'custom', 'global-guardrails.json');
  if (!fs.existsSync(guardPath)) {
    return { learnedForbidPatterns: [], pairedSync: [], frozenPaths: [] };
  }
  const parsed = readJsonSafe(guardPath, {});
  return {
    learnedForbidPatterns: Array.isArray(parsed.learnedForbidPatterns)
      ? parsed.learnedForbidPatterns
      : [],
    pairedSync: Array.isArray(parsed.pairedSync) ? parsed.pairedSync : [],
    frozenPaths: Array.isArray(parsed.frozenPaths) ? parsed.frozenPaths : [],
  };
}

export function learnRule(options = {}) {
  const {
    cwd = process.cwd(),
    homeDir,
    target = 'project',
    domain = 'general',
    title,
    reason,
    lesson = '',
    forbidPattern = '',
    pairedSync = null,
    frozenPath = '',
    source = 'manual',
  } = options;

  if (!['project', 'global'].includes(target)) {
    throw new Error(`未知沉淀层级 "${target}"，仅支持 project 或 global`);
  }
  if (!LEARNED_DOMAINS.includes(domain)) {
    throw new Error(`未知领域 "${domain}"，允许值: ${LEARNED_DOMAINS.join(', ')}`);
  }
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    throw new Error('沉淀规则必须提供 --title 标题');
  }

  const cleanLesson = String(lesson || '').trim();
  const cleanForbid = String(forbidPattern || '').trim();
  const normPair = normalizePairedSync(pairedSync);
  const cleanFrozen = String(frozenPath || '').trim();

  if (!cleanLesson && !cleanForbid && !normPair && !cleanFrozen) {
    throw new Error('至少需要提供 --lesson、--forbid、--pair 或 --freeze 之一');
  }

  validateSafeForbidPattern(cleanForbid);

  const pairKey = normPair
    ? `${normPair.whenModified}->${normPair.requireNoticeOrUpdated}`
    : '';
  const dedupeSeed = `${domain}|${cleanForbid}|${pairKey}|${cleanFrozen}|${cleanLesson || cleanTitle}`;
  const id = 'L-' + createHash('sha256').update(dedupeSeed).digest('hex').slice(0, 8);

  const paths = getStorePaths(target, cwd, homeDir);
  const registry = readJsonSafe(paths.registryPath, { version: 1, rules: [] });
  const rules = Array.isArray(registry.rules) ? [...registry.rules] : [];

  const now = new Date().toISOString();
  const cleanReason = String(reason || cleanLesson || cleanTitle).trim();
  const existingIdx = rules.findIndex((r) => r.id === id);
  const entry = {
    id,
    domain,
    title: cleanTitle,
    reason: cleanReason,
    ...(cleanLesson ? { lesson: cleanLesson } : {}),
    ...(cleanForbid ? { forbidPattern: cleanForbid } : {}),
    ...(normPair ? { pairedSync: normPair } : {}),
    ...(cleanFrozen ? { frozenPath: cleanFrozen } : {}),
    source,
    createdAt: existingIdx >= 0 ? rules[existingIdx].createdAt : now,
    updatedAt: now,
  };

  if (existingIdx >= 0) {
    rules[existingIdx] = entry;
  } else {
    rules.push(entry);
  }

  const warnings = [];
  const lessonCount = rules.filter((r) => Boolean(r.lesson)).length;
  if (lessonCount > SOFT_LESSON_BLOAT_THRESHOLD) {
    warnings.push(
      `当前经验文本已达 ${lessonCount} 条 (> ${SOFT_LESSON_BLOAT_THRESHOLD})，建议将高频代码反模式通过 --forbid 转化为 0-Token 物理拦截`
    );
  }

  const filesUpdated = syncLearnedArtifacts(target, cwd, homeDir, rules);
  return {
    ok: true,
    deduplicated: existingIdx >= 0,
    rule: entry,
    target,
    warnings,
    filesUpdated,
  };
}

export function listLearnedRules(options = {}) {
  const { cwd = process.cwd(), homeDir, scope = 'all' } = options;
  const projectPaths = getStorePaths('project', cwd, homeDir);
  const globalPaths = getStorePaths('global', cwd, homeDir);

  const projectRules =
    scope === 'global'
      ? []
      : readJsonSafe(projectPaths.registryPath, { rules: [] }).rules || [];
  const globalRules =
    scope === 'project'
      ? []
      : readJsonSafe(globalPaths.registryPath, { rules: [] }).rules || [];

  return { projectRules, globalRules };
}

export function promoteLearnedRule(options = {}) {
  const { cwd = process.cwd(), homeDir, id } = options;
  if (!id) throw new Error('请指定要升格的规则 ID');
  const { projectRules } = listLearnedRules({ cwd, homeDir, scope: 'project' });
  const targetRule = projectRules.find((r) => r.id === id);
  if (!targetRule) {
    throw new Error(`在当前项目未找到经验规则 ${id}`);
  }
  return learnRule({
    cwd,
    homeDir,
    target: 'global',
    domain: targetRule.domain,
    title: targetRule.title,
    reason: targetRule.reason,
    lesson: targetRule.lesson,
    forbidPattern: targetRule.forbidPattern,
    pairedSync: targetRule.pairedSync,
    frozenPath: targetRule.frozenPath,
    source: 'promoted',
  });
}

export function removeLearnedRule(options = {}) {
  const { cwd = process.cwd(), homeDir, id, target = 'project' } = options;
  if (!id) throw new Error('请指定要删除的规则 ID');
  const paths = getStorePaths(target, cwd, homeDir);
  const registry = readJsonSafe(paths.registryPath, { version: 1, rules: [] });
  const rules = Array.isArray(registry.rules) ? [...registry.rules] : [];
  const idx = rules.findIndex((r) => r.id === id);
  if (idx === -1) {
    throw new Error(`在 ${target} 经验库中未找到规则 ${id}`);
  }
  const [removed] = rules.splice(idx, 1);
  const filesUpdated = syncLearnedArtifacts(target, cwd, homeDir, rules, removed);
  return { ok: true, removed, target, filesUpdated };
}
