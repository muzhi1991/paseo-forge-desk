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
  repositories: z.array(repository).default([]),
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
function repositoryFromRemote(remote: string, c: Connection) {
  try {
    const scp =
      !remote.includes("://") && remote.match(/^(?:[^@/]+@)?([^:/]+):(.+)$/);
    const u = new URL(scp ? "ssh://" + scp[1] + "/" + scp[2] : remote);
    const base = new URL(c.url);
    let path = u.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
    if (u.protocol === "ssh:") {
      if (
        ![base.hostname, ...c.sshHosts].some(
          (host) => host.toLowerCase() === u.hostname.toLowerCase(),
        )
      )
        return;
    } else {
      if (u.origin !== base.origin) return;
      const prefix = base.pathname.replace(/^\/+|\/+$/g, "");
      if (prefix && !path.startsWith(prefix + "/")) return;
      if (prefix) path = path.slice(prefix.length + 1);
    }
    if (repository.safeParse(path).success) return path;
  } catch {
    /* Unrecognized or local remote. */
  }
}
export function matches(remote: string, c: Connection, repo: string) {
  return repositoryFromRemote(remote, c) === repo;
}

async function workspaceRemotes(cwd?: string) {
  if (!cwd) return [];
  try {
    const { stdout } = await run("git", ["-C", cwd, "remote", "-v"], {
      timeout: 3000,
    });
    return stdout.split("\n").flatMap((line) => {
      const m = /^(\S+)\s+(.+) \(fetch\)$/.exec(line);
      return m ? [{ name: m[1], url: m[2] }] : [];
    });
  } catch {
    return [];
  }
}

export async function discover(workspaceId: string, cwd?: string) {
  const cfg = await settings(),
    remotes = await workspaceRemotes(cwd);
  const choices: {
    connection: string;
    repo: string;
    kind: Connection["kind"];
  }[] = [];
  function add(c: Connection, repo: string) {
    const existing = choices.find(
      (x) => x.connection === c.id && x.repo === repo,
    );
    if (existing) return existing;
    const choice = { connection: c.id, repo, kind: c.kind };
    choices.push(choice);
    return choice;
  }
  const detected = new Set<(typeof choices)[number]>(),
    origins = new Set<(typeof choices)[number]>();
  for (const remote of remotes)
    for (const c of cfg.connections) {
      const repo = repositoryFromRemote(remote.url, c);
      if (!repo) continue;
      const choice = add(c, repo);
      detected.add(choice);
      if (remote.name === "origin") origins.add(choice);
    }
  const binding = cfg.bindings[workspaceId];
  const boundConnection = cfg.connections.find(
    (c) => c.id === binding?.connection,
  );
  const explicit = boundConnection && add(boundConnection, binding.repo);
  const candidates = origins.size ? origins : detected;
  return {
    choices,
    preferred: explicit || (candidates.size === 1 ? [...candidates][0] : null),
  };
}

export async function resolveTarget(
  id: string,
  repo: string,
  cwd?: string,
  workspaceId?: string,
) {
  const cfg = await settings();
  const bound = workspaceId ? cfg.bindings[workspaceId] : undefined;
  const c = cfg.connections.find((x) => x.id === id);
  if (
    c &&
    ((bound?.connection === id && bound.repo === repo) ||
      c.repositories.includes(repo) ||
      (await workspaceRemotes(cwd)).some((r) => matches(r.url, c, repo)))
  )
    return c;
  throw Error("仓库不在当前工作区的 Git remote 或连接清单中。");
}
