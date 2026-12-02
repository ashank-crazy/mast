// Pure rule logic shared by the Worker, the cron tick, rehearsals, the tests
// and the browser (served from /shared/rules.js). No I/O in this file.

export const KINDS = {
  price_below: { label: 'falls below', unit: 'usd', asset: true, dir: 'down' },
  price_above: { label: 'rises above', unit: 'usd', asset: true, dir: 'up' },
  drop_pct: { label: 'drops', unit: 'pct', asset: true, dir: 'down' },
  rise_pct: { label: 'rises', unit: 'pct', asset: true, dir: 'up' },
  fng_at_most: { label: 'Fear & Greed reads at or below', unit: 'index', asset: false, dir: 'down', metric: 'fng' },
  fng_at_least: { label: 'Fear & Greed reads at or above', unit: 'index', asset: false, dir: 'up', metric: 'fng' },
  alt_at_least: { label: 'the Altcoin Season Index reads at or above', unit: 'index', asset: false, dir: 'up', metric: 'altseason' },
  alt_at_most: { label: 'the Altcoin Season Index reads at or below', unit: 'index', asset: false, dir: 'down', metric: 'altseason' },
  dom_above: { label: 'Bitcoin dominance rises above', unit: 'share', asset: false, dir: 'up', metric: 'btc_dom' },
  dom_below: { label: 'Bitcoin dominance falls below', unit: 'share', asset: false, dir: 'down', metric: 'btc_dom' },
};

/**
 * Market-wide readings a rule can watch, all from CoinMarketCap:
 * Fear & Greed (/v3/fear-and-greed/latest), the Altcoin Season Index
 * (/v1/altcoin-season-index/latest) and Bitcoin dominance
 * (/v1/global-metrics/quotes/latest). Each runs from 0 to 100.
 */
export const METRICS = {
  fng: { name: 'Fear & Greed', read: (m) => m.fng?.value },
  altseason: { name: 'Altcoin Season Index', read: (m) => m.altseason?.value },
  btc_dom: { name: 'Bitcoin dominance', read: (m) => m.global?.btc_dominance, suffix: '%' },
};

/** The current value of a market-wide metric in a reading or snapshot, or null. */
export function metricValue(market, metric) {
  const v = METRICS[metric]?.read(market ?? {});
  return v === undefined || v === null || Number.isNaN(Number(v)) ? null : Number(v);
}

