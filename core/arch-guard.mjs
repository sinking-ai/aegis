import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_ARCH_CONFIG = Object.freeze({
  enabled: true,
  ignoreTests: true,
  enforceModuleIsolation: true,
  layers: {
    domain: ['domain', 'entities'],
    ports: ['port', 'ports'],
    usecase: ['usecase', 'usecases', 'application'],
    outer: [
      'infra',
      'infrastructure',
      'adapter',
      'adapters',
      'dao',
      'handler',
      'handlers',
      'controller',
      'controllers',
      'router',
      'routes',
      'delivery',
      'transport',
    ],
    queryBypass: ['query', 'queries', 'readmodel', 'read_model'],
    compositionRoots: ['cmd', 'di', 'bootstrap'],
  },
  moduleRoots: ['modules', 'domains'],
  forbiddenTechPackages: [
    'gorm.io/',
    'database/sql',
    'entgo.io/',
    'github.com/jmoiron/sqlx',
    'github.com/jackc/pgx',
    '@prisma/client',
    'prisma',
    'typeorm',
    'drizzle-orm',
    'sequelize',
    'mongoose',
    'knex',
    'sqlalchemy',
    'sqlmodel',
    'tortoise',
    'peewee',
    'psycopg',
    'psycopg2',
    'pymysql',
    'asyncpg',
    'redis',
    'ioredis',
    'github.com/redis/go-redis',
    'github.com/gin-gonic/gin',
    'github.com/gofiber/fiber',
    'github.com/labstack/echo',
    'net/http',
    'google.golang.org/grpc',
    'express',
    'fastify',
    'koa',
    '@nestjs/platform-',
    'next/server',
    'fastapi',
    'flask',
    'django',
    'starlette',
    'aiohttp',
    'axios',
    'node-fetch',
    'undici',
    'requests',
    'httpx',
    'urllib.request',
    '@aws-sdk/',
    'aws-sdk',
    'boto3',
    'oss2',
    'github.com/aliyun/',
    'github.com/aws/aws-sdk-go',
    'github.com/spf13/viper',
    'dotenv',
  ],
});

const CODE_EXTENSIONS = new Set([
  '.go',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.vue',
  '.py',
  '.rs',
  '.java',
  '.kt',
]);

const TEST_FILE_PATTERN =
  /(?:_test\.go|\.(?:test|spec)\.[jt]sx?|__tests__\/|(?:^|\/)test_[^/]+\.py|[^/]+_test\.py)$/;

const PRIVATE_MODULE_SEGMENTS = new Set([
  'infra',
  'infrastructure',
  'adapter',
  'adapters',
  'dao',
  'repository',
  'repositories',
  'model',
  'models',
]);

