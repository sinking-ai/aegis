import assert from 'node:assert/strict';
import test from 'node:test';
import { scanContracts } from '../core/contract-check.mjs';

const frontend = { file: 'web/order.ts', type: 'Order' };
const backend = { file: 'api/openapi.json', pointer: '/components/schemas/Order' };
const pair = { frontend, backend };
const ts = `export interface Order {
  /** @unit cent */
  readonly amount: number
  state: 'paid' | 'pending';
  note?: string | null;
  flags: boolean[];
}`;

function api(patch = {}) {
  return JSON.stringify({
    openapi: '3.0.3',
    components: {
      schemas: {
        Amount: { type: 'integer', 'x-unit': 'cent' },
        Order: {
          type: 'object',
          properties: {
            state: { type: 'string', enum: ['pending', 'paid'] },
            amount: { $ref: '#/components/schemas/Amount' },
            flags: { type: 'array', items: { type: 'boolean' } },
            note: { type: 'string', nullable: true },
            ...patch,
          },
          required: ['amount', 'state', 'flags'],
        },
      },
    },
  });
}

function run({ source = ts, schema = api(), checks = [pair], changed = [frontend.file], read } = {}) {
  const diagnostics = [];
  scanContracts({
    contractChecks: checks,
    changedFiles: changed,
    readFile: read || ((file) => file === frontend.file ? source : schema),
    report: (ruleId, message, detail, file, line, severity) =>
      diagnostics.push({ ruleId, message, detail, file, line, severity }),
  });
  return diagnostics;
}

test('contract: local OpenAPI refs, TypeScript members, reordered enums and arrays agree', () => {
  assert.deepEqual(run(), []);
  assert.deepEqual(run({ source: ts.replace('interface Order', 'type Order =') }), []);
  let reads = 0;
  assert.deepEqual(run({ changed: ['unrelated.ts'], read() { reads++; } }), []);
  assert.equal(reads, 0);
});

test('contract: nullable enum must explicitly allow null and unit comments apply to one member', () => {
  const source = ts.replace('/** @unit cent */', '').replace('amount: number', 'amount: number; // @unit cent')
    .replace("'pending';", "'pending' | null;");
  const state = { type: ['string', 'null'], enum: ['pending', 'paid', null] };
  assert.deepEqual(run({ source, schema: api({ state }) }), []);
  state.enum.pop();
  const result = run({ source, schema: api({ state }) });
  assert.deepEqual(result.map((d) => d.ruleId), ['contract.nullable']);
});

test('contract: one-sided, two-sided and configuration changes compare actual shapes', () => {
  const changes = [
    ['note?:', 'note:', 'required', 5],
    ['string | null', 'string', 'nullable', 5],
    ['number', 'string', 'type', 3],
    ['boolean[]', 'string[]', 'type', 6],
    ['pending', 'privateValue', 'enum', 4],
    ['cent', 'privateValue', 'unit', 3],
    ['/** @unit cent */', '', 'unit', 3],
    ['note?: string | null;', '', 'field', null],
  ];
  for (const [from, to, id, line] of changes) {
    const result = run({ source: ts.replace(from, to), changed: [frontend.file, backend.file] });
    assert.deepEqual(result.map((d) => [d.ruleId, d.line, d.severity]), [['contract.' + id, line, 'error']]);
    assert.doesNotMatch(result[0].detail, /:\d+\b/);
    assert.doesNotMatch(JSON.stringify(result), /privateValue|pending|cent|@unit|amount/);
  }
  for (const changed of [[backend.file], ['.guardrails.json']]) {
    const result = run({ changed, schema: api({ extra: { type: 'boolean' } }) });
    assert.deepEqual(result.map((d) => [d.ruleId, d.file]), [['contract.field', backend.file]]);
  }
});

