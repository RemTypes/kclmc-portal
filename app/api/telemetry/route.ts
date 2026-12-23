import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { createClient, createReadOnlyFallbackClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { getClientIp } from '@/lib/security/request-guards';
import { consumeRequestQuota } from '@/lib/security/rate-limiter';
import { getD1Database } from '@/lib/db/d1';

const MAX_FALLBACK_TELEMETRY = 100;
let fallbackTelemetry: any[] = [];

function pushFallbackTelemetry(event: any) {
  if (fallbackTelemetry.length >= MAX_FALLBACK_TELEMETRY) {
    fallbackTelemetry.shift();
  }
  fallbackTelemetry.push(event);
}

export async function GET(request: Request): Promise<NextResponse>;
export async function GET(): Promise<NextResponse>;
export async function GET(request?: Request): Promise<NextResponse> {
  try {
    const user = await getAuthenticatedUser(request);
    if (!user || user.role < 1) {
      return NextResponse.json({ error: 'Unauthorized: Committee access required' }, { status: 403 });
    }

    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    // 1. Primary: D1 telemetry_events
    if (db) {
      try {
        const { results } = await db
          .prepare('SELECT * FROM telemetry_events ORDER BY created_at DESC LIMIT 100')
          .all();
        if (Array.isArray(results) && (results.length > 0 || !isSupabaseConfigured())) {
          const parsed = results.map((r: any) => {
            let payload = r.payload;
            if (typeof payload === 'string') {
              try {
                payload = JSON.parse(payload);
              } catch {}
            }
            return { ...r, payload };
          });
          return NextResponse.json(parsed);
        }
      } catch (d1Err) {
        console.warn('[Telemetry GET] D1 read error, falling back:', d1Err);
      }
    }

    // 2. Read-only Supabase fallback
    if (isSupabaseConfigured()) {
      const roClient = db ? createReadOnlyFallbackClient() : await createClient();
      const { data, error } = await roClient
        .from('telemetry_events')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);

      if (!error && data) {
        return NextResponse.json(data);
      }
      return NextResponse.json(fallbackTelemetry);
    }

    return NextResponse.json(fallbackTelemetry);
  } catch {
    return NextResponse.json(fallbackTelemetry);
  }
}

export async function POST(request: Request) {
  const ip = getClientIp(request);
  let db: any = null;
  try {
    db = await getD1Database();
  } catch {}
  const quota = await consumeRequestQuota(`telemetry:${ip}`, 60, 15 * 60 * 1000, db);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: 'Too many telemetry events. Please try again later.' },
      {
        status: 429,
        headers: { 'Retry-After': String(quota.retryAfterSeconds) },
      }
    );
  }

  try {
    const rawBody = await request.text();
    if (rawBody.length > 32768) {
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
    }
    const body = JSON.parse(rawBody);

    const rawType = typeof body.type === 'string' ? body.type : typeof body.event_type === 'string' ? body.event_type : 'generic_event';
    const cleanType = rawType.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'generic_event';

    const event = {
      id: crypto.randomUUID(),
      event_type: cleanType,
      payload: body.payload !== undefined ? body.payload : body,
      session_id: typeof body.sessionId === 'string' ? body.sessionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : null,
      created_at: new Date().toISOString(),
    };

    // 1. Primary: write exclusively to D1 when bound
    if (db) {
      try {
        await db
          .prepare(`
            INSERT INTO telemetry_events (id, event_type, payload, session_id, user_id, created_at)
            VALUES (?, ?, ?, ?, NULL, ?)
          `)
          .bind(
            event.id,
            event.event_type,
            JSON.stringify(event.payload ?? {}),
            event.session_id,
            event.created_at
          )
          .run();
      } catch {
        pushFallbackTelemetry(event);
      }
      return NextResponse.json({ success: true });
    }

    // 2. Non-production fallback when D1 is unbound
    if (process.env.NODE_ENV !== 'production' && isSupabaseConfigured()) {
      const supabase = await createClient();
      const { error } = await supabase.from('telemetry_events').insert({
        event_type: event.event_type,
        payload: event.payload,
        session_id: event.session_id,
      });

      if (error) {
        pushFallbackTelemetry(event);
      }
    } else {
      pushFallbackTelemetry(event);
    }

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Invalid telemetry payload' }, { status: 400 });
  }
}
