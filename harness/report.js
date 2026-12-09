// Verification report: a self-contained HTML page built from a finished run.
// Every value comes from the run record kept by the server (events, results,
// attempts, approval) and from the analyzer. Nothing is filled in by hand.
// The page is styled to print cleanly, so "Save as PDF" in the browser gives the PDF.

const crypto = require('crypto');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sha = (s) => (s ? crypto.createHash('sha256').update(s).digest('hex') : '');
const ts = (iso) => (iso ? new Date(iso).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC') : '–');

const MODE_TEXT = {
  convert: (r) => ({
    title: 'Live Gemini conversion',
    detail: `Gemini wrote the Java during this run. javac checked it${r.fix ? ', and mismatches were sent back to Gemini for correction (auto-correct on)' : ' (auto-correct off)'}.`,
  }),
  replay: (r) => ({
    title: 'Replay of a saved Gemini translation',
    detail: `The Java was written by Gemini in an earlier run${r.replayOf ? ` (${r.replayOf})` : ''} and saved. In this run both programs were compiled and executed again; the API was not called.`,
  }),
  reference: () => ({ title: 'Hand-written reference translation', detail: 'The Java was written by the team, not by AI. Both programs were compiled and executed in this run.' }),
  buggy: () => ({
    title: 'Deliberately wrong translation (demo)',
    detail: 'The Java was written by the team to contain realistic translation mistakes, to show the verifier catching them. It is not AI output.',
  }),
};

function lastEvent(events, type) {
  for (let i = events.length - 1; i >= 0; i--) if (events[i].type === type) return events[i];
  return null;
}

function buildReport({ job, spec, cobolSource, analysis, env = {}, approvals = [], generatedAt = new Date().toISOString() }) {
  const result = job.result || {};
  const report = result.report;
  if (!report) throw Object.assign(new Error('this run has no verification results to report'), { status: 400 });
  const s = report.summary;
  const ok = s.passed === s.total;
  const javaEv = lastEvent(job.events, 'java');
  const javaSource = javaEv?.data?.source || result.javaSource || '';
  const attempts = result.attempts || [];
  const model = javaEv?.data?.model || attempts[attempts.length - 1]?.model || null;
  const mode = (MODE_TEXT[job.mode] || MODE_TEXT.reference)({ fix: job.fix, replayOf: result.replayOf });
  const t0 = job.events[0]?.at || Date.parse(job.startedAt);
  const durMs = job.finishedAt ? Date.parse(job.finishedAt) - Date.parse(job.startedAt) : null;
  const approval = job.approval || null;
  const approvalState = approval ? 'approved' : ok ? 'pending' : 'blocked';
  const reportId = `LL-${spec.program}-${job.startedAt.replace(/[-:TZ.]/g, '').slice(0, 14)}-${job.id}`;

  // ---- per-test table: one sub-row per output field ----
  const caseRows = report.cases
    .map((c) => {
      const n = Math.max(spec.outputs.length, 1);
      const diffNames = new Set((c.diffs || []).map((d) => d.name));
      const inputs = c.input.map((v, i) => `<span class="k">${esc(spec.inputs[i] || `in${i + 1}`)}</span> ${esc(v)}`).join('<br>');
      return spec.outputs
        .map((name, i) => {
          const exp = c.cobol ? c.cobol[i] : undefined;
          const act = c.java ? c.java[i] : undefined;
          const bad = c.result === 'FAIL' && diffNames.has(name);
          const cell = c.result === 'UNVERIFIED' ? '<td class="mono na">not run</td><td class="mono na">not run</td><td class="m na">–</td>' : `<td class="mono">${esc(exp ?? '(missing)')}</td><td class="mono${bad ? ' bad' : ''}">${esc(act ?? '(missing)')}</td><td class="m ${bad ? 'bad' : 'good'}">${bad ? '✗' : '✓'}</td>`;
          const first = i === 0
            ? `<td rowspan="${n}" class="mono id">${esc(c.id)}</td><td rowspan="${n}" class="mono in">${inputs}</td>`
            : '';
          const last = i === 0
            ? `<td rowspan="${n}"><span class="pill ${c.result}">${c.result}</span></td><td rowspan="${n}" class="note">${esc(c.note)}${c.reason && c.result !== 'PASS' ? `<div class="reason">${esc(c.reason)}</div>` : ''}</td>`
            : '';
          return `<tr class="${c.result}${i === n - 1 ? ' end' : ''}">${first}<td class="mono field">${esc(name)}</td>${cell}${last}</tr>`;
        })
        .join('');
    })
    .join('');

  // ---- correction loop ----
  const attemptRows = attempts
    .map((a, i) => `<tr class="${a.summary ? (a.summary.passed === a.summary.total ? 'PASS' : 'FAIL') : 'FAIL'}"><td>${i + 1}</td><td>${a.round === 0 ? 'First translation' : `Correction round ${a.round}`}</td><td>${(a.attempt || 0) + 1}</td><td class="mono">${esc(a.model || '–')}</td><td>${a.compiled ? 'compiled' : 'javac failed'}</td><td>${a.summary ? `<b>${a.summary.passed}/${a.summary.total}</b> passed` : '–'}</td></tr>${!a.compiled && a.compileLog ? `<tr class="log"><td></td><td colspan="5"><pre>${esc(a.compileLog.split('\n').slice(0, 6).join('\n'))}</pre></td></tr>` : ''}`)
    .join('');

  // ---- event timeline ----
  const timeline = job.events
    .filter((e) => ['stage', 'compile-check', 'compile', 'summary', 'attempt', 'replay', 'done', 'error'].includes(e.type))
    .map((e) => {
      const d = e.data || {};
      const what = {
        stage: () => `Stage <b>${esc(d.stage)}</b>${d.round ? ` · round ${d.round}` : ''}${d.attempt ? ` · attempt ${d.attempt + 1}` : ''}`,
        'compile-check': () => `javac check of the generated Java: ${d.ok ? 'ok' : 'failed'}`,
        compile: () => `Compiled COBOL (${d.cobol === 'ok' ? 'ok' : 'FAILED'}) and Java (${d.java === 'ok' ? 'ok' : 'FAILED'})`,
        summary: () => `Verified ${d.passed}/${d.total} tests (${d.failed} failed, ${d.unverified} unverified)`,
        attempt: () => `Attempt result: ${d.summary ? `${d.summary.passed}/${d.summary.total}` : 'no compile'}`,
        replay: () => `Loaded saved Gemini run ${esc(d.runId)}`,
        done: () => `Run finished, verified = ${d.verified}`,
        error: () => `Error: ${esc(d.message)}`,
      }[e.type]();
      return `<tr><td class="mono">+${((e.at - t0) / 1000).toFixed(2)}s</td><td>${what}</td></tr>`;
    })
    .join('');

  const business = analysis.rules.filter((r) => r.kind === 'business');
  const precision = analysis.rules.filter((r) => r.kind === 'precision');
  const ruleRows = analysis.rules.map((r) => `<tr><td class="mono">${esc(r.id)}</td><td>${r.kind === 'precision' ? 'precision' : 'business rule'}</td><td class="mono">${esc(r.when || '–')}</td><td class="mono">${esc(r.action)}</td><td class="mono">${r.lines[0]}–${r.lines[1]}</td></tr>`).join('');
  const fieldRows = analysis.fields.map((f) => `<tr><td class="mono">${esc(f.name)}</td><td class="mono">${esc(f.pic)}</td><td class="mono">${esc(f.usage)}</td><td>${f.numeric ? f.decimals : '–'}</td><td>${f.signed ? 'yes' : 'no'}</td><td>${f.line}</td></tr>`).join('');
  const truncs = precision.filter((r) => /TRUNCATED/.test(r.action)).length;

  const history = approvals.slice(-5).reverse().map((a) => `<tr><td>${esc(ts(a.at))}</td><td>${esc(a.reviewer)}</td><td>${esc(a.mode)}</td><td>${a.summary ? `${a.summary.passed}/${a.summary.total}` : '–'}</td><td class="mono">${esc(a.runId || '–')}</td></tr>`).join('');

  const mismatches = report.cases.filter((c) => c.result !== 'PASS');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Verification report · ${esc(spec.program)} · ${ok ? 'PASS' : 'FAIL'} ${s.passed}/${s.total}</title>
<style>
:root{--ink:#111214;--dim:#5f6168;--line:#e3e4e8;--soft:#f6f7f9;--green:#0a8a5a;--green-bg:#e8f7f0;--red:#c8372a;--red-bg:#fdeceb;--amber:#a66a00;--amber-bg:#fff5e0;--mono:"JetBrains Mono",Consolas,"SFMono-Regular",Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;background:#eceef1;color:var(--ink);font:14px/1.5 "Inter Tight","Inter","Segoe UI",system-ui,sans-serif}
.toolbar{position:sticky;top:0;z-index:2;display:flex;gap:10px;align-items:center;justify-content:center;padding:10px;background:#000;color:#fff;font-size:13px}
.toolbar button,.toolbar a{font:inherit;font-weight:600;border:0;border-radius:8px;padding:7px 14px;cursor:pointer;text-decoration:none}
.toolbar .primary{background:#fff;color:#000}.toolbar .ghost{background:#1f1f22;color:#fff}
.toolbar span{color:#9a9aa0}
.page{max-width:1000px;margin:24px auto;background:#fff;padding:40px 44px;border-radius:6px;box-shadow:0 4px 30px rgba(0,0,0,.08)}
header.top{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;border-bottom:2px solid var(--ink);padding-bottom:14px}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:16px}
.brand i{width:26px;height:26px;border-radius:7px;background:#000;display:grid;place-items:center}
.brand i:after{content:"";width:9px;height:12px;border-left:3px solid #37e2a0;border-bottom:3px solid #37e2a0;transform:translate(1px,-1px)}
h1{font-size:24px;margin:10px 0 0;letter-spacing:-.02em}
.rid{text-align:right;font-size:12px;color:var(--dim)}.rid b{display:block;font-family:var(--mono);color:var(--ink);font-size:12.5px}
.verdict{display:flex;align-items:center;gap:20px;margin:22px 0;padding:18px 22px;border-radius:10px;border:2px solid}
.verdict.pass{background:var(--green-bg);border-color:var(--green)}.verdict.fail{background:var(--red-bg);border-color:var(--red)}
.verdict .icon{width:52px;height:52px;border-radius:50%;display:grid;place-items:center;font-size:30px;font-weight:700;color:#fff;flex:none}
.verdict.pass .icon{background:var(--green)}.verdict.fail .icon{background:var(--red)}
.verdict h2{margin:0;font-size:24px;letter-spacing:-.02em}.verdict.pass h2{color:var(--green)}.verdict.fail h2{color:var(--red)}
.verdict p{margin:2px 0 0;color:var(--ink)}
.verdict .score{margin-left:auto;text-align:right;font-size:40px;font-weight:700;line-height:1;letter-spacing:-.03em}
.verdict .score small{display:block;font-size:12px;font-weight:500;color:var(--dim);letter-spacing:0;margin-top:4px}
.bar{display:flex;gap:3px;margin:-8px 0 22px}.bar span{flex:1;height:8px;border-radius:2px}
.bar .PASS{background:var(--green)}.bar .FAIL{background:var(--red)}.bar .UNVERIFIED{background:#e0a53a}
.facts{display:grid;grid-template-columns:repeat(3,1fr);gap:0;border:1px solid var(--line);border-radius:8px;overflow:hidden;margin-bottom:8px}
.facts div{padding:10px 14px;border-right:1px solid var(--line);border-bottom:1px solid var(--line)}
.facts div:nth-child(3n){border-right:0}
.facts dt{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--dim);font-weight:600}
.facts dd{margin:2px 0 0;font-size:13.5px;word-break:break-word}
h3{font-size:16px;margin:30px 0 4px;padding-top:4px;letter-spacing:-.01em}
h3 .n{display:inline-block;width:22px;height:22px;border-radius:50%;background:var(--ink);color:#fff;font-size:12px;text-align:center;line-height:22px;margin-right:8px}
.sub{color:var(--dim);font-size:13px;margin:0 0 10px}
table{border-collapse:collapse;width:100%;font-size:12.5px}
th{text-align:left;font-weight:600;font-size:11.5px;color:var(--dim);background:var(--soft);padding:7px 9px;border-bottom:1px solid var(--line)}
td{padding:6px 9px;border-bottom:1px solid var(--line);vertical-align:top}
.mono{font-family:var(--mono);font-size:12px}
td.id{white-space:nowrap}td.in{white-space:nowrap}
.k{color:var(--dim)}
tr.end td,td[rowspan]{border-bottom:1px solid #c9cbd1}
tr.FAIL td{background:var(--red-bg)}tr.UNVERIFIED td{background:var(--amber-bg)}
tr.FAIL td.id{box-shadow:inset 4px 0 0 var(--red)}
td.bad{color:var(--red);font-weight:700}td.m{text-align:center;font-weight:700}td.m.good{color:var(--green)}td.na{color:var(--dim)}
.pill{font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;white-space:nowrap}
.pill.PASS{background:var(--green-bg);color:var(--green)}.pill.FAIL{background:var(--red);color:#fff}.pill.UNVERIFIED{background:var(--amber-bg);color:var(--amber)}
.note{font-size:12px}.reason{color:var(--red);font-size:11.5px;margin-top:3px;font-family:var(--mono)}
tr.log td{background:#fff}tr.log pre{margin:0;font-size:11px;white-space:pre-wrap;color:var(--red)}
.callout{border-left:4px solid var(--amber);background:var(--amber-bg);padding:10px 14px;border-radius:4px;font-size:13px;margin:10px 0}
.callout.red{border-color:var(--red);background:var(--red-bg)}.callout.green{border-color:var(--green);background:var(--green-bg)}
.sig{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:10px}
.sig div{border:1px solid var(--line);border-radius:8px;padding:12px 14px}
.sig dt{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--dim);font-weight:600}.sig dd{margin:3px 0 0;font-size:14px}
pre.src{background:var(--soft);border:1px solid var(--line);border-radius:6px;padding:12px;font:11px/1.45 var(--mono);white-space:pre-wrap;word-break:break-word;margin:6px 0 0}
.two{display:grid;grid-template-columns:1fr 1fr;gap:14px}
footer{margin-top:34px;padding-top:12px;border-top:1px solid var(--line);font-size:11.5px;color:var(--dim);display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
@media print{
  @page{size:A4;margin:14mm 12mm}
  body{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .toolbar{display:none}
  .page{box-shadow:none;margin:0;padding:0;max-width:none;border-radius:0}
  h3{break-after:avoid}
  tr,.verdict,.facts,.sig,.callout{break-inside:avoid}
  .src-section{break-before:page}
  .two{grid-template-columns:1fr}
}
@media (max-width:760px){.page{padding:22px}.facts{grid-template-columns:1fr 1fr}.two,.sig{grid-template-columns:1fr}.verdict{flex-wrap:wrap}}
</style></head>
<body>
<div class="toolbar"><button class="primary" onclick="window.print()">Save as PDF / Print</button><a class="ghost" href="${esc(`/api/runs/${job.id}/report.json`)}" download="legacylift-${esc(spec.program)}-${esc(job.id)}.json">Raw results (JSON)</a><span>In the print dialog choose “Save as PDF”.</span></div>
<main class="page">
<header class="top">
  <div><div class="brand"><i></i>LegacyLift AI</div><h1>Verification report · <span class="mono" style="font-size:22px">${esc(spec.program)}</span></h1></div>
  <div class="rid">Report ID<b>${esc(reportId)}</b>Generated ${esc(ts(generatedAt))}</div>
</header>

<section class="verdict ${ok ? 'pass' : 'fail'}">
  <div class="icon">${ok ? '✓' : '✗'}</div>
  <div><h2>${ok ? 'Behaviour preserved' : 'Behaviour changed'}</h2>
  <p>${ok ? `The Java translation produced exactly the same output as the original COBOL on all ${s.total} test cases.` : `${s.failed + s.unverified} of ${s.total} test cases do not match the original COBOL output.${s.unverified ? ` (${s.failed} mismatched, ${s.unverified} could not run.)` : ''}`}</p></div>
  <div class="score">${s.passed}/${s.total}<small>tests passed</small></div>
</section>
<div class="bar" aria-hidden="true">${report.cases.map((c) => `<span class="${c.result}" title="${esc(c.id)} ${c.result}"></span>`).join('')}</div>

<dl class="facts">
  <div><dt>Program</dt><dd class="mono">${esc(spec.program)}.cbl</dd></div>
  <div><dt>Translation source</dt><dd>${esc(mode.title)}</dd></div>
  <div><dt>Model</dt><dd class="mono">${esc(model || 'none (no AI used)')}</dd></div>
  <div><dt>Run started</dt><dd>${esc(ts(job.startedAt))}</dd></div>
  <div><dt>Run finished</dt><dd>${esc(ts(job.finishedAt))}${durMs != null ? ` · ${(durMs / 1000).toFixed(1)}s` : ''}</dd></div>
  <div><dt>${job.mode === 'convert' ? 'Gemini run ID' : job.mode === 'replay' ? 'Replayed run ID' : 'Server run'}</dt><dd class="mono">${esc(result.runId || result.replayOf || `#${job.id}`)}</dd></div>
  <div><dt>COBOL compiler</dt><dd>${esc(env.cobc || '–')}</dd></div>
  <div><dt>Java</dt><dd>${esc(env.java || '–')}</dd></div>
  <div><dt>Correction rounds</dt><dd>${job.mode === 'convert' || job.mode === 'replay' ? `${Math.max(0, attempts.filter((a) => a.summary).length - 1)} (${attempts.length} Gemini call${attempts.length === 1 ? '' : 's'})` : 'not applicable'}</dd></div>
</dl>
<p class="sub">${esc(mode.detail)}</p>
${job.ghost ? `<div class="callout"><b>Ghost Logic elimination.</b> Gemini translated a cleaned copy of the COBOL: ${esc(job.ghost.approved.join(', '))} ${job.ghost.approved.length === 1 ? 'was' : 'were'} removed after human review${job.ghost.reviewer ? ` by ${esc(job.ghost.reviewer)}` : ''} (cleaned copy ${esc(job.ghost.cleanId)}). The tests below still compare the Java against the <b>original</b> COBOL, including the removed code.</div>` : ''}

<h3><span class="n">1</span>Method</h3>
<p class="sub" style="color:var(--ink)">The original COBOL program was compiled with GnuCOBOL and the Java translation with javac. Both were run on the same ${s.total} inputs and their printed outputs compared field by field after normalising number formatting (leading zeros, sign position, trailing decimal zeros). <b>The COBOL output is the expected result.</b> A test passes only if every output field matches.</p>
<div class="callout">This verifies the ${s.total} listed test cases only. It is strong evidence, not a proof that the two programs are equivalent for every possible input.</div>

<h3><span class="n">2</span>Test results: expected (COBOL) vs actual (Java)</h3>
<p class="sub">${s.passed} passed · ${s.failed} failed · ${s.unverified} unverified. Mismatching values are marked ✗ in red.</p>
<table><thead><tr><th>Test</th><th>Inputs</th><th>Output field</th><th>Expected · COBOL</th><th>Actual · Java</th><th>Match</th><th>Result</th><th>What it checks</th></tr></thead><tbody>${caseRows}</tbody></table>
${mismatches.length ? `<div class="callout red"><b>${mismatches.length} failing test${mismatches.length > 1 ? 's' : ''}:</b><br>${mismatches.map((c) => `<span class="mono">${esc(c.id)}</span> ${esc(c.reason)}`).join('<br>')}</div>` : '<div class="callout green">Every output field of every test matched the COBOL program.</div>'}

${attempts.length ? `<h3><span class="n">3</span>AI correction loop</h3>
<p class="sub">${job.mode === 'replay' ? 'Attempts recorded when the saved Gemini run was first made.' : 'Each Gemini call in this run. When tests failed, the mismatching inputs and expected outputs were sent back to Gemini.'}</p>
<table><thead><tr><th>#</th><th>Step</th><th>Compile try</th><th>Model</th><th>javac</th><th>Tests</th></tr></thead><tbody>${attemptRows}</tbody></table>` : `<h3><span class="n">3</span>AI correction loop</h3><p class="sub">Not used in this run: ${job.mode === 'convert' ? 'no attempt was recorded.' : 'the Java was not generated by AI.'}</p>`}

<h3><span class="n">4</span>Analyzer findings</h3>
<p class="sub">Rule-based static analysis of the COBOL source (no AI). ${analysis.fields.length} data fields, ${business.length} business rule${business.length === 1 ? '' : 's'}, ${precision.length} precision rule${precision.length === 1 ? '' : 's'}, ${analysis.calls.length} external call${analysis.calls.length === 1 ? '' : 's'}.</p>
${truncs ? `<div class="callout">${truncs} calculation${truncs > 1 ? 's' : ''} truncate instead of rounding. A Java translation that rounds will silently change results.</div>` : ''}
${analysis.warnings.map((w) => `<div class="callout">${esc(w)}</div>`).join('')}
<table><thead><tr><th>ID</th><th>Kind</th><th>When</th><th>Action</th><th>COBOL lines</th></tr></thead><tbody>${ruleRows || '<tr><td colspan="5">No conditional calculations found.</td></tr>'}</tbody></table>
<h3 style="font-size:14px;margin-top:18px">Data fields</h3>
<table><thead><tr><th>Field</th><th>PIC</th><th>Usage</th><th>Decimals</th><th>Signed</th><th>Line</th></tr></thead><tbody>${fieldRows}</tbody></table>

<h3><span class="n">5</span>Human review</h3>
${approval
    ? `<div class="callout green"><b>Approved</b> by ${esc(approval.reviewer)} at ${esc(ts(approval.at))}. Recorded in <span class="mono">generated/${esc(spec.program)}/approvals.json</span>.</div>`
    : ok
      ? '<div class="callout"><b>Pending.</b> All tests passed. A reviewer has not approved this run yet.</div>'
      : '<div class="callout red"><b>Blocked.</b> Approval is refused while any test fails. The translation must be corrected and verified again.</div>'}
<dl class="sig"><div><dt>Reviewer</dt><dd>${esc(approval?.reviewer || '—')}</dd></div><div><dt>Decision · time</dt><dd>${approval ? `Approved · ${esc(ts(approval.at))}` : approvalState === 'blocked' ? 'Cannot be approved' : 'Awaiting review'}</dd></div></dl>
${history ? `<p class="sub" style="margin-top:12px">Earlier approvals recorded for ${esc(spec.program)}:</p><table><thead><tr><th>Time</th><th>Reviewer</th><th>Mode</th><th>Tests</th><th>Run</th></tr></thead><tbody>${history}</tbody></table>` : ''}

<h3><span class="n">6</span>Run timeline</h3>
<p class="sub">Server events for this run, relative to its start (${esc(ts(job.startedAt))}).</p>
<table><tbody>${timeline}</tbody></table>

<h3><span class="n">7</span>Integrity</h3>
<table><tbody>
<tr><td>COBOL source SHA-256</td><td class="mono">${sha(cobolSource)}</td></tr>
<tr><td>Java source SHA-256</td><td class="mono">${sha(javaSource)}</td></tr>
<tr><td>Test spec</td><td class="mono">samples/${esc(spec.program)}/tests.json · ${spec.cases.length} cases</td></tr>
</tbody></table>

<section class="src-section">
<h3><span class="n">8</span>Source code</h3>
<div class="two"><div><b class="mono">${esc(spec.program)}.cbl</b><pre class="src">${esc(cobolSource)}</pre></div><div><b class="mono">Main.java</b><pre class="src">${esc(javaSource)}</pre></div></div>
</section>

<footer><span>LegacyLift AI · verification-first COBOL to Java modernisation · Team CognitiveCrew · CODERED'26 (Niveus PS01)</span><span>${esc(reportId)}</span></footer>
</main>
</body></html>`;
}

module.exports = { buildReport };
