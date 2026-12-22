// Moving a promise's deadline. The new deadline is worked out by code, in the
// time zone of the person who made the promise, never by a model.

import { addDays, isIsoDate, localParts, weekdayOf, zonedToUtc } from './dates.js';
import { DEFAULT_DUE_TIME, MAX_DAYS_AHEAD } from './extract.js';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad = (n) => String(n).padStart(2, '0');
const dayIndex = (word) => DAYS.findIndex((d) => d === word || d.slice(0, 3) === word || (word.length > 3 && d.startsWith(word)));
const monthIndex = (word) => MONTHS.findIndex((m) => m === word || m.slice(0, 3) === word || (word === 'sept' && m === 'september'));

// "Dec 22, 21:35" from a local date and time.
export function shortWhen(dueDate, dueTime) {
  if (!isIsoDate(dueDate)) return null;
  const [, m, d] = dueDate.split('-').map(Number);
  return `${MONTH_SHORT[m - 1]} ${d}, ${dueTime || DEFAULT_DUE_TIME}`;
}

// Pulls a clock time out of the text. Returns { time, rest }.
function takeTime(s) {
  let m = s.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/);
  if (m) {
    let h = Number(m[1]);
    const min = Number(m[2] || 0);
    if (h < 1 || h > 12 || min > 59) return { bad: true };
    if (m[3] === 'pm' && h !== 12) h += 12;
    if (m[3] === 'am' && h === 12) h = 0;
    return { time: `${pad(h)}:${pad(min)}`, rest: s.replace(m[0], ' ') };
  }
  m = s.match(/\b(\d{1,2}):(\d{2})\b/);
  if (m) {
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h > 23 || min > 59) return { bad: true };
    return { time: `${pad(h)}:${pad(min)}`, rest: s.replace(m[0], ' ') };
  }
  const words = [
    [/\bnoon\b|\bmidday\b/, '12:00'],
    [/\bmorning\b/, '12:00'],
    [/\b(end of (the )?day|eod|cob|close of business|afternoon)\b/, DEFAULT_DUE_TIME],
  ];
  for (const [re, time] of words) {
    if (re.test(s)) return { time, rest: s.replace(re, ' ') };
  }
  return { time: null, rest: s };
}

