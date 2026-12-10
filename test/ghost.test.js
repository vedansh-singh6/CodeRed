// Ghost Logic Eliminator tests. Run with: npm test
// These only add files under generated/ACCTFEE/ and remove the ones they made.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ghost = require('../harness/ghost');
const core = require('../harness/core');

const root = path.join(__dirname, '..');
const ACCT = path.join(root, 'samples', 'ghost', 'ACCTFEE');
const load = (dir) => core.loadSample(dir);

test('ghost: ACCTFEE findings, evidence and dependencies', async () => {
  const { spec, cobolPath, cobolSource } = load(ACCT);
  const coverage = await ghost.traceCoverage(cobolPath, spec.cases, core.runProc);
  assert.ok(coverage.available, `coverage: ${coverage.error}`);
  const r = ghost.scan(cobolSource, { coverage });
  assert.deepStrictEqual(r.summary, { total: 6, unreachableParagraphs: 2, unusedVariables: 3, obsoleteLogic: 1 });
  const by = (name, kind) => r.findings.find((f) => f.name === name && (!kind || f.kind === kind));
  assert.strictEqual(by('OLD-FEE-CALC').kind, 'unreachable-paragraph');
  assert.strictEqual(by('OLD-FEE-CALC').confidence, 'high');
  assert.deepStrictEqual(by('OLD-FEE-CAP').dependsOn, [by('OLD-FEE-CALC').id], 'removing the callee alone would leave a dangling PERFORM');
  assert.deepStrictEqual(by('WS-PAPER-STMT', 'unused-variable').dependsOn, [by('WS-PAPER-STMT', 'dead-branch').id], 'the switch is only used by the dead branch');
  assert.strictEqual(r.findings.find((f) => f.kind === 'dead-branch').confidence, 'medium');
  assert.deepStrictEqual(by('WS-Y2K-FLAG').dependsOn, []);
  assert.deepStrictEqual(by('WS-OLD-RATE').dependsOn, [by('OLD-FEE-CALC').id]);
  for (const f of r.findings) {
    assert.ok(f.evidence.length >= 2, `${f.id} has evidence`);
    assert.ok(f.lines[0] > 0 && f.lines[1] >= f.lines[0]);
  }
  // Live code is never reported: the performed paragraphs and used fields are absent.
  for (const live of ['MAIN-PARA', 'CALC-MAINT-FEE', 'CALC-TXN-FEE', 'WS-FREE-TXN', 'WS-OUT', 'WS-BAL']) assert.ok(!by(live), `${live} must not be reported`);
});

test('ghost: the four existing samples have no false findings', async () => {
  for (const p of ['INTCALC', 'FEECALC', 'PAYCALC', 'LOANSCHD']) {
    const { spec, cobolPath, cobolSource } = load(path.join(root, 'samples', p));
    const coverage = await ghost.traceCoverage(cobolPath, spec.cases, core.runProc);
    assert.strictEqual(ghost.scan(cobolSource, { coverage }).summary.total, 0, p);
  }
});

test('ghost: elimination needs explicit approval and respects dependencies', () => {
  const { cobolSource } = load(ACCT);
  const { findings } = ghost.scan(cobolSource);
  const id = (name) => findings.find((f) => f.name === name).id;
  assert.throws(() => ghost.eliminate(cobolSource, findings, []), /approve at least one/);
  assert.throws(() => ghost.eliminate(cobolSource, findings, [id('WS-OLD-RATE')]), /still used by/);
  assert.throws(() => ghost.eliminate(cobolSource, findings, [id('OLD-FEE-CAP')]), /still used by/);
  const one = ghost.eliminate(cobolSource, findings, [id('WS-Y2K-FLAG')]);
  assert.doesNotMatch(one.cleanedSource, /01 WS-Y2K-FLAG/);
  assert.match(one.cleanedSource, /OLD-FEE-CALC\./, 'unapproved findings are kept');
});

