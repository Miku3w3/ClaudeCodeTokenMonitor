/**
 * Pricing fetch contract: the OSS catalog is the single remote source (no
 * bundled table, no GitHub mirrors), redirects are followed, and every failure
 * mode resolves to null instead of aborting the whole refresh.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// pricing-fetcher imports 'vscode' at module scope; only workspace config is
// touched (and only inside checkForUpdates), so a minimal stub is enough.
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function (request) {
  if (request === 'vscode') {
    return {
      workspace: { getConfiguration: () => ({ get: () => undefined }) },
      Uri: {},
    };
  }
  return originalLoad.apply(this, arguments);
};
const { fetchDirect, fetchRatesFromAPI, isUsableCatalog, PROVIDER_URLS, OSS_PRICING_URL, loadCachedPricing } =
  require('../out/model/pricing-fetcher.js');
Module._load = originalLoad;

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

async function stopServer(server) {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
}

test('the remote catalog has a single HTTPS OSS source (no bundled or mirror fallbacks)', () => {
  assert.deepEqual(PROVIDER_URLS, [OSS_PRICING_URL]);
  assert.match(OSS_PRICING_URL, /^https:\/\/cctm-pricing\.oss-cn-shenzhen\.aliyuncs\.com\/pricing\.json$/);
});

test('loadCachedPricing applies the last good catalog and rates synchronously', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cctm-cache-'));
  const oldUserProfile = process.env.USERPROFILE;
  const oldHome = process.env.HOME;
  process.env.USERPROFILE = tmp;
  process.env.HOME = tmp;
  try {
    const pricing = require('../out/model/pricing.js');
    assert.equal(loadCachedPricing(), false, 'no cache yet → nothing to load');
    assert.equal(pricing.hasPricingCatalog(), false);
    assert.equal(pricing.resolvePricing('deepseek-v4.1-flash'), null, 'no catalog → unknown pricing');

    const dir = path.join(tmp, '.claude', 'token-monitor');
    fs.mkdirSync(dir, { recursive: true });
    const fixture = JSON.parse(
      fs.readFileSync(new URL('./fixtures/pricing.catalog.json', import.meta.url), 'utf-8')
    );
    fs.writeFileSync(path.join(dir, 'pricing-cache.json'), JSON.stringify({
      ...fixture,
      rates: { USD: 1, CNY: 7.1 },
      ratesUpdatedAt: 1_700_000_000_000,
      source: 'https://example.test/pricing.json',
    }));

    assert.equal(loadCachedPricing(), true);
    assert.equal(pricing.hasPricingCatalog(), true);
    assert.ok(pricing.resolvePricing('deepseek-v4.1-flash'));
    assert.equal(pricing.getRatesSource(), 'cache');
    assert.equal(pricing.getRatesUpdatedAt(), 1_700_000_000_000);
    assert.equal(pricing.convertCurrency(1, 'USD', 'CNY'), 7.1);
  } finally {
    process.env.USERPROFILE = oldUserProfile;
    process.env.HOME = oldHome;
  }
});

test('fetchDirect returns parsed JSON and follows relative redirects', async () => {
  const { server, base } = await startServer((req, res) => {
    if (req.url === '/ok') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"schemaVersion":2,"providers":[]}');
      return;
    }
    if (req.url === '/302') {
      res.writeHead(302, { Location: '/ok' });
      res.end();
      return;
    }
    if (req.url === '/loop') {
      res.writeHead(302, { Location: '/loop' });
      res.end();
      return;
    }
    if (req.url === '/absolute') {
      res.writeHead(301, { Location: `${base}/ok` });
      res.end();
      return;
    }
    res.writeHead(404);
    res.end('missing');
  });

  try {
    assert.deepEqual(await fetchDirect(`${base}/ok`, 2000), { schemaVersion: 2, providers: [] });
    assert.deepEqual(await fetchDirect(`${base}/302`, 2000), { schemaVersion: 2, providers: [] });
    assert.deepEqual(await fetchDirect(`${base}/absolute`, 2000), { schemaVersion: 2, providers: [] });
    assert.equal(await fetchDirect(`${base}/loop`, 2000), null, 'redirect loop stops after 5 hops');
    assert.equal(await fetchDirect(`${base}/gone`, 2000), null, '404 is a failed source');
  } finally {
    await stopServer(server);
  }
});

test('fetchDirect rejects a 200 that is not JSON', async () => {
  const { server, base } = await startServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<html>rate limited</html>');
  });
  try {
    assert.equal(await fetchDirect(`${base}/bad`, 2000), null);
  } finally {
    await stopServer(server);
  }
});

test('fetchDirect times out instead of hanging the refresh', async () => {
  const { server, base } = await startServer(() => { /* never responds */ });
  try {
    const started = Date.now();
    assert.equal(await fetchDirect(`${base}/slow`, 150), null);
    assert.ok(Date.now() - started < 2000, 'timeout is honoured');
  } finally {
    await stopServer(server);
  }
});

test('fetchDirect rejects unsupported protocols without touching the network', async () => {
  assert.equal(await fetchDirect('file:///c:/pricing.json', 500), null);
  assert.equal(await fetchDirect('not a url', 500), null);
  assert.equal(await fetchDirect('http://127.0.0.1:1/x', 0), null);
});

test('isUsableCatalog only trusts a complete v2 catalog', () => {
  const model = { cacheHit: 1, cacheMiss: 2, output: 3 };
  const v2 = { schemaVersion: 2, providers: [{ id: 'p', name: 'P', models: { m: model } }] };
  assert.equal(isUsableCatalog(v2, 1), true);
  assert.equal(isUsableCatalog({ ...v2, schemaVersion: 1 }, 1), false, 'legacy schema rejected');
  assert.equal(isUsableCatalog({ schemaVersion: 2, providers: [] }, 1), false, 'empty catalog rejected');

  const errorOnly = {
    schemaVersion: 2,
    providers: [{ id: 'p', models: { error: { cacheHit: 0, cacheMiss: 0, output: 0 } } }],
  };
  assert.equal(isUsableCatalog(errorOnly, 1), false, 'error placeholder is not usable pricing');

  const zeroed = {
    schemaVersion: 2,
    providers: [{ id: 'p', models: { m: { cacheHit: 0, cacheMiss: 0, output: 0 } } }],
  };
  assert.equal(isUsableCatalog(zeroed, 1), false, 'all-zero prices are not usable');
});

test('fetchRatesFromAPI charges a failed proxy retry once, not the direct wait twice', async () => {
  const { server, base } = await startServer((req, res) => {
    if (req.url === '/slow') {
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('rate limited');
      }, 500);
      return;
    }
    if (req.url === '/fast') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ result: 'success', base_code: 'USD', rates: { USD: 1, CNY: 7.2 } }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  try {
    // 1500ms budget: two 500ms non-JSON responses on the first source (direct
    // + plain-HTTP proxy retry) leave ~500ms for the second source. With the
    // old double subtraction the budget went negative and /fast was skipped.
    const rates = await fetchRatesFromAPI(1500, 'http://127.0.0.1:1', [`${base}/slow`, `${base}/fast`]);
    assert.ok(rates, 'the second rate source must still be tried');
    assert.equal(rates.CNY, 7.2);
  } finally {
    await stopServer(server);
  }
});