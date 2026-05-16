import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ClaudeCodeAdapter } from "../src/adapters/claude-code.js";

test("ClaudeCodeAdapter runs configured command and maps output to A2A response", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-claude-"));
  const adapter = new ClaudeCodeAdapter({
    id: "claude-test",
    command: process.execPath,
    args: ["-e", "process.stdin.on('data', chunk => process.stdout.write(`claude:${chunk.toString().trim()}`))"],
    cwd,
    workspaceAllowlist: [cwd],
    timeoutMs: 5_000
  });

  const response = await adapter.invoke({
    taskId: "task-1",
    contextId: "ctx-1",
    messages: [{ role: "user", parts: [{ kind: "text", text: "hello" }] }]
  });

  assert.equal(response.state, "completed");
  assert.equal(response.messages?.[0]?.contextId, "ctx-1");
  assert.equal(response.messages?.[0]?.parts[0]?.text, "claude:hello");
  assert.equal(response.artifacts?.[0]?.artifactId, "task-1:process-output");
});

test("ClaudeCodeAdapter returns failed state for nonzero exit", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-claude-"));
  const adapter = new ClaudeCodeAdapter({
    id: "claude-test",
    command: process.execPath,
    args: ["-e", "process.stderr.write('bad'); process.exit(2)"],
    cwd,
    workspaceAllowlist: [cwd],
    timeoutMs: 5_000
  });

  const response = await adapter.invoke({
    taskId: "task-1",
    messages: [{ role: "user", parts: [{ kind: "text", text: "hello" }] }]
  });

  assert.equal(response.state, "failed");
  assert.equal(response.messages?.[0]?.parts[0]?.text, "bad");
});

test("ClaudeCodeAdapter honors metadata cwd allowlist", async () => {
  const allowed = await mkdtemp(join(tmpdir(), "lan-a2a-claude-allowed-"));
  const blocked = await mkdtemp(join(tmpdir(), "lan-a2a-claude-blocked-"));
  const adapter = new ClaudeCodeAdapter({
    id: "claude-test",
    command: process.execPath,
    args: ["-e", ""],
    cwd: allowed,
    workspaceAllowlist: [allowed],
    timeoutMs: 5_000
  });

  await assert.rejects(
    () =>
      adapter.invoke({
        taskId: "task-1",
        metadata: { cwd: blocked },
        messages: [{ role: "user", parts: [{ kind: "text", text: "hello" }] }]
      }),
    /Workspace is not allowed/
  );
});

test("ClaudeCodeAdapter exposes Claude Code CLI skill metadata", async () => {
  const adapter = new ClaudeCodeAdapter({ id: "claude-test" });
  const skills = await adapter.describe();

  assert.equal(skills[0]?.id, "claude-test:cli-task");
  assert.deepEqual(skills[0]?.tags, ["claude-code", "cli-sidecar"]);
});