const ENV_READ_PATTERNS = [
  { regex: /\bos\.(?:Getenv|LookupEnv)\s*\(/, label: 'os.Getenv/LookupEnv' },
  { regex: /\bprocess\.env\.[A-Za-z0-9_]+/, label: 'process.env' },
  { regex: /\bos\.environ\b/, label: 'os.environ' },
  { regex: /\bos\.getenv\s*\(/, label: 'os.getenv' },
];

function mergeArchConfig(archConfig) {
  const user = archConfig && typeof archConfig === 'object' ? archConfig : {};
  const userLayers = user.layers && typeof user.layers === 'object' ? user.layers : {};
  return {
    enabled: user.enabled !== false,
    ignoreTests: user.ignoreTests !== false,
    enforceModuleIsolation: user.enforceModuleIsolation !== false,
    layers: {
      domain: Array.isArray(userLayers.domain) ? userLayers.domain : DEFAULT_ARCH_CONFIG.layers.domain,
      ports: Array.isArray(userLayers.ports) ? userLayers.ports : DEFAULT_ARCH_CONFIG.layers.ports,
      usecase: Array.isArray(userLayers.usecase) ? userLayers.usecase : DEFAULT_ARCH_CONFIG.layers.usecase,
      outer: Array.isArray(userLayers.outer) ? userLayers.outer : DEFAULT_ARCH_CONFIG.layers.outer,
      queryBypass: Array.isArray(userLayers.queryBypass)
        ? userLayers.queryBypass
        : DEFAULT_ARCH_CONFIG.layers.queryBypass,
      compositionRoots: Array.isArray(userLayers.compositionRoots)
        ? userLayers.compositionRoots
        : DEFAULT_ARCH_CONFIG.layers.compositionRoots,
    },
    moduleRoots: Array.isArray(user.moduleRoots) ? user.moduleRoots : DEFAULT_ARCH_CONFIG.moduleRoots,
    forbiddenTechPackages: Array.isArray(user.forbiddenTechPackages)
      ? user.forbiddenTechPackages
      : DEFAULT_ARCH_CONFIG.forbiddenTechPackages,
  };
}

function normalizePosixPath(relPath) {
  return String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

function extractModuleInfo(normPath, moduleRoots) {
  const rootsPattern = (moduleRoots || ['modules', 'domains'])
    .map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  if (rootsPattern) {
    const m = normPath.match(new RegExp(`(?:^|/)(${rootsPattern})/([^/]+)/`));
    if (m) {
      return { moduleRoot: m[1], moduleName: m[2] };
    }
  }
  const internalMatch = normPath.match(
    /(?:^|\/)internal\/([^/]+)\/(?:domain|entities|port|ports|usecase|usecases|application|infra|infrastructure|adapter|adapters|dao|handler|handlers|repository|repositories|query|queries)\//
  );
  if (internalMatch) {
    return { moduleRoot: 'internal', moduleName: internalMatch[1] };
  }
  return { moduleRoot: null, moduleName: null };
}

export function classifyArchLayer(relPath, archConfig) {
  const cfg = mergeArchConfig(archConfig);
  const norm = normalizePosixPath(relPath);
  const ext = path.posix.extname(norm).toLowerCase();
  const base = path.posix.basename(norm);

  if (!CODE_EXTENSIONS.has(ext)) {
    return { kind: 'non-code', rank: null, moduleRoot: null, moduleName: null };
  }

  if (cfg.ignoreTests && TEST_FILE_PATTERN.test(norm)) {
    return { kind: 'test', rank: null, moduleRoot: null, moduleName: null };
  }

  const segments = norm.split('/').filter(Boolean);
  const dirSegments = segments.slice(0, -1).map((s) => s.toLowerCase());
  const mod = extractModuleInfo(norm, cfg.moduleRoots);

  const compSet = new Set(cfg.layers.compositionRoots.map((s) => s.toLowerCase()));
  if (
    dirSegments.some((s) => compSet.has(s)) ||
    /^(?:main\.(?:go|ts|js|mjs|py|rs)|wire\.go|app\.module\.ts|bootstrap\.[A-Za-z]+)$/i.test(base)
  ) {
    return { kind: 'composition', rank: 99, ...mod };
  }

  const querySet = new Set(cfg.layers.queryBypass.map((s) => s.toLowerCase()));
  if (dirSegments.some((s) => querySet.has(s)) || /(?:_query\.|\.query\.)/i.test(base)) {
    return { kind: 'query', rank: 98, ...mod };
  }

  const domainSet = new Set(cfg.layers.domain.map((s) => s.toLowerCase()));
  const portsSet = new Set(cfg.layers.ports.map((s) => s.toLowerCase()));
  const usecaseSet = new Set(cfg.layers.usecase.map((s) => s.toLowerCase()));
  const outerSet = new Set(cfg.layers.outer.map((s) => s.toLowerCase()));

  for (let i = dirSegments.length - 1; i >= 0; i--) {
    const seg = dirSegments[i];
    if (domainSet.has(seg)) return { kind: 'domain', rank: 0, ...mod };
    if (portsSet.has(seg)) return { kind: 'ports', rank: 1, ...mod };
    if (usecaseSet.has(seg)) return { kind: 'usecase', rank: 2, ...mod };
    if (outerSet.has(seg)) return { kind: 'outer', rank: 3, ...mod };
  }

  return { kind: 'unclassified', rank: null, ...mod };
}

function stripLineCommentAndDetectBlock(rawLine, ext, state) {
  let code = rawLine;
  if (ext === '.py') {
    const hashIdx = code.indexOf('#');
    if (hashIdx >= 0) code = code.slice(0, hashIdx);
    return code;
  }

  let result = '';
  let i = 0;
  while (i < code.length) {
    if (state.inBlockComment) {
      const end = code.indexOf('*/', i);
      if (end === -1) return result;
      state.inBlockComment = false;
      i = end + 2;
      continue;
    }
    const ch = code[i];
    const next = code[i + 1];
    if (ch === '/' && next === '*') {
      state.inBlockComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '/') {
      break;
    }
    result += ch;
    i++;
  }
  return result;
}

export function extractImportsAndEnvReads(ext, content, options = {}) {
  const { isSnippet = false } = options;
  const items = [];
  const lines = String(content || '').split('\n');
  const commentState = { inBlockComment: false };
  let inGoImportBlock = false;
  let inJsMultiLineImport = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx];
    const lineNumber = idx + 1;
    const hasReason = /(?:reason:|原因:)/i.test(rawLine);
    const code = stripLineCommentAndDetectBlock(rawLine, ext, commentState);
    const trimmed = code.trim();
    if (!trimmed) continue;

    for (const envPat of ENV_READ_PATTERNS) {
      if (envPat.regex.test(code)) {
        items.push({
          type: 'env',
          spec: envPat.label,
          lineNumber,
          rawLine,
          hasReason,
        });
      }
    }

    if (ext === '.go') {
      if (inGoImportBlock) {
        if (trimmed.startsWith(')')) {
          inGoImportBlock = false;
          continue;
        }
        const m = trimmed.match(/^(?:[A-Za-z_][A-Za-z0-9_]*\s+|\.\s+|_\s+)?"([^"]+)"/);
        if (m) {
          items.push({ type: 'import', spec: m[1], lineNumber, rawLine, hasReason });
        }
        continue;
      }

      if (/^import\s*\($/.test(trimmed) || /^import\s*\(/.test(trimmed)) {
        const inlineSingle = trimmed.match(/^import\s*\(\s*(?:[A-Za-z_][A-Za-z0-9_]*\s+|\.\s+|_\s+)?"([^"]+)"\s*\)/);
        if (inlineSingle) {
          items.push({ type: 'import', spec: inlineSingle[1], lineNumber, rawLine, hasReason });
        } else {
          inGoImportBlock = !trimmed.includes(')');
        }
        continue;
      }

      const singleGo = trimmed.match(/^import\s+(?:[A-Za-z_][A-Za-z0-9_]*\s+|\.\s+|_\s+)?"([^"]+)"/);
      if (singleGo) {
        items.push({ type: 'import', spec: singleGo[1], lineNumber, rawLine, hasReason });
        continue;
      }

      if (isSnippet) {
        const snippetLine = trimmed.match(/^(?:[A-Za-z_][A-Za-z0-9_]*\s+|\.\s+|_\s+)?"([a-zA-Z0-9._/-]+)"$/);
        if (snippetLine && snippetLine[1].includes('/')) {
          items.push({ type: 'import', spec: snippetLine[1], lineNumber, rawLine, hasReason });
        }
      }
      continue;
    }

    if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue'].includes(ext)) {
      if (inJsMultiLineImport) {
        const fromMatch = trimmed.match(/\bfrom\s+['"]([^'"]+)['"]/);
        if (fromMatch) {
          items.push({ type: 'import', spec: fromMatch[1], lineNumber, rawLine, hasReason });
          inJsMultiLineImport = false;
        } else if (trimmed.includes(';')) {
          inJsMultiLineImport = false;
        }
        continue;
      }

      const esmFrom = trimmed.match(/^(?:import|export)\b.*\bfrom\s+['"]([^'"]+)['"]/);
      if (esmFrom) {
        items.push({ type: 'import', spec: esmFrom[1], lineNumber, rawLine, hasReason });
      } else if (/^(?:import|export)\b/.test(trimmed) && !/\bfrom\b/.test(trimmed)) {
        const sideEffect = trimmed.match(/^import\s+['"]([^'"]+)['"]/);
        if (sideEffect) {
          items.push({ type: 'import', spec: sideEffect[1], lineNumber, rawLine, hasReason });
        } else if (trimmed.includes('{')) {
          inJsMultiLineImport = true;
        }
      }

      const dynRe = /\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
      let dm;
      while ((dm = dynRe.exec(code)) !== null) {
        items.push({ type: 'import', spec: dm[1], lineNumber, rawLine, hasReason });
      }
      continue;
    }

    if (ext === '.py') {
      const pyFrom = trimmed.match(/^from\s+([.\w]+)\s+import\b/);
      if (pyFrom) {
        items.push({ type: 'import', spec: pyFrom[1], lineNumber, rawLine, hasReason });
        continue;
      }
      const pyImport = trimmed.match(/^import\s+([\w.,\s]+?)(?:\s+as\s+\w+)?$/);
      if (pyImport) {
        for (const part of pyImport[1].split(',')) {
          const modName = part.trim().replace(/\s+as\s+\w+$/, '').trim();
          if (modName) {
            items.push({ type: 'import', spec: modName, lineNumber, rawLine, hasReason });
          }
        }
      }
      continue;
    }

    if (ext === '.rs') {
      const rsUse = trimmed.match(/^(?:pub\s+)?use\s+([A-Za-z0-9_:]+)/);
      if (rsUse) {
        items.push({ type: 'import', spec: rsUse[1], lineNumber, rawLine, hasReason });
      }
      continue;
    }

    if (ext === '.java' || ext === '.kt') {
      const jImport = trimmed.match(/^import\s+(?:static\s+)?([A-Za-z0-9_.]+)/);
      if (jImport) {
        items.push({ type: 'import', spec: jImport[1], lineNumber, rawLine, hasReason });
      }
    }
  }

  return items;
}

