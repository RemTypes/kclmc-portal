-- Migration 0002: CMS Guide Columns, BMC Insurance Flag, Expanded Merch Order Statuses, & Rate Limits
-- Additive & data-preserving migration for existing Cloudflare D1 databases.

ALTER TABLE profiles ADD COLUMN bmc_insured INTEGER NOT NULL DEFAULT 0;

ALTER TABLE guides ADD COLUMN tube_station TEXT;
ALTER TABLE guides ADD COLUMN map_url TEXT;
ALTER TABLE guides ADD COLUMN topo_url TEXT;

PRAGMA foreign_keys = OFF;

CREATE TABLE merch_orders_new (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  order_code TEXT NOT NULL UNIQUE,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  items TEXT NOT NULL DEFAULT '[]',
  total_pence INTEGER NOT NULL DEFAULT 0,
  brand TEXT NOT NULL CHECK (brand IN ('KCL', 'LUBE')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'fulfilled', 'cancelled', 'collected', 'refunded')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO merch_orders_new (
  id, user_id, order_code, customer_name, customer_email,
  items, total_pence, brand, status, created_at, updated_at
)
SELECT
  id, user_id, order_code, customer_name, customer_email,
  items, total_pence, brand, status, created_at, updated_at
FROM merch_orders;

DROP TABLE merch_orders;
ALTER TABLE merch_orders_new RENAME TO merch_orders;

CREATE INDEX IF NOT EXISTS idx_merch_orders_code ON merch_orders(order_code);
CREATE INDEX IF NOT EXISTS idx_merch_orders_user ON merch_orders(user_id);

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_key_created ON rate_limits(key, created_at);
