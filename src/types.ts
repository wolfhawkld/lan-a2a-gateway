export type AgentRuntimeKind =
  | "openclaw"
  | "codex-cli"
  | "claude-code"
  | "hermes"
  | "openai-compatible"
  | "custom";

export interface AgentCard {
  protocolVersion: string;
  name: string;
  description?: string;
  url: string;
  provider?: {
    organization?: string;
    url?: string;
  };
  version?: string;
  capabilities: {
    streaming?: boolean;
    pushNotifications?: boolean;
    stateTransitionHistory?: boolean;
  };
  defaultInputModes?: string[];
  defaultOutputModes?: string[];
  skills: AgentSkill[];
  securitySchemes?: Record<string, unknown>;
  security?: Array<Record<string, string[]>>;
}

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  tags?: string[];
  examples?: string[];
  inputModes?: string[];
  outputModes?: string[];
}

export type TaskState =
  | "submitted"
  | "working"
  | "input-required"
  | "completed"
  | "canceled"
  | "failed"
  | "rejected";

export interface A2APart {
  kind: "text" | "file" | "data";
  text?: string;
  file?: {
    name?: string;
    mimeType?: string;
    bytesBase64?: string;
    uri?: string;
  };
  data?: unknown;
}

export interface A2AMessage {
  role: "user" | "agent";
  parts: A2APart[];
  messageId?: string;
  contextId?: string;
  taskId?: string;
}

export interface A2AArtifact {
  artifactId: string;
  name?: string;
  description?: string;
  parts: A2APart[];
}

export interface A2ATask {
  id: string;
  contextId?: string;
  state: TaskState;
  messages: A2AMessage[];
  artifacts: A2AArtifact[];
  createdAt: string;
  updatedAt: string;
  error?: {
    code: string;
    message: string;
  };
}

export interface RuntimeRequest {
  taskId: string;
  contextId?: string;
  messages: A2AMessage[];
  metadata?: Record<string, unknown>;
}

export interface RuntimeResponse {
  messages?: A2AMessage[];
  artifacts?: A2AArtifact[];
  state?: TaskState;
}

export interface AgentRuntimeAdapter {
  kind: AgentRuntimeKind;
  id: string;
  describe(): Promise<AgentSkill[]>;
  invoke(request: RuntimeRequest): Promise<RuntimeResponse>;
  cancel?(taskId: string): Promise<void>;
}
