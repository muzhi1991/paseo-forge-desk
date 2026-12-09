import assert from "node:assert/strict";
import test from "node:test";
import { GitHub } from "../server/github.ts";
import { Forge } from "../server/forge.ts";

for (const [kind, Provider, url] of [
  ["github", GitHub, "https://github.com"],
  ["forgejo", Forge, "https://forge.example/git"],
]) {
  test(
    kind + " maps repository unread notifications to issue and PR rows",
    async (t) => {
      const provider = new Provider(
        { kind, url, token: "fixture" },
        "org/demo",
      );
      const writes = [];
      t.mock.method(globalThis, "fetch", async (input, init) => {
        const path = new URL(input);
        if (init.method === "PATCH") {
          writes.push(path.pathname + path.search);
          return new Response(null, { status: 204 });
        }
        assert.ok(path.pathname.endsWith("/repos/org/demo/notifications"));
        assert.equal(init.method, "GET");
        return Response.json([
          {
            id: "11",
            unread: true,
            subject: { url: url + "/org/demo/issues/8" },
          },
          {
            id: 22,
            updated_at: "v2",
            unread: true,
            subject: { html_url: url + "/org/demo/pulls/17" },
          },
          {
            id: "11",
            unread: false,
            subject: { url: url + "/org/demo/issues/9" },
          },
          {
            id: "11",
            unread: true,
            subject: { url: url + "/org/demo/releases/3" },
          },
          { id: "11", unread: true, subject: null },
        ]);
      });
      assert.deepEqual(await provider.unreadItems(), [
        { n: 8, id: "11", updated: "" },
        { n: 17, id: "22", updated: "v2" },
      ]);
      assert.equal(await provider.markItemRead(17, "11", ""), false);
      assert.equal(await provider.markItemRead(17, "22", "old"), false);
      assert.equal(await provider.markItemRead(17, "22", "v2"), true);
      assert.deepEqual(writes, [
        kind === "github"
          ? "/notifications/threads/22"
          : "/git/api/v1/notifications/threads/22?to-status=read",
      ]);
    },
  );
}
