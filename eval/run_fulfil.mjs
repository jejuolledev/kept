// Measures "did this new comment deliver an open promise?" on 40 hand-labelled
// cases never used for tuning. Same messages and checks as the app; the model is a
// stand-in reached through the OpenAI API (see run_eval.mjs for why).
import fs from 'node:fs';
import path from 'node:path';
import { buildFulfilMessages, validateKept } from '../src/core/fulfil.js';

const MODEL = process.env.EVAL_MODEL || 'gpt-4.1-mini';
const here = path.dirname(new URL(import.meta.url).pathname);
const items = fs.readFileSync(path.join(here, 'data', 'fulfil_test.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const f = process.env.OPENAI_ENV_FILE;
const key = process.env.OPENAI_API_KEY || (f && (fs.readFileSync(f, 'utf8').split('\n').find((l) => l.startsWith('OPENAI_API_KEY=')) || '').slice(15).trim().replace(/^["']|["']$/g, ''));
if (!key) { console.error('Set OPENAI_API_KEY or OPENAI_ENV_FILE'); process.exit(1); }
let tp = 0, fp = 0, fn = 0, exact = 0; const usage = { input: 0, output: 0 }; const misses = [];
for (const it of items) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, messages: buildFulfilMessages({ open: it.open, text: it.text }), temperature: 0, response_format: { type: 'json_object' }, max_tokens: 300 }),
  });
  const j = await res.json();
  usage.input += j.usage?.prompt_tokens || 0; usage.output += j.usage?.completion_tokens || 0;
  const got = new Set(validateKept(j.choices?.[0]?.message?.content, { open: it.open, text: it.text }).map((k) => k.id));
  const want = new Set(it.kept);
  got.forEach((id) => (want.has(id) ? tp++ : fp++));
  want.forEach((id) => { if (!got.has(id)) fn++; });
  const same = got.size === want.size && [...got].every((x) => want.has(x));
  if (same) exact++; else misses.push(it.id);
}
const pct = (a, b) => Math.round((1000 * a) / b) / 10;
const out = { model: MODEL, items: items.length, exactItems: exact, exactPct: pct(exact, items.length), tp, fp, fn, precision: pct(tp, tp + fp), recall: pct(tp, tp + fn), tokens: usage, misses };
fs.writeFileSync(path.join(here, 'out', 'result_fulfil.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out));
