#!/usr/bin/env node
// LegacyLift AI verification harness.
// Compiles a COBOL program (GnuCOBOL) and a Java translation, runs both on the
// same inputs, and compares outputs value by value. The COBOL program is the
// oracle: no expected values are written by hand or by an AI.
//
// Usage: node harness/verify.js <sample-dir> [--java <path/to/Main.java>] [--json <report.json>]

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const IS_WIN = process.platform === 'win32';
const RUN_TIMEOUT_MS = 10000;

function fail(msg) {
  console.error(`error: ${msg}`);
  process.exit(2);
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: RUN_TIMEOUT_MS, ...opts });
  if (r.error) {
    if (r.error.code === 'ENOENT') fail(`'${cmd}' not found on PATH. Is it installed?`);
    if (r.error.code === 'ETIMEDOUT') return { ...r, timedOut: true };
    throw r.error;
  }
  return r;
}

// Turn COBOL and Java numeric output into one canonical form so that
// "0003500.00", "3500.00", "3500.0" and "3500.00-" style values compare correctly.
function canonical(value) {
  let v = String(value).trim().replace(/,/g, '');
  const m = v.match(/^([+-]?)(\d*)(?:\.(\d*))?([+-]?)$/);
  if (!m || (m[2] === '' && (m[3] === undefined || m[3] === ''))) return v; // not a number: compare as text
  const sign = (m[1] || m[4]) === '-' ? '-' : '';
  const intPart = (m[2] || '0').replace(/^0+(?=\d)/, '');
  const frac = (m[3] || '').replace(/0+$/, '');
  const body = frac ? `${intPart}.${frac}` : intPart;
  return body === '0' ? '0' : sign + body;
}

function compileCobol(src, buildDir) {
  const exe = path.join(buildDir, path.basename(src, path.extname(src)) + (IS_WIN ? '.exe' : ''));
  const r = run('cobc', ['-x', '-o', exe, src]);
  if (r.status !== 0) return { ok: false, log: r.stderr || r.stdout };
  return { ok: true, exe };
}

function compileJava(src, buildDir) {
  const r = run('javac', ['-d', buildDir, src]);
  if (r.status !== 0) return { ok: false, log: r.stderr || r.stdout };
  return { ok: true, classDir: buildDir };
}

function lines(stdout) {
  return (stdout || '').split(/\r?\n/).map((s) => s.trim()).filter((s) => s.length > 0);
}

function verify(sampleDir, javaSrc) {
  const spec = JSON.parse(fs.readFileSync(path.join(sampleDir, 'tests.json'), 'utf8'));
  const cobolSrc = path.join(sampleDir, `${spec.program}.cbl`);
  javaSrc = javaSrc || path.join(sampleDir, 'Main.java');
  for (const f of [cobolSrc, javaSrc]) if (!fs.existsSync(f)) fail(`missing ${f}`);

  const buildRoot = fs.mkdtempSync(path.join(require('os').tmpdir(), `legacylift-${spec.program}-`));
  const cobolBuild = path.join(buildRoot, 'cobol');
  const javaBuild = path.join(buildRoot, 'java');
  fs.mkdirSync(cobolBuild);
  fs.mkdirSync(javaBuild);

  const report = {
    program: spec.program,
    cobolSource: cobolSrc,
    javaSource: javaSrc,
    startedAt: new Date().toISOString(),
    compile: {},
    cases: [],
    summary: { total: spec.cases.length, passed: 0, failed: 0, unverified: 0 },
  };

  const cob = compileCobol(cobolSrc, cobolBuild);
  const jav = compileJava(javaSrc, javaBuild);
  report.compile = { cobol: cob.ok ? 'ok' : cob.log, java: jav.ok ? 'ok' : jav.log };

  for (const tc of spec.cases) {
    const stdin = tc.input.join('\n') + '\n';
    const row = { id: tc.id, input: tc.input, note: tc.note || '', cobol: null, java: null, result: 'UNVERIFIED', reason: '' };

    if (!cob.ok || !jav.ok) {
      row.reason = !cob.ok ? 'COBOL did not compile' : 'Java did not compile';
      report.summary.unverified++;
      report.cases.push(row);
      continue;
    }

    const c = run(cob.exe, [], { input: stdin });
    const j = run('java', ['-cp', jav.classDir, 'Main'], { input: stdin });
    row.cobol = lines(c.stdout);
    row.java = lines(j.stdout);

    if (c.timedOut || j.timedOut) {
      row.reason = `${c.timedOut ? 'COBOL' : 'Java'} timed out`;
    } else if (c.status !== 0 || j.status !== 0) {
      row.reason = `${c.status !== 0 ? 'COBOL' : 'Java'} exited with code ${c.status !== 0 ? c.status : j.status}: ${(c.status !== 0 ? c.stderr : j.stderr).trim().split('\n')[0]}`;
    } else if (row.cobol.length !== spec.outputs.length) {
      row.reason = `COBOL printed ${row.cobol.length} values, expected ${spec.outputs.length}`;
    }

    if (row.reason) {
      report.summary.unverified++;
    } else {
      const diffs = spec.outputs
        .map((name, i) => ({ name, cobol: row.cobol[i], java: row.java[i] }))
        .filter((d) => d.java === undefined || canonical(d.cobol) !== canonical(d.java));
      if (diffs.length === 0) {
        row.result = 'PASS';
        report.summary.passed++;
      } else {
        row.result = 'FAIL';
        row.reason = diffs.map((d) => `${d.name}: COBOL ${d.cobol} vs Java ${d.java ?? '(missing)'}`).join('; ');
        report.summary.failed++;
      }
    }
    report.cases.push(row);
  }

  fs.rmSync(buildRoot, { recursive: true, force: true });
  report.finishedAt = new Date().toISOString();
  return report;
}

function printReport(r) {
  console.log(`\n${r.program}: COBOL ${path.basename(r.cobolSource)} vs Java ${r.javaSource}`);
  if (r.compile.cobol !== 'ok') console.log(`COBOL compile failed:\n${r.compile.cobol}`);
  if (r.compile.java !== 'ok') console.log(`Java compile failed:\n${r.compile.java}`);
  for (const c of r.cases) {
    const io = c.cobol ? `cobol=${c.cobol.join('|')}  java=${(c.java || []).join('|')}` : '';
    console.log(`  ${c.result.padEnd(10)} ${c.id}  in=${c.input.join(',')}  ${io}${c.reason ? '  <- ' + c.reason : ''}`);
  }
  const s = r.summary;
  console.log(`\n${s.passed}/${s.total} passed, ${s.failed} failed, ${s.unverified} unverified`);
  console.log('Verified against these test cases only. This is not a proof of equivalence.');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const sampleDir = args[0];
  if (!sampleDir) fail('usage: node harness/verify.js <sample-dir> [--java <Main.java>] [--json <out.json>]');
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const report = verify(sampleDir, opt('--java'));
  printReport(report);
  if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(report, null, 2));
  process.exit(report.summary.failed + report.summary.unverified > 0 ? 1 : 0);
}

module.exports = { verify, canonical, compileJava, printReport };
