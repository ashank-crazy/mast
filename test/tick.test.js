// The 5-minute cron, end to end: real CoinMarketCap responses (docs/evidence/)
// against a real SQLite database with Mast's schema. No network, no account.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, { tick } from '../src/worker.js';
import { webhookSecret } from '../src/telegram.js';
import { fakeD1, raw, replayFetch } from './helpers/replay.js';

const BTC = raw('/v3/cryptocurrency/quotes/latest').data.find((r) => r.id === 1).quote.find((q) => q.symbol === 'USD').price;
const ALT = raw('/v1/altcoin-season-index/latest').data.altcoin_index;
const DOM = raw('/v1/global-metrics/quotes/latest').data.btc_dominance;
const OHLC = raw('/v2/cryptocurrency/ohlcv/latest').data[1];
const ATH = raw('/v2/cryptocurrency/price-performance-stats/latest').data[1].periods.all_time.quote.USD.high;
const VISITED = raw('/v1/cryptocurrency/trending/most-visited').data;
const SECTOR = raw('/v1/cryptocurrency/categories').data[2];
const CMC100 = raw('/v3/index/cmc100-latest').data.value;
const LIQ = raw('/v5/derivatives/liquidations/quotes/latest').data.quotes.find((q) => q.symbol === 'USD').total_liquidations_24h;
const COIN_LIQ = Object.fromEntries(
  raw('/v5/derivatives/liquidations/cryptocurrency/list/latest').data.cryptocurrencies.map((r) => [r.crypto_id, r.quotes[0].total_liquidations_24h]),
);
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

