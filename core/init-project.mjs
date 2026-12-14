import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPortableRepoBridgeSource } from './agent-adapters.mjs';
import { canWriteRegularFile } from './managed-files.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TPL_DIR = path.join(ROOT_DIR, 'templates');

export const SUPPORTED_REPO_ADAPTERS = Object.freeze([
  'trae',
  'qoder',
  'lingma',
  'codebuddy',
  'comate',
  'cursor',
  'cline',
  'roo',
  'aider',
  'pi',
  'opencode',
]);

const ADAPTER_MARKER_DIRS = Object.freeze({
  trae: '.trae',
  qoder: '.qoder',
  lingma: '.lingma',
  codebuddy: '.codebuddy',
  comate: '.comate',
  cursor: '.cursor',
  cline: '.clinerules',
  roo: '.roo',
  aider: '.aider.conf.yml',
  pi: '.pi',
  opencode: '.opencode',
});

export const THIN_RULE_POINTERS = Object.freeze({
  trae: {
    file: '.trae/rules/aegis.md',
    frontmatter: 'alwaysApply: true',
    title: 'Trae',
  },
  qoder: {
    file: '.qoder/rules/aegis.md',
    frontmatter: 'alwaysApply: true',
    title: 'Qoder',
  },
  lingma: {
    file: '.lingma/rules/aegis.md',
    frontmatter: 'alwaysApply: true',
    title: 'Tongyi Lingma',
  },
  codebuddy: {
    file: '.codebuddy/rules/aegis.md',
    frontmatter: 'alwaysApply: true',
    title: 'CodeBuddy',
  },
  comate: {
    file: '.comate/rules/aegis.mdr',
    frontmatter: 'alwaysApply: true',
    title: 'Comate',
  },
  cursor: {
    file: '.cursor/rules/aegis.mdc',
    frontmatter: 'alwaysApply: true',
    title: 'Cursor',
  },
  roo: {
    file: '.roo/rules/aegis.md',
    frontmatter: '',
    title: 'Roo Code',
  },
  cline: {
    file: '.clinerules/00-aegis.md',
    frontmatter: '',
    title: 'Cline',
  },
});

function resolveRepoAdapters(cwd, rawAdapters = 'auto') {
  const opt = String(rawAdapters || 'auto').trim().toLowerCase();
  if (!opt || opt === 'none' || opt === 'false') return [];
  if (opt === 'all') return [...SUPPORTED_REPO_ADAPTERS];
  if (opt === 'auto') {
    return SUPPORTED_REPO_ADAPTERS.filter((name) =>
      fs.existsSync(path.join(cwd, ADAPTER_MARKER_DIRS[name]))
    );
  }
  const requested = opt
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const name of requested) {
    if (!SUPPORTED_REPO_ADAPTERS.includes(name)) {
      throw new Error(
        `未知仓库适配器 "${name}"，可选值: auto, all, none, ${SUPPORTED_REPO_ADAPTERS.join(', ')}`
      );
    }
  }
  return Array.from(new Set(requested));
}

function buildThinRuleCard(spec, projectName, stack) {
  const agentsLink = path.posix.relative(path.posix.dirname(spec.file), 'AGENTS.md');
  const subdirs = [
    ...(stack.backendSubdirs || []).map((s) => `\`${s}/AGENTS.md\``),
    ...(stack.frontendSubdirs || []).map((s) => `\`${s}/AGENTS.md\``),
  ];
  const header = spec.frontmatter
    ? `---\ndescription: Aegis ${projectName} 工程护栏与标准件索引 (${spec.title})\n${spec.frontmatter}\n---\n\n`
    : '';
  return (
    `${header}# Aegis Guardrails Pointer (${spec.title})\n\n` +
    `- 动笔前必读唯一事实源：根目录 [AGENTS.md](${agentsLink})` +
    (subdirs.length ? ` 及按端隔离子卡：${subdirs.join('、')}` : '') +
    `\n- 写前范围锁与验证：\`aegis task lock --allow ...\` · \`aegis task verify -- <cmd>\` · \`aegis check --staged\`\n` +
    `- 切窗或 \`/compact\` 前交接：\`aegis handoff save --summary "..." --next "..."\`\n`
  );
}

