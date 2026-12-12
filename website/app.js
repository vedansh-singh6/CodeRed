// LegacyLift workspace: talks to the local server (server/index.js).
// Everything shown here comes from real API calls. Nothing is scripted.
'use strict';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = { health: null, samples: [], sample: null, detail: null, run: null, es: null };

// ---------- API ----------
async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---------- syntax highlighting (display only) ----------
const COBOL_KW = /\b(IDENTIFICATION|PROGRAM-ID|DATA|WORKING-STORAGE|SECTION|PROCEDURE|DIVISION|PIC|ACCEPT|DISPLAY|COMPUTE|ROUNDED|MOVE|TO|IF|ELSE|END-IF|EVALUATE|WHEN|OTHER|TRUE|END-EVALUATE|FUNCTION|STOP|RUN|CALL|PERFORM)\b/g;
const JAVA_KW = /\b(import|public|private|static|final|class|void|return|new|if|else|throws|for|while|String|BigDecimal|RoundingMode|int|long|boolean)\b/g;
function highlight(line, lang) {
  if (lang === 'java' && /^\s*(\/\*\*|\*)/.test(line)) return `<span class="c">${esc(line)}</span>`;
  const commentAt = lang === 'cobol' ? line.indexOf('*>') : line.indexOf('//');
  const code = commentAt >= 0 ? line.slice(0, commentAt) : line;
  const comment = commentAt >= 0 ? line.slice(commentAt) : '';
  const kw = lang === 'cobol' ? COBOL_KW : JAVA_KW;
  // One pass over the raw text so inserted markup is never matched again.
  const token = new RegExp(`("[^"]*")|(${kw.source.slice(2, -2)})(?![\\w-])|((?<![\\w-])\\d+(?:\\.\\d+)?(?![\\w-]))`, 'g');
  let out = '';
  let last = 0;
  for (const m of code.matchAll(token)) {
    if (m[2] && /[\w-]/.test(code[m.index - 1] || '')) continue;
    out += esc(code.slice(last, m.index));
    out += `<span class="${m[1] ? 's' : m[2] ? 'k' : 'n'}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  out += esc(code.slice(last));
  return out + (comment ? `<span class="c">${esc(comment)}</span>` : '');
}
function renderCode(el, source, lang) {
  el.innerHTML = source.replace(/\n$/, '').split('\n').map((l) => `<span class="ln">${highlight(l, lang) || ' '}</span>`).join('');
}

// ---------- health ----------
// Free hosting sleeps when idle: while the server is slow or not answering yet, say so and keep trying.
const WAKING = '<span class="chip" title="The free hosting sleeps when idle and wakes on the first visit">Server waking up · first load can take up to a minute</span>';
let healthTries = 0;
async function loadHealth() {
  const slow = setTimeout(() => { if (!state.health) $('health').innerHTML = WAKING; }, 2000);
  try {
    const h = await api('/api/health').finally(() => clearTimeout(slow));
    state.health = h;
    const chip = (ok, label, title) => `<span class="chip ${ok ? 'ok' : 'bad'}" title="${esc(title)}">${esc(label)}</span>`;
    $('health').innerHTML = [
      chip(h.cobc.ok, 'GnuCOBOL', h.cobc.version),
      chip(h.javac.ok && h.java.ok, 'Java', h.javac.version),
      chip(h.gemini.ok, h.gemini.ok ? `Gemini · ${h.gemini.model}` : h.gemini.publicDemo ? 'Gemini · replay mode' : 'Gemini key missing', h.gemini.ok ? 'GEMINI_API_KEY is set' : h.gemini.publicDemo ? h.gemini.message : 'Set GEMINI_API_KEY and restart the server'),
    ].join('');
  } catch (e) {
    if (!state.health && ++healthTries <= 12) {
      $('health').innerHTML = WAKING;
      setTimeout(() => { loadHealth(); if (!state.samples.length) loadSamples(); }, 5000);
      return;
    }
    $('health').innerHTML = `<span class="chip bad">Server not reachable</span>`;
  }
  // Public demo without a usable key: say so once, before any run.
  if (state.health?.gemini?.publicDemo && !state.health.gemini.ok && !state.run && !$('run-msg').textContent) setMsg('run-msg', state.health.gemini.message);
  updateButtons();
}

// ---------- samples ----------
// The main samples plus the Ghost Logic demo programs (served by a separate, additive route).
async function fetchSamples() {
  const [main, extra] = await Promise.all([api('/api/samples'), api('/api/ghost').catch(() => [])]);
  return [...main, ...extra];
}
async function loadSamples() {
  try {
    state.samples = await fetchSamples();
  } catch (e) {
    $('programs').innerHTML = `<div class="empty">Could not load programs: ${esc(e.message)}. Start the server with <code>npm start</code>.</div>`;
    return;
  }
  renderSampleList();
  const fromHash = decodeURIComponent(location.hash.slice(1));
  const pick = state.samples.some((s) => s.id === fromHash) ? fromHash : state.samples[0]?.id;
  if (pick) selectSample(pick);
}

// Refresh the sidebar (for example the "verified" badge) without resetting the current run.
async function refreshSamples() {
  state.samples = await fetchSamples();
  if (state.sample) state.sample = state.samples.find((s) => s.id === state.sample.id) || state.sample;
  renderSampleList();
  updateButtons();
}

function renderSampleList() {
  $('programs').innerHTML = state.samples
    .map((s) => `<button class="prog-btn" role="listitem" data-id="${esc(s.id)}" aria-selected="false">
        ${s.lastGeminiRun?.verified ? '<span class="badge">verified</span>' : ''}${s.ghostDemo ? '<span class="badge ghost-badge">ghost logic demo</span>' : ''}
        <b>${esc(s.program)}.cbl</b><small>${s.inputs.length} in → ${s.outputs.length} out · ${s.cases} tests</small></button>`)
    .join('');
  document.querySelectorAll('.prog-btn').forEach((b) => {
    b.setAttribute('aria-selected', String(b.dataset.id === state.sample?.id));
    b.addEventListener('click', () => selectSample(b.dataset.id));
  });
}

async function selectSample(id) {
  if (state.es) { state.es.close(); state.es = null; }
  state.sample = state.samples.find((s) => s.id === id);
  document.querySelectorAll('.prog-btn').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.id === id)));
  history.replaceState(null, '', `#${encodeURIComponent(id)}`);
  try {
    state.detail = await api(`/api/samples/${encodeURIComponent(id)}`);
  } catch (e) {
    setMsg('run-msg', e.message, 'err');
    return;
  }
  const { spec, cobolSource, analysis } = state.detail;
  $('work').hidden = false;
  $('prog-name').textContent = spec.program;
  $('prog-meta').innerHTML = `<span>Inputs: ${spec.inputs.map((i) => `<code>${esc(i)}</code>`).join(' ')}</span><span>Outputs: ${spec.outputs.map((o) => `<code>${esc(o)}</code>`).join(' ')}</span><span>${spec.cases.length} test cases</span>`;
  $('cobol-file').textContent = `${spec.program}.cbl`;
  renderCode($('cobol-code'), cobolSource, 'cobol');
  renderRules(analysis);
  renderIntel(analysis);
  resetRun();
  setStep('analyze', 'done');
  updateButtons();
  document.dispatchEvent(new CustomEvent('ll:sample'));
}

function renderRules(a) {
  const rules = a.rules;
  $('rules').innerHTML = rules.length
    ? rules.map((r, i) => `<li class="rule" data-i="${i}" tabindex="0">
        <div class="rule-top"><b>${esc(r.id)}</b><span class="rule-kind ${esc(r.kind)}">${r.kind === 'precision' ? 'precision' : 'business rule'}</span><span>lines ${r.lines[0]}–${r.lines[1]}</span></div>
        ${r.when ? `<div class="rule-when">When <code>${esc(r.when)}</code></div>` : ''}
        <div class="rule-action">${esc(r.action)}</div></li>`).join('')
    : '<li class="empty">No conditional calculations found.</li>';
  document.querySelectorAll('.rule').forEach((el) => {
    const on = () => {
      document.querySelectorAll('.rule').forEach((x) => x.classList.toggle('on', x === el));
      const r = rules[el.dataset.i];
      const lines = $('cobol-code').querySelectorAll('.ln');
      lines.forEach((ln, idx) => ln.classList.toggle('hl', idx + 1 >= r.lines[0] && idx + 1 <= r.lines[1]));
      lines[r.lines[0] - 1]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    el.addEventListener('click', on);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); on(); } });
  });
}