function isForbiddenTechPackage(spec, forbiddenList) {
  const norm = String(spec || '').trim();
  if (!norm || norm.startsWith('.')) return false;
  for (const pkg of forbiddenList || []) {
    if (!pkg) continue;
    if (pkg.endsWith('/')) {
      if (norm === pkg.slice(0, -1) || norm.startsWith(pkg)) return true;
    } else if (
      norm === pkg ||
      norm.startsWith(`${pkg}/`) ||
      norm.startsWith(`${pkg}.`) ||
      norm.startsWith(`${pkg}::`)
    ) {
      return true;
    }
  }
  return false;
}

function stripJsonCommentsAndTrailingCommas(raw) {
  let out = '';
  let inStr = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inStr) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i++;
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

export function loadProjectImportAliases(cwd) {
  const aliases = { tsPaths: [], baseUrl: '.', goModule: null };
  if (!cwd) return aliases;

  for (const cfgFile of ['tsconfig.json', 'jsconfig.json']) {
    const abs = path.join(cwd, cfgFile);
    if (!fs.existsSync(abs)) continue;
    try {
      const parsed = JSON.parse(stripJsonCommentsAndTrailingCommas(fs.readFileSync(abs, 'utf8')));
      const opts = parsed?.compilerOptions || {};
      const baseUrl = normalizePosixPath(opts.baseUrl || '.') || '.';
      aliases.baseUrl = baseUrl;
      const pathsObj = opts.paths && typeof opts.paths === 'object' ? opts.paths : {};
      for (const [pattern, targets] of Object.entries(pathsObj)) {
        if (!Array.isArray(targets) || targets.length === 0) continue;
        const rawTarget = String(targets[0] || '');
        const hasStar = pattern.endsWith('/*') && rawTarget.endsWith('/*');
        const prefix = hasStar ? pattern.slice(0, -1) : pattern.replace(/\*$/, '');
        const targetRawPrefix = hasStar ? rawTarget.slice(0, -1) : rawTarget.replace(/\*$/, '');
        const targetPrefix = normalizePosixPath(
          baseUrl === '.' ? targetRawPrefix : path.posix.join(baseUrl, targetRawPrefix)
        );
        aliases.tsPaths.push({ prefix, targetPrefix, wildcard: hasStar || pattern.includes('*') });
      }
      aliases.tsPaths.sort((a, b) => b.prefix.length - a.prefix.length);
      break;
    } catch {
      // ignore malformed tsconfig/jsconfig
    }
  }

  const goModPath = path.join(cwd, 'go.mod');
  if (fs.existsSync(goModPath)) {
    try {
      const goMod = fs.readFileSync(goModPath, 'utf8');
      const m = goMod.match(/^\s*module\s+([^\s]+)/m);
      if (m) aliases.goModule = m[1].trim();
    } catch {
      // ignore
    }
  }

  return aliases;
}

