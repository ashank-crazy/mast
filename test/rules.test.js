import { test } from 'node:test';
import assert from 'node:assert/strict';
import { belowAth, describe, distanceTo, fngLabel, isCrossed, lineOf, readsNeeded, UNLISTED, validateClause, wickFor } from '../src/rules.js';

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
  const none = { altseason: false, global: false, cmc100: false, liquidations: false, coinLiquidations: [], performance: [], attention: false, sectors: [] };
  assert.deepEqual(readsNeeded([{ kind: 'drop_pct', asset_id: 1 }, { kind: 'fng_at_most' }]), none);
  assert.deepEqual(readsNeeded([{ kind: 'alt_at_least' }]), { ...none, altseason: true });
  assert.deepEqual(readsNeeded([{ kind: 'dom_below' }, { kind: 'price_above', asset_id: 1 }]), { ...none, global: true });
  assert.deepEqual(readsNeeded([{ kind: 'ath_drawdown', asset_id: 1027 }, { kind: 'ath_drawdown', asset_id: 1027 }]), { ...none, performance: [1027] });
  assert.deepEqual(readsNeeded([{ kind: 'visited_top', asset_id: 5 }]), { ...none, attention: true });
  assert.deepEqual(readsNeeded([{ kind: 'sector_rise_pct', target_id: 'abc' }]), { ...none, sectors: ['abc'] });
  assert.deepEqual(readsNeeded([{ kind: 'cmc100_drop_pct' }, { kind: 'liq_above' }]), { ...none, cmc100: true, liquidations: true });
  assert.deepEqual(readsNeeded([{ kind: 'coin_liq_above', asset_id: 1 }, { kind: 'coin_liq_above', asset_id: 1 }]), { ...none, coinLiquidations: [1] });
});

test('ATH rules measure how far under the all-time high, in points', () => {
  assert.equal(belowAth(50, 100), 50);
  const m = { prices: { 1: 60 }, ath: { 1: 120 }, fng: { value: 50 } };
  assert.equal(isCrossed({ kind: 'ath_drawdown', asset_id: 1, threshold: 50 }, m), true);
  assert.equal(isCrossed({ kind: 'ath_drawdown', asset_id: 1, threshold: 60 }, m), false);
  assert.equal(distanceTo({ kind: 'ath_drawdown', asset_id: 1, threshold: 60 }, m), 10);
  assert.equal(isCrossed({ kind: 'ath_drawdown', asset_id: 1, threshold: 10 }, { ...m, ath: {} }), false, 'no ATH, no reading');
});

test('most-visited rules fire on entering the top N, and coins off the list are unlisted', () => {
  const m = { prices: {}, fng: { value: 50 }, attention: { positions: { 1: 1, 74: 7 } } };
  assert.equal(isCrossed({ kind: 'visited_top', asset_id: 74, threshold: 10 }, m), true);
  assert.equal(isCrossed({ kind: 'visited_top', asset_id: 74, threshold: 5 }, m), false);
  assert.equal(isCrossed({ kind: 'visited_top', asset_id: 999999, threshold: 50 }, m), false);
  assert.equal(distanceTo({ kind: 'visited_top', asset_id: 999999, threshold: 50 }, m), UNLISTED - 50);
  assert.equal(isCrossed({ kind: 'visited_top', asset_id: 74, threshold: 10 }, { ...m, attention: null }), false, 'no list, no reading');
});

test('sector rules move with the sector’s total market cap from where it was sealed', () => {
  const rule = { kind: 'sector_drop_pct', target_id: 'l1', threshold: 10, sealed_price: 1000 };
  assert.equal(lineOf(rule), 900);
  assert.equal(isCrossed(rule, { prices: {}, sectors: { l1: { market_cap: 901 } } }), false);
  assert.equal(isCrossed(rule, { prices: {}, sectors: { l1: { market_cap: 900 } } }), true);
  assert.equal(isCrossed({ ...rule, kind: 'sector_rise_pct' }, { prices: {}, sectors: { l1: { market_cap: 1100 } } }), true);
});

