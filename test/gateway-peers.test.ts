import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { createGatewayServer } from "../src/index.js";
import { PeerRegistry } from "../src/discovery/registry.js";
import type { ResolvedConfig } from "../src/config.js";
import type { AgentRuntimeAdapter } from "../src/types.js";

test("GET /peers returns registry records without tokens", async () => {
  const config = testConfig();
  const registry = new PeerRegistry(config);
  const runtime: AgentRuntimeAdapter = {
    kind: "custom",
    id: "test",
    async describe() {
      return [];
    },
    async invoke() {
      return { state: "completed" };
    }
  };
  const server = createGatewayServer(config, runtime, registry);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const response = await fetch(`${baseUrl}/peers`);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { peers: Array<Record<string, unknown>> };
    assert.equal(body.peers[0]?.id, "peer-a");
    assert.equal(body.peers[0]?.token, undefined);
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
    peers: [
      {
        id: "peer-a",
        name: "Peer A",
        url: "http://peer-a:19789",
        token: "secret",
        scopes: ["message.send"]
      }
    ]
  };
}
