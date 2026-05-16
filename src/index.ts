import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { authenticate, hasScope, type Principal } from "./auth.js";
import { loadConfig, type ResolvedConfig } from "./config.js";
import { writeAudit } from "./audit.js";
import { errorJson, HttpError, json, readJson } from "./http.js";
import { OpenClawAdapter } from "./adapters/openclaw.js";
import { MdnsDiscoveryService } from "./discovery/mdns.js";
import { PeerRegistry } from "./discovery/registry.js";
import { TaskEventBus, type TaskEvent } from "./events.js";
import { createRuntime } from "./runtime.js";
import { createTaskStore, MemoryTaskStore, type TaskStore } from "./task-store.js";
import type { A2AMessage, A2ATask, AgentCard, AgentRuntimeAdapter } from "./types.js";

async function agentCard(config: ResolvedConfig, runtime: AgentRuntimeAdapter): Promise<AgentCard> {
  return {
    protocolVersion: "1.0.0",
    name: config.self.name,
    description: "Local-network A2A gateway for heterogeneous agent runtimes.",
    url: config.self.publicUrl,
    version: "0.1.0",
    capabilities: {
      streaming: true,
      pushNotifications: false,
      stateTransitionHistory: true
    },
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/plain", "application/json"],
    skills: await runtime.describe(),
    ...(config.auth.mode === "bearer"
      ? {
          securitySchemes: {
            bearer: { type: "http", scheme: "bearer" }
          },
          security: [{ bearer: [] }]
        }
      : {})
  };
}

function normalizeMessage(input: unknown): A2AMessage | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  if (typeof record.message === "string") {
    return {
      role: "user",
      messageId: randomUUID(),
      parts: [{ kind: "text", text: record.message }]
    };
  }
  const message = record.message as A2AMessage | undefined;
  if (!message || !Array.isArray(message.parts)) return null;
  return {
    ...message,
    role: message.role ?? "user",
    messageId: message.messageId ?? randomUUID()
  };
}

async function handleSend(
  req: IncomingMessage,
  res: ServerResponse,
  config: ResolvedConfig,
  runtime: AgentRuntimeAdapter,
  principal: Principal,
  events: TaskEventBus,
  store: TaskStore
) {
  if (!hasScope(principal, "message.send")) {
    throw new HttpError(403, "insufficient_scope", "Caller does not have message.send scope.");
  }

  const body = await readJson(req, config.limits.requestBodyBytes);
  const message = normalizeMessage(body);
  if (!message) {
    throw new HttpError(400, "invalid_request", "Expected { message: string } or { message: A2AMessage }.");
  }

  const now = new Date().toISOString();
  const taskId = message.taskId ?? randomUUID();
  const task: A2ATask = {
    id: taskId,
    contextId: message.contextId,
    state: "working",
    messages: [message],
    artifacts: [],
    createdAt: now,
    updatedAt: now
  };
  await store.set(task);
  publishTaskStatus(events, task);
  events.publish({ type: "task.message", taskId, message });

  try {
    const response = await runtime.invoke({ taskId, contextId: message.contextId, messages: task.messages });
    task.messages.push(...(response.messages ?? []));
    task.artifacts.push(...(response.artifacts ?? []));
    task.state = response.state ?? "completed";
    task.updatedAt = new Date().toISOString();
    await store.set(task);
    for (const responseMessage of response.messages ?? []) {
      events.publish({ type: "task.message", taskId, message: responseMessage });
    }
    for (const artifact of response.artifacts ?? []) {
      events.publish({ type: "task.artifact", taskId, artifact });
    }
    publishTaskStatus(events, task);
    await writeAudit(config, {
      type: "message.send",
      principalId: principal.id,
      status: 200,
      taskId,
      details: { runtimeId: runtime.id, runtimeKind: runtime.kind }
    });
    json(res, 200, { task });
  } catch (error) {
    task.state = "failed";
    task.error = { code: "runtime_error", message: error instanceof Error ? error.message : String(error) };
    task.updatedAt = new Date().toISOString();
    await store.set(task);
    events.publish({ type: "task.error", taskId, error: task.error, task });
    await writeAudit(config, {
      type: "message.send",
      principalId: principal.id,
      status: 500,
      taskId,
      errorCode: task.error.code,
      details: { runtimeId: runtime.id, runtimeKind: runtime.kind }
    });
    json(res, 500, { task });
  }
}

