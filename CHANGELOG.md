# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.4.0] - 2026-12-21

### Added

- **Output speed (token/s).** Every completed response gets an exact speed: `output_tokens ÷ generation time`. Generation time starts when the first content block begins streaming (reconstructed from the response's first snapshot line — `timestamp − thinkingDurationMs`, or `toolInputStreamMs` for tool-use-first responses) and ends at the final snapshot, so the network/prefill wait for the first token is excluded; responses whose first block has no duration field fall back to the older request-start timing. The status bar shows the most recent completed turn's average (`⚡ Turn 150 token/s`): while a turn is still running the previous completed turn's average stays on screen and is replaced the moment the running turn finishes. The tooltip and dashboard show the turn average and session average, and every model card (model breakdown, by-model view, aggregated view) shows that model's session average. In-progress responses are never estimated — their partial snapshots carry 0 or 1 tokens anyway. New setting: `statusBar.showSpeed` (default `true`).
- **Context-window usage.** Used tokens are the final main-agent snapshot's `input + cache_read + cache_creation + output` (identical to Claude Code's own `/compact` pre-tokens). The window size resolves `[1m]` model names to 1M, otherwise `CLAUDE_CODE_MAX_CONTEXT_TOKENS` from Claude settings/env, then official model defaults (1M / 200K); `contextWindowTokens` overrides it manually. Shown in the status bar (`🧠 438K/1.0M (43.8%)`, yellow at 80% and red at 90%), as a progress bar and card at the top of the dashboard (live and historical sessions), in the tooltip (used / total / percent / remaining / window source) and as `context` in `current-session.json`. A `/compact` boundary refreshes the display immediately from `compactMetadata.postTokens`. New setting: `statusBar.showContext` (default `true`).
- **Real-time AI time.** Turn AI time now ticks while a response streams, counting generation time only: it pauses while waiting for the first token, jumps when a content block lands, then updates every half second from the newest snapshot and settles on the exact value when the response finishes. Shown in the status bar, tooltip and dashboard.
- `current-session.json` gains `outputSpeed: { turnAverage, sessionAverage }` and `context`.
- New tests for the speed helpers, the context-window logic, the pricing catalog and the pricing fetcher. **151 tests pass.**

### Changed

- **Pricing is remote-only with a local cache.** The bundled `pricing.json` and the hardcoded provider catalog are gone (a bundled snapshot is stale before it ships), together with the abandoned GitHub/jsdelivr mirrors. Prices come from the daily-updated catalog on Aliyun OSS; the last successfully fetched catalog and exchange rates are cached in `~/.claude/token-monitor/pricing-cache.json` and loaded synchronously at startup before the first render, so an offline run keeps pricing with the most recent data it fetched. A catalog refresh re-prices the session index once and resets the live replay. Until a catalog or cache exists, costs are shown as unknown (`—`).
- The status bar no longer shows a "Generating X.Xs" placeholder; the live values stay on screen and update in place.
- Settings descriptions updated (`statusBar.showSpeed`, `pricing.updateUrl`, `customModels`) to match the new behavior.

### Fixed

- `<synthetic>` API-error placeholder lines are ignored everywhere (live view, replay, session index) — they no longer count as messages, overwrite the model name or make costs show `?`. The session index version is bumped to v6, forcing one clean rebuild.
- Pricing fetch: each rate-fetch attempt has its own timeout budget (a slow first source no longer starves the proxy retry), SOCKS/HTTP/TLS tunnels honour their timeouts (a missing socket timeout listener could hang a refresh), and **Force Refresh Pricing Data** reports the actual outcome (remote host + catalog date + rate source, cache only, or no catalog).
- Live and replay timing now agree, and subagent user lines no longer split turns during replay.
- Fixed a startup race where pricing loaded after the first session scan, so costs were computed with the previous catalog and triggered repeated full rescans.
- Tooltip / panel wording cleaned up across all 11 languages; rendering tests extended.

---

## [1.3.5] - 2026-10-25

### Fixed

- **The status bar stopped following conversations whose tab title is generated.** Setups that give every conversation an AI-written title (for example a `UserPromptSubmit` hook returning `sessionTitle`) broke every tab switch: Claude Code stores that title as `custom-title` and `agent-name` lines in the transcript and shows it on the tab, and the extension scanned only `user` and `ai-title` lines. The generated title matched no session, the tab resolved to `none`, and the status bar deliberately keeps the previous session on `none` — so every switch showed another conversation's numbers. Generated titles are now follow labels: the newest one first, older ones kept as alternates (a title can change while the conversation is open and a tab may still show the previous one), then `ai-title`, then user messages.
- The status bar's own title now updates when a conversation's title changes mid-session, instead of staying on the title captured when the session was first followed.

### Tests