function buildPortableClineHookScript(cliInvocation, fallbackJson) {
  return `#!/bin/sh
set -eu
repo_root=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
if command -v aegis >/dev/null 2>&1; then
  exec aegis ${cliInvocation}
elif [ -f "$HOME/.aegis/bin/aegis.mjs" ]; then
  exec node "$HOME/.aegis/bin/aegis.mjs" ${cliInvocation}
elif [ -f "$HOME/.gemini/config/plugins/aegis/bin/aegis.mjs" ]; then
  exec node "$HOME/.gemini/config/plugins/aegis/bin/aegis.mjs" ${cliInvocation}
elif [ -f "$repo_root/bin/aegis.mjs" ]; then
  exec node "$repo_root/bin/aegis.mjs" ${cliInvocation}
else
  printf '%s\\n' '${fallbackJson}'
fi
`;
}

const FRONTEND_SUBDIR_CANDIDATES = ['web', 'frontend', 'client', 'mobile', 'miniapp'];
const BACKEND_SUBDIR_CANDIDATES = ['server', 'backend'];
const BACKEND_MARKER_ENTRIES = [
  'go.mod',
  'pyproject.toml',
  'requirements.txt',
  'Cargo.toml',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'package.json',
  'cmd',
  'internal',
  'src',
];
const FRONTEND_DEP_HINTS = [
  'react',
  'vue',
  'next',
  'nuxt',
  'svelte',
  '@angular/core',
  'vite',
  'astro',
  'taro',
  '@tarojs/taro',
  'uni-app',
  '@dcloudio/uni-app',
];
const BACKEND_DEP_HINTS = [
  'express',
  'fastify',
  '@nestjs/core',
  'koa',
  'hono',
  'prisma',
  '@prisma/client',
  'typeorm',
  'pg',
  'mysql2',
];

function readRootPackageJson(cwd) {
  const pkgPath = path.join(cwd, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  } catch {
    return null;
  }
}

