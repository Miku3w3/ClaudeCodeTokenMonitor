/**
 * Output-speed helpers (tokens per second).
 *
 * Claude Code only writes the final `output_tokens` at the end of a response;
 * intermediate streaming snapshots carry 0 or 1. Speed is therefore aggregated
 * from completed responses only:
 *
 *   speed = Σ output_tokens ÷ Σ generation time
 *
 * Generation time runs from the moment the first content block starts
 * streaming (reconstructed from the first snapshot line's duration field:
 * `timestamp − thinkingDurationMs` or `− toolInputStreamMs`) to the final
 * snapshot, so it excludes the network / prefill wait for the first token.
 * Responses whose first block has no duration field fall back to the older
 * request-start definition (the timestamp of the preceding real user message,
 * tool result or previous assistant response). Live polling and historical
 * replay share this definition. Two aggregates are shown in the UI:
 *
 *   - turn average: the most recent completed turn. A turn runs from a
 *     main-agent real user message (subagent prompts and tool results do not
 *     start one) until the main agent ends it with a final response whose
 *     stop_reason is not `tool_use`. While a turn is still running the previous
 *     completed turn's average stays on screen and is replaced the moment the
 *     running turn finishes.
 *   - session average: every completed response in the session.
 *
 * The in-flight helpers below (resolveInFlight / liveTurnAiTimeMs) drive the
 * real-time AI working time of the current turn while a response streams. They
 * only count generation time as well: the AI time does not tick while waiting
 * for the first token and resumes ticking from the newest snapshot once a
 * content block has landed.
 */

/** Tokens per second, or null when there is nothing meaningful to divide. */
export function computeSpeed(outputTokens: number, durationMs: number): number | null {
  if (!Number.isFinite(outputTokens) || !Number.isFinite(durationMs)) return null;
  if (outputTokens <= 0 || durationMs <= 0) return null;
  const speed = outputTokens / (durationMs / 1000);
  return Number.isFinite(speed) ? speed : null;
}

/** e.g. `350 token/s`; `null`/`undefined`/non-positive → `—`. */
export function formatSpeed(tokensPerSecond: number | null | undefined): string {
  if (tokensPerSecond === null || tokensPerSecond === undefined) return '—';
  if (!Number.isFinite(tokensPerSecond) || tokensPerSecond <= 0) return '—';
  const value = tokensPerSecond >= 10
    ? Math.round(tokensPerSecond)
    : Math.round(tokensPerSecond * 10) / 10;
  return `${value} token/s`;
}

/**
 * Elapsed time from a request start to a snapshot (ms), or null when the start
 * is unknown. Clamped at 0 so clock skew never produces a negative duration.
 */
export function snapshotElapsedMs(requestStartMs: number | null, snapshotTsMs: number): number | null {
  if (requestStartMs === null || !Number.isFinite(requestStartMs) || !Number.isFinite(snapshotTsMs)) return null;
  return Math.max(0, snapshotTsMs - requestStartMs);
}

/**
 * Generation time of a snapshot (ms): from the first content block's stream
 * start when that is known (positive), otherwise from the request start — the
 * older definition that includes the wait for the first token. Null when
 * neither start is usable.
 */
export function generationElapsedMs(
  genStartMs: number | null,
  requestStartMs: number | null,
  snapshotTsMs: number,
): number | null {
  const gen = snapshotElapsedMs(genStartMs, snapshotTsMs);
  if (gen !== null && gen > 0) return gen;
  return snapshotElapsedMs(requestStartMs, snapshotTsMs);
}

/** Minimal shape needed to aggregate speed from per-message stats. */
export interface SpeedSample {
  isUserMessage?: boolean;
  outputTokens: number;
  thinkingTimeMs?: number | null;
  /** `message.stop_reason`; absent while a response is still streaming. */
  stopReason?: string;
  /** Where the message came from; subagent messages never start or end a turn. */
  source?: string;
  /** Model name (used for the per-model session average). */
  model?: string;
}

interface SpeedTotals {
  outputTokens: number;
  durationMs: number;
}

function isTurnStart(m: SpeedSample): boolean {
  return Boolean(m.isUserMessage) && m.source !== 'subagent';
}

