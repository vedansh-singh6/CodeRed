#!/usr/bin/env node
// LegacyLift AI local server: serves the website and the app, and exposes the
// real harness (analysis, Gemini conversion, COBOL/Java execution, verification)
// as a small JSON API with Server-Sent Events for live progress.
// No dependencies beyond Node 18+.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { analyze } = require('../harness/analyze');
const core = require('../harness/core');
const gemini = require('../harness/gemini');
const { buildReport } = require('../harness/report');
const ghost = require('../harness/ghost');
const shadow = require('../harness/shadow');
const deploy = require('./deploy');

const PORT = Number(process.env.PORT || 3000);
const ROOT = core.ROOT;
const WEB = path.join(ROOT, 'website');
const SAMPLES = path.join(ROOT, 'samples');
const GENERATED = path.join(ROOT, 'generated');
// Ghost Logic demo programs live apart from the main samples (samples/ghost/<ID>), so the
// main sample list and its tests stay exactly as they were.
const GHOST_SAMPLES = path.join(SAMPLES, 'ghost');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

// ---------- helpers ----------
function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function readBody(req, limit = 200000) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > limit) reject(Object.assign(new Error('request too large'), { status: 413 }));
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(Object.assign(new Error('invalid JSON'), { status: 400 }));
      }
    });
  });
}
function sampleIds() {
  return fs.readdirSync(SAMPLES).filter((d) => fs.existsSync(path.join(SAMPLES, d, 'tests.json'))).sort();
}
function ghostSampleIds() {
  if (!fs.existsSync(GHOST_SAMPLES)) return [];
  return fs.readdirSync(GHOST_SAMPLES).filter((d) => fs.existsSync(path.join(GHOST_SAMPLES, d, 'tests.json'))).sort();
}
function sampleDir(id) {
  if (/^[A-Z0-9_-]+$/i.test(id || '') && ghostSampleIds().includes(id) && !sampleIds().includes(id)) return path.join(GHOST_SAMPLES, id);
  if (!/^[A-Z0-9_-]+$/i.test(id || '') || !sampleIds().includes(id)) throw Object.assign(new Error(`unknown sample '${id}'`), { status: 404 });
  return path.join(SAMPLES, id);
}
function sampleSummary(id, dir) {
  const { spec } = core.loadSample(dir);
  const last = latestRun(id);
  return { id, program: spec.program, inputs: spec.inputs, outputs: spec.outputs, cases: spec.cases.length, hasBuggy: fs.existsSync(path.join(dir, 'buggy', 'Main.java')), lastGeminiRun: last ? { runId: last.runId, verified: last.verified, summary: last.report?.summary } : null };
}
// Installed tool versions (for the health chips and the report), cached for a minute.
let toolCache = null;
async function toolVersions(fresh = false) {
  if (!fresh && toolCache && Date.now() - toolCache.at < 60000) return toolCache.value;
  const check = async (cmd, args) => {
    try {
      const r = await core.runProc(cmd, args, { timeout: 15000 });
      return { ok: r.status === 0, version: (r.stdout + r.stderr).split(/\r?\n/).find((l) => l.trim() && !l.startsWith('Picked up')) || '' };
    } catch (e) {
      return { ok: false, version: e.message };
    }
  };
  const [cobc, javac, java] = await Promise.all([check('cobc', ['--version']), check('javac', ['-version']), check('java', ['-version'])]);
  toolCache = { at: Date.now(), value: { cobc, javac, java } };
  return toolCache.value;
}
function approvalsFor(id) {
  const f = path.join(GENERATED, id, 'approvals.json');
  try {
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : [];
  } catch {
    return [];
  }
}
function latestRun(id) {
  const f = path.join(GENERATED, id, 'latest', 'run.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}

// ---------- jobs ----------
const jobs = new Map();
let nextJob = 1;
function startJob(meta, work) {
  const job = { id: String(nextJob++), ...meta, status: 'running', startedAt: new Date().toISOString(), events: [], clients: new Set(), result: null, error: null };
  deploy.pruneJobs(jobs);
  jobs.set(job.id, job);
  const emit = (type, data) => {
    const ev = { seq: job.events.length, type, data, at: Date.now() };
    job.events.push(ev);
    for (const c of job.clients) c.write(`event: ${type}\ndata: ${JSON.stringify(ev)}\n\n`);
  };
  Promise.resolve()
    .then(() => work(emit))
    .then((result) => {
      job.result = result;
      job.status = 'done';
    })
    .catch((e) => {
      job.error = e.message;
      job.status = 'error';
      emit('error', { message: e.message });
    })
    .finally(() => {
      job.finishedAt = new Date().toISOString();
      emit('end', { status: job.status });
      for (const c of job.clients) c.end();
      job.clients.clear();
    });
  return job;
}

const MODES = {
  // Live: Gemini converts, javac checks, both programs run, outputs compared.
  // On a public host with no key, or a key Google rejects, it replays the saved real Gemini run instead.
  convert: (dir, opts, id) => async (emit) => {
    if (!deploy.geminiStatus().usable && latestRun(id)) return MODES.replay(dir, opts, id, deploy.fallbackMessage())(emit);
    try {
      return await core.convertAsync(dir, { fix: !!opts.fix, generate: deploy.trackedGenerate(gemini) }, emit);
    } catch (e) {
      if (!e.fromGemini) throw e;
      if (!latestRun(id)) throw new Error(`Gemini could not be used just now (${deploy.geminiStatus().reason === 'rejected' ? 'the server key was rejected' : 'quota or outage'}) and this sample has no saved Gemini run yet. "Hand-written Java" and "Wrong translation demo" still run for real.`);
      return MODES.replay(dir, opts, id, deploy.fallbackMessage(e))(emit);
    }
  },
  // Hand-written reference translation: no AI, real execution and comparison.
  reference: (dir) => async (emit) => {
    const javaPath = path.join(dir, 'Main.java');
    emit('java', { source: fs.readFileSync(javaPath, 'utf8'), origin: 'reference' });
    emit('stage', { stage: 'verify', round: 0 });
    const report = await core.verifyAsync(dir, javaPath, emit);
    return { report, verified: report.summary.passed === report.summary.total };
  },
  // A plausible but wrong translation, to show the verifier catching it.
  buggy: (dir) => async (emit) => {
    const javaPath = path.join(dir, 'buggy', 'Main.java');
    if (!fs.existsSync(javaPath)) throw Object.assign(new Error('this sample has no wrong-translation demo'), { status: 400 });
    emit('java', { source: fs.readFileSync(javaPath, 'utf8'), origin: 'buggy' });
    emit('stage', { stage: 'verify', round: 0 });
    const report = await core.verifyAsync(dir, javaPath, emit);
    return { report, verified: report.summary.passed === report.summary.total };
  },
  // Replay the last saved Gemini translation without calling the API.
  // The COBOL and Java are still compiled and executed for real.
  replay: (dir, opts, id, fallback) => async (emit) => {
    const run = latestRun(id);
    if (!run || !run.javaSource) throw Object.assign(new Error('no saved Gemini run for this sample yet. Run "Convert with Gemini" once first.'), { status: 400 });
    emit('replay', { runId: run.runId, attempts: run.attempts, ...(fallback ? { fallback } : {}) });
    emit('java', { source: run.javaSource, origin: 'replay', model: run.attempts?.[run.attempts.length - 1]?.model });
    emit('stage', { stage: 'verify', round: 0 });
    const report = await core.verifyAsync(dir, path.join(GENERATED, id, 'latest', 'Main.java'), emit);
    return { report, verified: report.summary.passed === report.summary.total, replayOf: run.runId, attempts: run.attempts, ...(fallback ? { fallback } : {}) };
  },
};

// ---------- routes ----------
async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // drop "api"

  if (req.method === 'GET' && parts[0] === 'health') {
    let ai;
    try {
      ai = { ok: true, model: gemini.config().model };
    } catch (e) {
      ai = { ok: false, model: process.env.GEMINI_MODEL || gemini.DEFAULT_MODEL, message: 'GEMINI_API_KEY is not set' };
    }
    const st = deploy.geminiStatus();
    if (ai.ok && !st.usable) ai = { ...ai, ok: false, message: st.message, reason: st.reason };
    if (deploy.PUBLIC) ai = { ...ai, publicDemo: true, ...(ai.ok ? {} : { message: st.message, reason: st.reason }) };
    const { cobc, javac, java } = await toolVersions(!deploy.PUBLIC);
    return send(res, 200, { cobc, javac, java, gemini: ai, node: process.version });
  }

  if (req.method === 'GET' && parts[0] === 'samples' && !parts[1]) {
    return send(res, 200, sampleIds().map((id) => {
      const { spec } = core.loadSample(path.join(SAMPLES, id));
      const last = latestRun(id);
      return { id, program: spec.program, inputs: spec.inputs, outputs: spec.outputs, cases: spec.cases.length, hasBuggy: fs.existsSync(path.join(SAMPLES, id, 'buggy', 'Main.java')), lastGeminiRun: last ? { runId: last.runId, verified: last.verified, summary: last.report?.summary } : null };
    }));
  }

  if (req.method === 'GET' && parts[0] === 'samples' && parts[1]) {
    const dir = sampleDir(parts[1]);
    const { spec, cobolSource } = core.loadSample(dir);
    return send(res, 200, { id: parts[1], spec, cobolSource, analysis: analyze(cobolSource) });
  }

  if (req.method === 'POST' && parts[0] === 'runs' && !parts[1]) {
    const body = await readBody(req);
    const mode = body.mode || 'convert';
    if (!MODES[mode]) throw Object.assign(new Error(`unknown mode '${mode}'`), { status: 400 });
    const dir = sampleDir(body.sample);
    if (mode === 'convert') deploy.guardLlm(req);
    if (mode === 'convert' && !latestRun(body.sample)) gemini.config(); // fail fast with a clear message if the key is missing and there is nothing to fall back to
    if (mode === 'buggy' && !fs.existsSync(path.join(dir, 'buggy', 'Main.java'))) throw Object.assign(new Error('this sample has no wrong-translation demo'), { status: 400 });
    if (mode === 'replay' && !latestRun(body.sample)) throw Object.assign(new Error('no saved Gemini run for this sample yet. Run "Convert with Gemini" once first.'), { status: 400 });
    const job = startJob({ sample: body.sample, mode, fix: !!body.fix }, MODES[mode](dir, body, body.sample));
    return send(res, 202, { id: job.id });
  }

  if (parts[0] === 'runs' && parts[1]) {
    const job = jobs.get(parts[1]);
    if (!job) throw Object.assign(new Error('unknown run'), { status: 404 });

    if (req.method === 'GET' && parts[2] === 'events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      for (const ev of job.events) res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
      if (job.status === 'running') {
        job.clients.add(res);
        req.on('close', () => job.clients.delete(res));
      } else res.end();
      return;
    }

    if (req.method === 'POST' && parts[2] === 'approve') {
      const body = await readBody(req);
      const reviewer = String(body.reviewer || '').trim().slice(0, 80);
      if (!reviewer) throw Object.assign(new Error('reviewer name is required'), { status: 400 });
      if (job.status !== 'done' || !job.result?.report) throw Object.assign(new Error('only a finished run can be approved'), { status: 400 });
      if (!job.result.verified) throw Object.assign(new Error('only a translation that passed every test can be approved'), { status: 400 });
      job.approval = { reviewer, decision: 'approved', note: String(body.note || '').slice(0, 500), at: new Date().toISOString() };
      const file = path.join(GENERATED, job.sample, 'approvals.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const list = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
      list.push({ runId: job.result.runId || job.result.replayOf || null, mode: job.mode, summary: job.result.report.summary, ...job.approval });
      fs.writeFileSync(file, JSON.stringify(list, null, 2));
      return send(res, 200, job.approval);
    }

    // Verification report built from this run's real record. HTML prints to PDF from the browser.
    if (req.method === 'GET' && (parts[2] === 'report' || parts[2] === 'report.json')) {
      if (job.status !== 'done' || !job.result?.report) throw Object.assign(new Error('the report is available once the run has finished with results'), { status: 400 });
      const dir = sampleDir(job.sample);
      const { spec, cobolSource } = core.loadSample(dir);
      const javaEv = [...job.events].reverse().find((e) => e.type === 'java');
      if (parts[2] === 'report.json') {
        const { clients, events, ...rest } = job;
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="legacylift-${spec.program}-run${job.id}.json"` });
        return res.end(JSON.stringify({ ...rest, javaSource: javaEv?.data?.source || null, model: javaEv?.data?.model || null, events }, null, 2));
      }
      const t = await toolVersions();
      const html = buildReport({
        job,
        spec,
        cobolSource,
        analysis: analyze(cobolSource),
        env: { cobc: t.cobc.ok ? t.cobc.version : 'not found', java: t.java.ok ? t.java.version : 'not found' },
        approvals: approvalsFor(job.sample),
      });
      // Keep a copy on disk so the report survives a server restart.
      const out = path.join(GENERATED, job.sample, 'reports', `${job.startedAt.replace(/[:.]/g, '-')}-${job.mode}-run${job.id}.html`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, html);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(html);
    }

    if (req.method === 'GET' && !parts[2]) {
      const { clients, events, ...rest } = job;
      return send(res, 200, { ...rest, eventCount: events.length });
    }
  }

  // Saved real Gemini run for a sample (read-only), so deploy/save-replays.js can copy it into the image.
  if (req.method === 'GET' && parts[0] === 'replays' && parts[1]) {
    sampleDir(parts[1]);
    const run = latestRun(parts[1]);
    if (!run || !run.javaSource) throw Object.assign(new Error('no saved Gemini run for this sample'), { status: 404 });
    return send(res, 200, run);
  }

  if (parts[0] === 'ghost') return ghostApi(req, res, parts.slice(1));
  if (parts[0] === 'shadow') return shadowApi(req, res, parts.slice(1));

  throw Object.assign(new Error('not found'), { status: 404 });
}

// ---------- Ghost Logic Eliminator (additive routes, off unless the user asks) ----------
// GET  /api/ghost                 the Ghost Logic demo programs (same shape as /api/samples)
// GET  /api/ghost/:id             scan a program: potential ghost logic with evidence (nothing is changed)
// POST /api/ghost/:id/eliminate   { approve: [ids], reject: [ids], reviewer } -> run: cleaned COBOL vs original COBOL
// POST /api/ghost/:id/modernize   { clean, fix } -> run: Gemini converts the cleaned COBOL, verified against the original
const ghostScans = new Map(); // sample id -> { hash, result }
async function ghostScan(id) {
  const dir = sampleDir(id);
  const { spec, cobolPath, cobolSource } = core.loadSample(dir);
  const hash = require('crypto').createHash('sha256').update(cobolSource).digest('hex');
  const cached = ghostScans.get(id);
  if (cached && cached.hash === hash) return cached.result;
  const coverage = await ghost.traceCoverage(cobolPath, spec.cases, core.runProc);
  const result = { id, program: spec.program, ...ghost.scan(cobolSource, { coverage }), sha256: hash };
  ghostScans.set(id, { hash, result });
  return result;
}
async function ghostApi(req, res, parts) {
  if (req.method === 'GET' && !parts[0]) return send(res, 200, ghostSampleIds().map((id) => ({ ...sampleSummary(id, path.join(GHOST_SAMPLES, id)), ghostDemo: true })));
  const id = parts[0];
  const dir = sampleDir(id);
  if (req.method === 'GET' && !parts[1]) return send(res, 200, await ghostScan(id));

  if (req.method === 'POST' && parts[1] === 'eliminate') {
    const body = await readBody(req);
    const scan = await ghostScan(id);
    const approve = Array.isArray(body.approve) ? body.approve.map(String) : [];
    const reject = Array.isArray(body.reject) ? body.reject.map(String) : [];
    const reviewer = String(body.reviewer || '').trim().slice(0, 80);
    const { cobolSource, spec } = core.loadSample(dir);
    const cleaned = ghost.eliminate(cobolSource, scan.findings, approve); // throws 400 on a bad selection
    const cleanId = new Date().toISOString().replace(/[:.]/g, '-');
    const outDir = path.join(GENERATED, id, 'ghost', cleanId);
    fs.mkdirSync(outDir, { recursive: true });
    const cleanedPath = path.join(outDir, `${spec.program}.cbl`);
    fs.writeFileSync(cleanedPath, cleaned.cleanedSource);
    const decision = { cleanId, reviewer: reviewer || null, approved: cleaned.eliminated, rejected: reject, removedLines: cleaned.removed.length, at: new Date().toISOString() };
    fs.writeFileSync(path.join(outDir, 'decisions.json'), JSON.stringify({ ...decision, findings: scan.findings, removed: cleaned.removed }, null, 2));
    const job = startJob({ sample: id, mode: 'ghost', ghost: decision }, async (emit) => {
      emit('ghost-clean', { ...decision, cleanedSource: cleaned.cleanedSource, removed: cleaned.removed });
      emit('stage', { stage: 'verify', round: 0 });
      // The existing verifier: original COBOL (the oracle) vs the cleaned COBOL, on every test case.
      const comparison = await core.verifyAsync(dir, cleanedPath, emit, { candidate: 'cobol' });
      const preserved = comparison.summary.passed === comparison.summary.total;
      const result = { ghost: { ...decision, preserved }, comparison };
      fs.writeFileSync(path.join(outDir, 'verification.json'), JSON.stringify(result, null, 2));
      emit('ghost-verified', { preserved, summary: comparison.summary, cleanId });
      return result;
    });
    return send(res, 202, { id: job.id, clean: cleanId });
  }

  if (req.method === 'POST' && parts[1] === 'modernize') {
    const body = await readBody(req);
    const cleanId = String(body.clean || '');
    const outDir = path.join(GENERATED, id, 'ghost', cleanId);
    if (!/^[0-9TZ-]+$/.test(cleanId) || !fs.existsSync(path.join(outDir, 'verification.json'))) throw Object.assign(new Error('run Eliminate and Verify first'), { status: 400 });
    const verification = JSON.parse(fs.readFileSync(path.join(outDir, 'verification.json'), 'utf8'));
    if (!verification.ghost.preserved) throw Object.assign(new Error('the cleaned COBOL did not match the original on every test, so it is not sent for modernization'), { status: 400 });
    if (!deploy.geminiStatus().usable) throw Object.assign(new Error(`${deploy.geminiStatus().message.split('.')[0]}. Ghost Logic cleaning and its COBOL-vs-COBOL verification above still ran for real.`), { status: 503 });
    deploy.guardLlm(req);
    const { spec } = core.loadSample(dir);
    const cleanedSource = fs.readFileSync(path.join(outDir, `${spec.program}.cbl`), 'utf8');
    const job = startJob({ sample: id, mode: 'convert', fix: !!body.fix, ghost: verification.ghost }, (emit) => core.convertAsync(dir, { fix: !!body.fix, cobolSource: cleanedSource, generate: deploy.trackedGenerate(gemini) }, emit));
    return send(res, 202, { id: job.id });
  }
  throw Object.assign(new Error('not found'), { status: 404 });
}

// ---------- Shadow Mode (additive routes; synthetic inputs only) ----------
// POST /api/shadow                   { run, count, seed } -> run: COBOL and that run's Java on a synthetic batch
// POST /api/shadow/:id/promote       { request } -> save a mismatch as a regression case (tests.json case format)
async function shadowApi(req, res, parts) {
  if (req.method === 'POST' && !parts[0]) {
    const body = await readBody(req);
    const source = jobs.get(String(body.run || ''));
    if (!source || source.mode === 'shadow' || source.mode === 'ghost') throw Object.assign(new Error('pick a finished verification run to shadow test'), { status: 400 });
    if (source.status !== 'done' || !source.result?.report) throw Object.assign(new Error('the run has to finish verification first'), { status: 400 });
    const javaEv = [...source.events].reverse().find((e) => e.type === 'java');
    if (!javaEv?.data?.source) throw Object.assign(new Error('that run has no Java translation'), { status: 400 });
    const dir = sampleDir(source.sample);
    const { spec, cobolSource } = core.loadSample(dir);
    const count = Math.max(1, Math.min(deploy.LIMITS.shadowMax, Number(body.count) || 200));
    const seed = Number.isFinite(Number(body.seed)) && body.seed !== '' && body.seed != null ? Number(body.seed) >>> 0 : 2026;
    const promoted = shadow.loadPromoted(GENERATED, source.sample);
    const synthetic = shadow.synthesize(spec, analyze(cobolSource), { count, seed });
    const cases = [...promoted.cases.map((c) => ({ ...c, regression: true })), ...synthetic];
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outDir = path.join(GENERATED, source.sample, 'shadow', stamp);
    fs.mkdirSync(outDir, { recursive: true });
    const javaPath = path.join(outDir, 'Main.java');
    fs.writeFileSync(javaPath, javaEv.data.source);
    const meta = { synthetic: true, seed, requests: synthetic.length, regression: promoted.cases.length, sourceRun: source.id, sourceMode: source.mode, sourceVerified: !!source.result.verified, model: javaEv.data.model || null };
    const job = startJob({ sample: source.sample, mode: 'shadow', shadow: meta }, async (emit) => {
      emit('shadow-start', { ...meta, total: cases.length });
      emit('stage', { stage: 'verify', round: 0 });
      // The existing verifier, fed the synthetic batch in place of the sample's test cases.
      const report = await core.verifyAsync(dir, javaPath, emit, { cases });
      const result = { shadow: { ...meta, ...shadow.summarize(report, cases) } };
      fs.writeFileSync(path.join(outDir, 'shadow.json'), JSON.stringify(result, null, 2));
      emit('shadow-done', { ...result.shadow, rows: undefined });
      return result;
    });
    return send(res, 202, { id: job.id });
  }
  if (req.method === 'POST' && parts[0] && parts[1] === 'promote') {
    const job = jobs.get(parts[0]);
    if (!job || job.mode !== 'shadow' || job.status !== 'done') throw Object.assign(new Error('unknown or unfinished shadow run'), { status: 404 });
    const body = await readBody(req);
    const row = job.result.shadow.rows.find((r) => r.id === String(body.request || ''));
    if (!row) throw Object.assign(new Error('unknown request'), { status: 404 });
    if (row.result === 'PASS') throw Object.assign(new Error('only a mismatch can be promoted'), { status: 400 });
    const { spec } = core.loadSample(sampleDir(job.sample));
    const saved = shadow.promote(GENERATED, job.sample, spec, row, `shadow run #${job.id}`);
    return send(res, 200, saved);
  }
  throw Object.assign(new Error('not found'), { status: 404 });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  if (rel === '/app') rel = '/app.html';
  const file = path.normalize(path.join(WEB, rel));
  if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname === '/healthz') return send(res, 200, { ok: true, uptime: Math.round(process.uptime()) });
    if (url.pathname.startsWith('/api/')) {
      deploy.guard(req, { jobs });
      await api(req, res, url);
    }
    else if (req.method === 'GET') serveStatic(req, res, url);
    else send(res, 405, { error: 'method not allowed' });
  } catch (e) {
    if (!res.headersSent && e.retryAfter) res.setHeader('Retry-After', String(e.retryAfter));
    if (!res.headersSent) send(res, e.status || 500, { error: e.message });
    else res.end();
  }
});

if (require.main === module) {
  const seeded = deploy.seedReplays(ROOT);
  if (seeded.length) console.log(`saved Gemini runs restored for: ${seeded.join(', ')}`);
  if (deploy.PUBLIC) {
    server.requestTimeout = 30000;
    server.headersTimeout = 15000;
  }
  const host = process.env.HOST || (deploy.PUBLIC ? '0.0.0.0' : undefined);
  server.listen(PORT, host, () => {
    console.log(`LegacyLift running at http://localhost:${PORT}  (app: http://localhost:${PORT}/app)${deploy.PUBLIC ? ' [public demo mode]' : ''}`);
    deploy.prewarm({
      ids: sampleIds(),
      dirFor: (id) => path.join(SAMPLES, id),
      latestRun,
      convert: (dir) => core.convertAsync(dir, { fix: true, generate: deploy.trackedGenerate(gemini) }),
    }).catch((e) => console.log(`prewarm stopped: ${e.message}`));
  });
}

module.exports = { server, jobs };
