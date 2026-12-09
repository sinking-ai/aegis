import path from 'node:path';

export const SECRET_RULES = Object.freeze([
  { name: 'OpenAI/Project API Key', regex: /\bsk-proj-[A-Za-z0-9_-]{20,}\b/g, livePrefix: true },
  { name: 'Anthropic API Key', regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g, livePrefix: true },
  { name: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/g, livePrefix: false },
  { name: 'Aliyun AccessKey ID', regex: /\bLTAI[A-Za-z0-9]{12,20}\b/g, livePrefix: false },
  {
    name: 'Private Key Block',
    regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g,
    livePrefix: true,
  },
  {
    name: 'GitHub Personal Access Token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g,
    livePrefix: true,
  },
  {
    name: 'GitHub Fine-Grained Token',
    regex: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g,
    livePrefix: true,
  },
  { name: 'GitLab Personal Access Token', regex: /\bglpat-[A-Za-z0-9_-]{20,}\b/g, livePrefix: true },
  { name: 'Slack Bot/User Token', regex: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g, livePrefix: true },
  { name: 'Stripe Live Secret Key', regex: /\bsk_live_[A-Za-z0-9]{24,}\b/g, livePrefix: true },
  { name: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/g, livePrefix: false },
  {
    name: 'Database / Cache Credential URI',
    regex:
      /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|rediss):\/\/[^:\s'"/@]+:([^@\s'"]{4,})@([^\s'"/]+)/g,
    livePrefix: false,
    isUri: true,
  },
]);

const PLACEHOLDER_REGEX = /(?:EXAMPLE|DUMMY|PLACEHOLDER|YOUR_|MOCK|FAKE|TEST_ONLY|xxxx{4,}|123456)/i;
const SAFE_URI_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', 'host.docker.internal', 'example.com']);
const EXAMPLE_ENV_FILE_REGEX = /(?:^|\/)\.env\.(?:example|sample|template)$/i;
const SUPPRESSION_REGEX = /(?:aegis:allow-secret|gitleaks:allow)/i;
const REASON_REGEX = /(?:reason:|原因:)/i;

function maskToken(token) {
  const s = String(token || '');
  if (s.startsWith('-----BEGIN')) return '-----BEGIN PRIVATE KEY [REDACTED]-----';
  const prefix = s.slice(0, Math.min(4, s.length));
  return `${prefix}****[REDACTED]`;
}

function isLocalUriHost(rawHost) {
  const host = String(rawHost || '').split(':')[0].toLowerCase();
  return SAFE_URI_HOSTS.has(host) || host.endsWith('.local') || host.endsWith('.test');
}

export function redactSecrets(text) {
  let out = String(text || '');
  for (const rule of SECRET_RULES) {
    const rx = new RegExp(rule.regex.source, rule.regex.flags);
    out = out.replace(rx, (full, ...groups) => {
      if (rule.isUri) {
        const password = groups[0];
        const host = groups[1];
        if (isLocalUriHost(host)) return full;
        return full.replace(`:${password}@`, ':****@');
      }
      if (PLACEHOLDER_REGEX.test(full)) return full;
      return maskToken(full);
    });
  }
  return out;
}

export function scanSecretsInText(text, options = {}) {
  const relPath = String(options.relPath || '').replace(/\\/g, '/');
  const isExampleEnv = EXAMPLE_ENV_FILE_REGEX.test(relPath);
  const lines = String(text || '').split('\n');
  const findings = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (!rawLine) continue;

    if (SUPPRESSION_REGEX.test(rawLine) && REASON_REGEX.test(rawLine)) {
      continue;
    }

    for (const rule of SECRET_RULES) {
      const rx = new RegExp(rule.regex.source, rule.regex.flags);
      let m;
      while ((m = rx.exec(rawLine)) !== null) {
        const matchStr = m[0];
        if (PLACEHOLDER_REGEX.test(matchStr)) continue;
        if (rule.isUri) {
          const password = m[1];
          const host = m[2];
          if (isLocalUriHost(host) || PLACEHOLDER_REGEX.test(password)) continue;
        }
        if (isExampleEnv && !rule.livePrefix) continue;
        if (isExampleEnv && rule.livePrefix && PLACEHOLDER_REGEX.test(rawLine)) continue;

        findings.push({
          ruleName: rule.name,
          lineNumber: i + 1,
          redactedLine: redactSecrets(rawLine.trim()).slice(0, 100),
          matchPreview: rule.isUri ? redactSecrets(matchStr) : maskToken(matchStr),
        });
        break;
      }
    }
  }

  return findings;
}
