import { NextResponse } from 'next/server';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/server';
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

    if (isSupabaseConfigured()) {
      const supabase = await createClient();
      const { data, error } = await supabase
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
      id: Math.random().toString(36).substring(7),
      event_type: cleanType,
      payload: body.payload !== undefined ? body.payload : body,
      session_id: typeof body.sessionId === 'string' ? body.sessionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) : null,
      created_at: new Date().toISOString(),
    };

    if (isSupabaseConfigured()) {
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

