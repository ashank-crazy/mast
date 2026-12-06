// Thin CoinMarketCap client.
//
// - With CMC_API_KEY set it calls the keyed Pro API (https://pro-api.coinmarketcap.com).
// - Without a key it falls back to the Keyless Public API (/public-api prefix),
//   which shares a small anonymous rate pool, so a key is strongly recommended.
//
// Every call is written to `log` as a "postmark": endpoint, CMC's own status
// timestamp, credits used and latency. Mast stores these next to each sealed
// letter so anyone can see exactly which CMC responses a number came from.

const KEYED_BASE = 'https://pro-api.coinmarketcap.com';
const KEYLESS_BASE = 'https://pro-api.coinmarketcap.com/public-api';
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);

export class CmcError extends Error {
  constructor(message, { endpoint, http, code } = {}) {
    super(message);
    this.name = 'CmcError';
    this.endpoint = endpoint;
    this.http = http;
    this.code = code;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createCmc(env = {}, { fetchImpl = fetch, retries = 2, timeoutMs = 10000, onCall = null } = {}) {
  const key = env.CMC_API_KEY || null;
  const base = key ? KEYED_BASE : KEYLESS_BASE;
  const log = [];

  async function get(endpoint, params = {}) {
    const url = new URL(base + endpoint);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    const headers = { Accept: 'application/json' };
    if (key) headers['X-CMC_PRO_API_KEY'] = key;

    let res = null;
    let body = null;
    let networkError = null;
    const started = Date.now();
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        res = await fetchImpl(url.toString(), { headers, signal: AbortSignal.timeout(timeoutMs) });
        networkError = null;
      } catch (err) {
        res = null;
        networkError = err;
      }
      if (res && (!RETRY_STATUSES.has(res.status) || attempt === retries)) break;
      if (attempt < retries) await sleep(400 * 2 ** attempt);
    }
    if (!res) {
      log.push({ endpoint, params, http: 0, keyless: !key, error: String(networkError?.message || networkError) });
      throw new CmcError(`Could not reach CoinMarketCap (${networkError?.name || 'network error'}).`, { endpoint, http: 0 });
    }
    let text;
    try {
      text = await res.text();
    } catch (err) {
      log.push({ endpoint, params, http: res.status, keyless: !key, error: String(err?.message || err) });
      throw new CmcError(`CoinMarketCap stopped mid-response (${err?.name || 'read error'}).`, { endpoint, http: 0 });
    }
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }

    const status = body?.status ?? {};
    const code = Number(status.error_code ?? (res.ok ? 0 : res.status));
    const entry = {
      endpoint,
      params,
      http: res.status,
      keyless: !key,
      cmc_timestamp: status.timestamp ?? null,
      credit_count: status.credit_count ?? null,
      elapsed_ms: status.elapsed ?? null,
      roundtrip_ms: Date.now() - started,
      error: code === 0 ? null : status.error_message || `HTTP ${res.status}`,
    };
    log.push(entry);
    if (onCall) onCall(entry, text);

