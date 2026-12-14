import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function digest(content, symlink) {
  return createHash('sha256').update(symlink ? 'link\0' : 'file\0').update(content).digest('hex');
}

// The selected root may itself be an alias (e.g. /tmp on macOS). Never follow
// links below it when creating or removing managed files.
export function hasPlainParents(root, file) {
  const relative = path.relative(root, file);
  const parts = relative.split(path.sep);
  if (!relative || path.isAbsolute(relative) || parts[0] === '..') return false;
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = path.join(dir, part);
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) break;
    if (!stat.isDirectory()) return false;
  }
  return true;
}

export function canWriteRegularFile(root, file) {
  if (!hasPlainParents(root, file)) return false;
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  return !stat || (stat.isFile() && stat.nlink === 1);
}

// Verify the caller-supplied destination and retire stale receipts for modified files.
function checkManagedOwnership(homeDir, file, { dryRun, logs, symlink }) {
  const key = encodeURIComponent(path.relative(homeDir, file).split(path.sep).join('/'));
  const record = path.join(homeDir, '.aegis', 'managed', key + '.sha256');
  if (!hasPlainParents(homeDir, file) || !canWriteRegularFile(homeDir, record)) {
    logs.push(`preserved (unsafe path or ownership record): ${file}`);
    return null;
  }
  const receipt = fs.lstatSync(record, { throwIfNoEntry: false });
  const existing = fs.lstatSync(file, { throwIfNoEntry: false });
  const installed = receipt && fs.readFileSync(record, 'utf8').trim();
  if (receipt && !/^[0-9a-f]{64}$/.test(installed)) {
    logs.push(`preserved (invalid ownership record): ${file}`);
    return null;
  }
  if (existing) {
    const matchesType = symlink ? existing.isSymbolicLink() : existing.isFile() && existing.nlink === 1;
    const managed = installed && matchesType &&
      digest(symlink ? fs.readlinkSync(file) : fs.readFileSync(file), symlink) === installed;
    if (!managed) {
      logs.push(`preserved (unmanaged or modified): ${file}`);
      if (receipt && !dryRun) fs.unlinkSync(record);
      return null;
    }
  }
  return { record, receipt, existing, installed };
}

// Keep receipts outside host directories. Only caller-supplied destinations can be
// updated or removed, never paths loaded from a receipt. null requests removal.
export function syncManagedFile(homeDir, file, content, options = {}) {
  const { dryRun = false, logs = [], symlink = false } = options;
  const state = checkManagedOwnership(homeDir, file, { dryRun, logs, symlink });
  if (!state) return false;
  const { record, receipt, existing, installed } = state;
  if (content === null) {
    if (existing) {
      if (!dryRun) fs.unlinkSync(file);
      logs.push(`removed: ${file}`);
    }
    if (receipt && !dryRun) fs.unlinkSync(record);
    return Boolean(existing);
  }

  const nextHash = digest(content, symlink);
  if (existing && installed === nextHash) {
    logs.push(`unchanged: ${file}`);
    return false;
  }
  if (!dryRun) {
    fs.mkdirSync(path.dirname(record), { recursive: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (symlink) {
      if (existing) fs.unlinkSync(file);
      fs.symlinkSync(content, file);
    } else {
      fs.writeFileSync(file, content, { flag: existing ? 'w' : 'wx' });
    }
    fs.writeFileSync(record, nextHash + '\n');
  }
  logs.push(`updated: ${file}`);
  return true;
}
