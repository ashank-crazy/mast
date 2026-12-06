// Every CoinMarketCap endpoint Mast calls: what it powers, and where to see it.
// Shared by the judges page (/judges), the live check behind it
// (/api/endpoints) and `npm run evidence`. Each endpoint has one small call in
// src/endpoints.js, made through the same client the features use.
// `see.href` may be "sample", meaning the public sample letter.

export const ENDPOINTS = [
  {
    path: '/v3/cryptocurrency/quotes/latest',
    powers: 'Prices sealed into every letter, the then-vs-now panel, and the 5-minute check: every armed coin in one call',
    see: { href: 'sample', text: 'sample letter' },
  },
  { path: '/v3/cryptocurrency/listings/latest', powers: 'The coin picker (top 300)', see: { href: '/write', text: 'write' } },
  {
    path: '/v3/fear-and-greed/latest',
    powers: 'The mood sealed into each letter, Fear & Greed rules, the home gauge',
    see: { href: '/', text: 'home' },
  },
  {
    path: '/v3/fear-and-greed/historical',
    powers: 'How the day a rehearsed letter would have opened felt',
    see: { href: '/rehearse', text: 'rehearse' },
  },
  {
    path: '/v1/global-metrics/quotes/latest',
    powers: 'Bitcoin dominance rules; total market cap and dominance, then vs now',
    see: { href: '/', text: 'home' },
  },
  {
    path: '/v1/global-metrics/quotes/historical',
    powers: 'Dominance rehearsals: a year of daily dominance in one call',
    see: { href: '/rehearse', text: 'rehearse' },
  },
  { path: '/v1/altcoin-season-index/latest', powers: 'Altcoin Season rules; then vs now', see: { href: '/', text: 'home' } },
  {
    path: '/v1/altcoin-season-index/historical',
    powers: 'Altcoin Season rehearsals (CMC keeps 90 days)',
    see: { href: '/rehearse', text: 'rehearse' },
  },
  { path: '/v3/index/cmc100-latest', powers: 'CMC 100 rules: “if the CMC 100 falls 25% from here”', see: { href: '/write?kind=cmc100_drop_pct', text: 'write' } },
  { path: '/v3/index/cmc100-historical', powers: 'CMC 100 rehearsals over a full year', see: { href: '/rehearse', text: 'rehearse' } },
  {
    path: '/v5/derivatives/liquidations/quotes/latest',
    powers: 'Market-wide liquidation rules (“when $1B is liquidated in a day”); the long/short split on the home card',
    see: { href: '/write?kind=liq_above', text: 'write' },
  },
  {
    path: '/v5/derivatives/liquidations/cryptocurrency/list/latest',
    powers: 'Liquidation rules on one coin (“when $500M of BTC positions are liquidated”); that coin’s longs and shorts, then vs now',
    see: { href: '/write?kind=coin_liq_above', text: 'write' },
  },
  {
    path: '/v2/cryptocurrency/ohlcv/latest',
    powers: 'The cron’s wick check: a line touched between two 5-minute checks still opens the letter',
    see: { href: '/receipts', text: 'receipts' },
  },
  {
    path: '/v2/cryptocurrency/ohlcv/historical',
    powers: 'Rehearsals on daily highs and lows, and the 50-coin study (ten coins per call)',
    see: { href: '/rehearse#study', text: 'study' },
  },
  {
    path: '/v2/cryptocurrency/quotes/historical',
    powers: 'Letters backdated with real history (the sample letter), and rehearsals without a key',
    see: { href: 'sample', text: 'sample letter' },
  },
  {
    path: '/v2/cryptocurrency/price-performance-stats/latest',
    powers: 'All-time-high rules (“when BTC is 60% under its high”); “under its high” then vs now',
    see: { href: '/write?kind=ath_drawdown', text: 'write' },
  },
  {
    path: '/v1/cryptocurrency/trending/most-visited',
    powers: 'Most-visited rules: a line drawn on attention itself; the home card',
    see: { href: '/write?kind=visited_top', text: 'write' },
  },
  {
    path: '/v1/cryptocurrency/categories',
    powers: 'Sector rules and the sector picker (“if Memes loses 15% of its market cap”)',
    see: { href: '/write?kind=sector_drop_pct', text: 'write' },
  },
  { path: '/v2/cryptocurrency/info', powers: 'Coin logos across the site, a hundred per call', see: { href: '/', text: 'home' } },
  { path: '/v1/key/info', powers: 'This deployment’s credit use on Receipts (free to call)', see: { href: '/receipts', text: 'receipts' } },
];