/** Add one finished response with usable timing to the totals. */
function addSample(m: SpeedSample, totals: SpeedTotals): void {
  if (m.isUserMessage) return;
  if (!m.stopReason) return; // in-flight streaming snapshot — not a finished response
  const tokens = Number(m.outputTokens);
  const ms = Number(m.thinkingTimeMs);
  if (!Number.isFinite(tokens) || tokens <= 0) return;
  if (!Number.isFinite(ms) || ms <= 0) return;
  totals.outputTokens += tokens;
  totals.durationMs += ms;
}

function sumSpeedSamples(samples: Iterable<SpeedSample>): number | null {
  const totals: SpeedTotals = { outputTokens: 0, durationMs: 0 };
  for (const m of samples) addSample(m, totals);
  return computeSpeed(totals.outputTokens, totals.durationMs);
}

/** Session / group average: sum(output tokens) ÷ sum(generation time) over completed responses. */
export function averageSpeedOfMessages(messages: readonly SpeedSample[]): number | null {
  return sumSpeedSamples(messages);
}

/**
 * Session average speed per model: for each model, Σ output tokens ÷ Σ
 * generation time over that model's completed responses (main + subagent).
 * Models without a usable completed response are absent from the map.
 */
export function averageSpeedByModel(messages: readonly SpeedSample[]): Map<string, number | null> {
  const totals = new Map<string, SpeedTotals>();
  for (const m of messages) {
    if (m.isUserMessage || !m.stopReason || !m.model) continue;
    const tokens = Number(m.outputTokens);
    const ms = Number(m.thinkingTimeMs);
    if (!Number.isFinite(tokens) || tokens <= 0) continue;
    if (!Number.isFinite(ms) || ms <= 0) continue;
    const t = totals.get(m.model) || { outputTokens: 0, durationMs: 0 };
    t.outputTokens += tokens;
    t.durationMs += ms;
    totals.set(m.model, t);
  }
  const result = new Map<string, number | null>();
  for (const [model, t] of totals) result.set(model, computeSpeed(t.outputTokens, t.durationMs));
  return result;
}

/** Start index of the current turn: right after the last main-agent real user message. */
function currentTurnStart(messages: readonly SpeedSample[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (isTurnStart(messages[i])) return i + 1;
  }
  return 0;
}

/** Totals of the current (possibly still running) turn's completed responses. */
export interface TurnTotals {
  outputTokens: number;
  durationMs: number;
  speed: number | null;
}

/** Totals of the current turn's finished responses (the personal live view adds the in-flight share). */
export function turnTotalsOfMessages(messages: readonly SpeedSample[]): TurnTotals {
  const totals: SpeedTotals = { outputTokens: 0, durationMs: 0 };
  for (const m of messages.slice(currentTurnStart(messages))) addSample(m, totals);
  return {
    outputTokens: totals.outputTokens,
    durationMs: totals.durationMs,
    speed: computeSpeed(totals.outputTokens, totals.durationMs),
  };
}

/** Average output speed of the current turn's finished responses so far. */
export function turnSpeedOfMessages(messages: readonly SpeedSample[]): number | null {
  return turnTotalsOfMessages(messages).speed;
}

/**
 * Did the main agent finish this turn? The newest main-agent response must be
 * a final snapshot (has `stop_reason`) that is not waiting for tools.
 */
function turnCompleted(samples: readonly SpeedSample[]): boolean {
  for (let i = samples.length - 1; i >= 0; i--) {
    const m = samples[i];
    if (m.isUserMessage || m.source === 'subagent') continue;
    return Boolean(m.stopReason) && m.stopReason !== 'tool_use';
  }
  return false;
}

/**
 * Average speed of the most recent completed turn, or null when no turn has
 * finished yet. A turn starts at each main-agent real user message. Every turn
 * followed by another user message counts as complete (even if it was
 * interrupted mid-tool); the newest turn is complete only once the main agent
 * ended it with a response whose stop_reason is not `tool_use`. While a turn is
 * still running this keeps returning the previous completed turn's average,
 * which is replaced the moment the running turn finishes.
 */
