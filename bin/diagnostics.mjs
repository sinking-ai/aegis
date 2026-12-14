import { redactSecrets } from '../core/secret-guard.mjs';

// Machine-readable output contains locations and safe messages only. Keep
// source excerpts and external scanner logs out of workflow commands and JSON.
function toReport(result, mode) {
  const { ok, diagnostics, range } = result;
  const files = result.checkedFiles || result.changedFiles || [];
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  return {
    version: 1,
    ok,
    mode,
    ...(range && { range }),
    ...(mode === 'repo' ? { checkedFiles: files } : { changedFiles: files.map(redactSecrets) }),
    summary: { files: files.length, errors, warnings: diagnostics.length - errors },
    diagnostics,
  };
}

function escapeCommand(text, property = false) {
  const value = text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  return property ? value.replaceAll(':', '%3A').replaceAll(',', '%2C') : value;
}

function annotation({ severity, file, line, ruleId, message }) {
  const fields = [];
  if (file) fields.push('file=' + escapeCommand(file, true));
  if (file && Number.isInteger(line) && line > 0) fields.push('line=' + line);
  fields.push('title=' + escapeCommand(ruleId, true));
  return `::${severity} ${fields.join(',')}::${escapeCommand(message)}`;
}

function printReport(result, mode, format) {
  const report = toReport(result, mode);
  if (format === 'json') {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  if (format === 'github') {
    for (const item of report.diagnostics) console.log(annotation(item));
    const { files, errors, warnings } = report.summary;
    console.log(`Aegis (${mode}) · ${files} files, ${errors} errors, ${warnings} warnings`);
    return;
  }
  for (const info of result.infos || []) console.log('[INFO] ' + redactSecrets(info));
  let errorIndex = 0;
  let warningIndex = 0;
  for (const d of report.diagnostics) {
    const warning = d.severity === 'warning';
    const detail = warning ? result.warnings?.[warningIndex++] : result.errors?.[errorIndex++];
    const location = d.file && d.line ? `${d.file}:${d.line}` : d.file;
    let message = redactSecrets(detail || d.message);
    if (location) {
      message = message.includes(d.file)
        ? message.replace(d.file, () => location)
        : `${location} ${message}`;
    }
    console.error(`[${warning ? 'WARN' : 'FAIL'}] [${d.ruleId}] ${message}`);
  }
  if (report.ok) {
    const label = mode === 'repo' ? '仓库配置体检' : '门禁检查';
    console.log(`[PASS] aegis ${label}通过 (检查文件数: ${report.summary.files})`);
  }
}

export function runDiagnosticCommand(flags, mode, run) {
  const format = flags.json ? 'json' : (flags.format ?? 'text');
  let invalid;
  if (!['text', 'json', 'github'].includes(format) || (flags.json && flags.format && flags.format !== 'json')) {
    invalid = '请选择一种输出格式，使用 --json 或 --format text|json|github。';
  } else if (mode !== 'repo' && [flags.base !== undefined, flags.staged, flags.all].filter(Boolean).length > 1) {
    invalid = '--base、--staged 和 --all 不能同时使用。';
  } else if (mode === 'base' && (typeof flags.base !== 'string' || !flags.base.trim())) {
    invalid = '--base 需要指定基准分支或提交。';
  }
  const failure = (ruleId, message) => ({
    ok: false, diagnostics: [{ ruleId, severity: 'error', file: null, line: null, message }],
  });
  let result;
  try {
    result = invalid ? failure('cli.arguments', invalid) : run();
  } catch (err) {
    // Native JSON and RegExp error messages can contain fragments of the input.
    if (err instanceof SyntaxError) {
      result = failure('cli.invalid-config', '无法解析配置，请用 aegis doctor --repo 检查 JSON 和正则表达式。');
    } else {
      if (format === 'text') throw err;
      result = failure('cli.check-failed', '无法完成检查，请检查 Git 状态、文件权限及仓库配置。');
    }
  }
  printReport(result, mode, format);
  process.exitCode = invalid ? 2 : result.ok ? 0 : 1;
}
