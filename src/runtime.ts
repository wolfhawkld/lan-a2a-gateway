import type { ResolvedConfig } from "./config.js";
import { ClaudeCodeAdapter } from "./adapters/claude-code.js";
import { CodexCliAdapter } from "./adapters/codex-cli.js";
import { EchoRuntimeAdapter } from "./adapters/echo.js";
import { HermesAdapter } from "./adapters/hermes.js";
import { OpenClawAdapter } from "./adapters/openclaw.js";
import type { AgentRuntimeAdapter } from "./types.js";

export function createRuntime(config: ResolvedConfig, env = process.env): AgentRuntimeAdapter {
  const runtimeConfig = config.runtimes[0];
  if (!runtimeConfig) return new EchoRuntimeAdapter();

  switch (runtimeConfig.kind) {
    case "openclaw":
      return OpenClawAdapter.fromConfig(runtimeConfig, env);
    case "codex-cli":
      return CodexCliAdapter.fromConfig(runtimeConfig);
    case "claude-code":
      return ClaudeCodeAdapter.fromConfig(runtimeConfig);
    case "hermes":
      return HermesAdapter.fromConfig(runtimeConfig, env);
    case "custom":
      if (runtimeConfig.id === "echo") return new EchoRuntimeAdapter();
      throw new Error(`Unsupported custom runtime: ${runtimeConfig.id}`);
    case "openai-compatible":
      throw new Error(`Runtime kind is not implemented yet: ${runtimeConfig.kind}`);
    default:
      return assertNever(runtimeConfig.kind);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unsupported runtime kind: ${value}`);
}
