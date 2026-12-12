import { z } from "zod";
import { defineRpc } from "@getpaseo/plugin";
const id = z.number().int().positive(),
  text = z.string(),
  body = text.min(1).max(65536);
export const base = z.object({
  workspaceId: text.min(1),
  connection: text.min(1),
  repo: text.min(1),
  browse: z.boolean().optional(),
});
const state = z.enum(["open", "closed"]),
  kind = z.enum(["issue", "pull"]);
export const mergeStyle = z.enum([
  "merge",
  "rebase",
  "rebase-merge",
  "squash",
  "fast-forward-only",
]);
export type MergeStyle = z.infer<typeof mergeStyle>;
const sha = text.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i);
const commit = z.object({ sha: text, subject: text, author: text, url: text });
export type Commit = z.infer<typeof commit>;
export const item = z.object({
  n: id,
  kind,
  title: text,
  body: text,
  author: text,
  url: text,
  state: z.enum(["open", "closed", "merged"]),
  locked: z.boolean(),
  labels: text.array(),
  assignees: text.array(),
  milestone: z.number(),
  milestoneTitle: text.optional(),
  head: text,
  branch: text,
  draft: z.boolean().optional(),
  mergeable: z.boolean().optional(),
  sourceBranch: text.optional(),
  sourceRepo: text.optional(),
  baseBranch: text.optional(),
});
export type Item = z.infer<typeof item>;
const attachmentList = z.array(z.object({ id, name: text, url: text }));
export type CommentAttachment = z.infer<typeof attachmentList>[number];
export const event = z.object({
  id: text,
  type: text,
  author: text,
  at: text,
  body: text,
  url: text,
  target: text,
  targetUrl: text,
  commentId: z.number(),
  attachments: attachmentList.optional(),
  reviewId: z.number(),
  oldTitle: text.optional(),
  push: z.object({ ids: sha.array(), force: z.boolean() }).optional(),
  updated: text,
});
export type Event = z.infer<typeof event>;
const milestone = z.object({
  id,
  title: text,
  description: text,
  state,
  due: text,
  open: z.number(),
  closed: z.number(),
});
export type Milestone = z.infer<typeof milestone>;
const page = z.number().int().min(1).max(100000);
export const targets = defineRpc({
  name: "desk.targets",
  input: z.object({ workspaceId: text }),
  output: z.object({
    choices: z.array(base.omit({ workspaceId: true }).extend({ kind: text })),
    submodules: z.array(z.object({ connection: text, repo: text })).optional(),
    connections: text.array().optional(),
    preferred: base.omit({ workspaceId: true }).nullable(),
  }),
});
export const searchRepositories = defineRpc({
  name: "desk.search-repositories",
  input: z.object({ connection: text, q: text.max(256), page }),
  output: text.array(),
});
export const identity = defineRpc({
  name: "desk.identity",
  input: base,
  output: z.object({
    login: text,
    write: z.boolean(),
    archived: z.boolean(),
    attachments: z.boolean().optional(),
    imagesOnly: z.boolean().optional(),
    methods: mergeStyle.array().optional(),
    autoMerge: z.boolean().optional(),
    url: text,
  }),
});
const count = z.number().int().nonnegative().nullable();
const unreadThread = z.object({
  n: id,
  id: text.regex(/^[1-9]\d*$/),
  updated: text,
});
export type UnreadThread = z.infer<typeof unreadThread>;
export const markItemRead = defineRpc({
  name: "desk.mark-item-read",
  input: base.extend(unreadThread.shape),
  output: z.boolean(),
});
export const unreadItems = defineRpc({
  name: "desk.unread-threads",
  input: base,
  output: unreadThread.array(),
});
export const listCounts = defineRpc({
  name: "desk.list-counts",
  input: base.extend({ state, q: text, milestone: z.number() }),
  output: z.object({ issue: count, pull: count }),
});
export const list = defineRpc({
  name: "desk.list",
  input: base.extend({ kind, state, page, q: text, milestone: z.number() }),
  output: item.array(),
});
export const detail = defineRpc({
  name: "desk.detail",
  input: base.extend({ n: id, kind }),
  output: item,
});
export const commentImage = defineRpc({
  name: "desk.comment-image",
  input: base.extend({
    name: text.regex(/^[a-f0-9]{64}\.(png|jpg|gif|webp)$/),
  }),
  output: z.object({ url: text.url() }),
});
export const comment = defineRpc({
  name: "desk.comment",
  input: base.extend({ n: id, cid: id }),
  output: event,
});
export const timelineAnchor = defineRpc({
  name: "desk.timeline-anchor",
  input: base.extend({ n: id, cid: id }),
  output: z.object({ page, rows: event.array() }),
});
export const timeline = defineRpc({
  name: "desk.timeline",
  input: base.extend({ n: id, page }),
  output: event.array(),
});
export const reviewNotes = defineRpc({
  name: "desk.review-notes",
  input: base.extend({ n: id, reviewId: id, page }),
  output: z.array(
    z.object({
      id,
      path: text,
      line: z.number(),
      body: text,
      author: text,
      url: text,
    }),
  ),
});
export const assets = defineRpc({
  name: "desk.assets",
  input: base.extend({ cid: id }),
  output: attachmentList,
});
export const milestones = defineRpc({
  name: "desk.milestones",
  input: base.extend({ page }),
  output: milestone.array(),
});
export const branchCleanup = defineRpc({
  name: "desk.pr-branch-cleanup",
  input: base.extend({ n: id, head: sha }),
  output: z.object({ reason: text }),
});
export const commitPull = defineRpc({
  name: "desk.commit-pull",
  input: base.extend({ sha, related: id.array().max(6) }),
  output: id.nullable(),
});
export const commits = defineRpc({
  name: "desk.pr-commits",
  input: base.extend({ n: id, page }),
  output: commit.array(),
});
export const pushed = defineRpc({
  name: "desk.push-commits",
  input: base.extend({ ids: sha.array().min(1).max(5) }),
  output: commit.array(),
});
export const checks = defineRpc({
  name: "desk.pr-checks",
  input: base.extend({ head: sha, page }),
  output: z.object({
    state: text,
    rows: z.array(
      z.object({ name: text, state: text, url: text, detail: text }),
    ),
  }),
});
export const files = defineRpc({
  name: "desk.files",
  input: base.extend({ n: id, commit: sha.optional(), page }),
  output: z.array(
    z.object({
      path: text,
      previous: text,
      page: page.optional(),
      added: z.number(),
      deleted: z.number(),
    }),
  ),
});
export const diff = defineRpc({
  name: "desk.diff",
  input: base.extend({
    n: id,
    commit: sha.optional(),
    path: text,
    previous: text,
    filePage: page.optional(),
    head: text,
  }),
  output: z.object({ patch: text, truncated: z.boolean() }),
});
export const contextLines = defineRpc({
  name: "desk.context-lines",
  input: base.extend({
    n: id,
    commit: sha.optional(),
    path: text,
    head: text,
    start: id,
    count: z.number().int().min(1).max(40),
  }),
  output: z.object({ lines: z.array(text), more: z.boolean() }),
});
export const suggest = defineRpc({
  name: "desk.suggest",
  input: base.extend({ type: z.enum(["@", "#"]), q: text }),
  output: z.array(z.object({ insert: text, label: text })),
});
export const note = z.object({
  revision: text.optional(),
  path: text.min(1),
  old: z.number().int().nonnegative(),
  line: z.number().int().nonnegative(),
  body,
});
export type Note = z.infer<typeof note>;
export const command = z.discriminatedUnion("op", [
  z.object({ op: z.literal("remove-wip"), title: text.min(1) }),
  z.object({ op: z.literal("cancel-auto-merge"), head: sha }),
  z.object({ op: z.literal("comment"), body }),
  z.object({
    op: z.literal("merge"),
    whenChecksSucceed: z.boolean().optional(),
    head: sha,
    method: mergeStyle,
    deleteSource: z.boolean().optional(),
  }),
  z.object({ op: z.literal("edit"), cid: id, body, updated: text }),
  z.object({
    op: z.literal("link-assets"),
    cid: id,
    ids: id.array().min(1).max(100),
  }),
  z.object({
    op: z.literal("link-images"),
    cid: id,
    urls: z
      .array(
        text.regex(
          /^https:\/\/github\.com\/user-attachments\/assets\/[a-zA-Z0-9-]+$/,
        ),
      )
      .min(1)
      .max(100),
  }),
  z.object({ op: z.literal("delete"), cid: id, updated: text }),
  z.object({ op: z.literal("state"), state }),
  z.object({ op: z.literal("create"), title: body, body: text }),
  z.object({
    op: z.literal("assign"),
    milestone: z.number().int().nonnegative(),
  }),
  z.object({
    op: z.literal("milestone"),
    id: z.number().int().nonnegative(),
    title: body,
    description: text,
    due: text,
    state,
  }),
  z.object({
    op: z.literal("review"),
    head: text.min(1),
    verdict: z.enum(["COMMENT", "APPROVED", "REQUEST_CHANGES"]),
    summary: text,
    notes: note.array().max(100),
  }),
  z.object({
    op: z.literal("attach"),
    cid: id,
    file: text.min(1).max(4096),
    base64: text
      .max(2796204)
      .regex(/^[A-Za-z0-9+/]*={0,2}$/)
      .optional(),
  }),
  z.object({
    op: z.literal("react"),
    cid: id,
    emoji: z.enum(["+1", "heart", "hooray"]),
    remove: z.boolean(),
  }),
]);
export type Command = z.infer<typeof command>;
export const mutate = defineRpc({
  name: "desk.change",
  input: base.extend({ n: id, kind, command }),
  output: z.object({ id: z.number().optional(), url: text.optional() }),
});
export type Target = z.infer<typeof base>;

