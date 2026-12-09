import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { classifyArchLayer, detectCircularDependencies, scanArchitectureContent } from './arch-guard.mjs';
import { loadGuardrailsConfig } from './config.mjs';

export function getBaselinePath(cwd) {
  return path.join(cwd, '.aegis', 'baseline.json');
}

export function computeViolationFingerprint(errorMsg) {
  const raw = String(errorMsg || '').trim();
  const normalized = raw
    .replace(/共\s*\d+\s*行/g, '共 * 行')
    .replace(/本次净增\s*[+-]?\d+\s*行/g, '本次净增 * 行')
    .replace(/:\d+\b/g, ':*');

  const bracketMatch = normalized.match(/^\[([^\]]+)\]/);
  const category = bracketMatch ? bracketMatch[1] : 'unknown';
  const id = crypto.createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16);
  return { id, category, normalized };
}

function listTrackedFiles(cwd) {
  try {
    const out = execFileSync('git', ['ls-files'], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    });
    return out
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

export function scanWorkspaceBaselineCandidates(cwd, customConfig = null) {
  const config = customConfig || loadGuardrailsConfig(cwd);
  const tracked = listTrackedFiles(cwd);
  const entriesMap = new Map();
  const codeCandidates = [];
  const threshold = Number(config.monolithLineThreshold) > 0 ? Number(config.monolithLineThreshold) : 1500;
  const maxGrowth = Number(config.monolithMaxNetGrowth) >= 0 ? Number(config.monolithMaxNetGrowth) : 30;

  for (const rel of tracked) {
    if (
      rel === '.guardrails.json' ||
      rel.startsWith('.aegis/') ||
      rel.startsWith('node_modules/') ||
      rel.includes('/node_modules/')
    ) {
      continue;
    }
    const frozen = (config.frozenPaths || []).some((fp) => {
      const n = String(fp).replace(/^\.\//, '');
      return n.endsWith('/') ? rel.startsWith(n) || rel.includes('/' + n) : rel === n;
    });
    if (frozen) continue;

    const abs = path.join(cwd, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;

    let buf;
    try {
      buf = fs.readFileSync(abs);
    } catch {
      continue;
    }
    if (buf.subarray(0, 4096).includes(0)) continue;

    const content = buf.toString('utf8');
    const lineCount = content.split('\n').length;
    if (lineCount > threshold) {
      const msg = `[巨石文件防增肥] ${rel} 共 ${lineCount} 行 (> ${threshold})，本次净增 +${maxGrowth + 1} 行超过上限 +${maxGrowth}，请拆分子文件。`;
      const fp = computeViolationFingerprint(msg);
      entriesMap.set(fp.id, { id: fp.id, file: rel, category: fp.category, sample: fp.normalized });
    }

    const layer = classifyArchLayer(rel, config.architecture);
    if (layer.kind !== 'non-code' && layer.kind !== 'test') {
      codeCandidates.push(rel);
      if (config.projectScope !== 'frontend' && config.backend?.enabled !== false && config.architecture?.enabled !== false) {
        const archErrs = scanArchitectureContent(rel, content, config.architecture, { cwd });
        for (const err of archErrs) {
          const fp = computeViolationFingerprint(err);
          entriesMap.set(fp.id, { id: fp.id, file: rel, category: fp.category, sample: fp.normalized });
        }
      }
    }
  }

  if (config.architecture?.enabled !== false && config.architecture?.detectCycles !== false && codeCandidates.length > 0) {
    const cycleErrs = detectCircularDependencies(cwd, codeCandidates, config.architecture);
    for (const err of cycleErrs) {
      const fp = computeViolationFingerprint(err);
      entriesMap.set(fp.id, { id: fp.id, file: 'cycle', category: fp.category, sample: fp.normalized });
    }
  }

  return Array.from(entriesMap.values());
}

export function loadBaselineSet(cwd) {
  const basePath = getBaselinePath(cwd);
  if (!fs.existsSync(basePath)) return new Set();
  try {
    const raw = JSON.parse(fs.readFileSync(basePath, 'utf8'));
    if (!raw || !Array.isArray(raw.entries)) return new Set();
    return new Set(raw.entries.map((e) => e?.id).filter(Boolean));
  } catch {
    return new Set();
  }
}

export function saveBaseline(cwd, options = {}) {
  const { force = false } = options;
  const basePath = getBaselinePath(cwd);
  const existingSet = loadBaselineSet(cwd);
  const candidates = scanWorkspaceBaselineCandidates(cwd);

  if (fs.existsSync(basePath) && !force && candidates.length > existingSet.size) {
    throw new Error(
      `[baseline 防膨胀] 检测到新债务数量 (${candidates.length}) 多于既有基线 (${existingSet.size})，严禁直接覆盖扩大基线；请先清理新增违规或显式传入 --force。`
    );
  }

  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    entries: candidates,
  };
  fs.mkdirSync(path.dirname(basePath), { recursive: true });
  fs.writeFileSync(basePath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return { baselinePath: basePath, count: candidates.length, entries: candidates };
}

export function shrinkBaseline(cwd) {
  const basePath = getBaselinePath(cwd);
  if (!fs.existsSync(basePath)) {
    throw new Error('未找到 .aegis/baseline.json，请先运行 aegis baseline --save');
  }
  const raw = JSON.parse(fs.readFileSync(basePath, 'utf8'));
  const oldEntries = Array.isArray(raw.entries) ? raw.entries : [];
  const currentCandidates = scanWorkspaceBaselineCandidates(cwd);
  const currentIds = new Set(currentCandidates.map((e) => e.id));
  const kept = oldEntries.filter((e) => e && currentIds.has(e.id));

  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    entries: kept,
  };
  fs.writeFileSync(basePath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  return {
    baselinePath: basePath,
    beforeCount: oldEntries.length,
    afterCount: kept.length,
    removedCount: oldEntries.length - kept.length,
  };
}
