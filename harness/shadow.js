// Shadow Mode (safe simulation): run the legacy COBOL and the modernised Java side by
// side on a batch of SYNTHETIC requests and record every match and mismatch, the way a
// bank would shadow a new service before cutover. Nothing here touches real traffic
// and nothing is switched over.
//
// The batch is generated from the sample's own tests.json: each input stays within the
// range and decimal places of its test values, with extra requests near the test values
// and near the thresholds the analyzer found in the business rules. The comparison itself
// is the existing verifier (core.verifyAsync), fed these cases instead of tests.json.

const fs = require('fs');
const path = require('path');
const { canonical } = require('./verify');

// Small seeded PRNG, so a batch can be reproduced from its seed.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const decimalsOf = (v) => (String(v).split('.')[1] || '').length;
const isNum = (v) => /^[+-]?\d+(\.\d+)?$/.test(String(v).trim());

function synthesize(spec, analysis, { count = 200, seed = 2026 } = {}) {
  const rand = mulberry32(seed);
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const thresholds = [...new Set((analysis?.rules || []).flatMap((r) => (r.when || '').match(/\d+(?:\.\d+)?/g) || []).map(Number))];
  const dims = spec.inputs.map((name, i) => {
    const vals = spec.cases.map((c) => c.input[i]);
    if (!vals.every(isNum)) return { name, kind: 'text', vals };
    const nums = vals.map(Number);
    const dec = Math.max(...vals.map(decimalsOf));
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const unit = 10 ** -dec;
    const near = [...nums, ...thresholds.filter((t) => t >= min && t <= max)].flatMap((v) => [v - unit, v, v + unit]).filter((v) => v >= min && v <= max);
    return { name, kind: 'num', dec, min, max, near };
  });
  const gen = (d) => {
    if (d.kind === 'text') return pick(d.vals);
    let v;
    const r = rand();
    if (r < 0.3 && d.near.length) v = pick(d.near);
    else if (d.max <= 0 || d.min < 0) v = d.min + rand() * (d.max - d.min);
    else {
      // spread over orders of magnitude, like real balances and amounts
      const lo = Math.log1p(d.min);
      const hi = Math.log1p(d.max);
      v = Math.expm1(lo + rand() * (hi - lo));
    }
    v = Math.min(d.max, Math.max(d.min, v));
    return v.toFixed(d.dec);
  };
  const out = [];
  for (let i = 1; i <= count; i++) {
    out.push({ id: `R-${String(i).padStart(3, '0')}`, input: dims.map(gen), note: 'SYNTHETIC request' });
  }
  return out;
}

// Exact difference of two decimal strings (Java minus COBOL), as text.
function difference(cobol, java) {
  const a = canonical(cobol);
  const b = canonical(java);
  if (!isNum(a) || !isNum(b)) return null;
  // keep the printed precision, so 3500.00 vs 3499.90 reads -0.10, not -0.1
  const scale = Math.max(decimalsOf(a), decimalsOf(b), decimalsOf(String(cobol).trim().replace(/[+-]$/, '')), decimalsOf(String(java).trim().replace(/[+-]$/, '')));
  const toInt = (s) => {
    const neg = s.startsWith('-');
    const [i, f = ''] = s.replace(/^[+-]/, '').split('.');
    const n = BigInt(i + f.padEnd(scale, '0'));
    return neg ? -n : n;
  };
  let d = toInt(b) - toInt(a);
  const neg = d < 0n;
  if (neg) d = -d;
  let s = d.toString().padStart(scale + 1, '0');
  if (scale) s = `${s.slice(0, -scale)}.${s.slice(-scale)}`;
  return (neg ? '-' : '+') + s;
}

function summarize(report, cases) {
  const byId = Object.fromEntries(cases.map((c) => [c.id, c]));
  const rows = report.cases.map((c) => ({
    id: c.id,
    input: c.input,
    regression: !!byId[c.id]?.regression,
    note: byId[c.id]?.note || '',
    result: c.result,
    cobol: c.cobol,
    java: c.java,
    reason: c.reason,
    diffs: (c.diffs || []).map((d) => ({ ...d, difference: d.java === undefined ? null : difference(d.cobol, d.java) })),
  }));
  const matches = rows.filter((r) => r.result === 'PASS').length;
  const total = rows.length;
  return {
    total,
    matches,
    mismatches: rows.filter((r) => r.result === 'FAIL').length,
    errors: rows.filter((r) => r.result === 'UNVERIFIED').length,
    agreement: total ? Math.round((matches / total) * 1000) / 10 : 0,
    compile: report.compile,
    rows,
  };
}

// Promoted regression cases are kept next to the run records, in the tests.json format,
// so the sample's own tests.json is never edited. Every later shadow run replays them first.
function promotedFile(generatedDir, id) {
  return path.join(generatedDir, id, 'promoted-tests.json');
}
function loadPromoted(generatedDir, id) {
  const f = promotedFile(generatedDir, id);
  try {
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { cases: [] };
  } catch {
    return { cases: [] };
  }
}
function promote(generatedDir, id, spec, row, origin) {
  const file = promotedFile(generatedDir, id);
  const data = loadPromoted(generatedDir, id);
  const doc = { program: spec.program, inputs: spec.inputs, outputs: spec.outputs, cases: data.cases || [] };
  const existing = doc.cases.find((c) => c.input.join('|') === row.input.join('|'));
  const rel = path.relative(path.join(generatedDir, '..'), file).split(path.sep).join('/');
  if (existing) return { case: existing, file: rel, count: doc.cases.length, duplicate: true };
  const diff = row.diffs.map((d) => `${d.name} COBOL ${d.cobol} vs Java ${d.java ?? '(missing)'}`).join('; ');
  const c = { id: `P-${String(doc.cases.length + 1).padStart(2, '0')}`, input: row.input, note: `promoted from ${origin}, synthetic request ${row.id}: ${diff || row.reason}` };
  doc.cases.push(c);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(doc, null, 2));
  return { case: c, file: rel, count: doc.cases.length, duplicate: false };
}

module.exports = { synthesize, summarize, difference, loadPromoted, promote, mulberry32 };
