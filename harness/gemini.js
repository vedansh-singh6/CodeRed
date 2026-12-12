// Minimal Gemini REST client (no SDK dependency).
// Reads GEMINI_API_KEY from the environment or from a .env file in the repo root.

const fs = require('fs');
const path = require('path');

const DEFAULT_MODEL = 'gemini-3.8-flash';
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

function loadDotEnv() {
  const file = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

function config() {
  loadDotEnv();
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not set. Create a free key at https://aistudio.google.com/apikey, then either ' +
        'set it as a user environment variable or put GEMINI_API_KEY=... in a .env file in the repo root.'
    );
  }
  return { apiKey, model: process.env.GEMINI_MODEL || DEFAULT_MODEL };
}

// messages: [{ role: 'user' | 'model', text }]
async function generate(messages, { system } = {}) {
  const { apiKey, model } = config();
  const body = {
    contents: messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
    generationConfig: { temperature: 0 },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };

  const res = await fetch(`${API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error ? `${data.error.code} ${data.error.status}: ${data.error.message}` : `HTTP ${res.status}`;
    throw Object.assign(new Error(`Gemini request failed (${model}): ${msg}`), { geminiStatus: res.status });
  }
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text) throw new Error(`Gemini returned no text (finishReason: ${data.candidates?.[0]?.finishReason || 'unknown'})`);
  return { text, model };
}

module.exports = { generate, config, DEFAULT_MODEL };
