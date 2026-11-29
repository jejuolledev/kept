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
  // Returns the subset of issue keys the current user is allowed to browse.
  // bulkfetch reports missing or forbidden keys one by one instead of failing the batch.
  async visibleToUser(issueKeys) {
    const keys = [...new Set(issueKeys)].filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k));
    const visible = new Set();
    for (let i = 0; i < keys.length; i += 100) {
      const chunk = keys.slice(i, i + 100);
      // eslint-disable-next-line no-await-in-loop
      const res = await api.asUser().requestJira(route`/rest/api/3/issue/bulkfetch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ issueIdsOrKeys: chunk, fields: ['summary'] }),
      });
      if (!res.ok) continue;
      // eslint-disable-next-line no-await-in-loop
      const body = await res.json();
      (body.issues || []).forEach((it) => visible.add(it.key));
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
};
