import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function digest(content, symlink) {
  return createHash('sha256').update(symlink ? 'link\0' : 'file\0').update(content).digest('hex');
}

// Keep receipts outside host directories. Only caller-supplied destinations can be
// updated or removed, never paths loaded from a receipt. null requests removal.
export function syncManagedFile(homeDir, file, content, options = {}) {
  const { dryRun = false, logs = [], symlink = false } = options;
  const key = encodeURIComponent(path.relative(homeDir, file).split(path.sep).join('/'));
  const record = path.join(homeDir, '.aegis', 'managed', key + '.sha256');
  const receipt = fs.lstatSync(record, { throwIfNoEntry: false });
  const existing = fs.lstatSync(file, { throwIfNoEntry: false });
  if (receipt && (!receipt.isFile() || receipt.nlink !== 1)) {
    logs.push(`preserved (invalid ownership record): ${file}`);
    return false;
  }
  const installed = receipt && fs.readFileSync(record, 'utf8').trim();
  if (existing) {
    const matchesType = symlink ? existing.isSymbolicLink() : existing.isFile() && existing.nlink === 1;
    const managed = installed && matchesType &&
      digest(symlink ? fs.readlinkSync(file) : fs.readFileSync(file), symlink) === installed;
    if (!managed) {
      logs.push(`preserved (unmanaged or modified): ${file}`);
      if (receipt && !dryRun) fs.unlinkSync(record);
      return false;
    }
  }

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
