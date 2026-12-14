// Compare declared wire shapes only. No source evaluation, filesystem access or remote references.
const CONFIG = '.guardrails.json';
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const scalarKinds = new Set(['string', 'boolean', 'integer', 'number']);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function ensure(ok) {
  if (!ok) throw new Error('Unsupported contract declaration');
}

function pointerParts(pointer) {
  ensure(typeof pointer === 'string');
  if (pointer.startsWith('#')) pointer = decodeURIComponent(pointer.slice(1));
  if (!pointer) return [];
  ensure(pointer.startsWith('/') && !/~(?![01])/.test(pointer));
  return pointer.slice(1).split('/').map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'));
}

function selector(spec) {
  ensure(object(spec));
  const { file, type, pointer = '' } = spec;
  ensure(typeof file === 'string' && !/[\\:\x00-\x1f]/.test(file));
  ensure(!file.split('/').some((part) => !part || part === '.' || part === '..' || part.toLowerCase() === '.git'));
  if (file.endsWith('.json')) {
    ensure(Object.keys(spec).every((key) => key === 'file' || key === 'pointer'));
    return { file, keys: pointerParts(pointer) };
  }
  ensure(/\.(?:tsx?|go)$/.test(file) && typeof type === 'string' && IDENTIFIER.test(type));
  ensure(Object.keys(spec).every((key) => key === 'file' || key === 'type'));
  return { file, type };
}

function addField(fields, name, node) {
  ensure(name && !fields.has(name));
  fields.set(name, { ...node, index: fields.size + 1 });
}

function enumeration(values, kind) {
  ensure(Array.isArray(values) && values.length > 0);
  for (const value of values) {
    if (kind === 'integer') ensure(Number.isSafeInteger(value));
    else if (kind === 'number') ensure(Number.isFinite(value));
    else ensure(typeof value === kind);
  }
  ensure(new Set(values).size === values.length);
  return JSON.stringify([...values].sort());
}

const schemaKeywords = new Set([
  '$schema', '$id', '$defs', 'definitions', 'title', 'description', 'examples', 'example',
  'default', 'deprecated', 'format', 'type', 'nullable', 'enum', 'x-unit', 'properties',
  'required', 'items', 'additionalProperties',
]);

function schemaType(schema) {
  let kind = schema.type;
  let nullable = schema.nullable === undefined ? false : schema.nullable;
  ensure(typeof nullable === 'boolean');
  if (Array.isArray(kind)) {
    ensure(kind.length === 2 && kind.includes('null'));
    kind = kind.find((type) => type !== 'null');
    nullable = true;
  }
  if (kind === undefined && object(schema.properties)) kind = 'object';
  const unit = schema['x-unit'];
  ensure(unit === undefined || (typeof unit === 'string' && unit.trim()));
  if (kind !== 'object') ensure(!('properties' in schema || 'required' in schema || 'additionalProperties' in schema));
  if (kind !== 'array') ensure(!('items' in schema));
  return { kind, nullable, unit };
}

function schemaFields(schema, parseProperty) {
  ensure(object(schema.properties) && !('enum' in schema));
  ensure(schema.additionalProperties === undefined || typeof schema.additionalProperties === 'boolean');
  const required = schema.required === undefined ? [] : schema.required;
  ensure(Array.isArray(required) && required.every((key) => typeof key === 'string' && Object.hasOwn(schema.properties, key)));
  const requiredSet = new Set(required);
  ensure(requiredSet.size === required.length);
  const fields = new Map();
  for (const [key, property] of Object.entries(schema.properties)) {
    addField(fields, key, { ...parseProperty(property), required: requiredSet.has(key) });
  }
  ensure(fields.size);
  return fields;
}

