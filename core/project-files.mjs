import fs from 'node:fs';
import path from 'node:path';
import { gitExec } from './git-utils.mjs';

// A check may target three different versions. Never fill in a missing index
// or commit entry with a newer copy from disk.
export function projectReader(root, revision) {
  const cache = new Map();
  return function readFile(file) {
    if (!file || path.isAbsolute(file) || /(?:^|[\\/])(?:\.\.|\.git)(?:[\\/]|$)/i.test(file)) return null;
    if (cache.has(file)) return cache.get(file);
    let text = null;
    try {
      if (revision !== null) {
        text = gitExec(root, ['show', revision + ':' + file]);
      } else {
        const abs = path.join(root, file);
        const relative = path.relative(fs.realpathSync(root), fs.realpathSync(abs));
        if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) return null;
        if (fs.lstatSync(abs).isFile()) text = fs.readFileSync(abs, 'utf8');
      }
    } catch {
      // Missing, unreadable, or too large for the Git buffer.
      return null;
    }
    cache.set(file, text);
    return text;
  };
}
// Read the unchanged comparison corpus once. Only files with an unstaged
// edit need a separate Git read for an index check.
export function addComparisonFiles(root, staged, files, isSource, readFile, infos) {
  const dirty = new Set(staged ? gitExec(root, ['diff', '--name-only', '--no-renames', '-z']).split('\0') : []);
  const working = projectReader(root, null);
  let budget = 8 * 1024 * 1024;
  for (const file of gitExec(root, ['ls-files', '--cached', '-z']).split('\0')) {
    if (!isSource(file) || files.has(file)) continue;
    const stat = fs.lstatSync(path.join(root, file), { throwIfNoEntry: false });
    if (!dirty.has(file) && !stat?.isFile()) continue;
    if (!dirty.has(file) && stat.size > budget) {
      infos.push('未改动源码超过 8 MiB，重复检查只比较已加载的参考文件。');
      break;
    }
    const content = dirty.has(file) ? readFile(file) : working(file);
    if (content === null || content.includes('\0')) continue;
    budget -= Buffer.byteLength(content);
    files.set(file, { content, addedLines: new Set() });
  }
}
