// Pure rule logic shared by the Worker, the cron tick, rehearsals, the tests
// and the browser (served from /shared/rules.js). No I/O in this file.
//
// A rule watches one CoinMarketCap reading and fires when it crosses a line:
//   - an asset's price (quotes/latest; intraday highs and lows from ohlcv/latest)
//   - how far an asset sits below its all-time high (price-performance-stats)
//   - an asset's place on CMC's most-visited list (trending/most-visited)
//   - dollars of an asset's positions liquidated in 24h (derivatives liquidations per coin)
//   - a sector's market cap (cryptocurrency/categories)
//   - a market-wide reading: Fear & Greed, Altcoin Season, Bitcoin dominance,
//     the CMC 100 index, and 24h liquidations across derivatives exchanges

export const KINDS = {
  price_below: { label: 'falls below', unit: 'usd', asset: true, price: true, dir: 'down' },
  price_above: { label: 'rises above', unit: 'usd', asset: true, price: true, dir: 'up' },
  drop_pct: { label: 'drops', unit: 'pct', asset: true, price: true, dir: 'down' },
  rise_pct: { label: 'rises', unit: 'pct', asset: true, price: true, dir: 'up' },
  ath_drawdown: { label: 'falls to at least', unit: 'below_ath', asset: true, dir: 'up', per: 'from_ath' },
  visited_top: { label: 'enters CoinMarketCap’s most-visited top', unit: 'position', asset: true, dir: 'down', per: 'visits' },
  coin_liq_above: { label: 'positions liquidated in 24h reach', unit: 'usd', asset: true, dir: 'up', per: 'coin_liq' },
  sector_rise_pct: { label: 'rises', unit: 'pct', sector: true, dir: 'up' },
  sector_drop_pct: { label: 'drops', unit: 'pct', sector: true, dir: 'down' },
  fng_at_most: { label: 'Fear & Greed reads at or below', unit: 'index', asset: false, dir: 'down', metric: 'fng' },
  fng_at_least: { label: 'Fear & Greed reads at or above', unit: 'index', asset: false, dir: 'up', metric: 'fng' },
  alt_at_least: { label: 'the Altcoin Season Index reads at or above', unit: 'index', asset: false, dir: 'up', metric: 'altseason' },
  alt_at_most: { label: 'the Altcoin Season Index reads at or below', unit: 'index', asset: false, dir: 'down', metric: 'altseason' },
  dom_above: { label: 'Bitcoin dominance rises above', unit: 'share', asset: false, dir: 'up', metric: 'btc_dom' },
  dom_below: { label: 'Bitcoin dominance falls below', unit: 'share', asset: false, dir: 'down', metric: 'btc_dom' },
  cmc100_drop_pct: { label: 'the CMC 100 index drops', unit: 'pct', asset: false, dir: 'down', metric: 'cmc100' },
  cmc100_rise_pct: { label: 'the CMC 100 index rises', unit: 'pct', asset: false, dir: 'up', metric: 'cmc100' },
  liq_above: { label: '24h liquidations across the market reach', unit: 'usd', asset: false, dir: 'up', metric: 'liq_24h' },
};

/** Most-visited positions are read from the top 50; anything further down counts as this. */
export const VISITS_LIST_SIZE = 50;
export const UNLISTED = 999;

/**
 * Market-wide readings a rule can watch, all from CoinMarketCap:
 * Fear & Greed (/v3/fear-and-greed/latest), the Altcoin Season Index
 * (/v1/altcoin-season-index/latest) and Bitcoin dominance
 * (/v1/global-metrics/quotes/latest) run from 0 to 100. The CMC 100 index
 * (/v3/index/cmc100-latest) is watched in % from where it was sealed, and 24h
 * liquidations (/v5/derivatives/liquidations/quotes/latest) in dollars.
 */
export const METRICS = {
  fng: { name: 'Fear & Greed', read: (m) => m.fng?.value, max: 100 },
  altseason: { name: 'Altcoin Season Index', read: (m) => m.altseason?.value, max: 100 },
  btc_dom: { name: 'Bitcoin dominance', read: (m) => m.global?.btc_dominance, suffix: '%', max: 100 },
  cmc100: { name: 'CMC 100 index', read: (m) => m.cmc100?.value, decimals: 2 },
  liq_24h: { name: '24h liquidations', read: (m) => m.liquidations?.total_24h, money: true },
};

const num = (v) => (v === undefined || v === null || Number.isNaN(Number(v)) ? null : Number(v));

