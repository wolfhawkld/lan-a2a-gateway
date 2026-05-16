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

状态：已完成。

目标：让最小 gateway 达到可继续扩展的工程质量。

任务：

- 增加配置文件加载：`lan-a2a.config.json`。已完成。
- 增加 token auth。已完成。
- 增加 per-peer scope guard。已完成。
- 增加 request timeout / size limit / structured error。已完成。
- 增加 audit log。已完成。
- 增加基础单元测试。已完成。

## Phase 2: OpenClawAdapter

状态：主体完成。已完成 OpenClaw `/v1/chat/completions` adapter、runtime factory、peer Agent Card 读取、Agent Card skill 暴露、legacy `/a2a/files` 客户端兼容、gateway `/a2a/files` 代理路由和请求/响应映射测试；OpenClaw plugin 工具调用迁移留到 Phase 7。

目标：把当前 OpenClaw A2A 插件能力迁移到标准 adapter。

任务：

- 支持调用 OpenClaw `/v1/chat/completions`。已完成。
- 支持读取 OpenClaw peer card。已完成。
- 支持把 OpenClaw response 转换成 A2A Message / Artifact。已完成 Message 映射；Artifact 待补。
- 支持 legacy `/a2a/files` 兼容。已完成客户端兼容和 gateway 代理路由。
- 为现有 `~/.openclaw/extensions/a2a` 插件提供兼容调用路径。已完成 HTTP 兼容路径；工具迁移留到 Phase 7。

## Phase 3: CLI Runtime Sidecar

状态：已完成。

目标：支持 Codex CLI 和 Claude Code。

任务：

- 实现 `ProcessSessionManager`。已完成。
- 支持 cwd/workspace allowlist。已完成。
- 支持 stdin/stdout/stderr 捕获。已完成。
- 支持 task cancel。已完成基础 SIGTERM 和 `POST /tasks/:id/cancel`。
- 支持 session TTL。已完成。
- 支持 artifact extraction。已完成 process output、JSON、patch/diff、文件路径线索。
- 实现 `CodexCliAdapter`。已完成骨架。
- 实现 `ClaudeCodeAdapter`。已完成骨架。

## Phase 4: HermesAdapter

状态：已完成。已实现 Hermes HTTP/CLI 双模式 adapter：HTTP 模式支持 Agent Card 读取、标准 A2A `/message:send` 请求、`/tasks/:id/cancel` 取消和多种响应归一化；CLI 模式复用 Phase 3 sidecar。

目标：接入 Hermes Agent。

任务：

- 明确 Hermes 是 HTTP API 还是 CLI 接入。已通过双模式 adapter 支持两种形态。
- 如果是 HTTP，做 `HermesHttpAdapter`。已完成。
- 如果是 CLI，复用 Phase 3 的 sidecar。已完成。
- 映射 Hermes capability 到 Agent Card skills。已完成 Agent Card skills 读取，失败时回落到本地 Hermes skill。

## Phase 5: LAN Discovery

状态：已完成。已实现 peer registry、静态 peer + multicast discovery peer 统一缓存、局域网 `_a2a._tcp.local` beacon announce/browse、health check、Agent Card refresh 和 `GET /peers`。

目标：减少手工配置 peer 的成本。

任务：

- mDNS announce：`_a2a._tcp.local`。已完成轻量 multicast beacon。
- mDNS browse。已完成轻量 multicast beacon 监听。
- peer registry 本地缓存。已完成。
- health check。已完成。
- card refresh。已完成。

## Phase 6: Streaming and Long Tasks

状态：已完成。已实现 `message:stream` SSE、task/message/artifact/error events、`tasks/:id/subscribe`、cancel 事件广播，并将 Agent Card streaming capability 标记为 true。

目标：支持长任务和持续输出。

任务：

- `message:stream` SSE。已完成。
- Task status update event。已完成。
- Artifact update event。已完成。
- `tasks/:id/cancel`。已完成。
- `tasks/:id/subscribe`。已完成。

## Phase 7: OpenClaw Plugin Integration

状态：已完成。已新增标准 A2A gateway client、OpenClaw plugin、标准工具名和旧工具名兼容层。

目标：让 OpenClaw 继续以工具形式调用这个 gateway。

任务：

- 改造或新增 OpenClaw plugin。已完成，见 `plugins/openclaw-lan-a2a`。
- 工具调用从旧 `/v1/chat/completions` helper 改成标准 A2A gateway client。已完成。
- 提供 `a2a_list_agents`、`a2a_send_task`、`a2a_get_task`、`a2a_cancel_task`。已完成。
- 保留旧工具名作兼容层。已完成 `a2a_list_peers`、`a2a_send_message`。

## 初步优先级

建议先做：

1. Phase 1：安全和配置。
2. Phase 2：OpenClawAdapter，复用当前已跑通能力。
3. Phase 3：Codex CLI adapter，验证跨工具互通。
4. Phase 7：回接 OpenClaw 插件。
