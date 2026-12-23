import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

interface D1DatabaseEntry {
  uuid?: string;
  name?: string;
  id?: string;
}

const PREVIEW_DB_NAME = 'kclmc-preview';
const PROD_DB_NAME = 'kclmc-production';
const PLACEHOLDER_DB_ID = '00000000-0000-4000-8000-000000000000';

function runCommand(cmd: string): string {
  return execSync(cmd, {
    cwd: process.cwd(),
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 15 * 1024 * 1024,
  });
}

function runCommandInherit(cmd: string): void {
  execSync(cmd, {
    cwd: process.cwd(),
    stdio: 'inherit',
  });
}

function parseJsonOutput<T>(raw: string): T | null {
  const startArr = raw.indexOf('[');
  const startObj = raw.indexOf('{');
  const start =
    startArr >= 0 && startObj >= 0
      ? Math.min(startArr, startObj)
      : Math.max(startArr, startObj);
  if (start < 0) return null;
  try {
    return JSON.parse(raw.slice(start)) as T;
  } catch {
    return null;
  }
}

function listD1Databases(): D1DatabaseEntry[] {
  const out = runCommand('npx wrangler d1 list --json');
  const parsed = parseJsonOutput<D1DatabaseEntry[]>(out);
  return Array.isArray(parsed) ? parsed : [];
}

function createPreviewDatabase(): string {
  console.log(`➕ Creating D1 database "${PREVIEW_DB_NAME}"...`);
  const out = runCommand(`npx wrangler d1 create ${PREVIEW_DB_NAME}`);
  const match = out.match(/database_id["']?\s*[:=]\s*["']?([0-9a-f-]{36})["']?/i) ||
    out.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  if (!match) {
    throw new Error(`Could not parse database_id from wrangler output:\n${out}`);
  }
  return match[1];
}

function patchWranglerJsonc(previewDbId: string): boolean {
  const wranglerPath = path.resolve(process.cwd(), 'wrangler.jsonc');
  const content = fs.readFileSync(wranglerPath, 'utf8');
  if (!content.includes(PLACEHOLDER_DB_ID)) {
    if (content.includes(previewDbId)) {
      console.log(`  ✔ wrangler.jsonc already configured with preview database_id ${previewDbId}`);
      return false;
    }
    const updated = content.replace(
      /("database_name"\s*:\s*"kclmc-preview"\s*,\s*"database_id"\s*:\s*")([^"]+)(")/,
      `$1${previewDbId}$3`
    );
    if (updated === content) {
      console.warn('  ⚠️ Could not locate kclmc-preview database_id block in wrangler.jsonc');
      return false;
    }
    fs.writeFileSync(wranglerPath, updated, 'utf8');
    console.log(`  ✔ Updated kclmc-preview database_id in wrangler.jsonc -> ${previewDbId}`);
    return true;
  }

  const updated = content.replace(PLACEHOLDER_DB_ID, previewDbId);
  fs.writeFileSync(wranglerPath, updated, 'utf8');
  console.log(`  ✔ Patched placeholder database_id in wrangler.jsonc -> ${previewDbId}`);
  return true;
}

function getTableColumns(dbName: string, table: string): Set<string> {
  try {
    const out = runCommand(
      `npx wrangler d1 execute ${dbName} --remote --command="PRAGMA table_info(\\"${table}\\");" --json`
    );
    const parsed = parseJsonOutput<Array<{ results?: Array<{ name?: string }> }>>(out);
    const rows = parsed?.[0]?.results || [];
    return new Set(rows.map((r) => String(r.name || '')));
  } catch {
    return new Set();
  }
}

function tableExists(dbName: string, table: string): boolean {
  try {
    const out = runCommand(
      `npx wrangler d1 execute ${dbName} --remote --command="SELECT name FROM sqlite_master WHERE type='table' AND name='${table}';" --json`
    );
    const parsed = parseJsonOutput<Array<{ results?: Array<{ name?: string }> }>>(out);
    return (parsed?.[0]?.results || []).length > 0;
  } catch {
    return false;
  }
}

function getMerchOrdersSql(dbName: string): string {
  try {
    const out = runCommand(
      `npx wrangler d1 execute ${dbName} --remote --command="SELECT sql FROM sqlite_master WHERE type='table' AND name='merch_orders';" --json`
    );
    const parsed = parseJsonOutput<Array<{ results?: Array<{ sql?: string }> }>>(out);
    return String(parsed?.[0]?.results?.[0]?.sql || '');
  } catch {
    return '';
  }
}

function execRemoteSql(dbName: string, sql: string): void {
  const escaped = sql.replace(/"/g, '\\"');
  runCommandInherit(`npx wrangler d1 execute ${dbName} --remote --command="${escaped}" -y`);
}

function applyRemoteFile(dbName: string, relativePath: string): void {
  const fullPath = path.resolve(process.cwd(), relativePath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`SQL file not found: ${fullPath}`);
  }
  runCommandInherit(`npx wrangler d1 execute ${dbName} --remote --file="${fullPath}" -y`);
}

