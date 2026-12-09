import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_ARCH_CONFIG } from './arch-guard.mjs';
import { resolveRepoRoot } from './git-utils.mjs';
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
  frozenPaths: ['legacy/', 'third_party/', 'test-reports/'],
  globalShellPaths: ['web/src/App.tsx', 'web/src/index.css'],
  forbidCopyPatterns: ['_copy.', '_bak.', '_old.', '2.py'],
  monolithLineThreshold: 1500,
  monolithMaxNetGrowth: 30,
  strictDependencyGate: false,
  requireReviewStamp: false,
  requireVerifiedTest: false,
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

export function loadGuardrailsConfig(cwd, options = {}) {
  const homeDir = options.homeDir || process.env.AEGIS_HOME || os.homedir();
  const globalCustom = loadGlobalCustomGuardrails(homeDir);
  const repoRoot = resolveRepoRoot(cwd);
  const cfgPath = path.join(repoRoot, '.guardrails.json');
  const baseCfg = structuredClone(DEFAULT_CONFIG);
  const userCfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};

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
