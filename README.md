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
- `src/config.ts`：加载 `lan-a2a.config.json` / `LAN_A2A_CONFIG`，并支持 env 覆盖 host、port、public URL。
- `src/auth.ts`：Bearer token 鉴权和 per-peer scope guard。
- `src/audit.ts`：JSONL audit log。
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

Cancel task：

```bash
curl -X POST http://localhost:19789/tasks/<task-id>/cancel
```

Stream task：

```bash
curl -N -X POST http://localhost:19789/message:stream \
  -H 'content-type: application/json' \
  -d '{"message":"hello from peer agent"}'
```

Subscribe task：

```bash
curl -N http://localhost:19789/tasks/<task-id>/subscribe
```

SSE event names:

```text
task.status
task.message
task.artifact
task.error
done
```

List discovered peers：

```bash
curl http://localhost:19789/peers
```

启用配置和 token：

```bash
cp examples/lan-a2a.config.example.json lan-a2a.config.json
export LAN_A2A_TOKEN='replace-with-local-token'
npm run dev
```

带 token 调用：

```bash
curl -X POST http://localhost:19789/message:send \
  -H 'authorization: Bearer replace-with-local-token' \
  -H 'content-type: application/json' \
  -d '{"message":"hello from peer agent"}'
```

接入 OpenClaw runtime 时，在 `lan-a2a.config.json` 里配置第一个 runtime：

```json
{
  "runtimes": [
    {
      "id": "openclaw-main",
      "kind": "openclaw",
      "baseUrl": "http://127.0.0.1:18789",
      "model": "openclaw:main",
      "tokenEnv": "OPENCLAW_GATEWAY_TOKEN"
    }
  ]
}
```

Gateway 会把 `POST /message:send` 的 A2A message 转换成 OpenAI-compatible `POST /v1/chat/completions` 请求。

`OpenClawAdapter` 还会：

- 优先读取 peer 的 `/.well-known/agent-card.json`，把对方 skills 暴露到本 gateway 的 Agent Card。
- 兼容旧 OpenClaw A2A 插件的 `/a2a/files`，提供 list/read/write/delete 文件客户端能力。

当当前 runtime 是 `openclaw` 时，本 gateway 也会暴露旧插件兼容路由：

```text
GET    /a2a/files/:path
POST   /a2a/files/:path
DELETE /a2a/files/:path
```

这些请求会代理到配置的 OpenClaw runtime，并由 gateway 自己执行 `file.read` / `file.write` scope 检查和 audit log。

接入 Codex CLI runtime：

```json
{
  "runtimes": [
    {
      "id": "codex-local",
      "kind": "codex-cli",
      "command": "codex",
      "args": ["exec", "-"],
      "cwd": "/home/damon/.openclaw/workspace/lan-a2a-gateway",
      "timeoutMs": 120000,
      "sessionTtlMs": 300000,
      "killGraceMs": 5000,
      "maxConcurrentSessions": 2,
      "workspaceAllowlist": ["/home/damon/.openclaw/workspace"]
    }
  ]
}
```

CLI runtime 会把最新用户文本写入进程 stdin，捕获 stdout/stderr，返回 A2A message，并把进程元数据作为 artifact。`metadata.cwd` 可覆盖工作目录，但必须落在 `workspaceAllowlist` 内。

CLI sidecar 还支持：

- `sessionTtlMs`：会话最长存活时间。
- `killGraceMs`：`SIGTERM` 后升级 `SIGKILL` 的等待时间。
- `maxConcurrentSessions`：并发 CLI task 上限。
- artifact extraction：自动提取 JSON 输出、patch/diff 和文件路径线索。

接入 Claude Code runtime：

```json
{
  "runtimes": [
    {
      "id": "claude-local",
      "kind": "claude-code",
      "command": "claude",
      "args": ["-p"],
      "cwd": "/home/damon/.openclaw/workspace/lan-a2a-gateway",
      "timeoutMs": 120000,
      "sessionTtlMs": 300000,
      "killGraceMs": 5000,
      "maxConcurrentSessions": 2,
      "workspaceAllowlist": ["/home/damon/.openclaw/workspace"]
    }
  ]
}
```

默认使用 Claude Code print mode：`claude -p`，并通过 stdin 传入任务文本。

接入 Hermes runtime。HTTP 模式：

```json
{
  "runtimes": [
    {
      "id": "hermes-http",
      "kind": "hermes",
      "baseUrl": "http://127.0.0.1:19890",
      "messagePath": "/message:send",
      "cancelPath": "/tasks/:id/cancel",
      "agentCardPath": "/.well-known/agent-card.json",
      "tokenEnv": "HERMES_GATEWAY_TOKEN"
    }
  ]
}
```

CLI 模式：

```json
{
  "runtimes": [
    {
      "id": "hermes-cli",
      "kind": "hermes",
      "command": "hermes",
      "args": ["run", "-"],
      "cwd": "/home/damon/.openclaw/workspace/lan-a2a-gateway",
      "workspaceAllowlist": ["/home/damon/.openclaw/workspace"]
    }
  ]
}
```

Hermes HTTP adapter 默认使用标准 A2A `POST /message:send` 请求形状，同时兼容 `{ task }`、`{ message: string }` 和 OpenAI-style `choices` 响应。

启用 LAN discovery：

```json
{
  "discovery": {
    "enabled": true,
    "serviceName": "_a2a._tcp.local",
    "multicastAddress": "224.0.0.251",
    "port": 5353,
    "announceIntervalMs": 30000,
    "healthCheckIntervalMs": 60000,
    "peerTtlMs": 300000
  }
}
```

Discovery 会在局域网 multicast 地址上广播当前 gateway 的 id/name/url，接收同一 `serviceName` 的 peer beacon，写入本地 peer registry，并定期刷新 peer 的 `/.well-known/agent-card.json`。静态 `peers[]` 和 discovery peer 会统一出现在 `GET /peers`。

启用 task 持久化：

```json
{
  "taskStore": {
    "mode": "jsonl",
    "path": "lan-a2a.tasks.jsonl"
  }
}
```

默认 `mode` 是 `memory`。`jsonl` 模式会把每次 task 状态更新追加写入 JSONL 文件，启动时按 task id 恢复最后状态。

OpenClaw plugin：

```text
plugins/openclaw-lan-a2a
```

提供标准 gateway 工具：

```text
a2a_list_agents
a2a_send_task
a2a_get_task
a2a_cancel_task
```

并保留兼容工具名：

```text
a2a_list_peers
a2a_send_message
```

## 设计原则

- A2A Core 不绑定任何具体 agent 工具。
- 每种 agent 工具通过 adapter 接入。
- CLI 型工具必须由 sidecar 管理 session、stdin/stdout、工作目录、超时和审批策略。
- 文件传输优先建模为 A2A `FilePart` / `Artifact`，当前 `/a2a/files` 只作为 legacy compatibility。
- 默认局域网可信但不裸奔：token、scope、rate limit、audit log 应作为基础能力。
