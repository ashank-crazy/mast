# Mast

[![tests](https://github.com/ashank-crazy/mast/actions/workflows/test.yml/badge.svg)](https://github.com/ashank-crazy/mast/actions/workflows/test.yml)

**Write your rules while you're calm. Mast hands them back when you're not.**

Mast is a letter to your future self that the market opens. You draw a line: *"if BTC drops 25% from here"*, or *"if Fear & Greed falls to 15"*. Then you write down what you'll do and why you own the thing. Mast seals the letter with a CoinMarketCap snapshot of the market you wrote it in. When live CoinMarketCap data crosses your line, your phone buzzes. The letter opens beside the market you are reading it in. Then vs now, Greed 67 vs Extreme fear 11.

Built for **Build with CMC: API Hackathon**, track **Markets and Trading Tools**.

**Live:** https://mast.tameimpala.workers.dev

**Try it in two minutes**

- [See a letter the market opened](https://mast.tameimpala.workers.dev/p/m9y9fmyv5kdby8an24csx9). This public sample was backdated with real CoinMarketCap history to 3 October 2026, when Fear & Greed read 67, and then opened by the live cron when BTC crossed its line.
- [Take a test drive](https://mast.tameimpala.workers.dev/write?template=testdrive). This seals a letter with lines 0.15% above and below BTC and ETH, measured from the price at sealing, so the market usually opens it within the hour. Keep the link it gives you.

> Ulysses had his crew tie him to the mast so he could hear the sirens without steering onto the rocks. Mast is the rope. It never trades and never touches keys. It only hands you back your own words.

## Why this exists

The most expensive trade a retail holder makes is usually the one made in a panic: selling at the bottom of a move they had already decided to sit through. Price alerts tell you *that* something happened. They don't remind you *what you decided to do about it*, or *why you decided it*, or *how different the market felt when you decided*.

On the day this was built (2 December 2026), CMC's Fear & Greed index read **11, Extreme fear**. BTC was down 23.5% over 30 days. This is the day the letter is for.

## What it does

| | |
|---|---|
| **Seal** | Up to five rules per letter: price below/above, % drop/rise from the sealing price, Fear & Greed at or beyond a level, the **Altcoin Season Index** at or beyond a level, or **Bitcoin dominance** above/below a share. Start from a blank letter or a template: a *panic letter* (deep drop, Fear & Greed near the floor), a *euphoria letter* (big rise, Fear & Greed in greed, Altcoin Season at 75), or a *test drive*. Each rule gets an action (hold, buy more, sell some, wait 72h, re-read the thesis) and a note. Then three prompts: *why you own it*, *what would actually prove you wrong (not the price)*, and anything else. Mast refuses a line the market has already crossed. |
| **Postmark** | At sealing, Mast stores a snapshot: price and 30-day change for each asset, Fear & Greed, total market cap, BTC dominance and Altcoin Season Index. With it go the CMC endpoints, `status.timestamp` and credits behind each number. |
| **Watch** | A Cloudflare cron runs every 5 minutes. It batches every armed rule into one `quotes/latest` call plus one Fear & Greed call. It adds global metrics or the Altcoin Season Index only when an armed rule watches them. |
| **Open** | When a line is crossed, the letter opens and a push goes out through [ntfy](https://ntfy.sh). The push holds the trigger and a link, never the letter text. The opened page shows **Then vs Now** and your letter. A **cooling-off timer** (which you chose while calm) holds back the *I kept my word / I broke it* buttons until it runs out. |
| **Rehearse** | *Would a letter have saved you last time?* Pick a sealing date in the past year, or "the year's high", and a rule. Mast replays daily CMC prices and Fear & Greed readings. It shows the day the letter would have opened, how that day felt, and what happened 7, 30 and 90 days later. Sometimes keeping your word cost money, and the verdict says so. |
| **Receipts** | `/receipts` lists the most recent CMC calls the server made, with the start of each raw response. |

## CoinMarketCap endpoints used

| Endpoint | Where Mast uses it |
|---|---|
| `GET /v3/cryptocurrency/quotes/latest` | Sealing snapshot, live then-vs-now, and the 5-minute trigger check (all armed assets in one batched call) |
| `GET /v3/cryptocurrency/listings/latest` | Asset picker (top 300) |
| `GET /v3/fear-and-greed/latest` | Mood at sealing and at opening; Fear & Greed rules; the wax seal on every letter |
| `GET /v3/fear-and-greed/historical` | Rehearsal: how the day your letter would have opened *felt* |
| `GET /v1/global-metrics/quotes/latest` | Bitcoin dominance rules; total market cap and BTC dominance in the then-vs-now panel |
| `GET /v1/altcoin-season-index/latest` | Altcoin Season rules ("open when altcoins are running"); the then-vs-now panel |
| `GET /v2/cryptocurrency/quotes/historical` | Rehearsal replay (daily, up to the plan's history window) and backdated demo letters |

Every call goes through [`src/cmc.js`](src/cmc.js). With `CMC_API_KEY` set it uses the Pro API (`X-CMC_PRO_API_KEY` header). Without a key it falls back to the Keyless Public API (`/public-api` prefix).

## Evidence of real API calls

- **Code:** [`src/cmc.js`](src/cmc.js) is the client. [`src/snapshot.js`](src/snapshot.js) builds the postmark, and [`src/worker.js`](src/worker.js) holds `tick()`, the cron check.
- **Responses:** [`docs/evidence/`](docs/evidence/) holds one captured request and response per endpoint (key redacted), produced by `npm run evidence`.
- **In the app:** every letter carries its postmarks (endpoint, CMC `status.timestamp`, credits). `/receipts` shows live calls with raw response bodies.

## What the API made possible, and where it got in the way

**Made possible**

- **Fear & Greed, latest and historical**, is the heart of Mast. It is the "how did it feel" axis that price alone can't give. No other market data API has CMC's own index. Fear & Greed rules ("open when the index reads 15") exist only because of it.
- **The Altcoin Season Index and Bitcoin dominance** turn the market's mood into lines too. "When the Altcoin Season Index reaches 75, re-read what I bought this month" is a rule about euphoria, and no price alert can express it.
- `quotes/latest` v3 returns `percent_change_30d/60d/90d` in the same call. That gives each sealed letter its "+9.3% over the 30 days before" line for free.
- One batched `quotes/latest` call checks every armed rule across every letter, which keeps a 5-minute cron cheap.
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
npm test                           # 25 tests, no dependencies, no network (see below)
npm run evidence                   # capture fresh API evidence into docs/evidence/
```

The tests run against **real CoinMarketCap responses**: the ones captured in [`docs/evidence/`](docs/evidence/). [`test/helpers/replay.js`](test/helpers/replay.js) serves them in place of the network. It also wraps Node's built-in SQLite in the small part of the D1 API the Worker uses, loaded with [`schema.sql`](schema.sql). The tests cover:

- **[`test/evidence.test.js`](test/evidence.test.js):** every endpoint parses from its real response. The v3 and v1/v2 shape quirks are absorbed. Altcoin Season and dominance rules seal against a real snapshot.
- **[`test/tick.test.js`](test/tick.test.js):** the real cron function, end to end. Crossed lines open the letter. The cron fetches only the readings armed rules need. A letter never opens or pushes twice. The push never carries the letter's text.
- **[`test/rules.test.js`](test/rules.test.js) and [`test/rehearsal.test.js`](test/rehearsal.test.js):** the pure rule engine and the replay.

GitHub Actions runs them on every push ([`.github/workflows/test.yml`](.github/workflows/test.yml)).

## Deploy (Cloudflare Workers, free tier)

```bash
npx wrangler login
npx wrangler d1 create mast        # paste the database_id into wrangler.toml
npm run db:remote
npx wrangler secret put CMC_API_KEY
npm run deploy
```

## How it's built

- **Cloudflare Worker** ([`src/worker.js`](src/worker.js)): the JSON API, the 5-minute cron trigger and a two-level cache (isolate memory plus the Cache API) so page views spend few credits.
- **D1 (SQLite)** ([`schema.sql`](schema.sql)): `pacts` (letters) and `clauses` (rules).
- **Rule engine** ([`public/shared/rules.js`](public/shared/rules.js)): pure functions, shared by the Worker, the browser and the tests. A rule watches either one asset's price or one market-wide CMC reading (Fear & Greed, Altcoin Season, BTC dominance).
- **Rehearsal** ([`src/rehearsal.js`](src/rehearsal.js)): a pure replay over daily series.
- **Front end** ([`public/`](public/)): no framework, no build step. Vanilla JS modules, hand-drawn SVG gauge and chart, works at phone width. The look ("Sounion") is built around two halftone images, set in Fraunces, Cinzel and IBM Plex Mono.

## Privacy and safety

- No accounts. Each letter's address is a 22-character random capability link, and only someone who has the link can read it.
- Push notifications go to a long random ntfy topic and carry only the trigger and a link, never the letter.
- Mast never trades, never asks for keys or wallet addresses, and is not financial advice.
- The CMC key lives in a Worker secret or the gitignored `.dev.vars`, never in the repo.

## Credits

- Background images (Cape Sounion at dusk, and the Athena head) are halftone works by [Alim Joldaspayev](https://x.com/alimdesigner_/status/2126999882657603887), shared by the artist for use in projects. They are credited in the site footer too.
- Market data: [CoinMarketCap API](https://coinmarketcap.com/api/).

## License

MIT for the code. The background images belong to their artist.
