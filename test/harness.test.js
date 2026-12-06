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

for (const p of ['INTCALC', 'FEECALC', 'PAYCALC']) {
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
