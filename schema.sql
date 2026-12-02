-- Mast storage (Cloudflare D1 / SQLite).
-- A pact is one sealed letter. Its id is a 128-bit random capability: whoever
-- holds the link can read it, and nobody else can find it.

CREATE TABLE IF NOT EXISTS pacts (
  id               TEXT PRIMARY KEY,
  created_at       TEXT NOT NULL,
  origin           TEXT NOT NULL,           -- site origin, used to build links in notifications
  signer           TEXT,                    -- optional name the letter is signed with
  letter           TEXT NOT NULL,           -- JSON: { why, wrong, note }
  cooling_minutes  INTEGER NOT NULL DEFAULT 0,
  ntfy_topic       TEXT,                    -- optional push channel (ntfy.sh)
  status           TEXT NOT NULL DEFAULT 'sealed',  -- sealed | opened
  sealed_snapshot  TEXT NOT NULL,           -- JSON snapshot at writing time
  opened_at        TEXT,
  opened_reason    TEXT,                    -- trigger | early
  opened_snapshot  TEXT                     -- JSON snapshot at opening time
);

CREATE TABLE IF NOT EXISTS clauses (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  pact_id       TEXT NOT NULL REFERENCES pacts(id) ON DELETE CASCADE,
  position      INTEGER NOT NULL,
  kind          TEXT NOT NULL,              -- price_below | price_above | drop_pct | rise_pct | fng_at_most | fng_at_least
                                            -- | alt_at_least | alt_at_most | dom_above | dom_below (see public/shared/rules.js)
  asset_id      INTEGER,                    -- CoinMarketCap id (null for market-wide rules)
  asset_symbol  TEXT,
  threshold     REAL NOT NULL,
  sealed_price  REAL,                       -- price when sealed; anchors % rules
  action        TEXT NOT NULL,              -- hold | buy | sell | wait | review
  action_note   TEXT,
  fired_at      TEXT,
  fired_value   REAL,                       -- price, index value or dominance that crossed the line
  verdict       TEXT,                       -- kept | broke
  verdict_at    TEXT
);

CREATE INDEX IF NOT EXISTS clauses_by_pact ON clauses(pact_id);
CREATE INDEX IF NOT EXISTS clauses_armed ON clauses(fired_at) WHERE fired_at IS NULL;
