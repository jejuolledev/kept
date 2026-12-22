// Forge entry points: comment trigger, hourly sweep, UI resolver, Rovo actions.
import Resolver from '@forge/resolver';
import { Queue } from '@forge/events';
import { jira } from './forge/jira.js';
import { store } from './forge/store.js';
import { forgeChat } from './forge/llm.js';
import { boardFor, postCustomerUpdate, present, processComment, reschedulePromise, scanIssue, setState, sweep as runSweep } from './core/pipeline.js';
import { sortForBoard } from './core/status.js';

const deps = { jira, store, llm: forgeChat };

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

// Reading old comments can take minutes, longer than a UI or Rovo call may run,
// so it goes to a queue and a consumer with a long timeout does the work.
const scanQueue = new Queue({ key: 'kept-scan' });

// Every promise on one issue, or none when the current user cannot open it.
async function issuePromises(issueKey) {
  const allowed = await jira.visibleToUser([issueKey]);
  if (!allowed.has(issueKey)) return { issueKey, promises: [] };
  const info = allowed.get ? allowed.get(issueKey) : null;
  const now = new Date();
  return { issueKey, promises: sortForBoard(await store.listIssue(issueKey), now).map((p) => present(p, now, info)) };
}

async function queueScan(issueKey) {
  await scanQueue.push({ body: { issueKey } });
  return { ok: true, queued: true, issueKey };
}

// ---- Trigger: avi:jira:commented:issue
export async function onComment(event) {
  const issueKey = event?.issue?.key;
  const commentId = event?.comment?.id;
  if (!issueKey || !commentId) return;
  try {
    const r = await processComment({ issueKey, commentId }, { ...deps });
    console.log(JSON.stringify({ at: 'onComment', ...r }));
  } catch (e) {
    console.error(`onComment ${issueKey}/${commentId}: ${e.message}`);
  }
}

// ---- Scheduled trigger: hourly reminders
export async function sweep() {
  const r = await runSweep(deps);
  console.log(JSON.stringify({ at: 'sweep', ...r }));
}

// ---- UI resolver (issue panel + promise board)
const resolver = new Resolver();

resolver.define('getIssuePromises', async ({ context }) => {
  const issueKey = context?.extension?.issue?.key;
  if (!issueKey) return { promises: [] };
  return issuePromises(issueKey);
});

resolver.define('setState', async ({ payload, context }) => {
  const { issueKey, id, state } = payload || {};
  if (!ISSUE_KEY.test(issueKey || '') || !['kept', 'dismissed', 'open'].includes(state)) return { ok: false, error: 'Bad request.' };
  return setState({ issueKey, id, state, accountId: context?.accountId }, deps);
});

resolver.define('rescanIssue', async ({ context }) => {
  const issueKey = context?.extension?.issue?.key;
  if (!issueKey) return { ok: false };
  const allowed = await jira.visibleToUser([issueKey]);
  if (!allowed.has(issueKey)) return { ok: false };
  return queueScan(issueKey);
});

resolver.define('getBoard', async ({ payload, context }) => {
  const scope = payload?.scope === 'mine' ? 'mine' : 'team';
  return { scope, promises: await boardFor({ scope, accountId: context?.accountId }, deps) };
});

export const resolverHandler = resolver.getDefinitions();

// ---- Rovo actions (also exposed as MCP tools)
function accountIdOf(payload, context) {
  return context?.principal?.accountId || context?.accountId || payload?.context?.accountId || null;
}
function issueKeyOf(payload) {
  const k = String(payload?.issueKey || payload?.context?.jira?.issueKey || '').trim().toUpperCase();
  return ISSUE_KEY.test(k) ? k : null;
}

export async function actionListOpen(payload, context) {
  const scope = String(payload?.scope || 'mine').toLowerCase() === 'team' ? 'team' : 'mine';
  const hours = Number(payload?.withinHours);
  const promises = await boardFor({ scope, accountId: accountIdOf(payload, context), hours }, deps);
  return { scope, count: promises.length, promises };
}

export async function actionIssuePromises(payload) {
  const issueKey = issueKeyOf(payload);
  if (!issueKey) return { error: 'Give an issue key like SUP-12.' };
  return issuePromises(issueKey);
}

export async function actionMarkKept(payload, context) {
  const issueKey = issueKeyOf(payload);
  const id = String(payload?.promiseId || '').trim();
  if (!issueKey || !id) return { error: 'Give the issue key and the promise id.' };
  return setState({ issueKey, id, state: 'kept', accountId: accountIdOf(payload, context), note: payload?.note ? String(payload.note).slice(0, 200) : null }, deps);
}

function rescheduleInputs(payload) {
  return {
    issueKey: issueKeyOf(payload),
    id: String(payload?.promiseId || '').trim(),
    newDue: String(payload?.newDue || payload?.newDueLocal || payload?.newDueText || '').trim().slice(0, 80),
  };
}

// Works out the new deadline and changes nothing, so the agent can show it first.
export async function actionPreviewReschedule(payload, context) {
  const { issueKey, id, newDue } = rescheduleInputs(payload);
  if (!issueKey || !id) return { error: 'Give the issue key and the promise id.' };
  const r = await reschedulePromise({ issueKey, id, newDue, accountId: accountIdOf(payload, context), dryRun: true }, deps);
  return r.ok ? r : { error: r.error };
}

export async function actionReschedule(payload, context) {
  const { issueKey, id, newDue } = rescheduleInputs(payload);
  if (!issueKey || !id) return { error: 'Give the issue key and the promise id.' };
  const reason = payload?.reason ? String(payload.reason).slice(0, 200) : null;
  const r = await reschedulePromise({ issueKey, id, newDue, reason, accountId: accountIdOf(payload, context) }, deps);
  console.log(JSON.stringify({ at: 'reschedule', issueKey, id, ok: r.ok, newDueAt: r.newDueAt || null }));
  return r.ok ? r : { error: r.error };
}

export async function actionPostUpdate(payload, context) {
  const issueKey = issueKeyOf(payload);
  if (!issueKey) return { error: 'Give an issue key like SUP-12.' };
  const promiseId = String(payload?.promiseId || '').trim() || null;
  const r = await postCustomerUpdate({ issueKey, message: payload?.message, promiseId, accountId: accountIdOf(payload, context) }, deps);
  console.log(JSON.stringify({ at: 'customerUpdate', issueKey, ok: r.ok, commentId: r.commentId || null, postedAs: r.ok ? (r.postedAs.startsWith('the Kept app') ? 'app' : 'user') : null }));
  return r.ok ? r : { error: r.error };
}

export async function actionScanIssue(payload) {
  const issueKey = issueKeyOf(payload);
  if (!issueKey) return { error: 'Give an issue key like SUP-12.' };
  const allowed = await jira.visibleToUser([issueKey]);
  if (!allowed.has(issueKey)) return { error: `You cannot open ${issueKey}.` };
  await queueScan(issueKey);
  return { queued: true, issueKey, message: `Kept is reading the comments on ${issueKey} in the background. Ask again in a minute.` };
}

// ---- Queue consumer: backfill one issue
const worker = new Resolver();
worker.define('scan', async ({ payload }) => {
  const issueKey = payload?.issueKey;
  if (!ISSUE_KEY.test(issueKey || '')) return;
  const r = await scanIssue(issueKey, { ...deps });
  console.log(JSON.stringify({ at: 'scan', ...r }));
});
export const scanWorker = worker.getDefinitions();
