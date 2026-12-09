// Run with: node --test test/
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');
const { verify, canonical } = require('../harness/verify');

const root = path.join(__dirname, '..');

test('canonical number forms compare equal', () => {
  assert.strictEqual(canonical('0003500.00'), canonical('3500.00'));
  assert.strictEqual(canonical('3500.0'), canonical('3500'));
  assert.strictEqual(canonical('12.50-'), canonical('-12.5'));
  assert.strictEqual(canonical('-0.00'), canonical('0'));
  assert.notStrictEqual(canonical('339.50'), canonical('339.51'));
});

for (const p of ['INTCALC', 'FEECALC', 'PAYCALC', 'LOANSCHD']) {
  test(`${p}: reference Java matches COBOL on every case`, () => {
    const r = verify(path.join(root, 'samples', p));
    assert.strictEqual(r.summary.passed, r.summary.total, JSON.stringify(r.cases.filter((c) => c.result !== 'PASS')));
  });
}

test('INTCALC: wrong translation is caught', () => {
  const r = verify(path.join(root, 'samples', 'INTCALC'), path.join(root, 'samples', 'INTCALC', 'buggy', 'Main.java'));
  assert.ok(r.summary.failed >= 1);
  const t07 = r.cases.find((c) => c.id === 'T-07');
  assert.deepStrictEqual([t07.cobol[0], t07.java[0], t07.result], ['339.50', '339.51', 'FAIL']);
});

test('convert: correction loop fixes a wrong translation (mocked Gemini)', () => {
  const r = spawnSync(process.execPath, ['-r', path.join(__dirname, 'mock-gemini.js'), path.join(root, 'harness', 'convert.js'), 'samples/INTCALC', '--fix'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GEMINI_API_KEY: 'test-key' },
  });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /7\/10 passed, 3 failed/);
  assert.match(r.stdout, /10\/10 passed/);
  assert.match(r.stdout, /VERIFIED: INTCALC/);
  fs.rmSync(path.join(root, 'generated'), { recursive: true, force: true });
});

test('LOANSCHD: typical first-attempt translation is caught', () => {
  const r = verify(path.join(root, 'samples', 'LOANSCHD'), path.join(root, 'samples', 'LOANSCHD', 'buggy', 'Main.java'));
  assert.strictEqual(r.summary.passed, 4, JSON.stringify(r.summary));
  const row = (id) => r.cases.find((c) => c.id === id);
  // monthly rate truncated to 5 decimals
  assert.deepStrictEqual([row('T-02').cobol[0], row('T-02').java[0]], ['367.35', '367.62']);
  // discount truncated, not rounded
  assert.deepStrictEqual([row('T-04').cobol[0], row('T-04').java[0]], ['553.87', '553.88']);
  // unsigned BALANCE-DUE drops the sign of an overpayment
  assert.deepStrictEqual([row('T-06').cobol[1], row('T-06').java[1]], ['181.74', '-181.74']);
});

test('LOANSCHD: rule extraction sees COMP-3 fields, the loop and the lost sign', () => {
  const { analyze } = require('../harness/analyze');
  const a = analyze(fs.readFileSync(path.join(root, 'samples', 'LOANSCHD', 'LOANSCHD.cbl'), 'utf8'));
  assert.strictEqual(a.fields.find((f) => f.name === 'WS-MRATE').usage, 'COMP-3');
  assert.ok(a.rules.some((x) => /WS-MRATE is TRUNCATED to 5 decimals/.test(x.action)));
  assert.ok(a.rules.some((x) => /inside loop/.test(x.when) && /WS-M > 12/.test(x.when)));
  assert.ok(a.rules.some((x) => /WS-BAL-DUE is unsigned/.test(x.action)));
});

test('convert: correction loop fixes LOANSCHD (mocked Gemini)', () => {
  const r = spawnSync(process.execPath, ['-r', path.join(__dirname, 'mock-gemini.js'), path.join(root, 'harness', 'convert.js'), 'samples/LOANSCHD', '--fix'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GEMINI_API_KEY: 'test-key', MOCK_SAMPLE: 'LOANSCHD' },
  });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /4\/10 passed, 6 failed/);
  assert.match(r.stdout, /10\/10 passed/);
  assert.match(r.stdout, /VERIFIED: LOANSCHD/);
  fs.rmSync(path.join(root, 'generated'), { recursive: true, force: true });
});
