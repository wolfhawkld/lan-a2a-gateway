import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ProcessSessionManager } from "../src/sidecar/process-session.js";

test("ProcessSessionManager runs a process and captures stdout/stderr", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-session-"));
  const manager = new ProcessSessionManager({ workspaceAllowlist: [cwd], defaultTimeoutMs: 5_000 });

  const result = await manager.run({
    taskId: "task-1",
    command: process.execPath,
    args: ["-e", "process.stdout.write('out'); process.stderr.write('err')"],
    cwd
  });

  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, "out");
  assert.equal(result.stderr, "err");
  assert.equal(result.cwd, cwd);
});

test("ProcessSessionManager rejects cwd outside allowlist", async () => {
  const allowed = await mkdtemp(join(tmpdir(), "lan-a2a-allowed-"));
  const blocked = await mkdtemp(join(tmpdir(), "lan-a2a-blocked-"));
  const manager = new ProcessSessionManager({ workspaceAllowlist: [allowed] });

  await assert.rejects(
    () =>
      manager.run({
        taskId: "task-1",
        command: process.execPath,
        args: ["-e", ""],
        cwd: blocked
      }),
    /Workspace is not allowed/
  );
});

test("ProcessSessionManager can cancel an active process", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-session-"));
  const manager = new ProcessSessionManager({ workspaceAllowlist: [cwd], defaultTimeoutMs: 10_000 });

  const running = manager.run({
    taskId: "task-cancel",
    command: process.execPath,
    args: ["-e", "setTimeout(() => {}, 10000)"],
    cwd
  });

  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(manager.cancel("task-cancel"), { ok: true, taskId: "task-cancel", signal: "SIGTERM" });
  const result = await running;

  assert.equal(result.canceled, true);
  assert.notEqual(result.signal, null);
});

test("ProcessSessionManager reports active sessions and missing cancel results", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-session-"));
  const manager = new ProcessSessionManager({ workspaceAllowlist: [cwd], defaultTimeoutMs: 10_000 });
  const running = manager.run({
    taskId: "task-active",
    command: process.execPath,
    args: ["-e", "setTimeout(() => {}, 10000)"],
    cwd
  });

  await new Promise((resolve) => setTimeout(resolve, 50));
  const active = manager.listActiveSessions();
  assert.equal(active.length, 1);
  assert.equal(active[0]?.taskId, "task-active");
  assert.deepEqual(manager.cancel("missing"), { ok: false, taskId: "missing", reason: "not_found" });
  manager.cancel("task-active");
  await running;
});

test("ProcessSessionManager enforces max concurrent sessions", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-session-"));
  const manager = new ProcessSessionManager({
    workspaceAllowlist: [cwd],
    defaultTimeoutMs: 10_000,
    maxConcurrentSessions: 1
  });
  const running = manager.run({
    taskId: "task-one",
    command: process.execPath,
    args: ["-e", "setTimeout(() => {}, 10000)"],
    cwd
  });

  await new Promise((resolve) => setTimeout(resolve, 50));
  await assert.rejects(
    () =>
      manager.run({
        taskId: "task-two",
        command: process.execPath,
        args: ["-e", ""],
        cwd
      }),
    /Too many active process sessions/
  );
  manager.cancel("task-one");
  await running;
});

test("ProcessSessionManager expires sessions by TTL", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-session-"));
  const manager = new ProcessSessionManager({
    workspaceAllowlist: [cwd],
    defaultTimeoutMs: 10_000,
    sessionTtlMs: 50,
    killGraceMs: 10
  });

  const result = await manager.run({
    taskId: "task-ttl",
    command: process.execPath,
    args: ["-e", "setTimeout(() => {}, 10000)"],
    cwd
  });

  assert.equal(result.ttlExpired, true);
  assert.notEqual(result.signal, null);
});
