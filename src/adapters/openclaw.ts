import { randomUUID } from "node:crypto";
import type { RawRuntimeConfig } from "../config.js";
import type {
  AgentCard,
  AgentRuntimeAdapter,
  AgentSkill,
  A2AMessage,
  A2APart,
  RuntimeRequest,
  RuntimeResponse
} from "../types.js";

export interface OpenClawAdapterOptions {
  id: string;
  baseUrl: string;
  token?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

export interface LegacyFileList {
  ok: true;
  path: string;
  files: Array<{
    name: string;
    type: "file" | "directory";
  }>;
}

export interface LegacyFileRead {
  ok: true;
  path: string;
  part: A2APart;
  size: number;
}

export interface LegacyFileWrite {
  ok: true;
  path: string;
  size?: number;
}

export class OpenClawAdapter implements AgentRuntimeAdapter {
  kind = "openclaw" as const;
  id: string;
  private readonly baseUrl: string;
  private readonly token?: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: OpenClawAdapterOptions) {
    this.id = options.id;
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
    this.model = options.model ?? "openclaw:main";
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  static fromConfig(config: RawRuntimeConfig, env = process.env): OpenClawAdapter {
    if (!config.baseUrl) {
      throw new Error(`OpenClaw runtime ${config.id} requires baseUrl.`);
    }

    return new OpenClawAdapter({
      id: config.id,
      baseUrl: config.baseUrl,
      token: config.tokenEnv ? env[config.tokenEnv] : undefined,
      model: config.model,
      timeoutMs: config.timeoutMs
    });
  }

  async describe(): Promise<AgentSkill[]> {
    const card = await this.fetchAgentCard().catch(() => null);
    if (card?.skills?.length) {
      return card.skills.map((skill) => ({
        ...skill,
        id: `${this.id}:${skill.id}`,
        tags: [...(skill.tags ?? []), "openclaw-peer"]
      }));
    }

    return [
      {
        id: `${this.id}:chat`,
        name: "OpenClaw chat",
        description: "Send a task message to an OpenClaw gateway through its OpenAI-compatible chat completions endpoint.",
        tags: ["openclaw", "chat-completions"],
        inputModes: ["text/plain", "application/json"],
        outputModes: ["text/plain"]
      },
      {
        id: `${this.id}:legacy-files`,
        name: "OpenClaw legacy file share",
        description: "Read and write files through the legacy OpenClaw /a2a/files endpoint.",
        tags: ["openclaw", "legacy-files"],
        inputModes: ["application/json"],
        outputModes: ["application/json", "application/octet-stream"]
      }
    ];
  }

  async fetchAgentCard(): Promise<AgentCard> {
    return this.requestJson<AgentCard>("/.well-known/agent-card.json", { method: "GET" });
  }

  async invoke(request: RuntimeRequest): Promise<RuntimeResponse> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(`${this.baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify({
          model: this.model,
          messages: toChatMessages(request.messages),
          stream: false
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        throw new Error(`OpenClaw HTTP ${response.status}: ${await response.text()}`);
      }

      const data = (await response.json()) as ChatCompletionResponse;
      const content = data.choices?.[0]?.message?.content ?? "";

      return {
        state: "completed",
        messages: [
          {
            role: "agent",
            taskId: request.taskId,
            contextId: request.contextId,
            messageId: randomUUID(),
            parts: [{ kind: "text", text: content }]
          }
        ]
      };
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(`OpenClaw request timed out after ${this.timeoutMs}ms.`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      "content-type": "application/json"
    };

    if (this.token) {
      headers.authorization = `Bearer ${this.token}`;
    }

    return headers;
  }

  async listFiles(path = ""): Promise<LegacyFileList> {
    const data = await this.requestJson<LegacyFileList>(legacyFilePath(path), { method: "GET" });
    if (!data.ok || !Array.isArray(data.files)) {
      throw new Error("OpenClaw legacy file list response is invalid.");
    }
    return data;
  }

  async readFile(path: string): Promise<LegacyFileRead> {
    const response = await this.request(legacyFilePath(path), { method: "GET" });
    const bytes = Buffer.from(await response.arrayBuffer());
    const mimeType = response.headers.get("content-type") ?? "application/octet-stream";
    return {
      ok: true,
      path,
      size: bytes.byteLength,
      part: {
        kind: "file",
        file: {
          name: path.split("/").filter(Boolean).at(-1) ?? path,
          mimeType,
          bytesBase64: bytes.toString("base64")
        }
      }
    };
  }

  async writeFile(path: string, content: string, encoding: "utf8" | "base64" = "utf8"): Promise<LegacyFileWrite> {
    return this.requestJson<LegacyFileWrite>(legacyFilePath(path), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content, encoding })
    });
  }

  async deleteFile(path: string): Promise<LegacyFileWrite> {
    return this.requestJson<LegacyFileWrite>(legacyFilePath(path), { method: "DELETE" });
  }

  private async requestJson<T>(path: string, init: RequestInit): Promise<T> {
    const response = await this.request(path, init);
    return (await response.json()) as T;
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: mergeHeaders(this.headers(), init.headers),
        signal: controller.signal
      });

      if (!response.ok) {
        throw new Error(`OpenClaw HTTP ${response.status}: ${await response.text()}`);
      }

      return response;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(`OpenClaw request timed out after ${this.timeoutMs}ms.`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }
}

function toChatMessages(messages: A2AMessage[]): ChatMessage[] {
  return messages.map((message) => ({
    role: message.role === "agent" ? "assistant" : "user",
    content: message.parts.map(partToText).filter(Boolean).join("\n\n")
  }));
}

function partToText(part: A2APart): string {
  if (part.kind === "text") return part.text ?? "";
  if (part.kind === "data") return JSON.stringify(part.data);
  if (part.kind === "file") {
    if (part.file?.uri) return `[file: ${part.file.uri}]`;
    if (part.file?.name) return `[file: ${part.file.name}]`;
  }
  return "";
}

function legacyFilePath(path: string): string {
  const suffix = path
    .split("/")
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join("/");
  return suffix ? `/a2a/files/${suffix}` : "/a2a/files";
}

function mergeHeaders(base: Record<string, string>, overrides: HeadersInit | undefined): Record<string, string> {
  if (!overrides) return base;
  if (overrides instanceof Headers) {
    return { ...base, ...Object.fromEntries(overrides.entries()) };
  }
  if (Array.isArray(overrides)) {
    return { ...base, ...Object.fromEntries(overrides) };
  }
  return { ...base, ...overrides };
}
