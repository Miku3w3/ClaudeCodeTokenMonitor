/**
 * Pricing catalog lifecycle without a built-in table:
 * the catalog starts empty, becomes usable only when a remote/cached catalog
 * is applied, and change listeners fire only on real content changes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pricing = require('../out/model/pricing.js');
const TEST_CATALOG = JSON.parse(
  fs.readFileSync(new URL('./fixtures/pricing.catalog.json', import.meta.url), 'utf-8')
);

test('the catalog starts empty — nothing is priced until a remote or cached catalog arrives', () => {
  assert.equal(pricing.hasPricingCatalog(), false);
  assert.equal(pricing.resolvePricing('deepseek-v4.1-flash'), null);
  const detail = pricing.calculateCostDetail('deepseek-v4.1-flash', {
    inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 1_000_000,
  }, Date.now());
  assert.equal(detail.known, false);
  assert.equal(detail.amount, 0);
});

test('setPricingCatalog notifies listeners only when the catalog really changed', () => {
  const events = [];
  const sub = pricing.onPricingCatalogChange((catalog) => events.push(catalog.providers.length));
  try {
    assert.equal(pricing.setPricingCatalog(TEST_CATALOG), true);
    assert.deepEqual(events, [11]);
    // Same content again → no notification (the daily refresh is usually a no-op).
    assert.equal(pricing.setPricingCatalog(TEST_CATALOG), true);
    assert.deepEqual(events, [11]);
    // A real price change notifies once.
    const changed = JSON.parse(JSON.stringify(TEST_CATALOG));
    const provider = changed.providers.find((p) => p.id === 'aliyun-bailian');
    provider.models['deepseek-v4.1-flash'].output = 9;
    assert.equal(pricing.setPricingCatalog(changed), true);
    assert.deepEqual(events, [11, 11]);
    assert.equal(pricing.resolvePricing('deepseek-v4.1-flash').output, 9);
  } finally {
    sub.dispose();
  }
});

test('an invalid catalog is rejected without wiping the active one', () => {
  assert.equal(pricing.setPricingCatalog({ schemaVersion: 2, providers: [] }), false);
  assert.ok(pricing.resolvePricing('deepseek-v4.1-flash'));
});

test('clearing the catalog makes every model unknown again', () => {
  pricing.setCustomProviders(null);
  assert.equal(pricing.hasPricingCatalog(), false);
  assert.equal(pricing.resolvePricing('deepseek-v4.1-flash'), null);
});