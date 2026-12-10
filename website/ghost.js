// Ghost Logic card for the workspace. Uses the helpers and state from app.js
// ($, esc, api, state, renderCode, setMsg, startRun). Off until the user clicks Scan.
'use strict';

(() => {
  const g = { scan: null, decisions: {}, es: null, job: null, clean: null };
  const KIND = { 'unreachable-paragraph': 'unreachable paragraph', 'unused-variable': 'unused variable', 'dead-branch': 'obsolete logic' };
  const body = () => $('ghost-body');

  function idle() {
    if (g.es) { g.es.close(); g.es = null; }
    Object.assign(g, { scan: null, decisions: {}, job: null, clean: null });
    if (!state.sample) return;
    body().innerHTML = `<div class="g-actions"><button class="btn-ghost sm" id="btn-ghost-scan">Scan ${esc(state.sample.program)} for ghost logic</button>
      <span class="g-hint">${state.sample.ghostDemo ? 'This demo program has legacy code planted on purpose.' : 'Optional step. The normal run buttons above do not use it.'}</span></div>
      <div class="run-msg" id="ghost-msg" role="status"></div>`;
    $('btn-ghost-scan').addEventListener('click', scan);
  }

  async function scan() {
    $('btn-ghost-scan').disabled = true;
    setMsg('ghost-msg', 'Analyzing the COBOL and running an instrumented build on every test case…');
    try {
      g.scan = await api(`/api/ghost/${encodeURIComponent(state.sample.id)}`);
    } catch (e) {
      setMsg('ghost-msg', e.message, 'err');
      $('btn-ghost-scan').disabled = false;
      return;
    }
    g.decisions = {};
    render();
  }

  function highlight(lines) {
    const all = $('cobol-code').querySelectorAll('.ln');
    document.querySelectorAll('.rule').forEach((x) => x.classList.remove('on'));
    all.forEach((ln, i) => ln.classList.toggle('hl', i + 1 >= lines[0] && i + 1 <= lines[1]));
    $('cobol-code').closest('.pane').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    all[lines[0] - 1]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function problems() {
    const approved = Object.keys(g.decisions).filter((k) => g.decisions[k] === 'approve');
    const out = [];
    for (const id of approved) {
      const f = g.scan.findings.find((x) => x.id === id);
      const missing = f.dependsOn.filter((d) => g.decisions[d] !== 'approve');
      if (missing.length) out.push(`${f.id} (${f.name}) is still used by ${missing.join(', ')}. Approve ${missing.join(', ')} too, or reject ${f.id}.`);
    }
    return { approved, out };
  }

  function render() {
    const s = g.scan;
    const sum = s.summary;
    const cov = s.coverage;
    const covLine = cov?.available
      ? `Evidence includes an instrumented GnuCOBOL run of all ${cov.tests} test cases (${cov.executedLines.length} source lines executed).`
      : `Static analysis only: the instrumented coverage run was not available${cov?.error ? ` (${esc(cov.error)})` : ''}.`;
    const items = s.findings.map((f) => {
      const d = g.decisions[f.id];
      return `<li class="gfind ${d || ''}" data-id="${esc(f.id)}">
        <div class="rule-top"><b>${esc(f.id)}</b><span class="g-kind ${esc(f.kind)}">${esc(KIND[f.kind])}</span>
          <span class="g-conf ${esc(f.confidence)}">${esc(f.confidence)} confidence</span><span>lines ${f.lines[0]}–${f.lines[1]}</span>
          <span class="g-state">${d === 'approve' ? 'approved for elimination' : d === 'reject' ? 'rejected · kept' : 'awaiting review'}</span></div>
        <div class="g-title">Potential: ${esc(f.title)}</div>
        <ul class="g-ev">${f.evidence.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>
        ${f.note ? `<div class="g-note">${esc(f.note)}</div>` : ''}
        <div class="g-btns">
          <button class="btn-ghost sm" data-act="view">View code</button>
          <button class="btn-ghost sm" data-act="approve" ${f.removable ? '' : 'disabled title="Cannot be removed automatically"'}>Approve elimination</button>
          <button class="btn-ghost sm" data-act="reject">Reject</button>
        </div></li>`;
    }).join('');
    const { approved, out } = problems();
    body().innerHTML = `
      <div class="intel-grid g-stats">
        <div class="stat"><b>${sum.total}</b><small>potential findings</small></div>
        <div class="stat"><b>${sum.unreachableParagraphs}</b><small>unreachable paragraphs</small></div>
        <div class="stat"><b>${sum.unusedVariables}</b><small>unused variables</small></div>
        <div class="stat"><b>${sum.obsoleteLogic}</b><small>obsolete logic</small></div>
      </div>
      <p class="intel-note">${covLine} Findings are potential dead or unused logic, not guaranteed truth. Review each one.</p>
      ${s.notes.map((n) => `<p class="intel-note warn">${esc(n)}</p>`).join('')}
      ${s.findings.length ? `<ul class="rules g-list">${items}</ul>` : `<p class="intel-note">No potential ghost logic found in ${esc(s.program)}: every paragraph is reachable, every field is used and no branch depends on a switch that never changes.</p>`}
      ${s.findings.length ? `<div class="g-actions">
        <input id="ghost-reviewer" class="g-input" placeholder="Reviewer name" maxlength="80" aria-label="Reviewer name">
        <button class="btn-white sm" id="btn-ghost-elim" ${approved.length && !out.length ? '' : 'disabled'}>Eliminate and Verify${approved.length ? ` (${approved.length})` : ''}</button>
        <span class="g-hint">${out.length ? esc(out[0]) : approved.length ? 'Builds a cleaned copy and runs it against the original COBOL on every test case.' : 'Approve at least one finding first.'}</span>
      </div>` : ''}
      <div class="run-msg" id="ghost-msg" role="status"></div>
      <div id="ghost-result"></div>`;
    body().querySelectorAll('.gfind').forEach((li) => {
      const f = s.findings.find((x) => x.id === li.dataset.id);
      li.querySelector('[data-act="view"]').addEventListener('click', () => highlight(f.lines));
      li.querySelector('[data-act="approve"]').addEventListener('click', () => { g.decisions[f.id] = 'approve'; keepReviewer(render); });
      li.querySelector('[data-act="reject"]').addEventListener('click', () => { g.decisions[f.id] = 'reject'; keepReviewer(render); });
    });
    $('btn-ghost-elim')?.addEventListener('click', eliminate);
  }

  function keepReviewer(fn) {
    const v = $('ghost-reviewer')?.value || '';
    fn();
    if ($('ghost-reviewer')) $('ghost-reviewer').value = v;
  }

  async function eliminate() {
    const approve = Object.keys(g.decisions).filter((k) => g.decisions[k] === 'approve');
    const reject = Object.keys(g.decisions).filter((k) => g.decisions[k] === 'reject');
    $('btn-ghost-elim').disabled = true;
    setMsg('ghost-msg', 'Building the cleaned COBOL, then running original and cleaned COBOL on every test case…');
    let started;
    try {
      started = await api(`/api/ghost/${encodeURIComponent(state.sample.id)}/eliminate`, { method: 'POST', body: JSON.stringify({ approve, reject, reviewer: $('ghost-reviewer').value.trim() }) });
    } catch (e) {
      setMsg('ghost-msg', e.message, 'err');
      $('btn-ghost-elim').disabled = false;
      return;
    }
    g.job = { id: started.id, clean: started.clean, cases: [], cleaned: null, removed: [] };
    $('ghost-result').innerHTML = '';
    const es = new EventSource(`/api/runs/${started.id}/events`);
    g.es = es;
    ['ghost-clean', 'compile', 'case', 'summary', 'ghost-verified', 'error', 'end'].forEach((t) => es.addEventListener(t, (m) => onEvent(t, JSON.parse(m.data).data || {})));
    es.onerror = () => es.close();
  }

  function onEvent(type, d) {
    const job = g.job;
    if (!job) return;
    if (type === 'ghost-clean') { job.cleaned = d.cleanedSource; job.removed = d.removed; job.decision = d; }
    if (type === 'compile' && (d.cobol !== 'ok' || d.java !== 'ok')) job.compileError = d.cobol !== 'ok' ? `original COBOL: ${d.cobol}` : `cleaned COBOL: ${d.java}`;
    if (type === 'case') { job.cases.push(d); setMsg('ghost-msg', `Comparing original and cleaned COBOL… ${job.cases.length}/${state.detail.spec.cases.length} tests`); }
    if (type === 'summary') job.summary = d;
    if (type === 'error') setMsg('ghost-msg', d.message, 'err');
    if (type === 'end') { g.es?.close(); renderResult(); }
  }

  function renderResult() {
    const job = g.job;
    const s = job.summary;
    if (!s) return;
    const ok = s.passed === s.total;
    const spec = state.detail.spec;
    setMsg('ghost-msg', '');
    const geminiOk = state.health?.gemini?.ok;
    const rows = job.cases.map((c) => `<tr class="${c.result}"><td class="mono">${esc(c.id)}</td><td class="mono">${(c.cobol || []).map(esc).join('<br>') || '–'}</td><td class="mono">${(c.java || []).map(esc).join('<br>') || '–'}</td><td><span class="pill ${c.result}">${c.result === 'PASS' ? '✓ same' : c.result === 'FAIL' ? '✗ changed' : 'not run'}</span></td></tr>`).join('');
    $('ghost-result').innerHTML = `
      <div class="banner ${ok ? 'pass' : 'fail'}"><div class="b-icon">${ok ? '✓' : '✗'}</div>
        <div class="b-text"><div class="b-title">${ok ? 'Behaviour preserved' : 'Behaviour changed'}</div>
        <div class="b-sub">${ok
          ? `Legacy code removed without changing behaviour: the cleaned COBOL prints the same output as the original on all ${s.total} test cases. ${job.removed.length} lines removed (${esc(job.decision.approved.join(', '))}).`
          : `${s.total - s.passed} of ${s.total} test cases differ${job.compileError ? ' or could not run' : ''}. Keep the original code.${job.compileError ? ` ${esc(job.compileError.split('\n')[0])}` : ''}`}</div></div>
        <div class="b-score">${s.passed}/${s.total}<small>tests unchanged</small></div></div>
      <div class="g-split">
        <details class="g-src" open><summary>Cleaned COBOL (${esc(spec.program)}.cbl, ${job.removed.length} lines removed)</summary><pre class="code" id="ghost-clean-code"></pre></details>
        <div class="table-wrap"><table class="results"><thead><tr><th>Test</th><th>Original COBOL</th><th>Cleaned COBOL</th><th>Output</th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>
      <p class="disclaimer">Verified against these ${s.total} test cases only. This is not a proof that the two programs are equivalent for every input. Saved under generated/${esc(state.sample.id)}/ghost/${esc(job.clean)}/.</p>
      ${ok ? `<div class="g-actions"><button class="btn-white sm" id="btn-ghost-modernize" ${geminiOk ? '' : 'disabled title="Set GEMINI_API_KEY and restart the server"'}>Modernize the cleaned COBOL with Gemini</button>
        <span class="g-hint">Gemini gets the cleaned copy; the Java is still verified against the <b>original</b> COBOL in the Verification card below.${geminiOk ? '' : ' Gemini key missing: you can still run "Hand-written Java" above.'}</span></div>` : ''}`;
    renderCode($('ghost-clean-code'), job.cleaned, 'cobol');
    $('ghost-clean-code').querySelectorAll('.ln').forEach((ln) => { if (/LegacyLift Ghost Logic: removed/.test(ln.textContent)) ln.classList.add('g-removed'); });
    $('btn-ghost-modernize')?.addEventListener('click', () => {
      const clean = job.clean;
      startRun('convert', { url: `/api/ghost/${encodeURIComponent(state.sample.id)}/modernize`, body: { clean, fix: $('opt-fix').checked } });
      $('stepper').scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  }

  document.addEventListener('ll:sample', idle);
})();
