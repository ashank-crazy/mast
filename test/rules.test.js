import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describe, distanceTo, fngLabel, isCrossed, lineOf, metricsNeeded, validateClause } from '../src/rules.js';

const market = { prices: { 1: 60000, 1027: 2000 }, symbols: { 1: 'BTC', 1027: 'ETH' }, fng: { value: 11 } };

test('percentage rules are anchored to the sealed price', () => {
  const c = { kind: 'drop_pct', threshold: 20, sealed_price: 60000, asset_id: 1 };
  assert.equal(lineOf(c), 48000);
  assert.equal(isCrossed(c, { prices: { 1: 48001 } }), false);
  assert.equal(isCrossed(c, { prices: { 1: 48000 } }), true);
  assert.equal(lineOf({ kind: 'rise_pct', threshold: 50, sealed_price: 2000 }), 3000);
});

test('absolute price and Fear & Greed lines fire in the right direction', () => {
  assert.equal(isCrossed({ kind: 'price_below', threshold: 55000, asset_id: 1 }, market), false);
  assert.equal(isCrossed({ kind: 'price_above', threshold: 55000, asset_id: 1 }, market), true);
  assert.equal(isCrossed({ kind: 'fng_at_most', threshold: 11 }, market), true);
  assert.equal(isCrossed({ kind: 'fng_at_least', threshold: 75 }, market), false);
});

test('a missing reading never fires a rule', () => {
  assert.equal(isCrossed({ kind: 'price_below', threshold: 1, asset_id: 99 }, market), false);
  assert.equal(isCrossed({ kind: 'fng_at_most', threshold: 50 }, { prices: {} }), false);
});

test('distance is a fraction of price, or index points for Fear & Greed', () => {
  const d = distanceTo({ kind: 'price_below', threshold: 54000, asset_id: 1 }, market);
  assert.ok(Math.abs(d - 0.1) < 1e-9);
  assert.equal(distanceTo({ kind: 'fng_at_least', threshold: 60 }, market), 49);
});

test('validation refuses a line the market has already crossed', () => {
  const r = validateClause({ kind: 'price_above', threshold: 50000, asset_id: 1, action: 'sell' }, market);
  assert.equal(r.ok, false);
  assert.match(r.error, /already past/);
});

test('validation fills symbol and sealed price from the live reading', () => {
  const r = validateClause({ kind: 'drop_pct', threshold: 25, asset_id: 1027, action: 'buy', action_note: '$200' }, market);
  assert.equal(r.ok, true);
  assert.equal(r.clause.asset_symbol, 'ETH');
  assert.equal(r.clause.sealed_price, 2000);
  assert.equal(describe(r.clause), 'ETH drops 25% (to $1,500)');
});

test('validation rejects unknown kinds, actions and out-of-range numbers', () => {
  assert.equal(validateClause({ kind: 'moon', threshold: 1, action: 'hold' }, market).ok, false);
  assert.equal(validateClause({ kind: 'fng_at_most', threshold: 10, action: 'yolo' }, market).ok, false);
  assert.equal(validateClause({ kind: 'fng_at_least', threshold: 120, action: 'hold' }, market).ok, false);
  assert.equal(validateClause({ kind: 'drop_pct', threshold: 100, asset_id: 1, action: 'hold' }, market).ok, false);
  assert.equal(validateClause({ kind: 'price_below', threshold: 1, asset_id: 42, action: 'hold' }, market).ok, false);
});

test('Fear & Greed bands match CMC classifications', () => {
  assert.equal(fngLabel(11), 'Extreme fear');
  assert.equal(fngLabel(30), 'Fear');
  assert.equal(fngLabel(50), 'Neutral');
  assert.equal(fngLabel(60), 'Greed');
  assert.equal(fngLabel(90), 'Extreme greed');
});

test('Altcoin Season and dominance rules fire in the right direction and measure points', () => {
  const m = { prices: {}, fng: { value: 50 }, altseason: { value: 56 }, global: { btc_dominance: 58.5 } };
  assert.equal(isCrossed({ kind: 'alt_at_least', threshold: 75 }, m), false);
  assert.equal(isCrossed({ kind: 'alt_at_least', threshold: 56 }, m), true);
  assert.equal(isCrossed({ kind: 'alt_at_most', threshold: 25 }, m), false);
  assert.equal(isCrossed({ kind: 'dom_above', threshold: 58 }, m), true);
  assert.equal(isCrossed({ kind: 'dom_below', threshold: 55 }, m), false);
  assert.ok(Math.abs(distanceTo({ kind: 'dom_below', threshold: 55 }, m) - 3.5) < 1e-9);
  assert.equal(distanceTo({ kind: 'alt_at_least', threshold: 75 }, m), 19);
  assert.equal(describe({ kind: 'dom_above', threshold: 62 }), 'Bitcoin dominance rises above 62.0%');
});

test('the cron only asks for the readings armed rules need', () => {
  assert.deepEqual(metricsNeeded([{ kind: 'drop_pct' }, { kind: 'fng_at_most' }]), { altseason: false, global: false });
  assert.deepEqual(metricsNeeded([{ kind: 'alt_at_least' }]), { altseason: true, global: false });
  assert.deepEqual(metricsNeeded([{ kind: 'dom_below' }, { kind: 'price_above' }]), { altseason: false, global: true });
});
