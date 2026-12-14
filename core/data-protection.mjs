export function isProtectedDataPath(file, paths) {
  const normalized = file.replace(/\\/g, '/').replace(/^\.\//, '');
  return paths.some((rule) => {
    const entry = rule.replace(/\\/g, '/').replace(/^\.\//, '');
    if (entry.endsWith('/')) {
      return ('/' + normalized + '/').includes('/' + entry);
    }
    return normalized === entry || normalized.endsWith('/' + entry);
  });
}

function losesStructure(before, after) {
  const pending = [[before, after]];
  while (pending.length) {
    const [oldValue, newValue] = pending.pop();
    if (Array.isArray(oldValue)) {
      if (!Array.isArray(newValue) || oldValue.length > newValue.length) return true;
    } else if (oldValue && typeof oldValue === 'object') {
      if (!newValue || typeof newValue !== 'object' || Array.isArray(newValue)) return true;
      for (const key of Object.keys(oldValue)) {
        if (!Object.hasOwn(newValue, key)) return true;
        pending.push([oldValue[key], newValue[key]]);
      }
    }
  }
  return false;
}

// Never include stored values, keys or JSON parser excerpts in a diagnostic.
export function checkDataUpdate(file, before, after) {
  if (after === null) return ['data.removed', '受保护文件已删除、移走或替换成其他文件类型。'];
  if (before === null) return ['data.unreadable', '无法核对已有数据，已停止覆盖。'];
  if (before === after) return null;
  if (before.trim() && !after.trim()) return ['data.emptied', '受保护文件的内容被清空。'];
  if (/\.json$/i.test(file)) {
    try {
      if (losesStructure(JSON.parse(before), JSON.parse(after))) {
        return ['data.json-loss', '受保护 JSON 的已有字段、容器或数组项被移除。'];
      }
    } catch {
      return ['data.invalid-json', '无法解析受保护 JSON 的原内容或新内容，请先核对原文件。'];
    }
  }
  return null;
}