test('wicks count only for letters sealed before the day began', () => {
  const ohlc = { low: 90, high: 130, time_open: '2026-12-02T00:00:00.000Z', time_low: '2026-12-02T04:00:00.000Z', time_high: '2026-12-02T09:00:00.000Z' };
  const down = { kind: 'price_below', asset_id: 1, threshold: 95 };
  assert.deepEqual(wickFor(down, ohlc, '2026-12-01T10:00:00.000Z'), { value: 90, at: ohlc.time_low });
  assert.equal(wickFor(down, ohlc, '2026-12-02T05:00:00.000Z'), null, 'sealed after the low');
  assert.deepEqual(wickFor({ kind: 'rise_pct', asset_id: 1, threshold: 20, sealed_price: 100 }, ohlc, '2026-11-30T00:00:00.000Z'), {
    value: 130,
    at: ohlc.time_high,
  });
  assert.equal(wickFor({ kind: 'fng_at_most', threshold: 20 }, ohlc, '2026-11-30T00:00:00.000Z'), null, 'not a price rule');
});

test('CMC 100 rules are measured in % from the index level when sealed', () => {
  const market = { prices: {}, fng: { value: 40 }, cmc100: { value: 120 } };
  const v = validateClause({ kind: 'cmc100_drop_pct', threshold: 20, action: 'hold' }, market);
  assert.equal(v.ok, true);
  assert.equal(v.clause.sealed_price, 120, 'sealed at the index level, not a coin price');
  assert.equal(lineOf(v.clause), 96);
  assert.equal(describe(v.clause), 'the CMC 100 index drops 20% (to 96.00)');
  assert.equal(isCrossed(v.clause, { ...market, cmc100: { value: 96.5 } }), false);
  assert.equal(isCrossed(v.clause, { ...market, cmc100: { value: 96 } }), true);
  assert.ok(Math.abs(distanceTo(v.clause, market) - 0.2) < 1e-9, 'distance is a fraction, like a price rule');
  assert.equal(validateClause({ kind: 'cmc100_rise_pct', threshold: 10, action: 'sell' }, { prices: {}, fng: { value: 40 } }).ok, false, 'no index reading, no seal');
});

test('liquidation rules fire on dollars liquidated in 24 hours', () => {
  const market = { prices: {}, fng: { value: 15 }, liquidations: { total_24h: 2.4e8 } };
  const v = validateClause({ kind: 'liq_above', threshold: 1e9, action: 'hold' }, market);
  assert.equal(v.ok, true);
  assert.equal(describe(v.clause), '24h liquidations across the market reach $1.0B');
  assert.equal(isCrossed(v.clause, { ...market, liquidations: { total_24h: 1.2e9 } }), true);
  assert.ok(Math.abs(distanceTo(v.clause, market) - (1e9 - 2.4e8) / 2.4e8) < 1e-9);
  assert.equal(validateClause({ kind: 'liq_above', threshold: 1e8, action: 'hold' }, market).ok, false, 'already past the line');
  assert.equal(validateClause({ kind: 'fng_at_most', threshold: 101, action: 'hold' }, market).ok, false, 'indexes stay capped at 100');
});

test('a liquidation rule on one coin fires on that coin’s dollars liquidated in 24 hours', () => {
  const market = { prices: { 1: 60000, 5: 2 }, symbols: { 1: 'BTC', 5: 'NODERIV' }, fng: { value: 5 }, coin_liq: { 1: 3.6e8, 5: null } };
  const v = validateClause({ kind: 'coin_liq_above', asset_id: 1, threshold: 1e9, action: 'hold' }, market);
  assert.equal(v.ok, true);
  assert.equal(describe(v.clause), '$1.0B of BTC positions get liquidated within 24 hours');
  assert.equal(isCrossed(v.clause, market), false);
  assert.equal(isCrossed(v.clause, { ...market, coin_liq: { 1: 1.1e9 } }), true);
  assert.ok(Math.abs(distanceTo(v.clause, market) - (1e9 - 3.6e8) / 3.6e8) < 1e-9, 'distance is a fraction, like a price');

  const crossed = validateClause({ kind: 'coin_liq_above', asset_id: 1, threshold: 2e8, action: 'hold' }, market);
  assert.equal(crossed.ok, false);
  assert.match(crossed.error, /\$360M of BTC positions have already been liquidated/);
  const noDerivs = validateClause({ kind: 'coin_liq_above', asset_id: 5, threshold: 1e6, action: 'hold' }, market);
  assert.match(noDerivs.error, /no liquidation data for NODERIV/);
  const noCall = validateClause({ kind: 'coin_liq_above', asset_id: 1, threshold: 1e9, action: 'hold' }, { ...market, coin_liq: null });
  assert.match(noCall.error, /did not return liquidations/);
});
