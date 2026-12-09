import assert from "node:assert/strict";
import test from "node:test";
import { GitHub } from "../server/github.ts";
import { Forge } from "../server/forge.ts";

for (const [kind, Provider, url] of [
  ["github", GitHub, "https://github.com"],
  ["forgejo", Forge, "https://forge.example/git"],
]) {
  test(kind + " maps repository unread notifications to issue and PR rows", async (t) => {
    const provider = new Provider({ kind, url, token: "fixture" }, "org/demo");
    t.mock.method(globalThis, "fetch", async (input, init) => {
      const path = new URL(input);
      assert.ok(path.pathname.endsWith("/repos/org/demo/notifications"));
      assert.equal(init.method, "GET");
      return Response.json([
        { unread: true, subject: { url: url + "/org/demo/issues/8" } },
        { unread: true, subject: { html_url: url + "/org/demo/pulls/17" } },
        { unread: true, subject: { url: url + "/org/demo/pulls/17" } },
        { unread: false, subject: { url: url + "/org/demo/issues/9" } },
        { unread: true, subject: { url: url + "/org/demo/releases/3" } },
        { unread: true, subject: null },
      ]);
    });
    assert.deepEqual(await provider.unreadItems(), [8, 17]);
  });
}
