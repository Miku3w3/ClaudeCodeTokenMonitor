/**
 * Transcript replay: turn JSONL lines into per-message statistics.
 *
 * Streaming snapshots of one assistant response share `message.id` but have
 * different `uuid`s. We keep the snapshot with the largest output_tokens and
 * emit it once, at the position of that line, so turn timing stays sensible.
 */
import { parseLine } from '../parsers/TranscriptParser';
import { normalizeUsage, isBetterSnapshot, sameUsage, type NormalizedUsage } from './usage';
import { normalizeModelName, calculateCostDetail, convertCurrency } from '../model/pricing';
import { generationElapsedMs } from './speed';
import type { PerMessageStats, CustomModelConfig } from '../model/types';

interface ReplayEvent {
  event: NonNullable<ReturnType<typeof parseLine>>;
  order: number;
}

/** Where the lines came from: the main transcript or one subagent transcript. */
export interface TranscriptSource {
  kind: 'main' | 'subagent';
  agentId?: string;
  agentLabel?: string;
}

/** Parse JSONL lines into PerMessageStats[]. */
export function replayTranscriptLines(
  lines: string[],
  customModels: CustomModelConfig[] = [],
  source: TranscriptSource = { kind: 'main' },
): PerMessageStats[] {
  const events: ReplayEvent[] = [];
  let order = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const event = parseLine(line);
    if (!event) continue;
    events.push({ event, order: order++ });
  }

  const bestSnapshots = new Map<string, { usage: NormalizedUsage; order: number; stopReason?: string; requestedModel?: string }>();
  // First assistant line of each response tells when its first content block
  // started streaming (later block lines carry their own, later starts).
  const firstBlockStartByKey = new Map<string, number | null>();
  for (const { event, order: lineOrder } of events) {
    if (event.type !== 'assistant' || !event.usage) continue;
    const key = event.messageId || event.uuid;
    if (!key) continue;
    if (!firstBlockStartByKey.has(key)) {
      const start = typeof event.blockStartTs === 'number' && Number.isFinite(event.blockStartTs)
        ? event.blockStartTs
        : null;
      firstBlockStartByKey.set(key, start);
    }
    const usage = normalizeUsage(event.usage);
    const previous = bestSnapshots.get(key);
    // On identical token counts prefer the snapshot carrying stop_reason: that
    // is the final line of the response and the timestamp speed is measured at.
    const preferFinal = !previous || isBetterSnapshot(usage, previous.usage)
      || (Boolean(event.stopReason) && !previous.stopReason && sameUsage(usage, previous.usage));
    if (preferFinal) {
      bestSnapshots.set(key, {
        usage,
        order: lineOrder,
        stopReason: event.stopReason,
        requestedModel: event.requestedModel ?? previous?.requestedModel,
      });
    }
  }

  const result: PerMessageStats[] = [];
  const emitted = new Set<string>();
  let pendingTs: number | null = null;
  let turnAccumMs = 0;

  for (const { event, order: lineOrder } of events) {
    if (event.type === 'user') {
      result.push({
        uuid: event.uuid, timestamp: event.timestamp, isUserMessage: true,
        inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0,
        model: '', costCNY: 0, costKnown: true, thinkingTimeMs: null,
        source: source.kind, agentId: source.agentId, agentLabel: source.agentLabel,
      });
      pendingTs = new Date(event.timestamp).getTime();
      turnAccumMs = 0;
      continue;
    }

    if (event.type === 'tool_result') {
      pendingTs = new Date(event.timestamp).getTime();
      continue;
    }

    if (event.type !== 'assistant' || !event.usage) continue;
    const key = event.messageId || event.uuid;
    if (!key || emitted.has(key)) continue;
    const best = bestSnapshots.get(key);
    if (!best || best.order !== lineOrder) continue;
    emitted.add(key);

    const usage = best.usage;
    const model = normalizeModelName(event.model || 'unknown');
    const tsMs = new Date(event.timestamp).getTime();
    const detail = calculateCostDetail(
      model,
      usage,
      Number.isFinite(tsMs) ? tsMs : Date.now(),
      customModels,
    );
    const costCNY = detail.known ? convertCurrency(detail.amount, detail.currency, 'CNY') : 0;

    let thinkTime: number | null = null;
    const genStart = firstBlockStartByKey.get(key) ?? null;
    const elapsedMs = Number.isFinite(tsMs) ? generationElapsedMs(genStart, pendingTs, tsMs) : null;
    if (elapsedMs !== null) {
      // Generation time when the first block's stream start is known; otherwise
      // the request-start fallback (pendingTs, which includes the first-token wait).
      thinkTime = elapsedMs;
      turnAccumMs += thinkTime;
      pendingTs = tsMs;
    }

    result.push({
      uuid: event.uuid, messageId: key, timestamp: event.timestamp, isUserMessage: false,
      inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens, cacheCreationTokens: usage.cacheCreationTokens,
      model, requestedModel: best.requestedModel, costCNY, costNative: detail.amount, costCurrency: detail.currency,
      costKnown: detail.known, thinkingTimeMs: thinkTime,
      stopReason: best.stopReason,
      turnAiTimeMs: turnAccumMs,
      source: source.kind, agentId: source.agentId, agentLabel: source.agentLabel,
    });
  }

  return result;
}