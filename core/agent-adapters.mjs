import { pathToFileURL } from 'node:url';
import { evaluatePreToolHook } from './hook-router.mjs';
import {
  evaluatePulseHook,
  evaluateSessionStartHook,
  evaluateStopHook,
} from './session-memory.mjs';

function isHardSecurityAsk(reason) {
  const s = String(reason || '');
  return (
    s.includes('护栏自保护') ||
    s.includes('高危操作确认') ||
    s.includes('异常 JSON 载荷')
  );
}

function shouldHardBlockVerdict(verdict) {
  if (!verdict || verdict.decision === 'allow') return false;
  if (verdict.decision === 'deny') return true;
  return verdict.decision === 'force_ask' && isHardSecurityAsk(verdict.reason);
}

/**
 * Creates an in-process extension for Pi Agent (@mariozechner/pi-coding-agent).
 */
export function createPiExtension(options = {}) {
  return function aegisPiExtension(pi) {
    let pendingCapsule = '';

    pi.on('session_start', async (event, ctx) => {
      const cwd = options.cwd || ctx?.cwd || event?.cwd || process.cwd();
      const sessionId = String(ctx?.sessionId || event?.sessionId || 'pi-session');
      const res = evaluateSessionStartHook({ conversationId: sessionId, cwd }, options);
      pendingCapsule = res.injectText || '';
    });

    pi.on('before_agent_start', async (event, ctx) => {
      const cwd = options.cwd || ctx?.cwd || event?.cwd || process.cwd();
      const sessionId = String(ctx?.sessionId || event?.sessionId || 'pi-session');
      let injectText = '';
      if (pendingCapsule) {
        injectText = pendingCapsule;
        pendingCapsule = '';
      } else {
        const pulse = evaluatePulseHook(
          {
            conversationId: sessionId,
            cwd,
            lastUserInput: String(event?.prompt || ''),
          },
          options
        );
        injectText = pulse.injectText || '';
      }
      if (!injectText) return undefined;
      return {
        systemPrompt:
          typeof event?.systemPrompt === 'string' && event.systemPrompt
            ? `${event.systemPrompt}\n\n${injectText}`
            : undefined,
        systemPromptAppend: injectText,
      };
    });

    pi.on('tool_call', async (event, ctx) => {
      const name = String(event?.toolName || event?.tool || event?.name || '');
      const input = event?.input || event?.args || {};
      const cwd = options.cwd || ctx?.cwd || process.cwd();
      const verdict = evaluatePreToolHook({ toolCall: { name, args: input }, cwd }, options);
      if (verdict.decision === 'deny') {
        return { block: true, reason: verdict.reason };
      }
      if (verdict.decision === 'force_ask') {
        if (typeof ctx?.ui?.confirm === 'function') {
          const ok = await ctx.ui.confirm('Aegis Guardrail', verdict.reason);
          if (!ok) {
            return { block: true, reason: verdict.reason };
          }
        } else if (isHardSecurityAsk(verdict.reason)) {
          return { block: true, reason: verdict.reason };
        }
      }
      return undefined;
    });

    pi.on('agent_end', async (event, ctx) => {
      const cwd = options.cwd || ctx?.cwd || event?.cwd || process.cwd();
      const sessionId = String(ctx?.sessionId || event?.sessionId || 'pi-session');
      const stopRes = evaluateStopHook(
        {
          conversationId: sessionId,
          cwd,
          terminationReason: 'NO_TOOL_CALL',
        },
        options
      );
      if (stopRes.shouldBlock) {
        ctx?.ui?.notify?.(stopRes.reason, 'warning');
        return { shouldBlock: true, reason: stopRes.reason };
      }
      return undefined;
    });
  };
}

/**
 * Creates a native Cordis plugin for DeepSeek Harness (DSH).
 */
export function createDshPlugin(options = {}) {
  return {
    name: 'aegis-guard',
    apply(ctx) {
      ctx.on('tools/pre-execute', async (exec, next) => {
        const name = String(exec?.toolName || exec?.name || exec?.tool || '');
        const args = exec?.args || exec?.input || exec?.params || {};
        const cwd = options.cwd || exec?.cwd || process.cwd();
        const verdict = evaluatePreToolHook({ toolCall: { name, args }, cwd }, options);
        if (shouldHardBlockVerdict(verdict)) {
          return { kind: 'deny', reason: verdict.reason };
        }
        return typeof next === 'function' ? await next() : { kind: 'allow' };
      });
    },
  };
}

