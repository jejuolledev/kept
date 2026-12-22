import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNewDue, applyReschedule, rescheduleInfo, shortWhen } from '../src/core/reschedule.js';
import { processComment, reschedulePromise, postCustomerUpdate, sweep, boardFor } from '../src/core/pipeline.js';
import { movedFrom } from '../src/frontend/labels.js';

// Tuesday 2026-12-22 21:00 in Seoul.
const NOW = new Date('2026-12-22T12:00:00Z');
const at = (s, tz = 'Asia/Seoul', now = NOW) => parseNewDue(s, { now, tz });

test('new deadlines are read in the promise owner\'s time zone', () => {
  assert.equal(at('tomorrow 10am').dueAt, '2026-12-23T01:00:00.000Z');
  assert.equal(at('tomorrow 10am').when, 'Wednesday 2026-12-23 10:00 (Asia/Seoul)');
  assert.equal(at('Tomorrow at 10:30 AM').dueTime, '10:30');
  assert.equal(at('tomorrow').dueTime, '17:00', 'a day without a time means 17:00');
  assert.equal(at('tomorrow 10am', 'America/New_York').dueAt, '2026-12-23T15:00:00.000Z');
  assert.equal(at('2026-12-23 10:00').dueAt, '2026-12-23T01:00:00.000Z');
  assert.equal(at('2026-12-23T10:00').dueAt, '2026-12-23T01:00:00.000Z');
  assert.equal(at('2026-12-23T01:00:00Z').dueDate, '2026-12-23');
  assert.equal(at('2026-12-23T01:00:00Z').dueTime, '10:00');
  assert.equal(at('in 3 hours').dueAt, '2026-12-22T15:00:00.000Z');
  assert.equal(at('in 2 days').dueAt, '2026-12-24T08:00:00.000Z');
  assert.equal(at('tonight 11pm').dueAt, '2026-12-22T14:00:00.000Z');
  assert.equal(at('dec 28 9am').dueDate, '2026-12-28');
  assert.equal(at('3 January 14:00').dueDate, '2027-01-03');
});

test('weekdays: the next such day, and "next" means next week', () => {
  assert.equal(at('Friday').dueDate, '2026-12-25');
  assert.equal(at('fri 3pm').dueAt, '2026-12-25T06:00:00.000Z');
  assert.equal(at('by Thursday noon').dueAt, '2026-12-24T03:00:00.000Z');
  assert.equal(at('next monday').dueDate, '2026-12-28');
  assert.equal(at('next friday').dueDate, '2027-01-01');
  // Tuesday said on Tuesday evening, after 17:00: a week later, not a time already gone.
  assert.equal(at('tuesday').dueDate, '2026-12-29');
  // A bare clock time that has passed today means tomorrow.
  assert.equal(at('10am').dueDate, '2026-12-23');
  assert.equal(at('11pm').dueDate, '2026-12-22');
});

test('deadlines that are past, too far out or unreadable are refused with a usable message', () => {
  const past = at('today 5pm');
  assert.equal(past.ok, false);
  assert.match(past.error, /already past/);
  assert.equal(at('2026-12-01 10:00').ok, false);
  assert.match(at('2027-06-30').error, /more than 120 days/);
  for (const bad of ['', 'soon', 'whenever works', 'tomorrow 25:00', '2026-13-40', 'the 32nd', 'next sprint']) {
    const r = at(bad);
    assert.equal(r.ok, false, bad);
    assert.match(r.error, /YYYY-MM-DD HH:MM in Asia\/Seoul/, bad);
    assert.match(r.error, /Tuesday 2026-12-22 21:00/, bad);
  }
});

test('applyReschedule keeps the history and re-arms both reminders', () => {
  const p = { id: 'a', dueDate: '2026-12-22', dueTime: '21:35', dueAt: '2026-12-22T12:35:00.000Z', warnedSoonAt: 'x', warnedLateAt: 'y', backfilled: true, state: 'open' };
  const next = applyReschedule(p, at('tomorrow 10am'), { reason: 'export job failed', accountId: 'ag', byName: 'Sam', now: NOW });
  assert.equal(next.dueAt, '2026-12-23T01:00:00.000Z');
  assert.equal(next.warnedSoonAt, null);
  assert.equal(next.warnedLateAt, null);
  assert.equal('backfilled' in next, false);
  assert.deepEqual(next.reschedules[0], { fromDueAt: '2026-12-22T12:35:00.000Z', fromDueDate: '2026-12-22', fromDueTime: '21:35', toDueAt: '2026-12-23T01:00:00.000Z', reason: 'export job failed', at: NOW.toISOString(), by: 'ag', byName: 'Sam' });
  assert.equal(rescheduleInfo(next).from, 'Dec 22, 21:35');
  assert.equal(movedFrom({ rescheduled: rescheduleInfo(next) }), 'Rescheduled from Dec 22, 21:35 by Sam: export job failed');
  assert.equal(movedFrom({ rescheduled: null }), null);
  assert.equal(shortWhen('2026-03-05', null), 'Mar 5, 17:00');
  const twice = applyReschedule(next, at('friday'), { accountId: 'ag', now: NOW });
  assert.equal(twice.rescheduleCount, 2);
  assert.equal(rescheduleInfo(twice).from, 'Dec 23, 10:00');
});