function renderIntel(a) {
  const business = a.rules.filter((r) => r.kind === 'business').length;
  const precision = a.rules.filter((r) => r.kind === 'precision');
  const truncs = precision.filter((r) => /TRUNCATED/.test(r.action)).length;
  $('intel').innerHTML = `
    <div class="intel-grid">
      <div class="stat"><b>${a.fields.length}</b><small>data fields</small></div>
      <div class="stat"><b>${business}</b><small>business rules</small></div>
      <div class="stat"><b>${a.calls.length}</b><small>external calls</small></div>
    </div>
    <table class="mini"><thead><tr><th>Field</th><th>PIC</th><th>Decimals</th><th>Line</th></tr></thead>
    <tbody>${a.fields.map((f) => `<tr><td>${esc(f.name)}</td><td>${esc(f.pic)}</td><td>${f.numeric ? f.decimals : '–'}</td><td>${f.line}</td></tr>`).join('')}</tbody></table>
    ${truncs ? `<p class="intel-note warn">${truncs} calculation${truncs > 1 ? 's' : ''} truncate instead of rounding. A Java translation that rounds will silently change results.</p>` : ''}
    ${a.calls.length ? '' : '<p class="intel-note">No external program calls: this program has no dependencies to resolve.</p>'}
    ${a.warnings.map((w) => `<p class="intel-note warn">${esc(w)}</p>`).join('')}`;
}

