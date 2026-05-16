import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { A2AMessage, A2ATask, AgentCard, AgentRuntimeAdapter } from "./types.js";

const PORT = Number(process.env.LAN_A2A_PORT ?? 19789);
const HOST = process.env.LAN_A2A_HOST ?? "0.0.0.0";
const PUBLIC_URL = process.env.LAN_A2A_PUBLIC_URL ?? `http://localhost:${PORT}`;

class EchoRuntimeAdapter implements AgentRuntimeAdapter {
  kind = "custom" as const;
  id = "echo";

  async describe() {
    return [
      {
        id: "echo",
        name: "Echo runtime",
        description: "Development adapter that echoes the latest user text. Replace with OpenClaw/Codex/Claude/Hermes adapters.",
        tags: ["dev", "smoke-test"],
        inputModes: ["text/plain"],
        outputModes: ["text/plain"]
      }
    ];
  }

  async invoke(request: { taskId: string; messages: A2AMessage[] }) {
    const latestText = request.messages
      .flatMap((message) => message.parts)
      .filter((part) => part.kind === "text")
      .map((part) => part.text ?? "")
      .at(-1) ?? "";

    return {
      state: "completed" as const,
      messages: [
        {
          role: "agent" as const,
          taskId: request.taskId,
          messageId: randomUUID(),
          parts: [{ kind: "text" as const, text: `echo: ${latestText}` }]
        }
      ]
    };
  }
}

const runtime = new EchoRuntimeAdapter();
const tasks = new Map<string, A2ATask>();

function json(res: ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload, null, 2));
}

async function readJson<T>(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<T | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > maxBytes) return null;
    chunks.push(buffer);
  }
  if (chunks.length === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
  } catch {
    return null;
  }
}

async function agentCard(): Promise<AgentCard> {
  return {
    protocolVersion: "1.0.0",
    name: process.env.LAN_A2A_AGENT_NAME ?? "LAN A2A Gateway",
    description: "Local-network A2A gateway for heterogeneous agent runtimes.",
    url: PUBLIC_URL,
    version: "0.1.0",
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: true
    },
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/plain", "application/json"],
    skills: await runtime.describe(),
    securitySchemes: {
      bearer: { type: "http", scheme: "bearer" }
    },
    security: [{ bearer: [] }]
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

async function handleSend(req: IncomingMessage, res: ServerResponse) {
  const body = await readJson(req);
  const message = normalizeMessage(body);
  if (!message) {
    json(res, 400, { error: { code: "invalid_request", message: "Expected { message: string } or { message: A2AMessage }." } });
    return;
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
  tasks.set(taskId, task);

  try {
    const response = await runtime.invoke({ taskId, contextId: message.contextId, messages: task.messages });
    task.messages.push(...(response.messages ?? []));
    task.artifacts.push(...(response.artifacts ?? []));
    task.state = response.state ?? "completed";
    task.updatedAt = new Date().toISOString();
    json(res, 200, { task });
  } catch (error) {
    task.state = "failed";
    task.error = { code: "runtime_error", message: error instanceof Error ? error.message : String(error) };
    task.updatedAt = new Date().toISOString();
    json(res, 500, { task });
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", PUBLIC_URL);

  if (req.method === "GET" && url.pathname === "/.well-known/agent-card.json") {
    json(res, 200, await agentCard());
    return;
  }

  if (req.method === "POST" && (url.pathname === "/message:send" || url.pathname === "/a2a/message:send")) {
    await handleSend(req, res);
    return;
  }

  if (req.method === "GET" && url.pathname.startsWith("/tasks/")) {
    const taskId = decodeURIComponent(url.pathname.slice("/tasks/".length));
    const task = tasks.get(taskId);
    json(res, task ? 200 : 404, task ? { task } : { error: { code: "not_found", message: `Task not found: ${taskId}` } });
    return;
  }

  json(res, 404, { error: { code: "not_found", message: "Unknown route" } });
});

server.listen(PORT, HOST, () => {
  console.log(`LAN A2A Gateway listening on http://${HOST}:${PORT}`);
});
