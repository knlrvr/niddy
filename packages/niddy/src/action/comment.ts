// Posting the report on a pull request: one comment that each run updates in place, found by a
// marker at its top, so a busy pull request doesn't fill up with reports.

export const MARKER = '<!-- niddy report -->';

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type CommentTarget = { api: string; repository: string; pullRequest: number; token: string };

/** Creates the report comment, or updates the one an earlier run left. */
export async function upsertComment(t: CommentTarget, body: string, fetchImpl: Fetch = fetch as unknown as Fetch): Promise<'created' | 'updated'> {
  const headers = { authorization: `Bearer ${t.token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'x-github-api-version': '2022-11-28' };
  const call = async (url: string, method = 'GET', payload?: unknown) => {
    const response = await fetchImpl(url, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} ${url}`);
    return response.json();
  };
  const text = `${MARKER}\n${body}`;
  for (let page = 1; ; page++) {
    const comments = (await call(`${t.api}/repos/${t.repository}/issues/${t.pullRequest}/comments?per_page=100&page=${page}`)) as { id: number; body?: string }[];
    const mine = comments.find((c) => c.body?.startsWith(MARKER));
    if (mine) {
      await call(`${t.api}/repos/${t.repository}/issues/comments/${mine.id}`, 'PATCH', { body: text });
      return 'updated';
    }
    if (comments.length < 100) break;
  }
  await call(`${t.api}/repos/${t.repository}/issues/${t.pullRequest}/comments`, 'POST', { body: text });
  return 'created';
}
