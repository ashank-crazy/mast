// Mast: write your rules while you're calm; Mast hands them back when you're not.
// Cloudflare Worker: JSON API + 5-minute cron that opens letters when the
// market crosses the lines their authors drew.

import { createCmc, CmcError } from './cmc.js';
import { applyCoinLiquidations, applyPerformance, attentionFrom, narrow, postmarksSince, sectorChoices, takeSnapshot } from './snapshot.js';
import {
  ACTIONS,
  belowAth,
  KINDS,
  describe,
  distanceTo,
  fngLabel,
  isCrossed,
  lineOf,
  readingFor,
  readingFromSnapshot,
  readsNeeded,
  validateClause,
  VISITS_LIST_SIZE,
  wickFor,
} from './rules.js';
import { replay } from './rehearsal.js';
import { TOPIC_RE, pushMessage, sendPush } from './notify.js';
import { botUsername, handleUpdate, sendTelegram, telegramCall, webhookSecret } from './telegram.js';
import { checkEndpoints } from './endpoints.js';

const COOLING_CHOICES = [0, 10, 30, 60, 1440];
const MAX_CLAUSES = 5;

// ---------------------------------------------------------------------------
// Receipts: the last CMC calls this isolate made, with a slice of each raw
// response. Shown in the UI as evidence that every number is a live API call.
const RECEIPTS = [];
function recordReceipt(entry, text) {
  RECEIPTS.unshift({ ...entry, at: new Date().toISOString(), sample: text.slice(0, 1500) });
  RECEIPTS.length = Math.min(RECEIPTS.length, 40);
}
const cmcFor = (env) => createCmc(env, { onCall: recordReceipt });

// ---------------------------------------------------------------------------
// Two-level cache (isolate memory + Cache API) so page views and rehearsals
// spend as few CMC credits as possible.
const MEM = new Map();
async function cached(key, ttlSeconds, produce) {
  const now = Date.now();
  const hit = MEM.get(key);
  if (hit && hit.expires > now) return hit.value;

  const cacheKey = new Request(`https://cache.mast.internal/${encodeURIComponent(key)}`);
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  if (cache) {
    const res = await cache.match(cacheKey);
    if (res) {
      const value = await res.json();
      MEM.set(key, { value, expires: now + ttlSeconds * 1000 });
      return value;
    }
  }
  const value = await produce();
  MEM.set(key, { value, expires: now + ttlSeconds * 1000 });
  if (cache) {
    await cache.put(
      cacheKey,
      new Response(JSON.stringify(value), {
        headers: { 'content-type': 'application/json', 'cache-control': `max-age=${ttlSeconds}` },
      }),
    );
  }
  return value;
}

// ---------------------------------------------------------------------------
// HTTP helpers

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, 'Body must be JSON.');
  }
}

function newId() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(22));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

const clip = (s, n) => String(s ?? '').trim().slice(0, n);

// ---------------------------------------------------------------------------
// Market reads

async function liveMarket(env, assetIds = [1, 1027], sectorIds = []) {
  const ids = [...new Set(assetIds.map(Number))].sort((a, b) => a - b);
  const sectors = [...new Set(sectorIds.map(String))].sort();
  return cached(`market:v2:${ids.join(',')}:${sectors.join(',')}`, 60, () => takeSnapshot(cmcFor(env), ids, { full: true, sectors }));
}

/** Sectors worth drawing a line on: categories CMC still updates, with real size. */
async function sectorList(env) {
  return cached('sectors:v2', 900, async () => sectorChoices(await cmcFor(env).categories()));
}

/** The bot's @username (from getMe, cached a day), or null when Telegram is not set up. */
async function telegramBot(env) {
  if (!env.TELEGRAM_BOT_TOKEN) return null;
  return cached('tg:me:v1', 86400, () => botUsername(env.TELEGRAM_BOT_TOKEN)).catch(() => null);
}

/** What a letter page needs to offer Telegram: a deep link while sealed, and whether a chat is linked. */
async function telegramFor(env, pact) {
  const bot = pact.status === 'sealed' && pact.tg_code ? await telegramBot(env) : null;
  return { linked: Boolean(pact.tg_chat_id), link: bot ? `https://t.me/${bot}?start=${pact.tg_code}` : null };
}

