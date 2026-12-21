/**
 * Context-window helpers: how full the main agent's context window is.
 *
 * Used tokens come from the main agent's last *final* snapshot (the line that
 * carries `stop_reason`):
 *
 *   input_tokens + cache_read_input_tokens + cache_creation_input_tokens + output_tokens
 *
 * That sum matches Claude Code's own `compact_boundary.compactMetadata.preTokens`
 * exactly. Intermediate streaming snapshots are NOT usable: their `input_tokens`
 * is inflated (observed 63,547 vs the final 55,126). Subagent transcripts have
 * their own windows and never count toward the main conversation.
 *
 * Window size resolution (matching Claude Code 2.1.352 and the user's rule):
 *   1. explicit override setting (`contextWindowTokens`)
 *   2. model ID with `[1m]` (any casing) → 1,000,000
 *   3. global CLAUDE_CODE_MAX_CONTEXT_TOKENS (settings files override process env)
 *   4. known official Claude models (native 1M families → 1M, others → 200K)
 *   5. default 200,000
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export type ContextWindowSource = 'override' | 'model1m' | 'env' | 'model-native' | 'default';

export interface ContextEnv {
  /** Raw CLAUDE_CODE_MAX_CONTEXT_TOKENS value (plain number or 500k / 1M). */
  maxContextTokens?: string | number;
  /** CLAUDE_CODE_DISABLE_1M_CONTEXT — turns `[1m]` models back into 200K (or env). */
  disable1m?: boolean | string;
}

export interface ResolvedContextWindow {
  tokens: number;
  source: ContextWindowSource;
}

export interface ContextStatus {
  usedTokens: number;
  totalTokens: number;
  percent: number;
  remainingTokens: number;
  model: string;
  source: ContextWindowSource;
  /** ISO timestamp of the last final main-agent response the count came from. */
  lastReplyAt?: string;
}

/** Minimal message shape needed to compute context usage. */
export interface ContextUsageSample {
  isUserMessage?: boolean;
  source?: 'main' | 'subagent';
  stopReason?: string;
  requestedModel?: string;
  model?: string;
  inputTokens?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  outputTokens?: number;
  timestamp?: string;
}

export interface ContextStatusOptions {
  env?: ContextEnv;
  overrideTokens?: number;
  /** Live `/compact` reset (`compactMetadata.postTokens`) newer than the last response. */
  resetTokens?: number | null;
  resetTsMs?: number;
  /** Model to use for the window when a reset is newer than any response. */
  fallbackModel?: string;
}

export type ContextLevel = 'ok' | 'warn' | 'danger';

export const DEFAULT_CONTEXT_WINDOW = 200_000;
export const ONE_MILLION_CONTEXT = 1_000_000;

function isTruthyFlag(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value !== 'string') return false;
  const v = value.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

/** Parse a token count such as 500000, "500000", "500k" or "1M". */
export function parseTokenCount(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
  }
  if (typeof value !== 'string') return null;
  const match = /^(\d+(?:\.\d+)?)\s*([kKmM])?$/.exec(value.trim());
  if (!match) return null;
  const n = Number(match[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const suffix = match[2] ? match[2].toLowerCase() : '';
  const multiplier = suffix === 'm' ? 1_000_000 : suffix === 'k' ? 1_000 : 1;
  const tokens = Math.floor(n * multiplier);
  return tokens > 0 ? tokens : null;
}

function isClaudeModelId(model: string): boolean {
  return model.includes('claude-');
}

/** Official Claude models that run with a 1M window by default. */
function isNative1mClaudeModel(model: string): boolean {
  const id = model.trim().toLowerCase();
  if (!id) return false;
  // Bare picker aliases resolve to current models (all 1M-capable).
  if (id === 'sonnet' || id === 'opus' || id === 'fable' || id === 'haiku') return true;
  if (/claude-fable-/.test(id)) return true;
  const sonnet = /claude-sonnet-(\d+)/.exec(id);
  if (sonnet && Number(sonnet[1]) >= 5) return true;
  const opus = /claude-opus-(\d+)(?:[-.](\d+))?/.exec(id);
  if (opus) {
    const major = Number(opus[1]);
    const minor = opus[2] !== undefined ? Number(opus[2]) : 0;
    if (major > 4 || (major === 4 && minor >= 7)) return true;
  }
  if (/claude-haiku-5[-.]5/.test(id)) return true;
  return false;
}

/** Resolve the total context window for a model ID. */
export function resolveContextWindow(
  modelId: string,
  env: ContextEnv = {},
  overrideTokens = 0,
): ResolvedContextWindow {
  const override = Number(overrideTokens);
  if (Number.isFinite(override) && override > 0) {
    return { tokens: Math.floor(override), source: 'override' };
  }

  const id = String(modelId ?? '').trim();
  const disable1m = isTruthyFlag(env.disable1m);

  if (!disable1m && /\[1m\]/i.test(id)) {
    return { tokens: ONE_MILLION_CONTEXT, source: 'model1m' };
  }

  const envTokens = parseTokenCount(env.maxContextTokens);
  if (envTokens !== null) {
    return { tokens: envTokens, source: 'env' };
  }

  if (!disable1m && isNative1mClaudeModel(id)) {
    return { tokens: ONE_MILLION_CONTEXT, source: 'model-native' };
  }
  if (isClaudeModelId(id)) {
    return { tokens: DEFAULT_CONTEXT_WINDOW, source: 'model-native' };
  }

  return { tokens: DEFAULT_CONTEXT_WINDOW, source: 'default' };
}

/** Context tokens carried by one assistant response's final snapshot. */
export function contextTokensOf(message: ContextUsageSample | null | undefined): number {
  if (!message) return 0;
  let total = 0;
  for (const raw of [
    message.inputTokens,
    message.cacheReadTokens,
    message.cacheCreationTokens,
    message.outputTokens,
  ]) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) total += n;
  }
  return total;
}

