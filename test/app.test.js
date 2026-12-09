// Analyzer and server tests. Run with: npm test
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { analyze } = require('../harness/analyze');

const root = path.join(__dirname, '..');
const src = (p) => fs.readFileSync(path.join(root, 'samples', p, `${p}.cbl`), 'utf8');

test('analyze INTCALC: fields, rules and line references', () => {
  const a = analyze(src('INTCALC'));
  assert.strictEqual(a.programId, 'INTCALC');
  assert.deepStrictEqual(a.fields.find((f) => f.name === 'WS-RATE'), { level: '01', name: 'WS-RATE', pic: '9V9(6)', line: 11, numeric: true, decimals: 6, edited: false, signed: false, usage: 'DISPLAY' });
  const business = a.rules.filter((r) => r.kind === 'business');
  assert.strictEqual(business.length, 2);
  assert.strictEqual(business[0].when, 'WS-BALANCE > 100000');
  assert.strictEqual(business[1].when, 'NOT (WS-BALANCE > 100000)');
  const lines = src('INTCALC').split('\n');
  assert.match(lines[business[0].lines[0] - 1], /IF WS-BALANCE > 100000/);
  assert.ok(a.rules.some((r) => r.kind === 'precision' && /WS-INTEREST is TRUNCATED to 2 decimals/.test(r.action)));
  assert.deepStrictEqual(a.inputs.map((i) => i.name), ['WS-IN-BALANCE', 'WS-IN-RATE']);
});

test('analyze FEECALC: EVALUATE branches and ROUNDED', () => {
  const a = analyze(src('FEECALC'));
  const whens = a.rules.filter((r) => r.kind === 'business').map((r) => r.when);
  assert.deepStrictEqual(whens, ['WS-AMOUNT < 1000', 'no earlier WHEN matched AND WS-AMOUNT < 50000', 'no earlier WHEN matched', 'no earlier WHEN matched AND WS-FEE > 500']);
  assert.ok(a.rules.some((r) => /WS-FEE is ROUNDED to 2 decimals/.test(r.action)));
});

test('server: wrong translation run streams cases and is caught', async () => {
  const { server } = require('../server/index');
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const samples = await (await fetch(`${base}/api/samples`)).json();
    assert.deepStrictEqual(samples.map((s) => s.id), ['FEECALC', 'INTCALC', 'LOANSCHD', 'PAYCALC']);
    const detail = await (await fetch(`${base}/api/samples/INTCALC`)).json();
    assert.ok(detail.analysis.rules.length >= 2);
    assert.strictEqual((await fetch(`${base}/api/samples/..%2Fetc`)).status, 404);

    const { id } = await (await fetch(`${base}/api/runs`, { method: 'POST', body: JSON.stringify({ sample: 'INTCALC', mode: 'buggy' }) })).json();
    const text = await (await fetch(`${base}/api/runs/${id}/events`)).text();
    assert.strictEqual((text.match(/^event: case$/gm) || []).length, 10);
    assert.match(text, /^event: end$/m);
    const run = await (await fetch(`${base}/api/runs/${id}`)).json();
    assert.deepStrictEqual(run.result.report.summary, { total: 10, passed: 7, failed: 3, unverified: 0 });

    const refused = await fetch(`${base}/api/runs/${id}/approve`, { method: 'POST', body: JSON.stringify({ reviewer: 'Test' }) });
    assert.strictEqual(refused.status, 400, 'a failing translation must not be approvable');
    assert.strictEqual((await fetch(`${base}/api/runs`, { method: 'POST', body: JSON.stringify({ sample: 'FEECALC', mode: 'buggy' }) })).status, 400);
  } finally {
    server.close();
  }
});
