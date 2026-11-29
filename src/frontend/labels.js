// Words and colours shared by the panel and the board.

export const LABEL = {
  overdue: 'Late',
  'due-soon': 'Due soon',
  open: 'Open',
  waiting: 'Waiting',
  kept: 'Kept',
  dismissed: 'Not a promise',
};

export const APPEARANCE = {
  overdue: 'removed',
  'due-soon': 'moved',
  open: 'inprogress',
  waiting: 'new',
  kept: 'success',
  dismissed: 'default',
};

// Deadline in two parts: what matters now (time left), then the exact local date.
export function dueWhen(p) {
  if (!p.dueDate || p.status === 'kept' || p.status === 'dismissed') return null;
  return `due ${p.dueDate}${p.dueTime ? ` ${p.dueTime}` : ''}, ${p.tz}`;
}

export function dueNow(p) {
  if (p.status === 'kept') return 'Kept';
  if (p.status === 'dismissed') return 'Not tracked';
  return p.timeLeft;
}

export function summaryLine(list) {
  const late = list.filter((p) => p.status === 'overdue').length;
  const soon = list.filter((p) => p.status === 'due-soon').length;
  const live = list.filter((p) => !['kept', 'dismissed'].includes(p.status)).length;
  const kept = list.filter((p) => p.status === 'kept').length;
  if (!live) return kept ? `All ${kept} promises on this ticket were kept.` : 'Nothing open on this ticket.';
  const parts = [`${live} open ${live === 1 ? 'promise' : 'promises'}`];
  if (late) parts.push(`${late} late`);
  if (soon) parts.push(`${soon} due within 2 hours`);
  return parts.join(', ');
}