function applyImportAlias(spec, aliases) {
  const trimmed = String(spec || '').trim();
  if (!aliases || !trimmed) return { spec: trimmed, isRepoLocal: false };

  if (aliases.goModule && (trimmed === aliases.goModule || trimmed.startsWith(`${aliases.goModule}/`))) {
    const rest = trimmed === aliases.goModule ? '' : trimmed.slice(aliases.goModule.length + 1);
    return { spec: rest || '.', isRepoLocal: true };
  }

  for (const entry of aliases.tsPaths || []) {
    if (entry.wildcard) {
      if (trimmed.startsWith(entry.prefix)) {
        return {
          spec: normalizePosixPath(entry.targetPrefix + trimmed.slice(entry.prefix.length)),
          isRepoLocal: true,
        };
      }
    } else if (trimmed === entry.prefix) {
      return {
        spec: normalizePosixPath(entry.targetPrefix),
        isRepoLocal: true,
      };
    }
  }

  return { spec: trimmed, isRepoLocal: false };
}

function resolveImportSegments(relPath, spec, aliases = null) {
  const normRel = normalizePosixPath(relPath);
  const aliased = applyImportAlias(spec, aliases);
  const trimmed = aliased.spec;
  if (aliased.isRepoLocal) {
    return trimmed.replace(/\\/g, '/').split('/').filter(Boolean);
  }
  if (trimmed.startsWith('./') || trimmed.startsWith('../') || trimmed === '.' || trimmed === '..') {
    const baseDir = path.posix.dirname(normRel);
    const resolved = path.posix.normalize(path.posix.join(baseDir === '.' ? '' : baseDir, trimmed));
    return resolved.split('/').filter(Boolean);
  }
  if (/^\.+\w/.test(trimmed)) {
    const dotMatch = trimmed.match(/^(\.+)(.*)$/);
    const dots = dotMatch[1].length;
    const rest = dotMatch[2].split('.').filter(Boolean);
    const dirParts = path.posix.dirname(normRel).split('/').filter((p) => p && p !== '.');
    const up = Math.max(0, dots - 1);
    const prefixParts = dirParts.slice(0, Math.max(0, dirParts.length - up));
    return [...prefixParts, ...rest];
  }
  return trimmed
    .replace(/::/g, '/')
    .replace(/\\/g, '/')
    .split(/[/.]/)
    .filter(Boolean);
}

