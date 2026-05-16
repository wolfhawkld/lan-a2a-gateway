import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type { ResolvedConfig } from "../src/config.js";
import { createGatewayServer } from "../src/index.js";
import type { AgentRuntimeAdapter, RuntimeRequest, RuntimeResponse } from "../src/types.js";

test("POST /tasks/:id/cancel cancels a working task", async () => {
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
          taskId: "task-cancel-route",
          parts: [{ kind: "text", text: "wait" }]
        }
      })
    });

    await new Promise((resolve) => setTimeout(resolve, 50));
    const cancelResponse = await fetch(`${baseUrl}/tasks/task-cancel-route/cancel`, { method: "POST" });
    assert.equal(cancelResponse.status, 200);
    const cancelBody = (await cancelResponse.json()) as { task: { state: string } };
    assert.equal(cancelBody.task.state, "canceled");
    assert.equal(runtime.canceled, true);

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
