import test from 'node:test';
import assert from 'node:assert/strict';
import { zonedToUtc, localParts, calendarLines, addDays } from '../src/core/dates.js';
import { adfToText } from '../src/core/adf.js';
import { validatePromises, parseJsonLoose, shouldExtract, buildExtractMessages } from '../src/core/extract.js';
import { validateKept } from '../src/core/fulfil.js';
import { statusOf, sweepActions, sortForBoard, timeLeftLabel } from '../src/core/status.js';
import { roleOf, fixOffset } from '../src/core/pipeline.js';

test('zonedToUtc handles DST in New York and fixed zones', () => {
  assert.equal(zonedToUtc('2026-03-13', '17:00', 'America/New_York').toISOString(), '2026-03-13T21:00:00.000Z');
  assert.equal(zonedToUtc('2026-01-13', '17:00', 'America/New_York').toISOString(), '2026-01-13T22:00:00.000Z');
  assert.equal(zonedToUtc('2026-06-01', '09:00', 'Asia/Seoul').toISOString(), '2026-06-01T00:00:00.000Z');
  assert.equal(zonedToUtc('2026-06-01', '09:00', 'Asia/Kolkata').toISOString(), '2026-06-01T03:30:00.000Z');
});

test('localParts gives the author-local date and weekday', () => {
  const p = localParts(new Date('2026-03-13T02:00:00Z'), 'America/Los_Angeles');
  assert.equal(p.date, '2026-03-12');
  assert.equal(p.weekday, 'Thursday');
});

