import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createAdminClient, createReadOnlyFallbackClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { modulesConfig } from '@/config/modules.config';
import { verifyCsrfOrigin, getClientIp } from '@/lib/security/request-guards';
import { consumeRequestQuota } from '@/lib/security/rate-limiter';
import { getD1Database } from '@/lib/db/d1';
import { store } from '@/lib/store';

function isModuleEnabled(moduleKey: string): boolean {
  if (moduleKey === 'gearMerch' || moduleKey === 'dropsKclmc') {
    return Boolean(modulesConfig.dropsKclmc?.enabled);
  }
  return Boolean(modulesConfig[moduleKey]?.enabled);
}

function parseOrderItems(rawItems: any): any[] {
  if (Array.isArray(rawItems)) return rawItems;
  if (typeof rawItems === 'string') {
    try {
      const parsed = JSON.parse(rawItems);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function maskCustomerName(name: string): string {
  const trimmed = String(name || '').trim();
  if (!trimmed) return 'Member';
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return parts[0];
  const first = parts[0];
  const lastInitial = parts[parts.length - 1].charAt(0).toUpperCase();
  return lastInitial ? `${first} ${lastInitial}.` : first;
}

function formatOrderResponse(order: {
  id: string;
  order_code: string;
  customer_name: string;
  customer_email?: string;
  items: any;
  status: string;
  total_pence: number;
}, isCommittee: boolean) {
  const base: Record<string, any> = {
    id: order.id,
    orderCode: order.order_code,
    customerName: isCommittee ? order.customer_name : maskCustomerName(order.customer_name),
    items: parseOrderItems(order.items),
    status: String(order.status || 'pending').toUpperCase(),
    total: Number(order.total_pence || 0) / 100,
  };
  if (isCommittee && order.customer_email !== undefined) {
    base.customerEmail = order.customer_email;
  }
  return base;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');

  try {
    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    let user: any = null;
    try {
      user = await getAuthenticatedUser(request);
    } catch {}
    const isCommittee = Boolean(user && user.role >= 1);

    if (code) {
      const ip = getClientIp(request);
      const quota = await consumeRequestQuota(`orders_get:${ip}`, 30, 15 * 60 * 1000, db);
      if (!quota.allowed) {
        return NextResponse.json(
          { error: 'Too many order lookup requests. Please try again later.' },
          {
            status: 429,
            headers: { 'Retry-After': String(quota.retryAfterSeconds) },
          }
        );
      }

      const cleanCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
      if (!cleanCode || cleanCode.length > 32 || !/^[A-Z0-9_-]{3,32}$/.test(cleanCode)) {
        return NextResponse.json({ error: 'Invalid order code format' }, { status: 400 });
      }

      // 1. Primary: D1 lookup
      if (db) {
        try {
          const row = await db
            .prepare('SELECT * FROM merch_orders WHERE UPPER(order_code) = ? LIMIT 1')
            .bind(cleanCode)
            .first();
          if (row) {
            return NextResponse.json(formatOrderResponse(row as any, isCommittee));
          }
        } catch (d1Err) {
          console.warn('[Orders GET] D1 lookup error, falling back:', d1Err);
        }
      }

      // 2. Read-only Supabase fallback
      if (isSupabaseConfigured()) {
        const roClient = db ? createReadOnlyFallbackClient() : createAdminClient();
        const { data, error } = await roClient
          .from('merch_orders')
          .select('*')
          .eq('order_code', cleanCode)
          .maybeSingle();

        if (!error && data) {
          return NextResponse.json(formatOrderResponse(data as any, isCommittee));
        }
      }

      // 3. Unified in-memory store fallback
      const fallback = store.getOrder(cleanCode);
      if (fallback) {
        return NextResponse.json(
          formatOrderResponse(
            {
              id: fallback.id,
              order_code: fallback.orderCode,
              customer_name: fallback.customerName,
              customer_email: fallback.customerEmail,
              items: fallback.items,
              status: fallback.status,
              total_pence: Math.round(Number(fallback.total || 0) * 100),
            },
            isCommittee
          )
        );
      }

      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    // Restrict unauthenticated listing of customer PII: require committee role before any data retrieval
    if (!isCommittee) {
      return NextResponse.json(
        { error: 'Unauthorized: Committee access required to list all orders' },
        { status: 403 }
      );
    }

    // 1. Primary: D1 (up to 500 rows, no 50-row truncation)
    if (db) {
      try {
        const { results } = await db
          .prepare('SELECT * FROM merch_orders ORDER BY created_at DESC LIMIT 500')
          .all();
        if (Array.isArray(results) && (results.length > 0 || !isSupabaseConfigured())) {
          return NextResponse.json(results.map((d: any) => formatOrderResponse(d, true)));
        }
      } catch (d1Err) {
        console.warn('[Orders GET list] D1 error, falling back:', d1Err);
      }
    }

    // 2. Read-only Supabase fallback
    if (isSupabaseConfigured()) {
      const roClient = db ? createReadOnlyFallbackClient() : createAdminClient();
      const { data, error } = await roClient
        .from('merch_orders')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);

      if (!error && data) {
        return NextResponse.json(data.map((d: any) => formatOrderResponse(d, true)));
      }

      return NextResponse.json([]);
    }

    // 3. Unified in-memory store fallback
    return NextResponse.json(
      store.getOrders().map(d =>
        formatOrderResponse(
          {
            id: d.id,
            order_code: d.orderCode,
            customer_name: d.customerName,
            customer_email: d.customerEmail,
            items: d.items,
            status: d.status,
            total_pence: Math.round(Number(d.total || 0) * 100),
          },
          true
        )
      )
    );
  } catch {
    if (code) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    return NextResponse.json([]);
  }
}

export async function POST(request: Request) {
  const csrf = verifyCsrfOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json({ error: csrf.error }, { status: 403 });
  }

  const ip = getClientIp(request);
  let db: any = null;
  try {
    db = await getD1Database();
  } catch {}
  const quota = await consumeRequestQuota(`orders_post:${ip}`, 10, 15 * 60 * 1000, db);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: 'Too many order submissions. Please try again later.' },
      {
        status: 429,
        headers: { 'Retry-After': String(quota.retryAfterSeconds) },
      }
    );
  }

  try {
    const body = await request.json();
    const rawBrand = String(body.brand || '').toUpperCase().trim();
    const isLube = rawBrand === 'LUBE';
    const brand: 'KCL' | 'LUBE' = isLube ? 'LUBE' : 'KCL';

    // Module enablement defense-in-depth gate
    if (isLube && !isModuleEnabled('dropsLube')) {
      return NextResponse.json(
        { error: 'LUBE drops module is currently disabled' },
        { status: 403 }
      );
    }
    if (!isLube && !isModuleEnabled('gearMerch')) {
      return NextResponse.json(
        { error: 'KCLMC merch drops module is currently disabled' },
        { status: 403 }
      );
    }

    // Cryptographic 8-hex order code
    const orderCode = `${brand}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    // Validate amount to prevent price tampering (must be strictly positive and finite)
    let totalPence = 2000;
    if (body.total !== undefined) {
      if (typeof body.total !== 'number' || !Number.isFinite(body.total) || body.total <= 0 || body.total > 5000) {
        return NextResponse.json({ error: 'Invalid total amount' }, { status: 400 });
      }
      totalPence = Math.round(body.total * 100);
    }

    const rawName =
      typeof body.customerName === 'string'
        ? body.customerName
        : typeof body.customText === 'string'
        ? body.customText
        : 'Member';
    const rawEmail =
      typeof body.customerEmail === 'string' ? body.customerEmail : 'member@kcl.ac.uk';

    const customerName = rawName.replace(/[<>\0\r\n]/g, '').trim().slice(0, 100) || 'Member';
    const customerEmail = rawEmail.replace(/[<>\0\r\n]/g, '').trim().slice(0, 150) || 'member@kcl.ac.uk';

    const items =
      Array.isArray(body.items) && body.items.length > 0
        ? body.items.slice(0, 20).map((it: any) => ({
            name: String(it?.name || 'KCLMC Stash').replace(/[<>\0\r\n]/g, '').trim().slice(0, 100),
            size: String(it?.size || 'M').replace(/[<>\0\r\n]/g, '').trim().slice(0, 10),
          }))
        : [
            {
              name: String(body.garment || 'KCLMC Stash').replace(/[<>\0\r\n]/g, '').trim().slice(0, 100),
              size: String(body.size || 'M').replace(/[<>\0\r\n]/g, '').trim().slice(0, 10),
            },
          ];

    // Server-side catalog pricing override when D1 shop_items match
    if (db) {
      try {
        const { results: catalogRows } = await db
          .prepare('SELECT name, price_pence FROM shop_items WHERE is_active = 1 AND brand = ?')
          .bind(brand)
          .all();
        if (Array.isArray(catalogRows) && catalogRows.length > 0) {
          const priceMap = new Map<string, number>();
          for (const row of catalogRows as any[]) {
            if (row?.name && typeof row.price_pence === 'number' && row.price_pence > 0) {
              priceMap.set(String(row.name).trim().toLowerCase(), Math.round(row.price_pence));
            }
          }
          let matchedTotal = 0;
          let allMatched = true;
          for (const item of items) {
            const p = priceMap.get(item.name.trim().toLowerCase());
            if (p !== undefined) {
              matchedTotal += p;
            } else {
              allMatched = false;
              break;
            }
          }
          if (allMatched && matchedTotal > 0) {
            totalPence = matchedTotal;
          }
        }
      } catch (priceErr) {
        console.warn('[Orders POST] Catalog price lookup warning:', priceErr);
      }
    }

    const now = new Date().toISOString();
    const orderId = crypto.randomUUID();

    if (db) {
      await db
        .prepare(`
          INSERT INTO merch_orders (
            id, user_id, order_code, customer_name, customer_email,
            items, total_pence, brand, status, created_at, updated_at
          ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        `)
        .bind(
          orderId,
          orderCode,
          customerName,
          customerEmail,
          JSON.stringify(items),
          totalPence,
          brand,
          now,
          now
        )
        .run();

      return NextResponse.json({ success: true, orderCode });
    }

    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'Order service is temporarily unavailable (D1 unbound).' },
        { status: 503 }
      );
    }

    if (isSupabaseConfigured()) {
      const admin = createAdminClient();
      const { error } = await admin.from('merch_orders').insert({
        order_code: orderCode,
        customer_name: customerName,
        customer_email: customerEmail,
        items,
        status: 'pending',
        total_pence: totalPence,
        brand,
      });

      if (error) {
        console.warn('Order insert error:', error.message);
        store.addOrder({
          id: orderId,
          orderCode,
          customerName,
          customerEmail,
          items,
          status: 'PENDING',
          total: totalPence / 100,
          brand,
          createdAt: now,
          updatedAt: now,
        });
      }
    } else {
      store.addOrder({
        id: orderId,
        orderCode,
        customerName,
        customerEmail,
        items,
        status: 'PENDING',
        total: totalPence / 100,
        brand,
        createdAt: now,
        updatedAt: now,
      });
    }

    return NextResponse.json({ success: true, orderCode });
  } catch {
    return NextResponse.json({ error: 'Failed to process order' }, { status: 400 });
  }
}

export async function PUT(request: Request) {
  const csrf = verifyCsrfOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json({ error: csrf.error }, { status: 403 });
  }

  try {
    const body = await request.json();
    const { code, status } = body;

    if (!code || !status) {
      return NextResponse.json({ error: 'Missing code or status' }, { status: 400 });
    }

    const cleanCode = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (!cleanCode || cleanCode.length > 32 || !/^[A-Z0-9_-]{3,32}$/.test(cleanCode)) {
      return NextResponse.json({ error: 'Invalid order code format' }, { status: 400 });
    }

    const normalizedStatus = String(status).toLowerCase().trim();
    const allowedStatuses = ['pending', 'paid', 'fulfilled', 'cancelled', 'collected', 'refunded'];
    if (!allowedStatuses.includes(normalizedStatus)) {
      return NextResponse.json({ error: 'Invalid order status' }, { status: 400 });
    }

    // Require committee privileges to modify order statuses
    const user = await getAuthenticatedUser(request);
    if (!user || user.role < 1) {
      return NextResponse.json(
        { error: 'Unauthorized: Committee privileges required to modify orders' },
        { status: 403 }
      );
    }

    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    const now = new Date().toISOString();

    if (db) {
      await db
        .prepare('UPDATE merch_orders SET status = ?, updated_at = ? WHERE UPPER(order_code) = ?')
        .bind(normalizedStatus, now, cleanCode)
        .run();

      store.updateOrderStatus(cleanCode, normalizedStatus.toUpperCase() as any);
      return NextResponse.json({ success: true });
    }

    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'Order service is temporarily unavailable (D1 unbound).' },
        { status: 503 }
      );
    }

    if (isSupabaseConfigured()) {
      const admin = createAdminClient();
      await admin
        .from('merch_orders')
        .update({ status: normalizedStatus, updated_at: now })
        .eq('order_code', cleanCode);
    }

    store.updateOrderStatus(cleanCode, normalizedStatus.toUpperCase() as any);

    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Update failed' }, { status: 500 });
  }
}
