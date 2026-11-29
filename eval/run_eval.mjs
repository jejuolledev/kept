// Measures promise finding on hand-labelled comments the prompt was never tuned on.
// Usage: node eval/run_eval.mjs dev|test [--baseline-only]
// The app itself calls Forge LLM (Claude) inside Atlassian. Forge LLM cannot be
// called from a laptop, so this script sends the SAME messages to a stand-in model
// through the OpenAI API (key from OPENAI_API_KEY or OPENAI_ENV_FILE) and then runs
// the SAME validation code. Numbers are therefore for the stand-in model.

import fs from 'node:fs';
import path from 'node:path';
import { buildExtractMessages, parseJsonLoose, shouldExtract, validatePromises } from '../src/core/extract.js';
import { zonedToUtc } from '../src/core/dates.js';
import { baselineExtract } from './baseline.mjs';

const split = process.argv[2] || 'dev';
const baselineOnly = process.argv.includes('--baseline-only');
const MODEL = process.env.EVAL_MODEL || 'gpt-4.1-mini';
const here = path.dirname(new URL(import.meta.url).pathname);
const items = fs.readFileSync(path.join(here, 'data', `${split}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

function apiKey() {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  const f = process.env.OPENAI_ENV_FILE;
  if (!f) return null;
  const line = fs.readFileSync(f, 'utf8').split('\n').find((l) => l.startsWith('OPENAI_API_KEY='));
  return line ? line.slice('OPENAI_API_KEY='.length).trim().replace(/^["']|["']$/g, '') : null;
}

let usage = { input: 0, output: 0 };
async function callModel(messages, key) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, messages, temperature: 0, response_format: { type: 'json_object' }, max_tokens: 600 }),
    });
    if (res.ok) {
      const j = await res.json();
      usage.input += j.usage?.prompt_tokens || 0;
      usage.output += j.usage?.completion_tokens || 0;
      return j.choices[0].message.content;
    }
    await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
  throw new Error('model call failed 3 times');
}

const STOP = new Set('the a an to of and for on in your you we i ll will be by with it this that our us me my is are at as up'.split(' '));
const words = (s) => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
function overlap(a, b) {
  const A = words(a); const B = words(b);
  let n = 0; A.forEach((w) => { if (B.has(w)) n += 1; });
  return n / Math.max(1, Math.min(A.size, B.size));
}

// Greedy one-to-one matching inside an item by word overlap of the action.
function match(gold, pred) {
  const pairs = [];
  gold.forEach((g, gi) => pred.forEach((p, pi) => pairs.push({ gi, pi, s: overlap(g.what, `${p.what} ${p.quote}`) })));
  pairs.sort((a, b) => b.s - a.s);
  const ug = new Set(); const up = new Set(); const out = [];
  for (const x of pairs) {
    if (x.s <= 0 || ug.has(x.gi) || up.has(x.pi)) continue;
    ug.add(x.gi); up.add(x.pi); out.push(x);
  }
  // Leftovers in an item with exactly one gold and one prediction still pair up (wording differs).
  if (gold.length === 1 && pred.length === 1 && out.length === 0) out.push({ gi: 0, pi: 0, s: 0 });
  return out;
}

function score(rows) {
  let tpItem = 0, fpItem = 0, fnItem = 0, tnItem = 0, goldN = 0, predN = 0, matched = 0, dateOk = 0;
  const misses = [];
  for (const r of rows) {
    const g = r.gold; const p = r.pred;
    goldN += g.length; predN += p.length;
    if (g.length && p.length) tpItem += 1; else if (!g.length && p.length) fpItem += 1; else if (g.length && !p.length) fnItem += 1; else tnItem += 1;
    const m = match(g, p);
    matched += m.length;
    for (const x of m) if ((g[x.gi].due_date || null) === (p[x.pi].dueDate || null)) dateOk += 1;
    if (m.length !== g.length || m.length !== p.length || m.some((x) => (g[x.gi].due_date || null) !== (p[x.pi].dueDate || null))) misses.push(r.id);
  }
  const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);
  return {
    items: rows.length,
    itemLevel: { tp: tpItem, fp: fpItem, fn: fnItem, tn: tnItem, accuracy: pct(tpItem + tnItem, rows.length), precision: pct(tpItem, tpItem + fpItem), recall: pct(tpItem, tpItem + fnItem) },
    promiseLevel: { gold: goldN, predicted: predN, matched, precision: pct(matched, predN), recall: pct(matched, goldN) },
    dueDate: { correctAmongMatched: dateOk, matched, accuracy: pct(dateOk, matched), correctOfAllGold: pct(dateOk, goldN) },
    missIds: misses,
  };
}

async function main() {
  const key = baselineOnly ? null : apiKey();
  if (!baselineOnly && !key) throw new Error('Set OPENAI_API_KEY or OPENAI_ENV_FILE, or pass --baseline-only');
  const rowsModel = []; const rowsBase = []; const raw = [];
  for (const it of items) {
    const createdIso = zonedToUtc(it.created.slice(0, 10), it.created.slice(11, 16), it.author_tz).toISOString();
    const ctx = { text: it.text, createdIso, tz: it.author_tz };
    rowsBase.push({ id: it.id, gold: it.promises, pred: it.author_role === 'agent' ? baselineExtract(ctx) : [] });
    if (baselineOnly) continue;
    let pred = [];
    let answer = null;
    if (shouldExtract({ authorRole: it.author_role, text: it.text })) {
      answer = await callModel(buildExtractMessages({ ...ctx, authorRole: 'agent', visibility: it.visibility }), key);
      pred = validatePromises(parseJsonLoose(answer), ctx).promises;
    }
    raw.push({ id: it.id, answer, pred });
    rowsModel.push({ id: it.id, gold: it.promises, pred });
  }
  const out = { split, model: baselineOnly ? null : MODEL, at: new Date().toISOString(), baseline: score(rowsBase) };
  if (!baselineOnly) {
    out.kept = score(rowsModel);
    out.tokens = usage;
  }
  fs.mkdirSync(path.join(here, 'out'), { recursive: true });
  fs.writeFileSync(path.join(here, 'out', `result_${split}${baselineOnly ? '_baseline' : ''}.json`), JSON.stringify(out, null, 2));
  if (!baselineOnly) fs.writeFileSync(path.join(here, 'out', `answers_${split}.jsonl`), raw.map((r) => JSON.stringify(r)).join('\n'));
  const line = (name, r) => `${name}: comments right ${r.itemLevel.tp + r.itemLevel.tn}/${r.items}, promises found ${r.promiseLevel.matched}/${r.promiseLevel.gold} (+${r.promiseLevel.predicted - r.promiseLevel.matched} extra), due dates right ${r.dueDate.correctAmongMatched}/${r.promiseLevel.gold}`;
  console.log(line('rules baseline', out.baseline));
  if (out.kept) console.log(line(`kept (${MODEL})`, out.kept));
  console.log(`full result: eval/out/result_${split}${baselineOnly ? '_baseline' : ''}.json (missIds lists the items that were not fully right)`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