function seal(id, { topic = null, clauses, at = '2026-10-03T12:00:00.000Z', tgCode = null, tgChat = null }) {
  const db = env.DB.sqlite;
  db.prepare(
    `INSERT INTO pacts (id, created_at, origin, signer, letter, cooling_minutes, ntfy_topic, status, sealed_snapshot, tg_code, tg_chat_id)
     VALUES (?, ?, 'https://mast.example', 'Test', ?, 10, ?, 'sealed', ?, ?, ?)`,
  ).run(id, at, JSON.stringify(LETTER), topic, JSON.stringify({ fng: { value: 67 }, assets: {}, postmarks: [] }), tgCode, tgChat);
  clauses.forEach((c, position) =>
    db
      .prepare(
        `INSERT INTO clauses (pact_id, position, kind, asset_id, asset_symbol, target_id, threshold, sealed_price, action, action_note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        id,
        position,
        c.kind,
        c.asset_id ?? null,
        c.asset_id ? 'BTC' : (c.target_id ? 'Sector' : null),
        c.target_id ?? null,
        c.threshold,
        c.sealed_price ?? null,
        c.action ?? 'hold',
      ),
  );
}

const pact = (id) => env.DB.sqlite.prepare('SELECT * FROM pacts WHERE id = ?').get(id);
const clauses = (id) => env.DB.sqlite.prepare('SELECT * FROM clauses WHERE pact_id = ? ORDER BY position').all(id);

test('with nothing armed the cron makes no CoinMarketCap calls', async () => {
  assert.deepEqual(await tick(env), { armed: 0, fired: 0 });
  assert.equal(fetchImpl.calls.length, 0);
});

test('price rules cost one quotes call, one Fear & Greed call and one OHLCV call', async () => {
  seal('a'.repeat(22), { clauses: [{ kind: 'price_below', asset_id: 1, threshold: BTC / 2 }] });
  const r = await tick(env);
  assert.equal(r.fired, 0);
  assert.deepEqual(fetchImpl.cmcPaths(), [
    '/v3/cryptocurrency/quotes/latest',
    '/v3/fear-and-greed/latest',
    '/v2/cryptocurrency/ohlcv/latest',
  ]);
  assert.equal(pact('a'.repeat(22)).status, 'sealed');
});

// Whichever side of the captured day has the bigger wick past the current price:
// a line halfway into it is uncrossed now, but was touched earlier in the day.
const { low, high } = OHLC.quote.USD;
const WICK = BTC - low >= high - BTC
  ? { kind: 'price_below', threshold: (low + BTC) / 2, value: low, at: OHLC.time_low }
  : { kind: 'price_above', threshold: (high + BTC) / 2, value: high, at: OHLC.time_high };

test('a line touched between two checks still opens the letter, at the wick', async () => {
  const id = 'w'.repeat(22);
  seal(id, { clauses: [{ kind: WICK.kind, asset_id: 1, threshold: WICK.threshold }] });

  const r = await tick(env);
  assert.equal(r.fired, 1);
  assert.equal(r.wick_checked, 1);
  const [c] = clauses(id);
  assert.equal(c.fired_value, WICK.value, 'fired at the wick, not the price five minutes later');
  const opened = JSON.parse(pact(id).opened_snapshot);
  assert.deepEqual(opened.wicks[c.id], { value: WICK.value, at: WICK.at });
  assert.equal(opened.assets[1].ath, ATH, 'the opening records the all-time high');
  assert.equal(opened.attention.positions[1], 1, 'and where the coin sits on the most-visited list');
});

test('a letter sealed today is not judged by a wick from before it was sealed', async () => {
  const id = 't'.repeat(22);
  seal(id, { at: new Date().toISOString(), clauses: [{ kind: WICK.kind, asset_id: 1, threshold: WICK.threshold }] });
  const r = await tick(env);
  assert.equal(r.fired, 0);
  assert.ok(!fetchImpl.cmcPaths().includes('/v2/cryptocurrency/ohlcv/latest'));
  assert.equal(pact(id).status, 'sealed');
});

test('ATH, most-visited and sector rules read their own endpoints, once each', async () => {
  const below = (1 - BTC / ATH) * 100;
  const eth = VISITED.findIndex((v) => v.id === 1027) + 1; // ETH's place on the captured list
  const id = 's'.repeat(22);
  seal(id, {
    clauses: [
      { kind: 'ath_drawdown', asset_id: 1, threshold: Math.floor(below) }, // already this far under its all-time high
      { kind: 'visited_top', asset_id: 1027, threshold: eth - 1 }, // one place short of the line
      { kind: 'sector_drop_pct', target_id: SECTOR.id, threshold: 20, sealed_price: SECTOR.market_cap / 0.7 },
    ],
  });

  const r = await tick(env);
  const paths = fetchImpl.cmcPaths();
  for (const p of [
    '/v2/cryptocurrency/price-performance-stats/latest',
    '/v1/cryptocurrency/trending/most-visited',
    '/v1/cryptocurrency/categories',
  ]) {
    assert.equal(paths.filter((x) => x === p).length, 1, `${p} called once`);
  }
  assert.equal(r.fired, 2);

  const [ath, visits, sector] = clauses(id);
  assert.ok(Math.abs(ath.fired_value - below) < 1e-9, 'fired at the distance below the all-time high');
  assert.equal(visits.fired_at, null);
  assert.equal(sector.fired_value, SECTOR.market_cap);

  const opened = JSON.parse(pact(id).opened_snapshot);
  assert.equal(opened.sectors[SECTOR.id].market_cap, SECTOR.market_cap);
  assert.deepEqual(Object.keys(opened.assets).sort(), ['1', '1027'], 'each letter keeps only its own coins');
  assert.equal(opened.attention.positions[1027], eth);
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

test('CMC 100 and liquidation rules read the index and liquidation endpoints, once each', async () => {
  const id = 'd'.repeat(22);
  seal(id, {
    clauses: [
      { kind: 'cmc100_drop_pct', threshold: 10, sealed_price: CMC100 / 0.85 }, // the index is 15% under where it was sealed
      { kind: 'liq_above', threshold: LIQ * 2 }, // twice today's liquidations: not reached
    ],
  });
  const r = await tick(env);
  const paths = fetchImpl.cmcPaths();
  assert.equal(paths.filter((p) => p === '/v3/index/cmc100-latest').length, 1);
  assert.equal(paths.filter((p) => p === '/v5/derivatives/liquidations/quotes/latest').length, 1);
  assert.ok(!paths.includes('/v3/cryptocurrency/quotes/latest'), 'no coin in the rules, no quotes call');
  assert.equal(r.fired, 1);
  assert.equal(r.cmc100, CMC100);
  assert.equal(r.liquidations_24h, Math.round(LIQ), 'the cron log rounds to whole dollars');

  const [idx, liq] = clauses(id);
  assert.equal(idx.fired_value, CMC100);
  assert.equal(liq.fired_at, null);
  const opened = JSON.parse(pact(id).opened_snapshot);
  assert.equal(opened.cmc100.value, CMC100);
  assert.equal(opened.liquidations.total_24h, LIQ, 'the opening records every market reading, not only the one that fired');
});

test('a linked Telegram chat gets the trigger and a link, never the letter', async () => {
  env.TELEGRAM_BOT_TOKEN = 'test-token';
  const id = 'e'.repeat(22);
  seal(id, { tgChat: '4242', clauses: [{ kind: 'price_below', asset_id: 1, threshold: BTC + 1000 }] });
  const r = await tick(env);
  assert.equal(r.pushes, 1);
  const sent = fetchImpl.calls.filter((c) => c.host === 'api.telegram.org');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, '/bottest-token/sendMessage');
  const body = JSON.parse(sent[0].init.body);
  assert.equal(body.chat_id, '4242');
  assert.match(body.text, /A letter from you just opened/);
  assert.equal(body.reply_markup.inline_keyboard[0][0].url, `https://mast.example/p/${id}`);
  for (const secret of Object.values(LETTER)) assert.ok(!body.text.includes(secret), 'letter text never leaves over Telegram');
});

async function webhook(update, secret) {
  const req = new Request('https://mast.example/api/telegram/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret },
    body: JSON.stringify(update),
  });
  return worker.fetch(req, env);
}
const say = (text, chat = 77) => ({ update_id: 1, message: { message_id: 1, chat: { id: chat, type: 'private' }, text } });
const replies = () =>
  fetchImpl.calls.filter((c) => c.path.endsWith('/sendMessage')).map((c) => JSON.parse(c.init.body).text);