async function handleStream(
  req: IncomingMessage,
  res: ServerResponse,
  config: ResolvedConfig,
  runtime: AgentRuntimeAdapter,
  principal: Principal,
  events: TaskEventBus,
  store: TaskStore
) {
  if (!hasScope(principal, "message.stream")) {
    throw new HttpError(403, "insufficient_scope", "Caller does not have message.stream scope.");
  }

  const body = await readJson(req, config.limits.requestBodyBytes);
  const message = normalizeMessage(body);
  if (!message) {
    throw new HttpError(400, "invalid_request", "Expected { message: string } or { message: A2AMessage }.");
  }

  const now = new Date().toISOString();
  const taskId = message.taskId ?? randomUUID();
  const task: A2ATask = {
    id: taskId,
    contextId: message.contextId,
    state: "working",
    messages: [message],
    artifacts: [],
    createdAt: now,
    updatedAt: now
  };
  await store.set(task);

  startSse(res);
  const unsubscribe = events.subscribe(taskId, (event) => writeSse(res, event.type, event));
  req.on("close", unsubscribe);

  publishTaskStatus(events, task);
  events.publish({ type: "task.message", taskId, message });

  void (async () => {
    try {
      const response = await runtime.invoke({ taskId, contextId: message.contextId, messages: task.messages });
      task.messages.push(...(response.messages ?? []));
      task.artifacts.push(...(response.artifacts ?? []));
      task.state = response.state ?? "completed";
      task.updatedAt = new Date().toISOString();
      await store.set(task);
      for (const responseMessage of response.messages ?? []) {
        events.publish({ type: "task.message", taskId, message: responseMessage });
      }
      for (const artifact of response.artifacts ?? []) {
        events.publish({ type: "task.artifact", taskId, artifact });
      }
      publishTaskStatus(events, task);
      writeSse(res, "done", { taskId, task });
      res.end();
      unsubscribe();
    } catch (error) {
      task.state = "failed";
      task.error = { code: "runtime_error", message: error instanceof Error ? error.message : String(error) };
      task.updatedAt = new Date().toISOString();
      await store.set(task);
      events.publish({ type: "task.error", taskId, error: task.error, task });
      writeSse(res, "done", { taskId, task });
      res.end();
      unsubscribe();
    }
  })();
}

async function handleCancel(
  res: ServerResponse,
  config: ResolvedConfig,
  runtime: AgentRuntimeAdapter,
  principal: Principal,
  taskId: string,
  events: TaskEventBus,
  store: TaskStore
) {
  if (!hasScope(principal, "task.cancel")) {
    throw new HttpError(403, "insufficient_scope", "Caller does not have task.cancel scope.");
  }

  const task = store.get(taskId);
  if (!task) {
    throw new HttpError(404, "not_found", `Task not found: ${taskId}`);
  }
  if (!runtime.cancel) {
    throw new HttpError(405, "unsupported_operation", `Runtime does not support cancel: ${runtime.kind}`);
  }
  if (task.state !== "working" && task.state !== "submitted" && task.state !== "input-required") {
    throw new HttpError(409, "invalid_task_state", `Task is not cancelable in state: ${task.state}`);
  }

  await runtime.cancel(taskId);
  task.state = "canceled";
  task.updatedAt = new Date().toISOString();
  await store.set(task);
  publishTaskStatus(events, task);
  await writeAudit(config, {
    type: "task.cancel",
    principalId: principal.id,
    status: 200,
    taskId,
    details: { runtimeId: runtime.id, runtimeKind: runtime.kind }
  });
  json(res, 200, { task });
}