/**
 * Compute the current context-window status from a session's messages.
 * Returns null when no final main-agent response (and no compact reset) exists.
 */
export function computeContextStatus(
  messages: readonly ContextUsageSample[],
  options: ContextStatusOptions = {},
): ContextStatus | null {
  let lastFinal: ContextUsageSample | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || m.isUserMessage) continue;
    if (m.source === 'subagent') continue;
    if (!m.stopReason) continue;
    if (contextTokensOf(m) <= 0) continue;
    lastFinal = m;
    break;
  }

  const lastFinalTs = lastFinal?.timestamp ? new Date(lastFinal.timestamp).getTime() : NaN;
  const resetTokens = Number(options.resetTokens);
  const resetTsMs = Number(options.resetTsMs);
  const resetValid = Number.isFinite(resetTokens) && resetTokens > 0 && Number.isFinite(resetTsMs);
  const resetWins = resetValid
    && (!lastFinal || !Number.isFinite(lastFinalTs) || resetTsMs > lastFinalTs);

  if (!lastFinal && !resetWins) return null;

  const usedTokens = Math.floor(resetWins ? resetTokens : contextTokensOf(lastFinal));
  if (!(usedTokens > 0)) return null;

  const model = String(
    lastFinal?.requestedModel || lastFinal?.model || options.fallbackModel || '',
  ).trim();
  const resolved = resolveContextWindow(model, options.env || {}, options.overrideTokens || 0);
  const totalTokens = resolved.tokens;
  const percent = totalTokens > 0 ? (usedTokens / totalTokens) * 100 : 0;

  const status: ContextStatus = {
    usedTokens,
    totalTokens,
    percent,
    remainingTokens: Math.max(0, totalTokens - usedTokens),
    model,
    source: resolved.source,
  };
  if (lastFinal?.timestamp) status.lastReplyAt = lastFinal.timestamp;
  return status;
}

/** e.g. 12 → "12%", 6.17 → "6.2%". */
export function formatContextPercent(percent: number | null | undefined): string {
  const p = Number(percent);
  if (!Number.isFinite(p) || p <= 0) return '0%';
  const rounded = Math.round(p * 10) / 10;
  return (Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)) + '%';
}

/** Four-level-ish severity used for the status bar / panel progress bar. */
export function contextLevel(percent: number | null | undefined): ContextLevel {
  const p = Number(percent);
  if (!Number.isFinite(p)) return 'ok';
  if (p >= 90) return 'danger';
  if (p >= 80) return 'warn';
  return 'ok';
}

// ─── Claude settings env reader ──────────────────────────────

interface SettingsEnvCacheEntry {
  mtimeMs: number;
  size: number;
  env: Record<string, unknown> | null;
}

const settingsEnvCache = new Map<string, SettingsEnvCacheEntry>();

function readSettingsEnv(filePath: string): Record<string, unknown> | null {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    settingsEnvCache.delete(filePath);
    return null;
  }
  const cached = settingsEnvCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.env;
  }
  let env: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      && parsed.env && typeof parsed.env === 'object' && !Array.isArray(parsed.env)) {
      env = parsed.env as Record<string, unknown>;
    }
  } catch {
    env = null;
  }
  settingsEnvCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, env });
  return env;
}

export interface ReadContextEnvOptions {
  homeDir?: string;
  env?: Record<string, string | undefined>;
}

/**
 * Read the context-related env flags the way Claude Code sees them:
 * process env, then ~/.claude/settings.json, then the project's
 * .claude/settings.json and .claude/settings.local.json (higher priority last).
 */
export function readContextEnv(cwd?: string, options: ReadContextEnvOptions = {}): ContextEnv {
  const processEnv = options.env ?? process.env;
  let maxContextTokens: string | number | undefined = processEnv.CLAUDE_CODE_MAX_CONTEXT_TOKENS;
  let disable1m = isTruthyFlag(processEnv.CLAUDE_CODE_DISABLE_1M_CONTEXT);

  const home = options.homeDir || os.homedir();
  const files: string[] = [path.join(home, '.claude', 'settings.json')];
  if (cwd) {
    files.push(path.join(cwd, '.claude', 'settings.json'));
    files.push(path.join(cwd, '.claude', 'settings.local.json'));
  }

  for (const file of files) {
    const env = readSettingsEnv(file);
    if (!env) continue;
    const max = env.CLAUDE_CODE_MAX_CONTEXT_TOKENS;
    if (typeof max === 'string' || typeof max === 'number') {
      if (String(max).trim() !== '') maxContextTokens = max;
    }
    if (env.CLAUDE_CODE_DISABLE_1M_CONTEXT !== undefined) {
      disable1m = isTruthyFlag(env.CLAUDE_CODE_DISABLE_1M_CONTEXT);
    }
  }

  return { maxContextTokens, disable1m };
}