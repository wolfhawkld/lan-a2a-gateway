import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { AgentRuntimeKind } from "./types.js";

export type Scope =
  | "message.send"
  | "message.stream"
  | "task.read"
  | "task.cancel"
  | "artifact.read"
  | "file.read"
  | "file.write"
  | "workspace.exec"
  | "operator.write";

export const ALL_SCOPES: Scope[] = [
  "message.send",
  "message.stream",
  "task.read",
  "task.cancel",
  "artifact.read",
  "file.read",
  "file.write",
  "workspace.exec",
  "operator.write"
];

export interface RawConfig {
  self?: {
    id?: string;
    name?: string;
    host?: string;
    port?: number;
    publicUrl?: string;
  };
  auth?: {
    mode?: "none" | "bearer";
    tokenEnv?: string;
  };
  limits?: {
    requestBodyBytes?: number;
    requestTimeoutMs?: number;
  };
  audit?: {
    enabled?: boolean;
    path?: string;
  };
  taskStore?: RawTaskStoreConfig;
  discovery?: RawDiscoveryConfig;
  runtimes?: RawRuntimeConfig[];
  peers?: RawPeerConfig[];
}

export interface RawDiscoveryConfig {
  enabled?: boolean;
  serviceName?: string;
  multicastAddress?: string;
  port?: number;
  announceIntervalMs?: number;
  healthCheckIntervalMs?: number;
  peerTtlMs?: number;
}

export interface RawTaskStoreConfig {
  mode?: "memory" | "jsonl";
  path?: string;
}

export interface RawRuntimeConfig {
  id: string;
  kind: AgentRuntimeKind;
  baseUrl?: string;
  messagePath?: string;
  cancelPath?: string;
  agentCardPath?: string;
  model?: string;
  timeoutMs?: number;
  tokenEnv?: string;
  command?: string;
  args?: string[];
  cwd?: string;
  workspaceAllowlist?: string[];
  sessionTtlMs?: number;
  killGraceMs?: number;
  maxConcurrentSessions?: number;
}

export interface RawPeerConfig {
  id: string;
  name?: string;
  url: string;
  tokenEnv?: string;
  scopes?: Scope[];
}

export interface ResolvedConfig {
  configPath?: string;
  self: {
    id: string;
    name: string;
    host: string;
    port: number;
    publicUrl: string;
  };
  auth: {
    mode: "none" | "bearer";
    tokenEnv?: string;
    token?: string;
  };
  limits: {
    requestBodyBytes: number;
    requestTimeoutMs: number;
  };
  audit: {
    enabled: boolean;
    path: string;
  };
  taskStore: {
    mode: "memory" | "jsonl";
    path: string;
  };
  discovery: Required<RawDiscoveryConfig>;
  runtimes: RawRuntimeConfig[];
  peers: Array<
    RawPeerConfig & {
      token?: string;
      scopes: Scope[];
    }
  >;
}

const DEFAULT_PORT = 19789;
const DEFAULT_HOST = "0.0.0.0";

export async function loadConfig(cwd = process.cwd(), env = process.env): Promise<ResolvedConfig> {
  const explicitPath = env.LAN_A2A_CONFIG;
  const defaultPath = resolve(cwd, "lan-a2a.config.json");
  const configPath = explicitPath ? resolve(cwd, explicitPath) : existsSync(defaultPath) ? defaultPath : undefined;
  const raw = configPath ? await readRawConfig(configPath) : {};

  const port = numberFromEnv(env.LAN_A2A_PORT) ?? raw.self?.port ?? DEFAULT_PORT;
  const host = env.LAN_A2A_HOST ?? raw.self?.host ?? DEFAULT_HOST;
  const publicUrl = env.LAN_A2A_PUBLIC_URL ?? raw.self?.publicUrl ?? `http://localhost:${port}`;
  const tokenEnv = raw.auth?.tokenEnv ?? "LAN_A2A_TOKEN";
  const token = env[tokenEnv];
  const peers = (raw.peers ?? []).map((peer) => ({
    ...peer,
    token: peer.tokenEnv ? env[peer.tokenEnv] : undefined,
    scopes: peer.scopes ?? []
  }));

  return {
    configPath,
    self: {
      id: raw.self?.id ?? "lan-a2a-gateway",
      name: env.LAN_A2A_AGENT_NAME ?? raw.self?.name ?? "LAN A2A Gateway",
      host,
      port,
      publicUrl
    },
    auth: {
      mode: raw.auth?.mode ?? (token || peers.some((peer) => peer.token) ? "bearer" : "none"),
      tokenEnv,
      token
    },
    limits: {
      requestBodyBytes: raw.limits?.requestBodyBytes ?? 1024 * 1024,
      requestTimeoutMs: raw.limits?.requestTimeoutMs ?? 30_000
    },
    audit: {
      enabled: raw.audit?.enabled ?? true,
      path: resolve(cwd, raw.audit?.path ?? "lan-a2a.audit.log")
    },
    taskStore: {
      mode: raw.taskStore?.mode ?? "memory",
      path: resolve(cwd, raw.taskStore?.path ?? "lan-a2a.tasks.jsonl")
    },
    discovery: {
      enabled: raw.discovery?.enabled ?? false,
      serviceName: raw.discovery?.serviceName ?? "_a2a._tcp.local",
      multicastAddress: raw.discovery?.multicastAddress ?? "224.0.0.251",
      port: raw.discovery?.port ?? 5353,
      announceIntervalMs: raw.discovery?.announceIntervalMs ?? 30_000,
      healthCheckIntervalMs: raw.discovery?.healthCheckIntervalMs ?? 60_000,
      peerTtlMs: raw.discovery?.peerTtlMs ?? 5 * 60_000
    },
    runtimes: raw.runtimes ?? [],
    peers
  };
}

async function readRawConfig(path: string): Promise<RawConfig> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as RawConfig;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to load config ${path}: ${reason}`);
  }
}

function numberFromEnv(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
