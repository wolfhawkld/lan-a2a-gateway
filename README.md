# LAN A2A Gateway

局域网 A2A Gateway 项目，用于把 OpenClaw、Hermes Agent、Claude Code、Codex CLI 等不同 agent 工具接入同一套局域网 Agent-to-Agent 通信协议。

## 背景

现有 `~/.openclaw/extensions/a2a` 插件已经能完成 OpenClaw 到 OpenClaw 的轻量互访：

- 通过 `/v1/chat/completions` 给 peer agent 发消息。
- 通过 `/a2a/files` 做自定义文件共享。
- 通过 OpenClaw tools 暴露 `a2a_send_message`、`a2a_list_files`、`a2a_write_file` 等能力。

但它还不是面向异构 agent 工具的通用 A2A 网关。主要限制是：

- 消息调用硬绑定 OpenClaw 的 OpenAI-compatible chat completion API。
- 缺少标准 Agent Card 能力发现。
- 缺少 Task 生命周期、Artifact、Message Part、streaming、push notification 等标准 A2A 抽象。
- 缺少 OpenClaw、Codex CLI、Claude Code、Hermes 等不同 runtime 的 adapter 分层。
- 权限 scope 已在配置里出现雏形，但插件代码没有真正执行细粒度授权。

## 项目目标

把当前局域网 A2A 从“OpenClaw 插件互调”升级为：

```text
Peer Agent / A2A Client
        |
        v
LAN A2A Gateway
        |
        +-- OpenClawAdapter
        +-- CodexCliAdapter
        +-- ClaudeCodeAdapter
        +-- HermesAdapter
        +-- OpenAICompatibleAdapter
```

核心目标：

1. 提供标准 Agent Card：`GET /.well-known/agent-card.json`。
2. 提供标准消息入口：`POST /message:send`，后续扩展 JSON-RPC 和 SSE streaming。
3. 提供 Task 管理：`GET /tasks/:id`，后续扩展 list/cancel/subscribe。
4. 把不同 agent 工具封装成 `AgentRuntimeAdapter`。
5. 保留局域网使用便利性，同时补足 token、scope、审计、超时、文件安全等工程 guardrails。

## 当前初始化内容

当前项目先提供一个最小可运行骨架：

- `src/types.ts`：A2A Agent Card、Message、Part、Task、Artifact、Runtime Adapter 类型。
- `src/index.ts`：最小 HTTP server，支持 Agent Card、`message:send` 和 `tasks/:id`。
- 默认 runtime 是 `EchoRuntimeAdapter`，用于 smoke test，后续替换为真实 OpenClaw/Codex/Claude/Hermes adapter。
- `docs/initial-design.md`：初步架构设计。
- `docs/implementation-plan.md`：分阶段实现计划。

## 快速启动

```bash
npm install
npm run dev
```

Smoke test：

```bash
curl http://localhost:19789/.well-known/agent-card.json
curl -X POST http://localhost:19789/message:send \
  -H 'content-type: application/json' \
  -d '{"message":"hello from peer agent"}'
```

## 设计原则

- A2A Core 不绑定任何具体 agent 工具。
- 每种 agent 工具通过 adapter 接入。
- CLI 型工具必须由 sidecar 管理 session、stdin/stdout、工作目录、超时和审批策略。
- 文件传输优先建模为 A2A `FilePart` / `Artifact`，当前 `/a2a/files` 只作为 legacy compatibility。
- 默认局域网可信但不裸奔：token、scope、rate limit、audit log 应作为基础能力。
