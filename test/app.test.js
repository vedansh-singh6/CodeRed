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

    // The verification report is built from the same run record.
    const rep = await fetch(`${base}/api/runs/${id}/report`);
    assert.strictEqual(rep.status, 200);
    const html = await rep.text();
    assert.match(html, /Behaviour changed/);
    assert.match(html, /7\/10/);
    assert.strictEqual((html.match(/<span class="pill FAIL">/g) || []).length, 3);
    assert.match(html, /Deliberately wrong translation/);
    assert.match(html, /Blocked\./, 'a failing run is shown as not approvable');
    assert.match(html, /R-\d\d/, 'analyzer rules are included');
    const raw = await (await fetch(`${base}/api/runs/${id}/report.json`)).json();
    assert.deepStrictEqual(raw.result.report.summary, run.result.report.summary);
    assert.ok(raw.javaSource.includes('class Main'));
  } finally {
    server.close();
  }
});

test('server: reference run report shows a pass and the approval', async () => {
  const { server } = require('../server/index');
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const approvals = path.join(root, 'generated', 'FEECALC', 'approvals.json');
  const before = fs.existsSync(approvals) ? fs.readFileSync(approvals, 'utf8') : null;
  try {
    const { id } = await (await fetch(`${base}/api/runs`, { method: 'POST', body: JSON.stringify({ sample: 'FEECALC', mode: 'reference' }) })).json();
    const early = await fetch(`${base}/api/runs/${id}/report`);
    if (early.status !== 200) assert.strictEqual(early.status, 400, 'no report before the run finishes');
    await (await fetch(`${base}/api/runs/${id}/events`)).text();
    let html = await (await fetch(`${base}/api/runs/${id}/report`)).text();
    assert.match(html, /Behaviour preserved/);
    assert.match(html, /10\/10/);
    assert.match(html, /Pending\./);
    assert.match(html, /none \(no AI used\)/);
    const ok = await fetch(`${base}/api/runs/${id}/approve`, { method: 'POST', body: JSON.stringify({ reviewer: 'Report Test' }) });
    assert.strictEqual(ok.status, 200);
    html = await (await fetch(`${base}/api/runs/${id}/report`)).text();
    assert.match(html, /Approved<\/b> by Report Test/);
  } finally {
    server.close();
    if (before === null) fs.rmSync(approvals, { force: true });
    else fs.writeFileSync(approvals, before);
  }
});