async function telegramWebhook(request, env) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new HttpError(404, 'Not found.');
  const given = request.headers.get('x-telegram-bot-api-secret-token') || '';
  if (given !== (await webhookSecret(env.TELEGRAM_BOT_TOKEN))) throw new HttpError(401, 'Bad secret.');
  const update = await request.json().catch(() => null);
  const origin = new URL(request.url).origin;
  const reply = await handleUpdate(env, update, origin).catch(() => null);
  if (reply && update?.message?.chat?.id) {
    await telegramCall(env.TELEGRAM_BOT_TOKEN, 'sendMessage', { chat_id: update.message.chat.id, text: reply, disable_web_page_preview: true }).catch(() => null);
  }
  return json({ ok: true }); // always 200, or Telegram retries the update
}

/** One coin's price, all-time high and 24h liquidations, for drawing those lines on the write page. */
async function assetDetail(env, rawId) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Pick an asset.');
  return cached(`asset:v2:${id}`, 300, async () => {
    const cmc = cmcFor(env);
    const a = (await cmc.quotes([id]))[id];
    if (!a) throw new HttpError(404, 'CoinMarketCap has no quote for that asset.');
    const p = (await cmc.performance([id]).catch(() => ({})))[id] ?? {};
    const liq = await cmc.coinLiquidations([id]).catch(() => null);
    return {
      id,
      symbol: a.symbol,
      name: a.name,
      price: a.price,
      ath: p.ath ?? null,
      ath_at: p.ath_at ?? null,
      below_ath: belowAth(a.price, p.ath),
      // null: no derivatives market for this coin; absent: CoinMarketCap did not answer
      ...(liq ? { liq: liq[id] ?? null } : {}),
    };
  });
}

/**
 * Every endpoint Mast uses, called once through the same client the features
 * use, for the judges page. Cached 30 minutes (about 20 credits a check). A
 * check where nothing answered is not cached, so an outage is not pinned.
 */
async function endpointCheck(env) {
  return cached('endpoints:v1', 1800, async () => {
    const results = await checkEndpoints(cmcFor(env));
    if (!results.some((r) => r.http === 200)) throw new HttpError(502, 'CoinMarketCap did not answer the live check. Try again in a minute.');
    return { checked_at: new Date().toISOString(), keyless: !env.CMC_API_KEY, results };
  });
}

/** What the judges page links to: the public sample letter and the Telegram bot. */
async function judgesInfo(env) {
  return { sample: env.SAMPLE_LETTER || null, bot: await telegramBot(env), repo: 'https://github.com/ashank-crazy/mast' };
}

/** This deployment's CMC credit use, from /v1/key/info (free to call). */
async function usage(env) {
  if (!env.CMC_API_KEY) return { keyless: true };
  return cached('usage:v1', 60, async () => {
    const { plan, usage: u } = await cmcFor(env).keyInfo();
    return {
      keyless: false,
      monthly_limit: plan?.credit_limit_monthly ?? null,
      resets_at: plan?.credit_limit_monthly_reset_timestamp ?? null,
      rate_limit_minute: plan?.rate_limit_minute ?? null,
      used_today: u?.current_day?.credits_used ?? null,
      used_month: u?.current_month?.credits_used ?? null,
      left_month: u?.current_month?.credits_left ?? null,
      checked_at: new Date().toISOString(),
    };
  });
}

async function assetList(env) {
  return cached('assets:v2', 900, async () => {
    const rows = await cmcFor(env).listings(300);
    const logos = await logoMap(env, rows.map((r) => r.id));
    return rows.map(({ id, symbol, name, slug, rank, price, pct_24h, pct_30d }) => ({
      id,
      symbol,
      name,
      slug,
      rank,
      price,
      pct_24h,
      pct_30d,
      logo: logos[id] ?? null,
    }));
  });
}

/**
 * Coin logos from /v2/cryptocurrency/info, 100 ids per call, cached for a day:
 * the top 300 cost three calls a day. Missing logos just leave a blank.
 */
