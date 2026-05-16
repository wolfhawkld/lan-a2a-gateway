import { ProcessSessionManager, type ProcessSessionManagerOptions, type RunProcessResult } from "../sidecar/process-session.js";
import type { A2AArtifact, A2AMessage, RuntimeRequest, RuntimeResponse } from "../types.js";
import { extractCliArtifacts } from "./artifact-extraction.js";

export interface CliAdapterOptions {
  id: string;
  command?: string;
  args?: string[];
  cwd?: string;
  workspaceAllowlist?: string[];
  timeoutMs?: number;
  manager?: ProcessSessionManager;
  managerOptions?: Partial<ProcessSessionManagerOptions>;
}

export interface CliRuntimeDefaults {
  command: string;
  args: string[];
  label: string;
}

export interface CliRuntime {
  command: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  manager: ProcessSessionManager;
}

export function createCliRuntime(options: CliAdapterOptions, defaults: CliRuntimeDefaults): CliRuntime {
  const command = options.command ?? defaults.command;
  const args = options.args ?? defaults.args;
  const cwd = options.cwd ?? options.workspaceAllowlist?.[0] ?? process.cwd();
  const timeoutMs = options.timeoutMs ?? 120_000;
  const manager =
    options.manager ??
    new ProcessSessionManager({
      workspaceAllowlist: options.workspaceAllowlist ?? [cwd],
      defaultTimeoutMs: timeoutMs,
      ...options.managerOptions
    });

  return { command, args, cwd, timeoutMs, manager };
}

export async function invokeCliRuntime(
  runtime: CliRuntime,
  request: RuntimeRequest,
  label: string
): Promise<RuntimeResponse> {
  const prompt = latestText(request.messages);
  const cwd = typeof request.metadata?.cwd === "string" ? request.metadata.cwd : runtime.cwd;
  const result = await runtime.manager.run({
    taskId: request.taskId,
    command: runtime.command,
    args: runtime.args,
    cwd,
    input: prompt.endsWith("\n") ? prompt : `${prompt}\n`,
    timeoutMs: runtime.timeoutMs
  });

  return processResultToResponse(request, result, label, runtime.timeoutMs);
}

export function cancelCliRuntime(runtime: CliRuntime, taskId: string): void {
  runtime.manager.cancel(taskId);
}

function processResultToResponse(
  request: RuntimeRequest,
  result: RunProcessResult,
  label: string,
  timeoutMs: number
): RuntimeResponse {
  const artifacts = [
    processArtifact(result),
    ...extractCliArtifacts({
      taskId: result.taskId,
      stdout: result.stdout,
      stderr: result.stderr
    })
  ];
  if (result.timedOut) {
    return {
      state: "failed",
      messages: [agentMessage(request, `${label} timed out after ${timeoutMs}ms.`)],
      artifacts
    };
  }
  if (result.canceled) {
    return {
      state: "canceled",
      messages: [agentMessage(request, `${label} task was canceled.`)],
      artifacts
    };
  }
  if (result.exitCode !== 0) {
    return {
      state: "failed",
      messages: [agentMessage(request, result.stderr.trim() || `${label} exited with code ${result.exitCode}.`)],
      artifacts
    };
  }

  return {
    state: "completed",
    messages: [agentMessage(request, result.stdout.trim() || result.stderr.trim())],
    artifacts
  };
}

function latestText(messages: A2AMessage[]): string {
  return (
    messages
      .flatMap((message) => message.parts)
      .filter((part) => part.kind === "text")
      .map((part) => part.text ?? "")
      .at(-1) ?? ""
  );
}

function agentMessage(request: RuntimeRequest, text: string): A2AMessage {
  return {
    role: "agent",
    taskId: request.taskId,
    contextId: request.contextId,
    parts: [{ kind: "text", text }]
  };
}

function processArtifact(result: RunProcessResult): A2AArtifact {
  return {
    artifactId: `${result.taskId}:process-output`,
    name: "process-output",
    description: "Captured stdout, stderr, and process metadata from the CLI sidecar.",
    parts: [
      {
        kind: "data",
        data: {
          command: result.command,
          args: result.args,
          cwd: result.cwd,
          exitCode: result.exitCode,
          signal: result.signal,
          timedOut: result.timedOut,
          ttlExpired: result.ttlExpired,
          canceled: result.canceled,
          killed: result.killed,
          durationMs: result.durationMs
        }
      },
      { kind: "text", text: result.stdout },
      { kind: "text", text: result.stderr }
    ]
  };
}
