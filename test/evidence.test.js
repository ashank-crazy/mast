// The CoinMarketCap client, run against real responses captured from the API
// (docs/evidence/). These catch the shape quirks the README lists: v3 vs v1/v2
// `quote` shapes, string vs number `error_code`, unix-second timestamps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCmc, normalizeAsset } from '../src/cmc.js';
import { takeSnapshot } from '../src/snapshot.js';
import { readingFromSnapshot, validateClause, describe } from '../src/rules.js';
import { EVIDENCE, raw, replayFetch } from './helpers/replay.js';
import { ENDPOINTS, PROBES, checkEndpoints } from '../src/endpoints.js';

const client = (fetchImpl = replayFetch()) => createCmc({ CMC_API_KEY: 'test-key' }, { fetchImpl, retries: 0 });

test('the captured responses show the shape quirks the client has to absorb', () => {
  const v3 = raw('/v3/cryptocurrency/quotes/latest');
  const v2 = raw('/v2/cryptocurrency/quotes/historical');
  const v1 = raw('/v1/global-metrics/quotes/latest');
  assert.ok(Array.isArray(v3.data[0].quote), 'v3 quote is an array of currencies');
  assert.equal(typeof v2.data.quotes[0].quote.USD.price, 'number', 'v2 quote is keyed by currency');
  assert.equal(Number(v3.status.error_code), 0);
  assert.equal(Number(v1.status.error_code), 0);
  assert.match(raw('/v3/fear-and-greed/historical').data[0].timestamp, /^\d{10}$/, 'F&G history uses unix seconds');
});

test('normalizeAsset reads both quote shapes the same way', () => {
  const v3 = raw('/v3/cryptocurrency/quotes/latest').data.find((r) => r.id === 1);
  const fromV3 = normalizeAsset(v3);
  assert.equal(fromV3.symbol, 'BTC');
  assert.equal(fromV3.price, v3.quote.find((q) => q.symbol === 'USD').price);

  const v2 = raw('/v2/cryptocurrency/quotes/historical').data;
  const fromV2 = normalizeAsset({ ...v2, quote: v2.quotes[0].quote });
  assert.equal(fromV2.price, v2.quotes[0].quote.USD.price);
  assert.equal(typeof fromV2.pct_30d, 'number');
});

test('every endpoint Mast calls parses from its real response', async () => {
  const cmc = client();

  const quotes = await cmc.quotes([1, 1027]);
  assert.deepEqual(Object.keys(quotes).sort(), ['1', '1027']);
  for (const a of Object.values(quotes)) assert.ok(a.price > 0 && Number.isFinite(a.pct_30d));

  const listings = await cmc.listings(5);
  assert.equal(listings.length, raw('/v3/cryptocurrency/listings/latest').data.length);
  assert.ok(listings.every((a) => a.price > 0 && a.symbol));

  const fng = await cmc.fearGreedLatest();
  assert.equal(fng.value, Number(raw('/v3/fear-and-greed/latest').data.value));
  assert.equal(typeof fng.value, 'number');

  const history = await cmc.fearGreedHistory(5);
  const days = history.map((d) => d.day);
  assert.deepEqual(days, [...days].sort(), 'oldest first');
  assert.ok(days.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)));

  const global = await cmc.globalMetrics();
  assert.equal(global.btc_dominance, raw('/v1/global-metrics/quotes/latest').data.btc_dominance);
  assert.ok(global.total_market_cap > 0);

  const alt = await cmc.altcoinSeason();
  assert.equal(alt.value, raw('/v1/altcoin-season-index/latest').data.altcoin_index);

  const prices = await cmc.history(1, { start: '2026-11-27', end: '2026-12-02' });
  assert.ok(prices.length > 0 && prices.every((p) => p.price > 0 && p.day));

  const ohlc = await cmc.ohlcvLatest([1, 1027]);
  for (const o of Object.values(ohlc)) assert.ok(o.low <= o.close && o.close <= o.high && o.time_open && o.time_low);

  const candles = await cmc.ohlcvHistory([1, 1027], { start: '2026-11-26', end: '2026-12-02' });
  assert.deepEqual(Object.keys(candles).sort(), ['1', '1027'], 'several ids come back keyed by id');
  for (const rows of Object.values(candles)) assert.ok(rows.every((r) => r.low <= r.close && r.close <= r.high && /^\d{4}-\d{2}-\d{2}$/.test(r.day)));

  const perf = await cmc.performance([1, 1027]);
  assert.ok(perf[1].ath > quotes[1].price && perf[1].ath_at, 'BTC sits under its all-time high');

  const visited = await cmc.mostVisited(50);
  assert.deepEqual(visited.map((v) => v.position), visited.map((_, i) => i + 1));

  const sectors = await cmc.categories(500);
  assert.ok(sectors.length > 0 && sectors.every((c) => c.id && c.name && c.market_cap > 0));

  const key = await cmc.keyInfo();
  assert.ok(key.plan.credit_limit_monthly > 0 && Number.isFinite(key.usage.current_month.credits_used));

  const idx = await cmc.cmc100();
  assert.equal(idx.value, raw('/v3/index/cmc100-latest').data.value);
  assert.ok(Number.isFinite(idx.pct_24h));

  const idxHistory = await cmc.cmc100History({ start: '2026-11-20T00:00:00.000Z', maxCalls: 1 });
  assert.ok(idxHistory.length > 0 && idxHistory.every((p) => p.value > 0 && /^\d{4}-\d{2}-\d{2}$/.test(p.day)));

  const liq = await cmc.liquidations();
  assert.ok(liq.total_24h > 0 && Math.abs(liq.long_24h + liq.short_24h - liq.total_24h) < 1, 'longs plus shorts make the total');

  const altHistory = await cmc.altseasonHistory('7d');
  assert.ok(altHistory.length > 0 && altHistory.every((p) => p.value >= 0 && p.value <= 100));

  const globalHistory = await cmc.globalHistory({ start: '2026-11-26', end: '2026-12-02' });
  assert.ok(globalHistory.length > 0 && globalHistory.every((p) => p.btc_dominance > 0 && p.total_market_cap > 0));

  const info = await cmc.info([1, 1027]);
  assert.match(info[1].logo, /^https:\/\/s2\.coinmarketcap\.com\/static\/img\/coins\/64x64\/1\.png$/);

  const perCoin = await cmc.coinLiquidations([1, 1027]);
  const btcLiq = raw('/v5/derivatives/liquidations/cryptocurrency/list/latest').data.cryptocurrencies.find((r) => r.crypto_id === 1).quotes[0];
  assert.equal(perCoin[1].total_24h, btcLiq.total_liquidations_24h);
  assert.ok(Math.abs(perCoin[1].long_24h + perCoin[1].short_24h - perCoin[1].total_24h) < 1, 'longs plus shorts make the total');
  assert.ok(perCoin[1027].total_24h > 0, 'ETH is in the same call');

  assert.equal(cmc.log.length, 20, 'one call each: both coins came back in the first page');
  assert.ok(cmc.log.every((e) => e.http === 200 && e.error === null && e.cmc_timestamp), 'every call leaves a postmark');
});