export function detectProjectStack(cwd, requestedScope = 'auto') {
  const backendSubdirs = BACKEND_SUBDIR_CANDIDATES.filter((d) =>
    BACKEND_MARKER_ENTRIES.some((entry) => fs.existsSync(path.join(cwd, d, entry)))
  );

  const hasRootGo = fs.existsSync(path.join(cwd, 'go.mod'));
  const hasGo =
    hasRootGo || backendSubdirs.some((d) => fs.existsSync(path.join(cwd, d, 'go.mod')));
  const hasPy =
    fs.existsSync(path.join(cwd, 'pyproject.toml')) ||
    fs.existsSync(path.join(cwd, 'requirements.txt')) ||
    backendSubdirs.some(
      (d) =>
        fs.existsSync(path.join(cwd, d, 'pyproject.toml')) ||
        fs.existsSync(path.join(cwd, d, 'requirements.txt'))
    );
  const hasRust =
    fs.existsSync(path.join(cwd, 'Cargo.toml')) ||
    backendSubdirs.some((d) => fs.existsSync(path.join(cwd, d, 'Cargo.toml')));
  const hasJava =
    fs.existsSync(path.join(cwd, 'pom.xml')) ||
    fs.existsSync(path.join(cwd, 'build.gradle')) ||
    fs.existsSync(path.join(cwd, 'build.gradle.kts')) ||
    backendSubdirs.some(
      (d) =>
        fs.existsSync(path.join(cwd, d, 'pom.xml')) ||
        fs.existsSync(path.join(cwd, d, 'build.gradle'))
    );

  const hasBackendDirs =
    backendSubdirs.length > 0 ||
    ['migrations', 'cmd', 'internal'].some((d) => fs.existsSync(path.join(cwd, d)));

  const frontendSubdirs = FRONTEND_SUBDIR_CANDIDATES.filter(
    (d) =>
      fs.existsSync(path.join(cwd, d, 'package.json')) ||
      fs.existsSync(path.join(cwd, d, 'src'))
  );

  const rootPkg = readRootPackageJson(cwd);
  const allRootDeps = rootPkg
    ? { ...(rootPkg.dependencies || {}), ...(rootPkg.devDependencies || {}) }
    : {};

  const hasRootFrontend =
    FRONTEND_DEP_HINTS.some((dep) => dep in allRootDeps) ||
    ['vite.config.ts', 'vite.config.js', 'next.config.js', 'next.config.mjs', 'src/App.tsx', 'src/App.vue'].some(
      (f) => fs.existsSync(path.join(cwd, f))
    );
  const hasNodeBackend = BACKEND_DEP_HINTS.some((dep) => dep in allRootDeps);

  const hasBackend = hasGo || hasPy || hasRust || hasJava || hasNodeBackend || hasBackendDirs;
  const hasFrontend = frontendSubdirs.length > 0 || hasRootFrontend;
  const hasNode = hasFrontend || hasNodeBackend || Boolean(rootPkg);

  let scope = requestedScope;
  if (!['backend', 'frontend', 'fullstack'].includes(scope)) {
    if (hasBackend && hasFrontend) scope = 'fullstack';
    else if (hasFrontend) scope = 'frontend';
    else if (hasBackend) scope = 'backend';
    else scope = 'fullstack';
  }

  const stacks = [];
  if (hasGo) stacks.push('Go');
  if (hasPy) stacks.push('Python');
  if (hasRust) stacks.push('Rust');
  if (hasJava) stacks.push('Java');
  if (hasNodeBackend && !hasGo && !hasPy) stacks.push('Node.js Backend');
  if (frontendSubdirs.length > 0) {
    stacks.push(`Frontend (${frontendSubdirs.map((d) => `${d}/`).join(', ')})`);
  } else if (hasRootFrontend) {
    stacks.push('Frontend TypeScript / UI');
  } else if (rootPkg && !hasNodeBackend) {
    stacks.push('Node / TypeScript');
  }
  if (stacks.length === 0) stacks.push('通用工程项目');

  const activeDirs = [];
  for (const candidate of [
    'src',
    'cmd',
    'internal',
    ...BACKEND_SUBDIR_CANDIDATES,
    'api',
    'migrations',
    ...FRONTEND_SUBDIR_CANDIDATES,
    'app',
  ]) {
    if (fs.existsSync(path.join(cwd, candidate)) && !activeDirs.includes(`\`${candidate}/\``)) {
      activeDirs.push(`\`${candidate}/\``);
    }
  }

  let globalShellList = ['web/src/App.tsx', 'web/src/index.css'];
  let globalShellFiles = '`src/main.*` / 全局路由与配置入口';
  if (scope === 'backend') {
    globalShellList = [];
    globalShellFiles = '`cmd/`、`internal/router/`、`migrations/` 迁移注册表';
  } else if (frontendSubdirs.length > 0) {
    const firstFe = frontendSubdirs[0];
    globalShellList = [`${firstFe}/src/App.tsx`, `${firstFe}/src/index.css`];
    globalShellFiles = `\`${firstFe}/src/App.tsx\`、\`${firstFe}/src/index.css\``;
  } else if (scope === 'frontend' || hasRootFrontend) {
    globalShellList = ['src/App.tsx', 'src/App.vue', 'src/index.css'];
    globalShellFiles = '`src/App.tsx`、`src/App.vue`、`src/index.css`';
  }

  const l1Parts = ['aegis check --staged'];
  if (scope !== 'frontend') {
    if (hasRootGo) l1Parts.push('go vet ./...', 'go build ./...');
    else if (hasGo) {
      for (const d of backendSubdirs) {
        if (fs.existsSync(path.join(cwd, d, 'go.mod'))) {
          l1Parts.push(`(cd ${d} && go vet ./... && go build ./...)`);
        }
      }
    }
    if (hasPy) l1Parts.push('ruff check .');
    if (hasRust) l1Parts.push('cargo check');
  }
  if (scope !== 'backend') {
    if (frontendSubdirs.length > 0) {
      for (const d of frontendSubdirs) {
        if (fs.existsSync(path.join(cwd, d, 'package.json'))) {
          l1Parts.push(`(cd ${d} && npx tsc --noEmit && npm run build)`);
        }
      }
    } else if (rootPkg) {
      if (hasRootFrontend) l1Parts.push('npx tsc --noEmit && npm run build');
      else l1Parts.push('npm test');
    }
  } else if (hasNodeBackend && rootPkg) {
    l1Parts.push('npm test');
  }

  return {
    scope,
    hasGo,
    hasPy,
    hasRust,
    hasJava,
    hasNodeBackend,
    hasRootFrontend,
    hasWeb: frontendSubdirs.includes('web'),
    backendSubdirs,
    frontendSubdirs,
    hasNode,
    techStack: stacks.join(' + '),
    activeDirs: activeDirs.length ? activeDirs.join('、') : scope === 'frontend' ? '`src/`' : '`src/`',
    globalShellFiles,
    globalShellList,
    l1Cmd: l1Parts.join(' && '),
  };
}

