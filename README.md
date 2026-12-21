# Claude Code Token Monitor

[![Marketplace](https://img.shields.io/badge/VS%20Marketplace-v1.4.0-007ACC?logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=miku3w3.claude-code-token-monitor)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![VS Code](https://img.shields.io/badge/VS%20Code-%E2%89%A51.90-007ACC)](https://code.visualstudio.com/)
[![Snyk security](https://snyk.io/test/github/Miku3w3/ClaudeCodeTokenMonitor/badge.svg)](https://snyk.io/test/github/Miku3w3/ClaudeCodeTokenMonitor)

**English** · [简体中文](#zh-cn)

Know what every Claude Code conversation actually costs — in the status bar, per message, per turn, and across every session on your machine.

Claude Code writes a JSONL transcript for every session. This extension reads those files locally and turns them into live token, cost, output-speed and context-window numbers. No API keys, no telemetry — only the optional pricing catalog and exchange-rate downloads touch the network.

```
$(pulse) Fix auth bug | ⚡ Turn 150 token/s | 🧠 85.0K/1.0M (8.5%) | AI time 3.2s | 85.0K ¥0.0120 | Total 1.2M ¥0.1900
```

![Status bar](docs/images/statusbar.png)

Hover for the full breakdown — turn and session average speed, context-window usage and the exchange rate in effect:

![Hover breakdown](docs/images/tooltip.png)

---

## Features

| | |
|---|---|
| **Live status bar** | Session title, turn average output speed, context-window usage, turn AI time, turn tokens/cost and cumulative totals. Hover for the full breakdown: input, cache hits, cache misses, output, hit rate, turn/session average speed and context-window details. |
| **Output speed** | Tokens per second for the latest completed turn (`⚡ Turn 150 token/s`), the whole session and each model. Speed is measured from the moment the first content block starts streaming to the final snapshot, so waiting for the network/first token is excluded; only completed responses are counted, never estimated. |
| **Context window** | Used and total context tokens with percentage (`🧠 438K/1.0M (43.8%)`) in the status bar, a progress bar and cards on the dashboard and a section in the tooltip. The status bar turns yellow at 80% and red at 90%, and `/compact` updates the numbers immediately. |
| **Real-time AI time** | Turn AI time counts generation time only: it pauses while waiting for the first token, jumps when a content block lands, then ticks every half second and settles on the exact value when the response finishes. |
| **Per-message table** | Every API response with its own token counts, cache usage, generation time and cost. De-duplicated by `message.id`, so streamed snapshots are never counted twice. |
| **Sessions dashboard** | Current day / week / month / year / all time, grouped by model when you need it, with turn/session average speed cards and every model's session average speed. The full dashboard opens in an editor tab from the status-bar button; the bottom-panel view is opt-in. |
| **Follows what you see** | The status bar tracks the Claude Code conversation tab that is on screen, not whichever session wrote last. Pick any recorded session from the command palette to override it. Subagent transcripts are included in both live and historical totals. |
| **Accurate pricing** | A daily-updated catalog of 200+ models from 11 providers — Anthropic, OpenAI, Google, Alibaba Bailian (DeepSeek + Qwen), DeepSeek, Moonshot, Zhipu, ByteDance, Baidu, xAI and Mistral. Peak/off-peak pricing is applied per channel (Bailian and DeepSeek official use different windows). |
| **Cached pricing updates** | No stale price table is bundled: the catalog is fetched from an Aliyun OSS endpoint that works behind restrictive networks, and the last good copy (with exchange rates) is cached locally so offline runs keep pricing with the most recent data you fetched. |
| **Custom models** | Add your own provider or private deployment from the command palette — no JSON editing. |
| **11 languages · 7 currencies** | en, zh-CN, zh-TW, ja, ko, es, ar, pt, de, fr, ru · CNY, USD, EUR, JPY, KRW, GBP, auto. |
| **Budget warning** | Get a nudge when the cumulative cost passes a threshold you set. |

![Token Monitor dashboard](docs/images/dashboard.png)

## Quick start

1. Install **Claude Code Token Monitor** from the VS Code Marketplace.
2. Use Claude Code as usual — the status bar starts updating within a few seconds.
3. Click the status bar item to open the dashboard.
4. Optional: `Ctrl+Shift+P` → **Claude Code Token Monitor: Select Session to Monitor** to follow an older session.

The extension activates on startup and reads `~/.claude/projects/**/*.jsonl` (or `%USERPROFILE%\.claude\projects` on Windows). Nothing else is required.

> **Want it in the bottom panel?** Set `claudeTokenMonitor.showPanelView` to `true`. It is off by default so the Problems/Output/Terminal area stays clean.

## How token counting works

Claude Code streams several snapshots of the same assistant message into the transcript, and the last snapshot is not always the complete one. Summing every line overcounts by roughly an order of magnitude. This extension instead:

1. groups lines by `message.id`;
2. keeps the snapshot with the highest `output_tokens` (richer cache data breaks ties);
3. counts that snapshot once, at the position of the winning line;
4. treats missing cache fields as `0` and never emits `NaN`;
5. ignores `<synthetic>` API-error placeholder lines, so they never show up as messages or unknown-priced costs.

## Pricing

- **Remote catalog, cached locally** — prices are not bundled with the extension (models and prices change every few days, and a bundled snapshot is stale before it ships). A scheduled job on the maintainer's server refreshes the catalog once a day and publishes it to Aliyun OSS; the extension fetches it on startup and every 6 hours (the catalog itself refreshes at most once a day) and keeps the last good copy in `~/.claude/token-monitor/pricing-cache.json`, loaded synchronously at startup.
- **Before any catalog is available** (a first run with no network and no cache), costs are shown as `—` instead of a guessed number.
- **Daily updates are merges, never replacements** — a failed scrape keeps yesterday's prices, and any change larger than 5× is rejected as a parsing error. Human-reviewed overrides always win over automated data.
- **Exchange rates** — fetched from open.er-api.com and frankfurter.dev (and cached too), falling back to the last known or built-in table; override them with the `exchangeRates` setting.
- **Unknown models** — shown as `—` rather than guessed. Add a custom model if you use a private deployment.
- **Peak hours** — Alibaba Bailian is peak every day from 08:00 to 22:00 Beijing time. DeepSeek's official API is peak Monday–Friday 09:00–12:00 and 14:00–18:00, excluding statutory holidays. The extension picks the right rate from each message timestamp.

## Settings

Search `claudeTokenMonitor` in Settings (`Ctrl+,`):

| Setting | Description | Default |
|---|---|---|
| `language` | UI language | `auto` |
| `currency` | Display currency | `auto` |
| `exchangeRates` | Override exchange rates (units per 1 USD) | `{}` |
| `customModels` | Custom model pricing entries | `[]` |
| `statusBar.showModelName` | Show the model name in the status bar | `false` |
| `statusBar.compactMode` | Show only title, total tokens and cost | `false` |
| `statusBar.showSpeed` | Show the turn's average output speed (`⚡ Turn xxx token/s`) in the status bar | `true` |
| `statusBar.showContext` | Show context-window usage in the status bar (turns yellow at 80%, red at 90%) | `true` |
| `contextWindowTokens` | Manual context-window size in tokens (0 = detect automatically) | `0` |
| `followActiveTab` | Follow the conversation tab on screen instead of the newest output | `true` |
| `budgetWarning` | Warn above this cumulative cost (0 = off) | `0` |
| `pollIntervalMs` | Transcript poll interval in ms | `2000` |
| `pricing.autoUpdate` | Refresh pricing and exchange rates automatically | `true` |
| `pricing.updateUrl` | Custom catalog URL (empty = Aliyun OSS catalog) | `""` |
| `showPanelView` | Show the monitor tab in the bottom panel | `false` |

## Commands

| Command | Description |
|---|---|
| `Show Token Usage Detail` | Open the dashboard |
| `Select Session to Monitor` | Follow a specific session |
| `Show Last Message Cost` | Show the cost of the last message |
| `Open Token Monitor Settings` | Open this extension's settings |
| `Refresh Token Data` | Re-read transcripts now |
| `Add Custom Model Pricing` | Guided add of a custom model |
| `Manage Custom Models` | List and delete custom models |
| `Force Refresh Pricing Data` | Fetch the catalog immediately |

## Privacy

- Everything is computed locally from files Claude Code already writes.
- No telemetry, no accounts, no data leaves your machine.
- The only network calls are the optional pricing catalog and exchange-rate downloads. Disable them with `pricing.autoUpdate: false`.

## FAQ

**Why doesn't it use Claude Code's `/cost`?** `/cost` reports the current session only and depends on the CLI's own accounting. Reading the transcripts gives per-message history, historical sessions and subagent usage.

**Why is a cost shown as `—`?** The model is not in the catalog. Add it via **Add Custom Model Pricing** or a `customModels` entry.

**Does it work with non-Anthropic endpoints?** Yes. Any model routed through Claude Code appears in the transcripts; cost is computed from the catalog when the model name is known.

**How is output speed calculated?** Each completed response gives an exact speed: `output_tokens ÷ generation time`. Generation time starts when the first content block begins streaming (reconstructed from the response's first snapshot line — `timestamp − thinkingDurationMs` or `toolInputStreamMs`) and ends at the final snapshot, so waiting for the network/first token is left out; responses whose first block has no duration field fall back to request-start timing. The status bar shows the latest completed turn's average — while a turn is running the previous completed turn stays on screen and is replaced when the running turn ends. The tooltip and dashboard also show the session average and each model's session average. In-progress responses are never estimated.

**How is the context-window size decided?** Used tokens are the last final main-agent snapshot's input + cache-read + cache-creation + output tokens (the same number Claude Code reports at `/compact`). The total comes from `[1m]` in the model name (1M), otherwise `CLAUDE_CODE_MAX_CONTEXT_TOKENS` from Claude settings/env, then official model defaults (1M / 200K); `contextWindowTokens` overrides it manually. After `/compact`, `compactMetadata.postTokens` refreshes the display immediately.

**Does it slow Claude Code down?** No. It only reads files, incrementally, with a byte-offset tailer.

## Development

```bash
npm install
npm test          # compile + 151 unit tests (node:test)
npm run watch     # TypeScript watch mode
npx vsce package  # build a .vsix
```

Pricing catalog changes can be validated without network access:

```bash
node scripts/update-pricing.js --validate --out test/fixtures/pricing.catalog.json
```

Pull requests are welcome. Please run `npm test` before opening one.

## License

[MIT](LICENSE)

---

<a id="zh-cn" name="zh-cn"></a>

# 简体中文

实时显示 Claude Code 每个会话、每条消息、每一轮的 token 用量与费用，以及输出速度和上下文窗口占用。所有数据都在本地从 Claude Code 已经写好的 transcript 文件中读取，不需要 API key，不上传任何数据。

```
$(pulse) 修复登录Bug | ⚡ 本轮 150 token/s | 🧠 85.0K/1.0M (8.5%) | AI耗时 3.2s | 85.0K ¥0.0120 | 累计 1.2M ¥0.1900
```

![状态栏](docs/images/statusbar.png)

悬停可查看完整明细，包括本轮/会话均速、上下文窗口用量与当前生效的汇率：

![悬停明细](docs/images/tooltip.png)

---

## 功能

| | |
|---|---|
| **状态栏实时监控** | 会话标题、本轮均速、上下文窗口用量、本轮 AI 耗时、本轮 token/费用、累计用量；悬停查看输入、缓存命中、未命中、输出、命中率、本轮/会话均速与上下文窗口明细 |
| **输出速度** | 最近一个已完成轮次的均速（`⚡ 本轮 150 token/s`）、整个会话均速、每个模型的会话均速。速度从首个内容块开始流式输出算到最终快照，不含网络/首个 token 的等待；只统计已完成回复，从不估算 |
| **上下文窗口** | 状态栏显示已用 / 总量与百分比（`🧠 438K/1.0M (43.8%)`），看板有进度条和统计卡，tooltip 有明细；≥80% 状态栏变黄、≥90% 变红；`/compact` 后立即刷新 |
| **实时 AI 耗时** | 本轮 AI 耗时只算生成时间：等待首 token 时不动，内容块落盘时跳一下，之后每 0.5 秒跳动，回复结束锁定为精确生成耗时 |
| **逐条消息明细** | 每条 API 响应的 token、缓存、生成耗时、费用；按 `message.id` 去重，流式快照不会重复计数 |
| **会话看板** | 当前 / 每天 / 每周 / 每月 / 每年 / 全部，可按模型分组；带本轮均速、会话均速统计卡和每个模型的会话均速；点击状态栏按钮在编辑器标签页打开完整看板，底部面板改为自行开启 |
| **跟随当前会话** | 状态栏跟着当前显示的 Claude Code 会话标签走，而不是“最后写入的那个会话”；也可从命令面板手动指定任意历史会话。子代理（subagent）的用量计入实时与历史统计 |
| **定价准确** | 每日更新的目录收录 11 家厂商 200+ 模型：Anthropic、OpenAI、Google、阿里云百炼（DeepSeek + Qwen）、DeepSeek、Moonshot、智谱、豆包、文心、xAI、Mistral；峰谷价按渠道区分（百炼与 DeepSeek 官方规则不同） |
| **缓存定价更新** | 不再内置过时的价格表：目录从阿里云 OSS 拉取（国内可直连），最近一次成功目录与汇率缓存到本地，离线也沿用你最近拿到的价格 |
| **自定义模型** | 命令面板引导添加私有部署或新模型，无需手写 JSON |
| **11 种语言 · 7 种货币** | en / zh-CN / zh-TW / ja / ko / es / ar / pt / de / fr / ru · CNY / USD / EUR / JPY / KRW / GBP / 自动 |
| **预算提醒** | 累计费用超过设定阈值时提醒 |

![Token Monitor 看板](docs/images/dashboard.png)

## 快速开始

1. 在 VS Code 扩展市场安装 **Claude Code Token Monitor**。
2. 正常使用 Claude Code，几秒内状态栏就会开始显示数据。
3. 点击状态栏条目打开看板。
4. 可选：`Ctrl+Shift+P` → **Claude Code Token Monitor: Select Session to Monitor** 选择要跟踪的历史会话。

插件读取 `~/.claude/projects/**/*.jsonl`（Windows 下通常是 `%USERPROFILE%\.claude\projects`）。

> **想放回底部面板？** 把 `claudeTokenMonitor.showPanelView` 设为 `true`。默认关闭，避免占用“问题/输出/终端”区域。

## token 统计方式

Claude Code 会把同一条 assistant 消息的多个流式快照写入 transcript，直接把每行相加会把用量放大十几倍。本插件的做法是：

1. 按 `message.id` 分组；
2. 取 `output_tokens` 最大的快照（相同则取缓存信息更完整的一条）；
3. 每条消息只计一次；
4. 缺失的缓存字段按 0 处理，永不产生 `NaN`；
5. 跳过 `<synthetic>` API 错误占位行，不会变成消息或未知定价费用。

## 定价说明

- **远端目录 + 本地缓存**：不再随插件打包价格表（模型和价格几天就变，内置快照装上就过时）。维护者服务器上的定时任务每天刷新一次目录并发布到阿里云 OSS；扩展启动时及每 6 小时检查更新（目录每天最多更新一次），最近一次成功目录保存在 `~/.claude/token-monitor/pricing-cache.json`，启动时同步读取。
- **还没有任何目录时**（首次运行且无网络无缓存）：费用显示 `—`（未知），不会猜价。
- **每日更新是“合并”而不是“覆盖”**：某个供应商抓取失败就保留昨天的价格，单项价格变动超过 5 倍视为解析错误并拒绝；人工复核价优先于自动数据。
- **汇率**：从 open.er-api.com、frankfurter.dev 拉取并缓存，失败时沿用最近一次或内置汇率；也可用 `exchangeRates` 设置覆盖。
- **未知模型**：显示 `—`，绝不按最贵的模型猜价。可自行添加自定义模型。
- **高峰时段**：阿里云百炼每天 08:00–22:00（北京时间）为忙时；DeepSeek 官方为周一至周五 09:00–12:00、14:00–18:00（法定节假日除外）。插件按每条消息的时间自动选择。

## 设置与命令

设置项（含 `statusBar.showSpeed`、`statusBar.showContext`、`contextWindowTokens`）与命令列表见上方英文部分（`Ctrl+,` 搜索 `claudeTokenMonitor`）。

## 常见问题

**速度是怎么算的？** 每条已完成回复 = `output_tokens ÷ 生成耗时`。生成耗时从首个内容块开始流式输出算到最终快照（取自该回复第一条快照行的 `thinkingDurationMs` / `toolInputStreamMs`），不含网络/首个 token 的等待；没有时长字段的回复回退到请求起点口径。状态栏只显示最近一个已完成轮次的均速——本轮跑动中沿用上一轮，结束瞬间覆盖；tooltip 和看板另有会话均速与每个模型的会话均速。进行中的回复不估算。

**上下文窗口总量怎么定的？** 已用 = 主代理最后一条最终快照的 input + cache_read + cache_creation + output（与 Claude Code 自己 `/compact` 的 preTokens 一致）。总量：带 `[1m]` 的模型按 1M；否则读 Claude 设置/环境变量里的 `CLAUDE_CODE_MAX_CONTEXT_TOKENS`；再否则按官方模型默认值（1M / 200K）；也可用 `contextWindowTokens` 手动覆盖。`/compact` 后立即用 `compactMetadata.postTokens` 刷新。

## 隐私

数据全部在本地计算，无遥测、无账号、不上传。唯一的网络请求是可选的定价目录与汇率下载，可用 `pricing.autoUpdate: false` 关闭。

## 开发

```bash
npm install
npm test          # 编译 + 151 个单元测试
npx vsce package  # 打包 .vsix
```

提交前请先运行 `npm test`。欢迎 PR。

## 许可证

[MIT](LICENSE)