export function lastCompletedTurnSpeed(messages: readonly SpeedSample[]): number | null {
  const starts: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (isTurnStart(messages[i])) starts.push(i);
  }
  const bounds: Array<[number, number]> = [];
  if (starts.length === 0) {
    bounds.push([0, messages.length]);
  } else {
    for (let k = 0; k < starts.length; k++) {
      bounds.push([starts[k], k + 1 < starts.length ? starts[k + 1] : messages.length]);
    }
  }
  for (let k = bounds.length - 1; k >= 0; k--) {
    const [begin, end] = bounds[k];
    const slice = messages.slice(begin, end);
    const isLast = k === bounds.length - 1;
    if (isLast && !turnCompleted(slice)) continue;
    const speed = sumSpeedSamples(slice);
    if (speed !== null) return speed;
  }
  return null;
}

// ─── In-flight (generating) state ───────────────────────────────

/** Minimal message shape needed to decide whether a main-agent response is in flight. */
export interface InFlightSample extends SpeedSample {
  uuid?: string;
  messageId?: string;
  timestamp?: string;
}

export interface InFlightLookup {
  /** Current clock (ms since epoch). */
  nowMs: number;
  /** Timestamp of the newest user message / tool result (request-start candidate), or null. */
  pendingUserTs: number | null;
  /** Timestamp the request for this message key started, or null when unknown. */
  requestStartFor: (key: string) => number | null;
  /** Responses older than this without finishing no longer count as generating. */
  staleMs: number;
}

export interface InFlightState {
  /** Time since the in-flight request started (ms). */
  elapsedMs: number;
  /** Epoch ms when the in-flight request started. */
  requestStartMs: number;
  /** Timestamp of the newest snapshot already counted for the in-flight response, or null before its first snapshot. */
  lastSnapshotTsMs: number | null;
}

/**
 * Is a main-agent response currently being generated? Mirrors the live
 * bookkeeping: the last main message without `stop_reason` is streaming; a
 * finished main response followed by a user message or tool result means the
 * next request has started and nothing has landed yet. Subagent messages never
 * count. Returns null when idle, when the pending response is stale, or when a
 * streaming response's request start is unknown.
 */
export function resolveInFlight(list: readonly InFlightSample[], lookup: InFlightLookup): InFlightState | null {
  if (list.length === 0 || lookup.pendingUserTs === null) return null;
  let lastMain: InFlightSample | undefined;
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (m.isUserMessage || m.source === 'subagent') continue;
    lastMain = m;
    break;
  }
  let requestStart: number | null = null;
  let lastSnapshotTs: number | null = null;
  if (lastMain) {
    const lastTs = lastMain.timestamp ? new Date(lastMain.timestamp).getTime() : NaN;
    const pendingAfter = Number.isFinite(lastTs) && lookup.pendingUserTs > lastTs + 1;
    if (lastMain.stopReason && !pendingAfter) return null; // finished, idle
    if (!lastMain.stopReason) {
      const key = lastMain.messageId || lastMain.uuid || '';
      requestStart = key ? lookup.requestStartFor(key) : null;
      if (Number.isFinite(lastTs)) lastSnapshotTs = lastTs;
    } else {
      // A user message or tool_result arrived after the last finished response.
      requestStart = lookup.pendingUserTs;
    }
  } else {
    // No assistant response yet in this session — waiting for the first one.
    requestStart = lookup.pendingUserTs;
  }
  if (requestStart === null || !Number.isFinite(requestStart)) return null;
  const elapsedMs = lookup.nowMs - requestStart;
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs > lookup.staleMs) return null;
  return { elapsedMs, requestStartMs: requestStart, lastSnapshotTsMs: lastSnapshotTs };
}

/**
 * Real-time AI working time for the current turn: the accumulated generation
 * time of the finished snapshots plus the time the in-flight response has been
 * generating since its newest counted snapshot. Before the first snapshot of
 * the response lands (still waiting for the first token) nothing is added, so
 * the clock stays put; once a content block lands it jumps and keeps ticking.
 * Once the response finishes and `inFlight` becomes null this settles on the
 * exact accumulated value.
 */
export function liveTurnAiTimeMs(accumulatedMs: number, nowMs: number, inFlight: InFlightState | null): number {
  const base = Number.isFinite(accumulatedMs) && accumulatedMs > 0 ? accumulatedMs : 0;
  if (!inFlight || inFlight.lastSnapshotTsMs === null) return base;
  const extra = Number.isFinite(nowMs) && Number.isFinite(inFlight.lastSnapshotTsMs)
    ? Math.max(0, nowMs - inFlight.lastSnapshotTsMs)
    : 0;
  return base + extra;
}