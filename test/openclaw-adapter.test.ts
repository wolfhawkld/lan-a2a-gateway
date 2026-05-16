import assert from "node:assert/strict";
import test from "node:test";
import { OpenClawAdapter } from "../src/adapters/openclaw.js";

test("OpenClawAdapter posts OpenAI-compatible chat completions requests", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const fetchImpl: typeof fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedInit = init;
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "hello from openclaw" } }]
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  const adapter = new OpenClawAdapter({
    id: "openclaw-main",
    baseUrl: "http://127.0.0.1:18789/",
    token: "secret",
    model: "openclaw:test",
    fetchImpl
  });

  const response = await adapter.invoke({
    taskId: "task-1",
    contextId: "ctx-1",
    messages: [
      {
        role: "user",
        parts: [{ kind: "text", text: "ping" }]
      }
    ]
  });

  assert.equal(capturedUrl, "http://127.0.0.1:18789/v1/chat/completions");
  assert.equal(capturedInit?.method, "POST");
  assert.deepEqual(capturedInit?.headers, {
    "content-type": "application/json",
    authorization: "Bearer secret"
  });
  assert.deepEqual(JSON.parse(String(capturedInit?.body)), {
    model: "openclaw:test",
    messages: [{ role: "user", content: "ping" }],
    stream: false
  });
  assert.equal(response.state, "completed");
  assert.equal(response.messages?.[0]?.parts[0]?.text, "hello from openclaw");
  assert.equal(response.messages?.[0]?.contextId, "ctx-1");
});

test("OpenClawAdapter maps agent messages and non-text parts to chat content", async () => {
  let capturedBody: unknown;
  const fetchImpl: typeof fetch = async (_url, init) => {
    capturedBody = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
  };

  const adapter = new OpenClawAdapter({
    id: "openclaw-main",
    baseUrl: "http://127.0.0.1:18789",
    fetchImpl
  });

  await adapter.invoke({
    taskId: "task-1",
    messages: [
      {
        role: "agent",
        parts: [{ kind: "text", text: "previous answer" }]
      },
      {
        role: "user",
        parts: [
          { kind: "data", data: { value: 1 } },
          { kind: "file", file: { uri: "file:///tmp/input.txt" } }
        ]
      }
    ]
  });

  assert.deepEqual(capturedBody, {
    model: "openclaw:main",
    messages: [
      { role: "assistant", content: "previous answer" },
      { role: "user", content: "{\"value\":1}\n\n[file: file:///tmp/input.txt]" }
    ],
    stream: false
  });
});

test("OpenClawAdapter surfaces non-2xx errors", async () => {
  const adapter = new OpenClawAdapter({
    id: "openclaw-main",
    baseUrl: "http://127.0.0.1:18789",
    fetchImpl: async () => new Response("bad token", { status: 401 })
  });

  await assert.rejects(
    () =>
      adapter.invoke({
        taskId: "task-1",
        messages: [{ role: "user", parts: [{ kind: "text", text: "ping" }] }]
      }),
    /OpenClaw HTTP 401: bad token/
  );
});

test("OpenClawAdapter describe uses peer Agent Card skills when available", async () => {
  const adapter = new OpenClawAdapter({
    id: "openclaw-main",
    baseUrl: "http://127.0.0.1:18789",
    fetchImpl: async (url) => {
      assert.equal(String(url), "http://127.0.0.1:18789/.well-known/agent-card.json");
      return new Response(
        JSON.stringify({
          protocolVersion: "1.0.0",
          name: "Peer",
          url: "http://127.0.0.1:18789",
          capabilities: {},
          skills: [
            {
              id: "code",
              name: "Code",
              description: "Code skill",
              tags: ["dev"]
            }
          ]
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
  });

  assert.deepEqual(await adapter.describe(), [
    {
      id: "openclaw-main:code",
      name: "Code",
      description: "Code skill",
      tags: ["dev", "openclaw-peer"]
    }
  ]);
});

test("OpenClawAdapter describe falls back when peer Agent Card is unavailable", async () => {
  const adapter = new OpenClawAdapter({
    id: "openclaw-main",
    baseUrl: "http://127.0.0.1:18789",
    fetchImpl: async () => new Response("not found", { status: 404 })
  });

  const skills = await adapter.describe();

  assert.equal(skills[0]?.id, "openclaw-main:chat");
  assert.equal(skills[1]?.id, "openclaw-main:legacy-files");
});

test("OpenClawAdapter supports legacy file list/read/write/delete", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    const path = new URL(String(url)).pathname;
    if (init?.method === "GET" && path === "/a2a/files/docs") {
      return new Response(JSON.stringify({ ok: true, path: "docs", files: [{ name: "note.txt", type: "file" }] }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
    if (init?.method === "GET" && path === "/a2a/files/docs/note.txt") {
      return new Response("hello", { status: 200, headers: { "content-type": "text/plain" } });
    }
    if (init?.method === "POST" && path === "/a2a/files/docs/note.txt") {
      return new Response(JSON.stringify({ ok: true, path: "docs/note.txt", size: 5 }), { status: 200 });
    }
    if (init?.method === "DELETE" && path === "/a2a/files/docs/note.txt") {
      return new Response(JSON.stringify({ ok: true, path: "docs/note.txt" }), { status: 200 });
    }
    return new Response("unexpected", { status: 500 });
  };

  const adapter = new OpenClawAdapter({
    id: "openclaw-main",
    baseUrl: "http://127.0.0.1:18789",
    token: "secret",
    fetchImpl
  });

  assert.deepEqual(await adapter.listFiles("docs"), {
    ok: true,
    path: "docs",
    files: [{ name: "note.txt", type: "file" }]
  });
  assert.deepEqual(await adapter.readFile("docs/note.txt"), {
    ok: true,
    path: "docs/note.txt",
    size: 5,
    part: {
      kind: "file",
      file: {
        name: "note.txt",
        mimeType: "text/plain",
        bytesBase64: "aGVsbG8="
      }
    }
  });
  assert.deepEqual(await adapter.writeFile("docs/note.txt", "hello"), {
    ok: true,
    path: "docs/note.txt",
    size: 5
  });
  assert.deepEqual(await adapter.deleteFile("docs/note.txt"), {
    ok: true,
    path: "docs/note.txt"
  });

  assert.equal(calls[0]?.init?.headers && (calls[0].init.headers as Record<string, string>).authorization, "Bearer secret");
  assert.deepEqual(JSON.parse(String(calls[2]?.init?.body)), { content: "hello", encoding: "utf8" });
});
