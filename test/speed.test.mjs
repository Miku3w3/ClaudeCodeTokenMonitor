/**
 * Output speed: aggregated speeds (turn average of the latest completed turn
 * and session average), the timing definition shared by live polling and
 * historical replay, and the in-flight bookkeeping used for the live AI time.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const speed = require('../out/core/speed.js');
const { replayTranscriptLines } = require('../out/core/replay.js');
const { parseLine } = require('../out/parsers/TranscriptParser.js');
const pricing = require('../out/model/pricing.js');

const TEST_CATALOG = JSON.parse(
  fs.readFileSync(new URL('./fixtures/pricing.catalog.json', import.meta.url), 'utf-8')
);
pricing.setPricingCatalog(TEST_CATALOG);

function userLine(timestamp, text = 'hello') {
  return JSON.stringify({
    type: 'user', uuid: `user-${timestamp}`, sessionId: 's',
    timestamp, message: { role: 'user', content: text },
  });
}

function toolResultLine(timestamp) {
  return JSON.stringify({
    type: 'user', uuid: `tool-${timestamp}`, sessionId: 's', timestamp,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] },
  });
}

function assistantLine({ uuid, messageId, timestamp, usage, stopReason, model = 'deepseek-v4.1-flash-1017', thinkingDurationMs, toolInputStreamMs }) {
  const message = { id: messageId, role: 'assistant', model, usage };
  if (stopReason) message.stop_reason = stopReason;
  const obj = { type: 'assistant', uuid, sessionId: 's', timestamp, message };
  if (thinkingDurationMs !== undefined) obj.thinkingDurationMs = thinkingDurationMs;
  if (toolInputStreamMs !== undefined) obj.toolInputStreamMs = toolInputStreamMs;
  return JSON.stringify(obj);
}

// Plain SpeedSample fixtures for the aggregation helpers.
const U = { isUserMessage: true, outputTokens: 0, source: 'main' };
const SUB_U = { isUserMessage: true, outputTokens: 0, source: 'subagent' };
const A = (outputTokens, thinkingTimeMs, stopReason, source = 'main') =>
  ({ outputTokens, thinkingTimeMs, stopReason, source });

test('computeSpeed rejects zero output and non-positive durations', () => {
  assert.equal(speed.computeSpeed(1000, 2000), 500);
  assert.equal(speed.computeSpeed(100, 500), 200);
  assert.equal(speed.computeSpeed(0, 2000), null);
  assert.equal(speed.computeSpeed(100, 0), null);
  assert.equal(speed.computeSpeed(100, -5), null);
  assert.equal(speed.computeSpeed(NaN, 1000), null);
  assert.equal(speed.computeSpeed(100, Infinity), null);
});

test('formatSpeed prints token/s and a dash for unknown values', () => {
  assert.equal(speed.formatSpeed(350.4), '350 token/s');
  assert.equal(speed.formatSpeed(5.26), '5.3 token/s');
  assert.equal(speed.formatSpeed(null), '—');
  assert.equal(speed.formatSpeed(undefined), '—');
  assert.equal(speed.formatSpeed(0), '—');
  assert.equal(speed.formatSpeed(NaN), '—');
});

test('snapshotElapsedMs measures from request start and tolerates unknown starts', () => {
  assert.equal(speed.snapshotElapsedMs(1000, 4000), 3000);
  assert.equal(speed.snapshotElapsedMs(4000, 1000), 0); // clock skew never goes negative
  assert.equal(speed.snapshotElapsedMs(null, 4000), null);
  assert.equal(speed.snapshotElapsedMs(1000, NaN), null);
});

test('generationElapsedMs prefers the first-block start and falls back to request start', () => {
  const user = new Date('2026-10-21T01:00:00.000Z').getTime();
  const firstBlock = new Date('2026-10-21T01:00:03.000Z').getTime();
  const finalTs = new Date('2026-10-21T01:00:08.000Z').getTime();
  // First block started at 00:03: 5 s of generation, the 3 s wait is excluded.
  assert.equal(speed.generationElapsedMs(firstBlock, user, finalTs), 5000);
  // No duration field on the first block: fall back to request start (8 s).
  assert.equal(speed.generationElapsedMs(null, user, finalTs), 8000);
  // A non-positive generation span falls back too.
  assert.equal(speed.generationElapsedMs(finalTs, user, finalTs), 8000);
  // Neither start known, or an invalid snapshot timestamp → null.
  assert.equal(speed.generationElapsedMs(null, null, finalTs), null);
  assert.equal(speed.generationElapsedMs(firstBlock, user, NaN), null);
});

test('parseLine derives blockStartTs from thinkingDurationMs / toolInputStreamMs', () => {
  const ts = '2026-10-21T01:00:05.000Z';
  const tsMs = new Date(ts).getTime();
  const thinking = parseLine(assistantLine({
    uuid: 'a1', messageId: 'm1', timestamp: ts,
    usage: { input_tokens: 10, output_tokens: 0 }, thinkingDurationMs: 3000,
  }));
  assert.equal(thinking.blockStartTs, tsMs - 3000);
  const tool = parseLine(assistantLine({
    uuid: 'a2', messageId: 'm1', timestamp: ts,
    usage: { input_tokens: 10, output_tokens: 0 }, toolInputStreamMs: 1200,
  }));
  assert.equal(tool.blockStartTs, tsMs - 1200);
  // Text-only block (no duration field) or zero duration → no start.
  const textOnly = parseLine(assistantLine({
    uuid: 'a3', messageId: 'm2', timestamp: ts,
    usage: { input_tokens: 10, output_tokens: 0 },
  }));
  assert.equal(textOnly.blockStartTs, undefined);
  const zero = parseLine(assistantLine({
    uuid: 'a4', messageId: 'm3', timestamp: ts,
    usage: { input_tokens: 10, output_tokens: 0 }, thinkingDurationMs: 0,
  }));
  assert.equal(zero.blockStartTs, undefined);
});

test('parseLine carries stop_reason only when present', () => {
  const finalEvent = parseLine(assistantLine({
    uuid: 'a1', messageId: 'm1', timestamp: '2026-10-21T01:00:05.000Z',
    usage: { input_tokens: 10, output_tokens: 20 }, stopReason: 'end_turn',
  }));
  assert.equal(finalEvent.stopReason, 'end_turn');
  const partialEvent = parseLine(assistantLine({
    uuid: 'a2', messageId: 'm2', timestamp: '2026-10-21T01:00:05.000Z',
    usage: { input_tokens: 10, output_tokens: 1 },
  }));
  assert.equal(partialEvent.stopReason, undefined);
});

test('replay measures generation time from the first block start to the final snapshot', () => {
  // User message at 01:00:00, but the first thinking block only started
  // streaming at 01:00:02 (line stamped 01:00:05 with a 3 s duration). The
  // final snapshot lands at 01:00:07 → 5 s of generation for 100 tokens.
  const lines = [
    userLine('2026-10-21T01:00:00.000Z'),
    assistantLine({
      uuid: 'g1', messageId: 'm1', timestamp: '2026-10-21T01:00:05.000Z',
      usage: { input_tokens: 100, output_tokens: 0 }, thinkingDurationMs: 3000,
    }),
    assistantLine({
      uuid: 'g2', messageId: 'm1', timestamp: '2026-10-21T01:00:07.000Z',
      usage: { input_tokens: 100, output_tokens: 100 }, stopReason: 'end_turn',
    }),
  ];
  const msgs = replayTranscriptLines(lines);
  const msg = msgs.filter((m) => !m.isUserMessage)[0];
  assert.equal(msg.thinkingTimeMs, 5000);
  assert.equal(speed.averageSpeedOfMessages(msgs), 20);
  assert.equal(speed.lastCompletedTurnSpeed(msgs), 20);

  // Later block lines carry their own (later) blockStartTs and must not move
  // the start: the first line decides.
  const laterBlock = [
    userLine('2026-10-21T01:00:00.000Z'),
    assistantLine({
      uuid: 'h1', messageId: 'm2', timestamp: '2026-10-21T01:00:04.000Z',
      usage: { input_tokens: 100, output_tokens: 0 }, toolInputStreamMs: 1000,
    }),
    assistantLine({
      uuid: 'h2', messageId: 'm2', timestamp: '2026-10-21T01:00:06.000Z',
      usage: { input_tokens: 100, output_tokens: 0 }, thinkingDurationMs: 1500,
    }),
    assistantLine({
      uuid: 'h3', messageId: 'm2', timestamp: '2026-10-21T01:00:08.000Z',
      usage: { input_tokens: 100, output_tokens: 80 }, stopReason: 'end_turn',
    }),
  ];
  // First block began at 01:00:03 → 5 s to 01:00:08 = 16 token/s.
  assert.equal(replayTranscriptLines(laterBlock).filter((m) => !m.isUserMessage)[0].thinkingTimeMs, 5000);

  // A text-first response (first line has no duration field) keeps the old
  // request-start definition even if a later block line carries a duration.
  const textFirst = [
    userLine('2026-10-21T01:00:00.000Z'),
    assistantLine({
      uuid: 'k1', messageId: 'm3', timestamp: '2026-10-21T01:00:03.000Z',
      usage: { input_tokens: 100, output_tokens: 0 },
    }),
    assistantLine({
      uuid: 'k2', messageId: 'm3', timestamp: '2026-10-21T01:00:06.000Z',
      usage: { input_tokens: 100, output_tokens: 0 }, thinkingDurationMs: 2000,
    }),
    assistantLine({
      uuid: 'k3', messageId: 'm3', timestamp: '2026-10-21T01:00:08.000Z',
      usage: { input_tokens: 100, output_tokens: 80 }, stopReason: 'end_turn',
    }),
  ];
  assert.equal(replayTranscriptLines(textFirst).filter((m) => !m.isUserMessage)[0].thinkingTimeMs, 8000);
});

test('related replay timing across a tool result uses each response first block', () => {
  const lines = [
    userLine('2026-10-21T01:00:00.000Z'),
    assistantLine({
      uuid: 'r1', messageId: 'm1', timestamp: '2026-10-21T01:00:04.000Z',
      usage: { input_tokens: 100, output_tokens: 0 }, thinkingDurationMs: 2000,
    }),
    assistantLine({
      uuid: 'r2', messageId: 'm1', timestamp: '2026-10-21T01:00:06.000Z',
      usage: { input_tokens: 100, output_tokens: 50 }, stopReason: 'tool_use',
    }),
    toolResultLine('2026-10-21T01:00:07.000Z'),
    assistantLine({
      uuid: 'r3', messageId: 'm2', timestamp: '2026-10-21T01:00:12.000Z',
      usage: { input_tokens: 100, output_tokens: 0 }, toolInputStreamMs: 1000,
    }),
    assistantLine({
      uuid: 'r4', messageId: 'm2', timestamp: '2026-10-21T01:00:13.000Z',
      usage: { input_tokens: 100, output_tokens: 50 }, stopReason: 'end_turn',
    }),
  ];
  const msgs = replayTranscriptLines(lines).filter((m) => !m.isUserMessage);
  // m1: first block started 01:00:02 → 4 s. m2: first block started 01:00:11 → 2 s.
  assert.equal(msgs[0].thinkingTimeMs, 4000);
  assert.equal(msgs[1].thinkingTimeMs, 2000);
  // 100 tokens over 6 s of generation.
  assert.equal(speed.averageSpeedOfMessages(msgs), 100 / 6);
  assert.equal(speed.lastCompletedTurnSpeed(msgs), 100 / 6);
});

test('replay measures response time from request start to the final snapshot', () => {
  const lines = [
    userLine('2026-10-21T01:00:00.000Z'),
    assistantLine({
      uuid: 's1', messageId: 'm1', timestamp: '2026-10-21T01:00:02.000Z',
      usage: { input_tokens: 100, output_tokens: 0 },
    }),
    assistantLine({
      uuid: 's2', messageId: 'm1', timestamp: '2026-10-21T01:00:05.000Z',
      usage: { input_tokens: 100, cache_read_input_tokens: 50, output_tokens: 100 }, stopReason: 'end_turn',
    }),
    toolResultLine('2026-10-21T01:00:06.000Z'),
    assistantLine({
      uuid: 's3', messageId: 'm2', timestamp: '2026-10-21T01:00:08.000Z',
      usage: { input_tokens: 200, output_tokens: 40 }, stopReason: 'tool_use',
    }),
  ];
  const msgs = replayTranscriptLines(lines);
  const assistants = msgs.filter((m) => !m.isUserMessage);
  assert.equal(assistants.length, 2);

  // m1: request start 00 → final snapshot 05 = 5s, 100 tokens → 20 token/s.
  assert.equal(assistants[0].thinkingTimeMs, 5000);
  assert.equal(assistants[0].stopReason, 'end_turn');
  // m2: measured from the tool result at 06, not from the previous assistant.
  assert.equal(assistants[1].thinkingTimeMs, 2000);
  assert.equal(assistants[1].stopReason, 'tool_use');

  // The second turn is still running (last main response is tool_use), so the
  // turn average is null while the current and session totals already count m2.
  assert.equal(speed.lastCompletedTurnSpeed(msgs), null);
  assert.equal(speed.turnSpeedOfMessages(msgs), 20);
  assert.equal(speed.averageSpeedOfMessages(msgs), 20);
});

test('an equal-count final snapshot (stop_reason) wins over the earlier streaming line', () => {
  const lines = [
    userLine('2026-10-21T01:00:00.000Z'),
    assistantLine({
      uuid: 't1', messageId: 'mt', timestamp: '2026-10-21T01:00:02.000Z',
      usage: { input_tokens: 10, output_tokens: 50 },
    }),
    assistantLine({
      uuid: 't2', messageId: 'mt', timestamp: '2026-10-21T01:00:04.000Z',
      usage: { input_tokens: 10, output_tokens: 50 }, stopReason: 'end_turn',
    }),
  ];
  const msg = replayTranscriptLines(lines).filter((m) => !m.isUserMessage)[0];
  assert.equal(msg.timestamp, '2026-10-21T01:00:04.000Z');
  assert.equal(msg.thinkingTimeMs, 4000);
  assert.equal(msg.stopReason, 'end_turn');
  assert.equal(speed.lastCompletedTurnSpeed(replayTranscriptLines(lines)), 12.5);
});

test('turn and session averages only use responses with usable timing', () => {
  const lines = [
    userLine('2026-10-21T01:00:00.000Z'),
    assistantLine({
      uuid: 'u1', messageId: 'm1', timestamp: '2026-10-21T01:00:05.000Z',
      usage: { input_tokens: 10, output_tokens: 100 }, stopReason: 'end_turn',
    }),
    userLine('2026-10-21T01:01:00.000Z', 'second turn'),
    assistantLine({
      uuid: 'u2', messageId: 'm2', timestamp: '2026-10-21T01:01:04.000Z',
      usage: { input_tokens: 10, output_tokens: 0 }, stopReason: 'end_turn',
    }),
    toolResultLine('2026-10-21T01:01:05.000Z'),
    assistantLine({
      uuid: 'u3', messageId: 'm3', timestamp: '2026-10-21T01:01:07.000Z',
      usage: { input_tokens: 10, output_tokens: 30 }, stopReason: 'end_turn',
    }),
  ];
  const msgs = replayTranscriptLines(lines);
  // Session: (100 + 30) tokens over (5s + 2s) = 18.57 token/s; the zero-output
  // response contributes nothing.
  assert.ok(Math.abs(speed.averageSpeedOfMessages(msgs) - (130 / 7)) < 1e-9);
  // Turn 2 started at 01:01:00 and ended with m3: 30 tokens over 2s = 15 token/s.
  assert.ok(Math.abs(speed.turnSpeedOfMessages(msgs) - 15) < 1e-9);
  assert.equal(speed.lastCompletedTurnSpeed(msgs), 15);
});

test('lastCompletedTurnSpeed keeps the previous turn while a turn is running', () => {
  // Turn 1 finished; a new user message opened turn 2 but nothing landed yet.
  assert.equal(speed.lastCompletedTurnSpeed([U, A(100, 5000, 'end_turn'), U]), 20);
  // Turn 2 in progress (main still waiting for tools): previous turn stays.
  assert.equal(speed.lastCompletedTurnSpeed([U, A(100, 5000, 'end_turn'), U, A(50, 1000, 'tool_use')]), 20);
  // In-flight streaming snapshot (no stop_reason) neither ends a turn nor
  // pollutes the averages.
  const streaming = [U, A(100, 5000, 'end_turn'), U, A(40, 1000, 'tool_use'), { outputTokens: 1, thinkingTimeMs: 700, source: 'main' }];
  assert.equal(speed.lastCompletedTurnSpeed(streaming), 20);
  // Session average counts completed responses only: (100+40) / (5s+1s).
  assert.ok(Math.abs(speed.averageSpeedOfMessages(streaming) - (140 / 6)) < 1e-9);
  // Current-turn totals: only the finished tool_use response of turn 2.
  assert.deepEqual(speed.turnTotalsOfMessages(streaming), { outputTokens: 40, durationMs: 1000, speed: 40 });
  // Turn 2 ends with a final non-tool_use response: its own average replaces turn 1.
  assert.equal(
    speed.lastCompletedTurnSpeed([U, A(100, 5000, 'end_turn'), U, A(50, 1000, 'tool_use'), A(100, 1000, 'end_turn')]),
    75,
  );
  // A new user message closes an interrupted turn (last main response tool_use).
  assert.equal(speed.lastCompletedTurnSpeed([U, A(100, 5000, 'end_turn'), U, A(40, 1000, 'tool_use'), U]), 40);
  // Subagent prompts are not turn boundaries, and subagent responses belong to
  // the turn that spawned them.
  assert.equal(speed.lastCompletedTurnSpeed([U, A(60, 1000, 'end_turn'), A(40, 1000, 'end_turn', 'subagent')]), 50);
  assert.equal(speed.lastCompletedTurnSpeed([U, A(100, 5000, 'end_turn'), U, SUB_U, A(50, 1000, 'tool_use')]), 20);
  // Nothing finished yet.
  assert.equal(speed.lastCompletedTurnSpeed([U]), null);
  assert.equal(speed.lastCompletedTurnSpeed([U, A(50, 1000, 'tool_use')]), null);
  assert.equal(speed.lastCompletedTurnSpeed([U, { outputTokens: 1, thinkingTimeMs: 500, source: 'main' }]), null);
});

test('averageSpeedByModel averages each model over its completed responses', () => {
  const msgs = [
    { isUserMessage: true, outputTokens: 0, source: 'main' },
    { outputTokens: 100, thinkingTimeMs: 1000, stopReason: 'end_turn', source: 'main', model: 'model-a' },
    { outputTokens: 300, thinkingTimeMs: 1000, stopReason: 'tool_use', source: 'main', model: 'model-a' },
    { outputTokens: 50, thinkingTimeMs: 2000, stopReason: 'end_turn', source: 'subagent', model: 'model-b' },
    { outputTokens: 1, thinkingTimeMs: 900, source: 'main', model: 'model-c' }, // in-flight snapshot
    { outputTokens: 80, thinkingTimeMs: 200, stopReason: 'end_turn', source: 'main' }, // no model name
  ];
  const byModel = speed.averageSpeedByModel(msgs);
  assert.equal(byModel.get('model-a'), 200); // (100 + 300) tokens / 2 s
  assert.equal(byModel.get('model-b'), 25); // 50 tokens / 2 s, subagent included
  assert.equal(byModel.has('model-c'), false); // in-flight snapshot ignored
  assert.equal(byModel.size, 2);
});

test('resolveInFlight reports the in-flight request start and newest counted snapshot', () => {
  const ts = (s) => new Date(s).getTime();
  const user = { isUserMessage: true, outputTokens: 0, timestamp: '2026-12-20T00:00:00.000Z' };
  const done = { outputTokens: 100, stopReason: 'tool_use', timestamp: '2026-12-20T00:00:05.000Z', messageId: 'm1' };
  const streaming = { outputTokens: 1, timestamp: '2026-12-20T00:00:08.000Z', messageId: 'm2' };
  const lookup = (nowMs, pendingUserTs, starts = {}) => ({
    nowMs, pendingUserTs, staleMs: 300000, requestStartFor: (k) => starts[k] ?? null,
  });

  // No assistant response yet: request started at the user message.
  assert.deepEqual(
    speed.resolveInFlight([user], lookup(ts('2026-12-20T00:00:02.000Z'), ts('2026-12-20T00:00:00.000Z'))),
    { elapsedMs: 2000, requestStartMs: ts('2026-12-20T00:00:00.000Z'), lastSnapshotTsMs: null },
  );
  // Finished main response, nothing pending: idle.
  assert.equal(speed.resolveInFlight([user, done], lookup(ts('2026-12-20T00:00:06.000Z'), ts('2026-12-20T00:00:00.000Z'))), null);
  // Tool result after the finished response, next request not landed yet.
  assert.deepEqual(
    speed.resolveInFlight([user, done], lookup(ts('2026-12-20T00:00:08.000Z'), ts('2026-12-20T00:00:06.000Z'))),
    { elapsedMs: 2000, requestStartMs: ts('2026-12-20T00:00:06.000Z'), lastSnapshotTsMs: null },
  );
  // Streaming snapshot landed: request start comes from the bookkeeping map.
  assert.deepEqual(
    speed.resolveInFlight([user, done, streaming], lookup(ts('2026-12-20T00:00:10.000Z'), ts('2026-12-20T00:00:06.000Z'), { m2: ts('2026-12-20T00:00:06.000Z') })),
    { elapsedMs: 4000, requestStartMs: ts('2026-12-20T00:00:06.000Z'), lastSnapshotTsMs: ts('2026-12-20T00:00:08.000Z') },
  );
  // No bookkeeping entry for the streaming message: its request start is
  // unknown (thinkingTimeMs is generation time now, not a request-start delta).
  assert.equal(
    speed.resolveInFlight([user, done, { ...streaming, thinkingTimeMs: 3000 }], lookup(ts('2026-12-20T00:00:10.000Z'), ts('2026-12-20T00:00:06.000Z'))),
    null,
  );
  // Subagent messages are ignored: main finished → idle.
  const sub = { outputTokens: 50, stopReason: 'end_turn', timestamp: '2026-12-20T00:00:07.000Z', messageId: 's1', source: 'subagent' };
  assert.equal(speed.resolveInFlight([user, done, sub], lookup(ts('2026-12-20T00:00:08.000Z'), ts('2026-12-20T00:00:00.000Z'))), null);
  // Stale response is no longer generating.
  assert.equal(
    speed.resolveInFlight([user, done, streaming], lookup(ts('2026-12-20T00:10:00.000Z'), ts('2026-12-20T00:00:06.000Z'), { m2: ts('2026-12-20T00:00:06.000Z') })),
    null,
  );
});

test('liveTurnAiTimeMs only ticks once a snapshot has landed', () => {
  const t0 = 1_000_000;
  const state = (over) => ({ elapsedMs: 1000, requestStartMs: t0, lastSnapshotTsMs: null, ...over });
  // Idle: exact accumulated value only.
  assert.equal(speed.liveTurnAiTimeMs(4200, t0 + 9999, null), 4200);
  // Waiting for the first token (new request or new turn, no snapshot yet): stays put.
  assert.equal(speed.liveTurnAiTimeMs(1000, t0 + 3500, state()), 1000);
  assert.equal(speed.liveTurnAiTimeMs(0, t0 + 3500, state()), 0);
  // After a snapshot landed: counted from that snapshot's timestamp.
  assert.equal(speed.liveTurnAiTimeMs(4000, t0 + 5000, state({ lastSnapshotTsMs: t0 + 4000 })), 5000);
  // Clock skew / invalid input never subtracts time.
  assert.equal(speed.liveTurnAiTimeMs(4000, t0 + 1000, state({ lastSnapshotTsMs: t0 + 4000 })), 4000);
  assert.equal(speed.liveTurnAiTimeMs(NaN, t0 + 3000, null), 0);
});