// Understands a small, fixed set of deadline phrases:
//   2026-12-23, 2026-12-23 10:00, 2026-12-23T10:00, 2026-12-23T01:00:00Z
//   today 5pm, tonight, tomorrow, tomorrow 10am, day after tomorrow
//   friday, fri 3pm, next monday, dec 23, 23 december 14:30
//   10am (today if still ahead, otherwise tomorrow), in 3 hours, in 2 days
// A day without a time means 17:00, the same default the comment reader uses.
// Anything else is refused with a message that says what to send instead.
export function parseNewDue(input, { now = new Date(), tz = 'UTC' } = {}) {
  const raw = String(input ?? '').trim();
  const here = localParts(now, tz);
  const hint = `Give the new deadline as YYYY-MM-DD HH:MM in ${tz} (it is now ${here.weekday} ${here.date} ${here.time} there), or as "tomorrow 10am", "Friday 3pm", "in 3 hours".`;
  if (!raw) return { ok: false, error: `No new deadline given. ${hint}` };
  const fail = () => ({ ok: false, error: `Could not read "${raw.slice(0, 60)}" as a deadline. ${hint}` });

  let date = null;
  let time = null;
  let instant = null;

  const iso = raw.match(/^(\d{4}-\d{2}-\d{2})(?:[T ]\s*(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i);
  if (iso) {
    if (!isIsoDate(iso[1])) return fail();
    if (iso[4] && iso[2] !== undefined) {
      // A full instant with an offset is taken as written.
      const off = iso[4].toUpperCase() === 'Z' ? 'Z' : iso[4].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
      const t = Date.parse(`${iso[1]}T${pad(iso[2])}:${iso[3]}:00${off}`);
      if (Number.isNaN(t)) return fail();
      instant = t;
    } else {
      date = iso[1];
      if (iso[2] !== undefined) {
        if (Number(iso[2]) > 23 || Number(iso[3]) > 59) return fail();
        time = `${pad(iso[2])}:${iso[3]}`;
      }
    }
  } else {
    let s = raw.toLowerCase().replace(/[.,!]/g, ' ').replace(/\s+/g, ' ').trim();
    const rel = s.match(/^(?:in|within) (\d{1,3}|an?|a couple of|two|three|four|five|six) ?(minutes?|mins?|hours?|hrs?|h|days?)$/);
    if (rel) {
      const words = { a: 1, an: 1, 'a couple of': 2, two: 2, three: 3, four: 4, five: 5, six: 6 };
      const n = words[rel[1]] ?? Number(rel[1]);
      if (rel[2].startsWith('d')) date = addDays(here.date, n);
      else instant = now.getTime() + n * (rel[2].startsWith('m') ? 60000 : 3600000);
    } else {
      const t = takeTime(s);
      if (t.bad) return fail();
      time = t.time;
      s = t.rest.replace(/\b(at|by|on|the|to|until|till|before|this|coming|of|st|nd|rd|th)\b/g, ' ').replace(/(\d)(st|nd|rd|th)\b/g, '$1').replace(/\s+/g, ' ').trim();
      let m;
      if (s === '') {
        if (!time) return fail();
        // A bare clock time: today if it is still ahead, otherwise tomorrow.
        date = zonedToUtc(here.date, time, tz).getTime() > now.getTime() ? here.date : addDays(here.date, 1);
      } else if (s === 'today') {
        date = here.date;
      } else if (s === 'tonight') {
        date = here.date;
        time = time || '20:00';
      } else if (['tomorrow', 'tmrw', 'tmw', 'tomorow'].includes(s)) {
        date = addDays(here.date, 1);
      } else if (s === 'day after tomorrow') {
        date = addDays(here.date, 2);
      } else if (s === 'next week') {
        date = addDays(here.date, ((8 - DAYS.indexOf(here.weekday.toLowerCase())) % 7) || 7);
      } else if ((m = s.match(/^(next )?([a-z]+)$/)) && dayIndex(m[2]) >= 0) {
        const today = DAYS.indexOf(here.weekday.toLowerCase());
        const want = dayIndex(m[2]);
        if (m[1]) {
          // "next Friday" = that day in next week; weeks start on Monday.
          const toMonday = ((8 - today) % 7) || 7;
          date = addDays(here.date, toMonday + ((want + 6) % 7));
        } else {
          let ahead = (want - today + 7) % 7;
          // "Friday" said on a Friday means today only while that time is still ahead.
          if (ahead === 0 && zonedToUtc(here.date, time || DEFAULT_DUE_TIME, tz).getTime() <= now.getTime()) ahead = 7;
          date = addDays(here.date, ahead);
        }
      } else if ((m = s.match(/^([a-z]+) (\d{1,2})$/)) && monthIndex(m[1]) >= 0) {
        date = monthDay(monthIndex(m[1]), Number(m[2]), here);
      } else if ((m = s.match(/^(\d{1,2}) ([a-z]+)$/)) && monthIndex(m[2]) >= 0) {
        date = monthDay(monthIndex(m[2]), Number(m[1]), here);
      } else {
        return fail();
      }
      if (!date) return fail();
    }
  }

  if (instant === null) instant = zonedToUtc(date, time || DEFAULT_DUE_TIME, tz).getTime();
  const local = localParts(new Date(instant), tz);
  const when = `${weekdayOf(local.date)} ${local.date} ${local.time} (${tz})`;
  if (instant <= now.getTime()) {
    return { ok: false, error: `${when} is already past. It is now ${here.weekday} ${here.date} ${here.time} in ${tz}. Ask for a later time.` };
  }
  if (instant > now.getTime() + MAX_DAYS_AHEAD * 86400000) {
    return { ok: false, error: `${when} is more than ${MAX_DAYS_AHEAD} days away. Kept does not track deadlines that far out.` };
  }
  return {
    ok: true,
    dueDate: local.date,
    dueTime: local.time,
    dueAt: new Date(instant).toISOString(),
    weekday: weekdayOf(local.date),
    tz,
    when,
  };
}

// The next time this month and day comes round, as YYYY-MM-DD.
function monthDay(month, day, here) {
  for (const year of [here.year, here.year + 1]) {
    const ds = `${year}-${pad(month + 1)}-${pad(day)}`;
    const real = new Date(Date.UTC(year, month, day));
    if (real.getUTCMonth() !== month || real.getUTCDate() !== day) continue;
    if (ds >= here.date) return ds;
  }
  return null;
}

// The promise with its deadline moved, its history extended and its reminders re-armed.
export function applyReschedule(p, due, { reason, accountId, byName, now = new Date() } = {}) {
  const entry = {
    fromDueAt: p.dueAt || null,
    fromDueDate: p.dueDate || null,
    fromDueTime: p.dueDate ? (p.dueTime || DEFAULT_DUE_TIME) : null,
    toDueAt: due.dueAt,
    reason: reason ? String(reason).trim().slice(0, 200) : null,
    at: now.toISOString(),
    by: accountId || 'unknown',
    byName: byName || null,
  };
  const next = {
    ...p,
    dueDate: due.dueDate,
    dueTime: due.dueTime,
    dueAt: due.dueAt,
    reschedules: [...(p.reschedules || []), entry].slice(-10),
    rescheduleCount: (p.rescheduleCount || 0) + 1,
    // A moved deadline gets its own heads-up and late note.
    warnedSoonAt: null,
    warnedLateAt: null,
  };
  delete next.backfilled;
  return next;
}

// What the panel, the board and the agent show about the last move.
export function rescheduleInfo(p) {
  const list = p.reschedules || [];
  const last = list[list.length - 1];
  if (!last) return null;
  return {
    from: shortWhen(last.fromDueDate, last.fromDueTime),
    fromDueAt: last.fromDueAt,
    reason: last.reason,
    at: last.at,
    by: last.byName || null,
    times: p.rescheduleCount || list.length,
  };
}
