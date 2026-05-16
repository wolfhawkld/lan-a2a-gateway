import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { CodexCliAdapter } from "../src/adapters/codex-cli.js";

test("CodexCliAdapter runs configured command and maps output to A2A response", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-codex-"));
  const adapter = new CodexCliAdapter({
    id: "codex-test",
    command: process.execPath,
    args: ["-e", "process.stdin.on('data', chunk => process.stdout.write(`received:${chunk.toString().trim()}`))"],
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
  assert.equal(response.messages?.[0]?.parts[0]?.text, "received:hello");
  assert.equal(response.artifacts?.[0]?.artifactId, "task-1:process-output");
});

test("CodexCliAdapter returns failed state for nonzero exit", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-codex-"));
  const adapter = new CodexCliAdapter({
    id: "codex-test",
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

test("CodexCliAdapter honors metadata cwd allowlist", async () => {
  const allowed = await mkdtemp(join(tmpdir(), "lan-a2a-codex-allowed-"));
  const blocked = await mkdtemp(join(tmpdir(), "lan-a2a-codex-blocked-"));
  const adapter = new CodexCliAdapter({
    id: "codex-test",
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

test("CodexCliAdapter extracts JSON, diff, and file path artifacts", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-codex-"));
  const output = [
    JSON.stringify({ ok: true, value: 1 }),
    "diff --git a/src/app.ts b/src/app.ts",
    "--- a/src/app.ts",
    "+++ b/src/app.ts",
    "@@ -1 +1 @@",
    "-old",
    "+new",
    "changed src/app.ts"
  ].join("\n");
  const adapter = new CodexCliAdapter({
    id: "codex-test",
    command: process.execPath,
    args: ["-e", `process.stdout.write(${JSON.stringify(output)})`],
    cwd,
    workspaceAllowlist: [cwd],
    timeoutMs: 5_000
  });

  const response = await adapter.invoke({
    taskId: "task-artifacts",
    messages: [{ role: "user", parts: [{ kind: "text", text: "hello" }] }]
  });

  assert.equal(response.state, "completed");
  assert.equal(response.artifacts?.some((artifact) => artifact.name === "patch-output"), true);
  assert.equal(response.artifacts?.some((artifact) => artifact.name === "file-paths"), true);
});

test("CodexCliAdapter extracts pure JSON output as a structured artifact", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "lan-a2a-codex-"));
  const adapter = new CodexCliAdapter({
    id: "codex-test",
    command: process.execPath,
    args: ["-e", "process.stdout.write(JSON.stringify({ ok: true, value: 1 }))"],
    cwd,
    workspaceAllowlist: [cwd],
    timeoutMs: 5_000
  });

  const response = await adapter.invoke({
    taskId: "task-json",
    messages: [{ role: "user", parts: [{ kind: "text", text: "hello" }] }]
  });

  const jsonArtifact = response.artifacts?.find((artifact) => artifact.name === "json-output");
  assert.deepEqual(jsonArtifact?.parts[0]?.data, { ok: true, value: 1 });
});
