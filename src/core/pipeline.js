// The work behind every entry point. Dependencies are passed in, so the same
// code runs in Forge and in the unit tests with fakes.

import { adfToText } from './adf.js';
import { buildExtractMessages, parseJsonLoose, shouldExtract, validatePromises } from './extract.js';
import { buildFulfilMessages, validateKept } from './fulfil.js';
import { isValidTimeZone } from './dates.js';
import { reminderText, sortForBoard, statusOf, sweepActions, timeLeftLabel } from './status.js';
import { applyReschedule, parseNewDue, rescheduleInfo } from './reschedule.js';

// A customer update written through Kept is expected back from the comment
// trigger within this window and is not read as a new promise.
export const OWN_UPDATE_WINDOW_MS = 15 * 60 * 1000;
const sameText = (a, b) => String(a || '').replace(/\s+/g, ' ').trim() === String(b || '').replace(/\s+/g, ' ').trim();

export function fixOffset(ts) {
  return String(ts).replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
}

// Who wrote the comment, seen from the support desk.
export function roleOf(comment, issue) {
  const author = comment?.author || {};
  if (author.accountType === 'app') return 'app';
  // Portal-only JSM customers have accountType "customer". Licensed users are
  // treated as agents even when they reported the issue themselves.
  if (author.accountType === 'customer') return 'customer';
  return 'agent';
}

// Per-run cache so a backfill of many comments reads the issue and each user once.
function cached(deps) {
  if (deps.cache) return deps.cache;
  const issues = new Map(); const users = new Map();
  deps.cache = {
    issue: (k) => { if (!issues.has(k)) issues.set(k, deps.jira.getIssueBasics(k)); return issues.get(k); },
    user: (id) => { if (!users.has(id)) users.set(id, deps.jira.getUser(id).catch(() => null)); return users.get(id); },
  };
  return deps.cache;
}

// options.comment: the comment object when the caller already has it (backfill).
// options.historical: true for backfill; old deadlines are recorded without reminders.
export async function processComment({ issueKey, commentId }, deps, options = {}) {
  const { jira, store, llm, now = () => new Date() } = deps;
  if (await store.wasScanned(issueKey, commentId)) return { skipped: 'already scanned' };
  const c = cached(deps);
  const [comment, issue] = await Promise.all([options.comment || jira.getComment(issueKey, commentId), c.issue(issueKey)]);
  // Comments restricted to a role or group are never read or shown.
  if (comment?.visibility) {
    await store.markScanned(issueKey, commentId);
    return { issueKey, commentId, kept: [], created: [], skipped: 'restricted comment' };
  }
  const role = roleOf(comment, issue);
  const text = adfToText(comment.body);
  const author = comment.author || {};
  const result = { issueKey, commentId, role, kept: [], created: [] };
  if (role !== 'agent' || !shouldExtract({ authorRole: role, text })) {
    await store.markScanned(issueKey, commentId);
    return { ...result, skipped: role === 'agent' ? 'too short' : `author is ${role}` };
  }
  // An update the agent sent through Kept right after moving a deadline says
  // the same promise again with its new date. Reading it would track it twice.
  const own = store.getOwnUpdate ? await store.getOwnUpdate(issueKey) : null;
  if (own && own.by === author.accountId && now().getTime() - Date.parse(own.at) < OWN_UPDATE_WINDOW_MS && sameText(own.text, text)) {
    await store.markScanned(issueKey, commentId);
    return { ...result, skipped: 'update sent through Kept' };
  }
  let tz = 'UTC';
  const user = await c.user(author.accountId);
  if (isValidTimeZone(user?.timeZone)) tz = user.timeZone;
  else console.warn(`Kept: no time zone visible for ${author.accountId}; using UTC`);
  const createdIso = new Date(fixOffset(comment.created)).toISOString();
  const visibility = comment.jsdPublic === false ? 'internal' : 'public';
  // jsdPublic only exists on Jira Service Management comments; reminders are
  // internal notes, which only JSM supports.
  const jsm = comment.jsdPublic !== undefined;

  // 1. Does this comment deliver something the same person promised earlier?
  const existing = await store.listIssue(issueKey);
  const open = existing.filter((p) => p.authorId === author.accountId && ['open', 'due-soon', 'overdue', 'waiting'].includes(statusOf(p, now())));
  if (open.length) {
    const { text: raw } = await llm(buildFulfilMessages({ open, text }), { maxTokens: 300 });
    const kept = validateKept(raw, { open, text });
    for (const k of kept) {
      const p = open.find((x) => x.id === k.id);
      // eslint-disable-next-line no-await-in-loop
      await store.save({ ...p, state: 'kept', keptAt: now().toISOString(), keptBy: 'comment', keptCommentId: commentId, keptEvidence: k.evidence });
      result.kept.push(k.id);
    }
  }

  // 2. New promises in this comment.
  const { text: raw } = await llm(buildExtractMessages({ text, createdIso, tz, authorRole: 'agent', visibility }), { maxTokens: 600 });
  const { promises, rejected } = validatePromises(parseJsonLoose(raw), { text, createdIso, tz });
  const nowIso = now().toISOString();
  for (let i = 0; i < promises.length; i += 1) {
    const past = options.historical && promises[i].dueAt && Date.parse(promises[i].dueAt) < now().getTime();
    const p = {
      id: `${commentId}-${i}`,
      issueKey,
      commentId,
      authorId: author.accountId,
      authorName: author.displayName || 'Agent',
      tz,
      visibility,
      ...promises[i],
      state: 'open',
      createdAt: createdIso,
      jsm,
      // Found by a backfill after its deadline: listed, but no reminders.
      ...(past ? { backfilled: true, warnedSoonAt: nowIso, warnedLateAt: nowIso } : {}),
    };
    // eslint-disable-next-line no-await-in-loop
    await store.save(p);
    result.created.push(p.id);
  }
  result.rejected = rejected.length;
  await store.markScanned(issueKey, commentId);
  return result;
}

