import type { RawRuntimeConfig } from "../config.js";
import {
  cancelCliRuntime,
  createCliRuntime,
  type CliAdapterOptions,
  type CliRuntime,
  invokeCliRuntime
} from "./cli-runtime.js";
import type { AgentRuntimeAdapter, AgentSkill, RuntimeRequest, RuntimeResponse } from "../types.js";

export type CodexCliAdapterOptions = CliAdapterOptions;

export class CodexCliAdapter implements AgentRuntimeAdapter {
  kind = "codex-cli" as const;
  id: string;
  private readonly runtime: CliRuntime;

  constructor(options: CodexCliAdapterOptions) {
    this.id = options.id;
    this.runtime = createCliRuntime(options, {
      command: "codex",
      args: ["exec", "-"],
      label: "Codex CLI"
    });
  }

  static fromConfig(config: RawRuntimeConfig): CodexCliAdapter {
    return new CodexCliAdapter({
      id: config.id,
      command: config.command,
      args: config.args,
      cwd: config.cwd,
      workspaceAllowlist: config.workspaceAllowlist,
      timeoutMs: config.timeoutMs,
      managerOptions: {
        sessionTtlMs: config.sessionTtlMs,
        killGraceMs: config.killGraceMs,
        maxConcurrentSessions: config.maxConcurrentSessions
      }
    });
  }

  async describe(): Promise<AgentSkill[]> {
    return [
      {
        id: `${this.id}:cli-task`,
        name: "Codex CLI task",
        description: "Run a task through Codex CLI in an allowlisted workspace and return captured process output.",
        tags: ["codex-cli", "cli-sidecar"],
        inputModes: ["text/plain", "application/json"],
        outputModes: ["text/plain", "application/json"]
      }
    ];
  }

  async invoke(request: RuntimeRequest): Promise<RuntimeResponse> {
    return invokeCliRuntime(this.runtime, request, "Codex CLI");
  }

  async cancel(taskId: string): Promise<void> {
    cancelCliRuntime(this.runtime, taskId);
  }
}