async function main() {
  console.log('=======================================================');
  console.log(' 🛠️  KCLMC CLOUDFLARE D1 IDEMPOTENT SETUP');
  console.log('=======================================================\n');

  // 1. Check existing D1 databases (requires active `npx wrangler login`)
  console.log('⏳ Step 1: Checking existing Cloudflare D1 databases...');
  const databases = listD1Databases();
  let preview = databases.find((d) => d.name === PREVIEW_DB_NAME);
  let previewId = preview?.uuid || preview?.id || '';

  if (!previewId) {
    previewId = createPreviewDatabase();
  } else {
    console.log(`  ✔ Found existing "${PREVIEW_DB_NAME}" (${previewId})`);
  }

  // 2. Patch wrangler.jsonc
  console.log('\n⏳ Step 2: Ensuring wrangler.jsonc references real preview database_id...');
  patchWranglerJsonc(previewId);

  // 3. Apply canonical schema to kclmc-preview
  console.log(`\n⏳ Step 3: Applying d1/schema.sql to "${PREVIEW_DB_NAME}"...`);
  applyRemoteFile(PREVIEW_DB_NAME, 'd1/schema.sql');
  console.log(`  ✔ Schema applied to "${PREVIEW_DB_NAME}"`);

  // 4. Inspect and apply additive migrations on kclmc-production
  console.log(`\n⏳ Step 4: Inspecting "${PROD_DB_NAME}" schema for additive migrations...`);
  const hasProd = databases.some((d) => d.name === PROD_DB_NAME);
  if (!hasProd) {
    console.warn(`  ⚠️ Database "${PROD_DB_NAME}" not found in wrangler d1 list. Skipping production migrations.`);
  } else {
    // Migration 0001: two_factor_challenges
    if (!tableExists(PROD_DB_NAME, 'two_factor_challenges')) {
      console.log('  ➕ Applying 0001_two_factor_challenges.sql...');
      applyRemoteFile(PROD_DB_NAME, 'd1/migrations/0001_two_factor_challenges.sql');
    } else {
      console.log('  ✔ two_factor_challenges already exists');
    }

    // Migration 0002 parts checked individually via PRAGMA table_info & sqlite_master
    const profileCols = getTableColumns(PROD_DB_NAME, 'profiles');
    if (profileCols.size > 0 && !profileCols.has('bmc_insured')) {
      console.log('  ➕ Adding profiles.bmc_insured...');
      execRemoteSql(PROD_DB_NAME, 'ALTER TABLE profiles ADD COLUMN bmc_insured INTEGER NOT NULL DEFAULT 0;');
    } else {
      console.log('  ✔ profiles.bmc_insured already present');
    }

    const guideCols = getTableColumns(PROD_DB_NAME, 'guides');
    for (const col of ['tube_station', 'map_url', 'topo_url']) {
      if (guideCols.size > 0 && !guideCols.has(col)) {
        console.log(`  ➕ Adding guides.${col}...`);
        execRemoteSql(PROD_DB_NAME, `ALTER TABLE guides ADD COLUMN ${col} TEXT;`);
      } else {
        console.log(`  ✔ guides.${col} already present`);
      }
    }

    const merchSql = getMerchOrdersSql(PROD_DB_NAME);
    const hasExpandedStatuses =
      merchSql.includes("'fulfilled'") && merchSql.includes("'cancelled'");
    if (merchSql && !hasExpandedStatuses) {
      console.log('  ➕ Rebuilding merch_orders with expanded status CHECK constraint...');
      const rebuildSql = [
        'PRAGMA foreign_keys = OFF;',
        `CREATE TABLE merch_orders_new (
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
        );`,
        `INSERT INTO merch_orders_new (id, user_id, order_code, customer_name, customer_email, items, total_pence, brand, status, created_at, updated_at)
         SELECT id, user_id, order_code, customer_name, customer_email, items, total_pence, brand, status, created_at, updated_at FROM merch_orders;`,
        'DROP TABLE merch_orders;',
        'ALTER TABLE merch_orders_new RENAME TO merch_orders;',
        'CREATE INDEX IF NOT EXISTS idx_merch_orders_code ON merch_orders(order_code);',
        'CREATE INDEX IF NOT EXISTS idx_merch_orders_user ON merch_orders(user_id);',
        'PRAGMA foreign_keys = ON;',
      ].join('\n');
      const tmpFile = path.resolve(process.cwd(), 'd1/.tmp_merch_orders_migration.sql');
      fs.writeFileSync(tmpFile, rebuildSql, 'utf8');
      try {
        applyRemoteFile(PROD_DB_NAME, 'd1/.tmp_merch_orders_migration.sql');
      } finally {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      }
    } else {
      console.log('  ✔ merch_orders status CHECK constraint already expanded');
    }

    const rateCols = getTableColumns(PROD_DB_NAME, 'rate_limits');
    if (rateCols.size === 0) {
      console.log('  ➕ Creating rate_limits table...');
      execRemoteSql(
        PROD_DB_NAME,
        'CREATE TABLE IF NOT EXISTS rate_limits (key TEXT NOT NULL, created_at INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS idx_rate_limits_key_created ON rate_limits(key, created_at);'
      );
    } else {
      console.log('  ✔ rate_limits table already exists');
    }
  }

  // 5. Run Supabase -> D1 incremental sync
  console.log('\n⏳ Step 5: Running scripts/migrate_supabase_to_d1.ts...');
  runCommandInherit('npx tsx scripts/migrate_supabase_to_d1.ts');

  console.log('\n🎉 Cloudflare D1 setup completed successfully!');
}

main().catch((err) => {
  console.error('❌ D1 setup failed:', err.message || err);
  console.error('   Hint: run `npx wrangler login` first to authenticate with Cloudflare.');
  process.exit(1);
});
