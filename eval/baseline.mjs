// Rule-based baseline: what you get without a model. Finds "I'll / we will ..."
// sentences and maps a few time words to dates. Used only to show how much the
// model adds; the app does not use it.

import { addDays, localParts, weekdayOf } from '../src/core/dates.js';

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const CUE = /\b(i'll|i will|we'll|we will|i'm going to|we're going to|i am going to|will get back|will follow up)\b/i;

function dateFor(sentence, today) {
  const s = sentence.toLowerCase();
  if (/\b(today|eod|end of day|tonight|this afternoon|later today)\b/.test(s)) return today;
  if (/\btomorrow\b/.test(s)) return addDays(today, 1);
  for (const d of DAYS) {
    if (s.includes(d)) {
      for (let i = 0; i < 7; i += 1) {
        const ds = addDays(today, i);
        if (weekdayOf(ds).toLowerCase() === d) return ds;
      }
    }
  }
  if (/\bnext week\b/.test(s)) {
    for (let i = 1; i <= 7; i += 1) { const ds = addDays(today, i); if (weekdayOf(ds) === 'Monday') return ds; }
  }
  return null;
}

export function baselineExtract({ text, createdIso, tz }) {
  const today = localParts(new Date(createdIso), tz).date;
  const sentences = String(text).replace(/\[code\][\s\S]*?\[\/code\]/g, ' ').split(/(?<=[.!?])\s+|\n+/);
  return sentences.filter((s) => CUE.test(s)).map((s) => ({ quote: s.trim(), what: s.trim(), dueDate: dateFor(s, today) }));
}
