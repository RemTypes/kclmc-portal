-- Migration 0001: Stateful Cross-Isolate 2FA Challenges Table
-- Eliminates stateless replay and unpersisted attemptsLeft brute-force hazards across Cloudflare Worker isolates.

CREATE TABLE IF NOT EXISTS two_factor_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  role INTEGER NOT NULL DEFAULT 0,
  attempts_left INTEGER NOT NULL DEFAULT 3,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_two_factor_challenges_expires ON two_factor_challenges(expires_at);
