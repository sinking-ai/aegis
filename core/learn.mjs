import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { DEFAULT_FROZEN_PATHS } from './default-paths.mjs';
import { resolveRepoRoot } from './git-utils.mjs';
import { canWriteRegularFile, syncManagedFile } from './managed-files.mjs';
import { redactSecrets } from './secret-guard.mjs';

export const LEARNED_DOMAINS = Object.freeze([
  'general',
  'backend',
  'frontend',
  'collaboration',
  'workflow',
]);

const SAFE_REGEX_BASELINES = ['', 'const safeIdentifier = 1;', 'package main'];
const SOFT_LESSON_BLOAT_THRESHOLD = 30;
const PROJECT_LESSONS_REF = '> 项目沉淀经验库：@.aegis/LESSONS.md';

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
  const baseDir = path.join(resolveRepoRoot(cwd), '.aegis');
  return {
    baseDir,
    registryPath: path.join(baseDir, 'learned-rules.json'),
    lessonsPath: path.join(baseDir, 'LESSONS.md'),
    guardrailsPath: path.join(resolveRepoRoot(cwd), '.guardrails.json'),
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

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Unlike read-only lookups, updates must never overwrite a file we couldn't parse.
function readJsonForUpdate(filePath, fallback) {
  let value;
  try {
    if (!fs.lstatSync(filePath, { throwIfNoEntry: false })) return fallback;
    value = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    throw new Error(`无法读取或解析 ${filePath}，请检查文件权限和 JSON 格式。`);
  }
  if (!isObject(value)) throw new Error(`${filePath} 的顶层必须是 JSON 对象。`);
  return value;
}

function loadStoreForUpdate(target, cwd, homeDir) {
  const paths = getStorePaths(target, cwd, homeDir);
  const root = target === 'global' ? resolveHomeDir(homeDir) : resolveRepoRoot(cwd);
  for (const file of [paths.registryPath, paths.guardrailsPath, paths.lessonsPath]) {
    if (!canWriteRegularFile(root, file)) {
      throw new Error(`保留链接或非普通文件，未更新经验库：${file}`);
    }
  }
  const registry = readJsonForUpdate(paths.registryPath, { version: 1, rules: [] });
  if (!Array.isArray(registry.rules) || !registry.rules.every(isObject)) {
    throw new Error(`${paths.registryPath} 的 rules 必须是对象数组。`);
  }
  const managed = registry.managedFrozenPaths;
  if (managed !== undefined && (!Array.isArray(managed) || !managed.every((p) => typeof p === 'string'))) {
    throw new Error(`${paths.registryPath} 的 managedFrozenPaths 必须是字符串数组。`);
  }
  const guard = readJsonForUpdate(paths.guardrailsPath, {});
  for (const key of ['pairedSync', 'learnedForbidPatterns', 'frozenPaths']) {
    if (!Object.hasOwn(guard, key)) continue;
    const validEntry = key === 'frozenPaths' ? (item) => typeof item === 'string' : isObject;
    if (!Array.isArray(guard[key]) || !guard[key].every(validEntry)) {
      throw new Error(`${paths.guardrailsPath} 的 ${key} 数组格式错误。`);
    }
  }
  return { paths, registry, guard, previousRules: [...registry.rules] };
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

function normalizeCommaList(raw, { isPath = false } = {}) {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : String(raw).split(/[,;]/);
  const out = [];
  const seen = new Set();
  for (const item of items) {
    let val = String(item || '').trim();
    if (!val) continue;
    if (isPath) {
      val = val.replace(/\\/g, '/').replace(/^\.\//, '');
      if (!val) continue;
    }
    const key = isPath ? val : val.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(val);
  }
  return out;
}

const QUERY_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'when', 'must', 'have',
  'aegis', 'code', 'file', 'files', 'fix', 'feat', 'refactor', 'add', 'use', 'using',
]);

const CJK_STOP_BIGRAMS = new Set([
  '一下', '一个', '这个', '那个', '怎么', '如何', '为什么', '什么', '我们', '你们',
  '可以', '需要', '进行', '问题', '代码', '文件', '当前', '时候', '必须', '禁止',
]);

function tokenizeSearchTerms(text) {
  const input = String(text || '').toLowerCase();
  if (!input.trim()) return [];
  const tokens = new Set();

  for (const m of input.matchAll(/[a-z0-9_.-]{2,}/g)) {
    const w = m[0].replace(/^[._-]+|[._-]+$/g, '');
    if (w.length >= 2 && !QUERY_STOPWORDS.has(w)) {
      tokens.add(w);
    }
  }

  for (const m of input.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const run = m[0];
    if (run.length <= 6 && !CJK_STOP_BIGRAMS.has(run)) {
      tokens.add(run);
    }
    for (let i = 0; i <= run.length - 2; i++) {
      const bi = run.slice(i, i + 2);
      if (!CJK_STOP_BIGRAMS.has(bi)) tokens.add(bi);
    }
  }

  return Array.from(tokens);
}

function doesPathMatchAffinity(activeNorm, rulePathNorm) {
  const ap = String(activeNorm || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const rp = String(rulePathNorm || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!ap || !rp) return false;
  if (rp.startsWith('.')) {
    return ap.endsWith(rp) || ap.toLowerCase().endsWith(rp.toLowerCase());
  }
  const cleanRp = rp.replace(/\/+$/, '');
  const cleanAp = ap.replace(/\/+$/, '');
  if (!cleanRp || !cleanAp) return false;
  return (
    cleanAp === cleanRp ||
    cleanAp.startsWith(cleanRp + '/') ||
    cleanRp.startsWith(cleanAp + '/') ||
    cleanAp.includes('/' + cleanRp + '/') ||
    cleanAp.endsWith('/' + cleanRp)
  );
}

const MOUNTED_HOST_INSTRUCTION_FILES = [
  ['.codex', 'AGENTS.md'],
  ['.claude', 'CLAUDE.md'],
  ['.gemini', 'GEMINI.md'],
  ['.qwen', 'QWEN.md'],
  ['.codebuddy', 'CODEBUDDY.md'],
  ['.iflow', 'IFLOW.md'],
  ['.kimi-code', 'AGENTS.md'],
  ['.pi', 'agent', 'AGENTS.md'],
  ['.config', 'opencode', 'AGENTS.md'],
];

function readMountedInstructions(homeDir, mdPath) {
  if (!canWriteRegularFile(homeDir, mdPath) || !fs.existsSync(mdPath)) return null;
  try {
    const raw = fs.readFileSync(mdPath, 'utf8');
    return raw.includes('GLOBAL_AGENTS.md') ? raw : null;
  } catch {
    return null;
  }
}

function syncMountedHostLessons(homeDir, lessonsContent) {
  const resolvedHome = resolveHomeDir(homeDir);
  const agyRulesDir = path.join(resolvedHome, '.gemini', 'config', 'plugins', 'aegis', 'rules');
  const updated = [];
  if (fs.existsSync(agyRulesDir)) {
    const customLessonsTarget = path.join(agyRulesDir, 'CUSTOM_LESSONS.md');
    if (syncManagedFile(resolvedHome, customLessonsTarget, lessonsContent || null)) {
      updated.push(customLessonsTarget);
    }
  }

  const customRefLine = `@${path.join(resolvedHome, '.aegis', 'custom', 'GLOBAL_LESSONS.md')}`;
  for (const segments of MOUNTED_HOST_INSTRUCTION_FILES) {
    const mdPath = path.join(resolvedHome, ...segments);
    const raw = readMountedInstructions(resolvedHome, mdPath);
    if (raw === null) continue;

    if (lessonsContent) {
      if (!raw.includes(customRefLine)) {
        const sep = raw.length > 0 && !raw.endsWith('\n') ? '\n' : '';
        fs.writeFileSync(mdPath, `${raw}${sep}${customRefLine}\n`, 'utf8');
        updated.push(mdPath);
      }
    } else if (raw.includes(customRefLine)) {
      const next = raw
        .split('\n')
        .filter((line) => line.trim() !== customRefLine)
        .join('\n');
      fs.writeFileSync(mdPath, next.endsWith('\n') || !next ? next : `${next}\n`, 'utf8');
      updated.push(mdPath);
    }
  }

  return updated;
}

function syncProjectLessonsRef(agentsPath, hasLessons) {
  if (!canWriteRegularFile(path.dirname(agentsPath), agentsPath) || !fs.existsSync(agentsPath)) return false;
  const raw = fs.readFileSync(agentsPath, 'utf8');
  let next;
  if (hasLessons) {
    if (raw.includes('.aegis/LESSONS.md')) return false;
    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const sep = raw && !raw.endsWith('\n') ? eol : '';
    next = `${raw}${sep}${PROJECT_LESSONS_REF}${eol}`;
  } else {
    next = raw
      .split('\n')
      .filter((line) => line.replace(/\r$/, '') !== PROJECT_LESSONS_REF)
      .join('\n');
  }
  if (next === raw) return false;
  fs.writeFileSync(agentsPath, next, 'utf8');
  return true;
}

function syncFrozenPaths(target, { registry, guard }, removedRule) {
  const required = new Set(registry.rules.map((rule) => rule.frozenPath).filter(Boolean));
  const managed = new Set(registry.managedFrozenPaths);
  const frozen = guard.frozenPaths ?? (target === 'project' ? [...DEFAULT_FROZEN_PATHS] : []);
  // A path may predate its lesson. Only remove paths actually added by learn.
  const removed = removedRule?.frozenPath;
  if (removed && !required.has(removed) && managed.delete(removed)) {
    const index = frozen.indexOf(removed);
    if (index !== -1) frozen.splice(index, 1);
  }
  for (const file of required) {
    if (!frozen.includes(file)) {
      frozen.push(file);
      managed.add(file);
    }
  }
  if (managed.size) registry.managedFrozenPaths = [...managed];
  else delete registry.managedFrozenPaths;
  if (required.size || target === 'global') guard.frozenPaths = frozen;
}

function generatedPatterns(rules) {
  const patterns = new Map();
  for (const r of rules) {
    if (!r.forbidPattern) continue;
    patterns.set(r.id, {
      id: r.id,
      domain: r.domain,
      title: r.title,
      reason: r.reason,
      pattern: r.forbidPattern,
      ...(Array.isArray(r.paths) && r.paths.length > 0 ? { paths: r.paths } : {}),
    });
  }
  return patterns;
}

function syncPatterns({ guard, paths, registry, previousRules }) {
  const { rules } = registry;
  const previous = generatedPatterns(previousRules);
  const pending = generatedPatterns(rules);
  const merged = [];
  for (const current of guard.learnedForbidPatterns || []) {
    const before = previous.get(current.id);
    const after = pending.get(current.id);
    if (isDeepStrictEqual(current, before)) {
      if (after) merged.push(after);
    } else if (isDeepStrictEqual(before, after) || isDeepStrictEqual(current, after)) {
      merged.push(current);
    } else {
      throw new Error(`${paths.guardrailsPath} 的 learnedForbidPatterns 有手动修改，请先核对冲突规则。`);
    }
    pending.delete(current.id);
  }
  guard.learnedForbidPatterns = merged.concat([...pending.values()]);
}

function syncPaired({ guard, paths, registry }, removedRule) {
  const preservedPaired = (guard.pairedSync || []).filter((pair) => {
    if (!removedRule?.pairedSync || pair.learnedId !== removedRule.id) return true;
    if (!isDeepStrictEqual(pair, { ...removedRule.pairedSync, learnedId: removedRule.id })) {
      throw new Error(`${paths.guardrailsPath} 的 pairedSync 有手动修改，请先核对冲突规则。`);
    }
    return false;
  });
  for (const r of registry.rules) {
    if (!r.pairedSync) continue;
    const already = preservedPaired.some(
      (p) => p.learnedId === r.id ||
        (p.whenModified === r.pairedSync.whenModified &&
         p.requireNoticeOrUpdated === r.pairedSync.requireNoticeOrUpdated)
    );
    if (!already) {
      preservedPaired.push({ ...r.pairedSync, learnedId: r.id });
    }
  }
  if (preservedPaired.length > 0 || Array.isArray(guard.pairedSync)) {
    guard.pairedSync = preservedPaired;
  }
}

function syncLearnedArtifacts(target, cwd, homeDir, store, removedRule = null) {
  const { paths, registry, guard, previousRules } = store;
  const filesUpdated = [];
  const lessonsContent = renderLessonsMarkdown(target, registry.rules);
  const previousContent = renderLessonsMarkdown(target, previousRules);
  const exists = fs.existsSync(paths.lessonsPath);
  const updateLessons = previousContent !== lessonsContent || (lessonsContent && !exists);
  if (updateLessons && exists) {
    const existing = fs.readFileSync(paths.lessonsPath, 'utf8').replace(/\r\n/g, '\n');
    if (!previousContent || existing !== previousContent.replace(/\r\n/g, '\n')) {
      throw new Error(`${paths.lessonsPath} 有手动修改，已保留原文件。请先移出手写内容再重试。`);
    }
  }
  syncFrozenPaths(target, store, removedRule);
  syncPatterns(store);
  syncPaired(store, removedRule);

  fs.mkdirSync(paths.baseDir, { recursive: true });
  fs.writeFileSync(paths.registryPath, JSON.stringify(registry, null, 2) + '\n', 'utf8');
  filesUpdated.push(paths.registryPath);

  if (updateLessons) {
    if (lessonsContent) {
      fs.writeFileSync(paths.lessonsPath, lessonsContent, { flag: exists ? 'w' : 'wx' });
      filesUpdated.push(paths.lessonsPath);
    } else if (exists) {
      fs.unlinkSync(paths.lessonsPath);
      filesUpdated.push(paths.lessonsPath);
    }
    if (target === 'global') {
      filesUpdated.push(...syncMountedHostLessons(homeDir, lessonsContent));
    } else {
      const agentsPath = path.join(resolveRepoRoot(cwd), 'AGENTS.md');
      if (syncProjectLessonsRef(agentsPath, Boolean(lessonsContent))) filesUpdated.push(agentsPath);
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
    paths: rawPaths = [],
    tags: rawTags = [],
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
  const normPaths = normalizeCommaList(rawPaths, { isPath: true });
  const normTags = normalizeCommaList(rawTags, { isPath: false });

  if (!cleanLesson && !cleanForbid && !normPair && !cleanFrozen) {
    throw new Error('至少需要提供 --lesson、--forbid、--pair 或 --freeze 之一');
  }

  validateSafeForbidPattern(cleanForbid);

  const pairKey = normPair
    ? `${normPair.whenModified}->${normPair.requireNoticeOrUpdated}`
    : '';
  const dedupeSeed = `${domain}|${cleanForbid}|${pairKey}|${cleanFrozen}|${cleanLesson || cleanTitle}`;
  const id = 'L-' + createHash('sha256').update(dedupeSeed).digest('hex').slice(0, 8);

  const store = loadStoreForUpdate(target, cwd, homeDir);
  const { rules } = store.registry;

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
    ...(normPaths.length > 0 ? { paths: normPaths } : {}),
    ...(normTags.length > 0 ? { tags: normTags } : {}),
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

  const filesUpdated = syncLearnedArtifacts(target, cwd, homeDir, store);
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
      : readJsonSafe(projectPaths.registryPath, { rules: [] })?.rules || [];
  const globalRules =
    scope === 'project'
      ? []
      : readJsonSafe(globalPaths.registryPath, { rules: [] })?.rules || [];

  return { projectRules, globalRules };
}

export function getLearnedRule(id, options = {}) {
  if (!id) return null;
  const { projectRules, globalRules } = listLearnedRules(options);
  for (const [scope, rules] of [['project', projectRules], ['global', globalRules]]) {
    const rule = Array.isArray(rules) && rules.find((item) => item?.id === id);
    if (!rule) continue;
    // Includes nested paths, tags and pairedSync without changing the enforcement rule.
    return JSON.parse(JSON.stringify({ ...rule, scope }), (_, value) =>
      typeof value === 'string' ? redactSecrets(value) : value
    );
  }
  return null;
}

export function matchLearnedRules(options = {}) {
  const {
    cwd = process.cwd(),
    homeDir,
    scope = 'all',
    projectScope = 'auto',
    query = '',
    activePaths: rawActivePaths = [],
    limit = 4,
    preferLessons = false,
  } = options;

  const { projectRules, globalRules } = listLearnedRules({ cwd, homeDir, scope });
  const merged = [];
  const seen = new Set();
  for (const r of projectRules || []) {
    const key = r?.id || r?.title;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push({ rule: r, origin: 'project' });
  }
  for (const r of globalRules || []) {
    const key = r?.id || r?.title;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push({ rule: r, origin: 'global' });
  }

  const activePaths = normalizeCommaList(rawActivePaths, { isPath: true });
  const queryTerms = tokenizeSearchTerms(query);
  const pathHintTerms = tokenizeSearchTerms(activePaths.join(' '));
  const scored = [];

  for (const { rule, origin } of merged) {
    // 1. Hard domain isolation by projectScope
    if (projectScope === 'frontend' && rule.domain === 'backend') continue;
    if (projectScope === 'backend' && rule.domain === 'frontend') continue;

    let score = origin === 'project' ? 12 : 4;
    const reasons = [`origin:${origin}`];

    // 2. Stack / domain affinity
    if (rule.domain === projectScope) {
      score += 15;
      reasons.push(`domain:${rule.domain}`);
    } else if (rule.domain === 'general' || rule.domain === 'collaboration' || rule.domain === 'workflow') {
      score += 5;
    }

    // 3. Explicit paths & extensions affinity + implicit pairedSync/frozenPath
    const rulePaths = normalizeCommaList(
      [
        ...(Array.isArray(rule.paths) ? rule.paths : []),
        ...(rule.frozenPath ? [rule.frozenPath] : []),
        ...(rule.pairedSync?.whenModified ? [rule.pairedSync.whenModified] : []),
        ...(rule.pairedSync?.requireNoticeOrUpdated ? [rule.pairedSync.requireNoticeOrUpdated] : []),
      ],
      { isPath: true }
    );

    let pathHitCount = 0;
    if (activePaths.length > 0 && rulePaths.length > 0) {
      for (const ap of activePaths) {
        for (const rp of rulePaths) {
          if (doesPathMatchAffinity(ap, rp)) {
            pathHitCount++;
            score += rp.startsWith('.') ? 25 : 35;
            reasons.push(`path:${rp}`);
            break;
          }
        }
      }
      if (pathHitCount === 0 && Array.isArray(rule.paths) && rule.paths.length > 0) {
        score -= 8;
      }
    }

    const tagsText = Array.isArray(rule.tags) ? rule.tags.join(' ').toLowerCase() : '';
    const titleText = String(rule.title || '').toLowerCase();
    const bodyText = `${rule.lesson || ''} ${rule.reason || ''}`.toLowerCase();

    if (pathHitCount === 0 && pathHintTerms.length > 0) {
      let hintBonus = 0;
      for (const term of pathHintTerms) {
        if (tagsText.includes(term) || titleText.includes(term) || bodyText.includes(term)) {
          hintBonus += 8;
        }
      }
      if (hintBonus > 0) {
        score += Math.min(20, hintBonus);
        reasons.push('path-token');
      }
    }

    // 4. Bilingual query / userPrompt keyword affinity
    let queryHit = 0;
    if (queryTerms.length > 0) {
      let queryScore = 0;
      for (const term of queryTerms) {
        if (tagsText && tagsText.includes(term)) {
          queryScore += 20;
          queryHit++;
          reasons.push(`tag:${term}`);
        } else if (titleText.includes(term)) {
          queryScore += 10;
          queryHit++;
          reasons.push(`title:${term}`);
        } else if (bodyText.includes(term)) {
          queryScore += 5;
          queryHit++;
          reasons.push(`text:${term}`);
        }
      }
      score += Math.min(60, queryScore);
    }

    // 5. Capsule hygiene: non-regex lessons keep narrative slots; pure regex rules yield unless relevant
    if (preferLessons) {
      if (rule.lesson) {
        score += 10;
      } else if ((rule.forbidPattern || rule.frozenPath) && pathHitCount === 0 && queryHit === 0) {
        score -= 6;
      }
    }

    scored.push({
      rule,
      origin,
      score,
      reasons: Array.from(new Set(reasons)),
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ta = String(a.rule.updatedAt || a.rule.createdAt || '');
    const tb = String(b.rule.updatedAt || b.rule.createdAt || '');
    return tb.localeCompare(ta);
  });

  const cap = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.trunc(Number(limit)) : 4;
  return {
    totalCandidates: scored.length,
    matched: scored.slice(0, cap),
  };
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
    paths: targetRule.paths,
    tags: targetRule.tags,
    source: 'promoted',
  });
}

export function removeLearnedRule(options = {}) {
  const { cwd = process.cwd(), homeDir, id, target = 'project' } = options;
  if (!id) throw new Error('请指定要删除的规则 ID');
  const store = loadStoreForUpdate(target, cwd, homeDir);
  const { rules } = store.registry;
  const idx = rules.findIndex((r) => r.id === id);
  if (idx === -1) {
    throw new Error(`在 ${target} 经验库中未找到规则 ${id}`);
  }
  const [removed] = rules.splice(idx, 1);
  const filesUpdated = syncLearnedArtifacts(target, cwd, homeDir, store, removed);
  return { ok: true, removed, target, filesUpdated };
}
