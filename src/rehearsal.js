// Rehearsal: "if I had sealed this letter on that day, when would it have
// opened, how would it have felt, and what happened next?"
// replay() is pure so it can be tested against fixed series.

import { KINDS, METRICS, isCrossed, lineOf, fngLabel } from './rules.js';

const DAY = 86400000;

/**
 * @param {object} args
 * @param {{day:string, price:number, low?:number, high?:number, open?:number, pct_30d?:number}[]} args.prices
 *   daily, oldest first; price is the close. With low/high (CMC OHLCV), price
 *   rules see the day's whole range, as the cron does with ohlcv/latest.
 * @param {{day:string, value:number}[]} args.fng                       daily, oldest first
 * @param {Object<string, {day:string, value:number}[]>} [args.series]  other market-wide
 *   readings by metric (altseason, btc_dom, cmc100), daily, oldest first
 * @param {object} args.clause   { kind, threshold, asset_id, action }
 * @param {string} args.sealedOn 'YYYY-MM-DD'
 */
export function replay({ prices, fng, series = {}, clause, sealedOn }) {
  const fngByDay = new Map(fng.map((d) => [d.day, d.value]));
  const byDay = Object.fromEntries(Object.entries(series).map(([m, pts]) => [m, new Map(pts.map((p) => [p.day, p.value]))]));
  const kind = KINDS[clause.kind];
  const metric = kind?.metric ?? null;
  const watchedOn = (day) => (metric === 'fng' ? (fngByDay.get(day) ?? null) : metric ? (byDay[metric]?.get(day) ?? null) : null);
  const marketOn = (day, price) => ({
    prices: { [clause.asset_id]: price },
    fng: { value: fngByDay.get(day) ?? null },
    altseason: { value: byDay.altseason?.get(day) ?? null },
    global: { btc_dominance: byDay.btc_dom?.get(day) ?? null },
    cmc100: { value: byDay.cmc100?.get(day) ?? null },
  });

  const start = prices.findIndex((p) => p.day >= sealedOn);
  if (start < 0) return { error: 'No price history on or after that date.' };
  const sealed = prices[start];

  // Market-wide rules need a reading on the day of sealing.
  if (metric && watchedOn(sealed.day) === null) {
    const from = metric === 'fng' ? fng[0]?.day : series[metric]?.[0]?.day;
    return { error: `CoinMarketCap’s ${METRICS[metric].name} history ${from ? `starts ${from}` : 'is not available'}. Pick a sealing date after that.` };
  }
  // "%" rules on an index are measured from the index, not the coin's price.
  const rule = { ...clause, sealed_price: metric && kind.unit === 'pct' ? watchedOn(sealed.day) : sealed.price };
  if (isCrossed(rule, marketOn(sealed.day, sealed.price))) {
    return { error: 'That line was already crossed on the day you picked. A letter needs a moment that has not happened yet.' };
  }
  const line = lineOf(rule);
  const down = kind?.dir === 'down';

  let opened = null;
  for (let i = start + 1; i < prices.length; i++) {
    const p = prices[i];
    // A price rule watches the day's low (or high), not just where it closed.
    const extreme = kind?.price ? (down ? p.low : p.high) ?? p.price : p.price;
    if (isCrossed(rule, marketOn(p.day, extreme))) {
      opened = { index: i, ...p };
      if (kind?.price && p.open != null) {
        // You would read the letter as the price reached the line (or at the
        // open, if it gapped past it), not at that day's close.
        const touched = down ? Math.min(line, p.open) : Math.max(line, p.open);
        opened = { ...opened, price: touched, close: p.price, intraday: down ? p.price > line : p.price < line };
      }
      break;
    }
  }

  const last = prices[prices.length - 1];
  const at = (index) => (index < prices.length ? prices[index] : null);
  const snap = (p) =>
    p && {
      day: p.day,
      price: p.price,
      pct_30d: p.pct_30d ?? null,
      fng: fngByDay.get(p.day) ?? null,
      fng_label: fngByDay.has(p.day) ? fngLabel(fngByDay.get(p.day)) : null,
      watched: metric ? watchedOn(p.day) : null,
    };

  const result = {
    sealed: snap(sealed),
    line,
    opened: null,
    now: snap(last),
    after: null,
    verdict: null,
    series: prices.slice(Math.max(0, start - 30)).map((p) => ({
      day: p.day,
      price: p.price,
      fng: fngByDay.get(p.day) ?? null,
      watched: metric ? watchedOn(p.day) : null,
    })),
  };

  if (!opened) {
    result.verdict = {
      headline: 'Your letter would still be sealed.',
      detail: `The market never reached your line between ${sealed.day} and ${last.day}.`,
    };
    return result;
  }

  result.opened = {
    ...snap(opened),
    close: opened.close ?? opened.price,
    intraday: Boolean(opened.intraday),
    days_waited: Math.round((Date.parse(opened.day) - Date.parse(sealed.day)) / DAY),
  };

  // What came after the letter opened. "Hold" keeps the position; "sell" exits
  // at the opening price. Both are measured from the opening day.
  const horizons = [7, 30, 90];
  const after = {};
  for (const h of horizons) {
    const p = at(opened.index + h);
    if (p) after[`d${h}`] = { day: p.day, price: p.price, change: p.price / opened.price - 1 };
  }
  after.now = { day: last.day, price: last.price, change: last.price / opened.price - 1 };

  // Deepest point after opening: how much worse it got before it got better.
  // With OHLCV that is the lowest low, not the lowest close.
  let low = { day: opened.day, price: opened.price };
  for (let i = opened.index; i < prices.length; i++) {
    const v = prices[i].low ?? prices[i].price;
    if (v < low.price) low = { day: prices[i].day, price: v };
  }
  after.worst = { day: low.day, price: low.price, change: low.price / opened.price - 1 };

  // Did it climb back to where it stood when you wrote the letter, and when?
  let recovered = null;
  for (let i = opened.index + 1; i < prices.length; i++) {
    if (prices[i].price >= sealed.price) {
      recovered = prices[i];
      break;
    }
  }
  after.recovered = recovered && {
    day: recovered.day,
    days: Math.round((Date.parse(recovered.day) - Date.parse(opened.day)) / DAY),
  };
  result.after = after;
  // A market-wide rule watches an index, but the outcome is the coin you hold: name it.
  result.verdict = verdictFor(clause.action, after, result.opened, metric ? clause.asset_symbol || 'the coin' : null);
  return result;
}

