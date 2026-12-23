import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { verifyCsrfOrigin } from '@/lib/security/request-guards';
import { getD1Database } from '@/lib/db/d1';
import { createReadOnlyFallbackClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { supabaseMock } from '@/lib/supabase';

const ALLOWED_TABLES = new Set(['trips', 'guides', 'shop_items'] as const);
type ContentTable = 'trips' | 'guides' | 'shop_items';

function isAllowedTable(value: string | null): value is ContentTable {
  return Boolean(value && ALLOWED_TABLES.has(value as ContentTable));
}

function normalizeRow(table: ContentTable, row: any) {
  if (table === 'guides') {
    return {
      ...row,
      is_published: Boolean(row.is_published),
      sort_order: Number(row.sort_order ?? 0),
    };
  }
  if (table === 'shop_items') {
    return {
      ...row,
      price_pence: Number(row.price_pence ?? 0),
      current_moq: Number(row.current_moq ?? 0),
      target_moq: Number(row.target_moq ?? 30),
      is_active: Boolean(row.is_active),
    };
  }
  // trips
  return {
    ...row,
    price_pence: Number(row.price_pence ?? 0),
  };
}

/**
 * GET /api/content?table=trips|guides|shop_items[&brand=KCL|LUBE][&scope=admin]
 * D1 primary, read-only Supabase SELECT fallback, supabaseMock offline fallback.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const table = searchParams.get('table');
    const brand = searchParams.get('brand')?.toUpperCase().trim();
    const isAdminScope = searchParams.get('scope') === 'admin';

    if (!isAllowedTable(table)) {
      return NextResponse.json(
        { error: 'Invalid or missing table parameter. Allowed: trips, guides, shop_items' },
        { status: 400 }
      );
    }

    if (isAdminScope) {
      const user = await getAuthenticatedUser(request);
      if (!user || user.role < 1) {
        return NextResponse.json(
          { error: 'Forbidden: Committee access required for admin scope' },
          { status: user ? 403 : 401 }
        );
      }
    }

    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    // 1. Primary: Cloudflare D1
    if (db) {
      try {
        let query = '';
        const bindings: any[] = [];

        if (table === 'trips') {
          query = isAdminScope
            ? 'SELECT * FROM trips ORDER BY date_start ASC'
            : "SELECT * FROM trips WHERE status != 'draft' ORDER BY date_start ASC";
        } else if (table === 'guides') {
          query = isAdminScope
            ? 'SELECT * FROM guides ORDER BY sort_order ASC, created_at ASC'
            : 'SELECT * FROM guides WHERE is_published = 1 ORDER BY sort_order ASC, created_at ASC';
        } else {
          // shop_items
          if (brand === 'KCL' || brand === 'LUBE') {
            query = isAdminScope
              ? 'SELECT * FROM shop_items WHERE brand = ? ORDER BY created_at ASC'
              : 'SELECT * FROM shop_items WHERE brand = ? AND is_active = 1 ORDER BY created_at ASC';
            bindings.push(brand);
          } else {
            query = isAdminScope
              ? 'SELECT * FROM shop_items ORDER BY created_at ASC'
              : 'SELECT * FROM shop_items WHERE is_active = 1 ORDER BY created_at ASC';
          }
        }

        const stmt = bindings.length > 0 ? db.prepare(query).bind(...bindings) : db.prepare(query);
        const { results } = await stmt.all();
        const items = Array.isArray(results) ? results.map((r: any) => normalizeRow(table, r)) : [];
        if (items.length > 0 || !isSupabaseConfigured()) {
          return NextResponse.json({ items, source: 'cloudflare_d1' });
        }
      } catch (d1Err) {
        console.warn(`[Content GET ${table}] D1 error, falling back:`, d1Err);
      }
    }

    // 2. Read-only Supabase fallback (SELECT only)
    if (isSupabaseConfigured()) {
      try {
        const roClient = createReadOnlyFallbackClient();
        let query = roClient.from(table).select('*');

        if (table === 'trips') {
          if (!isAdminScope) query = query.neq('status', 'draft');
          query = query.order('date_start', { ascending: true });
        } else if (table === 'guides') {
          if (!isAdminScope) query = query.eq('is_published', true);
          query = query.order('sort_order', { ascending: true });
        } else if (table === 'shop_items') {
          if (brand === 'KCL' || brand === 'LUBE') {
            query = query.eq('brand', brand);
          }
          if (!isAdminScope) {
            query = query.eq('is_active', true);
          }
        }

        const { data, error } = await query;
        if (!error && Array.isArray(data)) {
          return NextResponse.json({
            items: data.map((r: any) => normalizeRow(table, r)),
            source: 'supabase_readonly_fallback',
          });
        }
      } catch (suErr) {
        console.warn(`[Content GET ${table}] Read-only Supabase fallback error:`, suErr);
      }
    }

    // 3. Offline mock fallback
    const { data } = await supabaseMock.from(table).select();
    let list = Array.isArray(data) ? data : [];
    if (table === 'shop_items' && (brand === 'KCL' || brand === 'LUBE')) {
      list = list.filter((i: any) => i.brand === brand);
    }
    return NextResponse.json({ items: list, source: 'mock_fallback' });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to load content' }, { status: 500 });
  }
}

/**
 * POST /api/content
 * Creates a record in trips, guides, or shop_items (Committee role >= 1 + CSRF).
 * Writes exclusively to D1 when bound.
 */
export async function POST(request: Request) {
  const csrf = verifyCsrfOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json({ error: csrf.error }, { status: 403 });
  }

  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized: Authentication required' }, { status: 401 });
    }
    if (user.role < 1) {
      return NextResponse.json({ error: 'Forbidden: Committee access required' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const table = typeof body.table === 'string' ? body.table.trim() : null;
    const data = body.data && typeof body.data === 'object' ? body.data : {};

    if (!isAllowedTable(table)) {
      return NextResponse.json(
        { error: 'Invalid table. Allowed: trips, guides, shop_items' },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    if (db) {
      if (table === 'trips') {
        const title = String(data.title || '').trim();
        if (!title) {
          return NextResponse.json({ error: 'Trip title is required' }, { status: 400 });
        }
        const rawType = String(data.trip_type || data.type || 'social').toLowerCase();
        const tripType = rawType.includes('winter')
          ? 'winter'
          : rawType.includes('sport')
          ? 'sport'
          : rawType.includes('trad')
          ? 'trad'
          : rawType.includes('boulder')
          ? 'bouldering'
          : rawType.includes('expedition')
          ? 'expedition'
          : 'social';
        const validStatuses = ['draft', 'open', 'waitlist', 'full', 'completed', 'cancelled'];
        const status = validStatuses.includes(String(data.status || '').toLowerCase())
          ? String(data.status).toLowerCase()
          : 'open';
        const description = String(data.description || `${title} — Official KCLMC club meet`).trim();
        const location = String(data.location || 'London / Crag Venue').trim();
        const dateStart = String(data.date_start || data.date || now.split('T')[0]).trim();
        const pricePence =
          typeof data.price_pence === 'number'
            ? Math.max(0, Math.round(data.price_pence))
            : Math.max(0, Math.round(Number(data.price || 0) * 100));

        await db
          .prepare(`
            INSERT INTO trips (
              id, title, description, trip_type, location, date_start,
              status, price_pence, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .bind(id, title, description, tripType, location, dateStart, status, pricePence, now, now)
          .run();

        const created = {
          id,
          title,
          description,
          trip_type: tripType,
          location,
          date_start: dateStart,
          status,
          price_pence: pricePence,
          created_at: now,
          updated_at: now,
        };
        return NextResponse.json({ success: true, item: created }, { status: 201 });
      }

      if (table === 'guides') {
        const title = String(data.title || '').trim();
        if (!title) {
          return NextResponse.json({ error: 'Guide title is required' }, { status: 400 });
        }
        const category = data.category === 'crag' ? 'crag' : 'indoor';
        const description = String(data.description || '').trim();
        const location = data.location ? String(data.location).trim() : null;
        const gradeRange = data.grade_range ? String(data.grade_range).trim() : null;
        const discountInfo = data.discount_info ? String(data.discount_info).trim() : null;
        const websiteUrl = data.website_url ? String(data.website_url).trim() : null;
        const tubeStation = data.tube_station ? String(data.tube_station).trim() : null;
        const mapUrl = data.map_url ? String(data.map_url).trim() : null;
        const topoUrl = data.topo_url ? String(data.topo_url).trim() : null;
        const sortOrder = Number.isFinite(Number(data.sort_order)) ? Number(data.sort_order) : 0;
        const isPublished = data.is_published !== false;

        await db
          .prepare(`
            INSERT INTO guides (
              id, title, description, category, location, grade_range, discount_info,
              website_url, tube_station, map_url, topo_url, sort_order, is_published, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .bind(
            id,
            title,
            description,
            category,
            location,
            gradeRange,
            discountInfo,
            websiteUrl,
            tubeStation,
            mapUrl,
            topoUrl,
            sortOrder,
            isPublished ? 1 : 0,
            now
          )
          .run();

        const created = {
          id,
          title,
          description,
          category,
          location,
          grade_range: gradeRange,
          discount_info: discountInfo,
          website_url: websiteUrl,
          tube_station: tubeStation,
          map_url: mapUrl,
          topo_url: topoUrl,
          sort_order: sortOrder,
          is_published: isPublished,
          created_at: now,
        };
        return NextResponse.json({ success: true, item: created }, { status: 201 });
      }

      // shop_items
      const name = String(data.name || '').trim();
      if (!name) {
        return NextResponse.json({ error: 'Item name is required' }, { status: 400 });
      }
      const brand = String(data.brand || '').toUpperCase() === 'LUBE' ? 'LUBE' : 'KCL';
      const pricePence =
        typeof data.price_pence === 'number'
          ? Math.max(0, Math.round(data.price_pence))
          : Math.max(0, Math.round(Number(data.price ?? 20) * 100));
      const garmentTypes = String(data.garment_types || 'Apparel').trim();
      const currentMoq = Number.isFinite(Number(data.current_moq ?? data.currentMoq))
        ? Math.max(0, Math.round(Number(data.current_moq ?? data.currentMoq)))
        : 0;
      const targetMoq = Number.isFinite(Number(data.target_moq ?? data.targetMoq))
        ? Math.max(1, Math.round(Number(data.target_moq ?? data.targetMoq)))
        : 30;
      const isActive = data.is_active !== false;

      await db
        .prepare(`
          INSERT INTO shop_items (
            id, name, brand, price_pence, garment_types, current_moq, target_moq, is_active, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .bind(id, name, brand, pricePence, garmentTypes, currentMoq, targetMoq, isActive ? 1 : 0, now)
        .run();

      const created = {
        id,
        name,
        brand,
        price_pence: pricePence,
        garment_types: garmentTypes,
        current_moq: currentMoq,
        target_moq: targetMoq,
        is_active: isActive,
        created_at: now,
      };
      return NextResponse.json({ success: true, item: created }, { status: 201 });
    }

    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'Content service is temporarily unavailable (D1 unbound).' },
        { status: 503 }
      );
    }

    const { data: inserted } = await supabaseMock.from(table).insert(data);
    return NextResponse.json({ success: true, item: inserted?.[0] || { id, ...data } }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to create content' }, { status: 500 });
  }
}

/**
 * DELETE /api/content?table=trips|guides|shop_items&id=...
 * Deletes a record (Committee role >= 1 + CSRF). Writes exclusively to D1 when bound.
 */
export async function DELETE(request: Request) {
  const csrf = verifyCsrfOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json({ error: csrf.error }, { status: 403 });
  }

  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized: Authentication required' }, { status: 401 });
    }
    if (user.role < 1) {
      return NextResponse.json({ error: 'Forbidden: Committee access required' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    let table = searchParams.get('table');
    let id = searchParams.get('id');

    if (!table || !id) {
      const body = await request.json().catch(() => ({}));
      table = table || (typeof body.table === 'string' ? body.table : null);
      id = id || (typeof body.id === 'string' ? body.id : null);
    }

    if (!isAllowedTable(table)) {
      return NextResponse.json(
        { error: 'Invalid table. Allowed: trips, guides, shop_items' },
        { status: 400 }
      );
    }
    if (!id || !id.trim()) {
      return NextResponse.json({ error: 'Item id is required' }, { status: 400 });
    }

    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    if (db) {
      // Table name strictly validated against ALLOWED_TABLES whitelist above
      await db.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id.trim()).run();
      return NextResponse.json({ success: true });
    }

    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'Content service is temporarily unavailable (D1 unbound).' },
        { status: 503 }
      );
    }

    await supabaseMock.from(table).delete().eq('id', id.trim());
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to delete content' }, { status: 500 });
  }
}