function fakes({ comments = [], llmAnswers = [], visible = ['TALLY-3'], now = NOW, asUser = true, commentStatus = null } = {}) {
  const db = new Map(); const scanned = new Set(); const own = new Map();
  const notes = []; const posted = []; const calls = [];
  const store = {
    async save(p) { db.set(`${p.issueKey}:${p.id}`, p); return p; },
    async get(k, id) { return db.get(`${k}:${id}`) || null; },
    async listIssue(k) { return [...db.values()].filter((p) => p.issueKey === k); },
    async listAll() { return [...db.values()]; },
    async wasScanned(k, c) { return scanned.has(`${k}:${c}`); },
    async markScanned(k, c) { scanned.add(`${k}:${c}`); },
    async setOwnUpdate(k, v) { own.set(k, v); },
    async getOwnUpdate(k) { return own.get(k) || null; },
  };
  const jira = {
    async getComment(k, id) { return comments.find((c) => c.id === id); },
    async listComments() { return comments; },
    async getIssueBasics() { return { fields: {} }; },
    async getUser(id) { return { timeZone: 'Asia/Seoul', displayName: id === 'ag' ? 'Sam Park' : 'Lee' }; },
    async visibleToUser(keys) { return new Map(keys.filter((k) => visible.includes(k)).map((k) => [k, { summary: 'Export is empty', customer: 'Priya Nair' }])); },
    async addInternalNote(k, paras) { notes.push({ k, paras }); return {}; },
    async addCustomerComment(k, paragraphs, { byName } = {}) {
      if (commentStatus) { const e = new Error(`add comment failed: HTTP ${commentStatus}`); e.status = commentStatus; throw e; }
      const id = `c${posted.length + 1}`;
      posted.push({ k, id, paragraphs: asUser ? paragraphs : [...paragraphs, `Sent by ${byName} via Kept`], as: asUser ? 'user' : 'app' });
      return { id, as: asUser ? 'user' : 'app' };
    },
  };
  const llm = async (messages) => { calls.push(messages); return { text: llmAnswers.shift() || '{"promises":[]}' }; };
  let clock = now;
  const deps = { jira, store, llm, now: () => clock };
  return { deps, db, notes, posted, calls, scanned, own, setNow: (d) => { clock = d; } };
}

const PROMISE = {
  id: '77-0', issueKey: 'TALLY-3', commentId: '77', authorId: 'ag', authorName: 'Sam Park', tz: 'Asia/Seoul', visibility: 'public',
  quote: "I'll send you the export file within 90 minutes", what: 'Send the export file', dueDate: '2026-12-22', dueTime: '21:35',
  dueAt: '2026-12-22T12:35:00.000Z', condition: null, state: 'open', jsm: true, warnedSoonAt: '2026-12-22T11:00:00.000Z',
};
const para = (t) => ({ type: 'doc', version: 1, content: t.split('\n').map((x) => ({ type: 'paragraph', content: [{ type: 'text', text: x }] })) });

