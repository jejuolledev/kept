// Promise storage in Forge KVS (Atlassian-hosted).
import kvs, { WhereConditions } from '@forge/kvs';

const pKey = (issueKey, id) => `p:${issueKey}:${id}`;
const scanKey = (issueKey, commentId) => `s:${issueKey}:${commentId}`;

async function queryPrefix(prefix) {
  const out = [];
  let cursor;
  for (let page = 0; page < 50; page += 1) {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    // eslint-disable-next-line no-await-in-loop
    const res = await q.getMany();
    out.push(...(res.results || []).map((r) => r.value));
    cursor = res.nextCursor;
    if (!cursor) break;
  }
  return out;
}

export const store = {
  async save(p) { await kvs.set(pKey(p.issueKey, p.id), p); return p; },
  async get(issueKey, id) { return kvs.get(pKey(issueKey, id)); },
  async listIssue(issueKey) { return queryPrefix(`p:${issueKey}:`); },
  async listAll() { return queryPrefix('p:'); },
  async wasScanned(issueKey, commentId) { return Boolean(await kvs.get(scanKey(issueKey, commentId))); },
  async markScanned(issueKey, commentId) { await kvs.set(scanKey(issueKey, commentId), Date.now()); },
  // The last customer update sent through Kept on an issue: { text, by, at }.
  async setOwnUpdate(issueKey, value) { await kvs.set(`u:${issueKey}`, value); },
  async getOwnUpdate(issueKey) { return (await kvs.get(`u:${issueKey}`)) || null; },
};
