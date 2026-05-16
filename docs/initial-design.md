# LAN A2A 初步设计

## 当前 OpenClaw A2A 插件评估

当前插件位于：

```text
/home/damon/.openclaw/extensions/a2a
```

它实现了一个轻量 LAN peer-to-peer 通信插件：

- `a2a_send_message` 调用 peer 的 `/v1/chat/completions`。
- `a2a_list_files`、`a2a_read_file`、`a2a_write_file` 调用 peer 的 `/a2a/files`。
- `a2a_info` 返回本机配置和 peer 列表。

这说明 OpenClaw 局域网互访链路已经跑通，但它更像是“OpenClaw-to-OpenClaw HTTP helper”，还不是标准化的异构 A2A 网关。

主要缺口：

1. 缺少 Agent Card。
2. 缺少标准 Task 生命周期。
3. 缺少 Message Part / Artifact 抽象。
4. 缺少 runtime adapter 层。
5. 缺少 discovery/registry。
6. 缺少 streaming/SSE。
7. 缺少细粒度 scope 授权。
8. 缺少 CLI agent 的 session 管理。

## 目标架构

```text
┌─────────────────────────────────────────────────────────┐
│                    LAN / Tailnet                         │
└─────────────────────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────┐
│                  LAN A2A Gateway                         │
│                                                         │
│  HTTP / JSON-RPC / SSE                                  │
│  - /.well-known/agent-card.json                         │
│  - /message:send                                        │
│  - /message:stream                                      │
│  - /tasks/:id                                           │
│  - /tasks/:id/cancel                                    │
│                                                         │
│  Core                                                   │
│  - Agent Card Builder                                   │
│  - Task Store                                           │
│  - Message Normalizer                                   │
│  - Artifact Store                                       │
│  - Auth / Scope Guard                                   │
│  - Audit Log                                            │
│                                                         │
│  Runtime Adapters                                       │
│  - OpenClawAdapter                                      │
│  - CodexCliAdapter                                      │
│  - ClaudeCodeAdapter                                    │
│  - HermesAdapter                                        │
│  - OpenAICompatibleAdapter                              │
└─────────────────────────────────────────────────────────┘
```

## Runtime Adapter 接口

每个 agent 工具只需要实现统一接口：

```ts
interface AgentRuntimeAdapter {
  kind: AgentRuntimeKind;
  id: string;
  describe(): Promise<AgentSkill[]>;
  invoke(request: RuntimeRequest): Promise<RuntimeResponse>;
  cancel?(taskId: string): Promise<void>;
}
```

这样 A2A Core 不需要关心后端到底是 OpenClaw、Hermes、Claude Code 还是 Codex CLI。

## Adapter 设计

### OpenClawAdapter

短期复用 OpenClaw Gateway 的 `/v1/chat/completions`。

后续可升级为更深层的 OpenClaw session/RPC 集成，以获得更好的上下文保持、工具调用和权限控制。

### CodexCliAdapter

Codex CLI 通常不是 HTTP server，所以需要 sidecar adapter：

```text
A2A Gateway -> CodexCliAdapter -> PTY / process manager -> codex CLI
```

关键点：

- 每个 A2A task 映射到一个 CLI session 或工作目录。
- stdout/stderr 流转为 TaskStatusUpdate / Artifact。
- 文件变更要进入 artifact 或审计日志。
- 写文件、执行命令、网络访问按 policy 审批。

### ClaudeCodeAdapter

Claude Code 与 Codex CLI 类似，也需要 CLI sidecar：

- session 管理
- PTY/stdin/stdout 封装
- cwd/workspace 隔离
- 取消任务时终止进程或发送 interrupt
- 把最终回答和变更摘要转成 A2A Artifact

### HermesAdapter

如果 Hermes Agent 有 HTTP API，则实现为 HTTP adapter。

如果只有 CLI，则与 Codex/Claude 类似，使用 sidecar adapter。

### OpenAICompatibleAdapter

用于兼容任意 `/v1/chat/completions` 风格服务。

这可以覆盖 OpenClaw、LiteLLM、本地模型服务、部分 agent wrapper。

## 文件与 Artifact

当前 OpenClaw 插件的 `/a2a/files` 可以保留为 legacy compatibility，但通用协议层应优先使用：

- `FilePart`：作为消息输入的一部分。
- `Artifact`：作为任务输出的一部分。
- URI 或 base64 bytes：根据文件大小和安全策略选择。

## 安全模型

局域网环境不能默认完全可信。建议基础安全能力包括：

- Bearer token 或 mTLS。
- per-peer scope：`message.send`、`message.stream`、`task.read`、`task.cancel`、`artifact.read`、`file.read`、`file.write`、`workspace.exec`、`operator.write`。
- request body size limit。
- fetch/process timeout。
- rate limit。
- audit log。
- workspace allowlist。
- path traversal 防护。

当前 OpenClaw 插件里的 `scopes` 配置应该升级为真实授权检查，而不是只保存在配置中。

## Discovery

分三阶段：

1. 静态 peers：先复用当前配置方式。
2. mDNS：广播 `_a2a._tcp.local`，自动发现局域网 agent。
3. Registry：维护 peer card、health、capabilities、auth profile、last seen。

## 与标准 A2A 的关系

本项目采用标准 A2A 的核心范式：

- Agent Card 做能力声明。
- Message / Part 表达输入输出。
- Task 表达有状态工作单元。
- Artifact 表达产物。
- Streaming / push notification 用于长任务。

短期实现会保持轻量，先完成 LAN 内实用互通；长期再补 JSON-RPC、SSE、push notification 和更严格 schema。
