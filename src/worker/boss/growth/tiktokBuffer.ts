/**
 * The TikTok loader's calls to Buffer (developers.buffer.com, read 2 Jan 2027). Buffer has no idempotency key on a
 * write, so every write answers one of three ways: done, refused (nothing was written), or unsure. Unsure is never
 * retried here: the loader looks in Buffer first. A list that could not be read whole is a failure, never an empty one.
 */
const API = "https://api.buffer.com";
const UPLOAD = "https://uploads.buffer.com/uploads";
const PAGES_MAX = 30;

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
/** The real network, named here so the file that writes to Buffer is the one the effect check reads. */
export const live: Fetch = (u, i) => fetch(u, i);
/** Only these say Buffer wrote nothing. Every other type, a new one included, may have taken the post. */
const REFUSALS = ["InvalidInputError", "LimitReachedError", "UnauthorizedError", "NotFoundError"];
export type Answer<T> = { ok: true; value: T } | { ok: false; unsure: boolean; why: string };

export interface BufferPost { id: string; text: string; status: string; dueAt: string | null; createdAt: string | null }

const refused = (why: string) => ({ ok: false as const, unsure: false, why });
const unsure = (why: string) => ({ ok: false as const, unsure: true, why });

async function gql<T>(f: Fetch, key: string, query: string, variables: unknown): Promise<Answer<T>> {
  let res: Response;
  try {
    res = await f(API, { method: "POST", redirect: "manual", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(20_000) });
  } catch (err) {
    return unsure(`Buffer did not answer (${err instanceof Error ? err.name : "error"})`);
  }
  if (res.status === 429) return refused("Buffer's request limit was reached");
  if (res.status === 401 || res.status === 403) return refused("Buffer refused the key");
  if (!res.ok) return unsure(`Buffer answered ${res.status}`);
  const body = (await res.json().catch(() => null)) as { data?: T | null; errors?: { message?: string }[] } | null;
  if (!body?.data || body.errors?.length) return unsure(`Buffer's answer was an error: ${body?.errors?.[0]?.message?.slice(0, 160) ?? "unreadable"}`);
  return { ok: true, value: body.data };
}

const b64 = (s: string) => {
  let out = "";
  for (const byte of new TextEncoder().encode(s)) out += String.fromCharCode(byte);
  return btoa(out);
};

/** The organisation that holds this channel, and every channel id the key can see. */
export async function channelsOf(f: Fetch, key: string): Promise<Answer<{ id: string; service: string; name: string; org: string }[]>> {
  const orgs = await gql<{ account: { organizations: { id: string }[] } }>(f, key, `query { account { organizations { id } } }`, {});
  if (!orgs.ok) return orgs;
  const out: { id: string; service: string; name: string; org: string }[] = [];
  for (const org of orgs.value.account?.organizations ?? []) {
    const r = await gql<{ channels: { id: string; service: string; name: string }[] }>(f, key,
      `query C($input: ChannelsInput!) { channels(input: $input) { id service name } }`, { input: { organizationId: org.id } });
    if (!r.ok) return r;
    if (!Array.isArray(r.value.channels)) return unsure("Buffer's channel list was unreadable");
    out.push(...r.value.channels.map((c) => ({ ...c, org: org.id })));
  }
  return { ok: true, value: out };
}

