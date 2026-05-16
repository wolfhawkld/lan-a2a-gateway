import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";

test("loadConfig uses safe development defaults without a config file", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-config-"));
  const config = await loadConfig(cwd, {});

  assert.equal(config.self.host, "0.0.0.0");
  assert.equal(config.self.port, 19789);
  assert.equal(config.self.publicUrl, "http://localhost:19789");
  assert.equal(config.auth.mode, "none");
  assert.equal(config.limits.requestBodyBytes, 1024 * 1024);
  assert.equal(config.taskStore.mode, "memory");
  assert.equal(config.discovery.enabled, false);
  assert.equal(config.discovery.serviceName, "_a2a._tcp.local");
});

test("loadConfig resolves config file, env token, peer tokens, and limits", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-config-"));
  await writeFile(
    join(cwd, "lan-a2a.config.json"),
    JSON.stringify({
      self: {
        id: "local",
        name: "Local Gateway",
        host: "127.0.0.1",
        port: 19999,
        publicUrl: "http://127.0.0.1:19999"
      },
      auth: {
        mode: "bearer",
        tokenEnv: "LOCAL_TOKEN"
      },
      limits: {
        requestBodyBytes: 64,
        requestTimeoutMs: 1000
      },
      peers: [
        {
          id: "peer-a",
          url: "http://peer-a:19789",
          tokenEnv: "PEER_A_TOKEN",
          scopes: ["message.send"]
        }
      ]
    }),
    "utf8"
  );

  const config = await loadConfig(cwd, {
    LOCAL_TOKEN: "local-secret",
    PEER_A_TOKEN: "peer-secret"
  });

  assert.equal(config.self.id, "local");
  assert.equal(config.auth.token, "local-secret");
  assert.equal(config.limits.requestBodyBytes, 64);
  assert.equal(config.peers[0]?.token, "peer-secret");
  assert.deepEqual(config.peers[0]?.scopes, ["message.send"]);
});