// ---------- run state ----------
const STEPS = ['analyze', 'convert', 'compile', 'run', 'verify', 'correct', 'approve'];
function setStep(step, status) {
  const li = document.querySelector(`.stepper li[data-step="${step}"]`);
  if (!li) return;
  li.classList.remove('active', 'done', 'fail', 'skip');
  if (status) li.classList.add(status);
}
function resetRun() {
  state.run = null;
  STEPS.forEach((s) => setStep(s, null));
  $('java-code').innerHTML = '<span class="placeholder">Run a conversion to see the Java translation here.</span>';
  $('java-origin').textContent = 'not generated yet';
  $('java-origin').className = 'tag';
  $('rows').innerHTML = '';
  $('verdict').innerHTML = '';
  $('verdict').className = 'banner';
  $('segbar').innerHTML = '';
  $('mismatch').innerHTML = '';
  $('results-card').hidden = true;
  $('attempts-card').hidden = true;
  $('attempts').innerHTML = '';
  $('log').textContent = '';
  $('btn-report').disabled = $('btn-json').disabled = $('btn-approve').disabled = true;
  setMsg('run-msg', state.health?.gemini?.publicDemo && !state.health.gemini.ok ? state.health.gemini.message : '');
  setMsg('approve-msg', '');
  document.dispatchEvent(new CustomEvent('ll:reset'));
}
function setMsg(id, text, kind) {
  if (id === 'run-msg' && text && kind !== 'err' && state.run?.fallback) text = `${state.run.fallback} ${text}`;
  $(id).textContent = text;
  $(id).className = `run-msg${kind ? ' ' + kind : ''}`;
}
function updateButtons() {
  const running = state.run && state.run.status === 'running';
  const s = state.sample;
  const geminiOk = state.health?.gemini?.ok;
  $('btn-convert').disabled = running || !s || !geminiOk;
  $('btn-convert').title = geminiOk ? 'Gemini writes the Java, then both programs run on every test case' : state.health?.gemini?.publicDemo ? state.health.gemini.message : 'Set GEMINI_API_KEY and restart the server to enable live conversion';
  $('btn-replay').disabled = running || !s?.lastGeminiRun;
  $('btn-reference').disabled = running || !s;
  $('btn-buggy').hidden = !s?.hasBuggy;
  $('btn-buggy').disabled = running;
  $('opt-fix').disabled = running;
}

const ORIGIN = {
  gemini: (m) => [`Gemini · ${m || 'live'}`, 'live'],
  reference: () => ['hand-written by the team', ''],
  buggy: () => ['deliberately wrong translation', 'warn'],
  replay: (m) => [`saved Gemini output${m ? ' · ' + m : ''}`, ''],
};

