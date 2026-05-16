import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { resolve, sep } from "node:path";

export interface ProcessSessionManagerOptions {
  workspaceAllowlist: string[];
  defaultTimeoutMs?: number;
  sessionTtlMs?: number;
  killGraceMs?: number;
  maxConcurrentSessions?: number;
  spawnImpl?: SpawnImpl;
}

export interface RunProcessRequest {
  taskId: string;
  command: string;
  args?: string[];
  cwd: string;
  input?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

export interface RunProcessResult {
  taskId: string;
  command: string;
  args: string[];
  cwd: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  ttlExpired: boolean;
  canceled: boolean;
  killed: boolean;
  startedAt: string;
  endedAt: string;
  durationMs: number;
}

export interface ActiveProcessSession {
  taskId: string;
  command: string;
  args: string[];
  cwd: string;
  startedAt: string;
  ageMs: number;
  canceled: boolean;
}

export type CancelProcessResult =
  | { ok: true; taskId: string; signal: "SIGTERM" }
  | { ok: false; taskId: string; reason: "not_found" };

type SpawnImpl = typeof spawn;

interface ActiveSession {
  process: ChildProcessWithoutNullStreams;
  taskId: string;
  command: string;
  args: string[];
  cwd: string;
  startedAt: Date;
  canceled: boolean;
  killed: boolean;
}

export class ProcessSessionManager {
  private readonly allowlist: string[];
  private readonly defaultTimeoutMs: number;
  private readonly sessionTtlMs: number;
  private readonly killGraceMs: number;
  private readonly maxConcurrentSessions: number;
  private readonly spawnImpl: SpawnImpl;
  private readonly sessions = new Map<string, ActiveSession>();

  constructor(options: ProcessSessionManagerOptions) {
    this.allowlist = options.workspaceAllowlist.map((path) => resolve(path));
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 120_000;
    this.sessionTtlMs = options.sessionTtlMs ?? this.defaultTimeoutMs;
    this.killGraceMs = options.killGraceMs ?? 5_000;
    this.maxConcurrentSessions = options.maxConcurrentSessions ?? Number.POSITIVE_INFINITY;
    this.spawnImpl = options.spawnImpl ?? spawn;
  }

  async run(request: RunProcessRequest): Promise<RunProcessResult> {
    const cwd = this.resolveAllowedCwd(request.cwd);
    if (this.sessions.has(request.taskId)) {
      throw new Error(`Process session already exists for task: ${request.taskId}`);
    }
    if (this.sessions.size >= this.maxConcurrentSessions) {
      throw new Error(`Too many active process sessions: ${this.sessions.size}`);
    }

    const args = request.args ?? [];
    const startedAt = new Date();
    const child = this.spawnImpl(request.command, args, {
      cwd,
      env: { ...process.env, ...request.env },
      stdio: "pipe"
    });
    const active: ActiveSession = {
      process: child,
      taskId: request.taskId,
      command: request.command,
      args,
      cwd,
      startedAt,
      canceled: false,
      killed: false
    };
    this.sessions.set(request.taskId, active);

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let ttlExpired = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      this.terminate(active);
    }, request.timeoutMs ?? this.defaultTimeoutMs);
    const ttl = setTimeout(() => {
      ttlExpired = true;
      this.terminate(active);
    }, this.sessionTtlMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    if (request.input !== undefined) {
      child.stdin.end(request.input);
    } else {
      child.stdin.end();
    }

    return await new Promise<RunProcessResult>((resolvePromise, reject) => {
      child.once("error", (error) => {
        clearTimeout(timeout);
        clearTimeout(ttl);
        this.sessions.delete(request.taskId);
        reject(error);
      });

      child.once("close", (exitCode, signal) => {
        clearTimeout(timeout);
        clearTimeout(ttl);
        this.sessions.delete(request.taskId);
        const endedAt = new Date();
        resolvePromise({
          taskId: request.taskId,
          command: request.command,
          args,
          cwd,
          stdout,
          stderr,
          exitCode,
          signal,
          timedOut,
          ttlExpired,
          canceled: active.canceled,
          killed: active.killed,
          startedAt: startedAt.toISOString(),
          endedAt: endedAt.toISOString(),
          durationMs: endedAt.getTime() - startedAt.getTime()
        });
      });
    });
  }

  cancel(taskId: string): CancelProcessResult {
    const session = this.sessions.get(taskId);
    if (!session) return { ok: false, taskId, reason: "not_found" };
    session.canceled = true;
    this.terminate(session);
    return { ok: true, taskId, signal: "SIGTERM" };
  }

  listActiveSessions(): ActiveProcessSession[] {
    const now = Date.now();
    return [...this.sessions.values()].map((session) => ({
      taskId: session.taskId,
      command: session.command,
      args: session.args,
      cwd: session.cwd,
      startedAt: session.startedAt.toISOString(),
      ageMs: now - session.startedAt.getTime(),
      canceled: session.canceled
    }));
  }

  resolveAllowedCwd(cwd: string): string {
    const resolved = resolve(cwd);
    if (this.allowlist.length === 0 || this.allowlist.some((allowed) => isPathInside(resolved, allowed))) {
      return resolved;
    }
    throw new Error(`Workspace is not allowed: ${cwd}`);
  }

  private terminate(session: ActiveSession): void {
    session.process.kill("SIGTERM");
    setTimeout(() => {
      if (session.process.exitCode === null && session.process.signalCode === null) {
        session.killed = true;
        session.process.kill("SIGKILL");
      }
    }, this.killGraceMs).unref();
  }
}

function isPathInside(candidate: string, allowedRoot: string): boolean {
  return candidate === allowedRoot || candidate.startsWith(`${allowedRoot}${sep}`);
}
