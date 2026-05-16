import { randomUUID } from "node:crypto";
import type { AgentRuntimeAdapter, A2AMessage, RuntimeRequest, RuntimeResponse } from "../types.js";

export class EchoRuntimeAdapter implements AgentRuntimeAdapter {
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

  async invoke(request: RuntimeRequest): Promise<RuntimeResponse> {
    const latestText = latestTextPart(request.messages);

    return {
      state: "completed",
      messages: [
        {
          role: "agent",
          taskId: request.taskId,
          messageId: randomUUID(),
          parts: [{ kind: "text", text: `echo: ${latestText}` }]
        }
      ]
    };
  }
}

function latestTextPart(messages: A2AMessage[]): string {
  return (
    messages
      .flatMap((message) => message.parts)
      .filter((part) => part.kind === "text")
      .map((part) => part.text ?? "")
      .at(-1) ?? ""
  );
}
