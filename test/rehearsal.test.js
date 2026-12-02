import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replay } from '../src/rehearsal.js';

function series(start, values) {
  const t0 = Date.parse(start);
  return values.map((price, i) => ({ day: new Date(t0 + i * 86400000).toISOString().slice(0, 10), price }));
}

// 100 -> slides to 70 on day 5 -> recovers to 105 by day 40.
const prices = series('2026-01-01', [
  100, 95, 90, 85, 80, 70, 72, 74, 76, 78,
  ...Array.from({ length: 30 }, (_, i) => 78 + i),
  110, 112,
]);
const fng = prices.map((p, i) => ({ day: p.day, value: i === 5 ? 9 : 40 }));

test('a drop rule opens on the first day the line is crossed', () => {
  const r = replay({ prices, fng, clause: { kind: 'drop_pct', threshold: 25, asset_id: 1, action: 'hold' }, sealedOn: '2026-01-01' });
  assert.equal(r.line, 75);
  assert.equal(r.opened.day, '2026-01-06');
  assert.equal(r.opened.price, 70);
  assert.equal(r.opened.days_waited, 5);
  assert.equal(r.opened.fng, 9);
  assert.equal(r.opened.fng_label, 'Extreme fear');
});

test('holding through a recovery is reported as keeping your word paying off', () => {
  const r = replay({ prices, fng, clause: { kind: 'drop_pct', threshold: 25, asset_id: 1, action: 'hold' }, sealedOn: '2026-01-01' });
  assert.ok(r.after.d30.change > 0);
  assert.equal(r.verdict.headline, 'Keeping your word would have paid.');
  assert.equal(r.after.worst.price, 70);
  assert.ok(r.after.recovered.days > 0);
});

test('an exit plan that sold the bottom is reported honestly', () => {
  const r = replay({ prices, fng, clause: { kind: 'drop_pct', threshold: 25, asset_id: 1, action: 'sell' }, sealedOn: '2026-01-01' });
  assert.equal(r.verdict.headline, 'Your exit plan would have left money on the table.');
});

test('Fear & Greed rules replay against the index, not the price', () => {
  const r = replay({ prices, fng, clause: { kind: 'fng_at_most', threshold: 10, asset_id: 1, action: 'buy' }, sealedOn: '2026-01-02' });
  assert.equal(r.opened.day, '2026-01-06');
});

test('a line that is never reached leaves the letter sealed', () => {
  const r = replay({ prices, fng, clause: { kind: 'price_below', threshold: 10, asset_id: 1, action: 'hold' }, sealedOn: '2026-01-01' });
  assert.equal(r.opened, null);
  assert.match(r.verdict.headline, /still be sealed/);
});

test('a sealing date after the data ends is an error', () => {
  const r = replay({ prices, fng, clause: { kind: 'price_below', threshold: 10, asset_id: 1, action: 'hold' }, sealedOn: '2027-01-01' });
  assert.ok(r.error);
});

test('with daily candles, a wick through the line opens the letter at the line, not the close', () => {
  // Closes never go under 80, but day 3's low touches 74.
  const candles = series('2026-01-01', [100, 96, 92, 88, 90, 93, 95, 97]).map((p, i) => ({
    ...p,
    open: i ? p.price + 1 : p.price,
    high: p.price + 2,
    low: i === 3 ? 74 : p.price - 1,
  }));
  const f = candles.map((p) => ({ day: p.day, value: 30 }));
  const closesOnly = replay({ prices: candles.map(({ day, price }) => ({ day, price })), fng: f, clause: { kind: 'drop_pct', threshold: 25, asset_id: 1, action: 'hold' }, sealedOn: '2026-01-01' });
  assert.equal(closesOnly.opened, null, 'on closes alone the line was never crossed');

  const r = replay({ prices: candles, fng: f, clause: { kind: 'drop_pct', threshold: 25, asset_id: 1, action: 'hold' }, sealedOn: '2026-01-01' });
  assert.equal(r.opened.day, '2026-01-04');
  assert.equal(r.opened.price, 75, 'read at the line');
  assert.equal(r.opened.close, 88);
  assert.equal(r.opened.intraday, true);
  assert.equal(r.after.worst.price, 74, 'worst is the lowest low');
});

test('rise rules watch the day’s high', () => {
  const candles = series('2026-01-01', [100, 101, 102, 103]).map((p, i) => ({ ...p, open: p.price, low: p.price - 1, high: i === 2 ? 121 : p.price + 1 }));
  const r = replay({ prices: candles, fng: [], clause: { kind: 'rise_pct', threshold: 20, asset_id: 1, action: 'sell' }, sealedOn: '2026-01-01' });
  assert.equal(r.opened.day, '2026-01-03');
  assert.equal(r.opened.price, 120);
});

test('Altcoin Season, dominance and CMC 100 rules replay against their own history', () => {
  const days = prices.slice(0, 12).map((p) => p.day);
  const alt = days.map((day, i) => ({ day, value: 50 + i * 3 })); // 50, 53, … 83
  const r = replay({ prices, fng, series: { altseason: alt }, clause: { kind: 'alt_at_least', threshold: 75, asset_id: 1, action: 'review' }, sealedOn: days[0] });
  assert.equal(r.opened.day, days[9], 'opens the day the index reaches 75');
  assert.equal(r.opened.watched, 77);
  assert.equal(r.series.find((p) => p.day === days[2]).watched, 56);

  const idx = days.map((day, i) => ({ day, value: 200 - i * 10 })); // 200 → 90
  const c = replay({ prices, fng, series: { cmc100: idx }, clause: { kind: 'cmc100_drop_pct', threshold: 25, asset_id: 1, action: 'hold' }, sealedOn: days[1] });
  assert.equal(c.line, 142.5, '25% under the index level on the sealing day (190)');
  assert.equal(c.opened.day, days[6]);
});

test('a rehearsal refuses sealing before the history starts, or past the line', () => {
  const late = [{ day: prices[20].day, value: 60 }];
  const early = replay({ prices, fng, series: { altseason: late }, clause: { kind: 'alt_at_least', threshold: 75, asset_id: 1, action: 'review' }, sealedOn: prices[0].day });
  assert.match(early.error, /history starts/);
  const crossed = replay({ prices, fng, clause: { kind: 'price_below', threshold: 200, asset_id: 1, action: 'hold' }, sealedOn: prices[0].day });
  assert.match(crossed.error, /already crossed/);
});

test('a market-wide rule’s verdict names the coin being held', () => {
  const days = prices.slice(0, 40).map((p) => p.day);
  const idx = days.map((day, i) => ({ day, value: 200 - i * 5 }));
  const r = replay({ prices, fng, series: { cmc100: idx }, clause: { kind: 'cmc100_drop_pct', threshold: 10, asset_id: 1, asset_symbol: 'BTC', action: 'hold' }, sealedOn: days[0] });
  assert.match(r.verdict.detail, /Holding BTC from that day/);
  const plain = replay({ prices, fng, clause: { kind: 'drop_pct', threshold: 1, asset_id: 1, action: 'hold' }, sealedOn: prices[0].day });
  assert.match(plain.verdict.detail, /Holding from that day/);
});