test('contract: Go JSON tags, omitted fields, nullable pointers and explicit units', () => {
  const checks = [{ frontend, backend: { file: 'api/order.go', type: 'OrderDTO' } }];
  const schema = [
    'package api',
    'type OrderDTO struct {',
    '  Total int64 `json:"amount" unit:"cent"`',
    '  State string `json:"state" enum:"pending,paid"`',
    '  Memo *string `json:"memo"`',
    '  Count int `json:"count,omitempty"`',
    '  Internal string `json:"-"`',
    '}',
  ].join('\n');
  const source = `export type Order = {
    /** @unit cent */ amount: number, state: "paid" | "pending",
    memo: string | null, count?: number
  }`;
  assert.deepEqual(run({ source, schema, checks }), []);
  const result = run({
    source, checks, changed: ['api/order.go'],
    schema: schema.replace('cent', 'privateValue').replace(',omitempty', ''),
  });
  assert.deepEqual(result.map((d) => [d.ruleId, d.file, d.line]), [
    ['contract.unit', 'api/order.go', 3],
    ['contract.required', 'api/order.go', 6],
  ]);
  assert.doesNotMatch(JSON.stringify(result), /privateValue/);
});

test('contract: JSON Schema roots, escaped JSON pointers and nested field types', () => {
  const checks = [{ frontend: { file: 'a.json' }, backend: { file: 'b.json', pointer: '#/a~1b~0' } }];
  const leaf = { type: 'object', properties: { value: { type: 'integer' } } };
  const root = { type: 'object', properties: { nested: leaf } };
  const original = JSON.stringify({ 'a/b~': root });
  const inspect = () => run({
    checks, changed: ['a.json'],
    read: (file) => file === 'a.json' ? JSON.stringify(root) : original,
  });
  assert.deepEqual(inspect(), []);
  leaf.properties.value.type = 'number';
  assert.deepEqual(inspect().map((d) => d.ruleId), ['contract.type']);
  leaf.properties = { other: { type: 'integer' } };
  assert.deepEqual(inspect().map((d) => [d.ruleId, d.file]), [
    ['contract.field', 'a.json'], ['contract.field', 'b.json'],
  ]);
});

test('contract: deletion, read failures and unsupported syntax never pass or expose input', () => {
  for (const opts of [{ source: null }, { schema: null }, { read() { throw new Error('privateValue'); } }]) {
    const result = run(opts);
    assert.ok(result.length && result.every((d) => d.ruleId === 'contract.missing'));
    assert.doesNotMatch(JSON.stringify(result), /privateValue/);
  }
  for (const opts of [
    { source: '// interface Order { privateValue: string }' },
    { source: '/* ' + ts.replace('/** @unit cent */', '') },
    { source: ts.replace('number', 'unknown') },
    { source: ts.replace('interface Order', 'interface Order extends Base') },
    { source: ts.replace('interface Order', 'type Order =') + ' & More' },
    { source: ts.replace('interface Order', 'type Order =') + ' extends Other ? A : B' },
    { source: ts.replace('flags:', 'state: string; flags:') },
    { schema: 'privateValue' },
    { schema: '{}' },
    { schema: api({ note: { $ref: '#/components/schemas/Order' } }) },
    { schema: api({ note: { $ref: 'https://example.com/privateValue' } }) },
    { schema: api({ note: { oneOf: [{ type: 'string' }] } }) },
    { schema: api({ note: { type: 'string', enum: [123] } }) },
  ]) {
    const result = run(opts);
    assert.deepEqual(result.map((d) => d.ruleId), ['contract.unsupported']);
    assert.doesNotMatch(JSON.stringify(result), /privateValue|https:|oneOf/);
  }
});

test('contract: invalid configuration rejects unsafe paths and missing selectors before reading', () => {
  let reads = 0;
  for (const checks of [
    null, {}, [null], [{}], [{ frontend, backend: frontend }],
    [{ ...pair, frontend: { file: 'test.ts' } }],
    [{ ...pair, frontend: { file: '../privateValue.ts', type: 'Order' } }],
    [{ ...pair, backend: { file: '/privateValue.json' } }],
    [{ ...pair, backend: { file: 'C:\\privateValue.json' } }],
    [{ ...pair, backend: { file: 'openapi.yaml' } }],
    [{ ...pair, backend: { ...backend, pointer: 'invalid' } }],
  ]) {
    const result = run({ checks, read() { reads++; } });
    assert.deepEqual(result.map((d) => [d.ruleId, d.file]), [['contract.config', '.guardrails.json']]);
    assert.doesNotMatch(JSON.stringify(result), /privateValue/);
  }
  assert.equal(reads, 0);
});
