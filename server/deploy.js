// Public-hosting helpers for LegacyLift AI (additive; the local `npm start` behaviour is unchanged).
//
// - Gemini availability: the key comes only from the host's environment (GEMINI_API_KEY).
//   With no key, or a key Google rejects (401/403/invalid), live conversion falls back to the
//   saved real Gemini run for that sample (Replay), which is still compiled and executed for real.
// - Saved Gemini runs: deploy/replays/<PROGRAM>/{run.json,Main.java} are copied into
//   generated/<PROGRAM>/latest/ at startup when that sample has no saved run yet.
//   With PREWARM_REPLAYS=1 and a working key, samples that still have none get one real
//   Gemini run in the background at startup, so Replay works after a fresh deploy.
// - Abuse protection (only when PUBLIC_DEMO=1): per-IP rate limits, a cap on concurrent runs,
//   request size limit, and pruning of old finished runs from memory.

const fs = require('fs');
const path = require('path');

const PUBLIC = process.env.PUBLIC_DEMO === '1';
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const LIMITS = {
  actionsPerWindow: num(process.env.RATE_ACTIONS_PER_10MIN, 40), // any POST that starts work, per IP
  llmPerWindow: num(process.env.RATE_LLM_PER_10MIN, 6), // live Gemini conversions, per IP
  llmPerHourGlobal: num(process.env.RATE_LLM_PER_HOUR, 60), // live Gemini conversions, whole server
  maxRunning: num(process.env.MAX_CONCURRENT_RUNS, 3),
  maxBody: num(process.env.MAX_BODY_BYTES, 64 * 1024),
  keepJobs: num(process.env.KEEP_FINISHED_RUNS, 200),
  shadowMax: num(process.env.SHADOW_MAX_REQUESTS, PUBLIC ? 200 : 500), // Shadow Mode batch size cap
};
const WINDOW = 10 * 60 * 1000;

// ---------- Gemini availability ----------
let keyRejected = null; // { at, message } once Google rejects the key
let transient = null; // { at, message } for quota / outage, cleared after a minute

function hasKey() {
  return !!process.env.GEMINI_API_KEY;
}
function isAuthError(e) {
  const s = e.geminiStatus;
  return s === 401 || s === 403 || /API[_ ]KEY[_ ]INVALID|API key not valid|UNAUTHENTICATED|PERMISSION_DENIED/i.test(e.message || '');
}
function noteGeminiFailure(e) {
  if (isAuthError(e)) keyRejected = { at: Date.now(), message: e.message };
  else transient = { at: Date.now(), message: e.message };
}
function noteGeminiSuccess() {
  keyRejected = null;
  transient = null;
}
// Re-check a rejected key every 10 minutes (it may have been replaced on the host).
function geminiStatus() {
  if (!hasKey()) return { usable: false, reason: 'missing', message: 'Live Gemini is off on this public demo (no API key on the server). Replay shows a saved real Gemini run, executed for real.' };
  if (keyRejected && Date.now() - keyRejected.at < 10 * 60 * 1000) return { usable: false, reason: 'rejected', message: 'The Gemini key on this server was rejected, so live conversion is paused. Replay shows a saved real Gemini run, executed for real.' };
  if (transient && Date.now() - transient.at < 60 * 1000) return { usable: true, reason: 'busy', message: 'Gemini was busy a moment ago; if it fails again the saved run is replayed.' };
  return { usable: true, reason: 'ok', message: '' };
}
function fallbackMessage(e) {
  if (!e) return geminiStatus().message;
  if (isAuthError(e)) return 'The Gemini key on this server was rejected, so this run replays the saved real Gemini translation instead. Both programs are still compiled and executed for real.';
  return 'Gemini did not answer just now (quota or outage), so this run replays the saved real Gemini translation instead. Both programs are still compiled and executed for real.';
}

// Wrap gemini.generate so failures can be told apart from compiler/runtime failures.
function trackedGenerate(gemini) {
  return async (...args) => {
    try {
      const r = await gemini.generate(...args);
      noteGeminiSuccess();
      return r;
    } catch (e) {
      e.fromGemini = true;
      noteGeminiFailure(e);
      throw e;
    }
  };
}