/** The current value of a market-wide metric in a reading or snapshot, or null. */
export function metricValue(market, metric) {
  return num(METRICS[metric]?.read(market ?? {}));
}

/** "62.4%" for dominance, "56" for the indexes, "116.14" for the CMC 100, "$1.2B" for liquidations. */
export function formatMetric(metric, value) {
  if (value === null || value === undefined) return '—';
  const m = METRICS[metric];
  if (m?.money) return compactUsd(Number(value));
  if (m?.decimals) return Number(value).toFixed(m.decimals);
  return m?.suffix ? `${Number(value).toFixed(1)}${m.suffix}` : String(Math.round(value));
}

/** Percent below the all-time high: 0 at the high, 50 at half of it. */
export function belowAth(price, ath) {
  if (!price || !ath) return null;
  return Math.max(0, (1 - price / ath) * 100);
}

export const ACTIONS = {
  hold: 'Hold. Sell nothing.',
  buy: 'Buy more.',
  sell: 'Sell some.',
  wait: 'Do nothing for 72 hours.',
  review: 'Re-read my thesis before touching anything.',
};

const FNG_BANDS = [
  [25, 'Extreme fear'],
  [45, 'Fear'],
  [55, 'Neutral'],
  [75, 'Greed'],
  [101, 'Extreme greed'],
];

export function fngLabel(value) {
  for (const [max, label] of FNG_BANDS) if (value < max) return label;
  return 'Extreme greed';
}

/**
 * The line a clause watches. Percentage rules (asset or sector) are anchored to
 * the value on the day the letter was sealed, so "drops 20%" means 20% below
 * what you saw while you were writing. Every other rule's line is its threshold.
 */
export function lineOf(clause) {
  const t = Number(clause.threshold);
  if (KINDS[clause.kind]?.unit === 'pct') {
    return directionOf(clause.kind) === 'down' ? clause.sealed_price * (1 - t / 100) : clause.sealed_price * (1 + t / 100);
  }
  return t;
}

/** Direction the market has to move for the clause to fire. */
export function directionOf(kind) {
  return KINDS[kind]?.dir ?? 'up';
}

/** The value a clause compares against, read from a market reading. */
export function readingFor(clause, market) {
  const k = KINDS[clause.kind];
  if (!k || !market) return null;
  if (k.metric) return metricValue(market, k.metric);
  if (k.sector) return num(market.sectors?.[clause.target_id]?.market_cap);
  if (k.per === 'from_ath') return belowAth(market.prices?.[clause.asset_id], market.ath?.[clause.asset_id]);
  if (k.per === 'visits') return market.attention ? (market.attention.positions?.[clause.asset_id] ?? UNLISTED) : null;
  if (k.per === 'coin_liq') return num(market.coin_liq?.[clause.asset_id]);
  return num(market.prices?.[clause.asset_id]);
}

export function isCrossed(clause, market) {
  const value = readingFor(clause, market);
  if (value === null || value === undefined || Number.isNaN(value)) return false;
  const line = lineOf(clause);
  return directionOf(clause.kind) === 'down' ? value <= line : value >= line;
}

/**
 * A price line touched between two 5-minute checks. CMC's ohlcv/latest gives
 * the UTC day's running high and low. It only counts for letters sealed before
 * that day began, so the whole range comes after the seal.
 * Returns { value, at } or null.
 */
export function wickFor(clause, ohlc, sealedAt) {
  const k = KINDS[clause.kind];
  if (!k?.price || !ohlc?.time_open || !sealedAt) return null;
  if (Date.parse(sealedAt) >= Date.parse(ohlc.time_open)) return null;
  const line = lineOf(clause);
  if (k.dir === 'down' && ohlc.low != null && ohlc.low <= line) return { value: ohlc.low, at: ohlc.time_low ?? null };
  if (k.dir === 'up' && ohlc.high != null && ohlc.high >= line) return { value: ohlc.high, at: ohlc.time_high ?? null };
  return null;
}

/** Rules measured in points (index points, percentage points, list places) rather than as a fraction of a price. */
/** Index levels, dominance, ATH distance and list places are measured in points; prices, caps and dollars in %. */
export const inPoints = (kind) => {
  const k = KINDS[kind];
  if (!k || k.unit === 'pct' || k.unit === 'usd') return false;
  return Boolean(k.metric || k.per);
};

/**
 * How far the market still has to travel: a fraction of today's value for
 * price and sector rules, points for everything else. Zero or negative means
 * the line is crossed.
 */
