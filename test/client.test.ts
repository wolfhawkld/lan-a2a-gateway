import assert from "node:assert/strict";
import test from "node:test";
import { A2AGatewayClient } from "../src/client.js";

test("A2AGatewayClient calls standard gateway routes", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    const path = new URL(String(url)).pathname;
    if (path === "/peers") {
      return json({ peers: [{ id: "agent-a", url: "http://agent-a:19789" }] });
    }
    if (path === "/message:send") {
      return json({ task: { id: "task-1", state: "completed", messages: [], artifacts: [], createdAt: "now", updatedAt: "now" } });
    }
    if (path === "/tasks/task-1") {
      return json({ task: { id: "task-1", state: "completed", messages: [], artifacts: [], createdAt: "now", updatedAt: "now" } });
    }
    if (path === "/tasks/task-1/cancel") {
      return json({ task: { id: "task-1", state: "canceled", messages: [], artifacts: [], createdAt: "now", updatedAt: "now" } });
    }
    return new Response("unexpected", { status: 500 });
  };

  const client = new A2AGatewayClient({ baseUrl: "http://localhost:19789/", token: "secret", fetchImpl });

  assert.equal((await client.listAgents())[0]?.id, "agent-a");
  assert.equal((await client.sendTask("hello")).id, "task-1");
  assert.equal((await client.getTask("task-1")).state, "completed");
  assert.equal((await client.cancelTask("task-1")).state, "canceled");

  assert.equal((calls[0]?.init?.headers as Record<string, string>).authorization, "Bearer secret");
  assert.deepEqual(JSON.parse(String(calls[1]?.init?.body)), { message: "hello" });
});

test("A2AGatewayClient surfaces HTTP errors", async () => {
  const client = new A2AGatewayClient({
    baseUrl: "http://localhost:19789",
    fetchImpl: async () => new Response("nope", { status: 403 })
  });

  await assert.rejects(() => client.listAgents(), /A2A Gateway HTTP 403: nope/);
});

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}