function pct(x) {
  const s = (x * 100).toFixed(1);
  return (x >= 0 ? '+' : '') + s + '%';
}

/** Honest verdict: says which path won, including when the letter's advice lost. */
function verdictFor(action, after, opened, coin = null) {
  const ref = after.d30 ?? after.now;
  const horizon = after.d30 ? '30 days later' : 'so far';
  const moved = ref.change;
  const feel =
    opened.fng !== null ? ` It would have reached you on a day Fear & Greed read ${opened.fng} (${opened.fng_label}).` : '';

  const holding = action === 'hold' || action === 'buy' || action === 'wait' || action === 'review';
  if (holding) {
    const won = moved >= 0;
    return {
      headline: won ? 'Keeping your word would have paid.' : 'Keeping your word would have cost you this time.',
      detail: `${opened.days_waited} day${opened.days_waited === 1 ? '' : 's'} after sealing, the line was crossed.${feel} Holding${coin ? ` ${coin}` : ''} from that day: ${pct(moved)} ${horizon}. Selling in the moment would have ${won ? 'missed that gain' : `avoided that ${(Math.abs(moved) * 100).toFixed(1)}% drop`}.`,
      kept_minus_broke: moved,
    };
  }
  const won = moved < 0;
  return {
    headline: won ? 'Your exit plan would have worked.' : 'Your exit plan would have left money on the table.',
    detail: `${opened.days_waited} day${opened.days_waited === 1 ? '' : 's'} after sealing, the line was crossed.${feel} ${coin ? `${coin}'s price` : 'The price'} moved ${pct(moved)} ${horizon} after you would have sold.`,
    kept_minus_broke: -moved,
  };
}
