// The 5-minute cron, end to end: real CoinMarketCap responses (docs/evidence/)
// against a real SQLite database with Mast's schema. No network, no account.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { tick } from '../src/worker.js';
import { fakeD1, raw, replayFetch } from './helpers/replay.js';

const BTC = raw('/v3/cryptocurrency/quotes/latest').data.find((r) => r.id === 1).quote.find((q) => q.symbol === 'USD').price;
const ALT = raw('/v1/altcoin-season-index/latest').data.altcoin_index;
const DOM = raw('/v1/global-metrics/quotes/latest').data.btc_dominance;
const LETTER = { why: 'PRIVATE-WHY', wrong: 'PRIVATE-WRONG', note: 'PRIVATE-NOTE' };

let env;
let realFetch;
let fetchImpl;

beforeEach(() => {
  realFetch = globalThis.fetch;
  fetchImpl = replayFetch();
  globalThis.fetch = fetchImpl;
  env = { DB: fakeD1(), CMC_API_KEY: 'test-key' };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

function seal(id, { topic = null, clauses }) {
  const db = env.DB.sqlite;
  db.prepare(
    `INSERT INTO pacts (id, created_at, origin, signer, letter, cooling_minutes, ntfy_topic, status, sealed_snapshot)
     VALUES (?, '2026-10-03T12:00:00.000Z', 'https://mast.example', 'Test', ?, 10, ?, 'sealed', ?)`,
  ).run(id, JSON.stringify(LETTER), topic, JSON.stringify({ fng: { value: 67 }, assets: {}, postmarks: [] }));
  clauses.forEach((c, position) =>
    db
      .prepare(
        `INSERT INTO clauses (pact_id, position, kind, asset_id, asset_symbol, threshold, sealed_price, action, action_note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(id, position, c.kind, c.asset_id ?? null, c.asset_id ? 'BTC' : null, c.threshold, c.sealed_price ?? null, c.action ?? 'hold'),
  );
}

const pact = (id) => env.DB.sqlite.prepare('SELECT * FROM pacts WHERE id = ?').get(id);
const clauses = (id) => env.DB.sqlite.prepare('SELECT * FROM clauses WHERE pact_id = ? ORDER BY position').all(id);

test('with nothing armed the cron makes no CoinMarketCap calls', async () => {
  assert.deepEqual(await tick(env), { armed: 0, fired: 0 });
  assert.equal(fetchImpl.calls.length, 0);
});

test('price-only rules cost one quotes call and one Fear & Greed call', async () => {
  seal('a'.repeat(22), { clauses: [{ kind: 'price_below', asset_id: 1, threshold: BTC / 2 }] });
  const r = await tick(env);
  assert.equal(r.fired, 0);
  assert.deepEqual(fetchImpl.cmcPaths(), ['/v3/cryptocurrency/quotes/latest', '/v3/fear-and-greed/latest']);
  assert.equal(pact('a'.repeat(22)).status, 'sealed');
});

test('crossed lines open the letter; the push names the trigger but never the letter', async () => {
  const id = 'b'.repeat(22);
  seal(id, {
    topic: 'mast-test-topic-1234',
    clauses: [
      { kind: 'drop_pct', asset_id: 1, threshold: 20, sealed_price: BTC / 0.7 }, // BTC is 30% below where it was sealed
      { kind: 'alt_at_most', threshold: ALT + 1 }, // the Altcoin Season Index is already under this line
      { kind: 'dom_above', threshold: Math.min(99, DOM + 10) }, // dominance is nowhere near this one
    ],
  });

  const r = await tick(env);
  assert.equal(r.armed, 3);
  assert.equal(r.fired, 2);
  assert.equal(r.letters, 1);
  assert.equal(r.pushes, 1);
  assert.equal(r.altseason, ALT);
  assert.equal(r.btc_dominance, DOM);

  // Market-wide rules make the cron fetch global metrics and the Altcoin Season Index, once each.
  const paths = fetchImpl.cmcPaths();
  assert.equal(paths.filter((p) => p === '/v1/global-metrics/quotes/latest').length, 1);
  assert.equal(paths.filter((p) => p === '/v1/altcoin-season-index/latest').length, 1);

  const p = pact(id);
  assert.equal(p.status, 'opened');
  assert.equal(p.opened_reason, 'trigger');
  const opened = JSON.parse(p.opened_snapshot);
  assert.equal(opened.assets[1].price, BTC);
  assert.equal(opened.altseason.value, ALT);
  assert.ok(opened.postmarks.length >= 4, 'the opening is postmarked with every CMC call behind it');

  const [drop, alt, dom] = clauses(id);
  assert.equal(drop.fired_value, BTC);
  assert.equal(alt.fired_value, ALT);
  assert.equal(dom.fired_at, null);

  const push = fetchImpl.calls.find((c) => c.host === 'ntfy.sh');
  assert.equal(push.path, '/mast-test-topic-1234');
  assert.equal(push.init.headers.Click, `https://mast.example/p/${id}`);
  for (const secret of Object.values(LETTER)) assert.ok(!push.init.body.includes(secret), 'letter text never leaves in a push');
});

test('an opened letter is not opened or pushed twice', async () => {
  const id = 'c'.repeat(22);
  seal(id, {
    topic: 'mast-test-topic-5678',
    clauses: [
      { kind: 'price_below', asset_id: 1, threshold: BTC + 1000 },
      { kind: 'dom_above', threshold: Math.min(99, DOM + 10) },
    ],
  });
  await tick(env);
  const openedAt = pact(id).opened_at;

  const second = await tick(env);
  assert.equal(second.armed, 1);
  assert.equal(second.fired, 0);
  assert.equal(pact(id).opened_at, openedAt);
  assert.equal(fetchImpl.calls.filter((c) => c.host === 'ntfy.sh').length, 1);
});
