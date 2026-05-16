import { appendFile, readFile } from "node:fs/promises";
import type { ResolvedConfig } from "./config.js";
import type { A2ATask } from "./types.js";

export interface TaskStore {
  get(taskId: string): A2ATask | undefined;
  set(task: A2ATask): Promise<void>;
  list(): A2ATask[];
}

export class MemoryTaskStore implements TaskStore {
  protected readonly tasks = new Map<string, A2ATask>();

  get(taskId: string): A2ATask | undefined {
    return this.tasks.get(taskId);
  }

  async set(task: A2ATask): Promise<void> {
    this.tasks.set(task.id, task);
  }

  list(): A2ATask[] {
    return [...this.tasks.values()].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }
}

export class JsonlTaskStore extends MemoryTaskStore {
  constructor(private readonly path: string) {
    super();
  }

  static async open(path: string): Promise<JsonlTaskStore> {
    const store = new JsonlTaskStore(path);
    await store.load();
    return store;
  }

  override async set(task: A2ATask): Promise<void> {
    await super.set(task);
    await appendFile(this.path, `${JSON.stringify(task)}\n`, "utf8");
  }

  private async load(): Promise<void> {
    let text = "";
    try {
      text = await readFile(this.path, "utf8");
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
      throw error;
    }

    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const task = JSON.parse(line) as A2ATask;
      this.tasks.set(task.id, task);
    }
  }
}

export async function createTaskStore(config: ResolvedConfig): Promise<TaskStore> {
  if (config.taskStore.mode === "jsonl") {
    return JsonlTaskStore.open(config.taskStore.path);
  }
  return new MemoryTaskStore();
}
