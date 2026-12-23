import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setD1DatabaseOverride, type D1Database, type D1PreparedStatement } from '@/lib/db/d1';
import * as authServer from '@/lib/auth/server';
import * as supabaseServer from '@/lib/supabase/server';
import { clearRateLimitStores } from '@/lib/security/rate-limiter';
import { GET as linksGet, POST as linksPost, PATCH as linksPatch, DELETE as linksDelete } from '@/app/api/links/route';
import { GET as ordersGet, POST as ordersPost, PUT as ordersPut } from '@/app/api/orders/route';
import { POST as reconcilePost } from '@/app/api/reconcile/route';
import { GET as contentGet, POST as contentPost, DELETE as contentDelete } from '@/app/api/content/route';

function createSqliteD1(): { sqlite: DatabaseSync; d1: D1Database } {
  const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'd1/schema.sql'), 'utf8');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec(schemaSql);

  const makeStmt = (sql: string, bound: any[] = []): D1PreparedStatement => ({
    bind(...values: any[]) {
      return makeStmt(sql, values);
    },
    async first<T = unknown>(colName?: string): Promise<T | null> {
      const row = sqlite.prepare(sql).get(...bound) as any;
      if (!row) return null;
      return (colName ? row[colName] : row) as T;
    },
    async all<T = unknown>() {
      return { results: sqlite.prepare(sql).all(...bound) as T[], success: true };
    },
    async run() {
      const info = sqlite.prepare(sql).run(...bound);
      return { success: true, meta: { changes: Number(info.changes ?? 0) } };
    },
  });

  const d1: D1Database = {
    prepare: (q) => makeStmt(q),
    async batch(statements) {
      const out: any[] = [];
      sqlite.exec('BEGIN TRANSACTION;');
      try {
        for (const s of statements) out.push(await s.run());
        sqlite.exec('COMMIT;');
      } catch (err) {
        sqlite.exec('ROLLBACK;');
        throw err;
      }
      return out;
    },
    async exec(q) {
      sqlite.exec(q);
      return { count: 1, duration: 0 };
    },
  };

  return { sqlite, d1 };
}

