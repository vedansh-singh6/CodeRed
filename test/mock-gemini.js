// Preload (node -r) that replaces fetch with a fake Gemini, for offline tests.
// First call returns the wrong INTCALC translation (HALF_UP), later calls the correct one.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', 'samples', 'INTCALC');
const replies = [fs.readFileSync(path.join(root, 'buggy', 'Main.java'), 'utf8'), fs.readFileSync(path.join(root, 'Main.java'), 'utf8')];
let calls = 0;
global.fetch = async (url, opts) => {
  const body = JSON.parse(opts.body);
  if (!opts.headers['x-goog-api-key']) throw new Error('missing api key header');
  if (!body.systemInstruction) throw new Error('missing system instruction');
  const text = '```java\n' + replies[Math.min(calls++, replies.length - 1)] + '```';
  return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) };
};
