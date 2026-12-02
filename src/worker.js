// Mast: write your rules while you're calm; Mast hands them back when you're not.
// Cloudflare Worker: JSON API + 5-minute cron that opens letters when the
// market crosses the lines their authors drew.

import { createCmc, CmcError } from './cmc.js';
import { takeSnapshot, narrow } from './snapshot.js';
import {
  ACTIONS,
  KINDS,
  describe,
  distanceTo,
  fngLabel,
  isCrossed,
  lineOf,
  metricsNeeded,
  readingFor,
  readingFromSnapshot,
  validateClause,
} from './rules.js';
import { replay } from './rehearsal.js';
import { TOPIC_RE, pushMessage, sendPush } from './notify.js';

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

async function liveMarket(env, assetIds = [1, 1027]) {
  const ids = [...new Set(assetIds.map(Number))].sort((a, b) => a - b);
  return cached(`market:${ids.join(',')}`, 60, () => takeSnapshot(cmcFor(env), ids, { full: true }));
}

async function assetList(env) {
  return cached('assets:v1', 900, async () => {
    const rows = await cmcFor(env).listings(300);
    return rows.map(({ id, symbol, name, slug, rank, price, pct_24h, pct_30d }) => ({
      id,
      symbol,
      name,
      slug,
      rank,
      price,
      pct_24h,
      pct_30d,
    }));
  });
}

async function priceHistory(env, assetId) {
  const days = Number(env.HISTORY_DAYS || 364);
  const today = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  return cached(`history:${assetId}:${start}`, 6 * 3600, () =>
    cmcFor(env).history(assetId, { start, end: today, interval: 'daily' }),
  );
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
  const assetIds = rawClauses.map((c) => Number(c.asset_id)).filter((id) => Number.isInteger(id) && id > 0);
  const snapshot = await takeSnapshot(cmcFor(env), assetIds, { full: true });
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
      `INSERT INTO pacts (id, created_at, origin, signer, letter, cooling_minutes, ntfy_topic, status, sealed_snapshot)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'sealed', ?)`,
    ).bind(id, now, origin, clip(body.signer, 60) || null, JSON.stringify(letter), cooling, topic, JSON.stringify(snapshot)),
    ...clauses.map((c, position) =>
      env.DB.prepare(
        `INSERT INTO clauses (pact_id, position, kind, asset_id, asset_symbol, threshold, sealed_price, action, action_note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(id, position, c.kind, c.asset_id, c.asset_symbol, c.threshold, c.sealed_price, c.action, c.action_note || null),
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

  let live = null;
  try {
    live = narrow(await liveMarket(env, assetIds.length ? assetIds : [1]), assetIds);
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
  const snapshot = await takeSnapshot(cmcFor(env), assetIds, { full: true });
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
  if (KINDS[kind].metric && KINDS[kind].metric !== 'fng') {
    throw new HttpError(400, 'Rehearsals replay daily prices and Fear & Greed. Altcoin Season and dominance rules can be sealed, not replayed.');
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

  // "peak" = the highest daily price in the window, leaving at least three
  // weeks after it so there is something to replay.
  const eligible = prices.slice(0, Math.max(1, prices.length - 21));
  const peak = eligible.reduce((best, p) => (p.price > best.price ? p : best), eligible[0]);
  if (sealedOn === 'peak') sealedOn = peak.day;

  const result = replay({ prices, fng, clause: { kind, threshold, asset_id: assetId, action }, sealedOn });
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
  });
}

// ---------------------------------------------------------------------------
// The tick: compare every armed rule with the market, open letters whose
// lines were crossed, and push a notification.

export async function tick(env) {
  const { results: armed } = await env.DB.prepare(
    `SELECT c.* FROM clauses c WHERE c.fired_at IS NULL ORDER BY c.id LIMIT 2000`,
  ).all();
  if (!armed.length) return { armed: 0, fired: 0 };

  const cmc = cmcFor(env);
  const ids = armed.map((c) => c.asset_id).filter(Boolean);
  // One batched quotes call and one Fear & Greed call, plus global metrics or
  // the Altcoin Season Index only when an armed rule watches them.
  const snapshot = await takeSnapshot(cmc, ids, { full: false, ...metricsNeeded(armed) });
  const reading = readingFromSnapshot(snapshot);
  const fired = armed.filter((c) => isCrossed(c, reading));
  const summary = { armed: armed.length, fired: fired.length, fng: snapshot.fng.value };
  if (snapshot.altseason) summary.altseason = snapshot.altseason.value;
  if (snapshot.global) summary.btc_dominance = snapshot.global.btc_dominance;
  if (!fired.length) return summary;

  // Something opened: complete the snapshot with the wider market context.
  const before = cmc.log.length;
  snapshot.global ??= await cmc.globalMetrics().catch(() => null);
  snapshot.altseason ??= await cmc.altcoinSeason().catch(() => null);
  snapshot.postmarks.push(
    ...cmc.log.slice(before).map(({ endpoint, cmc_timestamp, credit_count, http, keyless, roundtrip_ms }) => ({
      endpoint,
      cmc_timestamp,
      credit_count,
      http,
      keyless,
      roundtrip_ms,
    })),
  );

  const now = new Date().toISOString();
  const byPact = Map.groupBy(fired, (c) => c.pact_id);
  let pushes = 0;
  for (const [pactId, clauses] of byPact) {
    const { pact, clauses: all } = await loadPact(env, pactId);
    const pactSnapshot = narrow(snapshot, all.map((c) => c.asset_id).filter(Boolean));
    const stmts = clauses.map((c) =>
      env.DB.prepare('UPDATE clauses SET fired_at = ?, fired_value = ? WHERE id = ? AND fired_at IS NULL').bind(
        now,
        readingFor(c, reading),
        c.id,
      ),
    );
    if (pact.status === 'sealed') {
      stmts.push(
        env.DB.prepare(
          `UPDATE pacts SET status = 'opened', opened_at = ?, opened_reason = 'trigger', opened_snapshot = ? WHERE id = ? AND status = 'sealed'`,
        ).bind(now, JSON.stringify(pactSnapshot), pactId),
      );
    }
    await env.DB.batch(stmts);
    if (pact.ntfy_topic) {
      const res = await sendPush(pact.ntfy_topic, pushMessage(pact, clauses[0], pactSnapshot)).catch(() => ({ sent: false }));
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
      `INSERT INTO pacts (id, created_at, origin, signer, letter, cooling_minutes, ntfy_topic, status, sealed_snapshot)
       VALUES (?, ?, ?, ?, ?, 10, ?, 'sealed', ?)`,
    ).bind(id, snapshot.taken_at, origin, clip(body.signer, 60) || 'Demo', JSON.stringify(body.letter ?? DEMO_LETTER), topic, JSON.stringify(snapshot)),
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
    });
  }
  if (pathname === '/api/assets' && method === 'GET') return json(await assetList(env));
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
