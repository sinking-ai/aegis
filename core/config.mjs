import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_ARCH_CONFIG } from './arch-guard.mjs';
import { DEFAULT_FROZEN_PATHS } from './default-paths.mjs';
import { gitExec, resolveRepoRoot } from './git-utils.mjs';
import { loadGlobalCustomGuardrails } from './learn.mjs';

export const LEGACY_RAW_SECRET_PATTERNS = new Set([
  'sk-proj-[A-Za-z0-9_-]{20,}',
  'sk-ant-[A-Za-z0-9_-]{20,}',
  'AKIA[0-9A-Z]{16}',
  'LTAI[A-Za-z0-9]{12,20}',
  '-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',
]);

export const DEFAULT_CONFIG = Object.freeze({
  projectScope: 'auto',
  frozenPaths: DEFAULT_FROZEN_PATHS,
  protectedDataPaths: ['config/', 'data/', 'settings.json', 'config.json'],
  globalShellPaths: ['web/src/App.tsx', 'web/src/index.css'],
  forbidCopyPatterns: ['_copy.', '_bak.', '_old.', '2.py'],
  monolithLineThreshold: 1500,
  monolithMaxNetGrowth: 30,
  strictDependencyGate: false,
  requireReviewStamp: false,
  requireVerifiedTest: false,
  verification: { minPassedTests: 1, allowedCommands: [], requireRegression: false },
  quality: { errorHandling: 'error', maxComplexity: 15, minDuplicateLines: 10, severity: 'warning' },
  contractChecks: [],
  architecture: DEFAULT_ARCH_CONFIG,
  backend: {
    enabled: true,
    forbidExplicitRowLocks: true,
    forbidPlainHttpStorage: true,
  },
  frontend: {
    enabled: true,
    forbidExplicitAny: true,
    forbidDirectFetchInComponents: true,
    forbidBodyMutationObserver: true,
    warnDangerousHtml: true,
    warnInlineDisplayNone: true,
  },
  commit: {
    enforceConventional: true,
    requireScope: false,
    maxHeaderLength: 72,
  },
  sql: {
    migrationDir: 'migrations/',
    migrationRegistryFile: '',
    forbidTriggers: true,
    forbidFunctions: true,
    forbidTableLocks: true,
    highConcurrencyTablesForbidFk: ['events', 'async_jobs', 'outbox'],
  },
  pairedSync: [],
  learnedForbidPatterns: [],
  forbidCodePatterns: ["username\\s*===\\s*['\"]admin['\"]"],
  lifecycle: {
    sessionStart: true,
    pulseRefresher: true,
    stopGate: true,
    pulseEveryInvocations: 12,
    pulseEverySteps: 40,
    maxCapsuleBytes: 1500,
  },
});

export function validPaths(paths) {
  return Array.isArray(paths) && paths.every(item => typeof item === 'string' && item.trim() &&
    !path.isAbsolute(item) && !/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(item));
}

function isObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

export function policyError(config) {
  if (!isObject(config)) return '.guardrails.json 必须是对象。';
  const { protectedDataPaths, quality = {}, verification = {} } = config;
  if (protectedDataPaths !== undefined && !validPaths(protectedDataPaths)) return 'protectedDataPaths 必须是仓库相对路径数组。';
  for (const value of [verification, quality]) {
    if (!isObject(value)) return 'verification 和 quality 必须是对象。';
  }
  const { minPassedTests = 1, allowedCommands = [], requireRegression = false } = verification;
  if (!Number.isSafeInteger(minPassedTests) || minPassedTests < 1) return 'verification.minPassedTests 必须为正整数。';
  if (typeof requireRegression !== 'boolean') return 'verification.requireRegression 必须为布尔值。';
  if (!Array.isArray(allowedCommands) || allowedCommands.some(item => typeof item !== 'string' || !item.trim())) {
    return 'verification.allowedCommands 必须是非空命令组成的数组。';
  }
  return qualityError(quality);
}

