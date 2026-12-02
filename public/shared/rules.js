// Pure rule logic shared by the Worker, the cron tick, rehearsals, the tests
// and the browser (served from /shared/rules.js). No I/O in this file.

export const KINDS = {
  price_below: { label: 'falls below', unit: 'usd', asset: true },
  price_above: { label: 'rises above', unit: 'usd', asset: true },
  drop_pct: { label: 'drops', unit: 'pct', asset: true },
  rise_pct: { label: 'rises', unit: 'pct', asset: true },
  fng_at_most: { label: 'Fear & Greed reads at or below', unit: 'index', asset: false },
  fng_at_least: { label: 'Fear & Greed reads at or above', unit: 'index', asset: false },
};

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
  return kind === 'price_below' || kind === 'drop_pct' || kind === 'fng_at_most' ? 'down' : 'up';
}

/** The value a clause compares against, read from a market reading. */
export function readingFor(clause, market) {
  if (clause.kind.startsWith('fng_')) return market.fng?.value ?? null;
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
 * for price rules and in index points for Fear & Greed rules.
 * Zero or negative means the line is crossed.
 */
export function distanceTo(clause, market) {
  const value = readingFor(clause, market);
  if (value === null || value === undefined) return null;
  const line = lineOf(clause);
  const down = directionOf(clause.kind) === 'down';
  if (clause.kind.startsWith('fng_')) return down ? value - line : line - value;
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
  } else if (threshold > 100) {
    return { ok: false, error: 'Fear & Greed runs from 0 to 100.' };
  }

  if (isCrossed(clause, market)) {
    const what = KINDS[kind].asset ? `${clause.asset_symbol} is already past that line` : 'Fear & Greed is already past that line';
    return { ok: false, error: `${what}. A letter needs a moment that has not happened yet.` };
  }
  return { ok: true, clause };
}

/** Plain-English sentence for a clause: "BTC falls below $55,000". */
export function describe(clause) {
  const k = KINDS[clause.kind];
  if (!k) return clause.kind;
  if (k.unit === 'index') return `${k.label} ${clause.threshold}`;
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

/** Market reading shape used everywhere: { prices: {id: price}, symbols: {id: sym}, fng: {value} } */
export function readingFromSnapshot(snapshot) {
  const prices = {};
  const symbols = {};
  for (const [id, a] of Object.entries(snapshot.assets || {})) {
    prices[id] = a.price;
    symbols[id] = a.symbol;
  }
  return { prices, symbols, fng: snapshot.fng };
}
