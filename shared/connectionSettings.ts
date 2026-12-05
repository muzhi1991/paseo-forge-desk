import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const summary = z.object({
  id: z.string(),
  kind: z.enum(["forgejo", "gitea", "github"]),
  url: z.string(),
});
export type ConnectionSummary = z.infer<typeof summary>;
const draft = summary.extend({
  token: z.string().max(4096),
  create: z.boolean(),
  save: z.boolean(),
});
export type ConnectionDraft = z.infer<typeof draft>;
export const listConnections = defineRpc({
  name: "desk.connections",
  input: z.object({}),
  output: z.array(summary),
});
export const verifyConnection = defineRpc({
  name: "desk.verify-connection",
  input: draft,
  output: z.object({ login: z.string() }),
});
export const deleteConnection = defineRpc({
  name: "desk.delete-connection",
  input: summary,
  output: z.object({}),
});
