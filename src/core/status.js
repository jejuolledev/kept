// Promise states and what the hourly sweep should do. Pure functions.

export const SOON_MS = 2 * 60 * 60 * 1000;
export const LATE_NOTE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function statusOf(p, now = new Date()) {
  if (p.state === 'kept') return 'kept';
  if (p.state === 'dismissed') return 'dismissed';
  if (!p.dueAt) return p.condition ? 'waiting' : 'open';
  const left = Date.parse(p.dueAt) - now.getTime();
  if (left < 0) return 'overdue';
  if (left <= SOON_MS) return 'due-soon';
  return 'open';
}

// One heads-up before the deadline and one note after it, never more.
export function sweepActions(promises, now = new Date()) {
  const actions = [];
  for (const p of promises) {
    const s = statusOf(p, now);
    if (s === 'due-soon' && !p.warnedSoonAt) actions.push({ type: 'heads-up', promise: p });
    // A late note more than a day after the deadline is noise, so it is skipped.
    if (s === 'overdue' && !p.warnedLateAt && now.getTime() - Date.parse(p.dueAt) < LATE_NOTE_WINDOW_MS) actions.push({ type: 'overdue', promise: p });
  }
  return actions;
}

const RANK = { overdue: 0, 'due-soon': 1, open: 2, waiting: 3, kept: 4, dismissed: 5 };

export function sortForBoard(promises, now = new Date()) {
  return [...promises].sort((a, b) => {
    const r = RANK[statusOf(a, now)] - RANK[statusOf(b, now)];
    if (r !== 0) return r;
    const da = a.dueAt ? Date.parse(a.dueAt) : Infinity;
    const db = b.dueAt ? Date.parse(b.dueAt) : Infinity;
    return da - db;
  });
}

export function timeLeftLabel(p, now = new Date()) {
  if (!p.dueAt) return p.condition ? `waits for: ${p.condition}` : 'no deadline given';
  const ms = Date.parse(p.dueAt) - now.getTime();
  const abs = Math.abs(ms);
  const h = Math.floor(abs / 3600000);
  const m = Math.round((abs % 3600000) / 60000);
  const span = h >= 48 ? `${Math.round(h / 24)} days` : h >= 1 ? `${h}h ${m}m` : `${m}m`;
  return ms < 0 ? `${span} late` : `${span} left`;
}

export function reminderText(type, p, authorName) {
  const who = authorName || 'You';
  const due = p.dueDate ? ` (due ${p.dueDate}${p.dueTime ? ` ${p.dueTime}` : ''} your time)` : '';
  if (type === 'heads-up') {
    return `Kept: ${who} promised "${p.quote}"${due}. This is due within 2 hours. Reply on the ticket or mark it kept in the Promises panel.`;
  }
  return `Kept: the promise "${p.quote}"${due} is now late. Tell the customer where things stand, or mark it kept in the Promises panel.`;
}