function parseSchema(text, keys) {
  const document = JSON.parse(text);
  function lookup(parts) {
    let value = document;
    for (const part of parts) {
      ensure(value && typeof value === 'object' && Object.hasOwn(value, part));
      value = value[part];
    }
    return value;
  }

  // Bound expansion even for cycles and deeply shared local definitions.
  let visits = 0;
  function parse(schema, depth) {
    ensure(object(schema) && depth < 40 && ++visits <= 10000);
    if (Object.hasOwn(schema, '$ref')) {
      ensure(typeof schema.$ref === 'string' && schema.$ref.startsWith('#'));
      ensure(Object.keys(schema).every((key) => ['$ref', 'description', 'title'].includes(key)));
      return parse(lookup(pointerParts(schema.$ref)), depth + 1);
    }
    ensure(Object.keys(schema).every((key) => schemaKeywords.has(key)));
    const node = schemaType(schema);
    if (node.kind === 'object') {
      node.fields = schemaFields(schema, (property) => parse(property, depth + 1));
    } else if (node.kind === 'array') {
      ensure(!('enum' in schema));
      node.items = parse(schema.items, depth + 1);
    } else {
      ensure(scalarKinds.has(node.kind));
      if ('enum' in schema) {
        ensure(Array.isArray(schema.enum));
        // An enum restricts the declared type, including its null member.
        if (node.nullable) node.nullable = schema.enum.includes(null);
        const values = node.nullable ? schema.enum.filter((value) => value !== null) : schema.enum;
        node.enumeration = enumeration(values, node.kind);
      }
    }
    return node;
  }
  const root = parse(lookup(keys), 0);
  ensure(root.kind === 'object');
  return root;
}

// Keep quoted text and comments out of declaration and member matching.
function tokenize(text) {
  const tokens = [];
  const pattern = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`[^`]*`|[A-Za-z_$][\w$]*|-?\d+(?:\.\d+)?|\n|\S/g;
  let line = 1;
  for (const [value] of text.matchAll(pattern)) {
    if (value.startsWith('/*') || value.startsWith('//')) {
      ensure(!value.startsWith('/*') || value.endsWith('*/'));
      if (value.includes('@unit')) {
        const matches = [...value.matchAll(/@unit\s+([^\s*]+)/g)];
        ensure(matches.length === 1);
        const last = tokens.at(-1);
        const unit = matches[0][1];
        if (value.startsWith('//') && last?.line === line && last.value !== '{') {
          last.trailingUnit = unit;
        } else {
          tokens.push({ unit, line });
        }
      }
    } else if (value !== '\n') {
      ensure(!['"', "'", '`'].includes(value));
      tokens.push({ value, line });
    }
    line += value.split('\n').length - 1;
  }
  return tokens;
}

