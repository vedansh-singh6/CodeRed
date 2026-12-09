// Shadow Mode card for the workspace. Uses the helpers and state from app.js
// ($, esc, api, state, setMsg). It shadows the Java of the last finished run.
// SYNTHETIC requests only: no real traffic is processed and nothing is switched over.
'use strict';

(() => {
  const sh = { es: null, job: null, open: null, shown: 8 };
  const body = () => $('shadow-body');

  function sourceRun() {
    const r = state.run;
    return r && r.status === 'done' && r.summary && r.javaSource ? r : null;
  }

  function idle() {
    if (sh.es) { sh.es.close(); sh.es = null; }
    sh.job = null;
    sh.open = null;
    const r = sourceRun();
    const label = r ? `${$('java-origin').textContent} · verified ${r.summary.passed}/${r.summary.total}` : '';
    body().innerHTML = `<div class="g-actions">
        <label class="g-field">Synthetic requests <input id="shadow-count" class="g-input num" type="number" min="1" max="500" value="200"></label>
        <label class="g-field">Seed <input id="shadow-seed" class="g-input num" type="number" min="0" value="2026"></label>
        <button class="btn-white sm" id="btn-shadow" ${r ? '' : 'disabled'}>Run shadow test</button>
        <span class="g-hint">${r ? `Java under test: ${esc(label)}` : 'Run a translation first (Convert, Replay, Hand-written or the wrong-translation demo). Shadow Mode tests the Java shown above.'}</span>
      </div>
      <div class="run-msg" id="shadow-msg" role="status"></div>
      <div id="shadow-result"></div>`;
    $('btn-shadow').addEventListener('click', run);
  }

  async function run() {
    const r = sourceRun();
    if (!r) return;
    $('btn-shadow').disabled = true;
    setMsg('shadow-msg', 'Generating synthetic requests and compiling both programs…');
    let started;
    try {
      started = await api('/api/shadow', { method: 'POST', body: JSON.stringify({ run: r.id, count: Number($('shadow-count').value), seed: $('shadow-seed').value }) });
    } catch (e) {
      setMsg('shadow-msg', e.message, 'err');
      $('btn-shadow').disabled = false;
      return;
    }
    sh.job = { id: started.id, sourceRun: r.id, done: 0, matches: 0, mismatches: 0, total: 0, meta: null };
    sh.open = null;
    sh.shown = 8;
    const es = new EventSource(`/api/runs/${started.id}/events`);
    sh.es = es;
    ['shadow-start', 'case', 'error', 'end'].forEach((t) => es.addEventListener(t, (m) => onEvent(t, JSON.parse(m.data).data || {})));
    es.onerror = () => es.close();
  }

  function onEvent(type, d) {
    const job = sh.job;
    if (!job) return;
    if (type === 'shadow-start') { job.meta = d; job.total = d.total; renderLive(); }
    if (type === 'case') {
      job.done++;
      if (d.result === 'PASS') job.matches++;
      else job.mismatches++;
      if (job.done % 5 === 0 || job.done === job.total) renderLive();
    }
    if (type === 'error') setMsg('shadow-msg', d.message, 'err');
    if (type === 'end') {
      sh.es?.close();
      api(`/api/runs/${job.id}`).then((full) => {
        if (sh.job !== job) return;
        job.result = full.result?.shadow;
        $('btn-shadow').disabled = !sourceRun();
        setMsg('shadow-msg', '');
        if (job.result) renderFinal();
      }).catch((e) => setMsg('shadow-msg', e.message, 'err'));
    }
  }

  function stats(total, matches, mismatches, agreement, live) {
    const reg = sh.job?.meta?.regression || 0;
    return `<div class="intel-grid g-stats">
      <div class="stat"><b>${total}</b><small>${reg ? `requests${live ? ' run' : ''} (${sh.job.meta.requests} synthetic + ${reg} regression)` : `synthetic requests${live ? ' run' : ''}`}</small></div>
      <div class="stat ok"><b>${matches}</b><small>matches</small></div>
      <div class="stat ${mismatches ? 'bad' : ''}"><b>${mismatches}</b><small>mismatches</small></div>
      <div class="stat"><b>${agreement}%</b><small>agreement</small></div></div>`;
  }

  function renderLive() {
    const j = sh.job;
    const pct = j.done ? Math.round((j.matches / j.done) * 1000) / 10 : 0;
    setMsg('shadow-msg', `Running COBOL and Java side by side… ${j.done}/${j.total}`);
    $('shadow-result').innerHTML = `${stats(j.done, j.matches, j.mismatches, pct, true)}
      <div class="sh-bar"><span style="width:${j.total ? (j.done / j.total) * 100 : 0}%"></span></div>`;
  }

  function renderFinal() {
    const j = sh.job;
    const s = j.result;
    const bad = s.rows.filter((r) => r.result !== 'PASS');
    const verdict = s.compile && (s.compile.cobol !== 'ok' || s.compile.java !== 'ok')
      ? `<div class="banner fail"><div class="b-icon">✗</div><div class="b-text"><div class="b-title">Could not run</div><div class="b-sub">${esc(s.compile.cobol !== 'ok' ? s.compile.cobol : s.compile.java).split('\n')[0]}</div></div></div>`
      : `<div class="banner ${bad.length ? 'fail' : 'pass'}"><div class="b-icon">${bad.length ? '✗' : '✓'}</div>
        <div class="b-text"><div class="b-title">${bad.length ? 'Not ready for cutover' : 'No divergence found'}</div>
        <div class="b-sub">${bad.length
          ? `${bad.length} of ${s.total} synthetic requests gave a different result from the COBOL. Investigate each one before any cutover.`
          : `The Java matched the COBOL on all ${s.total} synthetic requests. This is evidence for a cutover decision, not a guarantee, and the decision stays with people.`}</div></div>
        <div class="b-score">${s.agreement}%<small>agreement</small></div></div>`;
    $('shadow-result').innerHTML = `
      ${stats(s.total, s.matches, s.mismatches + s.errors, s.agreement, false)}
      ${verdict}
      <p class="intel-note">SYNTHETIC batch: ${s.requests} generated requests (seed ${s.seed}, inside the ranges of the test cases and near their boundaries)${s.regression ? ` plus ${s.regression} promoted regression case${s.regression > 1 ? 's' : ''} replayed first` : ''}. Java from run #${esc(s.sourceRun)} (${esc(s.sourceMode)}). Cutover: manual decision, nothing was switched.</p>
      ${bad.length ? `<div class="sh-list">${bad.slice(0, sh.shown).map(card).join('')}</div>
        ${bad.length > sh.shown ? `<button class="btn-ghost sm" id="sh-more">Show ${Math.min(20, bad.length - sh.shown)} more (${bad.length - sh.shown} not shown)</button>` : ''}` : ''}`;
    $('shadow-result').querySelectorAll('.sh-item').forEach((el) => {
      const row = s.rows.find((r) => r.id === el.dataset.id);
      el.querySelector('[data-act="inv"]').addEventListener('click', () => { sh.open = sh.open === row.id ? null : row.id; renderFinal(); });
      el.querySelector('[data-act="promote"]').addEventListener('click', (ev) => promote(row, ev.target));
      el.querySelectorAll('[data-line]').forEach((b) => b.addEventListener('click', () => showLine(Number(b.dataset.line))));
      el.querySelectorAll('[data-rule]').forEach((b) => b.addEventListener('click', () => {
        document.querySelector(`.rule[data-i="${b.dataset.rule}"]`)?.click();
        $('cobol-code').closest('.pane').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }));
    });
    $('sh-more')?.addEventListener('click', () => { sh.shown += 20; renderFinal(); });
  }

  function showLine(line) {
    const all = $('cobol-code').querySelectorAll('.ln');
    document.querySelectorAll('.rule').forEach((x) => x.classList.remove('on'));
    all.forEach((ln, i) => ln.classList.toggle('hl', i + 1 === line));
    $('cobol-code').closest('.pane').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    all[line - 1]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function card(r) {
    const spec = state.detail.spec;
    const a = state.detail.analysis;
    const diffs = r.diffs.length ? r.diffs : [{ name: '(run)', cobol: (r.cobol || []).join(' '), java: (r.java || []).join(' '), difference: null }];
    const open = sh.open === r.id;
    const investigate = open ? `<div class="sh-inv">
        <div><b>Inputs</b> ${r.input.map((v, i) => `<code>${esc(spec.inputs[i])}=${esc(v)}</code>`).join(' ')}</div>
        <table class="mini"><thead><tr><th>Output</th><th>COBOL</th><th>Java</th><th>Difference</th></tr></thead><tbody>
        ${spec.outputs.map((name, i) => { const d = r.diffs.find((x) => x.name === name); return `<tr class="${d ? 'bad' : ''}"><td>${esc(name)}</td><td>${esc(r.cobol?.[i] ?? '–')}</td><td>${esc(r.java?.[i] ?? '–')}</td><td>${d ? esc(d.difference ?? 'differs') : 'same'}</td></tr>`; }).join('')}
        </tbody></table>
        ${r.reason && r.result !== 'FAIL' ? `<p class="intel-note warn">${esc(r.reason)}</p>` : ''}
        <div class="sh-links"><b>Where to look in the COBOL</b>
          ${r.diffs.map((d) => { const i = spec.outputs.indexOf(d.name); const o = a.outputs[i]; return o ? `<button class="link-btn" data-line="${o.line}">${esc(d.name)} is printed on line ${o.line}</button>` : ''; }).join('')}
          ${a.rules.map((x, i) => (x.kind === 'precision' ? `<button class="link-btn" data-rule="${i}">${esc(x.id)} ${esc(x.action)}</button>` : '')).join('')}
          <a class="link-btn" href="/api/runs/${encodeURIComponent(sh.job.sourceRun)}/report" target="_blank" rel="noopener">Verification report of the run under test</a>
        </div></div>` : '';
    return `<div class="sh-item" data-id="${esc(r.id)}">
      <div class="sh-head"><b>${r.regression ? 'Regression case' : 'Request'} ${esc(r.id)}</b><span class="pill FAIL">${r.result === 'FAIL' ? 'MISMATCH' : 'ERROR'}</span>
        <span class="sh-in mono">${r.input.map(esc).join(' · ')}</span></div>
      ${diffs.map((d) => `<div class="sh-diff mono"><span>${esc(d.name)}</span><span>COBOL <b>${esc(d.cobol ?? '–')}</b></span><span>Java <b class="bad">${esc(d.java ?? '(missing)')}</b></span>${d.difference ? `<span>Difference <b>${esc(d.difference)}</b></span>` : ''}</div>`).join('')}
      <div class="g-btns"><button class="btn-ghost sm" data-act="inv">${open ? 'Close' : 'Investigate'}</button>
        <button class="btn-ghost sm" data-act="promote" ${r.regression ? 'disabled title="Already a regression case"' : ''}>Promote to test case</button><span class="g-hint" data-msg></span></div>
      ${investigate}</div>`;
  }

  async function promote(row, btn) {
    btn.disabled = true;
    const msg = btn.parentElement.querySelector('[data-msg]');
    try {
      const r = await api(`/api/shadow/${sh.job.id}/promote`, { method: 'POST', body: JSON.stringify({ request: row.id }) });
      msg.textContent = r.duplicate ? `Already saved as ${r.case.id}.` : `Saved as regression case ${r.case.id} in ${r.file} (tests.json format). Every later shadow run replays it first.`;
      msg.className = 'g-hint ok';
    } catch (e) {
      msg.textContent = e.message;
      msg.className = 'g-hint err';
      btn.disabled = false;
    }
  }

  document.addEventListener('ll:sample', idle);
  document.addEventListener('ll:reset', idle);
  document.addEventListener('ll:run-finished', idle);
})();