function classifyTargetLayerFromSegments(segments, cfg) {
  const domainSet = new Set(cfg.layers.domain.map((s) => s.toLowerCase()));
  const portsSet = new Set(cfg.layers.ports.map((s) => s.toLowerCase()));
  const usecaseSet = new Set(cfg.layers.usecase.map((s) => s.toLowerCase()));
  const outerSet = new Set([
    ...cfg.layers.outer.map((s) => s.toLowerCase()),
    'repository',
    'repositories',
  ]);
  const compSet = new Set(cfg.layers.compositionRoots.map((s) => s.toLowerCase()));

  const lowerSegs = segments.map((s) => s.toLowerCase());
  for (let i = lowerSegs.length - 1; i >= 0; i--) {
    const seg = lowerSegs[i];
    if (compSet.has(seg)) return { kind: seg, rank: 4 };
    if (outerSet.has(seg)) return { kind: seg, rank: 3 };
    if (usecaseSet.has(seg)) return { kind: 'usecase', rank: 2 };
    if (portsSet.has(seg)) return { kind: 'ports', rank: 1 };
    if (domainSet.has(seg)) return { kind: 'domain', rank: 0 };
  }
  return null;
}

function detectCrossModuleTarget(resolvedSegments, sourceModuleName, cfg) {
  const roots = new Set([...(cfg.moduleRoots || ['modules', 'domains']), 'internal']);
  for (let i = 0; i < resolvedSegments.length - 1; i++) {
    if (roots.has(resolvedSegments[i])) {
      const targetModule = resolvedSegments[i + 1];
      if (targetModule && targetModule !== sourceModuleName) {
        const subSegments = resolvedSegments.slice(i + 2).map((s) => s.toLowerCase());
        const hitPrivate = subSegments.some((s) => PRIVATE_MODULE_SEGMENTS.has(s));
        return { targetModule, hitPrivate };
      }
    }
  }
  return null;
}

function isItemInFilterLines(item, filterAddedLines) {
  if (!filterAddedLines) return true;
  const trimmedRaw = item.rawLine.trim();
  if (filterAddedLines.has(trimmedRaw)) return true;
  for (const addedLine of filterAddedLines) {
    if (item.spec && addedLine.includes(item.spec)) return true;
  }
  return false;
}

