/**
 * Context-window helpers: context token counting (final main-agent snapshot),
 * `[1m]` / env / official-model window resolution, /compact reset, settings
 * env reading, and transcript parsing of `requestedModel` / compact_boundary.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ctx = require('../out/core/contextWindow.js');
const { parseLine } = require('../out/parsers/TranscriptParser.js');
const { replayTranscriptLines } = require('../out/core/replay.js');

const USAGE = { input_tokens: 100, output_tokens: 50 };

function assistantLine({ uuid, messageId, timestamp, usage = USAGE, stopReason, model = 'deepseek-v4.1-flash-1214', requestedModel }) {
  const message = { id: messageId, role: 'assistant', model, usage };
  if (stopReason) message.stop_reason = stopReason;
  const line = { type: 'assistant', uuid, sessionId: 's', timestamp, message };
  if (requestedModel !== undefined) line.requestedModel = requestedModel;
  return JSON.stringify(line);
}

function userLine(timestamp, text = 'hello') {
  return JSON.stringify({
    type: 'user', uuid: `user-${timestamp}`, sessionId: 's', timestamp,
    message: { role: 'user', content: text },
  });
}

test('parseLine keeps requestedModel with its [1m] suffix', () => {
  const event = parseLine(assistantLine({
    uuid: 'a1', messageId: 'm1', timestamp: '2026-12-19T01:00:00.000Z',
    requestedModel: 'deepseek-v4.1-flash-1214[1m]',
  }));
  assert.equal(event.type, 'assistant');
  assert.equal(event.requestedModel, 'deepseek-v4.1-flash-1214[1m]');

  const legacy = parseLine(assistantLine({
    uuid: 'a2', messageId: 'm2', timestamp: '2026-12-19T01:00:00.000Z',
  }));
  assert.equal(legacy.requestedModel, undefined);
});

test('parseLine turns system/compact_boundary into a compact event', () => {
  const withPost = parseLine(JSON.stringify({
    type: 'system', subtype: 'compact_boundary', uuid: 'c1', sessionId: 's',
    timestamp: '2026-12-19T14:08:46.429Z',
    compactMetadata: { trigger: 'manual', preTokens: 481121, postTokens: 11375 },
  }));
  assert.equal(withPost.type, 'compact');
  assert.equal(withPost.compactPostTokens, 11375);

  const noPost = parseLine(JSON.stringify({
    type: 'system', subtype: 'compact_boundary', uuid: 'c2', sessionId: 's',
    timestamp: '2026-12-19T14:08:46.429Z', compactMetadata: { trigger: 'manual' },
  }));
  assert.equal(noPost.type, 'compact');
  assert.equal(noPost.compactPostTokens, undefined);

  const otherSystem = parseLine(JSON.stringify({
    type: 'system', subtype: 'stop_hook_summary', uuid: 'c3', timestamp: '2026-12-19T14:08:46.429Z',
  }));
  assert.equal(otherSystem, null);
});

test('replay carries requestedModel onto assistant messages', () => {
  const lines = [
    userLine('2026-12-19T01:00:00.000Z'),
    assistantLine({
      uuid: 's1', messageId: 'm1', timestamp: '2026-12-19T01:00:02.000Z',
      requestedModel: 'deepseek-v4.1-flash-1214[1m]',
      usage: { input_tokens: 100, output_tokens: 1 },
    }),
    assistantLine({
      uuid: 's2', messageId: 'm1', timestamp: '2026-12-19T01:00:05.000Z', stopReason: 'end_turn',
      usage: { input_tokens: 100, cache_read_input_tokens: 50, output_tokens: 100 },
    }),
  ];
  const msgs = replayTranscriptLines(lines).filter((m) => !m.isUserMessage);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].requestedModel, 'deepseek-v4.1-flash-1214[1m]');
  assert.equal(msgs[0].stopReason, 'end_turn');
});

test('parseTokenCount accepts plain numbers and k/M suffixes', () => {
  assert.equal(ctx.parseTokenCount(500000), 500000);
  assert.equal(ctx.parseTokenCount('500000'), 500000);
  assert.equal(ctx.parseTokenCount('500k'), 500000);
  assert.equal(ctx.parseTokenCount('1M'), 1000000);
  assert.equal(ctx.parseTokenCount('1.5m'), 1500000);
  assert.equal(ctx.parseTokenCount(0), null);
  assert.equal(ctx.parseTokenCount('0'), null);
  assert.equal(ctx.parseTokenCount('abc'), null);
  assert.equal(ctx.parseTokenCount(undefined), null);
});

test('resolveContextWindow: [1m] models are 1M even when env says 500000', () => {
  const env = { maxContextTokens: '500000' };
  assert.deepEqual(
    ctx.resolveContextWindow('deepseek-v4.1-flash-1214[1m]', env),
    { tokens: 1000000, source: 'model1m' },
  );
  assert.deepEqual(
    ctx.resolveContextWindow('deepseek-flash[1M]', env),
    { tokens: 1000000, source: 'model1m' },
  );
  assert.deepEqual(
    ctx.resolveContextWindow('deepseek-v4.1-flash-1214[1m]', {}),
    { tokens: 1000000, source: 'model1m' },
  );
});

test('resolveContextWindow: models without [1m] follow CLAUDE_CODE_MAX_CONTEXT_TOKENS', () => {
  const env = { maxContextTokens: '500000' };
  assert.deepEqual(
    ctx.resolveContextWindow('deepseek-v4.1-flash-1017', env),
    { tokens: 500000, source: 'env' },
  );
  assert.deepEqual(
    ctx.resolveContextWindow('claude-sonnet-4-5-20250929', env),
    { tokens: 500000, source: 'env' },
  );
  assert.deepEqual(
    ctx.resolveContextWindow('deepseek-flash', { maxContextTokens: '500k' }),
    { tokens: 500000, source: 'env' },
  );
});

test('resolveContextWindow: override, disable-1m and official Claude defaults', () => {
  assert.deepEqual(
    ctx.resolveContextWindow('deepseek-v4.1-flash-1214[1m]', { maxContextTokens: '500000' }, 300000),
    { tokens: 300000, source: 'override' },
  );
  // CLAUDE_CODE_DISABLE_1M_CONTEXT makes [1m] fall through to the env window.
  assert.deepEqual(
    ctx.resolveContextWindow('deepseek-v4.1-flash-1214[1m]', { maxContextTokens: '500000', disable1m: true }),
    { tokens: 500000, source: 'env' },
  );
  // Official Claude models without env: native 1M families vs 200K.
  assert.deepEqual(ctx.resolveContextWindow('claude-sonnet-4-5-20250929', {}), { tokens: 200000, source: 'model-native' });
  assert.deepEqual(ctx.resolveContextWindow('claude-opus-4-6', {}), { tokens: 200000, source: 'model-native' });
  assert.deepEqual(ctx.resolveContextWindow('claude-opus-4-6[1m]', {}), { tokens: 1000000, source: 'model1m' });
  assert.deepEqual(ctx.resolveContextWindow('claude-opus-4-7', {}), { tokens: 1000000, source: 'model-native' });
  assert.deepEqual(ctx.resolveContextWindow('claude-sonnet-5-5', {}), { tokens: 1000000, source: 'model-native' });
  assert.deepEqual(ctx.resolveContextWindow('claude-haiku-5-5', {}), { tokens: 1000000, source: 'model-native' });
  assert.deepEqual(ctx.resolveContextWindow('claude-fable-5-1', {}), { tokens: 1000000, source: 'model-native' });
  // Unknown model without [1m] and no env falls back to 200K.
  assert.deepEqual(ctx.resolveContextWindow('my-local-model', {}), { tokens: 200000, source: 'default' });
  assert.deepEqual(ctx.resolveContextWindow('', {}), { tokens: 200000, source: 'default' });
});

test('contextTokensOf sums the four context fields and ignores junk', () => {
  assert.equal(ctx.contextTokensOf({
    inputTokens: 5260, cacheReadTokens: 54784, cacheCreationTokens: 0, outputTokens: 1685,
  }), 61729);
  assert.equal(ctx.contextTokensOf({ inputTokens: NaN, cacheReadTokens: -5, outputTokens: '12' }), 12);
  assert.equal(ctx.contextTokensOf(null), 0);
});

test('computeContextStatus uses the last final main-agent snapshot', () => {
  const messages = [
    { isUserMessage: true, timestamp: '2026-12-19T01:00:00.000Z' },
    // Streaming partial: inflated input_tokens, no stop_reason → must be ignored.
    {
      isUserMessage: false, source: 'main', model: 'deepseek-v4.1-flash-1214',
      requestedModel: 'deepseek-v4.1-flash-1214[1m]',
      inputTokens: 63547, cacheReadTokens: 0, cacheCreationTokens: 0, outputTokens: 0,
      timestamp: '2026-12-19T01:00:02.000Z',
    },
    {
      isUserMessage: false, source: 'main', model: 'deepseek-v4.1-flash-1214',
      requestedModel: 'deepseek-v4.1-flash-1214[1m]',
      inputTokens: 5260, cacheReadTokens: 54784, cacheCreationTokens: 0, outputTokens: 1685,
      stopReason: 'end_turn', timestamp: '2026-12-19T01:00:04.000Z',
    },
    // Subagent responses have their own context windows.
    {
      isUserMessage: false, source: 'subagent', model: 'deepseek-v4.1-flash-sub-1214',
      requestedModel: 'deepseek-v4.1-flash-sub-1214[1m]',
      inputTokens: 200000, cacheReadTokens: 0, cacheCreationTokens: 0, outputTokens: 500,
      stopReason: 'end_turn', timestamp: '2026-12-19T01:00:05.000Z',
    },
  ];
  const status = ctx.computeContextStatus(messages, { env: { maxContextTokens: '500000' } });
  assert.equal(status.usedTokens, 61729);
  assert.equal(status.totalTokens, 1000000);
  assert.equal(status.source, 'model1m');
  assert.equal(status.remainingTokens, 1000000 - 61729);
  assert.equal(status.model, 'deepseek-v4.1-flash-1214[1m]');
  assert.equal(status.lastReplyAt, '2026-12-19T01:00:04.000Z');
  assert.ok(Math.abs(status.percent - 6.1729) < 0.001);
});

test('computeContextStatus returns null without a final main response', () => {
  assert.equal(ctx.computeContextStatus([]), null);
  assert.equal(ctx.computeContextStatus([
    { isUserMessage: true, timestamp: '2026-12-19T01:00:00.000Z' },
    {
      isUserMessage: false, source: 'main', inputTokens: 63547, outputTokens: 0,
      timestamp: '2026-12-19T01:00:02.000Z',
    },
    {
      isUserMessage: false, source: 'subagent', stopReason: 'end_turn',
      inputTokens: 1000, outputTokens: 50, timestamp: '2026-12-19T01:00:03.000Z',
    },
  ]), null);
});

test('computeContextStatus applies env window, override and compact reset', () => {
  const noSuffix = [{
    isUserMessage: false, source: 'main', model: 'deepseek-v4.1-flash-1017',
    inputTokens: 100000, cacheReadTokens: 0, cacheCreationTokens: 0, outputTokens: 5000,
    stopReason: 'end_turn', timestamp: '2026-12-19T01:00:04.000Z',
  }];
  const envStatus = ctx.computeContextStatus(noSuffix, { env: { maxContextTokens: '500000' } });
  assert.equal(envStatus.totalTokens, 500000);
  assert.equal(envStatus.source, 'env');
  assert.equal(envStatus.percent, 21);

  const overrideStatus = ctx.computeContextStatus(noSuffix, {
    env: { maxContextTokens: '500000' }, overrideTokens: 250000,
  });
  assert.equal(overrideStatus.totalTokens, 250000);
  assert.equal(overrideStatus.source, 'override');

  // /compact after the last response: postTokens wins until the next reply.
  const resetTs = Date.parse('2026-12-19T01:01:00.000Z');
  const resetStatus = ctx.computeContextStatus(noSuffix, {
    env: { maxContextTokens: '500000' }, resetTokens: 11375, resetTsMs: resetTs,
  });
  assert.equal(resetStatus.usedTokens, 11375);
  assert.equal(resetStatus.totalTokens, 500000);
  assert.equal(resetStatus.lastReplyAt, '2026-12-19T01:00:04.000Z');

  // An older reset (before the last final response) must not win.
  const oldReset = ctx.computeContextStatus(noSuffix, {
    env: { maxContextTokens: '500000' }, resetTokens: 11375, resetTsMs: Date.parse('2026-12-19T00:59:00.000Z'),
  });
  assert.equal(oldReset.usedTokens, 105000);

  // Reset with no prior response uses the fallback model for the window.
  const firstReset = ctx.computeContextStatus([], {
    env: { maxContextTokens: '500000' }, resetTokens: 12000, resetTsMs: resetTs,
    fallbackModel: 'deepseek-flash[1m]',
  });
  assert.equal(firstReset.usedTokens, 12000);
  assert.equal(firstReset.totalTokens, 1000000);
  assert.equal(firstReset.source, 'model1m');
});

test('formatContextPercent and contextLevel round and classify correctly', () => {
  assert.equal(ctx.formatContextPercent(12), '12%');
  assert.equal(ctx.formatContextPercent(6.1729), '6.2%');
  assert.equal(ctx.formatContextPercent(12.04), '12%');
  assert.equal(ctx.formatContextPercent(0), '0%');
  assert.equal(ctx.formatContextPercent(null), '0%');
  assert.equal(ctx.formatContextPercent(100), '100%');

  assert.equal(ctx.contextLevel(0), 'ok');
  assert.equal(ctx.contextLevel(79.9), 'ok');
  assert.equal(ctx.contextLevel(80), 'warn');
  assert.equal(ctx.contextLevel(89.9), 'warn');
  assert.equal(ctx.contextLevel(90), 'danger');
  assert.equal(ctx.contextLevel(130), 'danger');
  assert.equal(ctx.contextLevel(NaN), 'ok');
});

test('readContextEnv merges process env, user settings and project settings in order', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cctm-ctx-'));
  try {
    const home = path.join(tmp, 'home');
    const cwd = path.join(tmp, 'proj');
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({
      env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '400000' },
    }));
    fs.writeFileSync(path.join(cwd, '.claude', 'settings.json'), JSON.stringify({
      env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '500000' },
    }));

    let env = ctx.readContextEnv(cwd, {
      homeDir: home, env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '300000' },
    });
    assert.equal(env.maxContextTokens, '500000');
    assert.equal(env.disable1m, false);

    // settings.local.json wins over settings.json.
    fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), JSON.stringify({
      env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '600000', CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' },
    }));
    env = ctx.readContextEnv(cwd, {
      homeDir: home, env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '300000' },
    });
    assert.equal(env.maxContextTokens, '600000');
    assert.equal(env.disable1m, true);

    // Without project files the process env value is used as-is.
    const empty = path.join(tmp, 'empty');
    fs.mkdirSync(empty, { recursive: true });
    env = ctx.readContextEnv(undefined, {
      homeDir: empty, env: { CLAUDE_CODE_MAX_CONTEXT_TOKENS: '500000' },
    });
    assert.equal(env.maxContextTokens, '500000');
    assert.equal(env.disable1m, false);

    // Missing settings files and broken JSON are ignored.
    const brokenHome = path.join(tmp, 'broken');
    fs.mkdirSync(path.join(brokenHome, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(brokenHome, '.claude', 'settings.json'), '{not json');
    env = ctx.readContextEnv(undefined, { homeDir: brokenHome, env: {} });
    assert.equal(env.maxContextTokens, undefined);
    assert.equal(env.disable1m, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});