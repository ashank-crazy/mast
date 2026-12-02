-- Sector rules (sector_rise_pct, sector_drop_pct) watch a CoinMarketCap category,
-- not a coin. Databases created before December 2026 need the column.
-- New databases get it from schema.sql; running this twice fails harmlessly.
ALTER TABLE clauses ADD COLUMN target_id TEXT;