async function logoMap(env, ids) {
  return cached('logos:v1', 86400, async () => {
    const cmc = cmcFor(env);
    const out = {};
    for (let i = 0; i < ids.length; i += 100) {
      const info = await cmc.info(ids.slice(i, i + 100)).catch(() => ({}));
      for (const [id, x] of Object.entries(info)) if (x.logo) out[id] = x.logo;
    }
    return out;
  });
}

/**
 * A year of daily candles. With a key this is CMC's OHLCV history, so a
 * rehearsal sees each day's high and low; keyless falls back to daily quotes.
 */
async function priceHistory(env, assetId) {
  const days = Number(env.HISTORY_DAYS || 364);
  const today = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  return cached(`history:v2:${assetId}:${start}`, 6 * 3600, async () => {
    const cmc = cmcFor(env);
    if (env.CMC_API_KEY) {
      const candles = (await cmc.ohlcvHistory([assetId], { start, end: today }).catch(() => ({})))[assetId];
      if (candles?.length) return withPct30d(candles);
    }
    return cmc.history(assetId, { start, end: today, interval: 'daily' });
  });
}

/** 30-day change at each close, as the quotes history reports it. */
function withPct30d(rows) {
  return rows.map((r, i) => ({ ...r, pct_30d: i >= 30 ? (r.price / rows[i - 30].price - 1) * 100 : null }));
}

/** Daily Altcoin Season Index. CMC keeps 90 days of it. */
async function altseasonSeries(env) {
  const today = new Date().toISOString().slice(0, 10);
  return cached(`alt-history:${today}`, 6 * 3600, () => cmcFor(env).altseasonHistory('90d'));
}

/** Daily Bitcoin dominance for the past year, from global-metrics history (one call). */
async function dominanceSeries(env) {
  const days = Number(env.HISTORY_DAYS || 364);
  const today = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  return cached(`dom-history:${today}`, 6 * 3600, async () =>
    (await cmcFor(env).globalHistory({ start, end: today })).filter((d) => d.btc_dominance != null).map((d) => ({ day: d.day, value: d.btc_dominance })),
  );
}

/**
 * Daily CMC 100 values for the past year. cmc100-historical returns ten points
 * per call, so the year is backfilled once into public/data/cmc100-daily.json
 * (`npm run backfill`) and topped up here with the days since.
 */
async function cmc100Series(env, origin) {
  const today = new Date().toISOString().slice(0, 10);
  return cached(`cmc100-history:${today}`, 6 * 3600, async () => {
    let base = [];
    try {
      const res = await env.ASSETS?.fetch(new Request(new URL('/data/cmc100-daily.json', origin)));
      if (res?.ok) base = (await res.json()).points ?? [];
    } catch {
      base = [];
    }
    const last = base.at(-1)?.day;
    const start = last ? new Date(Date.parse(last) + 3600000) : new Date(Date.now() - Number(env.HISTORY_DAYS || 364) * 86400000);
    const fresh = await cmcFor(env)
      .cmc100History({ start: start.toISOString(), maxCalls: last ? 6 : 40 })
      .catch(() => []);
    const byDay = new Map([...base, ...fresh].map((p) => [p.day, p.value]));
    return [...byDay].map(([day, value]) => ({ day, value })).sort((a, b) => a.day.localeCompare(b.day));
  });
}

async function fearGreedHistory(env) {
  const today = new Date().toISOString().slice(0, 10);
  return cached(`fng-history:${today}`, 6 * 3600, () => cmcFor(env).fearGreedHistory(500));
}

// ---------------------------------------------------------------------------
// Pacts

