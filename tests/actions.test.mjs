import test from "node:test";
import assert from "node:assert/strict";
import { Forge } from "../server/forge.ts";
import { GitHub } from "../server/github.ts";
import { logTail } from "../server/actions.ts";

for (const [Provider, host] of [
  [Forge, "https://forge.example"],
  [GitHub, "https://github.com"],
]) {
  test(
    Provider.name + " uses the API run ID for controls and exposes job steps",
    async (t) => {
      const github = Provider === GitHub;
      const p = new Provider({ url: host, token: "test" }, "o/r");
      const ops = [];
      t.mock.method(globalThis, "fetch", async (url, init) => {
        const path = new URL(url).pathname.split("/actions/")[1];
        if (init.method === "POST") {
          ops.push([path, init.body]);
          return new Response(null, { status: 204 });
        }
        const job = {
          id: 7,
          name: "test",
          status: "completed",
          conclusion: "success",
          steps: [{ name: "check", status: "success" }],
        };
        if (path === "runs")
          return Response.json({
            workflow_runs: [
              { id: 42, index_in_repo: 3, title: "unit", status: "running" },
            ],
          });
        if (path === "runs/42/jobs")
          return Response.json(github ? { jobs: [job] } : [job]);
        if (path === "jobs/7") return Response.json(job);
        assert.fail(path);
      });
      const [r] = await p.actionRuns(1);
      assert.equal(r.number, 3);
      assert.equal(r.id, 42);
      assert.equal((await p.actionJobs(42, 1))[0].state, "success");
      assert.equal((await p.actionJobDetail(7)).steps[0].name, "check");
      await p.controlRun(r.id, "cancel");
      await p.controlRun(r.id, "rerun");
      await p.dispatchAction("ci.yml", "dev", { env: "test" });
      assert.deepEqual(ops, [
        ["runs/42/cancel", undefined],
        ["runs/42/rerun", undefined],
        [
          "workflows/ci.yml/dispatches",
          JSON.stringify({ ref: "dev", inputs: { env: "test" } }),
        ],
      ]);
    },
  );
}
test("GitHub downloads signed job logs without sending the repository token", async (t) => {
  const p = new GitHub({ url: "https://github.com", token: "test" }, "o/r");
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (new URL(url).hostname === "api.github.com")
      return new Response(null, {
        status: 302,
        headers: { location: "https://logs.example/download" },
      });
    assert.equal(init.headers.Authorization, undefined);
    return new Response("finished");
  });
  assert.equal(await p.actionLog(7), "finished");
  assert.ok(logTail("abc\n".repeat(500)).startsWith("…"));
});
