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
