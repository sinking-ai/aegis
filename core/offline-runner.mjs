import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const OFFLINE_ENV = Object.freeze({
  DO_NOT_TRACK: '1',
  TRIVY_DISABLE_TELEMETRY: 'true',
  TRIVY_SKIP_VERSION_CHECK: 'true',
  TRIVY_OFFLINE_SCAN: 'true',
  NEXT_TELEMETRY_DISABLED: '1',
  CHECKPOINT_DISABLE: '1',
  GOPROXY: 'off',
});

let cachedMacSandboxSupport = null;
let cachedLinuxUnshareSupport = null;

export function canUseMacSandboxExec() {
  if (cachedMacSandboxSupport !== null) {
    return cachedMacSandboxSupport;
  }
  if (process.platform !== 'darwin' || !fs.existsSync('/usr/bin/sandbox-exec')) {
    cachedMacSandboxSupport = false;
    return false;
  }
  const probe = spawnSync(
    '/usr/bin/sandbox-exec',
    ['-p', '(version 1)(allow default)', '/usr/bin/true'],
    { encoding: 'utf8', timeout: 3000, stdio: 'pipe' }
  );
  cachedMacSandboxSupport = probe.status === 0;
  return cachedMacSandboxSupport;
}

export function canUseLinuxUnshareNet() {
  if (cachedLinuxUnshareSupport !== null) {
    return cachedLinuxUnshareSupport;
  }
  if (process.platform !== 'linux' || !whichSync('unshare')) {
    cachedLinuxUnshareSupport = false;
    return false;
  }
  const probe = spawnSync('unshare', ['-rn', 'true'], {
    encoding: 'utf8',
    timeout: 3000,
    stdio: 'pipe',
  });
  cachedLinuxUnshareSupport = probe.status === 0;
  return cachedLinuxUnshareSupport;
}

export function whichSync(cmd) {
  if (!cmd || typeof cmd !== 'string') return null;
  const isWin = process.platform === 'win32';
  const exts = isWin
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)
    : [''];

  const isExecutable = (filePath) => {
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) return false;
      if (!isWin) {
        fs.accessSync(filePath, fs.constants.X_OK);
      }
      return true;
    } catch {
      return false;
    }
  };

  if (cmd.includes('/') || (isWin && cmd.includes('\\'))) {
    for (const ext of exts) {
      const candidate = ext && !cmd.toLowerCase().endsWith(ext.toLowerCase()) ? cmd + ext : cmd;
      if (isExecutable(candidate)) return candidate;
    }
    return null;
  }

  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, ext && !cmd.toLowerCase().endsWith(ext.toLowerCase()) ? cmd + ext : cmd);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

export function runOfflineSync(cmd, args = [], options = {}) {
  const {
    cwd = process.cwd(),
    timeout = 15000,
    env = {},
    allowMacSandbox = true,
    allowLinuxUnshare = true,
  } = options;

  const mergedEnv = {
    ...process.env,
    ...OFFLINE_ENV,
    ...env,
  };

  let execCmd = cmd;
  let execArgs = args;
  let sandboxed = false;

  if (allowMacSandbox && canUseMacSandboxExec()) {
    const resolved = whichSync(cmd) || cmd;
    execCmd = '/usr/bin/sandbox-exec';
    execArgs = [
      '-p',
      '(version 1)(allow default)(deny network-outbound)',
      resolved,
      ...args,
    ];
    sandboxed = true;
  } else if (allowLinuxUnshare && canUseLinuxUnshareNet()) {
    const resolved = whichSync(cmd) || cmd;
    execCmd = 'unshare';
    execArgs = ['-rn', resolved, ...args];
    sandboxed = true;
  }

  const res = spawnSync(execCmd, execArgs, {
    cwd,
    env: mergedEnv,
    encoding: 'utf8',
    timeout,
    shell: false,
    maxBuffer: 10 * 1024 * 1024,
  });

  return {
    status: res.status ?? (res.error ? 1 : 0),
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    error: res.error ? res.error.message : null,
    sandboxed,
  };
}