function buildScopedLefthookYml(stack) {
  const preCommitLines = [
    'pre-commit:',
    '  parallel: true',
    '  commands:',
    '    aegis-offline-check:',
    '      run: aegis check --staged',
  ];

  if (stack.scope !== 'frontend') {
    if (stack.hasGo || (!stack.hasPy && !stack.hasRust && !stack.hasJava)) {
      preCommitLines.push('    go-fmt-staged:', '      glob: "*.go"', '      run: gofmt -l {staged_files}');
    }
    if (stack.hasPy || (!stack.hasGo && !stack.hasRust && !stack.hasJava)) {
      preCommitLines.push('    py-ruff-staged:', '      glob: "*.py"', '      run: ruff check {staged_files}');
    }
  }

  return (
    preCommitLines.join('\n') +
    '\n\ncommit-msg:\n  commands:\n    aegis-commit-msg:\n      run: aegis check-commit --file {1}\n'
  );
}

function writeProjectFile(cwd, targetPath, content, { force, dryRun, mode }, actions) {
  if (!canWriteRegularFile(cwd, targetPath) || (!force && fs.existsSync(targetPath))) {
    actions.skipped.push(targetPath);
    return;
  }
  if (!dryRun) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content, { flag: force ? 'w' : 'wx' });
    if (mode && process.platform !== 'win32') fs.chmodSync(targetPath, mode);
  }
  actions.written.push(targetPath);
}

function buildPortableHookScript(cliInvocation) {
  return `#!/bin/sh
set -eu
repo_root=$(git rev-parse --show-toplevel)
if command -v aegis >/dev/null 2>&1; then
  exec aegis ${cliInvocation}
elif [ -f "$HOME/.aegis/bin/aegis.mjs" ]; then
  exec node "$HOME/.aegis/bin/aegis.mjs" ${cliInvocation}
elif [ -f "$HOME/.gemini/config/plugins/aegis/bin/aegis.mjs" ]; then
  exec node "$HOME/.gemini/config/plugins/aegis/bin/aegis.mjs" ${cliInvocation}
elif [ -f "$repo_root/bin/aegis.mjs" ]; then
  exec node "$repo_root/bin/aegis.mjs" ${cliInvocation}
elif [ "\${CI:-}" = "true" ] || [ "\${CI:-}" = "1" ]; then
  echo "[aegis] CI environment requires aegis installed (npm i -g aegis-guard-cli or ./install.sh)" >&2
  exit 1
else
  echo "[aegis] Warning: aegis CLI not found locally; run 'npm i -g aegis-guard-cli' or './install.sh' to enable git guardrails." >&2
  exit 0
fi
`;
}

function bindGitHooks(cwd, scripts, { force, dryRun }) {
  if (!fs.existsSync(path.join(cwd, '.git'))) {
    return '当前目录尚未 git init，已跳过 core.hooksPath 绑定';
  }
  const hooks = path.join(cwd, '.githooks');
  if (Object.keys(scripts).some((name) => !canWriteRegularFile(cwd, path.join(hooks, name)))) {
    return '钩子路径存在链接或非普通文件，保留原有 core.hooksPath';
  }
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  if (!force) {
    try {
      git('config', '--get', 'core.hooksPath');
      return '保留已有 Git core.hooksPath 配置';
    } catch (err) {
      if (err.status !== 1) throw err;
    }
    // Rebinding would disable existing Git hooks, or activate unrelated scripts.
    const current = path.resolve(cwd, git('rev-parse', '--git-path', 'hooks'));
    if (fs.existsSync(current) && fs.readdirSync(current).some((name) => !name.endsWith('.sample'))) {
      return '保留现有 Git 钩子，未设置 core.hooksPath';
    }
    if (fs.existsSync(hooks) && fs.readdirSync(hooks).some((name) =>
      !Object.hasOwn(scripts, name) ||
      fs.readFileSync(path.join(hooks, name), 'utf8').replace(/\r\n/g, '\n') !== scripts[name]
    )) {
      return '保留 .githooks 中的自定义脚本，未自动设置 core.hooksPath';
    }
  }
  if (!dryRun) git('config', 'core.hooksPath', '.githooks');
  return `${dryRun ? '将' : '已'}设置 Git core.hooksPath = .githooks (pre-commit + commit-msg)`;
}