function literal(value) {
  if (/^'[^'\\]*'$/.test(value)) return value.slice(1, -1);
  ensure(/^(?:"|true$|false$|-?\d)/.test(value));
  return JSON.parse(value);
}

function tsLiterals(parts) {
  ensure(parts.length % 2 === 1 && parts.every((value, i) => i % 2 === 0 || value === '|'));
  const values = parts.filter((_, i) => i % 2 === 0).map(literal);
  const kind = typeof values[0];
  return { kind, enumeration: enumeration(values, kind) };
}

function tsType(parts, depth = 0) {
  ensure(depth < 40);
  const trailingNull = parts.at(-1) === 'null' && parts.at(-2) === '|';
  const leadingNull = parts[0] === 'null' && parts[1] === '|';
  const nullable = trailingNull || leadingNull;
  if (trailingNull) parts = parts.slice(0, -2);
  if (leadingNull) parts = parts.slice(2);
  const node = { nullable };
  if (parts.at(-2) === '[' && parts.at(-1) === ']') {
    node.kind = 'array';
    node.items = tsType(parts.slice(parts[0] === 'readonly' ? 1 : 0, -2), depth + 1);
  } else if (['Array', 'ReadonlyArray'].includes(parts[0]) && parts.at(-1) === '>' && parts[1] === '<') {
    node.kind = 'array';
    node.items = tsType(parts.slice(2, -1), depth + 1);
  } else if (parts.length === 1 && ['string', 'boolean', 'number'].includes(parts[0])) {
    node.kind = parts[0];
  } else {
    Object.assign(node, tsLiterals(parts));
  }
  if (node.kind === 'number') node.kind = 'ts-number';
  return node;
}

function goTags(parts) {
  const tags = new Map();
  if (parts.at(-1)?.startsWith('`')) {
    let raw = parts.pop().slice(1, -1).trim();
    while (raw) {
      const match = /^([\w.-]+):("(?:[^"\\]|\\.)*")(?=\s|$)/.exec(raw);
      ensure(match && !tags.has(match[1]));
      tags.set(match[1], JSON.parse(match[2]));
      raw = raw.slice(match[0].length).trimStart();
    }
  }
  return tags;
}

function goType(parts, required) {
  const pointer = parts[0] === '*';
  if (pointer) parts.shift();
  const slice = parts[0] === '[' && parts[1] === ']';
  if (slice) parts.splice(0, 2);
  ensure(parts.length === 1);
  const [type] = parts;
  let kind;
  if (type === 'bool') kind = 'boolean';
  else if (type === 'string') kind = 'string';
  else if (/^u?int(?:8|16|32|64)?$/.test(type)) kind = 'integer';
  else if (/^float(?:32|64)$/.test(type)) kind = 'number';
  ensure(kind && !(slice && type === 'uint8'));
  const node = slice ? { kind: 'array', items: { kind } } : { kind };
  node.nullable = (required && (pointer || slice)) || (pointer && slice);
  node.required = required;
  return node;
}

function goField(name, parts) {
  const tags = goTags(parts);
  if (tags.get('json') === '-' || /^[a-z_]/.test(name)) return null;
  const [alias, ...options] = (tags.get('json') || '').split(',');
  ensure(options.every((option) => ['omitempty', 'omitzero'].includes(option)));
  const node = goType(parts, options.length === 0);
  if (tags.has('unit')) {
    node.unit = tags.get('unit');
    ensure(node.unit.trim());
  }
  if (tags.has('enum')) {
    ensure(node.kind !== 'array');
    const values = tags.get('enum').split(',').map((value) => value.trim());
    node.enumeration = enumeration(node.kind === 'string' ? values : values.map(literal), node.kind);
  }
  return { name: alias || name, node };
}

function declarationStart(tokens, spec, go) {
  const starts = [];
  for (const [i, token] of tokens.entries()) {
    if ((token.value === 'type' || (!go && token.value === 'interface')) && tokens[i + 1]?.value === spec.type) {
      starts.push(i);
    }
  }
  ensure(starts.length === 1);
  return starts[0];
}

function parseSource(text, spec) {
  const go = spec.file.endsWith('.go');
  const tokens = tokenize(text);
  let i = declarationStart(tokens, spec, go);
  const peek = () => tokens[i]?.value;
  function take(value) {
    if (peek() !== value) return false;
    i++;
    return true;
  }
  function readType() {
    const parts = [];
    while (i < tokens.length && ![';', ',', '}'].includes(peek())) {
      if (parts.length && tokens[i].line > tokens[i - 1].line && peek() !== '|' && parts.at(-1) !== '|') break;
      ensure(peek() && peek() !== '{');
      parts.push(tokens[i++].value);
    }
    ensure(parts.length);
    return parts;
  }
  function readGoMember(fields) {
    const { value, line } = tokens[i++];
    ensure(typeof value === 'string' && IDENTIFIER.test(value) && tokens[i]?.line === line);
    const field = goField(value, readType());
    ensure(!tokens[i]?.trailingUnit && !tokens[i - 1].trailingUnit);
    if (field) addField(fields, field.name, { ...field.node, line });
  }
  function readTsMember(fields) {
    const unit = tokens[i]?.unit;
    if (unit) i++;
    if (peek() === 'readonly' && ![':', '?'].includes(tokens[i + 1]?.value)) i++;
    const { value, line } = tokens[i++];
    const name = IDENTIFIER.test(value) ? value : literal(value);
    ensure(typeof name === 'string');
    const required = !take('?');
    ensure(take(':'));
    const parts = readType();
    const trailing = tokens[i]?.trailingUnit ?? tokens[i - 1].trailingUnit;
    ensure(!unit || !trailing);
    addField(fields, name, { ...tsType(parts), required, unit: unit ?? trailing, line });
  }
  const alias = take('type');
  ensure((alias || take('interface')) && take(spec.type));
  if (alias) ensure(take(go ? 'struct' : '='));
  ensure(take('{'));
  const fields = new Map();
  const readMember = go ? readGoMember : readTsMember;
  while (!take('}')) {
    readMember(fields);
    if (!take(';') && !go) take(',');
  }
  ensure(fields.size && !(alias && ['&', '|', '[', 'extends'].includes(peek())));
  return { kind: 'object', fields };
}

const reasons = {
  field: '仅一侧声明该字段',
  required: '必填性不一致',
  nullable: '是否允许 null 不一致',
  type: '字段类型不一致',
  enum: '枚举取值不一致',
  unit: '单位标注不一致',
};

function compatibleType(left, right) {
  if (left === right) return true;
  // TS has one number type, but two JSON/Go declarations can distinguish integers.
  if (left === 'ts-number') return ['number', 'integer'].includes(right);
  if (right === 'ts-number') return ['number', 'integer'].includes(left);
  return false;
}

function compare(a, b, report, leftPath = [], rightPath = []) {
  const emit = (id) => report(id, a && leftPath, b && rightPath);
  if (!a || !b) return emit('field');
  if (a.required !== b.required) emit('required');
  if (Boolean(a.nullable) !== Boolean(b.nullable)) emit('nullable');
  if (a.unit !== b.unit) emit('unit');
  if (a.enumeration !== b.enumeration) emit('enum');
  if (!compatibleType(a.kind, b.kind)) return emit('type');
  if (a.items) compare(a.items, b.items, report, leftPath, rightPath);
  if (a.fields) {
    for (const name of new Set([...a.fields.keys(), ...b.fields.keys()])) {
      const left = a.fields.get(name);
      const right = b.fields.get(name);
      compare(left, right, report, [...leftPath, left], [...rightPath, right]);
    }
  }
}

export function scanContracts({ contractChecks = [], changedFiles, readFile, report }) {
  const invalid = (message) => report('contract.config', message, message, CONFIG, null, 'error');
  if (!Array.isArray(contractChecks)) return invalid('contractChecks 必须是数组。');
  const changed = new Set(changedFiles);
  for (const [index, pair] of contractChecks.entries()) {
    const label = 'contractChecks[' + index + ']';
    let specs;
    try {
      ensure(object(pair) && Object.keys(pair).every((key) => ['frontend', 'backend'].includes(key)));
      specs = [selector(pair.frontend), selector(pair.backend)];
      ensure(JSON.stringify(specs[0]) !== JSON.stringify(specs[1]));
    } catch {
      invalid(label + ' 需要两个不同的 frontend、backend 声明。请检查相对路径 file、类型名 type 或 JSON 指针 pointer。');
      continue;
    }
    if (!changed.has(CONFIG) && !specs.some((spec) => changed.has(spec.file))) continue;
    const shapes = specs.map((spec) => {
      let text;
      try {
        text = readFile(spec.file);
      } catch {
        text = null;
      }
      if (typeof text !== 'string') {
        const message = label + ' 契约文件缺失或无法读取。';
        report('contract.missing', message, message + ' ' + spec.file, spec.file, null, 'error');
        return null;
      }
      try {
        return spec.keys ? parseSchema(text, spec.keys) : parseSource(text, spec);
      } catch {
        const message = label + ' 找不到指定声明、文件格式有误或包含不支持的契约语法。';
        report('contract.unsupported', message, message + ' ' + spec.file, spec.file, null, 'error');
        return null;
      }
    });
    if (!shapes.every(Boolean)) continue;
    compare(...shapes, (id, a, b) => {
      const useBackend = !a || (b && !changed.has(specs[0].file) && changed.has(specs[1].file));
      const path = useBackend ? b : a;
      const { file } = specs[useBackend ? 1 : 0];
      const position = path.map((field) => '第 ' + field.index + ' 个字段').join('的');
      const message = label + (useBackend ? ' 后端' : ' 前端') +
        (position || '根对象') + reasons[id] + '。';
      const line = path.at(-1)?.line ?? null;
      report('contract.' + id, message, message + ' ' + file, file, line, 'error');
    });
  }
}