/**
 * Creates an in-process plugin for OpenCode (tool.execute.before & session events).
 */
export function createOpenCodePlugin(options = {}) {
  return async function aegisOpenCodePlugin(ctx = {}) {
    const resolveDir = () => options.cwd || ctx?.directory || ctx?.worktree || process.cwd();
    return {
      'tool.execute.before': async (input, output) => {
        const name = String(input?.tool || input?.name || '');
        const args = output?.args || input?.args || {};
        const verdict = evaluatePreToolHook(
          { toolCall: { name, args }, cwd: resolveDir() },
          options
        );
        if (shouldHardBlockVerdict(verdict)) {
          throw new Error(verdict.reason);
        }
      },
      event: async ({ event } = {}) => {
        const type = String(event?.type || '');
        const sessionId = String(event?.properties?.sessionID || event?.data?.id || 'opencode-session');
        const cwd = resolveDir();
        if (type === 'session.created') {
          evaluateSessionStartHook({ conversationId: sessionId, cwd }, options);
        } else if (type === 'session.compacted') {
          evaluatePulseHook({ conversationId: sessionId, cwd, source: 'compact' }, options);
        } else if (type === 'session.idle') {
          const stopRes = evaluateStopHook(
            { conversationId: sessionId, cwd, terminationReason: 'NO_TOOL_CALL' },
            options
          );
          if (stopRes.shouldBlock && typeof options.onStopViolation === 'function') {
            options.onStopViolation(stopRes);
          }
        }
      },
    };
  };
}

export function buildGlobalBridgeSource(kind, stagedIndexPath) {
  const indexUrl = JSON.stringify(pathToFileURL(stagedIndexPath).href);
  if (kind === 'pi') {
    return `// Managed by Aegis (aegis-guard)\nimport { createPiExtension } from ${indexUrl};\nexport default createPiExtension();\n`;
  }
  if (kind === 'dsh') {
    return `// Managed by Aegis (aegis-guard)\nimport { createDshPlugin } from ${indexUrl};\nconst plugin = createDshPlugin();\nexport const name = plugin.name;\nexport const apply = plugin.apply;\nexport default plugin;\n`;
  }
  if (kind === 'opencode') {
    return `// Managed by Aegis (aegis-guard)\nimport { createOpenCodePlugin } from ${indexUrl};\nexport const AegisOpenCodePlugin = createOpenCodePlugin();\nexport default AegisOpenCodePlugin;\n`;
  }
  throw new Error(`Unsupported global bridge kind: ${kind}`);
}

export function buildPortableRepoBridgeSource(kind) {
  const resolverBlock = [
    "import fs from 'node:fs';",
    "import os from 'node:os';",
    "import path from 'node:path';",
    "import { pathToFileURL } from 'node:url';",
    '',
    'async function loadAegisApi() {',
    '  const candidates = [',
    "    process.env.AEGIS_HOME ? path.join(process.env.AEGIS_HOME, '.aegis', 'index.mjs') : '',",
    "    path.join(os.homedir(), '.aegis', 'index.mjs'),",
    "    path.join(os.homedir(), '.gemini', 'config', 'plugins', 'aegis', 'index.mjs'),",
    '  ].filter(Boolean);',
    '  for (const candidate of candidates) {',
    '    if (fs.existsSync(candidate)) {',
    '      return import(pathToFileURL(candidate).href);',
    '    }',
    '  }',
    '  return null;',
    '}',
  ].join('\n');

  if (kind === 'pi') {
    return `// Managed by Aegis (aegis-guard)\n${resolverBlock}\nexport default async function aegisRepoPiExtension(pi) {\n  const api = await loadAegisApi();\n  if (!api?.createPiExtension) return;\n  return api.createPiExtension()(pi);\n}\n`;
  }
  if (kind === 'opencode') {
    return `// Managed by Aegis (aegis-guard)\n${resolverBlock}\nexport default async function aegisRepoOpenCodePlugin(ctx) {\n  const api = await loadAegisApi();\n  if (!api?.createOpenCodePlugin) return {};\n  return api.createOpenCodePlugin()(ctx);\n}\n`;
  }
  throw new Error(`Unsupported portable repo bridge kind: ${kind}`);
}
