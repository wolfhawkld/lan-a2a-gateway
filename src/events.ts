import type { A2AArtifact, A2AMessage, A2ATask, TaskState } from "./types.js";

export type TaskEvent =
  | { type: "task.status"; taskId: string; state: TaskState; task: A2ATask; at: string }
  | { type: "task.message"; taskId: string; message: A2AMessage; at: string }
  | { type: "task.artifact"; taskId: string; artifact: A2AArtifact; at: string }
  | { type: "task.error"; taskId: string; error: { code: string; message: string }; task: A2ATask; at: string };

export type TaskEventInput =
  | { type: "task.status"; taskId: string; state: TaskState; task: A2ATask }
  | { type: "task.message"; taskId: string; message: A2AMessage }
  | { type: "task.artifact"; taskId: string; artifact: A2AArtifact }
  | { type: "task.error"; taskId: string; error: { code: string; message: string }; task: A2ATask };

export type TaskEventListener = (event: TaskEvent) => void;

export class TaskEventBus {
  private readonly listeners = new Map<string, Set<TaskEventListener>>();

  publish(event: TaskEventInput): void {
    const payload = { ...event, at: new Date().toISOString() } as TaskEvent;
    for (const listener of this.listeners.get(event.taskId) ?? []) {
      listener(payload);
    }
    for (const listener of this.listeners.get("*") ?? []) {
      listener(payload);
    }
  }

  subscribe(taskId: string, listener: TaskEventListener): () => void {
    const listeners = this.listeners.get(taskId) ?? new Set<TaskEventListener>();
    listeners.add(listener);
    this.listeners.set(taskId, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.listeners.delete(taskId);
    };
  }
}
