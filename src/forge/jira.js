// Jira REST calls. Reads that decide what a person may see go through asUser().
import api, { route } from '@forge/api';
import { textToAdf } from '../core/adf.js';

async function json(res, what) {
  if (!res.ok) {
    const err = new Error(`${what} failed: HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export const jira = {
  async getComment(issueKey, commentId) {
    const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment/${commentId}`);
    return json(res, 'read comment');
  },
  async listComments(issueKey) {
    const all = [];
    for (let startAt = 0; startAt < 500; startAt += 100) {
      // eslint-disable-next-line no-await-in-loop
      const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment?startAt=${startAt}&maxResults=100&orderBy=created`);
      // eslint-disable-next-line no-await-in-loop
      const body = await json(res, 'list comments');
      all.push(...(body.comments || []));
      if (all.length >= body.total || !(body.comments || []).length) break;
    }
    return all;
  },
  async getIssueBasics(issueKey) {
    const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=reporter,summary`);
    return json(res, 'read issue');
  },
  async getUser(accountId) {
    const res = await api.asApp().requestJira(route`/rest/api/3/user?accountId=${accountId}`);
    return json(res, 'read user');
  },
  // Returns the issues the current user is allowed to browse, as a Map of
  // key -> { summary, customer } (the reporter's name), read as that user.
  // bulkfetch reports missing or forbidden keys one by one instead of failing the batch.
  async visibleToUser(issueKeys) {
    const keys = [...new Set(issueKeys)].filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k));
    const visible = new Map();
    for (let i = 0; i < keys.length; i += 100) {
      const chunk = keys.slice(i, i + 100);
      // eslint-disable-next-line no-await-in-loop
      const res = await api.asUser().requestJira(route`/rest/api/3/issue/bulkfetch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ issueIdsOrKeys: chunk, fields: ['summary', 'reporter'] }),
      });
      if (!res.ok) continue;
      // eslint-disable-next-line no-await-in-loop
      const body = await res.json();
      (body.issues || []).forEach((it) => visible.set(it.key, { summary: it.fields?.summary || null, customer: it.fields?.reporter?.displayName || null }));
    }
    return visible;
  },
  async addInternalNote(issueKey, paragraphs) {
    const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        body: textToAdf(paragraphs),
        properties: [{ key: 'sd.public.comment', value: { internal: true } }],
      }),
    });
    return json(res, 'add note');
  },
  // A reply the customer can see: a public comment on Jira Service Management,
  // an ordinary comment elsewhere. Posted as the person who asked. When the
  // call has no user behind it (HTTP 401), the app posts it and signs it with
  // that person's name. A 403 means Jira refused this user, and is not retried
  // as the app.
  async addCustomerComment(issueKey, paragraphs, { byName } = {}) {
    const post = (client, paras) => client.requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        body: textToAdf(paras),
        properties: [{ key: 'sd.public.comment', value: { internal: false } }],
      }),
    });
    let res = null;
    try {
      res = await post(api.asUser(), paragraphs);
    } catch (e) {
      console.warn(`Kept: could not comment as the user on ${issueKey} (${e.message}); posting as the app`);
    }
    if (res && res.ok) return { id: (await res.json()).id, as: 'user' };
    if (res && res.status !== 401) await json(res, 'add comment');
    const signed = [...paragraphs, `Sent by ${byName || 'a teammate'} via Kept`];
    const body = await json(await post(api.asApp(), signed), 'add comment');
    return { id: body.id, as: 'app' };
  },
};
