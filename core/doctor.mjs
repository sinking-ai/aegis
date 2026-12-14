import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canUseMacSandboxExec, OFFLINE_ENV, whichSync } from './offline-runner.mjs';
import { scanSecretsInText } from './secret-guard.mjs';

export { runRepoDoctor } from './repo-doctor.mjs';

const OSS_CLI_LIST = [
  { name: 'node', required: true },
  { name: 'git', required: true },
  { name: 'lefthook', required: false },
  { name: 'ast-grep', required: false },
  { name: 'gitleaks', required: false },
  { name: 'squawk', required: false },
  { name: 'golangci-lint', required: false },
  { name: 'ruff', required: false },
  { name: 'tach', required: false },
  { name: 'jscpd', required: false },
  { name: 'dependency-cruiser', required: false },
];

function checkFileSafeFindings(filePath, findings) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  const seenTypes = new Set();
  for (const sf of scanSecretsInText(content, { relPath: filePath })) {
    if (seenTypes.has(sf.ruleName)) continue;
    seenTypes.add(sf.ruleName);
    findings.push({
      severity: 'HIGH',
      file: filePath,
      message: `检测到 ${sf.ruleName}（${sf.matchPreview}，已自动脱敏），建议迁入系统环境变量或受限凭据文件`,
    });
  }
  if (/(?:npx(?:"|\s)+-y(?:"|\s)+[^"\n]*@latest|"command"\s*:\s*"npx"[^}]*"-y"[^}]*@latest)/i.test(content)) {
    findings.push({
      severity: 'MEDIUM',
      file: filePath,
      message: '检测到浮动拉取 @latest 远程 MCP/CLI 命令，建议锁定精确版本并落地本地目录',
    });
  }
}

export function runDoctor(options = {}) {
  const homeDir = options.homeDir || os.homedir();

  const agyHooksPath = path.join(homeDir, '.gemini', 'config', 'plugins', 'aegis', 'hooks.json');
  const claudeSettingsPath = path.join(homeDir, '.claude', 'settings.json');

  const agentMounts = {
    antigravityPlugin: fs.existsSync(
      path.join(homeDir, '.gemini', 'config', 'plugins', 'aegis', 'plugin.json')
    ),
    antigravityLifecycleHooks:
      fs.existsSync(agyHooksPath) &&
      fs.readFileSync(agyHooksPath, 'utf8').includes('aegis-lifecycle'),
    codexGlobalRules:
      fs.existsSync(path.join(homeDir, '.codex', 'AGENTS.md')) &&
      fs.readFileSync(path.join(homeDir, '.codex', 'AGENTS.md'), 'utf8').includes('aegis'),
    claudeGlobalRules:
      fs.existsSync(path.join(homeDir, '.claude', 'CLAUDE.md')) &&
      fs.readFileSync(path.join(homeDir, '.claude', 'CLAUDE.md'), 'utf8').includes('aegis'),
    claudeAuditorAgent: fs.existsSync(
      path.join(homeDir, '.claude', 'agents', 'code-auditor.md')
    ),
    claudeLifecycleHooks:
      fs.existsSync(claudeSettingsPath) &&
      fs.readFileSync(claudeSettingsPath, 'utf8').includes('hook stop'),
  };

  const securityFindings = [];
  checkFileSafeFindings(path.join(homeDir, '.claude', 'settings.json'), securityFindings);
  checkFileSafeFindings(path.join(homeDir, '.claude', 'settings.local.json'), securityFindings);
  checkFileSafeFindings(path.join(homeDir, '.codex', 'config.toml'), securityFindings);
  checkFileSafeFindings(path.join(homeDir, '.gemini', 'antigravity', 'mcp_config.json'), securityFindings);
  checkFileSafeFindings(path.join(homeDir, '.gemini', 'settings.json'), securityFindings);
  checkFileSafeFindings(path.join(homeDir, '.qwen', 'settings.json'), securityFindings);
  checkFileSafeFindings(path.join(homeDir, '.codebuddy', 'settings.json'), securityFindings);
  checkFileSafeFindings(path.join(homeDir, '.iflow', 'settings.json'), securityFindings);
  checkFileSafeFindings(path.join(homeDir, '.kimi-code', 'config.toml'), securityFindings);
  checkFileSafeFindings(path.join(homeDir, '.config', 'opencode', 'opencode.json'), securityFindings);

  const codexCfg = path.join(homeDir, '.codex', 'config.toml');
  if (fs.existsSync(codexCfg)) {
    const raw = fs.readFileSync(codexCfg, 'utf8');
    if (/^\s*model_reasoning_effort\s*=\s*["']low["']/m.test(raw)) {
      securityFindings.push({
        severity: 'MEDIUM',
        file: codexCfg,
        message: 'Codex 默认推理档位为 model_reasoning_effort = "low"，复杂项目建议升至 "high"',
      });
    }
  }

  const cliTools = OSS_CLI_LIST.map((item) => ({
    name: item.name,
    required: item.required,
    path: whichSync(item.name),
  }));

  const sandboxCheck = {
    platform: process.platform,
    macKernelSandboxReady: canUseMacSandboxExec(),
    forcedOfflineEnvKeys: Object.keys(OFFLINE_ENV),
  };

  let globalLearnedRulesCount = 0;
  const customRegistryPath = path.join(homeDir, '.aegis', 'custom', 'learned-rules.json');
  if (fs.existsSync(customRegistryPath)) {
    try {
      const reg = JSON.parse(fs.readFileSync(customRegistryPath, 'utf8'));
      if (Array.isArray(reg.rules)) globalLearnedRulesCount = reg.rules.length;
    } catch {
      // ignore malformed registry
    }
  }

  const hasFileText = (p, needle) => fs.existsSync(p) && fs.readFileSync(p, 'utf8').includes(needle);
  const ecosystemMounts = {
    geminiCli: {
      detected: fs.existsSync(path.join(homeDir, '.gemini', 'settings.json')),
      mounted: hasFileText(path.join(homeDir, '.gemini', 'settings.json'), 'aegis.mjs'),
    },
    qwenCode: {
      detected: fs.existsSync(path.join(homeDir, '.qwen')),
      mounted: hasFileText(path.join(homeDir, '.qwen', 'settings.json'), 'aegis.mjs'),
    },
    codeBuddy: {
      detected: fs.existsSync(path.join(homeDir, '.codebuddy')),
      mounted: hasFileText(path.join(homeDir, '.codebuddy', 'settings.json'), 'aegis.mjs'),
    },
    iflowCli: {
      detected: fs.existsSync(path.join(homeDir, '.iflow')),
      mounted: hasFileText(path.join(homeDir, '.iflow', 'settings.json'), 'aegis.mjs'),
    },
    kimiCli: {
      detected: fs.existsSync(path.join(homeDir, '.kimi-code')),
      mounted: hasFileText(path.join(homeDir, '.kimi-code', 'config.toml'), 'aegis-hooks-start'),
    },
    piAgent: {
      detected: fs.existsSync(path.join(homeDir, '.pi')),
      mounted: fs.existsSync(path.join(homeDir, '.pi', 'agent', 'extensions', 'aegis.mjs')),
    },
    openCode: {
      detected: fs.existsSync(path.join(homeDir, '.config', 'opencode')),
      mounted: fs.existsSync(path.join(homeDir, '.config', 'opencode', 'plugins', 'aegis.mjs')),
    },
    deepseekHarness: {
      detected: fs.existsSync(path.join(homeDir, '.deepseek-harness')),
      mounted:
        fs.existsSync(path.join(homeDir, '.aegis', 'adapters', 'dsh-aegis.mjs')) ||
        fs.existsSync(path.join(homeDir, '.deepseek-harness', 'plugins', 'aegis.mjs')),
    },
  };

  return {
    homeDir,
    agentMounts,
    ecosystemMounts,
    securityFindings,
    cliTools,
    sandboxCheck,
    globalLearnedRulesCount,
  };
}

export function formatDoctorReport(report) {
  const lines = [];
  lines.push('=== Aegis 本机环境与安全体检报告 ===');
  lines.push('');
  lines.push('1. 三端挂载状态:');
  lines.push(`   - Antigravity 全局插件: ${report.agentMounts.antigravityPlugin ? '已挂载' : '未挂载'}`);
  lines.push(
    `   - Antigravity 防失忆钩子: ${report.agentMounts.antigravityLifecycleHooks ? '已激活 (SessionStart/PreInvocation/Stop)' : '未启用'}`
  );
  lines.push(`   - Codex 全局规则:       ${report.agentMounts.codexGlobalRules ? '已挂载' : '未挂载'}`);
  lines.push(`   - Claude 全局规则:      ${report.agentMounts.claudeGlobalRules ? '已挂载' : '未挂载'}`);
  lines.push(`   - Claude 只读审查官:    ${report.agentMounts.claudeAuditorAgent ? '已安装' : '未安装'}`);
  lines.push(
    `   - Claude 防失忆钩子:    ${report.agentMounts.claudeLifecycleHooks ? '已激活 (SessionStart/UserPromptSubmit/Stop)' : '未启用'}`
  );
  if (report.ecosystemMounts) {
    const ecoPairs = Object.entries(report.ecosystemMounts)
      .filter(([, v]) => v.detected || v.mounted)
      .map(([k, v]) => `${k}=${v.mounted ? '已挂载' : '未挂载(已检测到宿主机)'}`);
    lines.push(`   - 扩展国内外 Agent:     ${ecoPairs.length > 0 ? ecoPairs.join(', ') : '未检测到额外 Agent 安装'}`);
  }
  lines.push('');
  lines.push('2. 开源 CLI 可用性:');
  for (const t of report.cliTools) {
    const status = t.path ? `OK (${t.path})` : t.required ? 'MISSING (必需)' : '未安装 (可选)';
    lines.push(`   - ${t.name.padEnd(18)} ${status}`);
  }
  lines.push('');
  lines.push('3. 物理断网沙盒能力:');
  lines.push(
    `   - macOS sandbox-exec 内核断网: ${
      report.sandboxCheck.macKernelSandboxReady
        ? '可用 (将强制 deny network-outbound)'
        : '当前运行环境已处于外层沙盒或非 macOS，自动继承环境隔离 + 防遥测变量'
    }`
  );
  lines.push('');
  lines.push('4. 配置安全巡检:');
  if (report.securityFindings.length === 0) {
    lines.push('   - 未发现明文密钥、浮动 @latest 远程 MCP 或低推理档风险。');
  } else {
    for (const f of report.securityFindings) {
      lines.push(`   - [${f.severity}] ${f.file}: ${f.message}`);
    }
  }
  lines.push('');
  lines.push(`5. 自进化全局经验库: ${report.globalLearnedRulesCount || 0} 条规则 (${path.join(report.homeDir, '.aegis', 'custom')})`);
  return lines.join('\n');
}