test('ghost: eliminate and verify via the server preserves behaviour', async () => {
  const { server } = require('../server/index');
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cleanDir = null;
  try {
    const list = await (await fetch(`${base}/api/ghost`)).json();
    assert.deepStrictEqual(list.map((s) => s.id), ['ACCTFEE']);
    assert.strictEqual(list[0].ghostDemo, true);
    // The main list is unchanged, and ACCTFEE works with the existing routes.
    assert.ok(!(await (await fetch(`${base}/api/samples`)).json()).some((s) => s.id === 'ACCTFEE'));
    assert.strictEqual((await (await fetch(`${base}/api/samples/ACCTFEE`)).json()).spec.program, 'ACCTFEE');

    const scan = await (await fetch(`${base}/api/ghost/ACCTFEE`)).json();
    assert.strictEqual(scan.summary.total, 6);
    const bad = await fetch(`${base}/api/ghost/ACCTFEE/eliminate`, { method: 'POST', body: JSON.stringify({ approve: [] }) });
    assert.strictEqual(bad.status, 400);

    const all = scan.findings.map((f) => f.id);
    const { id, clean } = await (await fetch(`${base}/api/ghost/ACCTFEE/eliminate`, { method: 'POST', body: JSON.stringify({ approve: all, reviewer: 'Ghost Test' }) })).json();
    cleanDir = path.join(root, 'generated', 'ACCTFEE', 'ghost', clean);
    const text = await (await fetch(`${base}/api/runs/${id}/events`)).text();
    assert.strictEqual((text.match(/^event: case$/gm) || []).length, 10);
    assert.match(text, /^event: ghost-verified$/m);
    const run = await (await fetch(`${base}/api/runs/${id}`)).json();
    assert.strictEqual(run.result.ghost.preserved, true);
    assert.deepStrictEqual(run.result.comparison.summary, { total: 10, passed: 10, failed: 0, unverified: 0 });
    const cleaned = fs.readFileSync(path.join(cleanDir, 'ACCTFEE.cbl'), 'utf8');
    assert.doesNotMatch(cleaned, /^ {7}OLD-FEE-CALC\.|^ {7}01 WS-Y2K-FLAG|^ +IF WS-PAPER-STMT/m);
    assert.match(cleaned, /^ {7}CALC-TXN-FEE\./m);
    // A ghost run is not a translation: the existing approve and report routes refuse it.
    assert.strictEqual((await fetch(`${base}/api/runs/${id}/approve`, { method: 'POST', body: JSON.stringify({ reviewer: 'x' }) })).status, 400);
    assert.strictEqual((await fetch(`${base}/api/runs/${id}/report`)).status, 400);
    // Modernizing needs a successful elimination first.
    assert.strictEqual((await fetch(`${base}/api/ghost/ACCTFEE/modernize`, { method: 'POST', body: JSON.stringify({ clean: 'nope' }) })).status, 400);
    // The existing Hand-written Java mode works on ACCTFEE.
    const ref = await (await fetch(`${base}/api/runs`, { method: 'POST', body: JSON.stringify({ sample: 'ACCTFEE', mode: 'reference' }) })).json();
    await (await fetch(`${base}/api/runs/${ref.id}/events`)).text();
    assert.deepStrictEqual((await (await fetch(`${base}/api/runs/${ref.id}`)).json()).result.report.summary, { total: 10, passed: 10, failed: 0, unverified: 0 });
  } finally {
    server.close();
    if (cleanDir) fs.rmSync(cleanDir, { recursive: true, force: true });
  }
});

test('ghost: a harmful elimination is caught by the verifier', async () => {
  // Removing a live line (the PERFORM of the transaction fee) must show up as changed behaviour.
  const { cobolSource } = load(ACCT);
  const broken = cobolSource.replace(/^\s+PERFORM CALC-TXN-FEE\r?\n/m, '');
  assert.notStrictEqual(broken, cobolSource);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacylift-ghost-test-'));
  try {
    const file = path.join(dir, 'ACCTFEE.cbl');
    fs.writeFileSync(file, broken);
    const r = await core.verifyAsync(ACCT, file, () => {}, { candidate: 'cobol' });
    assert.ok(r.summary.failed > 0, JSON.stringify(r.summary));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ghost: Gemini gets the cleaned COBOL, the Java is verified against the original (mocked Gemini)', async () => {
  const { cobolSource } = load(ACCT);
  const { findings } = ghost.scan(cobolSource);
  const { cleanedSource } = ghost.eliminate(cobolSource, findings, findings.map((f) => f.id));
  const javaRef = fs.readFileSync(path.join(ACCT, 'Main.java'), 'utf8');
  const prompts = [];
  const generate = async (conversation) => {
    prompts.push(conversation[0].text);
    return { text: '```java\n' + javaRef + '```', model: 'mock' };
  };
  const gen = path.join(root, 'generated', 'ACCTFEE');
  const latest = path.join(gen, 'latest');
  const before = fs.existsSync(latest) ? Object.fromEntries(fs.readdirSync(latest).map((f) => [f, fs.readFileSync(path.join(latest, f))])) : null;
  let result;
  try {
    result = await core.convertAsync(ACCT, { cobolSource: cleanedSource, generate });
    assert.strictEqual(result.verified, true);
    assert.deepStrictEqual(result.report.summary, { total: 10, passed: 10, failed: 0, unverified: 0 });
    assert.doesNotMatch(prompts[0], /^ {7}OLD-FEE-CALC\./m);
    assert.match(prompts[0], /Ghost Logic: removed/);
  } finally {
    if (result) fs.rmSync(path.join(gen, result.runId), { recursive: true, force: true });
    fs.rmSync(latest, { recursive: true, force: true });
    if (before) {
      fs.mkdirSync(latest, { recursive: true });
      for (const [f, b] of Object.entries(before)) fs.writeFileSync(path.join(latest, f), b);
    }
  }
});