export function initProject(cwd, options = {}) {
  const { force = false, dryRun = false, scope = 'auto', adapters = 'auto' } = options;
  const writeIfAllowed = writeProjectFile.bind(null, cwd);
  const enabledAdapters = resolveRepoAdapters(cwd, adapters);
  const actions = { written: [], skipped: [], notes: [], scope: 'fullstack', adapters: enabledAdapters };
  const projectName = path.basename(cwd);
  const stack = detectProjectStack(cwd, scope);
  actions.scope = stack.scope;
  actions.stack = stack;

  const tplName =
    stack.scope === 'backend'
      ? 'PROJECT_AGENTS_BACKEND.tpl.md'
      : stack.scope === 'frontend'
        ? 'PROJECT_AGENTS_FRONTEND.tpl.md'
        : 'PROJECT_AGENTS.tpl.md';

  const agentsTpl = fs.readFileSync(path.join(TPL_DIR, tplName), 'utf8');
  const renderedAgents = agentsTpl
    .replaceAll('{{PROJECT_NAME}}', projectName)
    .replaceAll('{{TECH_STACK}}', stack.techStack)
    .replaceAll('{{REPO_PATH}}', './')
    .replaceAll('{{ACTIVE_DIRS}}', stack.activeDirs)
    .replaceAll('{{GLOBAL_SHELL_FILES}}', stack.globalShellFiles)
    .replaceAll('{{L1_CMD}}', stack.l1Cmd);

  writeIfAllowed(path.join(cwd, 'AGENTS.md'), renderedAgents, { force, dryRun }, actions);
  writeIfAllowed(path.join(cwd, 'CLAUDE.md'), '@AGENTS.md\n', { force, dryRun }, actions);
  writeIfAllowed(path.join(cwd, 'GEMINI.md'), '@AGENTS.md\n', { force, dryRun }, actions);
  actions.notes.push(`识别项目形态: ${stack.scope} (模板: ${tplName})`);

  // 全栈 Monorepo 下，为前端/后端子目录双向投放物理隔离的专属 AGENTS.md
  if (stack.scope === 'fullstack' && stack.frontendSubdirs.length > 0) {
    const subTpl = fs.readFileSync(path.join(TPL_DIR, 'FRONTEND_SUBDIR_AGENTS.tpl.md'), 'utf8');
    for (const subdir of stack.frontendSubdirs) {
      const renderedSub = subTpl
        .replaceAll('{{PROJECT_NAME}}', projectName)
        .replaceAll('{{SUBDIR}}', subdir)
        .replaceAll('{{GLOBAL_SHELL_FILES}}', `\`${subdir}/src/App.tsx\`、\`${subdir}/src/index.css\``);
      writeIfAllowed(path.join(cwd, subdir, 'AGENTS.md'), renderedSub, { force, dryRun }, actions);
      actions.notes.push(`已启用前端子目录物理隔离: ${subdir}/AGENTS.md`);
    }
  }
  if (stack.scope === 'fullstack' && stack.backendSubdirs.length > 0) {
    const beSubTpl = fs.readFileSync(path.join(TPL_DIR, 'BACKEND_SUBDIR_AGENTS.tpl.md'), 'utf8');
    for (const subdir of stack.backendSubdirs) {
      const renderedBeSub = beSubTpl
        .replaceAll('{{PROJECT_NAME}}', projectName)
        .replaceAll('{{SUBDIR}}', subdir);
      writeIfAllowed(path.join(cwd, subdir, 'AGENTS.md'), renderedBeSub, { force, dryRun }, actions);
      actions.notes.push(`已启用后端子目录物理隔离: ${subdir}/AGENTS.md`);
    }
  }

  const guardCfg = JSON.parse(fs.readFileSync(path.join(TPL_DIR, 'guardrails.tpl.json'), 'utf8'));
  guardCfg.projectScope = stack.scope;
  guardCfg.globalShellPaths = stack.globalShellList;
  if (stack.scope === 'backend') {
    guardCfg.frontend = { enabled: false };
    guardCfg.forbidCodePatterns = (guardCfg.forbidCodePatterns || []).filter(
      (pat) => !pat.includes('username')
    );
  } else if (stack.scope === 'frontend') {
    delete guardCfg.sql;
    delete guardCfg.architecture;
    guardCfg.backend = { enabled: false };
  }
  writeIfAllowed(
    path.join(cwd, '.guardrails.json'),
    JSON.stringify(guardCfg, null, 2) + '\n',
    { force, dryRun },
    actions
  );

  if (stack.scope !== 'frontend') {
    const backendAst = fs.readFileSync(path.join(TPL_DIR, 'ast-rules-backend.yml'), 'utf8');
    writeIfAllowed(
      path.join(cwd, '.ast-grep', 'rules', 'aegis-backend.yml'),
      backendAst,
      { force, dryRun },
      actions
    );
  }
  if (stack.scope !== 'backend') {
    const frontendAst = fs.readFileSync(path.join(TPL_DIR, 'ast-rules-frontend.yml'), 'utf8');
    writeIfAllowed(
      path.join(cwd, '.ast-grep', 'rules', 'aegis-frontend.yml'),
      frontendAst,
      { force, dryRun },
      actions
    );
  }
  writeIfAllowed(
    path.join(cwd, 'sgconfig.yml'),
    'ruleDirs:\n  - .ast-grep/rules\n',
    { force, dryRun },
    actions
  );

  const jscpdTpl = fs.readFileSync(path.join(TPL_DIR, 'jscpd.tpl.json'), 'utf8');
  writeIfAllowed(path.join(cwd, '.jscpd.json'), jscpdTpl, { force, dryRun }, actions);

  writeIfAllowed(path.join(cwd, 'lefthook.yml'), buildScopedLefthookYml(stack), { force, dryRun }, actions);

  // 可移植团队级 pre-commit 与 commit-msg 脚本（绝不写入任何本机个人绝对路径）
  const scripts = {
    'pre-commit': buildPortableHookScript('check --staged'),
    'commit-msg': buildPortableHookScript('check-commit --file "$1"'),
  };
  for (const [name, content] of Object.entries(scripts)) {
    writeIfAllowed(path.join(cwd, '.githooks', name), content, { force, dryRun, mode: 0o755 }, actions);
  }
  actions.notes.push(bindGitHooks(cwd, scripts, { force, dryRun }));

  writeRepoAdapters(cwd, { projectName, force, dryRun }, actions);
  return actions;
}

