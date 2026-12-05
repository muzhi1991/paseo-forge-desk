import { Forge } from "./forge.ts";
import type { Connection } from "./config.ts";

export type Repository = Pick<
  Forge,
  | "identity"
  | "list"
  | "item"
  | "timeline"
  | "timelineAnchor"
  | "comment"
  | "milestones"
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
>;
type Factory = (c: Connection, repo: string) => Repository;
const compatible: Factory = (c, repo) => new Forge(c, repo);
const providers: Record<Connection["kind"], Factory> = {
  forgejo: compatible,
  gitea: compatible,
};
export function connect(c: Connection, repo: string): Repository {
  return providers[c.kind](c, repo);
}
