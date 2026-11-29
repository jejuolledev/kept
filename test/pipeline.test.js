import test from 'node:test';
import assert from 'node:assert/strict';
import { processComment, scanIssue, sweep, boardFor, setState } from '../src/core/pipeline.js';

function fakes({ comments, llmAnswers, visible = ['SUP-1'] }) {
  const db = new Map();
  const notes = [];
  const scanned = new Set();
  const calls = [];
  const store = {
    async save(p) { db.set(`${p.issueKey}:${p.id}`, p); return p; },
    async get(k, id) { return db.get(`${k}:${id}`) || null; },
    async listIssue(k) { return [...db.values()].filter((p) => p.issueKey === k); },
    async listAll() { return [...db.values()]; },
    async wasScanned(k, c) { return scanned.has(`${k}:${c}`); },
    async markScanned(k, c) { scanned.add(`${k}:${c}`); },
  };
  const jira = {
    async getComment(k, id) { return comments.find((c) => c.id === id); },
    async listComments() { return comments; },
    async getIssueBasics() { return { fields: { reporter: { accountId: 'cust' } } }; },
    async getUser() { return { timeZone: 'America/New_York' }; },
    async visibleToUser(keys) { return new Set(keys.filter((k) => visible.includes(k))); },
    async addInternalNote(k, paras) { notes.push({ k, paras }); return {}; },
  };
  const llm = async (messages) => { calls.push(messages); return { text: llmAnswers.shift() || '{"promises":[]}' }; };
  return { deps: { jira, store, llm, now: () => new Date('2026-03-10T16:00:00Z') }, db, notes, calls };
}

const para = (t) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });

test('agent promise is stored, customer comment skips the model, later comment closes it', async () => {
  const comments = [
    { id: '10', author: { accountId: 'cust', accountType: 'customer' }, body: para("I'll send the logs tomorrow."), created: '2026-03-10T14:00:00.000+0000', jsdPublic: true },
    { id: '11', author: { accountId: 'ag', accountType: 'atlassian', displayName: 'Sam' }, body: para("Thanks! I'll send the revised quote by Friday."), created: '2026-03-10T15:00:00.000+0000', jsdPublic: true },
    { id: '12', author: { accountId: 'ag', accountType: 'atlassian', displayName: 'Sam' }, body: para('Attached is the revised quote, v3.'), created: '2026-03-11T15:00:00.000+0000', jsdPublic: true },
  ];
  const f = fakes({ comments, llmAnswers: [
    '{"promises":[{"quote":"I\'ll send the revised quote by Friday","what":"Send revised quote","due_date":"2026-03-13"}]}',
    '{"kept":[{"id":"11-0","evidence":"Attached is the revised quote"}]}',
    '{"promises":[]}',
  ] });
  const r = await scanIssue('SUP-1', f.deps);
  assert.equal(r.comments, 3);
  assert.equal(r.created, 1);
  assert.equal(r.kept, 1);
  assert.equal(f.calls.length, 3, 'customer comment must not reach the model');
  const p = f.db.get('SUP-1:11-0');
  assert.equal(p.state, 'kept');
  assert.equal(p.dueAt, '2026-03-13T21:00:00.000Z');
  assert.equal(p.authorName, 'Sam');
  // Scanning again does nothing.
  const again = await scanIssue('SUP-1', f.deps);
  assert.equal(again.created, 0);
  assert.equal(f.calls.length, 3);
});

test('a made-up quote from the model is not stored', async () => {
  const comments = [{ id: '20', author: { accountId: 'ag', accountType: 'atlassian' }, body: para('Looking into it.'), created: '2026-03-10T15:00:00.000+0000' }];
  const f = fakes({ comments, llmAnswers: ['{"promises":[{"quote":"I will fix this today","what":"Fix","due_date":"2026-03-10"}]}'] });
  const r = await processComment({ issueKey: 'SUP-1', commentId: '20' }, f.deps);
  assert.equal(r.created.length, 0);
  assert.equal(r.rejected, 1);
});

