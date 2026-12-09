// Shadow Mode tests. Run with: npm test
// These only add files under generated/<PROGRAM>/shadow/ and promoted-tests.json, and restore them.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const shadow = require('../harness/shadow');
const core = require('../harness/core');
const { analyze } = require('../harness/analyze');

const root = path.join(__dirname, '..');

test('shadow: synthetic batch is reproducible and stays inside the tested ranges', () => {
  const { spec, cobolSource } = core.loadSample(path.join(root, 'samples', 'INTCALC'));
  const a = shadow.synthesize(spec, analyze(cobolSource), { count: 200, seed: 7 });
  const b = shadow.synthesize(spec, analyze(cobolSource), { count: 200, seed: 7 });
  assert.deepStrictEqual(a, b, 'same seed, same batch');
  assert.notDeepStrictEqual(a, shadow.synthesize(spec, analyze(cobolSource), { count: 200, seed: 8 }));
  assert.strictEqual(a.length, 200);
  assert.strictEqual(a[146].id, 'R-147');
  for (const c of a) {
    assert.match(c.note, /SYNTHETIC/);
    const [bal, rate] = c.input.map(Number);
    assert.ok(bal >= 0 && bal <= 999999999.99 && rate >= 0.000001 && rate <= 0.05, c.input.join(','));
    assert.match(c.input[0], /^\d+\.\d{2}$/);
  }
  assert.ok(a.some((c) => ['100000.00', '99999.99', '100000.01'].includes(c.input[0])), 'probes the 100,000 threshold');
});

test('shadow: exact decimal difference', () => {
  assert.strictEqual(shadow.difference('339.50', '339.51'), '+0.01');
  assert.strictEqual(shadow.difference('0003500.00', '3499.9'), '-0.10');
  assert.strictEqual(shadow.difference('181.74', '-181.74'), '-363.48');
  assert.strictEqual(shadow.difference('abc', '1'), null);
});

async function withServer(fn) {
  const { server } = require('../server/index');
  await new Promise((r) => server.listen(0, r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
}
async function finishedRun(base, sample, mode) {
  const { id } = await (await fetch(`${base}/api/runs`, { method: 'POST', body: JSON.stringify({ sample, mode }) })).json();
  await (await fetch(`${base}/api/runs/${id}/events`)).text();
  return id;
}
async function shadowRun(base, run, count, seed = 2026) {
  const res = await fetch(`${base}/api/shadow`, { method: 'POST', body: JSON.stringify({ run, count, seed }) });
  assert.strictEqual(res.status, 202);
  const { id } = await res.json();
  const text = await (await fetch(`${base}/api/runs/${id}/events`)).text();
  return { id, text, job: await (await fetch(`${base}/api/runs/${id}`)).json() };
}
const cleanup = (sample, promotedBefore) => {
  const file = path.join(root, 'generated', sample, 'promoted-tests.json');
  if (promotedBefore === null) fs.rmSync(file, { force: true });
  else fs.writeFileSync(file, promotedBefore);
};
const snapshot = (sample) => {
  const file = path.join(root, 'generated', sample, 'promoted-tests.json');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
};
const shadowDirs = (sample) => {
  const d = path.join(root, 'generated', sample, 'shadow');
  return fs.existsSync(d) ? new Set(fs.readdirSync(d)) : new Set();
};
const removeNewShadowDirs = (sample, before) => {
  for (const d of shadowDirs(sample)) if (!before.has(d)) fs.rmSync(path.join(root, 'generated', sample, 'shadow', d), { recursive: true, force: true });
};

test('shadow: a wrong translation diverges, a mismatch can be promoted and is replayed', async () => {
  const before = snapshot('INTCALC');
  const dirs = shadowDirs('INTCALC');
  try {
    await withServer(async (base) => {
      const run = await finishedRun(base, 'INTCALC', 'buggy');
      const { id, text, job } = await shadowRun(base, run, 60);
      assert.match(text, /^event: shadow-start$/m);
      assert.strictEqual((text.match(/^event: case$/gm) || []).length, 60 + (before ? JSON.parse(before).cases.length : 0));
      const s = job.result.shadow;
      assert.strictEqual(s.synthetic, true);
      assert.strictEqual(s.requests, 60);
      assert.ok(s.mismatches > 0 && s.matches > 0, JSON.stringify({ m: s.matches, x: s.mismatches }));
      assert.ok(s.agreement < 100);
      const bad = s.rows.find((r) => r.result === 'FAIL' && !r.regression);
      assert.strictEqual(bad.diffs[0].name, 'interest');
      assert.strictEqual(bad.diffs[0].difference, '+0.01', 'HALF_UP vs truncation differs by one cent');

      // Shadow runs are not translations: approve and report refuse them; you cannot shadow a shadow run.
      assert.strictEqual((await fetch(`${base}/api/runs/${id}/approve`, { method: 'POST', body: JSON.stringify({ reviewer: 'x' }) })).status, 400);
      assert.strictEqual((await fetch(`${base}/api/runs/${id}/report`)).status, 400);
      assert.strictEqual((await fetch(`${base}/api/shadow`, { method: 'POST', body: JSON.stringify({ run: id }) })).status, 400);

      // Promote a mismatch: saved in the tests.json case format, never into the sample itself.
      const good = s.rows.find((r) => r.result === 'PASS');
      assert.strictEqual((await fetch(`${base}/api/shadow/${id}/promote`, { method: 'POST', body: JSON.stringify({ request: good.id }) })).status, 400);
      const p = await (await fetch(`${base}/api/shadow/${id}/promote`, { method: 'POST', body: JSON.stringify({ request: bad.id }) })).json();
      assert.match(p.case.id, /^P-\d\d$/);
      assert.deepStrictEqual(p.case.input, bad.input);
      assert.strictEqual(p.file, 'generated/INTCALC/promoted-tests.json');
      const doc = JSON.parse(fs.readFileSync(path.join(root, p.file), 'utf8'));
      assert.deepStrictEqual(Object.keys(doc), ['program', 'inputs', 'outputs', 'cases']);
      const again = await (await fetch(`${base}/api/shadow/${id}/promote`, { method: 'POST', body: JSON.stringify({ request: bad.id }) })).json();
      assert.strictEqual(again.duplicate, true);
      assert.strictEqual(JSON.parse(fs.readFileSync(path.join(root, 'samples', 'INTCALC', 'tests.json'), 'utf8')).cases.length, 10, 'the sample is untouched');

      // The next shadow run replays the promoted case first.
      const next = await shadowRun(base, run, 5);
      const first = next.job.result.shadow.rows[0];
      assert.strictEqual(first.regression, true);
      assert.strictEqual(next.job.result.shadow.regression, doc.cases.length);
    });
  } finally {
    cleanup('INTCALC', before);
    removeNewShadowDirs('INTCALC', dirs);
  }
});

test('shadow: the reference translation agrees on every synthetic request', async () => {
  const dirs = shadowDirs('FEECALC');
  try {
    await withServer(async (base) => {
      const run = await finishedRun(base, 'FEECALC', 'reference');
      const { job } = await shadowRun(base, run, 50, 11);
      const s = job.result.shadow;
      assert.strictEqual(s.matches, s.total, JSON.stringify(s.rows.filter((r) => r.result !== 'PASS').slice(0, 3)));
      assert.strictEqual(s.agreement, 100);
    });
  } finally {
    removeNewShadowDirs('FEECALC', dirs);
  }
});