/** "62.4%" for dominance, "56" for the indexes. */
export function formatMetric(metric, value) {
  if (value === null || value === undefined) return '—';
  return METRICS[metric]?.suffix ? `${Number(value).toFixed(1)}${METRICS[metric].suffix}` : String(Math.round(value));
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
 * The absolute line a clause watches. Percentage rules are anchored to the
 * price on the day the letter was sealed, so "drops 20%" means 20% below
 * the price you saw while you were writing.
 */
export function lineOf(clause) {
  const t = Number(clause.threshold);
  switch (clause.kind) {
    case 'drop_pct':
      return clause.sealed_price * (1 - t / 100);
    case 'rise_pct':
      return clause.sealed_price * (1 + t / 100);
    default:
      return t;
  }
}

/** Direction the market has to move for the clause to fire. */
export function directionOf(kind) {
  return KINDS[kind]?.dir ?? 'up';
}

/** The value a clause compares against, read from a market reading. */
export function readingFor(clause, market) {
  const metric = KINDS[clause.kind]?.metric;
  if (metric) return metricValue(market, metric);
  return market.prices?.[clause.asset_id] ?? null;
}

export function isCrossed(clause, market) {
  const value = readingFor(clause, market);
  if (value === null || value === undefined || Number.isNaN(value)) return false;
  const line = lineOf(clause);
  return directionOf(clause.kind) === 'down' ? value <= line : value >= line;
}

/**
 * How far the market still has to travel, as a fraction of today's value
 * for price rules and in points for market-wide rules (index points, or
 * percentage points of dominance). Zero or negative means the line is crossed.
 */
export function distanceTo(clause, market) {
  const value = readingFor(clause, market);
  if (value === null || value === undefined) return null;
  const line = lineOf(clause);
  const down = directionOf(clause.kind) === 'down';
  if (KINDS[clause.kind]?.metric) return down ? value - line : line - value;
  return down ? (value - line) / value : (line - value) / value;
}

/**
 * Validates one clause from user input. Returns { ok, clause } or { ok: false, error }.
 * `market` is today's reading, used to refuse lines that are already crossed:
 * a letter needs a moment that has not happened yet.
 */
export function validateClause(input, market) {
  const kind = String(input.kind || '');
  if (!KINDS[kind]) return { ok: false, error: `Unknown rule type "${kind}".` };
  const threshold = Number(input.threshold);
  if (!Number.isFinite(threshold) || threshold <= 0) return { ok: false, error: 'Every rule needs a positive number.' };

  const action = String(input.action || '');
  if (!ACTIONS[action]) return { ok: false, error: `Unknown action "${action}".` };
  const action_note = String(input.action_note || '').slice(0, 280);

  const clause = { kind, threshold, action, action_note, asset_id: null, asset_symbol: null, sealed_price: null };

  if (KINDS[kind].asset) {
    const id = Number(input.asset_id);
    const price = market.prices?.[id];
    if (!Number.isInteger(id) || !price) return { ok: false, error: 'Pick an asset CoinMarketCap can price.' };
    clause.asset_id = id;
    clause.asset_symbol = market.symbols?.[id] ?? String(input.asset_symbol || '').slice(0, 16);
    clause.sealed_price = price;
    if (KINDS[kind].unit === 'pct' && threshold >= (kind === 'drop_pct' ? 100 : 10000)) {
      return { ok: false, error: 'That percentage is out of range.' };
    }
  } else {
    const name = METRICS[KINDS[kind].metric].name;
    if (threshold > 100) return { ok: false, error: `${name} runs from 0 to 100.` };
    if (metricValue(market, KINDS[kind].metric) === null) {
      return { ok: false, error: `CoinMarketCap did not return a ${name} reading just now, so there is nothing to seal it against. Try again in a minute.` };
    }
  }

  if (isCrossed(clause, market)) {
    const what = KINDS[kind].asset ? clause.asset_symbol : METRICS[KINDS[kind].metric].name;
    return { ok: false, error: `${what} is already past that line. A letter needs a moment that has not happened yet.` };
  }
  return { ok: true, clause };
}

/** Plain-English sentence for a clause: "BTC falls below $55,000". */
export function describe(clause) {
  const k = KINDS[clause.kind];
  if (!k) return clause.kind;
  if (k.metric) return `${k.label} ${formatMetric(k.metric, clause.threshold)}`;
  if (k.unit === 'pct') {
    return `${clause.asset_symbol} ${k.label} ${clause.threshold}% (to ${usd(lineOf(clause))})`;
  }
  return `${clause.asset_symbol} ${k.label} ${usd(clause.threshold)}`;
}

export function usd(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const abs = Math.abs(n);
  const digits = abs >= 1000 ? 0 : abs >= 1 ? 2 : abs >= 0.01 ? 4 : 8;
  return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/**
 * Market reading shape used everywhere:
 * { prices: {id: price}, symbols: {id: sym}, fng: {value}, altseason: {value}, global: {btc_dominance} }
 */
export function readingFromSnapshot(snapshot) {
  const prices = {};
  const symbols = {};
  for (const [id, a] of Object.entries(snapshot.assets || {})) {
    prices[id] = a.price;
    symbols[id] = a.symbol;
  }
  return { prices, symbols, fng: snapshot.fng, altseason: snapshot.altseason ?? null, global: snapshot.global ?? null };
}

/** Which optional CoinMarketCap reads a set of rules needs, so the cron only pays for what is armed. */
export function metricsNeeded(clauses) {
  const metrics = new Set(clauses.map((c) => KINDS[c.kind]?.metric).filter(Boolean));
  return { altseason: metrics.has('altseason'), global: metrics.has('btc_dom') };
}
