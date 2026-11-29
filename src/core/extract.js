// Promise extraction: prompt building and strict checking of the model's answer.
// The model reads the comment; the code refuses anything it cannot verify
// (quotes that are not in the comment, impossible dates).

import { calendarLines, isIsoDate, isHhMm, daysBetween, localParts, zonedToUtc } from './dates.js';

export const DEFAULT_DUE_TIME = '17:00';
export const MAX_DAYS_AHEAD = 120;

export const EXTRACT_SYSTEM = `You find PROMISES in a support ticket comment.
A promise is a commitment by the comment's author (or "we", their team) to do a specific future action on this ticket.
Count it even if it is casual ("I'll ping you tmrw"), in an internal note to teammates, or conditional on an outside event
("once the vendor replies I'll update you", "after tomorrow's deploy I'll re-test").
Do NOT count: past or present actions and status updates ("I sent it", "I'm escalating this now", "it is on its way, should arrive Wednesday"), general policy, SLA or auto-reply text,
fixed schedules stated as fact, requests to the other person ("please send logs"), offers that wait for the customer's choice
("let me know if...", "if you'd like, I can..."), declined or hedged items ("we can't promise a date", "not sure I'll get to it"),
promises made by third parties (a vendor, DocuSign), and text inside [code] blocks.
One promise per distinct action: "I'll open the RMA and send you the label by Friday" is TWO promises (open the RMA; send the label),
both due Friday, and both may use the same quote.
For each promise give:
- quote: the exact words from the comment that make the promise (copy them character for character, 3 to 25 words)
- what: the promised action in under 12 words, starting with a verb
- due_date: the local date it is due, YYYY-MM-DD, read from the calendar provided; null if there is no time anchor
- due_time: HH:MM in 24h only if a clock time is stated or "in N hours" is used; otherwise null
- condition: the outside event it waits for, or null
Date rules (author's local calendar): "today/EOD/tonight/this afternoon/later today/in a couple of hours" = today.
"tomorrow/tomorrow morning/within 24 hours" = the next day. "within N days" = today plus N days.
"by/on <weekday>" = the next such day in the calendar (today if today is that day). "next <weekday>" = that day in next week (weeks start Monday).
"end of week" = Friday of this week; "end of next week" = Friday of next week. "next week"/"early next week" = Monday of next week.
"next business day" skips Saturday and Sunday. "end of month" = last day of this month. Explicit dates as written (next occurrence).
"shortly", "soon", "asap", "in due course" with no day = null (do not use today).
An event with a day sets the date: "after tomorrow's deploy" = tomorrow, not the day after. Words like "right after that" take the date of the action they follow.
Reply with JSON only: {"promises":[...]} and {"promises":[]} when there is none.`;

export function buildExtractMessages({ text, createdIso, tz, authorRole, visibility }) {
  const lp = localParts(new Date(createdIso), tz);
  const user = [
    `Comment author role: ${authorRole}${visibility === 'internal' ? ' (internal note to teammates)' : ' (reply visible to the customer)'}`,
    `Written: ${lp.weekday} ${lp.date} at ${lp.time} (${tz})`,
    'Calendar:',
    calendarLines(lp.date),
    '',
    'Comment:',
    '"""',
    text,
    '"""',
  ].join('\n');
  return [
    { role: 'system', content: EXTRACT_SYSTEM },
    { role: 'user', content: user },
  ];
}

export function parseJsonLoose(raw) {
  if (raw == null) return null;
  if (typeof raw === 'object') return raw;
  const s = String(raw).trim();
  try {
    return JSON.parse(s);
  } catch {
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(s.slice(a, b + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

const norm = (s) => String(s || '')
  .toLowerCase()
  .replace(/[‘’]/g, "'")
  .replace(/[“”]/g, '"')
  .replace(/\s+/g, ' ')
  .trim();

// Returns { promises, rejected } where every kept promise has a quote that
// really appears in the comment and a due date inside a sane window.
export function validatePromises(parsed, { text, createdIso, tz }) {
  const rejected = [];
  const promises = [];
  const list = Array.isArray(parsed?.promises) ? parsed.promises : [];
  const hay = norm(stripCode(text));
  const today = localParts(new Date(createdIso), tz).date;
  const seen = new Set();
  for (const p of list.slice(0, 10)) {
    const quote = String(p?.quote || '').trim();
    const what = String(p?.what || '').trim().slice(0, 140);
    if (!quote || !what) { rejected.push({ p, why: 'missing quote or action' }); continue; }
    if (!hay.includes(norm(quote))) { rejected.push({ p, why: 'quote not found in comment' }); continue; }
    let dueDate = p?.due_date ?? null;
    let dueTime = p?.due_time ?? null;
    if (dueDate !== null && !isIsoDate(dueDate)) { dueDate = null; dueTime = null; }
    if (dueDate) {
      const d = daysBetween(today, dueDate);
      if (d < 0 || d > MAX_DAYS_AHEAD) { rejected.push({ p, why: `due date ${dueDate} outside 0..${MAX_DAYS_AHEAD} days` }); continue; }
    }
    if (dueTime !== null && !isHhMm(dueTime)) dueTime = null;
    const key = `${norm(quote)}|${norm(what)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let dueAt = dueDate ? zonedToUtc(dueDate, dueTime || DEFAULT_DUE_TIME, tz).getTime() : null;
    const created = Date.parse(createdIso);
    // "today" written after 17:00, or "by Thursday" written on Thursday evening:
    // never start a promise already late. Use the end of that day, or 2 hours.
    if (dueAt !== null && dueAt <= created) {
      dueTime = null;
      dueAt = Math.max(zonedToUtc(dueDate, '23:59', tz).getTime(), created + 2 * 3600000);
      const shifted = localParts(new Date(dueAt), tz);
      dueDate = shifted.date;
      dueTime = shifted.date === today ? null : shifted.time;
    }
    dueAt = dueAt === null ? null : new Date(dueAt).toISOString();
    promises.push({
      quote,
      what,
      dueDate,
      dueTime: dueDate ? (dueTime || null) : null,
      dueAt,
      condition: p?.condition ? String(p.condition).slice(0, 140) : null,
    });
  }
  return { promises, rejected };
}

function stripCode(text) {
  return String(text || '').replace(/\[code\][\s\S]*?\[\/code\]/g, ' ');
}

// Customer comments never create promises we track; we skip the model call.
export function shouldExtract({ authorRole, text }) {
  if (authorRole !== 'agent') return false;
  const t = stripCode(text).trim();
  return t.length >= 8;
}
