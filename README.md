# Mast

[![tests](https://github.com/ashank-crazy/mast/actions/workflows/test.yml/badge.svg)](https://github.com/ashank-crazy/mast/actions/workflows/test.yml)

**Write your rules while you're calm. Mast hands them back when you're not.**

Mast is a letter to your future self that the market opens. You draw a line: *"if BTC drops 25% from here"*, or *"if Fear & Greed falls to 15"*. Then you write down what you'll do and why you own the thing. Mast seals the letter with a CoinMarketCap snapshot of the market you wrote it in. When live CoinMarketCap data crosses your line, your phone buzzes (ntfy push or Telegram). The letter opens beside the market you are reading it in. Then vs now, Greed 67 vs Extreme fear 11.

Built for **Build with CMC: API Hackathon**, track **Markets and Trading Tools**. It uses **20 CoinMarketCap endpoints**, each for something a user sees.

**Live:** https://mast.tameimpala.workers.dev

**Try it in two minutes** (or follow the [judges' walkthrough](https://mast.tameimpala.workers.dev/judges), which also checks all 20 endpoints live)

- [See a letter the market opened](https://mast.tameimpala.workers.dev/p/m9y9fmyv5kdby8an24csx9). This public sample was backdated with real CoinMarketCap history to 3 October 2026, when Fear & Greed read 67, and then opened by the live cron when BTC crossed its line.
- [Take a test drive](https://mast.tameimpala.workers.dev/write?template=testdrive). This seals a letter with lines 0.15% above and below BTC and ETH, measured from the price at sealing, so the market usually opens it within the hour. Keep the link it gives you.

> Ulysses had his crew tie him to the mast so he could hear the sirens without steering onto the rocks. Mast is the rope. It never trades and never touches keys. It only hands you back your own words.

## Why this exists

The most expensive trade a retail holder makes is usually the one made in a panic: selling at the bottom of a move they had already decided to sit through. Price alerts tell you *that* something happened. They don't remind you *what you decided to do about it*, or *why you decided it*, or *how different the market felt when you decided*.

On the day this was built (2 December 2026), CMC's Fear & Greed index read **11, Extreme fear**. BTC was down 23.5% over 30 days. Four days later, on 6 December, the index read **3** and BTC was down 38% over 30 days. These are the days the letter is for.

**What the past year says.** We rehearsed one letter on each of the 50 largest coins people actually hold (no stablecoins, wrapped or staked tokens). Each was sealed at the coin's highest close of the year with one rule: *"if it drops 20% from here, hold"*. We replayed CoinMarketCap's daily OHLCV and Fear & Greed history ([`scripts/study.mjs`](scripts/study.mjs), 7 API calls, 187 credits):

- **48 of 50** would have opened, a median **14 days** after the high.
- **29 of 48** opened on a day Fear & Greed read fear (median 34, against 43 at sealing).
- Of the 33 with 90 days of data since, **31 were lower still** (median −23%). One got back to its high.

The drop is nearly certain, it comes fast, and it lands on a day that feels bad. And this year "just hold" was mostly the wrong answer. So the case for Mast is not "always hold". It is: decide while you are calm, whether that is hold, trim or sell. Every row is in [`public/data/study.json`](public/data/study.json) with the postmarks of the calls behind it, and on the [rehearse page](https://mast.tameimpala.workers.dev/rehearse#study).

## What it does

| | |
|---|---|
| **Seal** | Up to five rules per letter, on four kinds of reading. **A coin's price:** below/above, or % drop/rise from the sealing price. **A coin on CoinMarketCap:** how far it sits under its **all-time high** ("when BTC is 60% under its high"), whether it enters CMC's **most-visited top N** ("when this coin becomes one of the 10 most-looked-at, wait 72h"), or how many dollars of its **positions get liquidated** in 24 hours ("when $900M of BTC positions are liquidated, hold"). **A sector:** % drop/rise in the market cap of one of 260 CMC categories (Memes, Layer 1, DeFi…). **The whole market:** Fear & Greed, the **Altcoin Season Index**, **Bitcoin dominance**, a % drop/rise in the **CMC 100 index**, or **24h liquidations** across the market ("when $1B of positions get liquidated in a day"). Start from a blank letter or a template: a *panic letter* (deep drop, Fear & Greed near the floor), a *euphoria letter* (big rise, Fear & Greed in greed, Altcoin Season at 75), or a *test drive*. Each rule gets an action (hold, buy more, sell some, wait 72h, re-read the thesis) and a note. Then three prompts: *why you own it*, *what would actually prove you wrong (not the price)*, and anything else. Mast refuses a line the market has already crossed. |
| **Postmark** | At sealing, Mast stores a snapshot: price, 30-day change, all-time high and 24h liquidations (with the long/short split) for each asset, its place on CMC's most-visited list, the market cap of any sector in the letter, Fear & Greed, total market cap, BTC dominance, the Altcoin Season Index, the CMC 100 and 24h liquidations. With it go the CMC endpoints, `status.timestamp` and credits behind each number. |
| **Watch** | A Cloudflare cron runs every 5 minutes. It batches every armed rule into one `quotes/latest` call plus one Fear & Greed call, and adds global metrics, Altcoin Season, the CMC 100, liquidations (market-wide or per coin, in one call for the 100 most-liquidated coins), all-time highs, the most-visited list or sector caps only when an armed rule watches them. **Wicks count:** one batched `ohlcv/latest` call gives each coin's running high and low for the day, so a line touched *between* two checks still opens the letter, at the wick's price. |
| **Open** | When a line is crossed, the letter opens and a message goes out through [ntfy](https://ntfy.sh), Telegram, or both. It holds the trigger and a link, never the letter text. To get it on Telegram, tap *Get it on Telegram* on the sealed letter's page; the bot links that chat to that letter only, and `/stop` unlinks it. The opened page shows **Then vs Now** and your letter. A **cooling-off timer** (which you chose while calm) holds back the *I kept my word / I broke it* buttons until it runs out. |
| **Rehearse** | *Would a letter have saved you last time?* Pick a sealing date in the past year, or "the year's high", and a rule. Price rules replay a year of daily **OHLCV candles** (so an intraday wick through the line counts, as it does live). Market-wide rules replay their own history: **Fear & Greed**, **BTC dominance** (historical global metrics), the **CMC 100** (a year of daily closes) and the **Altcoin Season Index** (the last 90 days, all CMC serves). Only liquidation rules can't be rehearsed; see the API notes below. It shows the day the letter would have opened, how that day felt, and what happened 7, 30 and 90 days later. Sometimes keeping your word cost money, and the verdict says so. |
| **Study** | The rehearsal above, run on the 50 largest coins. The headline numbers sit on the home page; the table of every coin is on the rehearse page, and each row replays with one tap. |
| **For judges** | [`/judges`](https://mast.tameimpala.workers.dev/judges) is a three-minute walkthrough, with a table of every CoinMarketCap endpoint Mast uses, what it powers, and a live check: each one called through the same client the features use, at most every 30 minutes. |
| **Receipts** | `/receipts` shows this deployment's credit use from `/v1/key/info`, then the most recent CMC calls the server made, with the start of each raw response. |

## CoinMarketCap endpoints used

| Endpoint | Where Mast uses it |
|---|---|
| `GET /v3/cryptocurrency/quotes/latest` | Sealing snapshot, live then-vs-now, and the 5-minute trigger check (all armed assets in one batched call) |
| `GET /v3/cryptocurrency/listings/latest` | Asset picker (top 300) |
| `GET /v3/fear-and-greed/latest` | Mood at sealing and at opening; Fear & Greed rules; the wax seal on every letter |
| `GET /v3/fear-and-greed/historical` | Rehearsal: how the day your letter would have opened *felt* |
| `GET /v1/global-metrics/quotes/latest` | Bitcoin dominance rules; total market cap and BTC dominance in the then-vs-now panel |
| `GET /v1/altcoin-season-index/latest` | Altcoin Season rules ("open when altcoins are running"); the then-vs-now panel |
| `GET /v2/cryptocurrency/quotes/historical` | Keyless rehearsal fallback and backdated demo letters |
| `GET /v5/derivatives/liquidations/cryptocurrency/list/latest` | Liquidation rules on one coin; that coin's longs and shorts, then vs now. One call covers the 100 most-liquidated coins; others are read by `crypto_id` |
| `GET /v2/cryptocurrency/ohlcv/latest` | The cron's wick check: today's running high and low for every watched coin, in one call |
| `GET /v2/cryptocurrency/ohlcv/historical` | Rehearsals (daily highs and lows) and the 50-coin study, ten coins per call |
| `GET /v2/cryptocurrency/price-performance-stats/latest` | All-time highs: ATH rules, the "under its high" row in then-vs-now, the home card |
| `GET /v1/cryptocurrency/trending/most-visited` | Most-visited rules (attention as a FOMO signal); the home card; place on the list then vs now |
| `GET /v1/cryptocurrency/categories` | Sector rules and the sector picker; sector market cap then vs now |
| `GET /v3/index/cmc100-latest` | CMC 100 rules (% drop/rise of the index); the home card; then vs now |
| `GET /v3/index/cmc100-historical` | CMC 100 rehearsals: a year of daily closes, backfilled once into [`public/data/cmc100-daily.json`](public/data/cmc100-daily.json) and topped up live |
| `GET /v5/derivatives/liquidations/quotes/latest` | Liquidation rules ("when 24h liquidations reach $1B"); the home card with the long/short split; then vs now |
| `GET /v1/altcoin-season-index/historical` | Altcoin Season rehearsals (last 90 days) |
| `GET /v1/global-metrics/quotes/historical` | BTC dominance rehearsals: a year of daily dominance in one call |
| `GET /v2/cryptocurrency/info` | Coin logos across the site, a hundred ids per call, cached for a day |
| `GET /v1/key/info` | Credit usage on `/receipts` (free to call) |

The list lives in one place, [`public/shared/endpoints.js`](public/shared/endpoints.js), shared by the judges page, its live check ([`src/endpoints.js`](src/endpoints.js)) and `npm run evidence`. Every call goes through [`src/cmc.js`](src/cmc.js). With `CMC_API_KEY` set it uses the Pro API (`X-CMC_PRO_API_KEY` header). Without a key it falls back to the Keyless Public API (`/public-api` prefix).

## Evidence of real API calls

- **Code:** [`src/cmc.js`](src/cmc.js) is the client. [`src/snapshot.js`](src/snapshot.js) builds the postmark, and [`src/worker.js`](src/worker.js) holds `tick()`, the cron check.
- **Responses:** [`docs/evidence/`](docs/evidence/) holds one captured request and response per endpoint (key redacted), produced by `npm run evidence`.
- **In the app:** every letter carries its postmarks (endpoint, CMC `status.timestamp`, credits). `/receipts` shows live calls with raw response bodies.

## What the API made possible, and where it got in the way

**Made possible**

- **Fear & Greed, latest and historical**, is the heart of Mast. It is the "how did it feel" axis that price alone can't give. No other market data API has CMC's own index. Fear & Greed rules ("open when the index reads 15") exist only because of it.
- **The Altcoin Season Index and Bitcoin dominance** turn the market's mood into lines too. "When the Altcoin Season Index reaches 75, re-read what I bought this month" is a rule about euphoria, and no price alert can express it.
- `quotes/latest` v3 returns `percent_change_30d/60d/90d` in the same call. That gives each sealed letter its "+9.3% over the 30 days before" line for free.
- One batched `quotes/latest` call checks every armed rule across every letter, which keeps a 5-minute cron cheap. **`ohlcv/latest`** closes the gap between checks: its running daily high and low catch a wick the 5-minute poll would miss.
- **`price-performance-stats`** gives the all-time high in one batched call, so "60% under its high" is a rule, not a calculation the user has to do.
- **`trending/most-visited`** is attention data. "When this coin becomes one of the 10 most-visited on CMC" is a line drawn on FOMO itself.
- **`categories`** turns 260 sectors into lines: "if Memes loses 15% of its market cap".
- **`ohlcv/historical`** takes ten ids per call, so the whole 50-coin study cost 187 credits.
- **The CMC 100** is a better line than any single coin for "the market fell 25%". Its history let us rehearse that rule over a full year.
- **Derivatives liquidations** are the clearest capitulation signal there is. A day with $1B+ liquidated is the day a letter written in calm is worth most. The **per-coin** list narrows it to the coin you actually hold, with longs and shorts apart.
- **`global-metrics/quotes/historical`** returns a year of daily dominance in one call (4 credits), which made dominance rehearsals cheap.
- The **Keyless Public API** lets anyone clone the repo and see live data with no signup.
- The historical-window error is excellent. It names the exact cutoff (*"choose a startDate that is newer than 2025-12-01T10:58:18Z"*), so the UI can explain it.

**Got in the way**

1. **The keyless pool runs dry fast, and unevenly.** After about 15 calls, `quotes/latest` and `listings/latest` returned HTTP 429 / `error_code 1022`. Fear & Greed, global metrics and historical quotes kept answering. Per-endpoint limits are fine, but the docs describe a single IP-based pool.
2. **`error_code` changes type.** It is the string `"0"` on v3 endpoints and the number `0` on v1/v2.
3. **`quote` changes shape.** It is an array of currency objects in v3 and an object keyed by currency (`quote.USD`) in v1/v2, so every consumer has to normalise.
4. **Fear & Greed historical uses unix-seconds strings** for `timestamp`, while every other endpoint uses ISO 8601.
5. **Historical global metrics aren't in the keyless set.** Backdated snapshots can carry price and Fear & Greed but not total market cap or dominance.
6. **`quotes/historical` works keyless but `ohlcv/historical` needs a key**, which is surprising, since they answer much the same question.
7. A request that hangs (rather than failing) once stalled our Worker for 84 seconds. Mast now sets a 10-second timeout per call; a documented server-side timeout would help.
8. **A category's `last_updated` is when its definition changed, not its data.** All 361 categories had `last_updated` older than 14 days (some from 2021), while their `market_cap` and `market_cap_change` were clearly live. We first filtered out every sector as stale. A separate data timestamp would help.
9. **Categories overlap and double-count.** "SEC/CFTC Digital Commodities", "SEC/CFTC Token" and "SEC/CFTC Token Taxonomy" hold the same 16 coins. "Ethereum Ecosystem" reports $6.2T, three times the total crypto market cap. Mast keeps one of each twin and lets users pick.
10. **`ohlcv/latest` can trail `quotes/latest`.** We saw a close (= the latest quote) below the day's reported low.
11. **`ohlcv/historical` changes shape with the number of ids**: one id returns `{id, quotes}`, several return an object keyed by id.
12. **Some endpoints aren't on the plan we had**, and say so clearly (`content/latest` and community trending: 403 / `1006`). `v4/dex` returned HTTP 500, and `/v1/fear-and-greed/latest` returns 404 where `/v3/` works.
13. **Altcoin Season history stops at 90 days.** `/v1/altcoin-season-index/historical` accepts only `timeframe=7d`, `30d` or `90d`; `1y`, `365d`, `180d` and `max` are rejected. So Altcoin Season rules rehearse over 90 days while every other rule gets a year.
14. **`cmc100-historical` returns at most 10 points per call** (`count` ≤ 10), needs a full ISO `time_start`, and only takes `daily`, `5m` or `15m` intervals. A year of daily closes took 38 paged calls. [`scripts/backfill.mjs`](scripts/backfill.mjs) does it once and the Worker tops it up.
15. **`/v5/derivatives/liquidations/quotes/historical` answered "The system is busy" (HTTP 500)** on every attempt, so liquidation rules can be sealed and watched live, but not rehearsed.
16. **The per-coin liquidations list rejects `limit`** ("Invalid parameter") and ignores `page`, `size` and `offset`. It pages with `start` (100 coins a page, about 1,030 in all) and filters to one coin with `crypto_id`. Documenting the paging parameters would save a round of guessing.

## Run it locally

Requires Node 22.13 or newer (the tests use Node's built-in SQLite).

```bash
npm install
cp .dev.vars.example .dev.vars     # then put your CMC key in it (optional but recommended)
npm run db:local                   # create the local D1 tables
npm run dev                        # http://localhost:8787
```

The demo flow needs no waiting:

```bash
# A letter backdated 60 days, sealed with that day's real CMC history (labelled as a demo in the UI)
curl -X POST localhost:8787/api/dev/seed -H 'content-type: application/json' -d '{"days_ago":60}'
# Run the trigger check now instead of waiting for the cron
curl -X POST localhost:8787/api/dev/tick
```

`/api/dev/*` only exists when `DEV_TICK=1`.

```bash
npm test                           # 47 tests, no dependencies, no network (see below)
npm run evidence                   # capture fresh API evidence into docs/evidence/
npm run study                      # rerun the 50-coin study into public/data/study.json (needs a key)
npm run backfill                   # rebuild public/data/cmc100-daily.json, a year of CMC 100 closes (needs a key)
```

The tests run against **real CoinMarketCap responses**: the ones captured in [`docs/evidence/`](docs/evidence/). [`test/helpers/replay.js`](test/helpers/replay.js) serves them in place of the network. It also wraps Node's built-in SQLite in the small part of the D1 API the Worker uses, loaded with [`schema.sql`](schema.sql). The tests cover:

- **[`test/evidence.test.js`](test/evidence.test.js):** all 20 endpoints parse from their real responses, and every endpoint the judges page lists has a probe and a captured response. The v3 and v1/v2 shape quirks are absorbed. Altcoin Season and dominance rules seal against a real snapshot.
- **[`test/tick.test.js`](test/tick.test.js):** the real cron function, end to end. Crossed lines open the letter. A line touched between checks opens it at the wick, but only for letters sealed before that day began. ATH, most-visited, sector, CMC 100 and liquidation rules (market-wide and per coin) each read their endpoint once. The judges page's live check calls each endpoint once and reuses the answer. The cron fetches only what armed rules need. A letter never opens or pushes twice. Neither the ntfy push nor the Telegram message carries the letter's text. The Telegram webhook links a chat with `/start <code>`, unlinks it with `/stop`, and refuses requests without the secret.
- **[`test/rules.test.js`](test/rules.test.js) and [`test/rehearsal.test.js`](test/rehearsal.test.js):** the pure rule engine and the replay, including intraday highs and lows, and market-wide rules replayed against their own history.

GitHub Actions runs them on every push ([`.github/workflows/test.yml`](.github/workflows/test.yml)).

## Deploy (Cloudflare Workers, free tier)

```bash
npx wrangler login
npx wrangler d1 create mast        # paste the database_id into wrangler.toml
npm run db:remote
# databases created before December 2026 also need:
npx wrangler d1 execute mast --remote --file=migrations/0002_sector_target.sql
npx wrangler d1 execute mast --remote --file=migrations/0003_telegram.sql
npx wrangler secret put CMC_API_KEY
npm run deploy
```

**Telegram (optional).** Create a bot with [@BotFather](https://t.me/BotFather), then:

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
TELEGRAM_BOT_TOKEN=... npm run telegram -- https://your-worker.workers.dev
```

The script registers the webhook (with a secret derived from the token, which the Worker checks on every update), the `/start` and `/stop` commands and the bot's description. Without the token, Mast hides the Telegram option and uses ntfy only.

## How it's built

- **Cloudflare Worker** ([`src/worker.js`](src/worker.js)): the JSON API, the 5-minute cron trigger and a two-level cache (isolate memory plus the Cache API) so page views spend few credits.
- **D1 (SQLite)** ([`schema.sql`](schema.sql)): `pacts` (letters) and `clauses` (rules).
- **Rule engine** ([`public/shared/rules.js`](public/shared/rules.js)): pure functions, shared by the Worker, the browser and the tests. A rule watches one CMC reading: a coin's price (with intraday wicks), its distance under its all-time high, its place on the most-visited list, its 24h liquidations, a sector's market cap, or a market-wide reading (Fear & Greed, Altcoin Season, BTC dominance, the CMC 100, 24h liquidations).
- **Rehearsal** ([`src/rehearsal.js`](src/rehearsal.js)): a pure replay over daily candles, or over the daily history of the market-wide reading a rule watches.
- **Telegram** ([`src/telegram.js`](src/telegram.js)): the webhook (`/start <code>` links a chat to one letter, `/stop` unlinks) and the opening message. **Study** ([`src/study.js`](src/study.js), [`scripts/study.mjs`](scripts/study.mjs)): the same replay across the top 50 coins.
- **Front end** ([`public/`](public/)): no framework, no build step. Vanilla JS modules, hand-drawn SVG gauge and chart, works at phone width. The look ("Sounion") is built around two halftone images, set in Fraunces, Cinzel and IBM Plex Mono.

## Privacy and safety

- No accounts. Each letter's address is a 22-character random capability link, and only someone who has the link can read it.
- Push notifications go to a long random ntfy topic and carry only the trigger and a link, never the letter. Telegram messages carry the same, and the bot only learns a chat ID when you tap Start from a letter's page.
- Mast never trades, never asks for keys or wallet addresses, and is not financial advice.
- The CMC key and the Telegram bot token live in Worker secrets or the gitignored `.dev.vars`, never in the repo.

## Credits

- Background images (Cape Sounion at dusk, and the Athena head) are halftone works by [Alim Joldaspayev](https://x.com/alimdesigner_/status/2126999882657603887), shared by the artist for use in projects. They are credited in the site footer too.
- Market data and coin logos: [CoinMarketCap API](https://coinmarketcap.com/api/).

## License

MIT for the code. The background images belong to their artist.
