// Did a later comment deliver an open promise? The model answers; the code
// accepts a "kept" only with evidence that is really in the new comment.

import { parseJsonLoose } from './extract.js';

export const FULFIL_SYSTEM = `You check whether a new support ticket comment DELIVERS any of the author's open promises.
Delivered means the comment itself does the promised thing or reports that it is done
(e.g. promise "send the revised quote" and the comment says "attached is the revised quote").
Saying it will happen later, asking for more time, or only mentioning the topic is NOT delivered.
Reply with JSON only: {"kept":[{"id":"<promise id>","evidence":"exact words from the new comment, 3 to 25 words"}]}.
Use {"kept":[]} when nothing is delivered.`;

export function buildFulfilMessages({ open, text }) {
  const list = open.map((p) => `- id ${p.id}: "${p.what}" (said: "${p.quote}")`).join('\n');
  return [
    { role: 'system', content: FULFIL_SYSTEM },
    { role: 'user', content: `Open promises:\n${list}\n\nNew comment by the same author:\n"""\n${text}\n"""` },
  ];
}

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

export function validateKept(raw, { open, text }) {
  const parsed = parseJsonLoose(raw);
  const ids = new Set(open.map((p) => p.id));
  const hay = norm(text);
  const kept = [];
  for (const k of Array.isArray(parsed?.kept) ? parsed.kept : []) {
    const id = String(k?.id || '');
    const ev = String(k?.evidence || '').trim();
    if (!ids.has(id) || !ev || !hay.includes(norm(ev))) continue;
    if (kept.some((x) => x.id === id)) continue;
    kept.push({ id, evidence: ev });
  }
  return kept;
}
