const TEST_DIR = /(?:^|\/)(?:__tests__|tests?|specs?)\//i;
const ARTIFACT = /(?:^|\/)(?:__fixtures__|__mocks__|fixtures?|node_modules|vendor|build|dist|coverage|out|generated|__generated__|\.next|\.nuxt|venv|\.venv)\//i;

export function isQualitySource(file) {
  const name = file.replaceAll('\\', '/');
  return /\.(?:[cm]?[jt]sx?|go|py)$/i.test(name) &&
    !ARTIFACT.test(name) && !TEST_DIR.test(name) &&
    !isTestSource(file) && !/_test\.go$|\.(?:min|d|generated|gen|pb)\.[^/.]+$/i.test(name);
}

const REGEX_AFTER = new Set(['=', '(', '[', '{', '=>', 'return', '!', ',', ':', ';', '&&', '||', '?']);
const WORD = /[\w$\u0080-\uffff]+|=>|!=|==|&&|\|\||\?\?|\?\.|:=|./y;

function literalEnd(text, pos, language, regex) {
  const c = text[pos];
  const delimiter = language === 'py' && text.startsWith(c.repeat(3), pos) ? c.repeat(3) : c;
  const raw = language === 'go' && c === '`';
  const multiline = delimiter.length === 3 || c === '`';
  let inClass = false;
  for (let i = pos + delimiter.length; i < text.length; i++) {
    if (text[i] === '\n' && !multiline) return i;
    if (text[i] === '\\' && !raw) { i++; continue; }
    if (!inClass && text.startsWith(delimiter, i)) return i + delimiter.length;
    if (regex && '[]'.includes(text[i])) inClass = text[i] === '[';
  }
  return text.length;
}

function tokenEnd(text, pos, language, previous) {
  const c = text[pos];
  const regex = language === 'js' && c === '/' && (!previous || REGEX_AFTER.has(previous));
  if (regex || ['"', "'", '`'].includes(c)) return literalEnd(text, pos, language, regex);
  WORD.lastIndex = pos;
  return pos + WORD.exec(text)[0].length;
}

// Keep line numbers and paired delimiters. Literal values remain single opaque
// tokens for clone comparison, never source text in a diagnostic.
function tokenize(content, language) {
  const text = content.replace(/\r\n?/g, '\n');
  const tokens = [];
  const rows = [];
  const reasons = new Set();
  const stack = [];
  let line = 1;
  let lineStart = 0;
  function append(value, start) {
    const i = tokens.length;
    if (rows.at(-1)?.line !== line) rows.push({ line, start: i, indent: start - lineStart });
    rows.at(-1).end = i + 1;
    tokens.push({ value, line });
    if (['(', '[', '{'].includes(value)) stack.push(i);
    if ([')', ']', '}'].includes(value) && stack.length) {
      const open = stack.pop();
      tokens[open].pair = i;
      tokens[i].pair = open;
    }
  }
  for (let pos = 0; pos < text.length;) {
    const start = pos;
    const comment = language === 'py' ? text[pos] === '#' : text.startsWith('//', pos);
    const block = language !== 'py' && text.startsWith('/*', pos);
    if (comment || block) {
      const end = text.indexOf(block ? '*/' : '\n', pos + 1);
      pos = end < 0 ? text.length : end + (block ? 2 : 0);
      if (/(?:reason|原因)\s*[:：]\s*[^\s*/]/i.test(text.slice(start, pos))) reasons.add(line);
    } else if (/\s/.test(text[pos])) {
      pos++;
    } else {
      pos = tokenEnd(text, pos, language, tokens.at(-1)?.value);
      append(text.slice(start, pos), start);
    }
    for (let n = start; n < pos; n++) {
      if (text[n] === '\n') { line++; lineStart = n + 1; }
    }
  }
  return { tokens, rows, reasons, language };
}