async function handleLegacyFiles(
  req: IncomingMessage,
  res: ServerResponse,
  config: ResolvedConfig,
  runtime: AgentRuntimeAdapter,
  principal: Principal,
  filePath: string
) {
  if (!(runtime instanceof OpenClawAdapter)) {
    throw new HttpError(404, "not_found", "Legacy OpenClaw file proxy is only available for openclaw runtimes.");
  }

  switch (req.method) {
    case "GET": {
      if (!hasScope(principal, "file.read")) {
        throw new HttpError(403, "insufficient_scope", "Caller does not have file.read scope.");
      }
      await handleLegacyFileRead(res, runtime, filePath);
      await writeLegacyFileAudit(config, principal, runtime, "legacy_file.read", 200, filePath);
      return;
    }
    case "POST": {
      if (!hasScope(principal, "file.write")) {
        throw new HttpError(403, "insufficient_scope", "Caller does not have file.write scope.");
      }
      const body = await readJson<{ content?: string; encoding?: "utf8" | "base64" }>(req, config.limits.requestBodyBytes);
      if (!body || typeof body.content !== "string") {
        throw new HttpError(400, "invalid_request", "Expected { content: string, encoding?: 'utf8' | 'base64' }.");
      }
      const result = await runtime.writeFile(filePath, body.content, body.encoding ?? "utf8");
      await writeLegacyFileAudit(config, principal, runtime, "legacy_file.write", 200, filePath);
      json(res, 200, result);
      return;
    }
    case "DELETE": {
      if (!hasScope(principal, "file.write")) {
        throw new HttpError(403, "insufficient_scope", "Caller does not have file.write scope.");
      }
      const result = await runtime.deleteFile(filePath);
      await writeLegacyFileAudit(config, principal, runtime, "legacy_file.delete", 200, filePath);
      json(res, 200, result);
      return;
    }
    default:
      throw new HttpError(405, "method_not_allowed", "Method not allowed for /a2a/files.");
  }
}

async function handleLegacyFileRead(res: ServerResponse, runtime: OpenClawAdapter, filePath: string): Promise<void> {
  try {
    json(res, 200, await runtime.listFiles(filePath));
  } catch {
    const result = await runtime.readFile(filePath);
    const bytesBase64 = result.part.file?.bytesBase64;
    if (!bytesBase64) {
      throw new HttpError(502, "bad_gateway", "OpenClaw legacy file response did not include file bytes.");
    }
    res.writeHead(200, {
      "content-type": result.part.file?.mimeType ?? "application/octet-stream",
      "x-file-path": result.path
    });
    res.end(Buffer.from(bytesBase64, "base64"));
  }
}

async function writeLegacyFileAudit(
  config: ResolvedConfig,
  principal: Principal,
  runtime: AgentRuntimeAdapter,
  type: string,
  status: number,
  path: string
) {
  await writeAudit(config, {
    type,
    principalId: principal.id,
    status,
    details: { runtimeId: runtime.id, runtimeKind: runtime.kind, path }
  });
}

async function route(
  req: IncomingMessage,
  res: ServerResponse,
  config: ResolvedConfig,
  runtime: AgentRuntimeAdapter,
  registry: PeerRegistry,
  events: TaskEventBus,
  store: TaskStore
): Promise<void> {
  const url = new URL(req.url ?? "/", config.self.publicUrl);

  if (req.method === "GET" && url.pathname === "/.well-known/agent-card.json") {
    json(res, 200, await agentCard(config, runtime));
    return;
  }

  const principal = authenticate(req.headers, config);
  if (!principal) {
    throw new HttpError(401, "unauthorized", "Missing or invalid bearer token.");
  }

  if (req.method === "POST" && (url.pathname === "/message:send" || url.pathname === "/a2a/message:send")) {
    await handleSend(req, res, config, runtime, principal, events, store);
    return;
  }

  if (req.method === "POST" && (url.pathname === "/message:stream" || url.pathname === "/a2a/message:stream")) {
    await handleStream(req, res, config, runtime, principal, events, store);
    return;
  }

  if (req.method === "GET" && url.pathname === "/peers") {
    if (!hasScope(principal, "task.read")) {
      throw new HttpError(403, "insufficient_scope", "Caller does not have task.read scope.");
    }
    json(res, 200, { peers: registry.list().map(safePeerRecord) });
    return;
  }

  if (url.pathname === "/a2a/files" || url.pathname.startsWith("/a2a/files/")) {
    const filePath = decodeLegacyFilePath(url.pathname);
    await handleLegacyFiles(req, res, config, runtime, principal, filePath);
    return;
  }

  if (req.method === "POST" && url.pathname.startsWith("/tasks/") && url.pathname.endsWith("/cancel")) {
    const taskId = decodeURIComponent(url.pathname.slice("/tasks/".length, -"/cancel".length));
    await handleCancel(res, config, runtime, principal, taskId, events, store);
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/tasks/") && url.pathname.endsWith("/subscribe")) {
    if (!hasScope(principal, "message.stream")) {
      throw new HttpError(403, "insufficient_scope", "Caller does not have message.stream scope.");
    }
    const taskId = decodeURIComponent(url.pathname.slice("/tasks/".length, -"/subscribe".length));
    const task = store.get(taskId);
    if (!task) {
      throw new HttpError(404, "not_found", `Task not found: ${taskId}`);
    }
    startSse(res);
    writeSse(res, "task.status", { type: "task.status", taskId, state: task.state, task, at: new Date().toISOString() });
    const unsubscribe = events.subscribe(taskId, (event) => writeSse(res, event.type, event));
    req.on("close", unsubscribe);
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/tasks/")) {
    if (!hasScope(principal, "task.read")) {
      throw new HttpError(403, "insufficient_scope", "Caller does not have task.read scope.");
    }
    const taskId = decodeURIComponent(url.pathname.slice("/tasks/".length));
    const task = store.get(taskId);
    json(res, task ? 200 : 404, task ? { task } : { error: { code: "not_found", message: `Task not found: ${taskId}` } });
    return;
  }

  json(res, 404, { error: { code: "not_found", message: "Unknown route" } });
}

