import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { createClient } from '@supabase/supabase-js';
import { getUserRole } from '../lib/auth';

function loadEnv() {
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, 'utf8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        const [key, ...values] = trimmed.split('=');
        if (key && values.length > 0) {
          const val = values.join('=').replace(/(^["']|["']$)/g, '');
          if (!process.env[key.trim()]) {
            process.env[key.trim()] = val.trim();
          }
        }
      }
    }
  }

  // Fallback to non-secret read-only Supabase vars defined in wrangler.jsonc
  const wranglerPath = path.resolve(process.cwd(), 'wrangler.jsonc');
  if (fs.existsSync(wranglerPath)) {
    try {
      const raw = fs.readFileSync(wranglerPath, 'utf8').replace(/^\s*\/\/.*$/gm, '');
      const parsed = JSON.parse(raw);
      const vars = parsed?.vars || {};
      for (const key of ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']) {
        if (!process.env[key] && typeof vars[key] === 'string' && vars[key]) {
          process.env[key] = vars[key];
        }
      }
    } catch {
      // Non-fatal fallback parse error
    }
  }
}

loadEnv();

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
const anonKey =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY;
const supabaseKey = serviceRoleKey || anonKey;
const isServiceRole = Boolean(serviceRoleKey);

if (!supabaseUrl || !supabaseKey) {
  console.error('❌ Error: Supabase credentials not found in environment or .env.local.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

function escapeSql(val: any): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'boolean') return val ? '1' : '0';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'object') {
    return `'${JSON.stringify(val).replace(/'/g, "''")}'`;
  }
  return `'${String(val).replace(/'/g, "''")}'`;
}

