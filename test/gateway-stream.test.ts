import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createGatewayServer } from "../src/index.js";
import type { ResolvedConfig } from "../src/config.js";
import type { AgentRuntimeAdapter, RuntimeRequest, RuntimeResponse } from "../src/types.js";

test("POST /message:stream emits task, message, artifact, and done SSE events", async () => {
  const runtime: AgentRuntimeAdapter = {
    kind: "custom",
    id: "stream-test",
    async describe() {
      return [];
    },
    async invoke(request: RuntimeRequest): Promise<RuntimeResponse> {
      return {
        state: "completed",
        messages: [{ role: "agent", taskId: request.taskId, parts: [{ kind: "text", text: "streamed" }] }],
        artifacts: [{ artifactId: "artifact-1", parts: [{ kind: "data", data: { ok: true } }] }]
      };
    }
  };
  const server = createGatewayServer(testConfig(), runtime);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const response = await fetch(`${baseUrl}/message:stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "hello" })
    });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
    const text = await response.text();

    assert.match(text, /event: task.status/);
    assert.match(text, /event: task.message/);
    assert.match(text, /event: task.artifact/);
    assert.match(text, /event: done/);
    assert.match(text, /streamed/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test("GET /tasks/:id/subscribe receives current task state and later cancel update", async () => {
  class SlowRuntime implements AgentRuntimeAdapter {
    kind = "custom" as const;
    id = "slow";
    canceled = false;

    async describe() {
      return [];
    }

    async invoke(request: RuntimeRequest): Promise<RuntimeResponse> {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return {
        state: this.canceled ? "canceled" : "completed",
        messages: [{ role: "agent", taskId: request.taskId, parts: [{ kind: "text", text: "done" }] }]
      };
    }

    async cancel() {
      this.canceled = true;
    }
  }

  const runtime = new SlowRuntime();
  const server = createGatewayServer(testConfig(), runtime);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const send = fetch(`${baseUrl}/message:send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        message: {
          role: "user",
          taskId: "task-subscribe",
          parts: [{ kind: "text", text: "wait" }]
        }
      })
    });
    await new Promise((resolve) => setTimeout(resolve, 50));

    const subscribe = await fetch(`${baseUrl}/tasks/task-subscribe/subscribe`);
    const reader = subscribe.body?.getReader();
    assert.ok(reader);
    const first = await reader.read();
    const initialText = Buffer.from(first.value ?? new Uint8Array()).toString("utf8");
    assert.match(initialText, /event: task.status/);

    await fetch(`${baseUrl}/tasks/task-subscribe/cancel`, { method: "POST" });
    const second = await reader.read();
    const cancelText = Buffer.from(second.value ?? new Uint8Array()).toString("utf8");
    assert.match(cancelText, /canceled/);
    await reader.cancel();
    subscribe.body?.cancel().catch(() => undefined);
    await send;
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

function testConfig(): ResolvedConfig {
  return {
    self: {
      id: "test",
      name: "Test Gateway",
      host: "127.0.0.1",
      port: 0,
      publicUrl: "http://127.0.0.1"
    },
    auth: {
      mode: "none"
    },
    limits: {
      requestBodyBytes: 1024 * 1024,
      requestTimeoutMs: 5_000
    },
    audit: {
      enabled: false,
      path: "unused.log"
    },
    taskStore: {
      mode: "memory",
      path: "unused.tasks.jsonl"
    },
    discovery: {
      enabled: false,
      serviceName: "_a2a._tcp.local",
      multicastAddress: "224.0.0.251",
      port: 5353,
      announceIntervalMs: 30_000,
      healthCheckIntervalMs: 60_000,
      peerTtlMs: 300_000
    },
    runtimes: [],
    peers: []
  };
}
