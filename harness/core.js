// Async, event-emitting version of the harness, for the web server.
// Same behaviour as verify.js / convert.js, but it never blocks the event loop
// and reports progress through emit(type, data) so the UI can stream it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { canonical } = require('./verify');
const { SYSTEM, extractJava, failureFeedback } = require('./convert');
const gemini = require('./gemini');

const IS_WIN = process.platform === 'win32';
const RUN_TIMEOUT_MS = 10000;
const ROOT = path.join(__dirname, '..');

function runProc(cmd, args, { input, timeout = RUN_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true });
    } catch (e) {
      return reject(e);
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeout);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      if (e.code === 'ENOENT') reject(new Error(`'${cmd}' not found on PATH. Is it installed?`));
      else reject(e);
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr, timedOut });
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

function lines(stdout) {
  return (stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

async function compileCobol(src, dir) {
  const exe = path.join(dir, path.basename(src, path.extname(src)) + (IS_WIN ? '.exe' : ''));
  const r = await runProc('cobc', ['-x', '-o', exe, src], { timeout: 60000 });
  return r.status === 0 ? { ok: true, exe } : { ok: false, log: (r.stderr || r.stdout).trim() };
}

async function compileJava(src, dir) {
  const r = await runProc('javac', ['-d', dir, src], { timeout: 60000 });
  return r.status === 0 ? { ok: true, classDir: dir } : { ok: false, log: (r.stderr || r.stdout).trim() };
}

function loadSample(sampleDir) {
  const spec = JSON.parse(fs.readFileSync(path.join(sampleDir, 'tests.json'), 'utf8'));
  const cobolPath = path.join(sampleDir, `${spec.program}.cbl`);
  return { spec, cobolPath, cobolSource: fs.readFileSync(cobolPath, 'utf8') };
}

// Run COBOL and Java on every case. Emits: compile, case, summary.
// Optional, used by Ghost Logic and Shadow Mode only (defaults keep the behaviour above):
//   candidate: 'cobol' runs a second COBOL program (the cleaned copy) in place of the Java,
//   cases: a list in the tests.json case format, in place of the sample's own cases.
async function verifyAsync(sampleDir, javaSrc, emit = () => {}, { candidate = 'java', cases } = {}) {
  const loaded = loadSample(sampleDir);
  const { cobolPath } = loaded;
  const spec = cases ? { ...loaded.spec, cases } : loaded.spec;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `legacylift-${spec.program}-`));
  const cobDir = path.join(work, 'cobol');
  const javDir = path.join(work, 'java');
  fs.mkdirSync(cobDir);
  fs.mkdirSync(javDir);
  try {
    const [cob, jav] = await Promise.all([compileCobol(cobolPath, cobDir), candidate === 'cobol' ? compileCobol(javaSrc, javDir) : compileJava(javaSrc, javDir)]);
    emit('compile', { cobol: cob.ok ? 'ok' : cob.log, java: jav.ok ? 'ok' : jav.log });

    const report = {
      program: spec.program,
      outputs: spec.outputs,
      compile: { cobol: cob.ok ? 'ok' : cob.log, java: jav.ok ? 'ok' : jav.log },
      cases: [],
      summary: { total: spec.cases.length, passed: 0, failed: 0, unverified: 0 },
    };

    for (const tc of spec.cases) {
      const row = { id: tc.id, input: tc.input, note: tc.note || '', cobol: null, java: null, result: 'UNVERIFIED', reason: '' };
      if (!cob.ok || !jav.ok) {
        row.reason = !cob.ok ? 'COBOL did not compile' : 'Java did not compile';
      } else {
        const stdin = tc.input.join('\n') + '\n';
        const [c, j] = await Promise.all([
          runProc(cob.exe, [], { input: stdin }),
          candidate === 'cobol' ? runProc(jav.exe, [], { input: stdin }) : runProc('java', ['-cp', jav.classDir, 'Main'], { input: stdin }),
        ]);
        row.cobol = lines(c.stdout);
        row.java = lines(j.stdout);
        if (c.timedOut || j.timedOut) row.reason = `${c.timedOut ? 'COBOL' : 'Java'} timed out`;
        else if (c.status !== 0) row.reason = `COBOL exited with code ${c.status}`;
        else if (j.status !== 0) row.reason = `Java exited with code ${j.status}: ${(j.stderr || '').trim().split('\n')[0]}`;
        else if (row.cobol.length !== spec.outputs.length) row.reason = `COBOL printed ${row.cobol.length} values, expected ${spec.outputs.length}`;
        if (!row.reason) {
          const diffs = spec.outputs
            .map((name, i) => ({ name, cobol: row.cobol[i], java: row.java[i] }))
            .filter((d) => d.java === undefined || canonical(d.cobol) !== canonical(d.java));
          row.result = diffs.length ? 'FAIL' : 'PASS';
          row.diffs = diffs;
          if (diffs.length) row.reason = diffs.map((d) => `${d.name}: COBOL ${d.cobol} vs Java ${d.java ?? '(missing)'}`).join('; ');
        }
      }
      report.summary[row.result === 'PASS' ? 'passed' : row.result === 'FAIL' ? 'failed' : 'unverified']++;
      report.cases.push(row);
      emit('case', row);
    }
    emit('summary', report.summary);
    return report;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// Gemini conversion + compile check + verification + optional correction loop.
// Emits: stage, ai-request, java, compile-check, attempt, plus verifyAsync events, done.
// cobolSource (optional, Ghost Logic only): send this source to Gemini instead of the sample's
// own file, for example a cleaned copy. Verification still uses the sample's original COBOL as the oracle.
async function convertAsync(sampleDir, { fix = false, fixRounds = 3, compileRetries = 2, generate = gemini.generate, cobolSource: sourceOverride } = {}, emit = () => {}) {
  const { spec, cobolSource: original } = loadSample(sampleDir);
  const cobolSource = sourceOverride || original;
  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const runDir = path.join(ROOT, 'generated', spec.program, runId);
  fs.mkdirSync(runDir, { recursive: true });
  const conversation = [
    {
      role: 'user',
      text: `Translate this COBOL program (${spec.program}) to Java.\nInputs, in order: ${spec.inputs.join(', ')}.\nOutputs, in order: ${spec.outputs.join(', ')}.\n\n\`\`\`cobol\n${cobolSource}\`\`\``,
    },
  ];
  const attempts = [];
  let report = null;
  let javaFile = null;
  const rounds = fix ? fixRounds : 0;

  for (let round = 0; round <= rounds; round++) {
    let compiled = false;
    for (let attempt = 0; attempt <= compileRetries; attempt++) {
      const label = `round${round}-attempt${attempt}`;
      emit('stage', { stage: 'convert', round, attempt });
      const { text, model } = await generate(conversation, { system: SYSTEM });
      const java = extractJava(text);
      conversation.push({ role: 'model', text });
      javaFile = path.join(runDir, label, 'Main.java');
      fs.mkdirSync(path.dirname(javaFile), { recursive: true });
      fs.writeFileSync(javaFile, java);
      emit('java', { round, attempt, model, source: java });

      emit('stage', { stage: 'compile', round, attempt });
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'legacylift-javac-'));
      const c = await compileJava(javaFile, dir);
      fs.rmSync(dir, { recursive: true, force: true });
      const entry = { label, round, attempt, model, compiled: c.ok, compileLog: c.ok ? null : c.log };
      attempts.push(entry);
      emit('compile-check', { round, attempt, ok: c.ok, log: c.ok ? null : c.log });
      if (c.ok) {
        compiled = true;
        break;
      }
      conversation.push({ role: 'user', text: `javac reported these errors. Reply with the complete corrected file in a single \`\`\`java block.\n\n${c.log}` });
    }
    if (!compiled) break;

    emit('stage', { stage: 'verify', round });
    report = await verifyAsync(sampleDir, javaFile, emit);
    attempts[attempts.length - 1].summary = report.summary;
    emit('attempt', attempts[attempts.length - 1]);
    if (report.summary.passed === report.summary.total) break;
    if (round < rounds) {
      emit('stage', { stage: 'correct', round: round + 1 });
      conversation.push({ role: 'user', text: failureFeedback(report) });
    }
  }

  const verified = !!report && report.summary.passed === report.summary.total;
  const result = { program: spec.program, runId, verified, attempts, report, javaSource: javaFile && fs.existsSync(javaFile) ? fs.readFileSync(javaFile, 'utf8') : null };
  fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(result, null, 2));
  if (result.javaSource) {
    const latest = path.join(ROOT, 'generated', spec.program, 'latest');
    fs.mkdirSync(latest, { recursive: true });
    fs.writeFileSync(path.join(latest, 'Main.java'), result.javaSource);
    fs.writeFileSync(path.join(latest, 'run.json'), JSON.stringify(result, null, 2));
  }
  emit('done', { verified, runId, summary: report && report.summary });
  return result;
}

module.exports = { runProc, compileCobol, compileJava, verifyAsync, convertAsync, loadSample, ROOT };