type PostPage = { posts: { edges: { node: BufferPost }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };

export async function listPosts(f: Fetch, key: string, org: string, channelId: string, statuses: string[]): Promise<Answer<BufferPost[]>> {
  const out: BufferPost[] = [];
  let after: string | null = null;
  for (let page = 0; page < PAGES_MAX; page++) {
    const r: Answer<PostPage> = await gql<PostPage>(f, key,
      `query P($first: Int, $after: String, $input: PostsInput!) { posts(first: $first, after: $after, input: $input) { edges { node { id text status dueAt createdAt } } pageInfo { hasNextPage endCursor } } }`,
      { first: 100, after, input: { organizationId: org, filter: { channelIds: [channelId], status: statuses } } });
    if (!r.ok) return r;
    const posts: PostPage["posts"] = r.value.posts;
    if (!Array.isArray(posts?.edges) || !posts.pageInfo) return unsure("Buffer's post list was unreadable");
    out.push(...posts.edges.map((e) => e.node));
    if (!posts.pageInfo.hasNextPage) return { ok: true, value: out };
    after = posts.pageInfo.endCursor;
  }
  return unsure("Buffer's post list did not end");
}

export async function uploadVideo(f: Fetch, key: string, org: string, name: string, bytes: ArrayBuffer): Promise<Answer<string>> {
  let res: Response;
  try {
    res = await f(UPLOAD, {
      method: "POST",
      redirect: "manual",
      headers: {
        authorization: `Bearer ${key}`, "tus-resumable": "1.0.0", "content-type": "application/offset+octet-stream",
        "upload-length": String(bytes.byteLength), "upload-metadata": `filename ${b64(name)},organizationId ${b64(org)}`,
      },
      body: bytes,
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    return refused(`Buffer did not take the file (${err instanceof Error ? err.name : "error"})`);
  }
  // An upload that fails posts nothing, so every failure here is safe to try again.
  const asset = res.ok ? ((await res.json().catch(() => null)) as { id?: string; status?: string } | null) : null;
  if (!asset?.id || asset.status !== "ready") return refused(`Buffer did not take the file (${res.status}${asset?.status ? `, ${asset.status}` : ""})`);
  return { ok: true, value: asset.id };
}

export interface NewPost { channelId: string; caption: string; assetId: string; dueAt: string; madeWithAi: boolean }

export async function createPost(f: Fetch, key: string, post: NewPost): Promise<Answer<string>> {
  const r = await gql<{ createPost: { __typename: string; post?: { id: string }; message?: string } }>(f, key,
    `mutation L($input: CreatePostInput!) { createPost(input: $input) { __typename ... on PostActionSuccess { post { id } } ... on MutationError { message } } }`,
    { input: {
      channelId: post.channelId, text: post.caption, assets: [{ video: { id: post.assetId } }],
      schedulingType: "automatic", mode: "customScheduled", dueAt: post.dueAt,
      // TikTok's "Promotional content" label (our own business), and the AI label when the video was made with AI.
      metadata: { tiktok: { isBrandOrganic: true, isAiGenerated: post.madeWithAi } },
    } });
  if (!r.ok) return r;
  const made = r.value.createPost;
  if (made?.post?.id) return { ok: true, value: made.post.id };
  const why = `Buffer refused the post: ${made?.message?.slice(0, 160) ?? "no reason given"}`;
  return made && REFUSALS.includes(made.__typename) ? refused(why) : unsure(why);
}

export async function readPost(f: Fetch, key: string, id: string): Promise<Answer<{ status: string }>> {
  const r = await gql<{ post: { id: string; status: string } | null }>(f, key, `query O($input: PostInput!) { post(input: $input) { id status } }`, { input: { id } });
  if (!r.ok) return r;
  return r.value.post ? { ok: true, value: { status: r.value.post.status } } : unsure("Buffer does not show the post");
}

export async function deletePost(f: Fetch, key: string, id: string): Promise<Answer<true>> {
  const r = await gql<{ deletePost: { __typename: string; id?: string; message?: string } }>(f, key,
    `mutation D($input: DeletePostInput!) { deletePost(input: $input) { __typename ... on DeletePostSuccess { id } ... on VoidMutationError { message } } }`, { input: { id } });
  if (!r.ok) return r;
  return r.value.deletePost?.__typename === "DeletePostSuccess" ? { ok: true, value: true } : refused(`Buffer would not delete it: ${r.value.deletePost?.message?.slice(0, 160) ?? "no reason given"}`);
}