test('a snapshot from real data seals Altcoin Season and dominance rules, and refuses crossed lines', async () => {
  const snapshot = await takeSnapshot(client(), [1, 1027], { full: true });
  const reading = readingFromSnapshot(snapshot);
  const alt = snapshot.altseason.value;
  const dom = snapshot.global.btc_dominance;

  const altRule = validateClause({ kind: 'alt_at_least', threshold: Math.min(100, alt + 5), action: 'review' }, reading);
  assert.equal(altRule.ok, true);
  assert.match(describe(altRule.clause), /Altcoin Season Index reads at or above/);

  const domRule = validateClause({ kind: 'dom_below', threshold: Math.floor(dom - 1), action: 'review' }, reading);
  assert.equal(domRule.ok, true);
  assert.match(describe(domRule.clause), /^Bitcoin dominance falls below \d+\.0%$/);

  const crossed = validateClause({ kind: 'alt_at_most', threshold: alt + 1, action: 'review' }, reading);
  assert.equal(crossed.ok, false);
  assert.match(crossed.error, /Altcoin Season Index is already past that line/);
});

test('a rule on a metric CoinMarketCap did not return cannot be sealed', () => {
  const r = validateClause({ kind: 'dom_above', threshold: 70, action: 'hold' }, { prices: {}, fng: { value: 50 }, global: null });
  assert.equal(r.ok, false);
  assert.match(r.error, /did not return a Bitcoin dominance reading/);
});

test('every endpoint the judges page lists has a probe and a captured real response', async () => {
  assert.equal(ENDPOINTS.length, 20);
  assert.deepEqual(Object.keys(PROBES).sort(), ENDPOINTS.map((e) => e.path).sort());
  for (const e of ENDPOINTS) assert.ok(EVIDENCE[e.path], `docs/evidence has ${e.path}`);

  const results = await checkEndpoints(client());
  assert.deepEqual(results.map((r) => r.path), ENDPOINTS.map((e) => e.path), 'checked in the listed order');
  for (const r of results) assert.equal(r.http, 200, `${r.path} answered`);
});

test('a snapshot reads per-coin liquidations, and a coin without derivatives reads as none', async () => {
  const snapshot = await takeSnapshot(client(), [1, 1027], { full: true });
  const reading = readingFromSnapshot(snapshot);
  const btc = raw('/v5/derivatives/liquidations/cryptocurrency/list/latest').data.cryptocurrencies.find((r) => r.crypto_id === 1).quotes[0];
  assert.equal(reading.coin_liq[1], btc.total_liquidations_24h);
  assert.equal(snapshot.assets[1].liq.long_24h, btc.long_liquidations_24h);

  const without = await takeSnapshot(client(), [1], { full: false });
  assert.equal(readingFromSnapshot(without).coin_liq, null, 'not asked for, so unknown rather than zero');
});