export function distanceTo(clause, market) {
  const value = readingFor(clause, market);
  if (value === null || value === undefined) return null;
  const line = lineOf(clause);
  const down = directionOf(clause.kind) === 'down';
  if (inPoints(clause.kind)) return down ? value - line : line - value;
  return down ? (value - line) / value : (line - value) / value;
}

/** What a clause watches, by name: "BTC", "the Memes sector", "Fear & Greed". */
export function subjectOf(clause) {
  const k = KINDS[clause.kind];
  if (k?.metric) return METRICS[k.metric].name;
  if (k?.sector) return `the ${clause.asset_symbol} sector`;
  return clause.asset_symbol;
}

/**
 * Validates one clause from user input. Returns { ok, clause } or { ok: false, error }.
 * `market` is today's reading, used to refuse lines that are already crossed:
 * a letter needs a moment that has not happened yet.
 */
export function validateClause(input, market) {
  const kind = String(input.kind || '');
  const k = KINDS[kind];
  if (!k) return { ok: false, error: `Unknown rule type "${kind}".` };
  const threshold = Number(input.threshold);
  if (!Number.isFinite(threshold) || threshold <= 0) return { ok: false, error: 'Every rule needs a positive number.' };

  const action = String(input.action || '');
  if (!ACTIONS[action]) return { ok: false, error: `Unknown action "${action}".` };
  const action_note = String(input.action_note || '').slice(0, 280);

  const clause = { kind, threshold, action, action_note, asset_id: null, asset_symbol: null, sealed_price: null, target_id: null };
  const retry = 'so there is nothing to seal it against. Try again in a minute.';

  if (k.asset) {
    const id = Number(input.asset_id);
    const price = market.prices?.[id];
    if (!Number.isInteger(id) || !price) return { ok: false, error: 'Pick an asset CoinMarketCap can price.' };
    clause.asset_id = id;
    clause.asset_symbol = market.symbols?.[id] ?? String(input.asset_symbol || '').slice(0, 16);
    clause.sealed_price = price;
    if (k.unit === 'pct' && threshold >= (kind === 'drop_pct' ? 100 : 10000)) return { ok: false, error: 'That percentage is out of range.' };
    if (k.per === 'from_ath') {
      if (threshold >= 100) return { ok: false, error: 'A coin can be at most 99.99% below its all-time high.' };
      if (!market.ath?.[id]) return { ok: false, error: `CoinMarketCap did not return an all-time high for ${clause.asset_symbol} just now, ${retry}` };
    }
    if (k.per === 'visits') {
      if (!Number.isInteger(threshold) || threshold > VISITS_LIST_SIZE) {
        return { ok: false, error: `Pick a whole number from 1 to ${VISITS_LIST_SIZE} for the most-visited list.` };
      }
      if (!market.attention) return { ok: false, error: `CoinMarketCap did not return its most-visited list just now, ${retry}` };
    }
    if (k.per === 'coin_liq') {
      if (!market.coin_liq) return { ok: false, error: `CoinMarketCap did not return liquidations just now, ${retry}` };
      if (market.coin_liq[id] == null) {
        return { ok: false, error: `CoinMarketCap has no liquidation data for ${clause.asset_symbol}: only coins traded as perpetual futures have it.` };
      }
    }
  } else if (k.sector) {
    const id = String(input.target_id || '');
    const sector = market.sectors?.[id];
    if (!sector?.market_cap) return { ok: false, error: 'Pick a sector CoinMarketCap tracks.' };
    clause.target_id = id;
    clause.asset_symbol = sector.name;
    clause.sealed_price = sector.market_cap;
    if (threshold >= (kind === 'sector_drop_pct' ? 100 : 10000)) return { ok: false, error: 'That percentage is out of range.' };
  } else {
    const m = METRICS[k.metric];
    const now = metricValue(market, k.metric);
    if (now === null) return { ok: false, error: `CoinMarketCap did not return a ${m.name} reading just now, ${retry}` };
    if (m.max && threshold > m.max) return { ok: false, error: `${m.name} runs from 0 to ${m.max}.` };
    if (k.unit === 'pct') {
      if (threshold >= (k.dir === 'down' ? 100 : 10000)) return { ok: false, error: 'That percentage is out of range.' };
      clause.sealed_price = now; // the index level the % is measured from
    }
  }

  if (isCrossed(clause, market)) {
    const now = readingFor(clause, market);
    const where =
      k.per === 'visits'
        ? `${clause.asset_symbol} is already #${now} on CoinMarketCap’s most-visited list`
        : k.per === 'from_ath'
          ? `${clause.asset_symbol} is already ${now.toFixed(1)}% below its all-time high`
          : k.per === 'coin_liq'
            ? `${compactUsd(now)} of ${clause.asset_symbol} positions have already been liquidated in the last 24 hours`
            : `${subjectOf(clause)} is already past that line`;
    return { ok: false, error: `${where}. A letter needs a moment that has not happened yet.` };
  }
  return { ok: true, clause };
}