test('sweep sends one heads-up and one late note, never twice', async () => {
  const f = fakes({ comments: [], llmAnswers: [] });
  await f.deps.store.save({ id: 'a', issueKey: 'SUP-1', authorId: 'ag', quote: "I'll call you at 5", dueAt: '2026-03-10T17:00:00Z', state: 'open' });
  await f.deps.store.save({ id: 'b', issueKey: 'SUP-1', authorId: 'ag', quote: "I'll send it this morning", dueAt: '2026-03-10T12:00:00Z', state: 'open' });
  const r1 = await sweep(f.deps);
  assert.equal(r1.sent, 2);
  const r2 = await sweep(f.deps);
  assert.equal(r2.sent, 0);
  assert.equal(f.notes[0].paras[0][0].type, 'mention');
});

test('board hides issues the viewer cannot open and filters mine', async () => {
  const f = fakes({ comments: [], llmAnswers: [], visible: ['SUP-1'] });
  await f.deps.store.save({ id: 'a', issueKey: 'SUP-1', authorId: 'me', quote: 'q', what: 'w', dueAt: '2026-03-10T17:00:00Z', state: 'open' });
  await f.deps.store.save({ id: 'b', issueKey: 'HR-9', authorId: 'me', quote: 'q', what: 'w', dueAt: '2026-03-10T17:00:00Z', state: 'open' });
  await f.deps.store.save({ id: 'c', issueKey: 'SUP-1', authorId: 'other', quote: 'q', what: 'w', dueAt: '2026-03-12T17:00:00Z', state: 'open' });
  assert.deepEqual((await boardFor({ scope: 'team', accountId: 'me' }, f.deps)).map((p) => p.id), ['a', 'c']);
  assert.deepEqual((await boardFor({ scope: 'mine', accountId: 'me' }, f.deps)).map((p) => p.id), ['a']);
  assert.deepEqual((await boardFor({ scope: 'team', accountId: 'me', hours: 2 }, f.deps)).map((p) => p.id), ['a']);
  const denied = await setState({ issueKey: 'HR-9', id: 'b', state: 'kept', accountId: 'me' }, f.deps);
  assert.equal(denied.ok, false);
  const ok = await setState({ issueKey: 'SUP-1', id: 'a', state: 'kept', accountId: 'me' }, f.deps);
  assert.equal(ok.promise.status, 'kept');
});

test('backfill records past deadlines without reminders; restricted comments are never read', async () => {
  const comments = [
    { id: '30', author: { accountId: 'ag', accountType: 'atlassian' }, body: para("I'll send the report tomorrow."), created: '2026-01-05T15:00:00.000+0000', jsdPublic: true },
    { id: '31', author: { accountId: 'ag', accountType: 'atlassian' }, body: para("I'll share the salary file tomorrow."), created: '2026-03-10T15:00:00.000+0000', jsdPublic: false, visibility: { type: 'role', value: 'Administrators' } },
  ];
  const f = fakes({ comments, llmAnswers: ['{"promises":[{"quote":"I\'ll send the report tomorrow","what":"Send report","due_date":"2026-01-06"}]}'] });
  const r = await scanIssue('SUP-1', f.deps);
  assert.equal(r.created, 1);
  assert.equal(f.calls.length, 1, 'restricted comment must not reach the model');
  const p = f.db.get('SUP-1:30-0');
  assert.equal(p.backfilled, true);
  const s = await sweep(f.deps);
  assert.equal(s.sent, 0);
});

test('no reminder notes on plain Jira issues (internal notes need JSM)', async () => {
  const f = fakes({ comments: [], llmAnswers: [] });
  await f.deps.store.save({ id: 'x', issueKey: 'SUP-1', authorId: 'ag', quote: 'q', dueAt: '2026-03-10T17:00:00Z', state: 'open', jsm: false });
  const s = await sweep(f.deps);
  assert.equal(s.sent, 0);
});
