import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connectionList,
  checkConnection,
  removeConnection,
} from "../server/config.ts";

test("verify and save a connection without returning or forwarding stored tokens", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "forge-settings-"));
  const file = join(dir, "nested", "connections.json");
  const previous = process.env.FORGE_DESK_CONFIG;
  process.env.FORGE_DESK_CONFIG = file;
  t.after(async () => {
    if (previous === undefined) delete process.env.FORGE_DESK_CONFIG;
    else process.env.FORGE_DESK_CONFIG = previous;
    await rm(dir, { recursive: true, force: true });
  });
  const request = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://forge.example.org/api/v1/user");
    assert.equal(options.redirect, "error");
    return options.headers.Authorization === "token sample"
      ? Response.json({ login: "tester" })
      : new Response(null, { status: 401 });
  });
  const draft = {
    id: "home",
    kind: "forgejo",
    url: "https://forge.example.org",
    token: "sample",
    create: true,
    save: false,
  };
  assert.deepEqual(await connectionList(), []);
  assert.deepEqual(await checkConnection(draft), { login: "tester" });
  assert.deepEqual(await connectionList(), []);
  await checkConnection({ ...draft, save: true });
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(await connectionList(), [
    { id: draft.id, kind: draft.kind, url: draft.url },
  ]);
  const edit = { ...draft, create: false, token: "" };
  await checkConnection(edit);
  const calls = request.mock.callCount();
  await assert.rejects(
    checkConnection({ ...edit, url: "https://other.example.org" }),
    /token/,
  );
  assert.equal(request.mock.callCount(), calls);
  const before = await readFile(file, "utf8");
  await assert.rejects(
    checkConnection({ ...edit, save: true, token: "invalid" }),
    /401/,
  );
  assert.equal(await readFile(file, "utf8"), before);
  const config = JSON.parse(before);
  config.bindings = {
    first: { connection: "home", repo: "a/b" },
    second: { connection: "other", repo: "a/c" },
  };
  config.connections.push({ ...config.connections[0], id: "other" });
  await writeFile(file, JSON.stringify(config));
  const [home] = await connectionList();
  await assert.rejects(
    removeConnection({ ...home, url: "https://stale.example.org" }),
  );
  await removeConnection(home);
  assert.deepEqual(
    (await connectionList()).map((c) => c.id),
    ["other"],
  );
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")).bindings, {
    second: config.bindings.second,
  });
});
