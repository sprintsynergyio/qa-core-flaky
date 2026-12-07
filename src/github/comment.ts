/** Hidden marker so a later run updates the same pull request comment. */
export const COMMENT_MARKER = '<!-- qa-core-flaky-triage -->';

export type IssueComment = {
  id: number;
  body: string;
};

export type CommentPlan =
  | { action: 'create'; body: string }
  | { action: 'update'; id: number; body: string };

/**
 * One comment body. The marker is the first line, then the triage Markdown.
 * The same Markdown always renders the same body.
 */
export function renderTriageComment(markdown: string): string {
  const body = markdown.endsWith('\n') ? markdown : `${markdown}\n`;
  return `${COMMENT_MARKER}\n${body}`;
}

/**
 * Update the first comment that already has the marker.
 * Anything else is left alone, so a second run does not add another comment.
 */
export function planComment(comments: readonly IssueComment[], markdown: string): CommentPlan {
  const body = renderTriageComment(markdown);
  const existing = comments.find((comment) => comment.body.includes(COMMENT_MARKER));
  if (existing) return { action: 'update', id: existing.id, body };
  return { action: 'create', body };
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type GitHubCommentClient = {
  fetch: FetchLike;
  /** API origin, without a trailing slash. */
  api: string;
  /** `owner/repo`. */
  repo: string;
  /** Pull request number. */
  number: number;
  token: string;
};

/**
 * Read every issue comment on the pull request.
 * Pages are 100 comments. An empty page ends the list.
 */
export async function listIssueComments(client: GitHubCommentClient): Promise<IssueComment[]> {
  const comments: IssueComment[] = [];
  for (let page = 1; page < 100; page += 1) {
    const response = await client.fetch(
      `${client.api}/repos/${client.repo}/issues/${client.number}/comments?per_page=100&page=${page}`,
      { headers: githubHeaders(client.token) },
    );
    if (!response.ok) {
      throw new Error(`GitHub comments list failed with ${response.status}.`);
    }
    const body = (await response.json()) as unknown;
    if (!Array.isArray(body)) throw new Error('GitHub comments list was not an array.');
    for (const item of body) {
      if (!isObject(item) || typeof item.id !== 'number' || typeof item.body !== 'string') continue;
      comments.push({ id: item.id, body: item.body });
    }
    if (body.length < 100) break;
  }
  return comments;
}

/**
 * Create or update the one triage comment.
 * Returns the comment id that was written.
 */
export async function writeTriageComment(client: GitHubCommentClient, markdown: string): Promise<number> {
  const comments = await listIssueComments(client);
  const plan = planComment(comments, markdown);
  if (plan.action === 'update') {
    const response = await client.fetch(`${client.api}/repos/${client.repo}/issues/comments/${plan.id}`, {
      method: 'PATCH',
      headers: githubHeaders(client.token),
      body: JSON.stringify({ body: plan.body }),
    });
    if (!response.ok) throw new Error(`GitHub comment update failed with ${response.status}.`);
    return plan.id;
  }
  const response = await client.fetch(`${client.api}/repos/${client.repo}/issues/${client.number}/comments`, {
    method: 'POST',
    headers: githubHeaders(client.token),
    body: JSON.stringify({ body: plan.body }),
  });
  if (!response.ok) throw new Error(`GitHub comment create failed with ${response.status}.`);
  const created = (await response.json()) as unknown;
  if (!isObject(created) || typeof created.id !== 'number') {
    throw new Error('GitHub comment create did not return an id.');
  }
  return created.id;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'qa-core-flaky',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
