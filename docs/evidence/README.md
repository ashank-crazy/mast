# API evidence

Captured 2026-12-02T11:15:05.418Z with `npm run evidence` (keyless public API).
Each file holds the request (key redacted) and CoinMarketCap's response, with long arrays trimmed to five items.

| Endpoint | HTTP | CMC status.timestamp | Credits | File |
|---|---|---|---|---|
| `/v3/cryptocurrency/quotes/latest` | 429 | 2026-12-02T11:14:55.081Z | 0 | [v3_cryptocurrency_quotes_latest.json](./v3_cryptocurrency_quotes_latest.json) |
| `/v3/cryptocurrency/listings/latest` | 429 | 2026-12-02T11:14:58.485Z | 0 | [v3_cryptocurrency_listings_latest.json](./v3_cryptocurrency_listings_latest.json) |
| `/v3/fear-and-greed/latest` | 200 | 2026-12-02T11:15:00.415Z | 1 | [v3_fear-and-greed_latest.json](./v3_fear-and-greed_latest.json) |
| `/v3/fear-and-greed/historical` | 200 | 2026-12-02T11:15:01.686Z | 1 | [v3_fear-and-greed_historical.json](./v3_fear-and-greed_historical.json) |
| `/v1/global-metrics/quotes/latest` | 200 | 2026-12-02T11:15:02.566Z | 1 | [v1_global-metrics_quotes_latest.json](./v1_global-metrics_quotes_latest.json) |
| `/v1/altcoin-season-index/latest` | 200 | 2026-12-02T11:15:03.823Z | 1 | [v1_altcoin-season-index_latest.json](./v1_altcoin-season-index_latest.json) |
| `/v2/cryptocurrency/quotes/historical` | 200 | 2026-12-02T11:15:04.685Z | 1 | [v2_cryptocurrency_quotes_historical.json](./v2_cryptocurrency_quotes_historical.json) |