function writeRepoAdapters(cwd, { projectName, force, dryRun }, actions) {
  const { stack, adapters: enabledAdapters } = actions;
  const writeIfAllowed = writeProjectFile.bind(null, cwd);
  for (const adapter of enabledAdapters) {
    const pointer = THIN_RULE_POINTERS[adapter];
    if (pointer) {
      writeIfAllowed(
        path.join(cwd, pointer.file),
        buildThinRuleCard(pointer, projectName, stack),
        { force, dryRun },
        actions
      );
    }
    if (adapter === 'cline') {
      writeIfAllowed(
        path.join(cwd, '.clinerules', 'hooks', 'PreToolUse'),
        buildPortableClineHookScript('hook pre-tool-use --host cline', '{"cancel":false}'),
        { force, dryRun, mode: 0o755 },
        actions
      );
      writeIfAllowed(
        path.join(cwd, '.clinerules', 'hooks', 'TaskStart'),
        buildPortableClineHookScript('hook session-start --host cline', '{"cancel":false}'),
        { force, dryRun, mode: 0o755 },
        actions
      );
    } else if (adapter === 'aider') {
      const aiderCfg = [
        '# Aegis Aider Guardrail Configuration (prevents accidental --no-verify bypass)',
        'read:',
        '  - AGENTS.md',
        'git-commit-verify: true',
        'auto-lint: true',
        'lint-cmd: aegis check --all --no-external',
        '',
      ].join('\n');
      writeIfAllowed(path.join(cwd, '.aider.conf.yml'), aiderCfg, { force, dryRun }, actions);
    } else if (adapter === 'pi') {
      writeIfAllowed(
        path.join(cwd, '.pi', 'extensions', 'aegis.mjs'),
        buildPortableRepoBridgeSource('pi'),
        { force, dryRun },
        actions
      );
    } else if (adapter === 'opencode') {
      writeIfAllowed(
        path.join(cwd, '.opencode', 'plugins', 'aegis.mjs'),
        buildPortableRepoBridgeSource('opencode'),
        { force, dryRun },
        actions
      );
    }
  }
  if (enabledAdapters.length > 0) {
    actions.notes.push(`已生成仓库按需适配器薄指针: ${enabledAdapters.join(', ')}`);
  }
}
