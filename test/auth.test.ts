import assert from "node:assert/strict";
import test from "node:test";
import { authenticate, hasScope } from "../src/auth.js";
import type { ResolvedConfig } from "../src/config.js";

const baseConfig: ResolvedConfig = {
  self: {
    id: "local",
    name: "Local",
    host: "127.0.0.1",
    port: 19789,
    publicUrl: "http://127.0.0.1:19789"
  },
  auth: {
    mode: "bearer",
    tokenEnv: "LAN_A2A_TOKEN",
    token: "local-secret"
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
      url: "http://peer-a:19789",
      token: "peer-secret",
      scopes: ["message.send"]
    }
  ]
};

test("authenticate grants all scopes to the local bearer token", () => {
  const principal = authenticate({ authorization: "Bearer local-secret" }, baseConfig);

  assert.equal(principal?.id, "local");
  assert.equal(hasScope(principal!, "task.cancel"), true);
});

test("authenticate grants only configured scopes to peer tokens", () => {
  const principal = authenticate({ authorization: "Bearer peer-secret" }, baseConfig);

  assert.equal(principal?.id, "peer-a");
  assert.equal(hasScope(principal!, "message.send"), true);
  assert.equal(hasScope(principal!, "task.read"), false);
});

test("authenticate rejects missing and unknown bearer tokens", () => {
  assert.equal(authenticate({}, baseConfig), null);
  assert.equal(authenticate({ authorization: "Bearer wrong" }, baseConfig), null);
});

test("authenticate grants all scopes when auth is disabled", () => {
  const principal = authenticate(
    {},
    {
      ...baseConfig,
      auth: {
        mode: "none"
      }
    }
  );

  assert.equal(principal?.id, "anonymous");
  assert.equal(hasScope(principal!, "message.send"), true);
  assert.equal(hasScope(principal!, "file.read"), true);
  assert.equal(hasScope(principal!, "file.write"), true);
});