describe('D1 API Routes Integration (real node:sqlite)', () => {
  let sqlite: DatabaseSync;
  let d1: D1Database;

  beforeEach(() => {
    vi.restoreAllMocks();
    clearRateLimitStores();
    const created = createSqliteD1();
    sqlite = created.sqlite;
    d1 = created.d1;
    setD1DatabaseOverride(d1);
    vi.spyOn(supabaseServer, 'isSupabaseConfigured').mockReturnValue(false);
  });

  afterEach(() => {
    setD1DatabaseOverride(null);
    sqlite.close();
  });

  it('handles full D1 CRUD on /api/links with boolean coercion and admin scope RBAC', async () => {
    vi.spyOn(authServer, 'getAuthenticatedUser').mockResolvedValue({
      id: 'comm-1',
      email: 'president@kclmc.org',
      role: 1,
    } as any);

    const createRes = await linksPost(
      new Request('http://localhost:3000/api/links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({
          title: 'Hidden Test Link',
          url: '/secret',
          subtitle: 'Draft item',
          is_active: false,
          is_highlighted: true,
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.link.is_active).toBe(false);
    expect(created.link.is_highlighted).toBe(true);

    // Public GET excludes hidden link even for committee
    const pubRes = await linksGet(new Request('http://localhost:3000/api/links'));
    const pubJson = await pubRes.json();
    expect(pubJson.links.find((l: any) => l.id === created.link.id)).toBeUndefined();
    expect(typeof pubJson.links[0].is_active).toBe('boolean');

    // Admin GET includes hidden link
    const adminRes = await linksGet(new Request('http://localhost:3000/api/links?scope=admin'));
    const adminJson = await adminRes.json();
    const found = adminJson.links.find((l: any) => l.id === created.link.id);
    expect(found).toBeDefined();
    expect(found.is_active).toBe(false);
    expect(found.is_highlighted).toBe(true);

    // PATCH flips is_active -> true
    const patchRes = await linksPatch(
      new Request('http://localhost:3000/api/links', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ id: created.link.id, is_active: true }),
      })
    );
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json();
    expect(patched.link.is_active).toBe(true);

    // DELETE removes link
    const delRes = await linksDelete(
      new Request(`http://localhost:3000/api/links?id=${encodeURIComponent(created.link.id)}`, {
        method: 'DELETE',
        headers: { origin: 'http://localhost:3000' },
      })
    );
    expect(delRes.status).toBe(200);
    const verifyRow = sqlite.prepare('SELECT id FROM portal_links WHERE id = ?').get(created.link.id);
    expect(verifyRow).toBeUndefined();
  });

  it('enforces 8-hex codes, total <= 0 rejection, catalog pricing, and PII masking on D1 /api/orders', async () => {
    // Seed a catalog item at £24.50
    sqlite
      .prepare(`
        INSERT INTO shop_items (id, name, brand, price_pence, garment_types, current_moq, target_moq, is_active)
        VALUES ('item-1', 'KCLMC Alpine Tee', 'KCL', 2450, 'Tee', 0, 30, 1)
      `)
      .run();

    // Reject zero/negative totals
    const zeroRes = await ordersPost(
      new Request('http://localhost:3000/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ brand: 'KCL', total: 0 }),
      })
    );
    expect(zeroRes.status).toBe(400);
    expect((await zeroRes.json()).error).toBe('Invalid total amount');

    // Attempt client price tamper (£1.00) -> overridden server-side to £24.50
    const postRes = await ordersPost(
      new Request('http://localhost:3000/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({
          brand: 'KCL',
          customerName: 'Alice Climber',
          customerEmail: 'alice@kcl.ac.uk',
          total: 1,
          items: [{ name: 'KCLMC Alpine Tee', size: 'M' }],
        }),
      })
    );
    expect(postRes.status).toBe(200);
    const { orderCode } = await postRes.json();
    expect(orderCode).toMatch(/^KCL-[0-9A-F]{8}$/);

    // Public lookup redacts email and masks surname
    vi.spyOn(authServer, 'getAuthenticatedUser').mockResolvedValue(null);
    const pubLookup = await ordersGet(new Request(`http://localhost:3000/api/orders?code=${orderCode}`));
    expect(pubLookup.status).toBe(200);
    const pubOrder = await pubLookup.json();
    expect(pubOrder.customerEmail).toBeUndefined();
    expect(pubOrder.customerName).toBe('Alice C.');
    expect(pubOrder.total).toBe(24.5);

    // Committee lookup receives full name & email
    vi.spyOn(authServer, 'getAuthenticatedUser').mockResolvedValue({
      id: 'comm-1',
      email: 'president@kclmc.org',
      role: 1,
    } as any);
    const commLookup = await ordersGet(new Request(`http://localhost:3000/api/orders?code=${orderCode}`));
    const commOrder = await commLookup.json();
    expect(commOrder.customerEmail).toBe('alice@kcl.ac.uk');
    expect(commOrder.customerName).toBe('Alice Climber');

    // PUT updates status to fulfilled
    const putRes = await ordersPut(
      new Request('http://localhost:3000/api/orders', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ code: orderCode, status: 'fulfilled' }),
      })
    );
    expect(putRes.status).toBe(200);
    const dbRow = sqlite.prepare('SELECT status FROM merch_orders WHERE order_code = ?').get(orderCode) as { status: string };
    expect(dbRow.status).toBe('fulfilled');
  });

  it('never regresses collected/fulfilled orders back to paid on D1 /api/reconcile', async () => {
    vi.spyOn(authServer, 'getAuthenticatedUser').mockResolvedValue({
      id: 'comm-1',
      email: 'treasurer@kclmc.org',
      role: 1,
    } as any);

    sqlite
      .prepare(`
        INSERT INTO merch_orders (id, order_code, customer_name, customer_email, items, total_pence, brand, status)
        VALUES
          ('o1', 'KCL-AAAA1111', 'Alice', 'a@kcl.ac.uk', '[]', 2000, 'KCL', 'pending'),
          ('o2', 'KCL-BBBB2222', 'Bob', 'b@kcl.ac.uk', '[]', 2000, 'KCL', 'collected'),
          ('o3', 'KCL-CCCC3333', 'Cara', 'c@kcl.ac.uk', '[]', 3000, 'KCL', 'pending')
      `)
      .run();

    const res = await reconcilePost(
      new Request('http://localhost:3000/api/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify([
          { orderCode: 'KCL-AAAA1111', Amount: 20 },
          { orderCode: 'KCL-BBBB2222', Amount: 20 },
          { orderCode: 'KCL-CCCC3333', Amount: 10 },
          { orderCode: 'KCL-DDDD4444', Amount: 25 },
        ]),
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.results.matched).toHaveLength(2);
    expect(json.results.partial).toHaveLength(1);
    expect(json.results.orphan).toHaveLength(1);

    const o1 = sqlite.prepare("SELECT status FROM merch_orders WHERE order_code = 'KCL-AAAA1111'").get() as { status: string };
    const o2 = sqlite.prepare("SELECT status FROM merch_orders WHERE order_code = 'KCL-BBBB2222'").get() as { status: string };
    expect(o1.status).toBe('paid');
    expect(o2.status).toBe('collected');
  });

  it('enforces RBAC and performs D1 CRUD on /api/content', async () => {
    // Public cannot access admin scope or mutate
    vi.spyOn(authServer, 'getAuthenticatedUser').mockResolvedValue(null);
    const unauthScope = await contentGet(new Request('http://localhost:3000/api/content?table=trips&scope=admin'));
    expect(unauthScope.status).toBe(401);
    const unauthPost = await contentPost(
      new Request('http://localhost:3000/api/content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({ table: 'guides', data: { title: 'Blocked' } }),
      })
    );
    expect(unauthPost.status).toBe(401);

    // Committee creates a guide and a draft trip
    vi.spyOn(authServer, 'getAuthenticatedUser').mockResolvedValue({
      id: 'comm-1',
      email: 'president@kclmc.org',
      role: 1,
    } as any);

    const guideRes = await contentPost(
      new Request('http://localhost:3000/api/content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', origin: 'http://localhost:3000' },
        body: JSON.stringify({
          table: 'guides',
          data: {
            title: 'Stanage Popular',
            description: 'Gritstone classic',
            category: 'crag',
            tube_station: null,
            map_url: 'https://maps.google.com/?q=Stanage',
            topo_url: 'https://www.ukclimbing.com',
          },
        }),
      })
    );
    expect(guideRes.status).toBe(201);
    const guideId = (await guideRes.json()).item.id;

    // Public GET returns published guide
    const pubGuides = await (await contentGet(new Request('http://localhost:3000/api/content?table=guides'))).json();
    expect(pubGuides.items).toHaveLength(1);
    expect(pubGuides.items[0].title).toBe('Stanage Popular');
    expect(pubGuides.items[0].topo_url).toBe('https://www.ukclimbing.com');

    // DELETE removes guide
    const delRes = await contentDelete(
      new Request(`http://localhost:3000/api/content?table=guides&id=${encodeURIComponent(guideId)}`, {
        method: 'DELETE',
        headers: { origin: 'http://localhost:3000' },
      })
    );
    expect(delRes.status).toBe(200);
    const remaining = await (await contentGet(new Request('http://localhost:3000/api/content?table=guides'))).json();
    expect(remaining.items).toHaveLength(0);
  });
});