// via (optional, Ghost Logic only): { url, body } to start the run from another route,
// for example a Gemini conversion of a cleaned COBOL copy. Events are handled the same way.
async function startRun(mode, via) {
  if (!state.sample) return;
  resetRun();
  setStep('analyze', 'done');
  const fix = $('opt-fix').checked;
  state.run = { mode, fix, status: 'running', cases: [], attempts: [], report: null, javaSource: null, model: null, startedAt: new Date() };
  updateButtons();
  setMsg('run-msg', mode === 'convert' ? 'Asking Gemini for a Java translation…' : 'Compiling and running both programs…');
  if (mode !== 'convert') { setStep('convert', 'skip'); setStep('correct', 'skip'); }
  let id;
  try {
    ({ id } = await api(via?.url || '/api/runs', { method: 'POST', body: JSON.stringify(via?.body || { sample: state.sample.id, mode, fix }) }));
  } catch (e) {
    state.run.status = 'error';
    setMsg('run-msg', e.message, 'err');
    updateButtons();
    return;
  }
  state.run.id = id;
  const es = new EventSource(`/api/runs/${id}/events`);
  state.es = es;
  const types = ['stage', 'java', 'compile-check', 'compile', 'case', 'summary', 'attempt', 'replay', 'done', 'error', 'end'];
  types.forEach((t) => es.addEventListener(t, (msg) => onEvent(t, JSON.parse(msg.data))));
  es.onerror = () => {
    if (state.run?.status === 'running') {
      state.run.status = 'error';
      setMsg('run-msg', 'Lost connection to the server.', 'err');
      updateButtons();
    }
    es.close();
  };
}

function log(line) {
  const el = $('log');
  el.textContent += `${new Date().toLocaleTimeString()}  ${line}\n`;
  el.scrollTop = el.scrollHeight;
}

function onEvent(type, ev) {
  const d = ev.data || {};
  const run = state.run;
  if (!run) return;
  switch (type) {
    case 'stage':
      log(`stage ${d.stage}${d.round ? ` (round ${d.round})` : ''}${d.attempt ? ` attempt ${d.attempt + 1}` : ''}`);
      if (d.stage === 'convert') {
        if (d.round > 0 && d.attempt === 0) { $('rows').innerHTML = ''; $('mismatch').innerHTML = ''; run.cases = []; setStep('correct', 'active'); }
        setStep('convert', 'active');
        setMsg('run-msg', d.round > 0 ? `Sending the mismatches back to Gemini (round ${d.round})…` : 'Asking Gemini for a Java translation…');
      } else if (d.stage === 'compile') {
        setStep('compile', 'active');
        setMsg('run-msg', 'Checking that the Java compiles…');
      } else if (d.stage === 'verify') {
        setStep('run', 'active');
        setMsg('run-msg', 'Compiling COBOL and Java, then running both on every test case…');
      } else if (d.stage === 'correct') {
        setStep('verify', 'fail');
      }
      break;
    case 'java': {
      const origin = d.origin || 'gemini';
      run.javaSource = d.source;
      run.model = d.model || run.model;
      const [label, cls] = ORIGIN[origin](d.model);
      $('java-origin').textContent = label;
      $('java-origin').className = `tag ${cls}`;
      renderCode($('java-code'), d.source, 'java');
      if (origin === 'gemini') setStep('convert', 'done');
      log(`java received (${label})`);
      break;
    }
    case 'compile-check':
      log(`javac ${d.ok ? 'ok' : 'failed'}`);
      if (!d.ok) { setStep('compile', 'fail'); setMsg('run-msg', 'Generated Java did not compile. Sending the compiler errors back to Gemini…'); }
      break;
    case 'compile':
      setStep('compile', d.cobol === 'ok' && d.java === 'ok' ? 'done' : 'fail');
      log(`compile cobol=${d.cobol === 'ok' ? 'ok' : 'FAILED'} java=${d.java === 'ok' ? 'ok' : 'FAILED'}`);
      if (d.cobol !== 'ok') log(d.cobol);
      if (d.java !== 'ok') log(d.java);
      $('results-card').hidden = false;
      startVerdict();
      break;
    case 'case':
      run.cases.push(d);
      addRow(d);
      progressVerdict();
      setStep('verify', 'active');
      break;
    case 'summary':
      run.summary = d;
      renderVerdict(d);
      setStep('run', 'done');
      setStep('verify', d.passed === d.total ? 'done' : 'fail');
      log(`summary ${d.passed}/${d.total} passed, ${d.failed} failed, ${d.unverified} unverified`);
      break;
    case 'attempt':
      run.attempts.push(d);
      renderAttempts(run.attempts, false);
      break;
    case 'replay':
      if (d.attempts?.length) renderAttempts(d.attempts, true);
      if (d.fallback) { run.fallback = d.fallback; setStep('convert', 'skip'); setStep('correct', 'skip'); log(d.fallback); }
      log(`replaying saved run ${d.runId}`);
      break;
    case 'done':
      run.runId = d.runId;
      if (run.attempts.length > 1) setStep('correct', d.verified ? 'done' : 'fail');
      else if (run.mode === 'convert') setStep('correct', 'skip');
      break;
    case 'error':
      run.status = 'error';
      setMsg('run-msg', d.message, 'err');
      STEPS.forEach((s) => { const li = document.querySelector(`.stepper li[data-step="${s}"]`); if (li.classList.contains('active')) setStep(s, 'fail'); });
      log(`error: ${d.message}`);
      break;
    case 'end':
      if (run.status === 'running') run.status = d.status === 'done' ? 'done' : 'error';
      state.es?.close();
      finishRun();
      break;
  }
}

