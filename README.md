# EverOSxPlugins（xocean fork）

> **本仓库是 [EverMind-AI/Plugins](https://github.com/EverMind-AI/Plugins) 的 xocean fork。**
> 本 fork 地址：https://github.com/cnxocean/EverOSxPlugins
>
> 目前本 fork 改动了以下 **两个** 插件：
>
> | 插件目录 | 本 fork 包名 / 插件 id | 基于上游 | 主要改动 |
> |---|---|---|---|
> | [`openclaw/`](./openclaw) | `@xocean/openclaw-everos-memory` / `xocean-everos` | `@everos-ai/openclaw-plugin` 3.0.4 | 紧凑且有预算的记忆注入；每会话一次并在 compaction 后再注入；`memory_search` / `knowledge_search` 工具；共享分区 ID 可配置 |
> | [`dsh/`](./dsh) | `@xocean/dsh-everos-memory` / `xocean-everos` | `@everos-ai/dsh-plugin` 0.2.0 | 带日期纯文本注入；分段预算；compaction 感知 recall；`memory_search` / `knowledge_search` 工具 |
>
> 其他插件未改动，保持上游实现。两个 fork 包目前未发布到 npm，请按各自子目录 README 从本地 tarball / `npm-pack:` 安装。


Host and workflow integrations for
[EverOS](https://github.com/EverMind-AI/EverOS), the md-first memory framework.
They connect agents and applications to persistent, cross-session memory —
**one EverOS, many agents**: the same store serves every host, partitioned per
app.

## Plugins

| Plugin | Host | Install | Status |
|---|---|---|---|
| [`openclaw/`](./openclaw) | [OpenClaw](https://docs.openclaw.ai) | 🔧 xocean fork：`@xocean/openclaw-everos-memory`（本地 `npm-pack:`，未发布 npm） | ✅ 已本地安装验证 — 3.0.5-xocean.1 |
| [`claude-code/`](./claude-code) | [Claude Code](https://code.claude.com) | `claude plugin marketplace add EverMind-AI/Plugins` then `claude plugin install everos@everos --scope user` | 🧪 built — pre-release verification |
| [`codex/`](./codex) | [Codex](https://developers.openai.com/codex) | `codex plugin marketplace add EverMind-AI/Plugins` then `codex plugin add everos@everos` | 🧪 built — pre-release verification |
| [`hermes/`](./hermes) | [Hermes Agent](https://github.com/NousResearch/hermes-agent) | `hermes plugins install EverMind-AI/plugins/hermes` | 🧪 built — pre-release verification |
| [`dsh/`](./dsh) | [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness) | 🔧 xocean fork：`@xocean/dsh-everos-memory`（本地 tarball，未发布 npm） | ✅ 已本地安装验证 — 0.2.1-xocean.2 |
| [`dify/`](./dify) | [Dify](https://dify.ai) | Package with the Dify CLI, then upload the `.difypkg` in Dify | 🧪 built — Marketplace submission pending |
| [`dify_cloud/`](./dify_cloud) | [Dify](https://dify.ai) | Configure an EverOS Cloud API URL and API Key after installation | 🧪 built — Marketplace submission pending |
| [`codex-directory/`](./codex-directory) | [ChatGPT](https://chatgpt.com) and [Codex](https://developers.openai.com/codex) app directory | Connects to the hosted EverOS MCP server (`https://everos-mcp.evermind.ai/mcp`) with OAuth; no local server | 🧪 built — directory submission pending |
| [`antigravity/`](./antigravity) | [Antigravity](https://antigravity.google) | Connects to the hosted EverOS MCP server (`https://everos-mcp.evermind.ai/mcp`) with OAuth; no local server | 🧪 built — Plugin Marketplace submission pending |
| [`agent-plugin/`](./agent-plugin) | [VS Code](https://code.visualstudio.com) and [GitHub Copilot CLI](https://github.com/features/copilot/cli) ([Agent Plugins 1.0](https://agent-plugins.org)) | Connects to the hosted EverOS MCP server (`https://everos-mcp.evermind.ai/mcp`) with OAuth; no local server | 🧪 built — Awesome Copilot submission pending |

## Integration models

- **Agent hosts** such as Claude Code, Codex, OpenClaw, Hermes, and DSH automate the
  recall → capture → seal lifecycle and fail open when EverOS is unavailable.
- **Workflow platforms** such as Dify expose explicit search and add tools, so
  builders decide exactly where memory runs in a workflow.

Each integration's own README documents its lifecycle, setup, security model,
and troubleshooting.

## EverMind Ecosystem

EverMind connects memory research, production-ready products, and practical
integrations into one open-source ecosystem.

<table>
<tr>
<th colspan="2">Products</th>
</tr>
<tr>
<td><strong><a href="https://github.com/EverMind-AI/EverOS">EverOS</a></strong></td>
<td>A local-first, Markdown-native long-term memory runtime for agents and users.</td>
</tr>
<tr>
<td><strong><a href="https://github.com/EverMind-AI/Raven">Raven</a></strong></td>
<td>A memory-first, self-improving agent harness with proactivity, context control, and skill evolution.</td>
</tr>
<tr>
<td><strong><a href="https://github.com/EverMind-AI/EverMe">EverMe (CLI)</a></strong></td>
<td>A CLI and agent plugin suite for cross-device, cross-agent personal memory.</td>
</tr>
<tr>
<th colspan="2">Research &amp; Evaluation</th>
</tr>
<tr>
<td><strong><a href="https://github.com/EverMind-AI/SkillCorpus">SkillCorpus</a></strong></td>
<td>Curated, retrieval-ready agent skill corpora with retrieval and evaluation tooling.</td>
</tr>
<tr>
<td><strong><a href="https://github.com/EverMind-AI/EverAlgo">EverAlgo</a></strong></td>
<td>Stateless extraction, ranking, parsing, and memory operators that power EverOS.</td>
</tr>
<tr>
<td><strong><a href="https://github.com/EverMind-AI/HyperMem">HyperMem</a></strong></td>
<td>Hypergraph-based hierarchical memory for coarse-to-fine long-term conversation retrieval.</td>
</tr>
<tr>
<td><strong><a href="https://github.com/EverMind-AI/MSA">MSA</a></strong></td>
<td>Memory Sparse Attention for scalable latent memory and 100M-token contexts.</td>
</tr>
<tr>
<td><strong><a href="https://github.com/EverMind-AI/EverMemBench">EverMemBench</a></strong></td>
<td>Evaluation of factual recall, applied reasoning, and personalized generalization in memory systems.</td>
</tr>
<tr>
<td><strong><a href="https://github.com/EverMind-AI/EvoAgentBench">EvoAgentBench</a></strong></td>
<td>Longitudinal evaluation of agent self-evolution, transfer efficiency, error avoidance, and skill use.</td>
</tr>
<tr>
<th colspan="2"><a href="https://github.com/EverMind-AI/plugins">Integrations</a></th>
</tr>
<tr>
<td><strong><a href="https://code.claude.com">Claude Code</a></strong></td>
<td><a href="https://github.com/EverMind-AI/plugins/tree/main/claude-code">Claude Code plugin</a> for automatic recall, full-trajectory capture, and session sealing.</td>
</tr>
<tr>
<td><strong><a href="https://developers.openai.com/codex">Codex</a></strong></td>
<td><a href="https://github.com/EverMind-AI/plugins/tree/main/codex">Codex plugin</a> for automatic recall, full-trajectory capture, and session sealing.</td>
</tr>
<tr>
<td><strong><a href="https://docs.openclaw.ai">OpenClaw</a></strong></td>
<td><a href="https://github.com/EverMind-AI/plugins/tree/main/openclaw">OpenClaw plugin</a> for automatic recall, capture, and session-memory lifecycle management.</td>
</tr>
<tr>
<td><strong><a href="https://github.com/NousResearch/hermes-agent">Hermes Agent</a></strong></td>
<td><a href="https://github.com/EverMind-AI/plugins/tree/main/hermes">Hermes plugin</a> for persistent memory across Hermes sessions.</td>
</tr>
<tr>
<td><strong><a href="https://github.com/deepseek-ai/DeepSeek-Harness">DeepSeek Harness</a></strong></td>
<td><a href="https://github.com/EverMind-AI/plugins/tree/main/dsh">DSH plugin</a> for memory-aware DeepSeek Harness agents.</td>
</tr>
<tr>
<td><strong><a href="https://dify.ai">Dify</a></strong></td>
<td><a href="https://github.com/EverMind-AI/plugins/tree/main/dify">Self-hosted</a> and <a href="https://github.com/EverMind-AI/plugins/tree/main/dify_cloud">cloud</a> tools for explicit memory search and storage in workflows and agents.</td>
</tr>
</table>

Together, these projects form EverMind's research-to-runtime stack: methods
and benchmarks become reusable memory infrastructure, products, and agent
integrations.

## License

[Apache-2.0](./LICENSE)
