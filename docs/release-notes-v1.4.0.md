[![VS Marketplace](https://img.shields.io/badge/VS%20Marketplace-v1.4.0-007ACC?logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=miku3w3.claude-code-token-monitor)　[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)　[![VS Code](https://img.shields.io/badge/VS%20Code-%E2%89%A51.90-007ACC)](https://code.visualstudio.com/)

**1.4.0 adds output speed and context-window usage, and replaces the bundled price table with a daily catalog cached locally.** The status bar now shows `⚡ Turn 150 token/s` and `🧠 438K/1.0M (43.8%)`; the dashboard gains a context progress bar and cards, turn/session average speed cards and per-model session average speed; the tooltip gains turn and session average speed plus the full context breakdown; and turn AI time ticks in real time while a response is being generated. Speed and AI time count generation time only — from the moment the first content block starts streaming — so a slow network no longer drags the numbers down.

![Status bar](https://raw.githubusercontent.com/Miku3w3/ClaudeCodeTokenMonitor/master/docs/images/statusbar.png)

---

## 📦 Install

From the Marketplace: **Claude Code Token Monitor** by `miku3w3`, or install the attached `.vsix`:

```bash
code --install-extension claude-code-token-monitor-1.4.0.vsix
```

Reload the window after installing. No API key, no account, no configuration.

---

## ✨ What's New

### ⚡ Output speed (token/s)

- The status bar shows the average speed of the most recent completed turn: `⚡ Turn 150 token/s`. While a turn is still running, the previous completed turn's average stays on screen and is replaced the moment the running turn finishes; until the first turn completes the speed segment is hidden.
- The tooltip and dashboard show the **turn average** and the **session average** (every completed response in the session), and every model card (model breakdown, by-model view and time-range aggregated view) shows that model's **session average speed**.
- Speed = `output_tokens ÷ generation time` over completed responses only (the final snapshot carrying `stop_reason`). In-progress snapshots are never estimated — their `output_tokens` is 0 or 1 until the response ends.
- Generation time starts when the first content block actually begins streaming and ends at the final snapshot, excluding the network/prefill wait for the first token. The start is reconstructed from the response's first snapshot line (`timestamp − thinkingDurationMs`, or `timestamp − toolInputStreamMs` for tool-use-first responses); responses whose first block has no duration field fall back to request-start timing.
- New setting `statusBar.showSpeed` (default `true`).

### 🧠 Context window

- Status bar: `🧠 438K/1.0M (43.8%)`, turning yellow at 80% and red at 90%.
- Tooltip: used / total / percentage / remaining / window source (for example `[1m] model` or `CLAUDE_CODE_MAX_CONTEXT_TOKENS`).
- `current-session.json` gains a `context` field.
- Used tokens are the final main-agent snapshot's input + cache-read + cache-creation + output tokens — the same number Claude Code reports at `/compact`.
- Window size: `contextWindowTokens` manual override → `[1m]` model names = 1M → `CLAUDE_CODE_MAX_CONTEXT_TOKENS` from Claude settings/env → official model defaults (1M / 200K).
- A `/compact` boundary refreshes the display immediately from `compactMetadata.postTokens`, without waiting for the next reply.
- New setting `statusBar.showContext` (default `true`).

### ⏱️ Real-time AI time

Turn AI time now ticks while a response streams, counting generation time only: it pauses while waiting for the first token, jumps when a content block lands, then updates every half second from the newest snapshot and settles on the exact value when the response finishes. Status bar, tooltip and dashboard all follow.

### 💰 Remote-only pricing with a local cache

- The bundled `pricing.json` and hardcoded provider table are gone, together with the abandoned GitHub/jsdelivr mirrors: a price snapshot shipped inside the extension is stale before it is installed. Prices come from the daily-updated catalog on Aliyun OSS; the last successfully fetched catalog and exchange rates are cached in `~/.claude/token-monitor/pricing-cache.json` and loaded synchronously at startup before the first render.
- A catalog refresh re-prices the session index once and resets the live replay. Until a catalog or a cache exists, costs are shown as `—` instead of a guessed number.
- **Force Refresh Pricing Data** now reports the actual outcome: remote host + catalog date + rate source, cache only, or no catalog.

![Token Monitor dashboard](https://raw.githubusercontent.com/Miku3w3/ClaudeCodeTokenMonitor/master/docs/images/dashboard.png)

![Hover breakdown](https://raw.githubusercontent.com/Miku3w3/ClaudeCodeTokenMonitor/master/docs/images/tooltip.png)

### 🧹 Fixes

- `<synthetic>` API-error placeholder lines are ignored everywhere (live view, replay, session index) — they no longer count as messages, overwrite the model name or make costs show `?`. The session index version is bumped to v6 for one clean rebuild.
- Live and historical replay timing now agree, and subagent user lines no longer split turns during replay.
- Pricing fetch: each rate-fetch attempt has its own timeout budget, SOCKS/HTTP/TLS tunnels honour their timeouts, and a startup race that priced sessions with the previous catalog (causing wrong costs and repeated full rescans) is fixed.

### 🧪 Tests

**151 automated tests**, including new suites for speed aggregation and generation-time parsing, the context-window logic, the pricing catalog and the pricing fetcher.

---

## 🐛 Fixed

- `<synthetic>` placeholder lines counted as messages and unknown-priced costs
- Startup race where pricing loaded after the first session scan
- Live and replay timing disagreed; subagent user lines split turns in replay
- Rate-fetch timeout budget, proxy/tunnel timeouts and vague force-refresh feedback
- Stale bundled pricing replaced by a daily catalog + local cache
- Tooltip / panel wording cleaned up across all 11 languages

---

## 🔧 Requirements

- VS Code **1.90** or newer
- Claude Code with transcripts under `~/.claude/projects` (`%USERPROFILE%\.claude\projects` on Windows)
- Works with any endpoint: Anthropic, DeepSeek, Bailian/Qwen, OpenAI-compatible proxies, or a local proxy

---

## 📈 Status Bar

| Area | Shows |
|---|---|
| Title | First 8 characters of the conversation on screen |
| Speed | Average output speed of the most recent completed turn (`⚡ Turn 150 token/s`) |
| Context | Context-window usage (`🧠 438K/1.0M (43.8%)`) |
| AI time | Generation time of the model in the current turn (ticks while streaming) |
| Turn | Tokens and cost of the current turn |
| Total | Tokens and cost of the whole session |

Hover for input, cache hits, cache misses, output, hit rate, the last message's cost, turn and session average speed, context-window details and the exchange rate in effect.

---

## 🔐 Verification

The exact `.vsix` attached to this release:

SHA-256: `5147a4cc7bd136fa932570894c66a698591192ac45f70e2e2c65e4131d82e168`

MD5: `502f5220feae2e43e7726daa6ee366bb`

VirusTotal: https://www.virustotal.com/gui/file/5147a4cc7bd136fa932570894c66a698591192ac45f70e2e2c65e4131d82e168?nocache=1

---

[Full Changelog](https://github.com/Miku3w3/ClaudeCodeTokenMonitor/blob/master/CHANGELOG.md#140---2026-12-21)

---

# 中文版

**1.4.0 新增输出速度与上下文窗口占用，并把随包内置的价格表换成「每日远端目录 + 本地缓存」。** 状态栏现在会显示 `⚡ 本轮 150 token/s` 和 `🧠 438K/1.0M (43.8%)`；看板新增上下文进度条与统计卡、本轮均速/会话均速统计卡以及每个模型的会话均速；tooltip 新增本轮/会话均速和完整的上下文窗口明细；本轮 AI 耗时在生成过程中实时跳动。速度和 AI 耗时都只计算生成时间——从首个内容块真正开始流式输出算起——所以网络慢不会再拖低数字。

![状态栏](https://raw.githubusercontent.com/Miku3w3/ClaudeCodeTokenMonitor/master/docs/images/statusbar.png)

---

## 📦 安装

在扩展市场搜索 **Claude Code Token Monitor**（发布者 `miku3w3`），或安装附件里的 `.vsix`：

```bash
code --install-extension claude-code-token-monitor-1.4.0.vsix
```

安装后重载窗口即可。不需要 API key、不需要账号、不需要任何配置。

---

## ✨ 更新内容

### ⚡ 输出速度（token/s）

- 状态栏显示最近一个已完成轮次的均速：`⚡ 本轮 150 token/s`。本轮还在跑时继续显示上一轮已完成均速，本轮结束那一刻直接覆盖；第一轮结束前不显示速度段。
- tooltip 和看板显示**本轮均速**和**会话均速**（整个会话的已完成回复），每个模型卡（模型明细、按模型分组、时间范围聚合视图）显示该模型的**会话均速**。
- 速度 = `output_tokens ÷ 生成耗时`，只统计已完成回复（带 `stop_reason` 的最终快照）。进行中的快照从不估算——回复结束前它们的 `output_tokens` 是 0 或 1。
- 生成耗时从首个内容块真正开始流式输出算到最终快照，不含网络/首个 token 的预处理等待。起点由该回复第一条快照行重建（`timestamp − thinkingDurationMs`，tool_use 开头的回复用 `timestamp − toolInputStreamMs`）；第一条快照没有时长字段的回复回退到请求起点口径。
- 新设置 `statusBar.showSpeed`（默认 `true`）。

### 🧠 上下文窗口

- 状态栏：`🧠 438K/1.0M (43.8%)`，≥80% 变黄、≥90% 变红。
- tooltip：已用 / 总量 / 百分比 / 剩余 / 窗口来源（如 `[1m] model`、`CLAUDE_CODE_MAX_CONTEXT_TOKENS`）。
- `current-session.json` 新增 `context` 字段。
- 已用 token = 主代理最后一条最终快照的 input + cache_read + cache_creation + output——与 Claude Code 自己在 `/compact` 时报告的数字一致。
- 窗口总量：`contextWindowTokens` 手动覆盖 → `[1m]` 模型按 1M → Claude 设置/环境变量里的 `CLAUDE_CODE_MAX_CONTEXT_TOKENS` → 官方模型默认值（1M / 200K）。
- `/compact` 后立即用 `compactMetadata.postTokens` 刷新显示，不等下一条回复。
- 新设置 `statusBar.showContext`（默认 `true`）。

### ⏱️ 实时 AI 耗时

本轮 AI 耗时现在会在生成过程中实时跳动，并且只算生成时间：等待首 token 期间不动，内容块落盘时跳一下，之后每 0.5 秒从最新快照时间续跳，回复结束锁定为精确值。状态栏、tooltip 和看板同步。

### 💰 远端定价 + 本地缓存

- 删掉了随包内置的 `pricing.json`、硬编码厂商表和早已停用的 GitHub/jsdelivr 镜像：装在包里的价格快照装上就过时。价格改为来自阿里云 OSS 上每日更新的目录；最近一次成功拉取的目录和汇率缓存到 `~/.claude/token-monitor/pricing-cache.json`，启动时在第一次渲染前同步读取。
- 目录刷新后会重新给会话索引计价一次，并重置实时回放。在拿到任何目录或缓存之前，费用显示 `—`，不会猜价。
- **强制刷新定价数据** 现在会如实报告结果：远端主机 + 目录日期 + 汇率来源、仅缓存，或无目录。

![Token Monitor 看板](https://raw.githubusercontent.com/Miku3w3/ClaudeCodeTokenMonitor/master/docs/images/dashboard.png)

![悬停明细](https://raw.githubusercontent.com/Miku3w3/ClaudeCodeTokenMonitor/master/docs/images/tooltip.png)

### 🧹 修复

- `<synthetic>` API 错误占位行在实时视图、回放和会话索引里全部忽略——不再算作消息、不再覆盖模型名、不再让费用带 `?`。会话索引版本升到 v6，强制干净重建一次。
- 实时与历史回放计时统一；回放时子代理的 user 行不再切分轮次。
- 定价拉取：汇率每个尝试单独计超时预算、SOCKS/HTTP/TLS 隧道遵守超时、修掉「定价在首次会话扫描之后才加载」导致用旧目录计价并反复全量重扫的启动竞态。

### 🧪 测试

**151 项自动化测试**，新增速度汇总与生成时间解析、上下文窗口逻辑、定价目录和定价拉取测试。

---

## 🐛 修复清单

- `<synthetic>` 占位行被算作消息、产生未知定价费用
- 定价在首次会话扫描之后加载的启动竞态
- 实时与回放计时不一致；回放时子代理 user 行切分轮次
- 汇率拉取超时预算、代理/隧道超时、强制刷新提示不明确
- 过时的内置定价表换成每日目录 + 本地缓存
- 11 种语言的 tooltip / 看板文案清理

---

## 🔧 环境要求

- VS Code **1.90** 或更新版本
- Claude Code 的转录文件位于 `~/.claude/projects`（Windows 为 `%USERPROFILE%\.claude\projects`）
- 任意端点均可：Anthropic、DeepSeek、百炼/Qwen、OpenAI 兼容代理或本地代理

---

## 📈 状态栏格式

| 区域 | 内容 |
|---|---|
| 标题 | 屏幕上那个会话标题的前 8 个字符 |
| 速度 | 最近一个已完成轮次的均速（`⚡ 本轮 150 token/s`） |
| 上下文 | 上下文窗口占用（`🧠 438K/1.0M (43.8%)`） |
| AI耗时 | 本轮模型生成时间（生成中实时跳动） |
| 本轮 | 本轮的 token 与费用 |
| 累计 | 整个会话的 token 与费用 |

悬停可查看输入、缓存命中、缓存未命中、输出、命中率、最后一条消息的费用、本轮/会话均速、上下文窗口明细，以及当前生效的汇率。

---

## 🔐 校验

本 Release 附带的 `.vsix`：

SHA-256：`5147a4cc7bd136fa932570894c66a698591192ac45f70e2e2c65e4131d82e168`

MD5：`502f5220feae2e43e7726daa6ee366bb`

VirusTotal：https://www.virustotal.com/gui/file/5147a4cc7bd136fa932570894c66a698591192ac45f70e2e2c65e4131d82e168?nocache=1

---

[完整更新日志](https://github.com/Miku3w3/ClaudeCodeTokenMonitor/blob/master/CHANGELOG.md#140---2026-12-21)