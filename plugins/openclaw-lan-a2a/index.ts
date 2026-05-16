// @ts-nocheck
import type { OpenClawPluginApi } from "openclaw/plugin-sdk";

type PluginConfig = Record<string, unknown> & {
  plugins?: {
    entries?: {
      "lan-a2a"?: {
        config?: {
          enabled?: boolean;
          gatewayUrl?: string;
          token?: string;
          tokenEnv?: string;
        };
      };
    };
  };
};

class GatewayClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token?: string
  ) {}

  async listAgents() {
    return this.request("/peers", { method: "GET" });
  }

  async sendTask(message: string | Record<string, unknown>) {
    return this.request("/message:send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message })
    });
  }

  async getTask(taskId: string) {
    return this.request(`/tasks/${encodeURIComponent(taskId)}`, { method: "GET" });
  }

  async cancelTask(taskId: string) {
    return this.request(`/tasks/${encodeURIComponent(taskId)}/cancel`, { method: "POST" });
  }

  private async request(path: string, init: RequestInit) {
    const response = await fetch(`${this.baseUrl.replace(/\/+$/, "")}${path}`, {
      ...init,
      headers: {
        ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        ...(init.headers as Record<string, string> | undefined)
      }
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : null;
    if (!response.ok) {
      return { ok: false, status: response.status, error: data?.error ?? data ?? text };
    }
    return { ok: true, ...data };
  }
}

function toolResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2)
      }
    ]
  };
}

function registerTool(api: OpenClawPluginApi, name: string, description: string, parameters: unknown, execute: (params: unknown) => Promise<unknown>) {
  api.registerTool({
    name,
    description,
    parameters,
    async execute(_toolCallId, params) {
      return toolResult(await execute(params));
    }
  });
}

const emptyParams = {
  type: "object",
  properties: {},
  additionalProperties: false
};

const sendParams = {
  type: "object",
  properties: {
    message: { type: "string", description: "Task message to send to the configured LAN A2A Gateway runtime" }
  },
  required: ["message"],
  additionalProperties: false
};

const taskParams = {
  type: "object",
  properties: {
    taskId: { type: "string", description: "A2A task id" }
  },
  required: ["taskId"],
  additionalProperties: false
};

export default {
  id: "lan-a2a",
  name: "LAN A2A Gateway",
  description: "OpenClaw tools for calling the LAN A2A Gateway",

  register(api: OpenClawPluginApi) {
    const config = (api.config as PluginConfig)?.plugins?.entries?.["lan-a2a"]?.config ?? {};
    if (config.enabled === false) {
      api.logger.info("LAN A2A: Plugin disabled");
      return;
    }

    const gatewayUrl = config.gatewayUrl ?? "http://127.0.0.1:19789";
    const token = config.token ?? (config.tokenEnv ? process.env[config.tokenEnv] : process.env.LAN_A2A_TOKEN);
    const client = new GatewayClient(gatewayUrl, token);

    registerTool(api, "a2a_list_agents", "List agents known by the LAN A2A Gateway peer registry", emptyParams, async () => {
      return client.listAgents();
    });

    registerTool(api, "a2a_send_task", "Send a task message through the LAN A2A Gateway", sendParams, async (params) => {
      const { message } = params as { message: string };
      return client.sendTask(message);
    });

    registerTool(api, "a2a_get_task", "Get a task from the LAN A2A Gateway", taskParams, async (params) => {
      const { taskId } = params as { taskId: string };
      return client.getTask(taskId);
    });

    registerTool(api, "a2a_cancel_task", "Cancel a task through the LAN A2A Gateway", taskParams, async (params) => {
      const { taskId } = params as { taskId: string };
      return client.cancelTask(taskId);
    });

    registerTool(api, "a2a_list_peers", "Compatibility alias for a2a_list_agents", emptyParams, async () => {
      return client.listAgents();
    });

    registerTool(api, "a2a_send_message", "Compatibility alias for a2a_send_task", sendParams, async (params) => {
      const { message } = params as { message: string };
      return client.sendTask(message);
    });

    api.logger.info(`LAN A2A: Registered gateway tools for ${gatewayUrl}`);
  }
};