export function scanArchitectureContent(relPath, content, archConfig, options = {}) {
  const cfg = mergeArchConfig(archConfig);
  if (!cfg.enabled) return [];

  const normPath = normalizePosixPath(relPath);
  const ext = path.posix.extname(normPath).toLowerCase();
  if (!CODE_EXTENSIONS.has(ext)) return [];

  const sourceLayer = classifyArchLayer(normPath, cfg);
  if (
    sourceLayer.kind === 'test' ||
    sourceLayer.kind === 'composition' ||
    sourceLayer.kind === 'query' ||
    sourceLayer.kind === 'non-code'
  ) {
    return [];
  }

  const isInnerLayer =
    sourceLayer.rank === 0 || sourceLayer.rank === 1 || sourceLayer.rank === 2;
  const checkCrossModule = Boolean(cfg.enforceModuleIsolation && sourceLayer.moduleName);
  if (!isInnerLayer && !checkCrossModule) {
    return [];
  }

  const aliases = options.aliases || (options.cwd ? loadProjectImportAliases(options.cwd) : null);
  const items = extractImportsAndEnvReads(ext, content, { isSnippet: Boolean(options.isSnippet) });
  const filterAddedLines = options.filterAddedLines || null;
  const errors = [];

  for (const item of items) {
    if (item.hasReason) continue;
    if (!isItemInFilterLines(item, filterAddedLines)) continue;

    if (item.type === 'env') {
      if (isInnerLayer) {
        errors.push(
          `[整洁架构依赖倒置 - 配置侵入内核] ${normPath} (${sourceLayer.kind} 层) 严禁直接读取环境变量/全局配置 (${item.spec})；请由程序入口读取配置后通过参数或依赖注入传入。`
        );
      }
      continue;
    }

    if (isInnerLayer && isForbiddenTechPackage(item.spec, cfg.forbiddenTechPackages)) {
      errors.push(
        `[整洁架构依赖倒置 - 技术侵入内核] ${normPath} (${sourceLayer.kind} 内核层) 禁止直接耦合带外部 I/O 的框架/ORM/数据库/云 SDK "${item.spec}"（纯内存开源辅助库如 uuid/decimal/zod 等不受限）；请将其移至外层 infra/adapter（或纯查询 query/）实现并通过 ports 接口注入（特殊兼容可在同行附 reason: 说明）。`
      );
      continue;
    }

    const resolvedSegs = resolveImportSegments(normPath, item.spec, aliases);

    if (isInnerLayer) {
      const targetLayer = classifyTargetLayerFromSegments(resolvedSegs, cfg);
      if (targetLayer && targetLayer.rank > sourceLayer.rank) {
        errors.push(
          `[整洁架构依赖方向违规] ${normPath} (${sourceLayer.kind} 层) 禁止向外反向依赖 ${targetLayer.kind} 层 ("${item.spec}")；依赖箭头必须只往里指 (outer -> usecase -> ports -> domain)。`
        );
        continue;
      }
    }

    if (checkCrossModule) {
      const crossMod = detectCrossModuleTarget(resolvedSegs, sourceLayer.moduleName, cfg);
      if (crossMod && crossMod.hitPrivate) {
        errors.push(
          `[整洁架构跨模块越界] ${normPath} (模块 ${sourceLayer.moduleName}) 严禁直接引用其他业务模块 (${crossMod.targetModule}) 的内部私有实现/数据模型 ("${item.spec}")；必须通过公开端口或契约交互。`
        );
      }
    }
  }

  return errors;
}