async function createPact(request, env) {
  const body = await readJson(request);
  const rawClauses = Array.isArray(body.clauses) ? body.clauses.slice(0, MAX_CLAUSES) : [];
  if (!rawClauses.length) throw new HttpError(400, 'Add at least one rule.');

  const letter = {
    why: clip(body.letter?.why, 2000),
    wrong: clip(body.letter?.wrong, 2000),
    note: clip(body.letter?.note, 4000),
  };
  if (!letter.why && !letter.note) throw new HttpError(400, 'Write at least a few words to your future self.');

  const cooling = Number(body.cooling_minutes ?? 0);
  if (!COOLING_CHOICES.includes(cooling)) throw new HttpError(400, 'Pick one of the cooling-off options.');

  const topic = clip(body.ntfy_topic, 64) || null;
  if (topic && !TOPIC_RE.test(topic)) throw new HttpError(400, 'Push topics are 8-64 letters, digits, - or _.');

  // Seal against a fresh reading, not a cached one: this is the postmark.
  const assetIds = rawClauses
    .filter((c) => KINDS[c.kind]?.asset)
    .map((c) => Number(c.asset_id))
    .filter((id) => Number.isInteger(id) && id > 0);
  const sectorIds = rawClauses.filter((c) => KINDS[c.kind]?.sector && c.target_id).map((c) => String(c.target_id));
  const snapshot = await takeSnapshot(cmcFor(env), assetIds, { full: true, sectors: sectorIds });
  const reading = readingFromSnapshot(snapshot);

  const clauses = [];
  for (const [i, raw] of rawClauses.entries()) {
    const v = validateClause(raw, reading);
    if (!v.ok) throw new HttpError(400, `Rule ${i + 1}: ${v.error}`);
    clauses.push(v.clause);
  }

  const id = newId();
  const now = new Date().toISOString();
  const origin = new URL(request.url).origin;
  const stmts = [
    env.DB.prepare(
      `INSERT INTO pacts (id, created_at, origin, signer, letter, cooling_minutes, ntfy_topic, status, sealed_snapshot, tg_code)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'sealed', ?, ?)`,
    ).bind(id, now, origin, clip(body.signer, 60) || null, JSON.stringify(letter), cooling, topic, JSON.stringify(snapshot), newId().slice(0, 20)),
    ...clauses.map((c, position) =>
      env.DB.prepare(
        `INSERT INTO clauses (pact_id, position, kind, asset_id, asset_symbol, threshold, sealed_price, action, action_note, target_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, position, c.kind, c.asset_id, c.asset_symbol, c.threshold, c.sealed_price, c.action, c.action_note || null, c.target_id),
    ),
  ];
  await env.DB.batch(stmts);
  return json({ id, url: `${origin}/p/${id}` }, 201);
}

async function loadPact(env, id) {
  const pact = await env.DB.prepare('SELECT * FROM pacts WHERE id = ?').bind(id).first();
  if (!pact) throw new HttpError(404, 'No letter at this address.');
  const { results } = await env.DB.prepare('SELECT * FROM clauses WHERE pact_id = ? ORDER BY position').bind(id).all();
  return { pact, clauses: results };
}

async function readPact(env, id) {
  const { pact, clauses } = await loadPact(env, id);
  const sealed = JSON.parse(pact.sealed_snapshot);
  const opened = pact.opened_snapshot ? JSON.parse(pact.opened_snapshot) : null;
  const assetIds = clauses.map((c) => c.asset_id).filter(Boolean);
  const sectorIds = clauses.map((c) => c.target_id).filter(Boolean);

  let live = null;
  try {
    live = narrow(await liveMarket(env, assetIds.length ? assetIds : [1], sectorIds), assetIds, sectorIds);
  } catch (err) {
    live = opened; // fall back to the last stored reading rather than failing the page
  }
  const reading = live ? readingFromSnapshot(live) : null;
  const isOpen = pact.status === 'opened';

  return json({
    id: pact.id,
    created_at: pact.created_at,
    signer: pact.signer,
    status: pact.status,
    opened_at: pact.opened_at,
    opened_reason: pact.opened_reason,
    cooling_minutes: pact.cooling_minutes,
    has_push: Boolean(pact.ntfy_topic),
    telegram: await telegramFor(env, pact),
    sample: isSample(env, pact.id),
    letter: isOpen ? JSON.parse(pact.letter) : null,
    sealed,
    opened,
    live,
    clauses: clauses.map((c) => ({
      id: c.id,
      kind: c.kind,
      asset_id: c.asset_id,
      asset_symbol: c.asset_symbol,
      target_id: c.target_id ?? null,
      threshold: c.threshold,
      sealed_price: c.sealed_price,
      line: lineOf(c),
      text: describe(c),
      action: c.action,
      action_label: ACTIONS[c.action],
      action_note: c.action_note,
      fired_at: c.fired_at,
      fired_value: c.fired_value,
      verdict: c.verdict,
      verdict_at: c.verdict_at,
      distance: !c.fired_at && reading ? distanceTo(c, reading) : null,
    })),
  });
}

async function openEarly(env, id) {
  const { pact, clauses } = await loadPact(env, id);
  if (pact.status === 'opened') return json({ ok: true, already: true });
  const assetIds = clauses.map((c) => c.asset_id).filter(Boolean);
  const sectorIds = clauses.map((c) => c.target_id).filter(Boolean);
  const snapshot = await takeSnapshot(cmcFor(env), assetIds, { full: true, sectors: sectorIds });
  await env.DB.prepare(
    `UPDATE pacts SET status = 'opened', opened_at = ?, opened_reason = 'early', opened_snapshot = ? WHERE id = ? AND status = 'sealed'`,
  )
    .bind(new Date().toISOString(), JSON.stringify(snapshot), id)
    .run();
  return json({ ok: true });
}

// The public sample letter (SAMPLE_LETTER in wrangler.toml) is linked from the
// home page so anyone can see a letter the market opened. Its verdicts stay
// open for every visitor, so nobody can mark it kept or broken for the rest.
const isSample = (env, id) => Boolean(env.SAMPLE_LETTER) && id === env.SAMPLE_LETTER;

async function setVerdict(request, env, id, clauseId) {
  if (isSample(env, id)) throw new HttpError(409, 'This is the public sample letter, so it stays unmarked. Your own letters record your verdict here.');
  const { verdict } = await readJson(request);
  if (verdict !== 'kept' && verdict !== 'broke') throw new HttpError(400, 'Verdict is "kept" or "broke".');
  const res = await env.DB.prepare(
    `UPDATE clauses SET verdict = ?, verdict_at = ? WHERE id = ? AND pact_id = ? AND fired_at IS NOT NULL`,
  )
    .bind(verdict, new Date().toISOString(), Number(clauseId), id)
    .run();
  if (!res.meta.changes) throw new HttpError(409, 'Only a rule that has fired can be marked kept or broken.');
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Rehearsal

async function rehearse(request, env) {
  const body = await readJson(request);
  const kind = String(body.kind || '');
  if (!KINDS[kind]) throw new HttpError(400, 'Unknown rule type.');
  const k = KINDS[kind];
  if (!k.price && !k.metric) throw new HttpError(400, 'Rehearsals replay prices and market-wide readings. This rule can be sealed, not replayed.');
  if (k.metric === 'liq_24h') {
    throw new HttpError(400, 'CoinMarketCap’s liquidation history was not answering when Mast was built (“The system is busy”), so liquidation rules can be sealed but not replayed.');
  }
  const assetId = Number(body.asset_id || 1);
  const threshold = Number(body.threshold);
  if (!Number.isFinite(threshold) || threshold <= 0) throw new HttpError(400, 'The rule needs a positive number.');
  const action = ACTIONS[body.action] ? body.action : 'hold';
  let sealedOn = String(body.sealed_on || '');
  if (sealedOn !== 'peak' && !/^\d{4}-\d{2}-\d{2}$/.test(sealedOn)) throw new HttpError(400, 'Pick a sealing date.');

  // Sequential: two parallel calls are enough to trip the keyless pool.
  const prices = await priceHistory(env, assetId);
  const fng = await fearGreedHistory(env);
  if (!prices.length) throw new HttpError(502, 'CoinMarketCap returned no history for that asset.');
  const series = {};
  if (k.metric === 'altseason') series.altseason = await altseasonSeries(env);
  if (k.metric === 'btc_dom') series.btc_dom = await dominanceSeries(env);
  if (k.metric === 'cmc100') series.cmc100 = await cmc100Series(env, request.url);

  // "peak" = the highest daily price in the window, leaving at least three
  // weeks after it so there is something to replay.
  const eligible = prices.slice(0, Math.max(1, prices.length - 21));
  const peak = eligible.reduce((best, p) => (p.price > best.price ? p : best), eligible[0]);
  if (sealedOn === 'peak') sealedOn = peak.day;

  const symbol = /^[A-Za-z0-9.-]{1,15}$/.test(String(body.asset_symbol || '')) ? String(body.asset_symbol) : null;
  const result = replay({ prices, fng, series, clause: { kind, threshold, asset_id: assetId, asset_symbol: symbol, action }, sealedOn });
  if (result.error) throw new HttpError(400, result.error);
  return json({
    ...result,
    asset_id: assetId,
    kind,
    threshold,
    action,
    sealed_on: sealedOn,
    first_day: prices[0].day,
    last_day: prices[prices.length - 1].day,
    peak: { day: peak.day, price: peak.price },
    candles: prices[0].low != null,
    metric: k.metric ?? null,
    history_from: k.metric && k.metric !== 'fng' ? (series[k.metric]?.[0]?.day ?? null) : null,
  });
}

// ---------------------------------------------------------------------------
// The tick: compare every armed rule with the market, open letters whose
// lines were crossed, and push a notification.

export async function tick(env) {
  const { results: armed } = await env.DB.prepare(
    `SELECT c.*, p.created_at AS sealed_at FROM clauses c JOIN pacts p ON p.id = c.pact_id
     WHERE c.fired_at IS NULL ORDER BY c.id LIMIT 2000`,
  ).all();
  if (!armed.length) return { armed: 0, fired: 0 };

  const cmc = cmcFor(env);
  const ids = [...new Set(armed.map((c) => c.asset_id).filter(Boolean))];
  // One batched quotes call and one Fear & Greed call, plus only the readings
  // armed rules watch: global metrics, Altcoin Season, the CMC 100, 24h
  // liquidations (market-wide and per coin), all-time highs, the most-visited
  // list, sector market caps.
  const snapshot = await takeSnapshot(cmc, ids, { full: false, ...readsNeeded(armed) });
  const reading = readingFromSnapshot(snapshot);

  // Lines touched between two checks: today's running high and low from one
  // batched ohlcv/latest call, for price rules on letters sealed before today (UTC).
  const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  const wickIds = [...new Set(armed.filter((c) => KINDS[c.kind]?.price && c.sealed_at < dayStart).map((c) => c.asset_id))];
  const ohlc = wickIds.length ? await cmc.ohlcvLatest(wickIds).catch(() => ({})) : {};

  const hits = [];
  for (const c of armed) {
    if (isCrossed(c, reading)) {
      hits.push({ c, value: readingFor(c, reading), wick: null });
      continue;
    }
    const wick = wickFor(c, ohlc[c.asset_id], c.sealed_at);
    if (wick) hits.push({ c, value: wick.value, wick });
  }

  const summary = { armed: armed.length, fired: hits.length, fng: snapshot.fng.value };
  if (wickIds.length) summary.wick_checked = wickIds.length;
  if (snapshot.altseason) summary.altseason = snapshot.altseason.value;
  if (snapshot.cmc100) summary.cmc100 = snapshot.cmc100.value;
  if (snapshot.liquidations) summary.liquidations_24h = Math.round(snapshot.liquidations.total_24h);
  if (snapshot.global) summary.btc_dominance = snapshot.global.btc_dominance;
  if (!hits.length) return summary;

  // Something opened: complete the snapshot with the wider market context.
  const before = cmc.log.length;
  snapshot.global ??= await cmc.globalMetrics().catch(() => null);
  snapshot.altseason ??= await cmc.altcoinSeason().catch(() => null);
  snapshot.cmc100 ??= await cmc.cmc100().catch(() => null);
  snapshot.liquidations ??= await cmc.liquidations().catch(() => null);
  const noAth = ids.filter((id) => snapshot.assets[id] && !snapshot.assets[id].ath);
  if (noAth.length) applyPerformance(snapshot.assets, await cmc.performance(noAth).catch(() => ({})));
  const noLiq = ids.filter((id) => snapshot.assets[id] && !('liq' in snapshot.assets[id]));
  if (noLiq.length) applyCoinLiquidations(snapshot.assets, noLiq, await cmc.coinLiquidations(noLiq).catch(() => null));
  snapshot.attention ??= attentionFrom(await cmc.mostVisited(VISITS_LIST_SIZE).catch(() => null));
  snapshot.postmarks.push(...postmarksSince(cmc, before));

  const now = new Date().toISOString();
  const byPact = Map.groupBy(hits, (h) => h.c.pact_id);
  let pushes = 0;
  for (const [pactId, pactHits] of byPact) {
    const { pact, clauses: all } = await loadPact(env, pactId);
    const pactSnapshot = narrow(
      snapshot,
      all.map((c) => c.asset_id).filter(Boolean),
      all.map((c) => c.target_id).filter(Boolean),
    );
    const wicks = Object.fromEntries(pactHits.filter((h) => h.wick).map((h) => [h.c.id, h.wick]));
    if (Object.keys(wicks).length) pactSnapshot.wicks = wicks;
    const stmts = pactHits.map(({ c, value }) =>
      env.DB.prepare('UPDATE clauses SET fired_at = ?, fired_value = ? WHERE id = ? AND fired_at IS NULL').bind(now, value, c.id),
    );
    if (pact.status === 'sealed') {
      stmts.push(
        env.DB.prepare(
          `UPDATE pacts SET status = 'opened', opened_at = ?, opened_reason = 'trigger', opened_snapshot = ? WHERE id = ? AND status = 'sealed'`,
        ).bind(now, JSON.stringify(pactSnapshot), pactId),
      );
    }
    await env.DB.batch(stmts);
    const message = pushMessage(pact, pactHits[0].c, pactSnapshot);
    if (pact.ntfy_topic) {
      const res = await sendPush(pact.ntfy_topic, message).catch(() => ({ sent: false }));
      if (res.sent) pushes++;
    }
    if (pact.tg_chat_id && env.TELEGRAM_BOT_TOKEN) {
      const res = await sendTelegram(env.TELEGRAM_BOT_TOKEN, pact.tg_chat_id, message).catch(() => ({ sent: false }));
      if (res.sent) pushes++;
    }
  }
  return { ...summary, letters: byPact.size, pushes };
}

// ---------------------------------------------------------------------------
// Dev only: a letter backdated to a past day, sealed with that day's real
// CoinMarketCap history, so the then-vs-now view can be shown without waiting
// weeks. Marked `backdated` and labelled as a demo everywhere it appears.

const DEMO_LETTER = {
  why: 'I bought BTC to hold through the next cycle, not the next month. I sized it so a 50% fall would hurt but would not change my life.',
  wrong: 'If I need this money within two years. Or if spot ETF holdings shrink for three months straight. Not the price, and not a headline.',
  note: 'You are going to feel like this time is different. You felt exactly that in February, and again in June. Read this twice, wait out the timer, then decide.',
};

async function seedDemo(request, env) {
  const body = await request.json().catch(() => ({}));
  const daysAgo = Math.min(300, Math.max(7, Number(body.days_ago) || 60));
  const sealedDay = new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
  const listing = await assetList(env);

  const assets = {};
  for (const id of [1, 1027]) {
    const hist = await priceHistory(env, id);
    const p = hist.find((x) => x.day >= sealedDay);
    if (!p) throw new HttpError(400, 'No history for that day.');
    const meta = listing.find((a) => a.id === id) ?? {};
    assets[id] = { id, symbol: meta.symbol, name: meta.name, price: p.price, pct_30d: p.pct_30d, market_cap: p.market_cap, last_updated: p.t };
  }
  const fngDay = (await fearGreedHistory(env)).filter((d) => d.day <= sealedDay).at(-1);
  const snapshot = {
    taken_at: `${sealedDay}T12:00:00.000Z`,
    backdated: true,
    fng: { value: fngDay.value, classification: fngDay.classification, updated: `${fngDay.day}T00:00:00.000Z` },
    global: null,
    altseason: null,
    assets,
    postmarks: [
      { endpoint: '/v2/cryptocurrency/quotes/historical', cmc_timestamp: assets[1].last_updated, credit_count: null, http: 200, keyless: !env.CMC_API_KEY },
      { endpoint: '/v3/fear-and-greed/historical', cmc_timestamp: `${fngDay.day}T00:00:00.000Z`, credit_count: null, http: 200, keyless: !env.CMC_API_KEY },
    ],
  };

  const topic = clip(body.ntfy_topic, 64) || null;
  if (topic && !TOPIC_RE.test(topic)) throw new HttpError(400, 'Bad ntfy topic.');
  const id = newId();
  const origin = new URL(request.url).origin;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO pacts (id, created_at, origin, signer, letter, cooling_minutes, ntfy_topic, status, sealed_snapshot, tg_code)
       VALUES (?, ?, ?, ?, ?, 10, ?, 'sealed', ?, ?)`,
    ).bind(id, snapshot.taken_at, origin, clip(body.signer, 60) || 'Demo', JSON.stringify(body.letter ?? DEMO_LETTER), topic, JSON.stringify(snapshot), newId().slice(0, 20)),
    env.DB.prepare(
      `INSERT INTO clauses (pact_id, position, kind, asset_id, asset_symbol, threshold, sealed_price, action, action_note)
       VALUES (?, 0, 'drop_pct', 1, ?, ?, ?, 'buy', ?)`,
    ).bind(id, assets[1].symbol || 'BTC', Number(body.threshold) || 20, assets[1].price, '$200, from savings, not from rent. Sell nothing.'),
  ]);
  return json({ id, url: `${origin}/p/${id}`, sealed_on: sealedDay }, 201);
}