function addRow(c) {
  const spec = state.detail.spec;
  const diffNames = new Set((c.diffs || []).map((d) => d.name));
  const fmt = (vals, mark) => (vals || []).map((v, i) => {
    const differs = mark && diffNames.has(spec.outputs[i]);
    return `<span class="${differs ? 'diff' : ''}" title="${esc(spec.outputs[i] || '')}">${esc(v)}${differs ? ' ✗' : ''}</span>`;
  }).join('<br>') || '–';
  const tr = document.createElement('tr');
  tr.id = `row-${c.id}`;
  tr.className = `new ${c.result}`;
  tr.innerHTML = `<td class="mono">${esc(c.id)}</td>
    <td class="mono">${c.input.map((v, i) => `${esc(spec.inputs[i] || '')}=${esc(v)}`).join('<br>')}</td>
    <td class="mono">${fmt(c.cobol, false)}</td>
    <td class="mono">${fmt(c.java, true)}</td>
    <td><span class="pill ${c.result}">${c.result === 'PASS' ? '✓ PASS' : c.result === 'FAIL' ? '✗ FAIL' : c.result}</span></td>
    <td>${esc(c.note || '')}${c.reason && c.result !== 'PASS' ? `<div class="why">${esc(c.reason)}</div>` : ''}</td>`;
  $('rows').appendChild(tr);
}

// ---------- verdict banner ----------
function jumpTo(id) {
  if ($('opt-failonly').checked) { $('opt-failonly').checked = false; applyFilter(); }
  const row = $(`row-${id}`);
  if (!row) return;
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  row.classList.remove('flash');
  void row.offsetWidth;
  row.classList.add('flash');
}
function startVerdict() {
  const total = state.detail.spec.cases.length;
  $('verdict').className = 'banner running';
  $('verdict').innerHTML = `<div class="b-icon"><span class="spin"></span></div>
    <div class="b-text"><div class="b-title">Verifying…</div><div class="b-sub" id="verdict-sub">Running COBOL and Java on ${total} test cases</div></div>
    <div class="b-score"><span id="verdict-score">0/${total}</span><small>tests run</small></div>`;
  $('segbar').innerHTML = state.detail.spec.cases.map((c) => `<button type="button" class="seg" data-id="${esc(c.id)}" title="${esc(c.id)}: not run yet"></button>`).join('');
  $('segbar').querySelectorAll('.seg').forEach((b) => b.addEventListener('click', () => jumpTo(b.dataset.id)));
}
function progressVerdict() {
  const run = state.run;
  const total = state.detail.spec.cases.length;
  const failed = run.cases.filter((c) => c.result !== 'PASS').length;
  const last = run.cases[run.cases.length - 1];
  const seg = $('segbar').querySelector(`.seg[data-id="${CSS.escape(last.id)}"]`);
  if (seg) { seg.className = `seg ${last.result}`; seg.title = `${last.id}: ${last.result}${last.reason ? ' · ' + last.reason : ''}`; }
  if ($('verdict-score')) $('verdict-score').textContent = `${run.cases.length}/${total}`;
  if ($('verdict-sub')) $('verdict-sub').textContent = `${run.cases.length - failed} matching, ${failed} not matching so far`;
}
function renderVerdict(s) {
  const ok = s.passed === s.total;
  const run = state.run;
  const bad = run.cases.filter((c) => c.result !== 'PASS');
  const fixedBy = run.attempts.length > 1 && ok ? ` after ${run.attempts.length - 1} correction round${run.attempts.length > 2 ? 's' : ''}` : '';
  $('verdict').className = `banner ${ok ? 'pass' : 'fail'}`;
  $('verdict').innerHTML = `<div class="b-icon">${ok ? '✓' : '✗'}</div>
    <div class="b-text"><div class="b-title">${ok ? 'Behaviour preserved' : 'Behaviour changed'}</div>
    <div class="b-sub">${ok ? `Java output matches COBOL on all ${s.total} test cases${fixedBy}.` : `${bad.length} of ${s.total} test cases differ from the COBOL output${s.unverified ? ` (${s.unverified} could not run)` : ''}. Approval is blocked.`}</div></div>
    <div class="b-score">${s.passed}/${s.total}<small>tests passed</small></div>`;
  $('mismatch').innerHTML = bad.length
    ? `<b>Mismatches</b><ul>${bad.map((c) => `<li><button type="button" class="link mono" data-id="${esc(c.id)}">${esc(c.id)}</button> ${esc(c.reason || c.result)}</li>`).join('')}</ul>`
    : '';
  $('mismatch').querySelectorAll('button[data-id]').forEach((b) => b.addEventListener('click', () => jumpTo(b.dataset.id)));
}
function applyFilter() {
  $('rows').classList.toggle('fail-only', $('opt-failonly').checked);
}

