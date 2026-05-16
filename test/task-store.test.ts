import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { JsonlTaskStore, MemoryTaskStore } from "../src/task-store.js";
import type { A2ATask } from "../src/types.js";

test("MemoryTaskStore stores and lists tasks", async () => {
  const store = new MemoryTaskStore();
  await store.set(task("task-2", "2026-01-02T00:00:00.000Z"));
  await store.set(task("task-1", "2026-01-01T00:00:00.000Z"));

  assert.equal(store.get("task-1")?.id, "task-1");
  assert.deepEqual(
    store.list().map((item) => item.id),
    ["task-1", "task-2"]
  );
});

test("JsonlTaskStore persists latest task state across reopen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lan-a2a-task-store-"));
  const path = join(dir, "tasks.jsonl");
  const store = await JsonlTaskStore.open(path);
  const first = task("task-1", "2026-01-01T00:00:00.000Z");
  await store.set(first);
  await store.set({ ...first, state: "completed", updatedAt: "2026-01-01T00:01:00.000Z" });

  const reopened = await JsonlTaskStore.open(path);

  assert.equal(reopened.get("task-1")?.state, "completed");
  assert.equal(reopened.list().length, 1);
});

function task(id: string, createdAt: string): A2ATask {
  return {
    id,
    state: "working",
    messages: [],
    artifacts: [],
    createdAt,
    updatedAt: createdAt
  };
}