test('preview changes nothing; reschedule moves the deadline, records who and why, and shows up on the board', async () => {
  const f = fakes();
  await f.deps.store.save(PROMISE);
  const preview = await reschedulePromise({ issueKey: 'TALLY-3', id: '77-0', newDue: 'tomorrow 10am', accountId: 'ag', dryRun: true }, f.deps);
  assert.equal(preview.ok, true);
  assert.equal(preview.saved, false);
  assert.equal(preview.newDeadline, 'Wednesday 2026-12-23 10:00 (Asia/Seoul)');
  assert.equal(preview.currentDeadline, '2026-12-22 21:35 (Asia/Seoul)');
  assert.equal(preview.customer, 'Priya Nair');
  assert.equal(f.db.get('TALLY-3:77-0').dueAt, PROMISE.dueAt, 'a preview must not save');

  const r = await reschedulePromise({ issueKey: 'TALLY-3', id: '77-0', newDue: 'tomorrow 10am', reason: 'export job failed', accountId: 'ag' }, f.deps);
  assert.equal(r.saved, true);
  const saved = f.db.get('TALLY-3:77-0');
  assert.equal(saved.dueAt, '2026-12-23T01:00:00.000Z');
  assert.equal(saved.dueDate, '2026-12-23');
  assert.equal(saved.dueTime, '10:00');
  assert.equal(saved.warnedSoonAt, null);
  assert.equal(saved.reschedules[0].byName, 'Sam Park');
  assert.equal(saved.reschedules[0].reason, 'export job failed');
  assert.equal(r.promise.status, 'open');
  assert.equal(r.promise.rescheduled.from, 'Dec 22, 21:35');
  const board = await boardFor({ scope: 'mine', accountId: 'ag' }, f.deps);
  assert.equal(board[0].rescheduled.from, 'Dec 22, 21:35');
  assert.equal(board[0].customer, 'Priya Nair');
  assert.equal(board[0].ticket, 'Export is empty');
});

test('reschedule is refused without access, for unknown ids, closed promises, bad dates and no-op moves', async () => {
  const f = fakes({ visible: [] });
  await f.deps.store.save(PROMISE);
  assert.match((await reschedulePromise({ issueKey: 'TALLY-3', id: '77-0', newDue: 'tomorrow' }, f.deps)).error, /cannot open TALLY-3/);
  assert.equal(f.db.get('TALLY-3:77-0').dueAt, PROMISE.dueAt);

  const g = fakes();
  await g.deps.store.save(PROMISE);
  await g.deps.store.save({ ...PROMISE, id: 'k', state: 'kept' });
  assert.match((await reschedulePromise({ issueKey: 'TALLY-3', id: 'nope', newDue: 'tomorrow' }, g.deps)).error, /No promise nope/);
  assert.match((await reschedulePromise({ issueKey: 'TALLY-3', id: 'k', newDue: 'tomorrow' }, g.deps)).error, /already kept/);
  assert.match((await reschedulePromise({ issueKey: 'TALLY-3', id: '77-0', newDue: 'yesterday' }, g.deps)).error, /Could not read/);
  assert.match((await reschedulePromise({ issueKey: 'TALLY-3', id: '77-0', newDue: '2026-12-22 21:35' }, g.deps)).error, /already due/);
  assert.equal(g.db.get('TALLY-3:77-0').reschedules, undefined);
});

test('a moved promise gets a fresh heads-up and late note at its new deadline, not the old one', async () => {
  const f = fakes({ now: new Date('2026-12-22T12:40:00Z') });
  await f.deps.store.save({ ...PROMISE, warnedSoonAt: '2026-12-22T11:00:00.000Z' });
  await reschedulePromise({ issueKey: 'TALLY-3', id: '77-0', newDue: 'tomorrow 10am', accountId: 'ag' }, f.deps);
  assert.equal((await sweep(f.deps)).sent, 0, 'the old deadline has passed but nothing is late any more');
  f.setNow(new Date('2026-12-22T23:30:00Z'));
  assert.equal((await sweep(f.deps)).sent, 1, 'heads-up within 2 hours of the new deadline');
  f.setNow(new Date('2026-12-23T01:30:00Z'));
  assert.equal((await sweep(f.deps)).sent, 1, 'late note after the new deadline');
  assert.equal((await sweep(f.deps)).sent, 0);
});

test('customer update is posted as the user and is not read back as a second promise', async () => {
  const message = 'Hi Priya, the export is taking longer than I said.\nI will send it by Wednesday 10:00 KST. Sorry for the delay.';
  const f = fakes({ llmAnswers: ['{"kept":[]}', '{"promises":[{"quote":"I will send it by Wednesday 10:00 KST","what":"Send export","due_date":"2026-12-23","due_time":"10:00"}]}'] });
  await f.deps.store.save(PROMISE);
  await reschedulePromise({ issueKey: 'TALLY-3', id: '77-0', newDue: 'tomorrow 10am', accountId: 'ag' }, f.deps);
  const r = await postCustomerUpdate({ issueKey: 'TALLY-3', message, promiseId: '77-0', accountId: 'ag' }, f.deps);
  assert.equal(r.ok, true);
  assert.equal(r.postedAs, 'Sam Park');
  assert.equal(r.readForNewPromises, false);
  assert.deepEqual(f.posted[0].paragraphs, message.split('\n'));
  assert.equal(f.db.get('TALLY-3:77-0').updates[0].commentId, 'c1');
  assert.equal(f.db.get('TALLY-3:77-0').dueAt, '2026-12-23T01:00:00.000Z', 'saving the update must not undo the move');

  // The comment trigger now delivers that same comment.
  const comment = { id: 'c1', author: { accountId: 'ag', accountType: 'atlassian', displayName: 'Sam Park' }, body: para(message), created: '2026-12-22T12:00:05.000+0000', jsdPublic: true };
  f.deps.jira.getComment = async () => comment;
  const seen = await processComment({ issueKey: 'TALLY-3', commentId: 'c1' }, f.deps);
  assert.equal(seen.skipped, 'already scanned');

  // Even if the trigger wins the race and arrives before the comment id is recorded, the text match stops it.
  f.scanned.clear();
  const raced = await processComment({ issueKey: 'TALLY-3', commentId: 'c1' }, f.deps);
  assert.equal(raced.skipped, 'update sent through Kept');
  assert.equal(f.calls.length, 0, 'the model is not called for it');
  assert.equal(f.db.size, 1, 'still one promise on the ticket');
});