    if (!res.ok || !body || code !== 0) {
      throw new CmcError(status.error_message || `CMC ${endpoint} failed with HTTP ${res.status}`, {
        endpoint,
        http: res.status,
        code,
      });
    }
    return body;
  }

  return {
    keyless: !key,
    log,
    get,

    /** Latest quotes for up to ~100 CMC ids. Returns { [id]: asset }. */
    async quotes(ids) {
      if (!ids.length) return {};
      const body = await get('/v3/cryptocurrency/quotes/latest', { id: ids.join(','), convert: 'USD' });
      const out = {};
      for (const row of asArray(body.data)) out[row.id] = normalizeAsset(row);
      return out;
    },

    /** Top listings, used for the asset picker and the study. Tags are slugs. */
    async listings(limit = 300) {
      const body = await get('/v3/cryptocurrency/listings/latest', { start: 1, limit, convert: 'USD' });
      return asArray(body.data).map((r) => ({
        ...normalizeAsset(r),
        tags: Array.isArray(r.tags) ? r.tags.map((t) => (typeof t === 'string' ? t : t?.slug)).filter(Boolean) : [],
      }));
    },

    async fearGreedLatest() {
      const { data } = await get('/v3/fear-and-greed/latest');
      return { value: Number(data.value), classification: data.value_classification, updated: data.update_time };
    },

    /** Daily Fear & Greed history, oldest first: [{ day: 'YYYY-MM-DD', value, classification }]. */
    async fearGreedHistory(limit = 500) {
      const { data } = await get('/v3/fear-and-greed/historical', { start: 1, limit });
      return asArray(data)
        .map((d) => ({
          day: new Date(Number(d.timestamp) * 1000).toISOString().slice(0, 10),
          value: Number(d.value),
          classification: d.value_classification,
        }))
        .sort((a, b) => a.day.localeCompare(b.day));
    },

    async globalMetrics() {
      const { data } = await get('/v1/global-metrics/quotes/latest', { convert: 'USD' });
      const usd = data.quote?.USD ?? {};
      return {
        total_market_cap: usd.total_market_cap ?? null,
        total_volume_24h: usd.total_volume_24h ?? null,
        btc_dominance: data.btc_dominance ?? null,
        eth_dominance: data.eth_dominance ?? null,
        market_cap_change_24h: usd.total_market_cap_yesterday_percentage_change ?? null,
      };
    },

    async altcoinSeason() {
      const { data } = await get('/v1/altcoin-season-index/latest');
      return { value: Number(data.altcoin_index), as_of: data.snapshot_time };
    },

    /** Today's running OHLCV (the UTC day so far) for several ids: { [id]: { open, high, low, close, time_open, time_high, time_low } }. */
    async ohlcvLatest(ids) {
      if (!ids.length) return {};
      const body = await get('/v2/cryptocurrency/ohlcv/latest', { id: ids.join(','), convert: 'USD' });
      const out = {};
      for (const row of asArray(body.data)) {
        const q = row.quote?.USD ?? {};
        out[row.id] = {
          open: q.open ?? null,
          high: q.high ?? null,
          low: q.low ?? null,
          close: q.close ?? null,
          time_open: row.time_open ?? null,
          time_high: row.time_high ?? null,
          time_low: row.time_low ?? null,
        };
      }
      return out;
    },

    /**
     * Daily OHLCV for several ids in one call, oldest first:
     * { [id]: [{ day, open, high, low, close, price, market_cap }] } where price is the close.
     */
    async ohlcvHistory(ids, { start, end }) {
      if (!ids.length) return {};
      const body = await get('/v2/cryptocurrency/ohlcv/historical', {
        id: ids.join(','),
        time_start: start,
        time_end: end,
        interval: 'daily',
        count: 10000,
        convert: 'USD',
      });
      // One id comes back as { id, quotes }; several come back keyed by id.
      const data = body.data?.quotes ? { [body.data.id]: body.data } : (body.data ?? {});
      const out = {};
      for (const [id, d] of Object.entries(data)) {
        out[id] = (d?.quotes ?? []).map((q) => {
          const u = q.quote?.USD ?? {};
          return {
            t: q.time_close ?? u.timestamp ?? q.time_open,
            day: String(q.time_open ?? u.timestamp).slice(0, 10),
            open: u.open,
            high: u.high,
            low: u.low,
            close: u.close,
            price: u.close,
            market_cap: u.market_cap ?? null,
          };
        });
      }
      return out;
    },

    /** All-time high per id, from CMC's price performance stats: { [id]: { ath, ath_at, atl } }. */
    async performance(ids) {
      if (!ids.length) return {};
      const body = await get('/v2/cryptocurrency/price-performance-stats/latest', {
        id: ids.join(','),
        time_period: 'all_time',
        convert: 'USD',
      });
      const out = {};
      for (const row of asArray(body.data)) {
        const period = row.periods?.all_time;
        const q = period?.quote?.USD ?? {};
        out[row.id] = { ath: q.high ?? null, ath_at: q.high_timestamp ?? period?.high_timestamp ?? null, atl: q.low ?? null };
      }
      return out;
    },

    /** CoinMarketCap's most-visited coins over the last 24 hours, most visited first. */
    async mostVisited(limit = 50) {
      const body = await get('/v1/cryptocurrency/trending/most-visited', { limit, time_period: '24h', convert: 'USD' });
      return asArray(body.data).map((r, i) => ({ id: r.id, symbol: r.symbol, name: r.name, position: i + 1 }));
    },

    /** Every sector category CMC tracks, with its market cap. */
    async categories(limit = 500) {
      const body = await get('/v1/cryptocurrency/categories', { limit });
      return asArray(body.data).map((c) => ({
        id: c.id,
        name: c.name,
        num_tokens: c.num_tokens ?? null,
        market_cap: c.market_cap ?? null,
        market_cap_change: c.market_cap_change ?? null,
        last_updated: c.last_updated ?? null,
      }));
    },

    /** The CMC 100 index: { value, pct_24h, as_of }. */
    async cmc100() {
      const { data } = await get('/v3/index/cmc100-latest');
      return { value: Number(data.value), pct_24h: data.value_24h_percentage_change ?? null, as_of: data.last_update ?? null };
    },

    /**
     * Daily CMC 100 values from `start` (ISO), oldest first: [{ day, value }].
     * The endpoint returns at most 10 points per call, so this pages forward
     * until it reaches `end` or `maxCalls`.
     */
    async cmc100History({ start, end = new Date().toISOString(), maxCalls = 40 } = {}) {
      const out = new Map();
      let from = new Date(start);
      for (let i = 0; i < maxCalls && from < new Date(end); i++) {
        const { data } = await get('/v3/index/cmc100-historical', { time_start: from.toISOString(), interval: 'daily', count: 10 });
        const rows = asArray(data);
        if (!rows.length) break;
        for (const r of rows) out.set(String(r.update_time).slice(0, 10), Number(r.value));
        const last = Date.parse(rows[rows.length - 1].update_time);
        if (!(last >= from.getTime())) break;
        from = new Date(last + 3600000); // an hour past the last point, so the next page starts with the next day
      }
      return [...out].map(([day, value]) => ({ day, value })).filter((p) => p.day <= end.slice(0, 10)).sort((a, b) => a.day.localeCompare(b.day));
    },

    /** Liquidations across derivatives exchanges, in USD: { total_24h, long_24h, short_24h, total_4h, total_1h }. */
    async liquidations() {
      const { data } = await get('/v5/derivatives/liquidations/quotes/latest');
      const q = asArray(data?.quotes).find((x) => x.symbol === 'USD') ?? asArray(data?.quotes)[0] ?? {};
      return {
        total_24h: q.total_liquidations_24h ?? null,
        long_24h: q.long_liquidations_24h ?? null,
        short_24h: q.short_liquidations_24h ?? null,
        total_4h: q.total_liquidations_4h ?? null,
        total_1h: q.total_liquidations_1h ?? null,
      };
    },

    /**
     * 24h liquidations per coin, keyed by CMC id: { total_24h, long_24h, short_24h, total_1h }.
     * One call returns the 100 coins with the most liquidated (out of ~1,000 with
     * perpetual futures); an id outside them costs one more call, filtered by crypto_id.
     * Coins with no derivatives market are simply absent.
     */
    async coinLiquidations(ids = []) {
      const path = '/v5/derivatives/liquidations/cryptocurrency/list/latest';
      const out = {};
      const read = (rows) => {
        for (const r of asArray(rows)) {
          const q = asArray(r.quotes).find((x) => x.symbol === 'USD') ?? asArray(r.quotes)[0];
          if (!q || !r.crypto_id) continue;
          out[r.crypto_id] = {
            total_24h: q.total_liquidations_24h ?? null,
            long_24h: q.long_liquidations_24h ?? null,
            short_24h: q.short_liquidations_24h ?? null,
            total_1h: q.total_liquidations_1h ?? null,
          };
        }
      };
      read((await get(path)).data?.cryptocurrencies);
      for (const id of ids.map(Number).filter((id) => !out[id]).slice(0, 10)) {
        const one = await get(path, { crypto_id: id }).catch(() => null);
        read(one?.data?.cryptocurrencies);
      }
      return out;
    },

    /** Daily Altcoin Season Index, oldest first. CMC keeps 7, 30 or 90 days. */
    async altseasonHistory(timeframe = '90d') {
      const { data } = await get('/v1/altcoin-season-index/historical', { timeframe });
      return asArray(data?.points).map((p) => ({ day: String(p.timestamp).slice(0, 10), value: Number(p.altcoin_index) }));
    },

    /** Daily total market cap and Bitcoin dominance, oldest first. */
    async globalHistory({ start, end }) {
      const { data } = await get('/v1/global-metrics/quotes/historical', { time_start: start, time_end: end, interval: 'daily', count: 400 });
      return asArray(data?.quotes).map((q) => ({
        day: String(q.timestamp).slice(0, 10),
        btc_dominance: q.btc_dominance ?? null,
        total_market_cap: q.quote?.USD?.total_market_cap ?? null,
      }));
    },

    /** Logos and categories for up to 100 ids: { [id]: { logo, category, date_added } }. */
    async info(ids) {
      if (!ids.length) return {};
      const { data } = await get('/v2/cryptocurrency/info', { id: ids.join(','), aux: 'logo,date_added' });
      const out = {};
      for (const row of asArray(data)) out[row.id] = { logo: row.logo ?? null, category: row.category ?? null, date_added: row.date_added ?? null };
      return out;
    },

    /** This key's plan and credit usage (costs no credits). */
    async keyInfo() {
      const { data } = await get('/v1/key/info');
      return { plan: data.plan ?? null, usage: data.usage ?? null };
    },

    /** Daily (or hourly) historical prices, oldest first: [{ t, day, price, pct_30d }]. */
    async history(id, { start, end, interval = 'daily' } = {}) {
      const body = await get('/v2/cryptocurrency/quotes/historical', {
        id,
        time_start: start,
        time_end: end,
        interval,
        count: 10000,
        convert: 'USD',
      });
      const quotes = body.data?.quotes ?? body.data?.[id]?.quotes ?? [];
      return quotes.map((q) => {
        const usd = q.quote?.USD ?? {};
        return {
          t: q.timestamp,
          day: q.timestamp.slice(0, 10),
          price: usd.price,
          pct_30d: usd.percent_change_30d ?? null,
          market_cap: usd.market_cap ?? null,
        };
      });
    },
  };
}

function asArray(x) {
  if (Array.isArray(x)) return x;
  if (x && typeof x === 'object') return Object.values(x).flat();
  return [];
}

/** v3 returns `quote` as an array; v1/v2 return an object keyed by currency. Normalise both. */
export function normalizeAsset(row) {
  const q = Array.isArray(row.quote) ? row.quote.find((x) => x.symbol === 'USD') ?? row.quote[0] : row.quote?.USD;
  return {
    id: row.id,
    symbol: row.symbol,
    name: row.name,
    slug: row.slug,
    rank: row.cmc_rank ?? null,
    price: q?.price ?? null,
    pct_1h: q?.percent_change_1h ?? null,
    pct_24h: q?.percent_change_24h ?? null,
    pct_7d: q?.percent_change_7d ?? null,
    pct_30d: q?.percent_change_30d ?? null,
    pct_90d: q?.percent_change_90d ?? null,
    market_cap: q?.market_cap ?? null,
    volume_24h: q?.volume_24h ?? null,
    last_updated: q?.last_updated ?? row.last_updated ?? null,
  };
}