test('the Telegram webhook links a chat with /start <code>, unlinks with /stop, and refuses strangers', async () => {
  env.TELEGRAM_BOT_TOKEN = 'test-token';
  const secret = await webhookSecret('test-token');
  const id = 'f'.repeat(22);
  const code = 'tgcode0123456789ab';
  seal(id, { tgCode: code, clauses: [{ kind: 'dom_above', threshold: 99 }] });

  assert.equal((await webhook(say(`/start ${code}`), 'wrong')).status, 401);
  assert.equal(pact(id).tg_chat_id, null);

  assert.equal((await webhook(say(`/start ${code}`), secret)).status, 200);
  assert.equal(pact(id).tg_chat_id, '77');
  assert.match(replies().at(-1), /^Linked to the letter you sealed on/);

  await webhook(say('/start nosuchcode000000000'), secret);
  assert.match(replies().at(-1), /could not find that letter/);

  await webhook(say('/stop'), secret);
  assert.equal(pact(id).tg_chat_id, null);
  assert.match(replies().at(-1), /^Unlinked from 1 letter\./);
  for (const secretText of Object.values(LETTER)) assert.ok(!replies().some((t) => t.includes(secretText)));
});

test('liquidation rules on single coins share one per-coin call', async () => {
  const id = 'g'.repeat(22);
  seal(id, {
    clauses: [
      { kind: 'coin_liq_above', asset_id: 1, threshold: COIN_LIQ[1] - 1 }, // just under BTC's last 24h: crossed
      { kind: 'coin_liq_above', asset_id: 1027, threshold: COIN_LIQ[1027] * 3 }, // nowhere near
    ],
  });
  const r = await tick(env);
  const paths = fetchImpl.cmcPaths();
  assert.equal(paths.filter((p) => p === '/v5/derivatives/liquidations/cryptocurrency/list/latest').length, 1);
  assert.equal(r.fired, 1);
  const [btc, eth] = clauses(id);
  assert.equal(btc.fired_value, COIN_LIQ[1]);
  assert.equal(eth.fired_at, null);
  const opened = JSON.parse(pact(id).opened_snapshot);
  assert.equal(opened.assets[1].liq.total_24h, COIN_LIQ[1], 'the opening keeps each coin’s liquidations for then vs now');
});

test('the judges page’s live check calls every endpoint once and reuses the answer', async () => {
  const get = () => worker.fetch(new Request('https://mast.example/api/endpoints'), env);
  const first = await (await get()).json();
  assert.equal(first.results.length, 20);
  assert.ok(first.results.every((x) => x.http === 200));
  const calls = fetchImpl.cmcPaths().length;
  assert.equal(calls, 20);
  await get();
  assert.equal(fetchImpl.cmcPaths().length, calls, 'cached: no new CoinMarketCap calls');

  const info = await (await worker.fetch(new Request('https://mast.example/api/judges'), { ...env, SAMPLE_LETTER: 'm9y9fmyv5kdby8an24csx9' })).json();
  assert.equal(info.sample, 'm9y9fmyv5kdby8an24csx9');
  assert.match(info.repo, /github\.com/);
});
