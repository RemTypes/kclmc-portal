import { NextResponse } from 'next/server';
import { createAdminClient, createReadOnlyFallbackClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { supabaseMock } from '@/lib/supabase';
import { PortalLink, sanitizeLinkUrl, resolveLinkId } from '@/lib/links';
import { verifyCsrfOrigin } from '@/lib/security/request-guards';
import { getD1Database } from '@/lib/db/d1';

function normalizeD1Link(row: any): PortalLink {
  return {
    id: row.id,
    title: row.title,
    url: row.url,
    subtitle: row.subtitle ?? null,
    icon: row.icon || '🔗',
    sort_order: Number(row.sort_order ?? 0),
    is_active: Boolean(row.is_active),
    is_highlighted: Boolean(row.is_highlighted),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * GET /api/links
 * Retrieves bio links from D1 portal_links first, falling back to read-only Supabase SELECT
 * only when D1 throws or returns empty (and Supabase is configured), then mock store.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const isAdminScope = searchParams.get('scope') === 'admin' || searchParams.get('all') === 'true';

    let isCommittee = false;
    try {
      const user = await getAuthenticatedUser(request);
      if (user && user.role >= 1) {
        isCommittee = true;
      }
    } catch {
      // Fall through as public visitor
    }

    if (isAdminScope && !isCommittee) {
      return NextResponse.json(
        { error: 'Forbidden: Committee access required to view inactive links' },
        { status: 403 }
      );
    }

    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    // 1. Primary: Cloudflare D1
    if (db) {
      try {
        const query = isAdminScope
          ? 'SELECT * FROM portal_links ORDER BY sort_order ASC, created_at ASC'
          : 'SELECT * FROM portal_links WHERE is_active = 1 ORDER BY sort_order ASC, created_at ASC';
        const { results } = await db.prepare(query).all();
        const links = Array.isArray(results) ? results.map(normalizeD1Link) : [];
        if (links.length > 0 || !isSupabaseConfigured()) {
          return NextResponse.json({ links });
        }
      } catch (d1Err) {
        console.warn('[Links GET] D1 read error, checking read-only fallback:', d1Err);
      }
    }

    // 2. Read-only Supabase fallback (SELECT only)
    if (isSupabaseConfigured()) {
      const roClient = db ? createReadOnlyFallbackClient() : createAdminClient();
      let query = roClient
        .from('portal_links')
        .select('*')
        .order('sort_order', { ascending: true });

      if (!isAdminScope) {
        query = query.eq('is_active', true);
      }

      const { data, error } = await query;
      if (error) throw error;
      return NextResponse.json({ links: data || [] });
    }

    // 3. Offline mock fallback
    const { data } = await supabaseMock.from('portal_links').select<PortalLink>();
    const list = data || [];
    const filtered = isAdminScope ? list : list.filter(l => l.is_active);
    return NextResponse.json({ links: filtered });
  } catch (err: any) {
    return NextResponse.json(
      { links: [], error: err.message },
      { status: 500 }
    );
  }
}

/**
 * POST /api/links
 * Creates a new bio link card (Role >= 1). Writes exclusively to D1 when bound.
 */
export async function POST(request: Request) {
  const csrf = verifyCsrfOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json({ error: csrf.error }, { status: 403 });
  }

  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json(
        { error: 'Unauthorized: Authentication required' },
        { status: 401 }
      );
    }
    if (user.role < 1) {
      return NextResponse.json(
        { error: 'Forbidden: Committee access required to manage links' },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const title = (body.title || '').trim();
    const rawUrl = (body.url || '').trim();

    if (!title || !rawUrl) {
      return NextResponse.json(
        { error: 'Link title and URL are required' },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const newLink = {
      id: typeof body.id === 'string' && body.id.trim() ? body.id.trim() : crypto.randomUUID(),
      title,
      url: sanitizeLinkUrl(rawUrl),
      subtitle: (body.subtitle || '').trim() || null,
      icon: (body.icon || '').trim() || '🔗',
      sort_order: Number.isInteger(body.sort_order) ? body.sort_order : 10,
      is_active: body.is_active !== false,
      is_highlighted: Boolean(body.is_highlighted),
      created_at: now,
      updated_at: now,
    };

    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    if (db) {
      await db
        .prepare(`
          INSERT INTO portal_links (id, title, url, subtitle, icon, sort_order, is_active, is_highlighted, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .bind(
          newLink.id,
          newLink.title,
          newLink.url,
          newLink.subtitle,
          newLink.icon,
          newLink.sort_order,
          newLink.is_active ? 1 : 0,
          newLink.is_highlighted ? 1 : 0,
          newLink.created_at,
          newLink.updated_at
        )
        .run();

      return NextResponse.json({ link: newLink, success: true }, { status: 201 });
    }

    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'Database unavailable: D1 is not bound in production.' },
        { status: 503 }
      );
    }

    if (isSupabaseConfigured()) {
      const { id: _ignoreId, created_at: _c, updated_at: _u, ...supabasePayload } = newLink;
      const client = createAdminClient();
      const { data, error } = await client
        .from('portal_links')
        .insert(supabasePayload)
        .select()
        .single();

      if (error) throw error;
      return NextResponse.json({ link: data, success: true }, { status: 201 });
    }

    const { data } = await supabaseMock.from('portal_links').insert(newLink);
    return NextResponse.json({ link: data?.[0] || newLink, success: true }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to create link' },
      { status: 500 }
    );
  }
}

/**
 * PATCH /api/links
 * Updates an existing link (Role >= 1). Writes exclusively to D1 when bound.
 */
export async function PATCH(request: Request) {
  const csrf = verifyCsrfOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json({ error: csrf.error }, { status: 403 });
  }

  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json(
        { error: 'Unauthorized: Authentication required' },
        { status: 401 }
      );
    }
    if (user.role < 1) {
      return NextResponse.json(
        { error: 'Forbidden: Committee access required to update links' },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const rawId = body.id;
    if (!rawId) {
      return NextResponse.json({ error: 'Link id is required' }, { status: 400 });
    }
    const id = resolveLinkId(String(rawId));

    const updates: Partial<PortalLink> = {};
    if (body.title !== undefined) updates.title = body.title.trim();
    if (body.url !== undefined) updates.url = sanitizeLinkUrl(body.url);
    if (body.subtitle !== undefined) updates.subtitle = body.subtitle ? body.subtitle.trim() : null;
    if (body.icon !== undefined) updates.icon = body.icon.trim() || '🔗';
    if (body.sort_order !== undefined) updates.sort_order = Number(body.sort_order);
    if (body.is_active !== undefined) updates.is_active = Boolean(body.is_active);
    if (body.is_highlighted !== undefined) updates.is_highlighted = Boolean(body.is_highlighted);
    updates.updated_at = new Date().toISOString();

    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    if (db) {
      const setClauses: string[] = [];
      const values: any[] = [];
      if (updates.title !== undefined) {
        setClauses.push('title = ?');
        values.push(updates.title);
      }
      if (updates.url !== undefined) {
        setClauses.push('url = ?');
        values.push(updates.url);
      }
      if (updates.subtitle !== undefined) {
        setClauses.push('subtitle = ?');
        values.push(updates.subtitle);
      }
      if (updates.icon !== undefined) {
        setClauses.push('icon = ?');
        values.push(updates.icon);
      }
      if (updates.sort_order !== undefined) {
        setClauses.push('sort_order = ?');
        values.push(updates.sort_order);
      }
      if (updates.is_active !== undefined) {
        setClauses.push('is_active = ?');
        values.push(updates.is_active ? 1 : 0);
      }
      if (updates.is_highlighted !== undefined) {
        setClauses.push('is_highlighted = ?');
        values.push(updates.is_highlighted ? 1 : 0);
      }
      setClauses.push('updated_at = ?');
      values.push(updates.updated_at);
      values.push(id);

      await db
        .prepare(`UPDATE portal_links SET ${setClauses.join(', ')} WHERE id = ?`)
        .bind(...values)
        .run();

      const updated = await db
        .prepare('SELECT * FROM portal_links WHERE id = ?')
        .bind(id)
        .first();

      if (!updated) {
        return NextResponse.json({ error: 'Link not found' }, { status: 404 });
      }
      return NextResponse.json({ link: normalizeD1Link(updated), success: true });
    }

    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'Database unavailable: D1 is not bound in production.' },
        { status: 503 }
      );
    }

    if (isSupabaseConfigured()) {
      const client = createAdminClient();
      const { data, error } = await client
        .from('portal_links')
        .update(updates)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return NextResponse.json({ link: data, success: true });
    }

    const { data } = await supabaseMock.from('portal_links').update(updates).eq('id', id);
    return NextResponse.json({ link: data?.[0], success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to update link' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/links
 * Removes a link (Role >= 1). Writes exclusively to D1 when bound.
 */
export async function DELETE(request: Request) {
  const csrf = verifyCsrfOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json({ error: csrf.error }, { status: 403 });
  }

  try {
    const user = await getAuthenticatedUser(request);
    if (!user) {
      return NextResponse.json(
        { error: 'Unauthorized: Authentication required' },
        { status: 401 }
      );
    }
    if (user.role < 1) {
      return NextResponse.json(
        { error: 'Forbidden: Committee access required to delete links' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    let rawId = searchParams.get('id');
    if (!rawId) {
      const body = await request.json().catch(() => ({}));
      rawId = body.id;
    }

    if (!rawId) {
      return NextResponse.json({ error: 'Link id is required' }, { status: 400 });
    }
    const id = resolveLinkId(String(rawId));

    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    if (db) {
      await db.prepare('DELETE FROM portal_links WHERE id = ?').bind(id).run();
      return NextResponse.json({ success: true });
    }

    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'Database unavailable: D1 is not bound in production.' },
        { status: 503 }
      );
    }

    if (isSupabaseConfigured()) {
      const client = createAdminClient();
      const { error } = await client
        .from('portal_links')
        .delete()
        .eq('id', id);

      if (error) throw error;
      return NextResponse.json({ success: true });
    }

    await supabaseMock.from('portal_links').delete().eq('id', id);
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || 'Failed to delete link' },
      { status: 500 }
    );
  }
}
