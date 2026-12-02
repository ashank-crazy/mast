// The study behind Mast's headline: rehearse one letter on every top coin.
//
// For each coin: seal a letter at its highest daily price of the past year
// with one rule, "if it drops 20% from here". Replay the year from
// CoinMarketCap's daily quotes and Fear & Greed history. Record when the letter
// would have opened, how that day felt, and what the price did next.
//
// Pure: scripts/study.mjs fetches the data, this file only counts.

import { replay } from './rehearsal.js';
import { fngLabel } from './rules.js';

// Things nobody panics over: pegged, wrapped, staked, bridged or tokenised assets.
export const SKIP_TAGS = new Set([
  'stablecoin',
  'usd-stablecoin',
  'fiat-stablecoin',
  'eur-stablecoin',
  'algorithmic-stablecoin',
  'asset-backed-stablecoin',
  'yield-bearing-stablecoin',
  'wrapped-tokens',
  'bridged-tokens',
  'liquid-staking-derivatives',
  'liquid-restaking-tokens',
  'tokenized-gold',
  'tokenized-commodities',
  'tokenized-stock',
  'tokenized-assets',
  'tokenized-treasury-bills',
]);

/** Would a person hold this, and could it make them panic? */
export function isHoldable(listing) {
  const tags = Array.isArray(listing.tags) ? listing.tags.map((t) => (typeof t === 'string' ? t : t?.slug)) : [];
  if (tags.some((t) => SKIP_TAGS.has(t))) return false;
  if (/^W[A-Z]{2,}$/.test(listing.symbol) && /wrapped/i.test(listing.name)) return false;
  return true;
}

/** Highest daily price, leaving at least `tail` days after it so there is something to replay. */
export function peakOf(prices, tail = 21) {
  const eligible = prices.slice(0, Math.max(1, prices.length - tail));
  return eligible.reduce((best, p) => (p.price > best.price ? p : best), eligible[0]);
}

export function median(xs) {
  const v = xs.filter((x) => x !== null && x !== undefined && !Number.isNaN(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const share = (part, whole) => (whole ? part / whole : null);

/**
 * @param {object} args
 * @param {{id:number, symbol:string, name:string, rank:number, prices:{day:string, price:number}[]}[]} args.coins
 * @param {{day:string, value:number}[]} args.fng  daily, oldest first
 * @param {number} [args.threshold]  the rule: "if it drops this % from where I sealed"
 * @param {number} [args.minDays]    coins younger than this are left out
 */
export function study({ coins, fng, threshold = 20, minDays = 300 }) {
  const rows = [];
  const excluded = [];
  for (const c of coins) {
    const prices = (c.prices || []).filter((p) => p.price > 0);
    if (prices.length < minDays) {
      excluded.push({ symbol: c.symbol, reason: `only ${prices.length} days of history` });
      continue;
    }
    const hi = Math.max(...prices.map((p) => p.price));
    const lo = Math.min(...prices.map((p) => p.price));
    if (hi / lo < 1.15) {
      excluded.push({ symbol: c.symbol, reason: 'moved less than 15% all year (pegged?)' });
      continue;
    }
    const peak = peakOf(prices);
    const r = replay({ prices, fng, clause: { kind: 'drop_pct', threshold, asset_id: c.id, action: 'hold' }, sealedOn: peak.day });
    rows.push({
      id: c.id,
      symbol: c.symbol,
      name: c.name,
      rank: c.rank,
      sealed: { day: r.sealed.day, price: r.sealed.price, fng: r.sealed.fng },
      line: r.line,
      opened: r.opened && { day: r.opened.day, price: r.opened.price, fng: r.opened.fng, days_waited: r.opened.days_waited },
      after: r.after && {
        d30: r.after.d30?.change ?? null,
        d90: r.after.d90?.change ?? null,
        worst: r.after.worst.change,
        now: r.after.now.change,
        recovered_days: r.after.recovered?.days ?? null,
      },
    });
  }

  const opened = rows.filter((r) => r.opened);
  const withFng = opened.filter((r) => r.opened.fng !== null);
  const fearful = withFng.filter((r) => /fear/i.test(fngLabel(r.opened.fng)));
  const extreme = withFng.filter((r) => fngLabel(r.opened.fng) === 'Extreme fear');
  const sealedFng = rows.map((r) => r.sealed.fng).filter((v) => v !== null);
  const with90 = opened.filter((r) => r.after.d90 !== null);
  const lower90 = with90.filter((r) => r.after.d90 < 0);

  return {
    rule: { kind: 'drop_pct', threshold, sealed_on: 'each coin’s highest daily price, at least 21 days before the end of the data' },
    summary: {
      coins: rows.length,
      opened: opened.length,
      opened_share: share(opened.length, rows.length),
      median_days_waited: median(opened.map((r) => r.opened.days_waited)),
      fng: {
        median_at_seal: median(sealedFng),
        median_at_open: median(withFng.map((r) => r.opened.fng)),
        fearful_at_open: fearful.length,
        fearful_share: share(fearful.length, withFng.length),
        extreme_at_open: extreme.length,
        extreme_share: share(extreme.length, withFng.length),
        with_reading: withFng.length,
      },
      after: {
        median_worst: median(opened.map((r) => r.after.worst)),
        with_d90: with90.length,
        median_d90: median(with90.map((r) => r.after.d90)),
        lower_d90: lower90.length,
        lower_d90_share: share(lower90.length, with90.length),
        recovered: opened.filter((r) => r.after.recovered_days !== null).length,
      },
    },
    rows,
    excluded,
  };
}