// ---------- saved Gemini runs ----------
function seedReplays(root) {
  const src = path.join(root, 'deploy', 'replays');
  if (!fs.existsSync(src)) return [];
  const seeded = [];
  for (const id of fs.readdirSync(src)) {
    const from = path.join(src, id);
    if (!fs.existsSync(path.join(from, 'run.json')) || !fs.existsSync(path.join(from, 'Main.java'))) continue;
    const to = path.join(root, 'generated', id, 'latest');
    if (fs.existsSync(path.join(to, 'run.json'))) continue;
    fs.mkdirSync(to, { recursive: true });
    fs.copyFileSync(path.join(from, 'run.json'), path.join(to, 'run.json'));
    fs.copyFileSync(path.join(from, 'Main.java'), path.join(to, 'Main.java'));
    seeded.push(id);
  }
  return seeded;
}

async function prewarm({ ids, dirFor, latestRun, convert, log = console.log }) {
  if (process.env.PREWARM_REPLAYS !== '1' || !hasKey()) return;
  for (const id of ids) {
    if (latestRun(id)) continue;
    if (!geminiStatus().usable) return;
    try {
      log(`prewarm: real Gemini run for ${id}`);
      const r = await convert(dirFor(id));
      log(`prewarm: ${id} ${r.verified ? 'verified' : 'not verified'} (${r.report?.summary?.passed}/${r.report?.summary?.total})`);
    } catch (e) {
      log(`prewarm: ${id} failed: ${e.message}`);
      if (e.fromGemini) return;
    }
  }
}

// ---------- abuse protection ----------
const hits = new Map(); // key -> [timestamps]
function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket.remoteAddress || 'unknown';
}
function take(key, limit, windowMs) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (list.length >= limit) {
    hits.set(key, list);
    return Math.ceil((windowMs - (now - list[0])) / 1000);
  }
  list.push(now);
  hits.set(key, list);
  return 0;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (!v.some((t) => now - t < 60 * 60 * 1000)) hits.delete(k);
}, 5 * 60 * 1000).unref();

function tooMany(msg, retry) {
  return Object.assign(new Error(msg), { status: 429, retryAfter: retry });
}

// Called before every /api/ request. Throws a 413/429 error to reject it.
function guard(req, { jobs }) {
  if (!PUBLIC || req.method !== 'POST') return;
  const len = Number(req.headers['content-length'] || 0);
  if (len > LIMITS.maxBody) throw Object.assign(new Error('request too large'), { status: 413 });
  const ip = clientIp(req);
  let running = 0;
  for (const j of jobs.values()) if (j.status === 'running') running++;
  if (running >= LIMITS.maxRunning) throw tooMany('The demo server is busy running other verifications. Please try again in a few seconds.', 5);
  let retry = take(`a:${ip}`, LIMITS.actionsPerWindow, WINDOW);
  if (retry) throw tooMany(`Too many runs from your address. Please wait ${retry}s.`, retry);
}
// Called for requests that will call Gemini (live convert, Ghost modernize).
function guardLlm(req) {
  if (!PUBLIC || !geminiStatus().usable) return; // no live call will be made: it replays instead
  const retry = take(`l:${clientIp(req)}`, LIMITS.llmPerWindow, WINDOW) || take('l:global', LIMITS.llmPerHourGlobal, 60 * 60 * 1000);
  if (retry) throw tooMany(`Live Gemini conversions are rate limited on this public demo. Please wait ${retry}s, or use "Replay saved Gemini run".`, retry);
}

// Keep memory bounded: drop the oldest finished runs.
function pruneJobs(jobs) {
  if (!PUBLIC) return;
  const finished = [...jobs.values()].filter((j) => j.status !== 'running');
  for (const j of finished.slice(0, Math.max(0, finished.length - LIMITS.keepJobs))) jobs.delete(j.id);
}

module.exports = { PUBLIC, LIMITS, hasKey, geminiStatus, fallbackMessage, trackedGenerate, noteGeminiFailure, seedReplays, prewarm, guard, guardLlm, pruneJobs, clientIp };