export async function scanIssue(issueKey, deps) {
  const comments = await deps.jira.listComments(issueKey);
  const out = { issueKey, comments: comments.length, created: 0, kept: 0 };
  for (const c of comments) {
    // Oldest first, so a later "here it is" can close an earlier promise.
    // eslint-disable-next-line no-await-in-loop
    const r = await processComment({ issueKey, commentId: c.id }, deps, { comment: c, historical: true });
    out.created += r.created?.length || 0;
    out.kept += r.kept?.length || 0;
  }
  return out;
}

export async function sweep(deps) {
  const { jira, store, now = () => new Date() } = deps;
  const all = await store.listAll();
  const actions = sweepActions(all.filter((p) => p.jsm !== false), now());
  let sent = 0;
  for (const a of actions) {
    const p = a.promise;
    try {
      // eslint-disable-next-line no-await-in-loop
      await jira.addInternalNote(p.issueKey, [[
        { type: 'mention', attrs: { id: p.authorId } },
        { type: 'text', text: `, ${reminderText(a.type, p)}` },
      ]]);
      sent += 1;
    } catch { /* try again next hour */ continue; }
    const stamp = now().toISOString();
    // eslint-disable-next-line no-await-in-loop
    await store.save(a.type === 'heads-up' ? { ...p, warnedSoonAt: stamp } : { ...p, warnedLateAt: stamp });
  }
  return { checked: all.length, actions: actions.length, sent };
}

// What a person sees: only promises on issues they can open.
export async function visiblePromises(list, deps) {
  const allowed = await deps.jira.visibleToUser(list.map((p) => p.issueKey));
  return list.filter((p) => allowed.has(p.issueKey));
}

// info: { summary, customer } for the issue, when the caller has it.
export function present(p, now = new Date(), info = null) {
  return {
    ...(info ? { ticket: info.summary || null, customer: info.customer || null } : {}),
    rescheduled: rescheduleInfo(p),
    id: p.id,
    issueKey: p.issueKey,
    status: statusOf(p, now),
    quote: p.quote,
    what: p.what,
    owner: p.authorName,
    ownerId: p.authorId,
    dueDate: p.dueDate,
    dueTime: p.dueTime,
    dueAt: p.dueAt,
    tz: p.tz,
    condition: p.condition,
    timeLeft: timeLeftLabel(p, now),
    keptEvidence: p.keptEvidence || null,
    visibility: p.visibility,
  };
}

export async function boardFor({ scope, accountId, hours }, deps) {
  const now = deps.now ? deps.now() : new Date();
  let list = await deps.store.listAll();
  list = list.filter((p) => !['kept', 'dismissed'].includes(statusOf(p, now)));
  if (scope === 'mine') list = list.filter((p) => p.authorId === accountId);
  if (Number.isFinite(hours) && hours > 0) {
    const limit = now.getTime() + hours * 3600000;
    list = list.filter((p) => p.dueAt && Date.parse(p.dueAt) <= limit);
  }
  const allowed = await deps.jira.visibleToUser(list.map((p) => p.issueKey));
  list = list.filter((p) => allowed.has(p.issueKey));
  return sortForBoard(list, now).map((p) => present(p, now, allowed.get ? allowed.get(p.issueKey) : null));
}

export async function setState({ issueKey, id, state, accountId, note }, deps) {
  const now = deps.now ? deps.now() : new Date();
  const allowed = await deps.jira.visibleToUser([issueKey]);
  if (!allowed.has(issueKey)) return { ok: false, error: `You cannot open ${issueKey}, so its promises cannot be changed.` };
  const p = await deps.store.get(issueKey, id);
  if (!p) return { ok: false, error: `No promise ${id} on ${issueKey}.` };
  const next = state === 'open'
    ? { ...p, state: 'open', keptAt: null, keptBy: null, keptEvidence: null }
    : { ...p, state, keptAt: now.toISOString(), keptBy: accountId || 'unknown', keptEvidence: note || p.keptEvidence || null };
  await deps.store.save(next);
  return { ok: true, promise: present(next, now) };
}