function fetchD1(tableName: string): any[] {
  try {
    const cleanName = tableName.replace(/["`]/g, '');
    const cmd = `npx wrangler d1 execute kclmc-production --remote --command="SELECT * FROM \\\`${cleanName}\\\`;" --json`;
    const stdout = execSync(cmd, { cwd: process.cwd(), encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 15 * 1024 * 1024 });
    const jsonStart = stdout.indexOf('[');
    if (jsonStart >= 0) {
      const parsed = JSON.parse(stdout.slice(jsonStart));
      return parsed[0]?.results || [];
    }
  } catch (err: any) {
    console.warn(`  ⚠️ Could not fetch D1 table "${tableName}": ${err.message}`);
  }
  return [];
}

async function runMigration() {
  console.log('=======================================================');
  console.log(' 🔄 KCLMC PLATFORM: SUPABASE -> CLOUDFLARE D1 SYNC');
  console.log(` 📡 Supabase: ${supabaseUrl}`);
  console.log(' 🗄️ D1 Target: kclmc-production (Remote)');
  console.log('=======================================================\n');

  // 1. Fetch current D1 state
  console.log('⏳ Step 1: Fetching existing state from Cloudflare D1...');
  const d1Users = fetchD1('users');
  const d1BetterUsers = fetchD1('user');
  const d1Accounts = fetchD1('account');
  const d1Profiles = fetchD1('profiles');
  const d1Roster = fetchD1('kclsu_roster');
  const d1Orders = fetchD1('merch_orders');
  const d1Telemetry = fetchD1('telemetry_events');
  const d1PortalLinks = fetchD1('portal_links');
  const d1BmcDispatches = fetchD1('bmc_dispatches');
  const d1Trips = fetchD1('trips');
  const d1TripRegs = fetchD1('trip_registrations');
  const d1Guides = fetchD1('guides');
  const d1ShopItems = fetchD1('shop_items');

  console.log(`  ✔ Existing D1 records:`);
  console.log(`     - "user" (Better Auth): ${d1BetterUsers.length}`);
  console.log(`     - "account" (Better Auth): ${d1Accounts.length}`);
  console.log(`     - users (legacy): ${d1Users.length}`);
  console.log(`     - profiles: ${d1Profiles.length}`);
  console.log(`     - kclsu_roster: ${d1Roster.length}`);
  console.log(`     - merch_orders: ${d1Orders.length}`);
  console.log(`     - telemetry_events: ${d1Telemetry.length}`);
  console.log(`     - portal_links: ${d1PortalLinks.length}`);
  console.log(`     - bmc_dispatches: ${d1BmcDispatches.length}`);
  console.log(`     - trips: ${d1Trips.length}`);
  console.log(`     - trip_registrations: ${d1TripRegs.length}`);
  console.log(`     - guides: ${d1Guides.length}`);
  console.log(`     - shop_items: ${d1ShopItems.length}`);

  const d1UserMap = new Map(d1BetterUsers.map((u: any) => [u.id, u]));
  const d1UserEmailMap = new Map(d1BetterUsers.map((u: any) => [u.email.toLowerCase(), u]));
  const d1AccountMap = new Map(d1Accounts.map((a: any) => [a.userId, a]));
  const d1ProfileMap = new Map(d1Profiles.map((p: any) => [p.id, p]));
  const d1RosterMap = new Map(d1Roster.map((r: any) => [r.card_number, r]));
  const d1OrderCodes = new Set(d1Orders.map((o: any) => o.order_code));
  const d1TelemetryIds = new Set(d1Telemetry.map((t: any) => t.id));
  const d1PortalLinkIds = new Set(d1PortalLinks.map((l: any) => l.id));
  const d1BmcKeys = new Set(d1BmcDispatches.map((b: any) => `${String(b.card_number).toUpperCase()}|${b.academic_year || '2026/27'}`));
  const d1TripIds = new Set(d1Trips.map((t: any) => t.id));
  const d1TripRegIds = new Set(d1TripRegs.map((tr: any) => tr.id));
  const d1GuideIds = new Set(d1Guides.map((g: any) => g.id));
  const d1ShopItemIds = new Set(d1ShopItems.map((s: any) => s.id));

  // 2. Fetch Supabase Data
  console.log(`\n⏳ Step 2: Fetching dataset from Supabase (${isServiceRole ? 'full service-role mode' : 'public read-only anon mode'})...`);

  // Auth Users (service role only)
  let suUsers: any[] = [];
  if (isServiceRole) {
    let page = 1;
    while (true) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 100 });
      if (error || !data?.users?.length) break;
      suUsers.push(...data.users);
      if (data.users.length < 100) break;
      page++;
    }
    console.log(`  ✔ Supabase auth.users: ${suUsers.length}`);
  } else {
    console.log('  ℹ️ Skipping auth.users (SUPABASE_SERVICE_ROLE_KEY not set — syncing public tables only)');
  }

  // Profiles (service role only)
  let suProfiles: any[] = [];
  if (isServiceRole) {
    const { data, error: profErr } = await supabase.from('profiles').select('*');
    if (profErr) throw new Error(`Failed to fetch profiles: ${profErr.message}`);
    suProfiles = data || [];
    console.log(`  ✔ Supabase profiles: ${suProfiles.length}`);
  }
  const suProfileMap = new Map(suProfiles.map((p: any) => [p.id, p]));

  // Roster (service role only)
  let suRoster: any[] = [];
  if (isServiceRole) {
    const { data, error: rosterErr } = await supabase.from('kclsu_roster').select('*');
    if (rosterErr) throw new Error(`Failed to fetch kclsu_roster: ${rosterErr.message}`);
    suRoster = data || [];
    console.log(`  ✔ Supabase kclsu_roster: ${suRoster.length}`);
  }

  // Orders & Telemetry (service role only)
  let suOrders: any[] = [];
  let suTelemetry: any[] = [];
  let suBmcDispatches: any[] = [];
  let suTripRegs: any[] = [];
  if (isServiceRole) {
    const ordersRes = await supabase.from('merch_orders').select('*');
    suOrders = ordersRes.data || [];
    console.log(`  ✔ Supabase merch_orders: ${suOrders.length}`);

    const telemetryRes = await supabase.from('telemetry_events').select('*');
    suTelemetry = telemetryRes.data || [];
    console.log(`  ✔ Supabase telemetry_events: ${suTelemetry.length}`);

    const bmcRes = await supabase.from('bmc_dispatches').select('*');
    suBmcDispatches = bmcRes.data || [];
    console.log(`  ✔ Supabase bmc_dispatches: ${suBmcDispatches.length}`);

    const tripRegRes = await supabase.from('trip_registrations').select('*');
    suTripRegs = tripRegRes.data || [];
    console.log(`  ✔ Supabase trip_registrations: ${suTripRegs.length}`);
  }

  // Public / CMS tables (supported with anon key as well as service role key)
  const { data: suPortalLinks } = await supabase.from('portal_links').select('*');
  console.log(`  ✔ Supabase portal_links: ${suPortalLinks?.length || 0}`);

  const { data: suTrips } = await supabase.from('trips').select('*');
  console.log(`  ✔ Supabase trips: ${suTrips?.length || 0}`);

  const { data: suGuides } = await supabase.from('guides').select('*');
  console.log(`  ✔ Supabase guides: ${suGuides?.length || 0}`);

  const { data: suShopItems } = await supabase.from('shop_items').select('*');
  console.log(`  ✔ Supabase shop_items: ${suShopItems?.length || 0}`);

  // 3. Build Migration Statements
  console.log('\n⏳ Step 3: Generating SQL upsert statements with data-preservation rules...');

  const sqlStatements: string[] = [
    '-- KCLMC Supabase -> Cloudflare D1 Incremental Sync',
    'PRAGMA foreign_keys = OFF;',
    '',
  ];

  let staleUsersPruned = 0;
  let usersToSync = 0;
  let accountsToSync = 0;
  let profilesToSync = 0;
  let rosterToUpdate = 0;
  let rosterToInsert = 0;
  let ordersToSync = 0;
  let telemetryToSync = 0;
  let portalLinksToSync = 0;
  let bmcDispatchesToSync = 0;
  let tripsToSync = 0;
  let tripRegsToSync = 0;
  let guidesToSync = 0;
  let shopItemsToSync = 0;

  // Pre-cleanup: resolve any ID mismatch where a user exists in D1 under a nanoid but matches a Supabase email
  for (const u of suUsers) {
    const email = String(u.email || '').trim().toLowerCase();
    const existingD1User = d1UserEmailMap.get(email);
    if (existingD1User && existingD1User.id !== u.id) {
      console.log(`  ℹ️ Resolving mismatched ID for ${email}: replacing stale D1 id ${existingD1User.id} with Supabase canonical id ${u.id}`);
      sqlStatements.push(`DELETE FROM "session" WHERE "userId" = ${escapeSql(existingD1User.id)};`);
      sqlStatements.push(`DELETE FROM "account" WHERE "userId" = ${escapeSql(existingD1User.id)};`);
      sqlStatements.push(`DELETE FROM "user" WHERE "id" = ${escapeSql(existingD1User.id)};`);
      staleUsersPruned++;
    }
  }

  // A. USERS & "user" & "account"
  for (const u of suUsers) {
    const userId = u.id;
    const email = String(u.email || '').trim().toLowerCase();
    const prof = suProfileMap.get(userId);
    const fullName = prof?.full_name || u.user_metadata?.full_name || email.split('@')[0];
    const emailRole = getUserRole(email);
    const profRole = Number(prof?.role ?? (u.app_metadata as any)?.role ?? 0);
    const role = Math.max(emailRole, profRole);
    const createdAt = u.created_at || new Date().toISOString();
    const updatedAt = u.updated_at || createdAt;
    const existingD1User = d1UserMap.get(userId);
    const twoFactorEnabled = (existingD1User?.twoFactorEnabled === 1 || u.user_metadata?.totp_secret || u.user_metadata?.is_2fa_enrolled) ? 1 : 0;

    // 1) D1 legacy "users" table
    sqlStatements.push(`
INSERT INTO users (id, email, password_hash, salt, role, mfa_secret, mfa_backup_codes, created_at, updated_at)
VALUES (${escapeSql(userId)}, ${escapeSql(email)}, 'MIGRATED_ACCOUNT', '', ${role}, NULL, NULL, ${escapeSql(createdAt)}, ${escapeSql(updatedAt)})
ON CONFLICT(id) DO UPDATE SET
  email = excluded.email,
  role = MAX(users.role, excluded.role),
  updated_at = excluded.updated_at;
`.trim());

    // 2) D1 Better Auth "user" table
    sqlStatements.push(`
INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, twoFactorEnabled, role)
VALUES (${escapeSql(userId)}, ${escapeSql(fullName)}, ${escapeSql(email)}, 1, ${escapeSql(createdAt)}, ${escapeSql(updatedAt)}, ${twoFactorEnabled}, ${role})
ON CONFLICT(id) DO UPDATE SET
  name = COALESCE(NULLIF(excluded.name, ''), "user".name),
  email = excluded.email,
  role = MAX("user".role, excluded.role),
  twoFactorEnabled = MAX("user".twoFactorEnabled, excluded.twoFactorEnabled),
  updatedAt = excluded.updatedAt;
`.trim());

    usersToSync++;

    // 3) D1 Better Auth "account" table
    // DO NOT overwrite if account already exists with bumped password!
    const existingAccount = d1AccountMap.get(userId);
    if (!existingAccount) {
      const accountId = `acc_${userId}`;
      sqlStatements.push(`
INSERT INTO "account" (id, accountId, providerId, userId, password, createdAt, updatedAt)
VALUES (${escapeSql(accountId)}, ${escapeSql(userId)}, 'credential', ${escapeSql(userId)}, 'MIGRATED_ACCOUNT', ${escapeSql(createdAt)}, ${escapeSql(updatedAt)})
ON CONFLICT(id) DO NOTHING;
`.trim());
      accountsToSync++;
    }
  }

  // B. PROFILES
  for (const p of suProfiles) {
    const emailRole = suUsers.find(u => u.id === p.id)?.email ? getUserRole(suUsers.find(u => u.id === p.id).email) : 0;
    const role = Math.max(emailRole, Number(p.role ?? 0));

    sqlStatements.push(`
INSERT INTO profiles (id, full_name, student_id, university, phone, emergency_contact_name, emergency_contact_phone, dietary_requirements, medical_notes, role, avatar_url, created_at, updated_at)
VALUES (
  ${escapeSql(p.id)},
  ${escapeSql(p.full_name || '')},
  ${escapeSql(p.student_id || null)},
  ${escapeSql(p.university || "King's College London")},
  ${escapeSql(p.phone || null)},
  ${escapeSql(p.emergency_contact_name || null)},
  ${escapeSql(p.emergency_contact_phone || null)},
  ${escapeSql(p.dietary_requirements || null)},
  ${escapeSql(p.medical_notes || null)},
  ${role},
  ${escapeSql(p.avatar_url || null)},
  ${escapeSql(p.created_at || new Date().toISOString())},
  ${escapeSql(p.updated_at || new Date().toISOString())}
)
ON CONFLICT(id) DO UPDATE SET
  full_name = COALESCE(NULLIF(excluded.full_name, ''), profiles.full_name),
  student_id = COALESCE(NULLIF(excluded.student_id, ''), profiles.student_id),
  university = COALESCE(NULLIF(excluded.university, ''), profiles.university),
  phone = COALESCE(NULLIF(excluded.phone, ''), profiles.phone),
  emergency_contact_name = COALESCE(NULLIF(excluded.emergency_contact_name, ''), profiles.emergency_contact_name),
  emergency_contact_phone = COALESCE(NULLIF(excluded.emergency_contact_phone, ''), profiles.emergency_contact_phone),
  dietary_requirements = COALESCE(NULLIF(excluded.dietary_requirements, ''), profiles.dietary_requirements),
  medical_notes = COALESCE(NULLIF(excluded.medical_notes, ''), profiles.medical_notes),
  role = MAX(profiles.role, excluded.role),
  avatar_url = COALESCE(NULLIF(excluded.avatar_url, ''), profiles.avatar_url),
  updated_at = excluded.updated_at;
`.trim());
    profilesToSync++;
  }

  // C. KCLSU ROSTER (Survivor Rule applied)
  for (const r of suRoster) {
    const isAssociate = r.is_associate ? 1 : 0;
    const suStatus = (r.su_status && ['verified', 'awaiting_su', 'revoked'].includes(r.su_status)) ? r.su_status : 'verified';
    const tier = (r.tier && ['social', 'recreational'].includes(r.tier.toLowerCase())) ? r.tier.toLowerCase() : 'social';

    if (d1RosterMap.has(r.card_number)) {
      sqlStatements.push(`
UPDATE kclsu_roster SET
  full_name = COALESCE(NULLIF(${escapeSql(r.full_name || '')}, ''), kclsu_roster.full_name),
  tier = CASE WHEN kclsu_roster.tier = 'recreational' THEN 'recreational' ELSE ${escapeSql(tier)} END,
  product_name = ${escapeSql(r.product_name || '')},
  transaction_id = COALESCE(${escapeSql(r.transaction_id || '')}, kclsu_roster.transaction_id),
  purchase_date = COALESCE(${escapeSql(r.purchase_date || null)}, kclsu_roster.purchase_date),
  academic_year = ${escapeSql(r.academic_year || '2026/27')},
  user_id = COALESCE(kclsu_roster.user_id, ${escapeSql(r.user_id || null)}),
  is_associate = ${isAssociate},
  member_email = COALESCE(${escapeSql(r.member_email || null)}, kclsu_roster.member_email),
  university = COALESCE(${escapeSql(r.university || "King's College London")}, kclsu_roster.university),
  su_status = ${escapeSql(suStatus)},
  updated_at = ${escapeSql(r.updated_at || new Date().toISOString())}
WHERE card_number = ${escapeSql(r.card_number)};
`.trim());
      rosterToUpdate++;
    } else {
      sqlStatements.push(`
INSERT INTO kclsu_roster (id, card_number, full_name, raw_purchaser, tier, product_name, transaction_id, purchase_date, academic_year, user_id, is_associate, member_email, university, su_status, created_at, updated_at)
VALUES (
  ${escapeSql(r.id)},
  ${escapeSql(r.card_number)},
  ${escapeSql(r.full_name || '')},
  ${escapeSql(r.raw_purchaser || r.full_name || '')},
  ${escapeSql(tier)},
  ${escapeSql(r.product_name || '')},
  ${escapeSql(r.transaction_id || '')},
  ${escapeSql(r.purchase_date || null)},
  ${escapeSql(r.academic_year || '2026/27')},
  ${escapeSql(r.user_id || null)},
  ${isAssociate},
  ${escapeSql(r.member_email || null)},
  ${escapeSql(r.university || "King's College London")},
  ${escapeSql(suStatus)},
  ${escapeSql(r.created_at || new Date().toISOString())},
  ${escapeSql(r.updated_at || new Date().toISOString())}
);
`.trim());
      rosterToInsert++;
    }
  }

  // D. MERCH ORDERS
  for (const o of (suOrders || [])) {
    if (!d1OrderCodes.has(o.order_code)) {
      const itemsStr = typeof o.items === 'string' ? o.items : JSON.stringify(o.items || []);
      sqlStatements.push(`
INSERT INTO merch_orders (id, user_id, order_code, customer_name, customer_email, items, total_pence, brand, status, created_at, updated_at)
VALUES (
  ${escapeSql(o.id)},
  ${escapeSql(o.user_id || null)},
  ${escapeSql(o.order_code)},
  ${escapeSql(o.customer_name || 'Member')},
  ${escapeSql(o.customer_email)},
  ${escapeSql(itemsStr)},
  ${Number(o.total_pence || 0)},
  ${escapeSql(o.brand || 'KCL')},
  ${escapeSql(o.status || 'pending')},
  ${escapeSql(o.created_at || new Date().toISOString())},
  ${escapeSql(o.updated_at || new Date().toISOString())}
)
ON CONFLICT(order_code) DO NOTHING;
`.trim());
      ordersToSync++;
    }
  }

  // E. TELEMETRY EVENTS
  for (const t of (suTelemetry || [])) {
    if (!d1TelemetryIds.has(t.id)) {
      const payloadStr = typeof t.payload === 'string' ? t.payload : JSON.stringify(t.payload || {});
      sqlStatements.push(`
INSERT INTO telemetry_events (id, event_type, payload, session_id, user_id, created_at)
VALUES (
  ${escapeSql(t.id)},
  ${escapeSql(t.event_type)},
  ${escapeSql(payloadStr)},
  ${escapeSql(t.session_id || null)},
  ${escapeSql(t.user_id || null)},
  ${escapeSql(t.created_at || new Date().toISOString())}
)
ON CONFLICT(id) DO NOTHING;
`.trim());
      telemetryToSync++;
    }
  }

  sqlStatements.push('');

  // F. PORTAL LINKS
  for (const l of (suPortalLinks || [])) {
    if (!d1PortalLinkIds.has(l.id)) {
      sqlStatements.push(`
INSERT INTO portal_links (id, title, url, subtitle, icon, sort_order, is_active, is_highlighted, created_at, updated_at)
VALUES (
  ${escapeSql(l.id)},
  ${escapeSql(l.title || '')},
  ${escapeSql(l.url || '#')},
  ${escapeSql(l.subtitle || null)},
  ${escapeSql(l.icon || '🔗')},
  ${Number(l.sort_order ?? 0)},
  ${l.is_active === false ? 0 : 1},
  ${l.is_highlighted ? 1 : 0},
  ${escapeSql(l.created_at || new Date().toISOString())},
  ${escapeSql(l.updated_at || new Date().toISOString())}
)
ON CONFLICT(id) DO NOTHING;
`.trim());
      portalLinksToSync++;
    }
  }

  // G. BMC DISPATCHES
  for (const b of (suBmcDispatches || [])) {
    const card = String(b.card_number || '').toUpperCase().trim();
    const year = b.academic_year || '2026/27';
    if (!card || d1BmcKeys.has(`${card}|${year}`)) continue;
    sqlStatements.push(`
INSERT INTO bmc_dispatches (id, card_number, email, full_name, sent_at, academic_year)
VALUES (
  ${escapeSql(b.id || `bmc_${card}_${year.replace('/', '-')}`)},
  ${escapeSql(card)},
  ${escapeSql(b.email || '')},
  ${escapeSql(b.full_name || '')},
  ${escapeSql(b.sent_at || new Date().toISOString())},
  ${escapeSql(year)}
)
ON CONFLICT(card_number, academic_year) DO NOTHING;
`.trim());
    bmcDispatchesToSync++;
  }

  // H. TRIPS
  for (const t of (suTrips || [])) {
    if (!d1TripIds.has(t.id)) {
      const validTypes = ['trad', 'sport', 'bouldering', 'winter', 'social', 'expedition'];
      const tripType = validTypes.includes(String(t.trip_type || '').toLowerCase())
        ? String(t.trip_type).toLowerCase()
        : 'social';
      const validStatuses = ['draft', 'open', 'waitlist', 'full', 'completed', 'cancelled'];
      const status = validStatuses.includes(String(t.status || '').toLowerCase())
        ? String(t.status).toLowerCase()
        : 'draft';
      const gearReq = t.gear_requirements
        ? (typeof t.gear_requirements === 'string' ? t.gear_requirements : JSON.stringify(t.gear_requirements))
        : null;
      sqlStatements.push(`
INSERT INTO trips (id, title, description, trip_type, location, date_start, date_end, difficulty_grade, trip_leader_id, max_capacity, gear_requirements, status, price_pence, created_at, updated_at)
VALUES (
  ${escapeSql(t.id)},
  ${escapeSql(t.title || '')},
  ${escapeSql(t.description || '')},
  ${escapeSql(tripType)},
  ${escapeSql(t.location || '')},
  ${escapeSql(t.date_start || new Date().toISOString().split('T')[0])},
  ${escapeSql(t.date_end || null)},
  ${escapeSql(t.difficulty_grade || null)},
  ${escapeSql(t.trip_leader_id || null)},
  ${t.max_capacity !== null && t.max_capacity !== undefined ? Number(t.max_capacity) : 'NULL'},
  ${escapeSql(gearReq)},
  ${escapeSql(status)},
  ${Number(t.price_pence || 0)},
  ${escapeSql(t.created_at || new Date().toISOString())},
  ${escapeSql(t.updated_at || new Date().toISOString())}
)
ON CONFLICT(id) DO NOTHING;
`.trim());
      tripsToSync++;
    }
  }

  // I. TRIP REGISTRATIONS
  for (const tr of (suTripRegs || [])) {
    if (!d1TripRegIds.has(tr.id)) {
      const validStatuses = ['confirmed', 'waitlist', 'cancelled'];
      const status = validStatuses.includes(String(tr.status || '').toLowerCase())
        ? String(tr.status).toLowerCase()
        : 'confirmed';
      sqlStatements.push(`
INSERT INTO trip_registrations (id, trip_id, user_id, status, gear_notes, dietary_notes, emergency_contact_override, registered_at)
VALUES (
  ${escapeSql(tr.id)},
  ${escapeSql(tr.trip_id)},
  ${escapeSql(tr.user_id)},
  ${escapeSql(status)},
  ${escapeSql(tr.gear_notes || null)},
  ${escapeSql(tr.dietary_notes || null)},
  ${escapeSql(tr.emergency_contact_override || null)},
  ${escapeSql(tr.registered_at || new Date().toISOString())}
)
ON CONFLICT(trip_id, user_id) DO NOTHING;
`.trim());
      tripRegsToSync++;
    }
  }

  // J. GUIDES
  for (const g of (suGuides || [])) {
    if (!d1GuideIds.has(g.id)) {
      const category = g.category === 'crag' ? 'crag' : 'indoor';
      sqlStatements.push(`
INSERT INTO guides (id, title, description, category, location, grade_range, discount_info, website_url, tube_station, map_url, topo_url, image_url, sort_order, is_published, created_at)
VALUES (
  ${escapeSql(g.id)},
  ${escapeSql(g.title || '')},
  ${escapeSql(g.description || '')},
  ${escapeSql(category)},
  ${escapeSql(g.location || null)},
  ${escapeSql(g.grade_range || null)},
  ${escapeSql(g.discount_info || null)},
  ${escapeSql(g.website_url || null)},
  ${escapeSql(g.tube_station || null)},
  ${escapeSql(g.map_url || null)},
  ${escapeSql(g.topo_url || null)},
  ${escapeSql(g.image_url || null)},
  ${Number(g.sort_order ?? 0)},
  ${g.is_published === false ? 0 : 1},
  ${escapeSql(g.created_at || new Date().toISOString())}
)
ON CONFLICT(id) DO NOTHING;
`.trim());
      guidesToSync++;
    }
  }

  // K. SHOP ITEMS
  for (const s of (suShopItems || [])) {
    if (!d1ShopItemIds.has(s.id)) {
      const brand = String(s.brand || '').toUpperCase() === 'LUBE' ? 'LUBE' : 'KCL';
      sqlStatements.push(`
INSERT INTO shop_items (id, name, brand, price_pence, garment_types, current_moq, target_moq, is_active, created_at)
VALUES (
  ${escapeSql(s.id)},
  ${escapeSql(s.name || '')},
  ${escapeSql(brand)},
  ${Number(s.price_pence || 0)},
  ${escapeSql(s.garment_types || '')},
  ${Number(s.current_moq || 0)},
  ${Number(s.target_moq || 50)},
  ${s.is_active === false ? 0 : 1},
  ${escapeSql(s.created_at || new Date().toISOString())}
)
ON CONFLICT(id) DO NOTHING;
`.trim());
      shopItemsToSync++;
    }
  }

  sqlStatements.push('');
  sqlStatements.push('PRAGMA foreign_keys = ON;');

  console.log(`  ✔ Prepared migration payload:`);
  console.log(`     - Stale users pruned:    ${staleUsersPruned}`);
  console.log(`     - Users to sync:         ${usersToSync}`);
  console.log(`     - New Accounts to add:   ${accountsToSync}`);
  console.log(`     - Profiles to sync:      ${profilesToSync}`);
  console.log(`     - Roster to update:      ${rosterToUpdate}`);
  console.log(`     - Roster to insert:      ${rosterToInsert}`);
  console.log(`     - Orders to sync:        ${ordersToSync}`);
  console.log(`     - Telemetry to sync:     ${telemetryToSync}`);
  console.log(`     - Portal links to sync:  ${portalLinksToSync}`);
  console.log(`     - BMC dispatches sync:   ${bmcDispatchesToSync}`);
  console.log(`     - Trips to sync:         ${tripsToSync}`);
  console.log(`     - Trip regs to sync:     ${tripRegsToSync}`);
  console.log(`     - Guides to sync:        ${guidesToSync}`);
  console.log(`     - Shop items to sync:    ${shopItemsToSync}`);
  console.log(`     - Total SQL statements:  ${sqlStatements.length - 3}`);

  // Write temporary migration SQL file
  const migrationFile = path.resolve(process.cwd(), 'd1/migration_delta.sql');
  fs.writeFileSync(migrationFile, sqlStatements.join('\n'), 'utf8');
  console.log(`\n💾 Saved SQL delta to: ${migrationFile} (${(fs.statSync(migrationFile).size / 1024).toFixed(1)} KB)`);

  // 4. Execute on remote Cloudflare D1
  console.log('\n⏳ Step 4: Applying migration delta to remote Cloudflare D1 (kclmc-production)...');
  try {
    execSync(`npx wrangler d1 execute kclmc-production --remote --file="${migrationFile}" -y`, {
      cwd: process.cwd(),
      stdio: 'inherit',
    });
    console.log('\n✅ Remote Cloudflare D1 migration executed successfully!');
  } catch (err: any) {
    console.error('❌ Migration execution error:', err.message);
    throw err;
  }

  // 5. Verify Parity After Migration
  console.log('\n⏳ Step 5: Verifying final database parity...');
  const finalUsers = fetchD1('users');
  const finalBetterUsers = fetchD1('user');
  const finalAccounts = fetchD1('account');
  const finalProfiles = fetchD1('profiles');
  const finalRoster = fetchD1('kclsu_roster');
  const finalOrders = fetchD1('merch_orders');
  const finalTelemetry = fetchD1('telemetry_events');
  const finalPortalLinks = fetchD1('portal_links');
  const finalBmcDispatches = fetchD1('bmc_dispatches');
  const finalTrips = fetchD1('trips');
  const finalTripRegs = fetchD1('trip_registrations');
  const finalGuides = fetchD1('guides');
  const finalShopItems = fetchD1('shop_items');

  const report = [
    { Table: '"user" (Better Auth)', Supabase: suUsers.length, 'D1 Before': d1BetterUsers.length, 'D1 After': finalBetterUsers.length, Status: finalBetterUsers.length >= suUsers.length ? '✅ Synced' : '⚠️ Deficit' },
    { Table: '"account" (Better Auth)', Supabase: suUsers.length, 'D1 Before': d1Accounts.length, 'D1 After': finalAccounts.length, Status: finalAccounts.length >= suUsers.length ? '✅ Synced' : '⚠️ Deficit' },
    { Table: 'users (legacy)', Supabase: suUsers.length, 'D1 Before': d1Users.length, 'D1 After': finalUsers.length, Status: finalUsers.length >= suUsers.length ? '✅ Synced' : '⚠️ Deficit' },
    { Table: 'profiles', Supabase: suProfiles.length, 'D1 Before': d1Profiles.length, 'D1 After': finalProfiles.length, Status: finalProfiles.length >= suProfiles.length ? '✅ Synced' : '⚠️ Deficit' },
    { Table: 'kclsu_roster', Supabase: suRoster.length, 'D1 Before': d1Roster.length, 'D1 After': finalRoster.length, Status: finalRoster.length >= suRoster.length ? '✅ Synced' : '⚠️ Deficit' },
    { Table: 'merch_orders', Supabase: suOrders?.length || 0, 'D1 Before': d1Orders.length, 'D1 After': finalOrders.length, Status: finalOrders.length >= (suOrders?.length || 0) ? '✅ Synced' : '⚠️ Deficit' },
    { Table: 'telemetry_events', Supabase: suTelemetry?.length || 0, 'D1 Before': d1Telemetry.length, 'D1 After': finalTelemetry.length, Status: finalTelemetry.length >= (suTelemetry?.length || 0) ? '✅ Synced' : '⚠️ Deficit' },
    { Table: 'portal_links', Supabase: suPortalLinks?.length || 0, 'D1 Before': d1PortalLinks.length, 'D1 After': finalPortalLinks.length, Status: finalPortalLinks.length >= (suPortalLinks?.length || 0) ? '✅ Synced' : '⚠️ Deficit' },
    { Table: 'bmc_dispatches', Supabase: suBmcDispatches?.length || 0, 'D1 Before': d1BmcDispatches.length, 'D1 After': finalBmcDispatches.length, Status: finalBmcDispatches.length >= (suBmcDispatches?.length || 0) ? '✅ Synced' : '⚠️ Deficit' },
    { Table: 'trips', Supabase: suTrips?.length || 0, 'D1 Before': d1Trips.length, 'D1 After': finalTrips.length, Status: finalTrips.length >= (suTrips?.length || 0) ? '✅ Synced' : '⚠️ Deficit' },
    { Table: 'trip_registrations', Supabase: suTripRegs?.length || 0, 'D1 Before': d1TripRegs.length, 'D1 After': finalTripRegs.length, Status: finalTripRegs.length >= (suTripRegs?.length || 0) ? '✅ Synced' : '⚠️ Deficit' },
    { Table: 'guides', Supabase: suGuides?.length || 0, 'D1 Before': d1Guides.length, 'D1 After': finalGuides.length, Status: finalGuides.length >= (suGuides?.length || 0) ? '✅ Synced' : '⚠️ Deficit' },
    { Table: 'shop_items', Supabase: suShopItems?.length || 0, 'D1 Before': d1ShopItems.length, 'D1 After': finalShopItems.length, Status: finalShopItems.length >= (suShopItems?.length || 0) ? '✅ Synced' : '⚠️ Deficit' },
  ];

  console.table(report);
  console.log('🎉 Migration from Supabase to D1 completed successfully!');
}

runMigration().catch(err => {
  console.error('Fatal migration error:', err);
  process.exit(1);
});