function catchHandler(tokens, i) {
  const value = (index) => tokens[index]?.value;
  let body = i + 1;
  if (['.', '?.'].includes(value(i - 1))) {
    const end = tokens[body]?.pair;
    if (value(body) !== '(' || !end) return;
    body++;
    if (value(body) === 'async') body++;
    if (value(body) === 'function') {
      body++;
      if (value(body) !== '(') body++;
      body = tokens[body]?.pair + 1;
    } else {
      body = value(body) === '(' ? tokens[body].pair + 1 : body + 1;
      if (value(body) !== '=>') return;
      body++;
      if (value(body) !== '{') return { start: body, end, expression: true };
    }
  } else {
    if (i && value(i - 1) !== '}') return;
    if (value(body) === '(') body = tokens[body].pair + 1;
  }
  if (value(body) === '{' && tokens[body].pair) return { start: body + 1, end: tokens[body].pair };
}

function successObject(tokens, start, end, truth) {
  if (tokens[start]?.value !== '{' || tokens[start].pair !== end - 1) return false;
  for (let i = start + 1; i < end - 1; i++) {
    if (/^(?:ok|success|['"](?:ok|success)['"])$/.test(tokens[i].value) &&
        tokens[i + 1].value === ':' && tokens[i + 2]?.value === truth &&
        [',', '}'].includes(tokens[i + 3]?.value)) return true;
    if (tokens[i].pair > i) i = tokens[i].pair;
  }
  return false;
}

function isExplicitSuccess(tokens, start, end, language) {
  while (tokens[start]?.value === '(' && tokens[start].pair === end - 1) {
    start++;
    end--;
  }
  const truth = language === 'py' ? 'True' : 'true';
  if (end === start + 1 && tokens[start].value === truth) return true;
  const prefix = tokens.slice(start, Math.min(end, start + 8)).map((t) => t.value).join('');
  if (/^(?:res|response|ctx)\.(?:status|sendStatus)\(2\d\d\)/.test(prefix)) return true;
  if (language === 'go') {
    return /^(?:nil|(?:true|nil),nil)$|^\w+\.WriteHeader\((?:http\.StatusOK|2\d\d)\)/.test(prefix);
  }
  if (/^(?:res|response|Response)\.json\(/.test(prefix) && tokens[start + 3].pair === end - 1) {
    return successObject(tokens, start + 4, end - 1, truth);
  }
  return successObject(tokens, start, end, truth);
}

function isNoOp(tokens, start, end, language) {
  if (start === end) return true;
  if (end - start > 3 || language === 'go') return false; // A bare Go return can propagate a named error.
  const statement = tokens.slice(start, end).map(t => t.value).join(' ');
  return /^(?:return|pass|(?:return )?(?:undefined|void 0))$/.test(statement);
}

function lastStatement(tokens, start, end) {
  let last = start;
  for (let i = start; i < end; i++) {
    if (tokens[i].value === ';') last = i + 1;
    // Also accept a new return statement after a call without a semicolon.
    const prev = tokens[i - 1];
    if (tokens[i].value === 'return' && i > start && tokens[i].line > prev.line &&
        prev.value === ')' && !CONTROLS.has(tokens[prev.pair - 1]?.value)) last = i;
    if (tokens[i].pair > i) i = tokens[i].pair;
  }
  return last;
}

// Only classify unconditional exits. A retry, a fallback value or a guarded
// success (e.g. idempotent operations) needs application-specific context.
function classifyHandler({ tokens, language }, { start, end, expression }) {
  while (end > start && tokens[end - 1].value === ';') end--;
  if (isNoOp(tokens, start, end, language)) return 'error.swallowed';
  const last = lastStatement(tokens, start, end);
  const result = tokens[last]?.value === 'return' ? last + 1 : last;
  if (!expression && result === last && tokens[result + 1]?.value !== '.') return;
  if (isExplicitSuccess(tokens, result, end, language)) return 'error.false-success';
}

function pythonHandlers({ tokens, rows }, check) {
  for (let n = 0; n < rows.length; n++) {
    const row = rows[n];
    if (tokens[row.start].value !== 'except') continue;
    let colon = row.start + 1;
    while (colon < row.end && tokens[colon].value !== ':') colon++;
    if (colon === row.end) continue;
    let end = row.end;
    for (let j = n + 1; j < rows.length && rows[j].indent > row.indent; j++) end = rows[j].end;
    if (end > colon + 1) check(row.start, { start: colon + 1, end, close: end - 1 });
  }
}

function scanHandlers(source, severity, report) {
  const { file, tokens, language, reasons, addedLines, deletedAfter } = source;
  function check(first, handler) {
    if (!handler) return;
    const rule = classifyHandler(source, handler);
    if (!rule) return;
    let changed;
    for (let i = first; i <= (handler.close ?? handler.end); i++) {
      const line = tokens[i].line;
      if (addedLines.has(line)) { changed = line; break; }
    }
    const close = tokens[handler.close ?? handler.end].line;
    for (let line = tokens[first].line; line <= close; line++) {
      if (reasons.has(line)) return;
      if (line < close && deletedAfter?.has(line)) changed ??= tokens[first].line;
    }
    if (!changed) return;
    const message = rule === 'error.swallowed'
      ? '异常分支没有处理错误，请传播错误、明确恢复或说明忽略原因。'
      : '异常分支直接返回成功，请确认失败能传递给调用方。';
    report(rule, message, file + ' ' + message, file, changed, severity);
  }
  if (language === 'py') return pythonHandlers(source, check);
  for (let i = 0; i < tokens.length; i++) {
    if (language === 'js' && tokens[i].value === 'catch') check(i, catchHandler(tokens, i));
    if (language === 'go' && tokens[i].value === '!=' && /err$/i.test(tokens[i - 1]?.value) &&
        ['if', ';'].includes(tokens[i - 2]?.value) && tokens[i + 1]?.value === 'nil' &&
        tokens[i + 2]?.value === '{' && tokens[i + 2].pair) {
      check(i - 2, { start: i + 3, end: tokens[i + 2].pair });
    }
  }
}

// Count decisions inside each function separately. This is a review hint, not
// type-aware AST analysis. A changed non-branch line does not wake up old debt.
const DECISIONS = new Set(['if', 'for', 'while', 'case', 'catch', '&&', '||', '??', '?']);
const PY_DECISIONS = new Set(['if', 'elif', 'for', 'while', 'except', 'and', 'or', 'case']);
const CONTROLS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with']);

function startsFunction(tokens, i, language) {
  if (tokens[i].value !== '{' || !tokens[i].pair) return false;
  if (tokens[i - 1]?.value === '=>') return true;
  // Methods, typed function declarations and Go functions with a return type.
  let j = i - 1;
  while (j >= 0 && i - j <= 24 && /^[\w$.[\]<>|&*:,]+$/.test(tokens[j].value)) j--;
  if (tokens[j]?.value !== ')' || tokens[j].pair == null) return false;
  if (language === 'go' && tokens[tokens[j].pair - 1]?.value === ')') j = tokens[j].pair - 1;
  const name = tokens[j].pair - 1;
  if (language === 'go') return tokens[name]?.value === 'func' || tokens[name - 1]?.value === 'func';
  return !CONTROLS.has(tokens[name]?.value) && /^[\w$\u0080-\uffff]+$/.test(tokens[name]?.value || '');
}

function scanComplexity({ file, language, tokens, rows, addedLines }, max, severity, report) {
  const stack = [];
  function count(token) {
    const fn = stack.at(-1);
    if (!fn) return;
    fn.score++;
    if (!fn.line && addedLines.has(token.line)) fn.line = token.line;
  }
  function finish() {
    const { score, line } = stack.pop();
    if (line && score > max) {
      const message = '函数估算复杂度为 ' + score + '，超过上限 ' + max + '，请检查分支或拆分函数。';
      report('quality.complexity', message, file + ' ' + message, file, line, severity);
    }
  }
  if (language === 'py') {
    for (const { indent, start, end } of rows) {
      while (stack.length && stack.at(-1).indent >= indent) finish();
      const keyword = tokens[start].value === 'async' ? start + 1 : start;
      if (tokens[keyword]?.value === 'def') stack.push({ score: 1, indent });
      for (let i = start; i < end; i++) if (PY_DECISIONS.has(tokens[i].value)) count(tokens[i]);
    }
    while (stack.length) finish();
    return;
  }
  for (let i = 0; i < tokens.length; i++) {
    const { value, pair } = tokens[i];
    if (stack.at(-1)?.end === i) finish();
    if (startsFunction(tokens, i, language)) stack.push({ score: 1, end: pair });
    if (DECISIONS.has(value) && !['.', '?.'].includes(tokens[i - 1]?.value)) count(tokens[i]);
  }
}

// Store one integer per tokenized code line. Literals and identifiers remain
// significant. A renamed function can still match by its body.
function collectCodeLines({ language, rows, tokens, file, addedLines }, ids) {
  const lines = [];
  for (const { line, start, end } of rows) {
    if (['import', 'from', 'package'].includes(tokens[start].value)) continue;
    const values = tokens.slice(start, end).map((t) => t.value);
    if (!values.some((v) => /[\w$\u0080-\uffff]/.test(v))) continue;
    if (values.at(-1) === ';') values.pop();
    const key = language + JSON.stringify(values);
    if (!ids.has(key)) ids.set(key, ids.size + 1);
    lines.push({ id: ids.get(key), line, added: addedLines.has(line) });
  }
  return { file, lines };
}

function matchLength(first, other, min) {
  const { lines, start, file } = first;
  const limit = file === other.file ? Math.abs(start - other.start) : lines.length;
  if (limit < min) return 0;
  let size = 0;
  while (size < limit && lines[start + size] &&
         lines[start + size].id === other.lines[other.start + size]?.id) size++;
  return size;
}

// Rolling windows of distinct lines. The caller verifies the token sequences
// before reporting so a hash collision cannot produce a diagnostic.
function* windows(lines, min, factor, changed) {
  let hash = 0;
  let lastDifferent = -1;
  let lastAdded = -1;
  for (let i = 0; i < lines.length; i++) {
    const start = i - min + 1;
    if (i && lines[i].id !== lines[i - 1].id) lastDifferent = i;
    if (lines[i].added) lastAdded = i;
    if (start > 0) hash -= Math.imul(lines[start - 1].id, factor);
    hash = (Math.imul(hash, 31) + lines[i].id) | 0;
    if (start < 0 || changed !== (lastAdded >= start) || (min > 1 && lastDifferent <= start)) continue;
    yield { hash, start };
  }
}

function scanDuplicates(sources, min, severity, report) {
  // The caller only includes files with at least min rows. Even a huge
  // configuration value must never cost more work than the input size.
  if (!sources.length) return;
  const seen = new Map();
  let factor = 1;
  for (let n = 1; n < min; n++) factor = Math.imul(factor, 31);
  // Index unchanged blocks first to attribute a finding to the new copy.
  for (const changed of [false, true]) {
    for (const { file, lines } of sources) {
      let reportedEnd = -1;
      for (const { hash, start } of windows(lines, min, factor, changed)) {
        const previous = seen.get(hash);
        const block = { file, start, lines };
        if (!previous) seen.set(hash, block);
        if (!changed || !previous || start <= reportedEnd) continue;
        const size = matchLength(block, previous, min);
        if (size < min) continue;
        const line = lines.slice(start, start + min).find((row) => row.added).line;
        const ref = previous.file + ':' + previous.lines[previous.start].line;
        const message = size + ' 行代码与 ' + ref + ' 重复，请检查能否复用。';
        report('quality.duplicate', message, file + ' ' + message, file, line, severity);
        reportedEnd = start + size - 1;
      }
    }
  }
}

function analyzeFile(file, input) {
  const language = file.endsWith('.go') ? 'go' : file.endsWith('.py') ? 'py' : 'js';
  return { ...tokenize(input.content, language), file, addedLines: input.addedLines, deletedAfter: input.deletedAfter };
}

export function scanCodeQuality({ files, config = {}, report }) {
  const { errorHandling = 'error', maxComplexity = 15, minDuplicateLines = 10, severity = 'warning' } = config;
  const duplicates = severity !== 'off' && Number.isInteger(minDuplicateLines) && minDuplicateLines > 0;
  const ids = new Map();
  const sources = [];
  for (const [file, input] of files) {
    if (!isQualitySource(file)) continue;
    const changed = input.addedLines.size || input.deletedAfter?.size;
    if (!changed && !duplicates) continue;
    const source = analyzeFile(file, input);
    if (changed && errorHandling !== 'off') scanHandlers(source, errorHandling, report);
    if (input.addedLines.size && severity !== 'off' && maxComplexity > 0) {
      scanComplexity(source, maxComplexity, severity, report);
    }
    if (duplicates && source.rows.length >= minDuplicateLines) sources.push(collectCodeLines(source, ids));
  }
  scanDuplicates(sources, minDuplicateLines, severity, report);
}

export function isTestSource(file) {
  const name = file.replaceAll('\\', '/');
  if (ARTIFACT.test(name) || /\.(?:min|d|generated|gen)\.[^/.]+$/i.test(name)) return false;
  if (name.endsWith('.py')) return /(?:^|\/)test_[^/]+\.py$|_test\.py$/.test(name);
  return /\.[cm]?[jt]sx?$/i.test(name) &&
    (TEST_DIR.test(name) || /(?:^|[/.])(?:test|spec)(?:[-_][^/]*)?\.[^/.]+$/i.test(name));
}

function sameLiteral(a, b, python = false) {
  if (a !== b) return false;
  if (/^\d+$|^["']/.test(a)) return true;
  return python ? ['True', 'False', 'None'].includes(a) : ['true', 'false', 'null'].includes(a);
}

// Exact, complete statements only. An unknown call can perform a real test
// (including an integration check that throws on failure).
function trivialAssertion(values, python) {
  if (python) {
    if (values.length === 2) return values[0] === 'assert' && values[1] === 'True';
    return values.length === 4 && values[0] === 'assert' && values[2] === '==' && sameLiteral(values[1], values[3], true);
  }
  if (values[0] === 'return') values.shift();
  if (values[0] === 'require' && /^['"](?:node:)?assert(?:\/strict)?['"]$/.test(values[2])) {
    values.splice(0, 4, 'assert');
  }
  return trivialJsAssertion(values);
}

function trivialJsAssertion(values) {
  if (values[0] === 'expect') {
    return values.length === 9 && ['toBe', 'toEqual', 'toStrictEqual'].includes(values[5]) &&
      sameLiteral(values[2], values[7]);
  }
  if (values[0] !== 'assert') return false;
  if (values.length === 6 && values[2] === 'ok') return values[4] === 'true';
  if (values.length === 4 && values[1] === '(') return values[2] === 'true';
  return values.length === 8 && ['equal', 'strictEqual'].includes(values[2]) && sameLiteral(values[4], values[6]);
}

function testBody(tokens, start, end, python = false) {
  let found = false;
  for (let i = start; i <= end; i++) {
    if (i < end && tokens[i].value !== ';') continue;
    const statement = tokens.slice(start, i).map(t => t.value);
    start = i + 1;
    if (!statement.length) continue;
    if (!found && i >= end - 1 && ['return', 'pass'].includes(statement.join(' '))) return 'test.empty';
    if (!trivialAssertion(statement, python)) return;
    found = true;
  }
  return found ? 'test.trivial' : 'test.empty';
}

function callbackBody(tokens, start, end) {
  if (tokens[start]?.value === 'async') start++;
  const fn = tokens[start]?.value === 'function';
  if (fn) {
    start++;
    if (tokens[start]?.value !== '(') start++;
  }
  start = tokens[start]?.value === '(' ? tokens[start].pair + 1 : start + 1;
  if (!fn && tokens[start++]?.value !== '=>') return;
  if (tokens[start]?.value === '{' && tokens[start].pair === end - 1) {
    return testBody(tokens, start + 1, end - 1);
  }
  if (start < end) return testBody(tokens, start, end);
}

function registeredTest(tokens, start, end) {
  if (tokens[end - 1]?.value === ',') end--;
  if (/^['"`]/.test(tokens[start]?.value)) {
    start++;
    if (start < end && tokens[start++].value !== ',') return;
  }
  if (tokens[start]?.value === '{') {
    const close = tokens[start].pair;
    if (!close || tokens.slice(start, close).some(t => /^['"]?(skip|todo)['"]?$/.test(t.value))) return;
    start = close + 1;
    if (start < end && tokens[start++].value !== ',') return;
  }
  if (start === end) return 'test.empty';
  return callbackBody(tokens, start, end);
}

function skippedSuite(tokens, i) {
  return ['test', 'it', 'describe', 'suite'].includes(tokens[i].value) &&
    tokens[i + 1]?.value === '.' && ['skip', 'todo'].includes(tokens[i + 2]?.value) &&
    tokens[i + 3]?.value === '(';
}

function scanJsTests(tokens, check) {
  for (let i = 0; i < tokens.length; i++) {
    if (['.', '?.', 'function'].includes(tokens[i - 1]?.value)) continue;
    const name = tokens[i].value;
    if (skippedSuite(tokens, i)) {
      i = tokens[i + 3].pair ?? i;
      continue;
    }
    const direct = name === 'require' && /^['"]node:test['"]$/.test(tokens[i + 2]?.value);
    if (!direct && name !== 'test' && name !== 'it') continue;
    const open = direct ? i + 4 : i + 1;
    const end = tokens[open]?.pair;
    if (tokens[open]?.value !== '(' || !end || tokens[end + 1]?.value === '{') continue;
    check(i, end, registeredTest(tokens, open + 1, end));
  }
}

function scanPythonTests({ tokens, rows }, check) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const def = tokens[row.start].value === 'async' ? row.start + 1 : row.start;
    if (tokens[def]?.value !== 'def' || !tokens[def + 1]?.value.startsWith('test_')) continue;
    const prev = rows[i - 1];
    if (prev && tokens[prev.start].value === '@') continue;
    const colon = tokens[def + 2]?.pair + 1;
    if (tokens[colon]?.value !== ':') continue;
    let end = row.end;
    for (let j = i + 1; j < rows.length && rows[j].indent > row.indent; j++) end = rows[j].end;
    check(row.start, end - 1, testBody(tokens, colon + 1, end, true));
  }
}

export function scanTestQuality({ file, content, addedLines = null, deletedAfter, explicit = false, report }) {
  if (!isTestSource(file) && !(explicit && /\.(?:[cm]?[jt]sx?|py)$/.test(file))) return;
  const python = file.endsWith('.py');
  const source = tokenize(content, python ? 'py' : 'js');
  function check(first, last, rule) {
    if (!rule) return;
    const start = source.tokens[first].line;
    const end = source.tokens[last].line;
    let line = start;
    if (addedLines) {
      while (line <= end && !addedLines.has(line) && !(line < end && deletedAfter?.has(line))) line++;
      if (line > end) return;
    }
    const message = rule === 'test.empty'
      ? '测试缺少执行逻辑，请补充有效用例或显式标记跳过。'
      : '测试只包含恒真断言，请检查被测代码的实际结果。';
    report(rule, message, file + ' ' + message, file, line, 'error');
  }
  if (python) scanPythonTests(source, check);
  else scanJsTests(source.tokens, check);
}