- Six new cases: `custom-title` and `agent-name` parsing, the compact/pretty-printed pre-filter, generated-title ordering and dedupe, and the rule that a session's retired title loses to the session that still uses it. **111 tests pass.**

---

## [1.3.4] - 2026-10-24

### Fixed

- The status bar stopped following a conversation whose tab title Claude Code truncates: it cuts the title at 24 characters, right where two pasted paths still read the same (`"C:\Users\Administrator\…` fits both `…\Desktop\MC` and `…\Desktop\SSH实验.pdf`). The label matched two sessions, the extension refused to guess, and the status bar stayed on whatever session was shown before — switching to that tab showed another session's numbers. A shared truncated label now resolves by position first, then by which session is running, then by freshness in this window; it no longer leaves the status bar on the previous conversation.
- Every tab resolution is now appended to `~/.claude/token-monitor/follow-log.jsonl` (trimmed to the last 300 lines) so a "wrong conversation" report can be checked against what actually happened.

---

## [1.3.3] - 2026-10-23

### Changed

- README version badge corrected — the 1.3.2 package still shipped a `v1.3.1` badge — and a Snyk dependency-scan badge added.
- No functional changes since 1.3.2.

---

## [1.3.2] - 2026-10-22

### Changed

- Repository renamed from `Miku3w3/ClaudeCodeUsage` to `Miku3w3/ClaudeCodeTokenMonitor`; the pricing mirror URLs, package metadata and documentation links follow the new name.
- The Chinese README section now carries the same three screenshots as the English one, and its table-of-contents link uses an ASCII anchor (`#zh-cn`). The Marketplace strips CJK characters when generating heading IDs, so `#简体中文` never matched anything there.

---

## [1.3.1] - 2026-10-22

### Fixed

