import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createAdminClient, createReadOnlyFallbackClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { store } from '@/lib/store';
import { verifyCsrfOrigin } from '@/lib/security/request-guards';
import { getD1Database, D1PreparedStatement } from '@/lib/db/d1';

const NON_REGRESSABLE_STATUSES = new Set(['collected', 'fulfilled']);

export async function POST(request: Request) {
  const csrf = verifyCsrfOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json({ error: csrf.error }, { status: 403 });
  }

  try {
    const user = await getAuthenticatedUser(request);
    if (!user || user.role < 1) {
      return NextResponse.json(
        { error: 'Unauthorized: Committee access required to reconcile transactions' },
        { status: user ? 403 : 401 }
      );
    }

    const data = await request.json(); // Array of parsed CSV rows
    if (!Array.isArray(data)) {
      return NextResponse.json({ error: 'Payload must be an array of transaction records' }, { status: 400 });
    }

    const results = { matched: [] as any[], partial: [] as any[], orphan: [] as any[] };

    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    // 1. Primary: Cloudflare D1 (with read-only Supabase SELECT hydration for missing orders)
    if (db) {
      const statements: D1PreparedStatement[] = [];
      const now = new Date().toISOString();
      const roClient = isSupabaseConfigured() ? createReadOnlyFallbackClient() : null;

      for (const row of data) {
        if (!row || typeof row !== 'object') continue;
        const rawCode = row.orderCode || row['Order ID'] || row.reference || row['Transaction ID'] || row['order_code'];
        const orderCode = typeof rawCode === 'string' ? rawCode.trim().toUpperCase().slice(0, 32) : '';
        if (!orderCode || !/^[A-Z0-9_-]{3,32}$/.test(orderCode)) continue;

        const rawAmount = row.Amount || row.amount || '0';
        const parsedAmount = typeof rawAmount === 'number' ? rawAmount : parseFloat(String(rawAmount).replace(/[^0-9.-]/g, ''));
        const amount = Number.isFinite(parsedAmount) && parsedAmount >= 0 ? parsedAmount : 0;

        let order: any = await db
          .prepare('SELECT * FROM merch_orders WHERE UPPER(order_code) = ? LIMIT 1')
          .bind(orderCode)
          .first();
        let hydratedFromSupabase = false;

        if (!order && roClient) {
          try {
            const { data: suOrder } = await roClient
              .from('merch_orders')
              .select('*')
              .eq('order_code', orderCode)
              .maybeSingle();
            if (suOrder) {
              order = suOrder;
              hydratedFromSupabase = true;
            }
          } catch (suErr) {
            console.warn('[Reconcile] Read-only Supabase hydration warning:', suErr);
          }
        }

        if (order) {
          const expectedPence = Number(order.total_pence || 2000);
          const amountPence = Math.round(amount * 100);
          const currentStatus = String(order.status || 'pending').toLowerCase().trim();

          if (amountPence < expectedPence) {
            results.partial.push({
              orderCode,
              status: 'Partial Payment',
              amount,
              expected: expectedPence / 100,
            });
          } else {
            // Never regress 'collected' or 'fulfilled' back to 'paid'
            const nextStatus = NON_REGRESSABLE_STATUSES.has(currentStatus) ? currentStatus : 'paid';

            if (hydratedFromSupabase) {
              const itemsJson = typeof order.items === 'string' ? order.items : JSON.stringify(order.items || []);
              const brand = String(order.brand || '').toUpperCase() === 'LUBE' ? 'LUBE' : 'KCL';
              statements.push(
                db
                  .prepare(`
                    INSERT INTO merch_orders (
                      id, user_id, order_code, customer_name, customer_email,
                      items, total_pence, brand, status, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(order_code) DO UPDATE SET
                      status = CASE
                        WHEN merch_orders.status IN ('collected', 'fulfilled') THEN merch_orders.status
                        ELSE excluded.status
                      END,
                      updated_at = excluded.updated_at
                  `)
                  .bind(
                    order.id || crypto.randomUUID(),
                    order.user_id || null,
                    orderCode,
                    order.customer_name || 'Member',
                    order.customer_email || 'member@kcl.ac.uk',
                    itemsJson,
                    expectedPence,
                    brand,
                    nextStatus,
                    order.created_at || now,
                    now
                  )
              );
            } else if (!NON_REGRESSABLE_STATUSES.has(currentStatus)) {
              statements.push(
                db
                  .prepare("UPDATE merch_orders SET status = 'paid', updated_at = ? WHERE UPPER(order_code) = ? AND status NOT IN ('collected', 'fulfilled')")
                  .bind(now, orderCode)
              );
            }

            results.matched.push({
              orderCode,
              status: NON_REGRESSABLE_STATUSES.has(currentStatus)
                ? `Already ${currentStatus.toUpperCase()}`
                : 'Matched & Paid',
              amount,
            });
          }
        } else {
          results.orphan.push({
            orderCode,
            status: 'Orphan Payment',
            amount,
            note: String(row.Note || row.note || '').slice(0, 200),
          });
        }
      }

      if (statements.length > 0) {
        const CHUNK_SIZE = 50;
        for (let i = 0; i < statements.length; i += CHUNK_SIZE) {
          await db.batch(statements.slice(i, i + CHUNK_SIZE));
        }
      }

      return NextResponse.json({ success: true, results });
    }

    // 2. Production safeguard: never write to read-only Supabase fallback
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'Reconciliation service is temporarily unavailable (D1 unbound).' },
        { status: 503 }
      );
    }

    // 3. Dev/test fallback when D1 is unbound
    if (isSupabaseConfigured()) {
      const admin = createAdminClient();

      for (const row of data) {
        if (!row || typeof row !== 'object') continue;
        const rawCode = row.orderCode || row['Order ID'] || row.reference || row['Transaction ID'] || row['order_code'];
        const orderCode = typeof rawCode === 'string' ? rawCode.trim().toUpperCase().slice(0, 32) : '';
        if (!orderCode || !/^[A-Z0-9_-]{3,32}$/.test(orderCode)) continue;

        const rawAmount = row.Amount || row.amount || '0';
        const parsedAmount = typeof rawAmount === 'number' ? rawAmount : parseFloat(String(rawAmount).replace(/[^0-9.-]/g, ''));
        const amount = Number.isFinite(parsedAmount) && parsedAmount >= 0 ? parsedAmount : 0;

        const { data: order } = await admin
          .from('merch_orders')
          .select('*')
          .eq('order_code', orderCode)
          .maybeSingle();

        if (order) {
          const expectedPence = order.total_pence || 2000;
          const amountPence = Math.round(amount * 100);
          const currentStatus = String(order.status || 'pending').toLowerCase().trim();

          if (amountPence < expectedPence) {
            results.partial.push({
              orderCode,
              status: 'Partial Payment',
              amount,
              expected: expectedPence / 100,
            });
          } else {
            if (!NON_REGRESSABLE_STATUSES.has(currentStatus)) {
              await admin
                .from('merch_orders')
                .update({ status: 'paid', updated_at: new Date().toISOString() })
                .eq('order_code', orderCode);
            }

            results.matched.push({
              orderCode,
              status: NON_REGRESSABLE_STATUSES.has(currentStatus)
                ? `Already ${currentStatus.toUpperCase()}`
                : 'Matched & Paid',
              amount,
            });
          }
        } else {
          results.orphan.push({
            orderCode,
            status: 'Orphan Payment',
            amount,
            note: String(row.Note || row.note || '').slice(0, 200),
          });
        }
      }

      return NextResponse.json({ success: true, results });
    }

    // Unified in-memory mock fallback
    for (const row of data) {
      if (!row || typeof row !== 'object') continue;
      const rawCode = row.orderCode || row['Order ID'] || row.reference;
      const orderCode = typeof rawCode === 'string' ? rawCode.trim().toUpperCase().slice(0, 32) : '';
      if (!orderCode || !/^[A-Z0-9_-]{3,32}$/.test(orderCode)) continue;

      const rawAmount = row.Amount || row.amount || '0';
      const parsedAmount = typeof rawAmount === 'number' ? rawAmount : parseFloat(String(rawAmount).replace(/[^0-9.-]/g, ''));
      const amount = Number.isFinite(parsedAmount) && parsedAmount >= 0 ? parsedAmount : 0;

      const order = store.getOrder(orderCode);
      if (order) {
        if (order.total && amount < order.total) {
          results.partial.push({ orderCode, status: 'Partial Payment', amount, expected: order.total });
        } else {
          const currentStatus = String(order.status || 'PENDING').toLowerCase();
          if (!NON_REGRESSABLE_STATUSES.has(currentStatus)) {
            store.updateOrderStatus(orderCode, 'PAID');
          }
          results.matched.push({ orderCode, status: 'Matched & Paid', amount });
        }
      } else {
        results.orphan.push({ orderCode, status: 'Orphan Payment', amount, note: String(row.Note || '').slice(0, 200) });
      }
    }

    return NextResponse.json({ success: true, results });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to reconcile' }, { status: 500 });
  }
}