function renderAttempts(list, saved) {
  if (!list.length) return;
  $('attempts-card').hidden = false;
  $('attempts-tag').textContent = saved ? 'from the saved Gemini run' : 'this run';
  $('attempts').innerHTML = list.map((a, i) => {
    const s = a.summary;
    const ok = s && s.passed === s.total;
    const label = i === 0 ? 'First translation' : `Correction ${a.round || i}`;
    return `<li class="attempt ${s ? (ok ? 'pass' : 'fail') : 'fail'}"><b>${esc(label)}</b>
      <div class="score">${s ? `${s.passed}/${s.total}` : 'no compile'}</div>
      <small>${a.compiled ? 'compiled' : 'javac failed'} · ${esc(a.model || '')}</small></li>`;
  }).join('');
}

function finishRun() {
  const run = state.run;
  updateButtons();
  document.dispatchEvent(new CustomEvent('ll:run-finished'));
  if (run.status !== 'done' || !run.summary) return;
  const ok = run.summary.passed === run.summary.total;
  $('btn-report').disabled = $('btn-json').disabled = false;
  $('btn-approve').disabled = !ok;
  $('btn-approve').title = ok ? '' : 'Only a translation that passes every test can be approved';
  const fixedBy = run.attempts.length > 1 ? ` after ${run.attempts.length - 1} correction round${run.attempts.length > 2 ? 's' : ''}` : '';
  setMsg('run-msg', ok ? `All ${run.summary.total} tests match the COBOL output${fixedBy}.` : `${run.summary.failed + run.summary.unverified} of ${run.summary.total} tests do not match. See the red rows.`, ok ? 'ok' : 'err');
  if (run.mode === 'convert') refreshSamples().catch(() => {});
}

// ---------- wire up ----------
$('btn-convert').addEventListener('click', () => startRun('convert'));
$('btn-replay').addEventListener('click', () => startRun('replay'));
$('btn-reference').addEventListener('click', () => startRun('reference'));
$('btn-buggy').addEventListener('click', () => startRun('buggy'));
$('btn-report').addEventListener('click', () => window.open(`/api/runs/${encodeURIComponent(state.run.id)}/report`, '_blank', 'noopener'));
$('btn-json').addEventListener('click', () => { location.href = `/api/runs/${encodeURIComponent(state.run.id)}/report.json`; });
$('opt-failonly').addEventListener('change', applyFilter);
$('approve-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const reviewer = $('reviewer').value.trim();
  if (!reviewer) { setMsg('approve-msg', 'Enter the reviewer name first.', 'err'); return; }
  try {
    const a = await api(`/api/runs/${state.run.id}/approve`, { method: 'POST', body: JSON.stringify({ reviewer }) });
    state.run.approval = a;
    setStep('approve', 'done');
    $('btn-approve').disabled = true;
    setMsg('approve-msg', `Approved by ${a.reviewer}. Saved to generated/${state.detail.spec.program}/approvals.json. The report now shows the approval.`, 'ok');
  } catch (err) {
    setMsg('approve-msg', err.message, 'err');
  }
});

loadHealth();
loadSamples();
