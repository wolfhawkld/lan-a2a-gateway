import { randomUUID } from "node:crypto";
import type { RawRuntimeConfig } from "../config.js";
import {
  cancelCliRuntime,
  createCliRuntime,
  type CliRuntime,
  invokeCliRuntime
} from "./cli-runtime.js";
import type { AgentCard, AgentRuntimeAdapter, AgentSkill, A2AMessage, RuntimeRequest, RuntimeResponse } from "../types.js";

export interface HermesAdapterOptions {
  id: string;
  baseUrl?: string;
  messagePath?: string;
  cancelPath?: string;
  agentCardPath?: string;
  token?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  command?: string;
  args?: string[];
  cwd?: string;
  workspaceAllowlist?: string[];
  managerOptions?: Parameters<typeof createCliRuntime>[0]["managerOptions"];
}

type HermesMode = "http" | "cli";

export class HermesAdapter implements AgentRuntimeAdapter {
  kind = "hermes" as const;
  id: string;
  private readonly mode: HermesMode;
  private readonly baseUrl?: string;
  private readonly messagePath: string;
  private readonly cancelPath: string;
  private readonly agentCardPath: string;
  private readonly token?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly cli?: CliRuntime;

  constructor(options: HermesAdapterOptions) {
    this.id = options.id;
    this.mode = options.baseUrl ? "http" : "cli";
    this.baseUrl = options.baseUrl?.replace(/\/+$/, "");
    this.messagePath = options.messagePath ?? "/message:send";
    this.cancelPath = options.cancelPath ?? "/tasks/:id/cancel";
    this.agentCardPath = options.agentCardPath ?? "/.well-known/agent-card.json";
    this.token = options.token;
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    if (this.mode === "cli") {
      this.cli = createCliRuntime(options, {
        command: "hermes",
        args: ["run", "-"],
        label: "Hermes"
      });
    }
  }

  static fromConfig(config: RawRuntimeConfig, env = process.env): HermesAdapter {
    return new HermesAdapter({
      id: config.id,
      baseUrl: config.baseUrl,
      messagePath: config.messagePath,
      cancelPath: config.cancelPath,
      agentCardPath: config.agentCardPath,
      token: config.tokenEnv ? env[config.tokenEnv] : undefined,
      timeoutMs: config.timeoutMs,
      command: config.command,
      args: config.args,
      cwd: config.cwd,
      workspaceAllowlist: config.workspaceAllowlist,
      managerOptions: {
        sessionTtlMs: config.sessionTtlMs,
        killGraceMs: config.killGraceMs,
        maxConcurrentSessions: config.maxConcurrentSessions
      }
    });
  }

  async describe(): Promise<AgentSkill[]> {
    if (this.mode === "http") {
      const card = await this.fetchAgentCard().catch(() => null);
      if (card?.skills?.length) {
        return card.skills.map((skill) => ({
          ...skill,
          id: `${this.id}:${skill.id}`,
          tags: [...(skill.tags ?? []), "hermes-peer"]
        }));
      }
    }

    return [
      {
        id: `${this.id}:${this.mode}-task`,
        name: this.mode === "http" ? "Hermes HTTP task" : "Hermes CLI task",
        description:
          this.mode === "http"
            ? "Send a task to a Hermes HTTP endpoint using the standard A2A message shape."
            : "Run a task through Hermes CLI in an allowlisted workspace.",
        tags: ["hermes", this.mode === "http" ? "http-runtime" : "cli-sidecar"],
        inputModes: ["text/plain", "application/json"],
        outputModes: ["text/plain", "application/json"]
      }
    ];
  }

  async invoke(request: RuntimeRequest): Promise<RuntimeResponse> {
    if (this.mode === "cli") {
      return invokeCliRuntime(this.requiredCli(), request, "Hermes");
    }

    const message = latestUserMessage(request.messages);
    const response = await this.requestJson<unknown>(this.messagePath, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, metadata: request.metadata })
    });
    return normalizeHermesResponse(request, response);
  }

  async cancel(taskId: string): Promise<void> {
    if (this.mode === "cli") {
      cancelCliRuntime(this.requiredCli(), taskId);
      return;
    }

    await this.requestJson<unknown>(this.cancelPath.replace(":id", encodeURIComponent(taskId)), {
      method: "POST"
    });
  }

  async fetchAgentCard(): Promise<AgentCard> {
    return this.requestJson<AgentCard>(this.agentCardPath, { method: "GET" });
  }

  private requiredCli(): CliRuntime {
    if (!this.cli) throw new Error("Hermes CLI runtime is not configured.");
    return this.cli;
  }

  private async requestJson<T>(path: string, init: RequestInit): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: { ...this.headers(), ...(init.headers as Record<string, string> | undefined) },
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error(`Hermes HTTP ${response.status}: ${await response.text()}`);
      }
      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(`Hermes request timed out after ${this.timeoutMs}ms.`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private headers(): Record<string, string> {
    return this.token ? { authorization: `Bearer ${this.token}` } : {};
  }
}

function latestUserMessage(messages: A2AMessage[]): A2AMessage {
  return (
    [...messages].reverse().find((message) => message.role === "user") ?? {
      role: "user",
      parts: [{ kind: "text", text: "" }]
    }
  );
}

function normalizeHermesResponse(request: RuntimeRequest, response: unknown): RuntimeResponse {
  if (isRecord(response)) {
    if (isRecord(response.task)) {
      const task = response.task;
      return {
        state: typeof task.state === "string" ? (task.state as RuntimeResponse["state"]) : "completed",
        messages: Array.isArray(task.messages) ? (task.messages as A2AMessage[]) : [],
        artifacts: Array.isArray(task.artifacts) ? task.artifacts : []
      };
    }

    if (typeof response.message === "string") {
      return { state: "completed", messages: [agentMessage(request, response.message)] };
    }

    const choice = Array.isArray(response.choices) ? response.choices[0] : undefined;
    if (isRecord(choice) && isRecord(choice.message) && typeof choice.message.content === "string") {
      return { state: "completed", messages: [agentMessage(request, choice.message.content)] };
    }
  }

  return {
    state: "completed",
    messages: [agentMessage(request, typeof response === "string" ? response : JSON.stringify(response))]
  };
}

function agentMessage(request: RuntimeRequest, text: string): A2AMessage {
  return {
    role: "agent",
    taskId: request.taskId,
    contextId: request.contextId,
    messageId: randomUUID(),
    parts: [{ kind: "text", text }]
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