/** Plain-English sentence for a clause: "BTC falls below $55,000". */
export function describe(clause) {
  const k = KINDS[clause.kind];
  if (!k) return clause.kind;
  const t = clause.threshold;
  if (k.metric && k.unit === 'pct') return `${k.label} ${t}% (to ${formatMetric(k.metric, lineOf(clause))})`;
  if (k.metric) return `${k.label} ${formatMetric(k.metric, t)}`;
  if (k.sector) return `the ${clause.asset_symbol} sector’s market cap ${k.label} ${t}% (to ${compactUsd(lineOf(clause))})`;
  if (k.per === 'from_ath') return `${clause.asset_symbol} ${k.label} ${t}% below its all-time high`;
  if (k.per === 'visits') {
    return t === 1
      ? `${clause.asset_symbol} becomes CoinMarketCap’s most-visited coin`
      : `${clause.asset_symbol} enters CoinMarketCap’s top ${t} most-visited coins`;
  }
  if (k.per === 'coin_liq') return `${compactUsd(t)} of ${clause.asset_symbol} positions get liquidated within 24 hours`;
  if (k.unit === 'pct') return `${clause.asset_symbol} ${k.label} ${t}% (to ${usd(lineOf(clause))})`;
  return `${clause.asset_symbol} ${k.label} ${usd(t)}`;
}

export function usd(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const abs = Math.abs(n);
  const digits = abs >= 1000 ? 0 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 8;
  return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** "$2.06T", "$41.3B", "$870M": for market caps. */
export function compactUsd(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(0)}M`;
  return usd(n);
}

/**
 * Market reading shape used everywhere:
 * { prices, symbols, ath: {id: high}, fng: {value}, altseason: {value}, global: {btc_dominance},
 *   cmc100: {value}, liquidations: {total_24h}, coin_liq: {id: dollars in 24h},
 *   attention: {positions: {id: place}}, sectors: {id: {name, market_cap}} }
 */
export function readingFromSnapshot(snapshot) {
  const prices = {};
  const symbols = {};
  const ath = {};
  const coinLiq = {};
  let liqRead = false;
  for (const [id, a] of Object.entries(snapshot.assets || {})) {
    prices[id] = a.price;
    symbols[id] = a.symbol;
    if (a.ath) ath[id] = a.ath;
    if ('liq' in a) {
      liqRead = true;
      coinLiq[id] = a.liq?.total_24h ?? null;
    }
  }
  return {
    prices,
    symbols,
    ath,
    fng: snapshot.fng,
    altseason: snapshot.altseason ?? null,
    global: snapshot.global ?? null,
    cmc100: snapshot.cmc100 ?? null,
    liquidations: snapshot.liquidations ?? null,
    coin_liq: liqRead ? coinLiq : null,
    attention: snapshot.attention ?? null,
    sectors: snapshot.sectors ?? null,
  };
}

/**
 * Which optional CoinMarketCap reads a set of rules needs, so the cron only
 * pays for what is armed: global metrics, the Altcoin Season Index, the CMC 100,
 * market-wide and per-coin liquidations, all-time highs (per asset), the
 * most-visited list, and sector market caps.
 */
export function readsNeeded(clauses) {
  const metrics = new Set(clauses.map((c) => KINDS[c.kind]?.metric).filter(Boolean));
  const athIds = new Set();
  const liqIds = new Set();
  const sectorIds = new Set();
  let attention = false;
  for (const c of clauses) {
    const k = KINDS[c.kind];
    if (k?.per === 'from_ath') athIds.add(Number(c.asset_id));
    if (k?.per === 'coin_liq') liqIds.add(Number(c.asset_id));
    if (k?.per === 'visits') attention = true;
    if (k?.sector && c.target_id) sectorIds.add(String(c.target_id));
  }
  return {
    altseason: metrics.has('altseason'),
    global: metrics.has('btc_dom'),
    cmc100: metrics.has('cmc100'),
    liquidations: metrics.has('liq_24h'),
    coinLiquidations: [...liqIds],
    performance: [...athIds],
    attention,
    sectors: [...sectorIds],
  };
}
