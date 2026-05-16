# 实现计划

## Phase 0: Project Bootstrap

状态：已初始化。

内容：

- TypeScript 项目骨架。
- A2A 基础类型。
- 最小 HTTP gateway。
- Echo runtime smoke test。
- 初步设计文档。

## Phase 1: Harden Current Gateway Skeleton

目标：让最小 gateway 达到可继续扩展的工程质量。

任务：

- 增加配置文件加载：`lan-a2a.config.json`。
- 增加 token auth。
- 增加 per-peer scope guard。
- 增加 request timeout / size limit / structured error。
- 增加 audit log。
- 增加基础单元测试。

## Phase 2: OpenClawAdapter

目标：把当前 OpenClaw A2A 插件能力迁移到标准 adapter。

任务：

- 支持调用 OpenClaw `/v1/chat/completions`。
- 支持读取 OpenClaw peer card。
- 支持把 OpenClaw response 转换成 A2A Message / Artifact。
- 支持 legacy `/a2a/files` 兼容。
- 为现有 `~/.openclaw/extensions/a2a` 插件提供兼容调用路径。

## Phase 3: CLI Runtime Sidecar

目标：支持 Codex CLI 和 Claude Code。

任务：

- 实现 `ProcessSessionManager`。
- 支持 cwd/workspace allowlist。
- 支持 stdin/stdout/stderr 捕获。
- 支持 task cancel。
- 支持 session TTL。
- 支持 artifact extraction。
- 实现 `CodexCliAdapter`。
- 实现 `ClaudeCodeAdapter`。

## Phase 4: HermesAdapter

目标：接入 Hermes Agent。

任务：

- 明确 Hermes 是 HTTP API 还是 CLI 接入。
- 如果是 HTTP，做 `HermesHttpAdapter`。
- 如果是 CLI，复用 Phase 3 的 sidecar。
- 映射 Hermes capability 到 Agent Card skills。

## Phase 5: LAN Discovery

目标：减少手工配置 peer 的成本。

任务：

- mDNS announce：`_a2a._tcp.local`。
- mDNS browse。
- peer registry 本地缓存。
- health check。
- card refresh。

## Phase 6: Streaming and Long Tasks

目标：支持长任务和持续输出。

任务：

- `message:stream` SSE。
- Task status update event。
- Artifact update event。
- `tasks/:id/cancel`。
- `tasks/:id/subscribe`。

## Phase 7: OpenClaw Plugin Integration

目标：让 OpenClaw 继续以工具形式调用这个 gateway。

任务：

- 改造或新增 OpenClaw plugin。
- 工具调用从旧 `/v1/chat/completions` helper 改成标准 A2A gateway client。
- 提供 `a2a_list_agents`、`a2a_send_task`、`a2a_get_task`、`a2a_cancel_task`。
- 保留旧工具名作兼容层。

## 初步优先级

建议先做：

1. Phase 1：安全和配置。
2. Phase 2：OpenClawAdapter，复用当前已跑通能力。
3. Phase 3：Codex CLI adapter，验证跨工具互通。
4. Phase 7：回接 OpenClaw 插件。