test('calendar starts today and labels tomorrow', () => {
  const c = calendarLines('2026-02-27', 3).split('\n');
  assert.deepEqual(c, ['Friday 2026-02-27 (today)', 'Saturday 2026-02-28 (tomorrow)', 'Sunday 2026-03-01']);
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('adfToText keeps mentions, marks code blocks', () => {
  const adf = {
    type: 'doc', version: 1, content: [
      { type: 'paragraph', content: [{ type: 'mention', attrs: { text: '@Dana' } }, { type: 'text', text: " I'll send it tomorrow." }] },
      { type: 'codeBlock', content: [{ type: 'text', text: "Error: I'll retry in 5s" }] },
    ],
  };
  const t = adfToText(adf);
  assert.match(t, /@Dana I'll send it tomorrow\./);
  assert.match(t, /\[code\][\s\S]*retry[\s\S]*\[\/code\]/);
});

const ctx = { text: "Thanks Priya. I'll send the revised quote by Friday and we'll book the install once the parts arrive.", createdIso: '2026-03-10T15:00:00.000Z', tz: 'America/New_York' };

test('validatePromises keeps real quotes and computes due instants', () => {
  const parsed = { promises: [
    { quote: "I'll send the revised quote by Friday", what: 'Send revised quote', due_date: '2026-03-13', due_time: null, condition: null },
    { quote: "we'll book the install once the parts arrive", what: 'Book install', due_date: null, due_time: null, condition: 'parts arrive' },
  ] };
  const { promises, rejected } = validatePromises(parsed, ctx);
  assert.equal(rejected.length, 0);
  assert.equal(promises.length, 2);
  assert.equal(promises[0].dueAt, '2026-03-13T21:00:00.000Z');
  assert.equal(promises[1].dueAt, null);
  assert.equal(promises[1].condition, 'parts arrive');
});

test('validatePromises rejects invented quotes, past and far dates, duplicates', () => {
  const parsed = { promises: [
    { quote: "I'll call you tonight", what: 'Call', due_date: '2026-03-10' },
    { quote: "I'll send the revised quote by Friday", what: 'Send quote', due_date: '2026-03-01' },
    { quote: "I'll send the revised quote by Friday", what: 'Send quote', due_date: '2027-03-13' },
    { quote: "I’ll send the revised quote by Friday", what: 'Send quote', due_date: '2026-03-13', due_time: '25:00' },
    { quote: "I'll send the revised quote by Friday", what: 'Send quote', due_date: '2026-03-13' },
  ] };
  const { promises, rejected } = validatePromises(parsed, ctx);
  assert.equal(rejected.length, 3);
  assert.equal(promises.length, 1);
  assert.equal(promises[0].dueTime, null);
});

test('quotes inside code blocks do not count', () => {
  const text = "See log:\n[code]\nI'll retry the job tomorrow\n[/code]\nNothing else from me.";
  const { promises } = validatePromises({ promises: [{ quote: "I'll retry the job tomorrow", what: 'Retry', due_date: '2026-03-11' }] }, { ...ctx, text });
  assert.equal(promises.length, 0);
});

test('parseJsonLoose survives code fences and prose', () => {
  assert.deepEqual(parseJsonLoose('```json\n{"promises":[]}\n```'), { promises: [] });
  assert.equal(parseJsonLoose('no json here'), null);
});

test('customers and empty comments skip the model', () => {
  assert.equal(shouldExtract({ authorRole: 'customer', text: "I'll send logs tomorrow" }), false);
  assert.equal(shouldExtract({ authorRole: 'agent', text: 'ok' }), false);
  assert.equal(shouldExtract({ authorRole: 'agent', text: "I'll check tomorrow" }), true);
});

test('extract prompt states local time and calendar', () => {
  const m = buildExtractMessages({ text: 'x', createdIso: '2026-03-13T02:00:00Z', tz: 'America/Los_Angeles', authorRole: 'agent', visibility: 'internal' });
  assert.match(m[1].content, /Thursday 2026-03-12 at 19:00 \(America\/Los_Angeles\)/);
  assert.match(m[1].content, /internal note/);
});

test('validateKept needs evidence present in the new comment', () => {
  const open = [{ id: 'c1-0', what: 'Send revised quote', quote: 'q' }];
  const text = 'Attached is the revised quote, v3.';
  assert.deepEqual(validateKept('{"kept":[{"id":"c1-0","evidence":"Attached is the revised quote"}]}', { open, text }), [{ id: 'c1-0', evidence: 'Attached is the revised quote' }]);
  assert.deepEqual(validateKept('{"kept":[{"id":"c1-0","evidence":"here is the quote you wanted"}]}', { open, text }), []);
  assert.deepEqual(validateKept('{"kept":[{"id":"zzz","evidence":"Attached is the revised quote"}]}', { open, text }), []);
});

test('status, sweep and board order', () => {
  const now = new Date('2026-03-13T20:00:00Z');
  const ps = [
    { id: 'a', dueAt: '2026-03-13T21:00:00Z', state: 'open' },
    { id: 'b', dueAt: '2026-03-13T10:00:00Z', state: 'open' },
    { id: 'c', dueAt: null, condition: 'parts arrive', state: 'open' },
    { id: 'd', dueAt: '2026-03-20T21:00:00Z', state: 'open' },
    { id: 'e', dueAt: '2026-03-13T10:00:00Z', state: 'kept' },
    { id: 'f', dueAt: '2026-03-13T10:00:00Z', state: 'open', warnedLateAt: 'x' },
  ];
  assert.deepEqual(ps.map((p) => statusOf(p, now)), ['due-soon', 'overdue', 'waiting', 'open', 'kept', 'overdue']);
  assert.deepEqual(sweepActions(ps, now).map((a) => `${a.type}:${a.promise.id}`), ['heads-up:a', 'overdue:b']);
  assert.deepEqual(sortForBoard(ps, now).map((p) => p.id), ['b', 'f', 'a', 'd', 'c', 'e']);
  assert.equal(timeLeftLabel(ps[1], now), '10h 0m late');
  assert.equal(timeLeftLabel(ps[3], now), '7 days left');
});

test('roleOf tells agents from customers', () => {
  const issue = { fields: { reporter: { accountId: 'cust' } } };
  assert.equal(roleOf({ author: { accountId: 'a1', accountType: 'atlassian' } }, issue), 'agent');
  assert.equal(roleOf({ author: { accountId: 'x', accountType: 'customer' } }, issue), 'customer');
  // A licensed user who reported the issue is still an agent (single-user test sites).
  assert.equal(roleOf({ author: { accountId: 'cust', accountType: 'atlassian' }, jsdPublic: true }, issue), 'agent');
  assert.equal(roleOf({ author: { accountId: 'bot', accountType: 'app' } }, issue), 'app');
  assert.equal(fixOffset('2026-03-12T16:40:00.000+0000'), '2026-03-12T16:40:00.000+00:00');
});

test('a deadline earlier than the comment moves to the end of that day, never starts late', () => {
  // 19:00 in Seoul, "today" -> 17:00 would already be past.
  const text = "I'll send it today.";
  const createdIso = '2026-03-10T10:00:00.000Z'; // 19:00 KST
  const { promises } = validatePromises({ promises: [{ quote: "I'll send it today", what: 'Send it', due_date: '2026-03-10' }] }, { text, createdIso, tz: 'Asia/Seoul' });
  assert.equal(promises[0].dueAt, '2026-03-10T14:59:00.000Z'); // 23:59 KST
  // 23:30 local: end of day is too close, so 2 hours from now.
  const late = validatePromises({ promises: [{ quote: "I'll send it today", what: 'Send it', due_date: '2026-03-10' }] }, { text, createdIso: '2026-03-10T14:30:00.000Z', tz: 'Asia/Seoul' });
  assert.equal(late.promises[0].dueAt, '2026-03-10T16:30:00.000Z');
  // The shown date follows the moved deadline (01:30 the next day in Seoul).
  assert.equal(late.promises[0].dueDate, '2026-03-11');
  assert.equal(late.promises[0].dueTime, '01:30');
});

test('late notes are skipped more than a day after the deadline', () => {
  const now = new Date('2026-03-20T12:00:00Z');
  const ps = [
    { id: 'old', dueAt: '2026-03-10T10:00:00Z', state: 'open' },
    { id: 'new', dueAt: '2026-03-20T10:00:00Z', state: 'open' },
  ];
  assert.deepEqual(sweepActions(ps, now).map((a) => a.promise.id), ['new']);
});
