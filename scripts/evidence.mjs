// Captures one real response from every CoinMarketCap endpoint Mast uses and
// writes them to docs/evidence/, for the "visible evidence of a real API call"
// part of the submission.
//
//   CMC_API_KEY=... node scripts/evidence.mjs      (keyed Pro API)
//   node scripts/evidence.mjs                      (keyless public API)
//
// The key is read from the environment or .dev.vars and is never written out.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createCmc } from '../src/cmc.js';
import { sectorChoices } from '../src/snapshot.js';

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

const env = { CMC_API_KEY: process.env.CMC_API_KEY || keyFromDevVars() };
const outDir = new URL('../docs/evidence/', import.meta.url);
mkdirSync(outDir, { recursive: true });

const raw = {};
const cmc = createCmc(env, { onCall: (entry, text) => (raw[entry.endpoint] = { entry, text }) });
const ago = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);

const calls = [
  ['quotes latest', () => cmc.quotes([1, 1027])],
  ['listings latest', () => cmc.listings(5)],
  ['fear & greed latest', () => cmc.fearGreedLatest()],
  ['fear & greed historical', () => cmc.fearGreedHistory(5)],
  ['global metrics latest', () => cmc.globalMetrics()],
  ['altcoin season latest', () => cmc.altcoinSeason()],
  ['quotes historical', () => cmc.history(1, { start: ago(5), end: ago(0), interval: 'daily' })],
  ['ohlcv latest', () => cmc.ohlcvLatest([1, 1027])],
  ['ohlcv historical', () => cmc.ohlcvHistory([1, 1027], { start: ago(6), end: ago(0) })],
  ['price performance', () => cmc.performance([1, 1027])],
  ['most visited', () => cmc.mostVisited(50)],
  ['categories', () => cmc.categories(500)],
  ['key info', () => cmc.keyInfo()],
  ['cmc100 latest', () => cmc.cmc100()],
  ['cmc100 historical', () => cmc.cmc100History({ start: new Date(Date.now() - 12 * 86400000).toISOString(), maxCalls: 1 })],
  ['liquidations latest', () => cmc.liquidations()],
  ['altcoin season historical', () => cmc.altseasonHistory('7d')],
  ['global metrics historical', () => cmc.globalHistory({ start: ago(6), end: ago(0) })],
  ['coin info', () => cmc.info([1, 1027])],
];

const summary = [];
for (const [name, fn] of calls) {
  try {
    await fn();
  } catch (err) {
    console.error(`${name}: ${err.message}`);
  }
  await new Promise((r) => setTimeout(r, 600));
}

for (const [endpoint, { entry, text }] of Object.entries(raw)) {
  const file = endpoint.replace(/^\//, '').replaceAll('/', '_') + '.json';
  let pretty = text;
  try {
    const body = JSON.parse(text);
    // Categories come back in no useful order; keep the ones Mast offers, largest first.
    if (endpoint === '/v1/cryptocurrency/categories' && Array.isArray(body.data)) {
      const offered = new Set(sectorChoices(body.data).map((c) => c.id));
      body.data = body.data.filter((c) => offered.has(c.id)).sort((a, b) => b.market_cap - a.market_cap);
    }
    // Keep the files readable: trim long arrays and the per-coin tag lists.
    const trim = (x) => {
      if (Array.isArray(x)) return x.slice(0, 5).map(trim);
      if (x && typeof x === 'object') {
        const o = {};
        for (const [k, v] of Object.entries(x)) o[k] = k === 'tags' ? `[${Array.isArray(v) ? v.length : 0} tags trimmed]` : trim(v);
        return o;
      }
      return x;
    };
    pretty = JSON.stringify(trim(body), null, 2);
  } catch {
    /* keep raw text */
  }
  const request = { method: 'GET', url: `https://pro-api.coinmarketcap.com${entry.keyless ? '/public-api' : ''}${endpoint}`, params: entry.params, auth: entry.keyless ? 'none (keyless)' : 'X-CMC_PRO_API_KEY: <redacted>' };
  writeFileSync(new URL(file, outDir), JSON.stringify({ request, captured_at: new Date().toISOString(), http: entry.http, response: JSON.parse(pretty) }, null, 2) + '\n');
  summary.push(`| \`${endpoint}\` | ${entry.http} | ${entry.cmc_timestamp ?? '—'} | ${entry.credit_count ?? '—'} | [${file}](./${file}) |`);
}

writeFileSync(
  new URL('README.md', outDir),
  `# API evidence\n\nCaptured ${new Date().toISOString()} with \`npm run evidence\` (${env.CMC_API_KEY ? 'Pro API key' : 'keyless public API'}).\nEach file holds the request (key redacted) and CoinMarketCap's response, with long arrays trimmed to five items.\n\n| Endpoint | HTTP | CMC status.timestamp | Credits | File |\n|---|---|---|---|---|\n${summary.join('\n')}\n`,
);
console.log(summary.join('\n'));