function resolveLocalTargetsForCycle(cwd, fromRel, spec, aliases, cfg) {
  const normFrom = normalizePosixPath(fromRel);
  const extFrom = path.posix.extname(normFrom).toLowerCase();
  const aliased = applyImportAlias(spec, aliases);
  const s = aliased.spec;
  const isRel = s.startsWith('./') || s.startsWith('../');
  if (!isRel && !aliased.isRepoLocal) {
    return [];
  }

  const baseCandidate = isRel
    ? normalizePosixPath(path.posix.normalize(path.posix.join(path.posix.dirname(normFrom), s)))
    : normalizePosixPath(s);

  if (!baseCandidate || baseCandidate.startsWith('..')) return [];

  if (extFrom === '.go') {
    const dirAbs = path.join(cwd, baseCandidate);
    if (baseCandidate === path.posix.dirname(normFrom)) return [];
    if (fs.existsSync(dirAbs) && fs.statSync(dirAbs).isDirectory()) {
      return fs
        .readdirSync(dirAbs)
        .filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'))
        .map((f) => path.posix.join(baseCandidate, f));
    }
    return [];
  }

  const tryPaths = [
    baseCandidate,
    `${baseCandidate}.ts`,
    `${baseCandidate}.tsx`,
    `${baseCandidate}.js`,
    `${baseCandidate}.jsx`,
    `${baseCandidate}.mjs`,
    `${baseCandidate}.cjs`,
    `${baseCandidate}.py`,
    `${baseCandidate}/index.ts`,
    `${baseCandidate}/index.tsx`,
    `${baseCandidate}/index.js`,
    `${baseCandidate}/index.mjs`,
    `${baseCandidate}/__init__.py`,
  ];

  for (const cand of tryPaths) {
    const abs = path.join(cwd, cand);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      const layer = classifyArchLayer(cand, cfg);
      if (layer.kind === 'test' || layer.kind === 'non-code') return [];
      return [cand];
    }
  }
  return [];
}

function canonicalCycleKey(cycleNodes) {
  const core = cycleNodes.slice(0, -1);
  if (core.length === 0) return '';
  let minIdx = 0;
  for (let i = 1; i < core.length; i++) {
    if (core[i] < core[minIdx]) minIdx = i;
  }
  const rotated = [...core.slice(minIdx), ...core.slice(0, minIdx)];
  return rotated.join(' -> ');
}

export function detectCircularDependencies(cwd, seedFiles, archConfig) {
  const cfg = mergeArchConfig(archConfig);
  if (!cwd || !cfg.enabled || archConfig?.detectCycles === false) return [];

  const aliases = loadProjectImportAliases(cwd);
  const seedList = (seedFiles || [])
    .map((f) => normalizePosixPath(f))
    .filter((f) => {
      const ext = path.posix.extname(f).toLowerCase();
      if (!CODE_EXTENSIONS.has(ext)) return false;
      const layer = classifyArchLayer(f, cfg);
      return layer.kind !== 'test' && layer.kind !== 'non-code';
    });

  if (seedList.length === 0) return [];
  const seedSet = new Set(seedList);
  const adjCache = new Map();
  const maxNodes = 250;

  function getNeighbors(relFile) {
    if (adjCache.has(relFile)) return adjCache.get(relFile);
    if (adjCache.size >= maxNodes) return [];
    const abs = path.join(cwd, relFile);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      adjCache.set(relFile, []);
      return [];
    }
    const ext = path.posix.extname(relFile).toLowerCase();
    const content = fs.readFileSync(abs, 'utf8');
    const items = extractImportsAndEnvReads(ext, content, { isSnippet: false });
    const neighbors = [];
    for (const item of items) {
      if (item.type !== 'import' || item.hasReason) continue;
      for (const target of resolveLocalTargetsForCycle(cwd, relFile, item.spec, aliases, cfg)) {
        if (!neighbors.includes(target) && target !== relFile) {
          neighbors.push(target);
        }
      }
    }
    adjCache.set(relFile, neighbors);
    return neighbors;
  }

  const state = new Map();
  const stack = [];
  const seenKeys = new Set();
  const errors = [];

  function dfs(u) {
    state.set(u, 1);
    stack.push(u);
    for (const v of getNeighbors(u)) {
      const st = state.get(v) || 0;
      if (st === 1) {
        const startIdx = stack.indexOf(v);
        if (startIdx >= 0) {
          const cycle = [...stack.slice(startIdx), v];
          if (cycle.some((n) => seedSet.has(n))) {
            const key = canonicalCycleKey(cycle);
            if (key && !seenKeys.has(key)) {
              seenKeys.add(key);
              errors.push(
                `[整洁架构循环依赖拦截] 检测到模块循环依赖环: ${cycle.join(' -> ')}；请抽取共享契约至更内层 domain/ports 打断环路。`
              );
            }
          }
        }
      } else if (st === 0) {
        dfs(v);
      }
    }
    stack.pop();
    state.set(u, 2);
  }

  for (const seed of seedList) {
    if ((state.get(seed) || 0) === 0) {
      dfs(seed);
    }
  }

  return errors;
}
