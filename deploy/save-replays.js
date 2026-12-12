#!/usr/bin/env node
// Copy saved real Gemini runs into deploy/replays/<PROGRAM>/ so they ship with the image
// and Replay works on the public demo even with no API key on the host.
//
//   node deploy/save-replays.js                      from this checkout's generated/<P>/latest/
//   node deploy/save-replays.js https://<your-app>   from a running server (GET /api/replays/<P>)
//
// Then commit deploy/replays/ and push. Only real Gemini output is copied; nothing is invented.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'replays');
const ids = fs.readdirSync(path.join(ROOT, 'samples')).filter((d) => fs.existsSync(path.join(ROOT, 'samples', d, 'tests.json')));

function save(id, run) {
  if (!run || !run.javaSource || !Array.isArray(run.attempts) || !run.attempts.length) return console.log(`${id}: no saved Gemini run, skipped`);
  if (run.attempts.some((a) => /mock|fixture/i.test(a.model || ''))) return console.log(`${id}: not a real Gemini run (model ${run.attempts[0].model}), skipped`);
  const dir = path.join(OUT, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(run, null, 2));
  fs.writeFileSync(path.join(dir, 'Main.java'), run.javaSource);
  const s = run.report?.summary;
  console.log(`${id}: saved run ${run.runId} (${run.attempts[run.attempts.length - 1].model}${s ? `, ${s.passed}/${s.total}` : ''})`);
}

(async () => {
  const base = process.argv[2];
  for (const id of ids) {
    if (base) {
      const res = await fetch(`${base.replace(/\/$/, '')}/api/replays/${id}`);
      save(id, res.ok ? await res.json() : null);
    } else {
      const f = path.join(ROOT, 'generated', id, 'latest', 'run.json');
      save(id, fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
    }
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