// ---------------------------------------------------------------------------

async function stats(env) {
  const row = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM pacts WHERE status = 'sealed') AS sealed,
       (SELECT COUNT(*) FROM pacts WHERE status = 'opened') AS opened,
       (SELECT COUNT(*) FROM clauses WHERE verdict = 'kept') AS kept,
       (SELECT COUNT(*) FROM clauses WHERE verdict = 'broke') AS broke`,
  ).first();
  return row;
}

async function route(request, env) {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;

  if (pathname === '/api/market' && method === 'GET') {
    const snapshot = await liveMarket(env);
    return json({
      ...snapshot,
      fng_label: fngLabel(snapshot.fng.value),
      keyless: !env.CMC_API_KEY,
      stats: await stats(env),
      sample: env.SAMPLE_LETTER || null,
      telegram: Boolean(env.TELEGRAM_BOT_TOKEN),
    });
  }
  if (pathname === '/api/assets' && method === 'GET') return json(await assetList(env));
  if (pathname === '/api/asset' && method === 'GET') return json(await assetDetail(env, url.searchParams.get('id')));
  if (pathname === '/api/sectors' && method === 'GET') return json(await sectorList(env));
  if (pathname === '/api/usage' && method === 'GET') return json(await usage(env));
  if (pathname === '/api/endpoints' && method === 'GET') return json(await endpointCheck(env));
  if (pathname === '/api/judges' && method === 'GET') return json(await judgesInfo(env));
  if (pathname === '/api/telegram/webhook' && method === 'POST') return telegramWebhook(request, env);
  if (pathname === '/api/receipts' && method === 'GET') return json({ keyless: !env.CMC_API_KEY, calls: RECEIPTS });
  if (pathname === '/api/pacts' && method === 'POST') return createPact(request, env);
  if (pathname === '/api/rehearse' && method === 'POST') return rehearse(request, env);
  if (pathname.startsWith('/api/dev/') && method === 'POST') {
    if (env.DEV_TICK !== '1') throw new HttpError(404, 'Not found.');
    if (pathname === '/api/dev/tick') return json(await tick(env));
    if (pathname === '/api/dev/seed') return seedDemo(request, env);
  }

  const m = pathname.match(/^\/api\/pacts\/([a-z0-9]{22})(?:\/(open|clauses\/(\d+)\/verdict))?$/);
  if (m) {
    const [, id, action, clauseId] = m;
    if (!action && method === 'GET') return readPact(env, id);
    if (action === 'open' && method === 'POST') return openEarly(env, id);
    if (clauseId && method === 'POST') return setVerdict(request, env, id, clauseId);
  }
  throw new HttpError(404, 'Not found.');
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      if (err instanceof CmcError) {
        return json({ error: `CoinMarketCap said: ${err.message}`, endpoint: err.endpoint, code: err.code }, 502);
      }
      console.error(err);
      return json({ error: 'Something went wrong on our side.' }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      tick(env)
        .then((r) => console.log('tick', JSON.stringify(r)))
        .catch((err) => console.error('tick failed', err)),
    );
  },
};