const actionRun = z.object({
  id,
  number: id,
  title: text,
  workflow: text,
  state: text,
  branch: text,
  sha: text,
  event: text,
  actor: text,
  at: text,
  url: text,
});
const actionJob = z.object({
  id,
  name: text,
  state: text,
  steps: z.array(z.object({ name: text, state: text })),
});
export type ActionRun = z.infer<typeof actionRun>;
export const actionRuns = defineRpc({
  name: "desk.action-runs",
  input: base.extend({ page }),
  output: actionRun.array(),
});
export const actionRunDetail = defineRpc({
  name: "desk.action-run",
  input: base.extend({ id }),
  output: actionRun,
});
export const actionJobs = defineRpc({
  name: "desk.action-jobs",
  input: base.extend({ id, page }),
  output: actionJob.array(),
});
export const actionJobDetail = defineRpc({
  name: "desk.action-job",
  input: base.extend({ id }),
  output: actionJob,
});
export const actionLog = defineRpc({
  name: "desk.action-log",
  input: base.extend({ id }),
  output: text,
});
export const controlRun = defineRpc({
  name: "desk.control-run",
  input: base.extend({ id, operation: z.enum(["cancel", "rerun"]) }),
  output: z.boolean(),
});

export const dispatchAction = defineRpc({
  name: "desk.dispatch-action",
  input: base.extend({
    workflow: text
      .min(1)
      .max(255)
      .regex(/^[^/\\\x00-\x1f]+\.ya?ml$/i),
    ref: text.trim().min(1).max(255),
    inputs: z.record(text, text),
  }),
  output: z.boolean(),
});