- **The status bar stopped following the conversation on screen** — the 1.3.0 rewrite dropped the tab-following logic and always displayed whichever transcript had been written most recently, so a session running in another window or another project would hijack the display. The status bar again follows the Claude Code conversation tab that is on screen (matched by its session title, including VS Code's truncated labels and labels that no longer track the newest message), falls back to the freshest session **inside the current workspace** rather than anywhere on disk, and never blanks itself just because the active tab is a source file. A command-palette pick still wins until you move to a different conversation.
- **The tooltip showed "exchange rate unknown" whenever the display currency differed from the model's pricing currency** — the rate APIs were only tried over a direct connection, so a network that reaches the internet through a proxy (or blocks those hosts) never got a rate, and the label stayed at "unknown" even though a working built-in rate table was already in use. Rates are now fetched directly first and retried through the configured `http.proxy`, and the tooltip reports the real provenance — *fetched N minutes ago*, *cached*, or *built-in* — instead of claiming the rate is unknown.
- **Exchange rates were never persisted** — the cached catalog carried no `rates` field, so every restart began with no rate history at all. The fetched table (and its timestamp) is now written to the cache and restored on the next start, which keeps the tooltip accurate while offline.
- **A dead rate endpoint burned 8 seconds of every refresh** — `api.exchangerate-api.com/v6` returns 404 without an API key. It is replaced by `frankfurter.dev`, and the rate phase is capped at 6 seconds so the catalog mirrors keep their share of the fetch budget.

### Added

- `claudeTokenMonitor.followActiveTab` (default `true`) — set it to `false` to always show the session that produced the latest output instead of the conversation tab on screen.

---

## [1.3.0] - 2026-10-21

### Fixed

- **Token totals were inflated by 13×** — streaming snapshots of the same API response were counted once per line. Usage is now grouped by `message.id` and only the most complete snapshot is counted.
- **Cost could show `NaN` or `¥0` for unknown models** — every number now passes a single sanitizer, and models without known pricing are shown as `—` instead of being billed at the most expensive provider's rate.
- **Historical sessions were missing subagent usage** — subagent transcripts (`<session>/subagents/**/*.jsonl`) are now indexed and counted in both live and historical totals.
- **Historical session costs went stale** — the session index cached the cost computed with whatever price table was active the first time a session was scanned, and never re-priced it. After a pricing fix, old sessions kept showing the old numbers forever. The index now stores a fingerprint of the active price table and re-prices every session when it changes.
- **The status-bar dashboard did not open** — the webview is now a singleton editor panel that survives re-renders, with working settings, session picker, pause and language switching.
- **Daily pricing updates never reached users** — the updater now writes the v2 catalog, rejects implausible price jumps, keeps human-reviewed Bailian peak/off-peak prices, and publishes the result to Aliyun OSS every day.
- **The extension hijacked the bottom panel** — the panel view is opt-in and hidden by default; the status-bar button opens the full dashboard in an editor tab.

### Added

- Session picker command (`Claude Code Token Monitor: Select Session to Monitor`) to follow any recorded session instead of only the most recent one.
- Channel-aware peak/off-peak pricing: Alibaba Bailian is peak every day 08:00–22:00 Beijing time; DeepSeek's official API is peak Monday–Friday 09:00–12:00 and 14:00–18:00, excluding statutory holidays (91 dates for 2024–2026 are built in).
- Pricing catalog now covers 11 providers (100+ models). Domestic prices come from each vendor's official pricing page; USD providers use the community-maintained models.dev catalog.
- `pricing-overrides.json` for human-reviewed prices that automated updates can never overwrite.
- Automated tests (`npm test`) covering deduplication, pricing, replay and transcript tailing.
- `pricing.json` schema v2 with provider ids, aliases and per-model verification notes.

### Changed

- Pricing is checked on startup and every 6 hours, and the catalog refreshes at most once per day. Bundled prices always work offline.
- The session index is written atomically and re-scans incrementally instead of re-parsing every transcript.
- README rewritten in English and Chinese with a quick start, privacy notes and pricing documentation.

### Removed

- The inline `onclick` handlers in the webview (replaced with a CSP-safe delegated listener).
- Obsolete tab-tracking, retry timers and duplicated transcript parsers.

---

## [1.2.1] - 2026-06-26

### Changed

- Updated README, changelog and Marketplace listing details.

---

## [1.2.0] - 2026-06-25

### Changed

- New Claude warm-orange (`#D97757`) icon with a white bar chart and a green dollar sign.

---

## [1.1.2] - 2026-06-25

### Fixed

- "By Model" toggle no longer jumps back to the current session when clicked while viewing a historical session.
- "By Model" state survives time-range tab switches.

---

## [1.1.1] - 2026-06-25

### Fixed

- "By Model" toggle no longer resets to the current session when viewing a historical session.

---

## [1.1.0] - 2026-06-25

### Changed

- Time-range statistics filter messages by their own timestamps instead of summing session-lifetime totals.
- Transcript parsing is cached by file modification time, making tab switches instant.

### Removed

- Redundant `aggregateModelStats()` from the session store.

---

## [1.0.6] - 2026-06-24

### Added

- Per-turn AI working time, excluding idle time spent waiting for approvals or user input.
- Per-turn cumulative tokens and cost in the status bar.

### Fixed

- Dynamic extension id for the settings command on non-standard VS Code builds.

---

## [1.0.0] - 2026-06-23

### Added

- Time-range filters: Current, Daily, Weekly, Monthly, Yearly, All.
- Session selector for browsing historical sessions.
- "By Model" grouping.
- Automatic exchange rates and model pricing updates.
- 11-language UI (en, zh-CN, zh-TW, ja, ko, es, ar, pt, de, fr, ru).

### Fixed

- `NaN` cost display caused by unsanitized remote pricing data.
- Session dropdown reset by auto-refresh.
- Token double counting in aggregated views.

---

## [0.12.1] - 2026-06-23

### Added

- Time-range filters and the persistent session index at `~/.claude/token-tracker/sessions.json`.
- "By Model" toggle.

### Fixed

- Session store deduplicates by message UUID, fixing inflated totals.

---

## [0.12.0] - 2026-06-23

### Added

- Webview filter bar with time-range tabs, session selector and by-model toggle.
- Persistent session index for cross-session aggregation.

---

## [0.11.5] - 2026-06-22

### Added

- Eight-card stats dashboard, per-model detail panels, pause/resume, model column.

### Fixed

- Expanded model panels survive auto-refresh; new sessions are detected on the first message.

---

## [0.11.1] - 2026-06-22

### Added

- Standalone editor-tab dashboard, settings button, per-message tooltip, custom model pricing commands.
- Automatic pricing and exchange-rate updates with a 24-hour cache.
- 18 additional built-in models across nine providers.

### Changed

- Status-bar click opens the dashboard; 11 languages total.

---

## [0.8.0] - 2026-06-22

### Added

- Chinese UI, DeepSeek pricing, thinking time, per-message token and cost display.
- Status bar with session title, thinking time, latest tokens/cost and cumulative totals.

---

## [0.1.0 – 0.7.2] - 2026-06-21 to 2026-06-22

- Initial development and iteration on tab switching, session titles and cold sessions.

---

[1.4.0]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.3.5...v1.4.0
[1.3.5]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.3.4...v1.3.5
[1.3.4]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.3.3...v1.3.4
[1.3.3]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.3.2...v1.3.3
[1.3.2]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.1.2...v1.2.0
[1.1.2]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.0.6...v1.1.0
[1.0.6]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v1.0.0...v1.0.6
[1.0.0]: https://github.com/Miku3w3/ClaudeCodeTokenMonitor/compare/v0.12.1...v1.0.0