function qualityError(quality) {
  for (const key of ['minDuplicateLines', 'maxComplexity']) {
    if (Object.hasOwn(quality, key) && (!Number.isSafeInteger(quality[key]) || quality[key] < 0)) {
      return 'quality.' + key + ' 必须为非负整数。';
    }
  }
  for (const key of ['errorHandling', 'severity']) {
    if (Object.hasOwn(quality, key) && !['error', 'warning', 'off'].includes(quality[key])) {
      return 'quality.' + key + ' 必须为 error、warning 或 off。';
    }
  }
  return null;
}

function readProjectConfig(root, useIndex) {
  const file = '.guardrails.json';
  const name = path.join(root, file);
  // A local, as yet untracked policy can also be used to bootstrap a project.
  const indexed = useIndex && gitExec(root, ['ls-files', '--cached', '--', file]);
  const raw = indexed ? gitExec(root, ['show', ':' + file]) :
    fs.existsSync(name) ? fs.readFileSync(name, 'utf8') : '{}';
  const config = JSON.parse(raw);
  const error = policyError(config);
  if (error) throw new SyntaxError(error);
  return config;
}

export function loadGuardrailsConfig(cwd, options = {}) {
  const homeDir = options.homeDir || process.env.AEGIS_HOME || os.homedir();
  const globalCustom = loadGlobalCustomGuardrails(homeDir);
  const repoRoot = resolveRepoRoot(cwd);
  const baseCfg = structuredClone(DEFAULT_CONFIG);
  const userCfg = readProjectConfig(repoRoot, options.useIndex);

  const mergedFrozen = Array.from(
    new Set([
      ...(Array.isArray(userCfg.frozenPaths) ? userCfg.frozenPaths : baseCfg.frozenPaths),
      ...(globalCustom.frozenPaths || []),
    ])
  );

  const pairedList = [];
  for (const p of [...(globalCustom.pairedSync || []), ...(userCfg.pairedSync || [])]) {
    if (!p || !p.whenModified || !p.requireNoticeOrUpdated) continue;
    const dup = pairedList.some(
      (x) => x.whenModified === p.whenModified && x.requireNoticeOrUpdated === p.requireNoticeOrUpdated
    );
    if (!dup) pairedList.push(p);
  }

  const learnedMap = new Map();
  for (const r of [...(globalCustom.learnedForbidPatterns || []), ...(userCfg.learnedForbidPatterns || [])]) {
    if (r && r.pattern) learnedMap.set(r.id || r.pattern, r);
  }

  const filteredCodePatterns = Array.isArray(userCfg.forbidCodePatterns)
    ? userCfg.forbidCodePatterns.filter((p) => !LEGACY_RAW_SECRET_PATTERNS.has(p))
    : baseCfg.forbidCodePatterns;

  return {
    ...baseCfg,
    ...userCfg,
    verification: { ...baseCfg.verification, ...userCfg.verification },
    quality: { ...baseCfg.quality, ...userCfg.quality },
    frozenPaths: mergedFrozen,
    pairedSync: pairedList,
    learnedForbidPatterns: Array.from(learnedMap.values()),
    forbidCodePatterns: filteredCodePatterns,
    architecture: {
      ...DEFAULT_ARCH_CONFIG,
      ...(userCfg.architecture || {}),
      layers: {
        ...DEFAULT_ARCH_CONFIG.layers,
        ...(userCfg.architecture?.layers || {}),
      },
    },
    backend: {
      ...DEFAULT_CONFIG.backend,
      ...(userCfg.backend || {}),
    },
    frontend: {
      ...DEFAULT_CONFIG.frontend,
      ...(userCfg.frontend || {}),
    },
    commit: {
      ...DEFAULT_CONFIG.commit,
      ...(userCfg.commit || {}),
    },
    sql: {
      ...DEFAULT_CONFIG.sql,
      ...(userCfg.sql || {}),
    },
    lifecycle: {
      ...DEFAULT_CONFIG.lifecycle,
      ...(userCfg.lifecycle || {}),
    },
  };
}
