import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it, expect } from 'vitest';
import type { D1Database, D1PreparedStatement } from '@/lib/db/d1';
import { D1RosterAdapter } from '@/lib/roster/d1-adapter';
import { consumeRequestQuota, clearRateLimitStores } from '@/lib/security/rate-limiter';

/**
 * Wraps Node's native `node:sqlite` DatabaseSync to match Cloudflare's D1Database interface.
 */
function createSqliteD1Wrapper(sqlite: DatabaseSync): D1Database {
  const makeStmt = (sql: string, bound: any[] = []): D1PreparedStatement => ({
    bind(...values: any[]) {
      return makeStmt(sql, values);
    },
    async first<T = unknown>(colName?: string): Promise<T | null> {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...bound) as any;
      if (!row) return null;
      return (colName ? row[colName] : row) as T;
    },
    async all<T = unknown>(): Promise<{ results: T[]; success: boolean; meta?: any }> {
      const stmt = sqlite.prepare(sql);
      const results = stmt.all(...bound) as T[];
      return { results, success: true };
    },
    async run(): Promise<{ success: boolean; meta?: any }> {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...bound);
      return { success: true, meta: { changes: Number(info.changes ?? 0) } };
    },
  });

  return {
    prepare(query: string) {
      return makeStmt(query);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]) {
      const results: Array<{ results?: T[]; success: boolean; meta?: any }> = [];
      sqlite.exec('BEGIN TRANSACTION;');
      try {
        for (const s of statements) {
          const r = await s.run();
          results.push({ success: r.success, meta: r.meta });
        }
        sqlite.exec('COMMIT;');
      } catch (err) {
        sqlite.exec('ROLLBACK;');
        throw err;
      }
      return results;
    },
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
  };
}

