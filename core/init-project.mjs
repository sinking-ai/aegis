import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TPL_DIR = path.join(ROOT_DIR, 'templates');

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

function writeIfAllowed(targetPath, content, { force, dryRun, mode }, actions) {
  const exists = fs.existsSync(targetPath);
  if (exists && !force) {
    actions.skipped.push(targetPath);
    return;
  }
  if (!dryRun) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content, 'utf8');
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
  echo "[aegis] CI environment requires aegis installed (npm i -g aegis-guard or ./install.sh)" >&2
  exit 1
else
  echo "[aegis] Warning: aegis CLI not found locally; run 'npm i -g aegis-guard' or './install.sh' to enable git guardrails." >&2
  exit 0
fi
`;
}

export function initProject(cwd, options = {}) {
  const { force = false, dryRun = false, scope = 'auto' } = options;
  const actions = { written: [], skipped: [], notes: [], scope: 'fullstack' };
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
  writeIfAllowed(
    path.join(cwd, '.githooks', 'pre-commit'),
    buildPortableHookScript('check --staged'),
    { force, dryRun, mode: 0o755 },
    actions
  );
  writeIfAllowed(
    path.join(cwd, '.githooks', 'commit-msg'),
    buildPortableHookScript('check-commit --file "$1"'),
    { force, dryRun, mode: 0o755 },
    actions
  );

  if (fs.existsSync(path.join(cwd, '.git'))) {
    if (!dryRun) {
      execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd, stdio: 'pipe' });
    }
    actions.notes.push('已设置 Git core.hooksPath = .githooks (pre-commit + commit-msg)');
  } else {
    actions.notes.push('当前目录尚未 git init，已跳过 core.hooksPath 绑定');
  }

  return actions;
}
