import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
const run = promisify(execFile);
const segment = z
  .string()
  .regex(/^[\w.-]+$/)
  .refine((x) => x !== "." && x !== "..");
const repository = z.string().refine((v) => {
  const p = v.split("/");
  return p.length === 2 && p.every((s) => segment.safeParse(s).success);
});
const entry = z.object({
  id: segment,
  kind: z.enum(["forgejo", "gitea"]),
  url: z
    .string()
    .url()
    .refine((v) => {
      const u = new URL(v);
      return (
        (u.protocol === "https:" ||
          (u.protocol === "http:" &&
            ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))) &&
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash
      );
    }),
  token: z.string().optional(),
  tokenEnv: z.string().optional(),
  repositories: z.array(repository),
  sshHosts: z.string().array().default([]),
});
export type Connection = z.infer<typeof entry>;
const binding = z.object({ connection: z.string(), repo: repository });
const schema = z.object({
  connections: z.array(entry),
  bindings: z.record(z.string(), binding).default({}),
});
export async function settings() {
  const file =
    process.env.FORGE_DESK_CONFIG ||
    join(homedir(), ".config", "forge-desk", "connections.json");
  try {
    return schema.parse(JSON.parse(await readFile(file, "utf8")));
  } catch {
    throw Error(
      "请在 daemon 主机配置 Forge Desk 的 connections.json，并检查格式。",
    );
  }
}
export async function resolveTarget(id: string, repo: string) {
  const cfg = await settings(),
    c = cfg.connections.find(
      (x) => x.id === id && x.repositories.includes(repo),
    );
  if (!c) throw Error("仓库未配置，或连接已移除。");
  return c;
}
export function matches(remote: string, c: Connection, repo: string) {
  try {
    const ssh =
      !remote.includes("://") && remote.match(/^(?:[^@/]+@)?([^:/]+):(.+)$/);
    const u = ssh ? new URL("ssh://" + ssh[1] + "/" + ssh[2]) : new URL(remote);
    const base = new URL(c.url),
      path = u.pathname.replace(/^\/+|\.git\/?$/g, "").replace(/\/$/, "");
    if (u.protocol === "ssh:")
      return (
        [base.hostname, ...c.sshHosts].includes(u.hostname) && path === repo
      );
    return (
      u.origin === base.origin &&
      path ===
        [base.pathname.replace(/^\/+|\/+$/g, ""), repo]
          .filter(Boolean)
          .join("/")
    );
  } catch {
    return false;
  }
}
export async function discover(workspaceId: string, cwd?: string) {
  const cfg = await settings(),
    choices = cfg.connections.flatMap((c) =>
      c.repositories.map((repo) => ({ connection: c.id, repo, kind: c.kind })),
    );
  const selected = cfg.bindings[workspaceId];
  if (
    selected &&
    choices.some(
      (x) => x.connection === selected.connection && x.repo === selected.repo,
    )
  )
    return { choices, preferred: selected };
  let matchesFound = choices.slice(0, 0);
  if (cwd)
    try {
      const { stdout } = await run(
        "git",
        ["-C", cwd, "config", "--get-regexp", "^remote\\..*\\.url$"],
        { timeout: 3000 },
      );
      const urls = stdout
        .trim()
        .split("\n")
        .map((s) => s.slice(s.indexOf(" ") + 1));
      matchesFound = choices.filter((x) =>
        urls.some((url) =>
          matches(
            url,
            cfg.connections.find((c) => c.id === x.connection)!,
            x.repo,
          ),
        ),
      );
    } catch {
      /* A workspace can be a directory without a Git checkout. */
    }
  return {
    choices,
    preferred: matchesFound.length === 1 ? matchesFound[0] : null,
  };
}
