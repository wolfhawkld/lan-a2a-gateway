import assert from "node:assert/strict";
import test from "node:test";
import { decodeBeacon, encodeBeacon } from "../src/discovery/mdns.js";
import { PeerRegistry } from "../src/discovery/registry.js";
import type { ResolvedConfig } from "../src/config.js";

test("PeerRegistry initializes static peers and refreshes Agent Cards", async () => {
  const registry = new PeerRegistry(testConfig());
  const peer = registry.get("peer-a");
  assert.equal(peer?.source, "static");
  assert.equal(peer?.token, "secret");

  await registry.refresh(async (url, init) => {
    assert.equal(String(url), "http://peer-a:19789/.well-known/agent-card.json");
    assert.deepEqual(init?.headers, { authorization: "Bearer secret" });
    return new Response(
      JSON.stringify({
        protocolVersion: "1.0.0",
        name: "Peer A Card",
        url: "http://peer-a:19789",
        capabilities: {},
        skills: []
      }),
      { status: 200 }
    );
  });

  assert.equal(registry.get("peer-a")?.health, "healthy");
  assert.equal(registry.get("peer-a")?.name, "Peer A Card");
});

test("PeerRegistry expires stale mdns peers but not static peers", () => {
  const registry = new PeerRegistry(testConfig());
  registry.upsert({ id: "peer-mdns", name: "Peer MDNS", url: "http://peer-mdns:19789", source: "mdns" });

  registry.markExpired(1, Date.now() + 10_000);

  assert.equal(registry.get("peer-a")?.health, "unknown");
  assert.equal(registry.get("peer-mdns")?.health, "expired");
});

test("discovery beacon encode/decode accepts only matching service beacons", () => {
  const message = encodeBeacon({
    service: "_a2a._tcp.local",
    id: "peer-a",
    name: "Peer A",
    url: "http://peer-a:19789",
    at: "2026-05-16T00:00:00.000Z"
  });

  assert.deepEqual(decodeBeacon(message, "_a2a._tcp.local"), {
    id: "peer-a",
    name: "Peer A",
    url: "http://peer-a:19789",
    source: "mdns"
  });
  assert.equal(decodeBeacon(message, "_other._tcp.local"), null);
  assert.equal(decodeBeacon(Buffer.from("nope"), "_a2a._tcp.local"), null);
});

function testConfig(): ResolvedConfig {
  return {
    self: {
      id: "self",
      name: "Self",
      host: "127.0.0.1",
      port: 19789,
      publicUrl: "http://self:19789"
    },
    auth: {
      mode: "none"
    },
    limits: {
      requestBodyBytes: 1024,
      requestTimeoutMs: 1000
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
