import type { A2AMessage, A2ATask } from "./types.js";

export interface A2AGatewayClientOptions {
  baseUrl: string;
  token?: string;
  fetchImpl?: typeof fetch;
}

export interface A2APeerSummary {
  id: string;
  name?: string;
  url: string;
  source?: string;
  health?: string;
}

export class A2AGatewayClient {
  private readonly baseUrl: string;
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: A2AGatewayClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async listAgents(): Promise<A2APeerSummary[]> {
    const data = await this.requestJson<{ peers: A2APeerSummary[] }>("/peers", { method: "GET" });
    return data.peers ?? [];
  }

  async sendTask(message: string | A2AMessage): Promise<A2ATask> {
    const data = await this.requestJson<{ task: A2ATask }>("/message:send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message })
    });
    return data.task;
  }

  async getTask(taskId: string): Promise<A2ATask> {
    const data = await this.requestJson<{ task: A2ATask }>(`/tasks/${encodeURIComponent(taskId)}`, { method: "GET" });
    return data.task;
  }

  async cancelTask(taskId: string): Promise<A2ATask> {
    const data = await this.requestJson<{ task: A2ATask }>(`/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" });
    return data.task;
  }

  private async requestJson<T>(path: string, init: RequestInit): Promise<T> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers: { ...this.headers(), ...(init.headers as Record<string, string> | undefined) }
    });
    if (!response.ok) {
      throw new Error(`A2A Gateway HTTP ${response.status}: ${await response.text()}`);
    }
    return (await response.json()) as T;
  }

  private headers(): Record<string, string> {
    return this.token ? { authorization: `Bearer ${this.token}` } : {};
  }
}