function getColumnNames(sqlite: DatabaseSync, table: string): string[] {
  const rows = sqlite.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

describe('D1 Schema & Migrations (real node:sqlite)', () => {
  it('executes d1/schema.sql cleanly with all required tables, columns, and constraints', async () => {
    const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'd1/schema.sql'), 'utf8');
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec('PRAGMA foreign_keys = ON;');
    sqlite.exec(schemaSql);

    // Verify required tables exist
    const tables = (
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>
    ).map((t) => t.name);
    expect(tables).toContain('rate_limits');
    expect(tables).toContain('two_factor_challenges');
    expect(tables).toContain('profiles');
    expect(tables).toContain('guides');
    expect(tables).toContain('merch_orders');

    // Verify new columns
    expect(getColumnNames(sqlite, 'profiles')).toContain('bmc_insured');
    const guideCols = getColumnNames(sqlite, 'guides');
    expect(guideCols).toContain('tube_station');
    expect(guideCols).toContain('map_url');
    expect(guideCols).toContain('topo_url');

    // Verify rate_limits supports multiple rows per key & works with consumeRequestQuota()
    const d1 = createSqliteD1Wrapper(sqlite);
    clearRateLimitStores();
    const q1 = await consumeRequestQuota('test-ip-key', 2, 60_000, d1);
    const q2 = await consumeRequestQuota('test-ip-key', 2, 60_000, d1);
    const q3 = await consumeRequestQuota('test-ip-key', 2, 60_000, d1);
    expect(q1.allowed).toBe(true);
    expect(q2.allowed).toBe(true);
    expect(q3.allowed).toBe(false);
    const rateRows = sqlite.prepare('SELECT COUNT(*) AS cnt FROM rate_limits WHERE key = ?').get('test-ip-key') as { cnt: number };
    expect(rateRows.cnt).toBe(2);

    // Verify expanded merch_orders status CHECK constraint
    const insertOrder = sqlite.prepare(`
      INSERT INTO merch_orders (id, order_code, customer_name, customer_email, items, total_pence, brand, status)
      VALUES (?, ?, 'Alice', 'alice@kcl.ac.uk', '[]', 2000, 'KCL', ?)
    `);
    for (const status of ['pending', 'paid', 'fulfilled', 'cancelled', 'collected', 'refunded']) {
      expect(() => insertOrder.run(`id-${status}`, `KCL-${status.toUpperCase()}`, status)).not.toThrow();
    }
    expect(() => insertOrder.run('id-bad', 'KCL-BAD', 'shipped')).toThrow();

    sqlite.close();
  });

  it('applies migrations 0001 and 0002 onto a pre-migration schema without losing merch_orders rows', () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec('PRAGMA foreign_keys = ON;');

    // Pre-migration schema (without two_factor_challenges, bmc_insured, guide extra cols, rate_limits, or fulfilled/cancelled)
    sqlite.exec(`
      CREATE TABLE "user" (
        "id" text not null primary key,
        "name" text not null,
        "email" text not null unique,
        "emailVerified" integer not null default 0,
        "image" text,
        "createdAt" date not null,
        "updatedAt" date not null,
        "twoFactorEnabled" integer default 0,
        "role" integer not null default 0
      );
      CREATE TABLE profiles (
        id TEXT PRIMARY KEY REFERENCES "user"("id") ON DELETE CASCADE,
        full_name TEXT NOT NULL DEFAULT '',
        student_id TEXT UNIQUE,
        university TEXT NOT NULL DEFAULT "King's College London",
        phone TEXT,
        emergency_contact_name TEXT,
        emergency_contact_phone TEXT,
        dietary_requirements TEXT,
        medical_notes TEXT,
        role INTEGER NOT NULL DEFAULT 0 CHECK (role IN (0, 1, 2)),
        avatar_url TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE guides (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL CHECK (category IN ('indoor', 'crag')),
        location TEXT,
        grade_range TEXT,
        discount_info TEXT,
        website_url TEXT,
        image_url TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_published INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE merch_orders (
        id TEXT PRIMARY KEY,
        user_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
        order_code TEXT NOT NULL UNIQUE,
        customer_name TEXT NOT NULL,
        customer_email TEXT NOT NULL,
        items TEXT NOT NULL DEFAULT '[]',
        total_pence INTEGER NOT NULL DEFAULT 0,
        brand TEXT NOT NULL CHECK (brand IN ('KCL', 'LUBE')),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'collected', 'refunded')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO merch_orders (id, order_code, customer_name, customer_email, items, total_pence, brand, status)
      VALUES
        ('ord-1', 'KCL-1111AAAA', 'Alice Climber', 'alice@kcl.ac.uk', '[{"name":"Tee","size":"M"}]', 1800, 'KCL', 'paid'),
        ('ord-2', 'LUBE-2222BBBB', 'Bob Boulder', 'bob@kcl.ac.uk', '[{"name":"Hoodie","size":"L"}]', 3500, 'LUBE', 'collected');
    `);

    // Apply migration 0001 and 0002
    const m1 = fs.readFileSync(path.resolve(process.cwd(), 'd1/migrations/0001_two_factor_challenges.sql'), 'utf8');
    const m2 = fs.readFileSync(path.resolve(process.cwd(), 'd1/migrations/0002_cms_bmc_and_orders_schema.sql'), 'utf8');
    sqlite.exec(m1);
    sqlite.exec(m2);

    // Existing rows preserved verbatim
    const rows = sqlite.prepare('SELECT id, order_code, status, total_pence FROM merch_orders ORDER BY id').all() as any[];
    expect(rows).toEqual([
      { id: 'ord-1', order_code: 'KCL-1111AAAA', status: 'paid', total_pence: 1800 },
      { id: 'ord-2', order_code: 'LUBE-2222BBBB', status: 'collected', total_pence: 3500 },
    ]);

    // New statuses allowed after rebuild
    sqlite.prepare(`
      INSERT INTO merch_orders (id, order_code, customer_name, customer_email, items, total_pence, brand, status)
      VALUES ('ord-3', 'KCL-3333CCCC', 'Cara Crimp', 'cara@kcl.ac.uk', '[]', 2000, 'KCL', 'fulfilled')
    `).run();
    sqlite.prepare(`
      INSERT INTO merch_orders (id, order_code, customer_name, customer_email, items, total_pence, brand, status)
      VALUES ('ord-4', 'KCL-4444DDDD', 'Dan Dyno', 'dan@kcl.ac.uk', '[]', 2000, 'KCL', 'cancelled')
    `).run();

    // Indexes recreated
    const indexes = (
      sqlite
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
        .all() as Array<{ name: string }>
    ).map((i) => i.name);
    expect(indexes).toContain('idx_merch_orders_code');
    expect(indexes).toContain('idx_merch_orders_user');
    expect(indexes).toContain('idx_rate_limits_key_created');
    expect(indexes).toContain('idx_two_factor_challenges_expires');

    // New columns present
    expect(getColumnNames(sqlite, 'profiles')).toContain('bmc_insured');
    expect(getColumnNames(sqlite, 'guides')).toContain('tube_station');
    expect(getColumnNames(sqlite, 'guides')).toContain('map_url');
    expect(getColumnNames(sqlite, 'guides')).toContain('topo_url');

    sqlite.close();
  });

  it('D1RosterAdapter.listRosterWithProfiles preserves unlinked rows with incomplete profile safety phones', async () => {
    const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'd1/schema.sql'), 'utf8');
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec('PRAGMA foreign_keys = ON;');
    sqlite.exec(schemaSql);

    const d1 = createSqliteD1Wrapper(sqlite);
    const adapter = new D1RosterAdapter(d1);

    // Insert 3 unlinked roster rows
    await adapter.upsertRosterRecords([
      {
        cardNumber: 'K26000001',
        name: 'Partial',
        rawPurchaser: 'PARTIAL',
        tier: 'recreational',
        productName: 'Rec',
        transactionId: 'TX1',
        purchaseDate: '2026-10-01',
      },
      {
        cardNumber: 'K26000002',
        name: 'NoPhone',
        rawPurchaser: 'NOPHONE',
        tier: 'social',
        productName: 'Social',
        transactionId: 'TX2',
        purchaseDate: '2026-10-02',
      },
      {
        cardNumber: 'K26000003',
        name: 'Complete',
        rawPurchaser: 'COMPLETE',
        tier: 'recreational',
        productName: 'Rec',
        transactionId: 'TX3',
        purchaseDate: '2026-10-03',
      },
    ]);

    // Case 1: phone set, emergency_contact_phone NULL (previously dropped by HAVING MAX!)
    await adapter.upsertProfile('user-partial', {
      full_name: 'Pat Partial',
      student_id: 'k26000001', // lowercase to verify case-insensitive match
      phone: '07700900111',
      emergency_contact_phone: null,
    });

    // Case 2: both phones NULL, profile has complete full_name
    await adapter.upsertProfile('user-nophone', {
      full_name: 'Nina Nophone',
      student_id: 'K26000002',
      phone: null,
      emergency_contact_phone: null,
    });

    // Case 3: complete safety phones
    await adapter.upsertProfile('user-complete', {
      full_name: 'Carl Complete',
      student_id: 'K26000003',
      phone: '07700900222',
      emergency_contact_name: 'Parent',
      emergency_contact_phone: '07700900333',
    });

    const result = await adapter.listRosterWithProfiles();
    expect(result.members).toHaveLength(3);

    const partial = result.members.find((m) => m.cardNumber === 'K26000001');
    expect(partial).toBeDefined();
    expect(partial?.name).toBe('Pat Partial');
    expect(partial?.phone).toBe('07700900111');
    expect(partial?.safetyComplete).toBe(false);

    const noPhone = result.members.find((m) => m.cardNumber === 'K26000002');
    expect(noPhone).toBeDefined();
    expect(noPhone?.name).toBe('Nina Nophone');
    expect(noPhone?.phone).toBeNull();
    expect(noPhone?.safetyComplete).toBe(false);

    const complete = result.members.find((m) => m.cardNumber === 'K26000003');
    expect(complete).toBeDefined();
    expect(complete?.name).toBe('Carl Complete');
    expect(complete?.safetyComplete).toBe(true);

    sqlite.close();
  });
});