function publishTaskStatus(events: TaskEventBus, task: A2ATask): void {
  events.publish({ type: "task.status", taskId: task.id, state: task.state, task });
}

function startSse(res: ServerResponse): void {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive"
  });
  res.write(": connected\n\n");
}

function writeSse(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function decodeLegacyFilePath(pathname: string): string {
  const suffix = pathname.replace(/^\/a2a\/files\/?/, "");
  return suffix
    .split("/")
    .filter(Boolean)
    .map((part) => decodeURIComponent(part))
    .join("/");
}

function safePeerRecord(peer: ReturnType<PeerRegistry["list"]>[number]) {
  const { token: _token, ...safe } = peer;
  return safe;
}

export function createGatewayServer(
  config: ResolvedConfig,
  runtime: AgentRuntimeAdapter,
  registry = new PeerRegistry(config),
  events = new TaskEventBus(),
  store: TaskStore = new MemoryTaskStore()
) {
  return createServer(async (req, res) => {
    req.setTimeout(config.limits.requestTimeoutMs, () => {
      req.destroy(new HttpError(408, "request_timeout", `Request exceeded ${config.limits.requestTimeoutMs}ms.`));
    });

    try {
      await route(req, res, config, runtime, registry, events, store);
    } catch (error) {
      const httpError =
        error instanceof HttpError ? error : new HttpError(500, "internal_error", error instanceof Error ? error.message : String(error));
      if (!res.headersSent) {
        errorJson(res, httpError);
      }
      await writeAudit(config, {
        type: "request.failed",
        method: req.method,
        path: req.url,
        status: httpError.status,
        errorCode: httpError.code
      });
    }
  });
}

async function main() {
  const config = await loadConfig();
  const runtime = createRuntime(config);
  const registry = new PeerRegistry(config);
  const store = await createTaskStore(config);
  const events = new TaskEventBus();
  const discovery = startDiscovery(config, registry);
  const server = createGatewayServer(config, runtime, registry, events, store);

  server.listen(config.self.port, config.self.host, () => {
    console.log(`LAN A2A Gateway listening on http://${config.self.host}:${config.self.port}`);
    console.log(`Agent card: ${config.self.publicUrl}/.well-known/agent-card.json`);
    console.log(`Runtime: ${runtime.kind}/${runtime.id}`);
    if (config.configPath) console.log(`Config: ${config.configPath}`);
    if (config.auth.mode === "none") console.log("Auth: disabled");
    if (config.discovery.enabled) console.log(`Discovery: ${config.discovery.serviceName} on ${config.discovery.multicastAddress}:${config.discovery.port}`);
    console.log(`Task store: ${config.taskStore.mode}${config.taskStore.mode === "jsonl" ? ` (${config.taskStore.path})` : ""}`);
  });

  server.on("close", () => discovery.stop());
}

function startDiscovery(config: ResolvedConfig, registry: PeerRegistry) {
  if (!config.discovery.enabled) {
    return { stop() {} };
  }

  const mdns = new MdnsDiscoveryService({ config, registry });
  mdns.start();
  const healthTimer = setInterval(() => {
    registry.markExpired(config.discovery.peerTtlMs);
    void registry.refresh();
  }, config.discovery.healthCheckIntervalMs);
  healthTimer.unref();
  void registry.refresh();

  return {
    stop() {
      clearInterval(healthTimer);
      mdns.stop();
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
