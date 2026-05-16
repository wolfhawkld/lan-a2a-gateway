import type { RawRuntimeConfig } from "../config.js";
import {
  cancelCliRuntime,
  createCliRuntime,
  type CliAdapterOptions,
  type CliRuntime,
  invokeCliRuntime
} from "./cli-runtime.js";
import type { AgentRuntimeAdapter, AgentSkill, RuntimeRequest, RuntimeResponse } from "../types.js";

export type ClaudeCodeAdapterOptions = CliAdapterOptions;

export class ClaudeCodeAdapter implements AgentRuntimeAdapter {
  kind = "claude-code" as const;
  id: string;
  private readonly runtime: CliRuntime;

  constructor(options: ClaudeCodeAdapterOptions) {
    this.id = options.id;
    this.runtime = createCliRuntime(options, {
      command: "claude",
      args: ["-p"],
      label: "Claude Code"
    });
  }

  static fromConfig(config: RawRuntimeConfig): ClaudeCodeAdapter {
    return new ClaudeCodeAdapter({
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
        name: "Claude Code task",
        description: "Run a task through Claude Code CLI in print mode within an allowlisted workspace.",
        tags: ["claude-code", "cli-sidecar"],
        inputModes: ["text/plain", "application/json"],
        outputModes: ["text/plain", "application/json"]
      }
    ];
  }

  async invoke(request: RuntimeRequest): Promise<RuntimeResponse> {
    return invokeCliRuntime(this.runtime, request, "Claude Code");
  }

  async cancel(taskId: string): Promise<void> {
    cancelCliRuntime(this.runtime, taskId);
  }
}