// Works out a new deadline for one promise and, unless dryRun is set, saves it.
// newDue is read by parseNewDue in the time zone of the person who made the promise.
export async function reschedulePromise({ issueKey, id, newDue, reason, accountId, dryRun = false }, deps) {
  const now = deps.now ? deps.now() : new Date();
  const allowed = await deps.jira.visibleToUser([issueKey]);
  if (!allowed.has(issueKey)) return { ok: false, error: `You cannot open ${issueKey}, so its promises cannot be changed.` };
  const p = await deps.store.get(issueKey, id);
  if (!p) return { ok: false, error: `No promise ${id} on ${issueKey}. Use get-issue-promises to find the id.` };
  const status = statusOf(p, now);
  if (status === 'kept' || status === 'dismissed') return { ok: false, error: `That promise is already ${status === 'kept' ? 'kept' : 'marked as not a promise'}. Reopen it in the Promises panel first.` };
  const tz = isValidTimeZone(p.tz) ? p.tz : 'UTC';
  const due = parseNewDue(newDue, { now, tz });
  if (!due.ok) return { ok: false, error: due.error };
  if (p.dueAt && due.dueAt === new Date(p.dueAt).toISOString()) return { ok: false, error: `That promise is already due ${due.when}.` };
  const info = allowed.get ? allowed.get(issueKey) : null;
  const before = present(p, now, info);
  const base = {
    ok: true,
    issueKey,
    promiseId: id,
    quote: p.quote,
    owner: p.authorName,
    customer: info?.customer || null,
    ticket: info?.summary || null,
    currentDeadline: p.dueDate ? `${p.dueDate} ${p.dueTime || '17:00'} (${tz})` : null,
    currentStatus: before.status,
    newDeadline: due.when,
    newDueAt: due.dueAt,
  };
  if (dryRun) return { ...base, saved: false, note: 'Nothing was changed. Show the user the quote and the new deadline, then call reschedule-promise with the same inputs once they agree.' };
  let byName = null;
  if (accountId) byName = (await deps.jira.getUser(accountId).catch(() => null))?.displayName || null;
  const next = applyReschedule(p, due, { reason, accountId, byName, now });
  await deps.store.save(next);
  return { ...base, saved: true, promise: present(next, now, info) };
}

function messageParagraphs(message) {
  return String(message || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
}

// Posts a reply the customer can see, as the person who asked for it.
// promiseId links the update to a promise Kept already tracks.
export async function postCustomerUpdate({ issueKey, message, promiseId, accountId }, deps) {
  const now = deps.now ? deps.now() : new Date();
  const paragraphs = messageParagraphs(message);
  const text = paragraphs.join('\n');
  if (!text) return { ok: false, error: 'The message is empty.' };
  if (text.length > 2000) return { ok: false, error: 'The message is longer than 2000 characters. Shorten it.' };
  const allowed = await deps.jira.visibleToUser([issueKey]);
  if (!allowed.has(issueKey)) return { ok: false, error: `You cannot open ${issueKey}, so you cannot reply on it.` };
  let p = null;
  if (promiseId) {
    p = await deps.store.get(issueKey, promiseId);
    if (!p) return { ok: false, error: `No promise ${promiseId} on ${issueKey}.` };
  }
  // The update restates a tracked promise when it names one, or when this
  // person moved a deadline on this ticket a moment ago.
  const justMoved = (await deps.store.listIssue(issueKey)).some((x) => {
    const last = (x.reschedules || [])[x.reschedules?.length - 1];
    return last && last.by === accountId && now.getTime() - Date.parse(last.at) < OWN_UPDATE_WINDOW_MS;
  });
  const restates = Boolean(p) || justMoved;
  if (restates && accountId && deps.store.setOwnUpdate) await deps.store.setOwnUpdate(issueKey, { text, by: accountId, at: now.toISOString() });
  let byName = null;
  if (accountId) byName = (await deps.jira.getUser(accountId).catch(() => null))?.displayName || null;
  let posted;
  try {
    posted = await deps.jira.addCustomerComment(issueKey, paragraphs, { byName });
  } catch (e) {
    return { ok: false, error: e.status === 403 ? `Jira did not let you comment on ${issueKey}.` : `The comment was not posted (${e.message}). Nothing was sent to the customer.` };
  }
  if (restates && posted.id) await deps.store.markScanned(issueKey, posted.id);
  if (p) {
    const fresh = (await deps.store.get(issueKey, promiseId)) || p;
    await deps.store.save({ ...fresh, updates: [...(fresh.updates || []), { commentId: posted.id || null, at: now.toISOString(), by: accountId || 'unknown', as: posted.as }].slice(-10) });
  }
  return {
    ok: true,
    issueKey,
    commentId: posted.id || null,
    postedAs: posted.as === 'user' ? (byName || 'you') : `the Kept app, signed "Sent by ${byName || 'a teammate'} via Kept"`,
    visibleToCustomer: true,
    readForNewPromises: !restates && posted.as === 'user',
    note: restates
      ? 'Posted. Kept does not read this comment as a new promise because it restates one it already tracks.'
      : (posted.as === 'user' ? 'Posted. If the message makes a new promise, Kept will pick it up like any other comment.' : 'Posted by the app. Kept does not read its own comments, so a promise in this message is not tracked.'),
  };
}
