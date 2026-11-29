// Forge entry points: comment trigger, hourly sweep, UI resolver, Rovo actions.
import Resolver from '@forge/resolver';
import { Queue } from '@forge/events';
import { jira } from './forge/jira.js';
import { store } from './forge/store.js';
import { forgeChat } from './forge/llm.js';
import { boardFor, present, processComment, scanIssue, setState, sweep as runSweep, visiblePromises } from './core/pipeline.js';
import { sortForBoard } from './core/status.js';

const deps = { jira, store, llm: forgeChat };

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

// Reading old comments can take minutes, longer than a UI or Rovo call may run,
// so it goes to a queue and a consumer with a long timeout does the work.
const scanQueue = new Queue({ key: 'kept-scan' });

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
  const list = await visiblePromises(await store.listIssue(issueKey), deps);
  return { issueKey, promises: sortForBoard(list).map((p) => present(p)) };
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
  const list = await visiblePromises(await store.listIssue(issueKey), deps);
  return { issueKey, promises: sortForBoard(list).map((p) => present(p)) };
}

export async function actionMarkKept(payload, context) {
  const issueKey = issueKeyOf(payload);
  const id = String(payload?.promiseId || '').trim();
  if (!issueKey || !id) return { error: 'Give the issue key and the promise id.' };
  return setState({ issueKey, id, state: 'kept', accountId: accountIdOf(payload, context), note: payload?.note ? String(payload.note).slice(0, 200) : null }, deps);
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
