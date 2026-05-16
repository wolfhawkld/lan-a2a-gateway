import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HermesAdapter } from "../src/adapters/hermes.js";

test("HermesAdapter HTTP mode reads peer Agent Card skills", async () => {
  const adapter = new HermesAdapter({
    id: "hermes-http",
    baseUrl: "http://127.0.0.1:19890",
    fetchImpl: async (url) => {
      assert.equal(String(url), "http://127.0.0.1:19890/.well-known/agent-card.json");
      return new Response(
        JSON.stringify({
          protocolVersion: "1.0.0",
          name: "Hermes",
          url: "http://127.0.0.1:19890",
          capabilities: {},
          skills: [{ id: "research", name: "Research", description: "Research skill", tags: ["search"] }]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
  });

  assert.deepEqual(await adapter.describe(), [
    {
      id: "hermes-http:research",
      name: "Research",
      description: "Research skill",
      tags: ["search", "hermes-peer"]
    }
  ]);
});

test("HermesAdapter HTTP mode posts A2A message and parses { message } response", async () => {
  let capturedBody: unknown;
  let capturedHeaders: HeadersInit | undefined;
  const adapter = new HermesAdapter({
    id: "hermes-http",
    baseUrl: "http://127.0.0.1:19890",
    token: "secret",
    fetchImpl: async (url, init) => {
      assert.equal(String(url), "http://127.0.0.1:19890/message:send");
      capturedBody = JSON.parse(String(init?.body));
      capturedHeaders = init?.headers;
      return new Response(JSON.stringify({ message: "hello from hermes" }), { status: 200 });
    }
  });

  const response = await adapter.invoke({
    taskId: "task-1",
    contextId: "ctx-1",
    metadata: { cwd: "/tmp" },
    messages: [{ role: "user", parts: [{ kind: "text", text: "hello" }] }]
  });

  assert.deepEqual(capturedBody, {
    message: { role: "user", parts: [{ kind: "text", text: "hello" }] },
    metadata: { cwd: "/tmp" }
  });
  assert.equal((capturedHeaders as Record<string, string>).authorization, "Bearer secret");
  assert.equal(response.state, "completed");
  assert.equal(response.messages?.[0]?.contextId, "ctx-1");
  assert.equal(response.messages?.[0]?.parts[0]?.text, "hello from hermes");
});

test("HermesAdapter HTTP mode parses task and OpenAI-style responses", async () => {
  const responses = [
    {
      task: {
        state: "completed",
        messages: [{ role: "agent", parts: [{ kind: "text", text: "task response" }] }],
        artifacts: []
      }
    },
    { choices: [{ message: { content: "choice response" } }] }
  ];
  const adapter = new HermesAdapter({
    id: "hermes-http",
    baseUrl: "http://127.0.0.1:19890",
    fetchImpl: async () => new Response(JSON.stringify(responses.shift()), { status: 200 })
  });

  const taskResponse = await adapter.invoke({
    taskId: "task-1",
    messages: [{ role: "user", parts: [{ kind: "text", text: "hello" }] }]
  });
  const choiceResponse = await adapter.invoke({
    taskId: "task-2",
    messages: [{ role: "user", parts: [{ kind: "text", text: "hello" }] }]
  });

  assert.equal(taskResponse.messages?.[0]?.parts[0]?.text, "task response");
  assert.equal(choiceResponse.messages?.[0]?.parts[0]?.text, "choice response");
});

test("HermesAdapter HTTP mode sends cancel request", async () => {
  const adapter = new HermesAdapter({
    id: "hermes-http",
    baseUrl: "http://127.0.0.1:19890",
    cancelPath: "/tasks/:id/cancel",
    fetchImpl: async (url, init) => {
      assert.equal(String(url), "http://127.0.0.1:19890/tasks/task-1/cancel");
      assert.equal(init?.method, "POST");
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });

  await adapter.cancel("task-1");
});

test("HermesAdapter CLI mode runs configured command", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-hermes-"));
  const adapter = new HermesAdapter({
    id: "hermes-cli",
    command: process.execPath,
    args: ["-e", "process.stdin.on('data', chunk => process.stdout.write(`hermes:${chunk.toString().trim()}`))"],
    cwd,
    workspaceAllowlist: [cwd],
    timeoutMs: 5_000
  });

  const response = await adapter.invoke({
    taskId: "task-1",
    messages: [{ role: "user", parts: [{ kind: "text", text: "hello" }] }]
  });

  assert.equal(response.state, "completed");
  assert.equal(response.messages?.[0]?.parts[0]?.text, "hermes:hello");
});