test('the same words typed by hand, by someone else, or long after are read as a normal comment', async () => {
  const message = "I'll send the export tomorrow at 10.";
  const answer = '{"promises":[{"quote":"I\'ll send the export tomorrow at 10","what":"Send export","due_date":"2026-12-23","due_time":"10:00"}]}';
  const f = fakes({ llmAnswers: [answer, '{"kept":[]}', answer] });
  await f.deps.store.save(PROMISE);
  await postCustomerUpdate({ issueKey: 'TALLY-3', message, promiseId: '77-0', accountId: 'ag' }, f.deps);
  f.scanned.clear();
  const other = { id: 'c9', author: { accountId: 'lee', accountType: 'atlassian', displayName: 'Lee' }, body: para(message), created: '2026-12-22T12:01:00.000+0000', jsdPublic: true };
  f.deps.jira.getComment = async () => other;
  const r1 = await processComment({ issueKey: 'TALLY-3', commentId: 'c9' }, f.deps);
  assert.equal(r1.created.length, 1, 'a colleague saying the same thing is their own promise');
  f.setNow(new Date('2026-12-22T13:00:00Z'));
  const later = { ...other, id: 'c10', author: { accountId: 'ag', accountType: 'atlassian', displayName: 'Sam Park' }, created: '2026-12-22T13:00:00.000+0000' };
  f.deps.jira.getComment = async () => later;
  const r2 = await processComment({ issueKey: 'TALLY-3', commentId: 'c10' }, f.deps);
  assert.equal(r2.skipped, undefined, 'an hour later the marker no longer applies');
  assert.equal(r2.created.length, 1);
});

test('an update that is not about a tracked promise is left for the comment reader', async () => {
  const f = fakes();
  const r = await postCustomerUpdate({ issueKey: 'TALLY-3', message: "Quick note: I'll call you on Friday.", accountId: 'ag' }, f.deps);
  assert.equal(r.readForNewPromises, true);
  assert.equal(f.scanned.size, 0);
  assert.equal(f.own.size, 0);
});

test('customer update: app fallback is signed, and refusals post nothing', async () => {
  const f = fakes({ asUser: false });
  await f.deps.store.save(PROMISE);
  const r = await postCustomerUpdate({ issueKey: 'TALLY-3', message: 'The export will be with you tomorrow at 10:00.', promiseId: '77-0', accountId: 'ag' }, f.deps);
  assert.match(r.postedAs, /Sent by Sam Park via Kept/);
  assert.equal(f.posted[0].paragraphs.at(-1), 'Sent by Sam Park via Kept');

  const none = fakes({ visible: [] });
  assert.match((await postCustomerUpdate({ issueKey: 'TALLY-3', message: 'hello', accountId: 'ag' }, none.deps)).error, /cannot open TALLY-3/);
  assert.equal(none.posted.length, 0);
  const g = fakes();
  assert.match((await postCustomerUpdate({ issueKey: 'TALLY-3', message: '  \n ', accountId: 'ag' }, g.deps)).error, /empty/);
  assert.match((await postCustomerUpdate({ issueKey: 'TALLY-3', message: 'x'.repeat(2001), accountId: 'ag' }, g.deps)).error, /2000/);
  assert.match((await postCustomerUpdate({ issueKey: 'TALLY-3', message: 'hi', promiseId: 'ghost', accountId: 'ag' }, g.deps)).error, /No promise ghost/);
  assert.equal(g.posted.length, 0);
  const denied = fakes({ commentStatus: 403 });
  const d = await postCustomerUpdate({ issueKey: 'TALLY-3', message: 'hi there', accountId: 'ag' }, denied.deps);
  assert.match(d.error, /did not let you comment/);
});
