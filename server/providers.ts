import { GitHub } from "./github.ts";
import { Forge } from "./forge.ts";
import type { Connection } from "./config.ts";

export type Repository = Pick<
  Forge,
  | "verifyLogin"
  | "searchRepositories"
  | "identity"
  | "list"
  | "counts"
  | "unreadItems"
  | "markItemRead"
  | "item"
  | "timeline"
  | "timelineAnchor"
  | "comment"
  | "milestones"
  | "commitPull"
  | "actionRuns"
  | "actionRunDetail"
  | "actionJobs"
  | "actionJobDetail"
  | "actionLog"
  | "dispatchAction"
  | "controlRun"
  | "commits"
  | "pushed"
  | "checks"
  | "branchCleanup"
  | "files"
  | "reviewNotes"
  | "assets"
  | "diff"
  | "contextLines"
  | "suggest"
  | "change"
> & { commentImage?: (name: string) => Promise<{ url: string }> };
type Factory = (c: Connection, repo: string) => Repository;
const compatible: Factory = (c, repo) => new Forge(c, repo);
const providers: Record<Connection["kind"], Factory> = {
  forgejo: compatible,
  gitea: compatible,
  github: (c, repo) => new GitHub(c, repo),
};
export function connect(c: Connection, repo: string): Repository {
  return providers[c.kind](c, repo);
}
