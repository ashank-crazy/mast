// The study behind Mast's headline. For each of the 50 largest coins people
// actually hold (no stablecoins, wrapped or staked tokens), seal one letter at
// its highest close of the past year: "if it drops 20% from here, open this".
// Replay the year from CoinMarketCap's daily OHLCV and Fear & Greed history,
// and record when the letter would have opened, how that day felt, and what
// the price did next.
//
//   npm run study          (needs CMC_API_KEY in the environment or .dev.vars)
//
// Writes public/data/study.json, with a postmark for every CMC call behind it.
// The key is read from the environment or .dev.vars and is never written out.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createCmc } from '../src/cmc.js';
import { isHoldable, study } from '../src/study.js';

function keyFromDevVars() {
  try {
    const line = readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8')
      .split('\n')
      .find((l) => l.startsWith('CMC_API_KEY='));
    return line?.slice('CMC_API_KEY='.length).trim() || undefined;
  } catch {
    return undefined;
  }
}

const key = process.env.CMC_API_KEY || keyFromDevVars();
if (!key) {
  console.error('The study needs OHLCV history, which needs a CMC_API_KEY (environment or .dev.vars).');
  process.exit(1);
}
const cmc = createCmc({ CMC_API_KEY: key }, { timeoutMs: 60000 });
const pause = () => new Promise((r) => setTimeout(r, 700));
const COINS = Number(process.env.STUDY_COINS || 50);
const DAYS = 365;
const end = new Date().toISOString().slice(0, 10);
const start = new Date(Date.now() - DAYS * 86400000).toISOString().slice(0, 10);

const listings = await cmc.listings(150);
const picked = listings.filter(isHoldable).slice(0, COINS);
const skipped = listings.slice(0, listings.indexOf(picked.at(-1)) + 1).filter((l) => !isHoldable(l)).map((l) => l.symbol);
console.log(`${picked.length} coins picked; skipped as pegged, wrapped or staked: ${skipped.join(' ')}`);

const coins = [];
for (let i = 0; i < picked.length; i += 10) {
  await pause();
  const batch = picked.slice(i, i + 10);
  const candles = await cmc.ohlcvHistory(batch.map((c) => c.id), { start, end });
  for (const c of batch) coins.push({ id: c.id, symbol: c.symbol, name: c.name, rank: c.rank, prices: candles[c.id] ?? [] });
  console.log(`candles ${i + 1}-${i + batch.length}: ${batch.map((c) => `${c.symbol}:${candles[c.id]?.length ?? 0}`).join(' ')}`);
}
await pause();
const fng = await cmc.fearGreedHistory(500);

const result = study({ coins, fng, threshold: 20 });
const out = {
  generated_at: new Date().toISOString(),
  window: { start, end, days: DAYS },
  universe: `the ${picked.length} largest coins by market cap on CoinMarketCap, leaving out stablecoins and wrapped, bridged, staked or tokenised assets`,
  skipped,
  fng_days: fng.length,
  ...result,
  postmarks: cmc.log.map(({ endpoint, params, cmc_timestamp, credit_count, http }) => ({
    endpoint,
    ids: params?.id ?? null,
    cmc_timestamp,
    credit_count,
    http,
  })),
};
mkdirSync(new URL('../public/data/', import.meta.url), { recursive: true });
writeFileSync(new URL('../public/data/study.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out.summary, null, 2));
console.log('excluded:', JSON.stringify(out.excluded));
console.log('credits:', out.postmarks.reduce((n, p) => n + (p.credit_count ?? 0), 0));
