/**
 * KCLMC Platform - Server-Side Telemetry Event Tracker
 * Strictly for Next.js Route Handlers and Server Components.
 * Writes primarily to Cloudflare D1 `telemetry_events`.
 */

import crypto from 'crypto';
import { getD1Database } from '@/lib/db/d1';
import { isSupabaseConfigured, createAdminClient } from '@/lib/supabase/server';
import type { TelemetryPayload } from './telemetry';

export async function trackServerEvent(
  eventType: string,
  payload: TelemetryPayload = {},
  sessionId?: string | null
): Promise<void> {
  const cleanType = eventType.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);

  const isUuid =
    typeof payload?.userId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.userId);

  const event = {
    id: crypto.randomUUID(),
    event_type: cleanType,
    payload,
    session_id: sessionId || null,
    user_id: isUuid ? payload.userId : null,
    created_at: new Date().toISOString(),
  };

  try {
    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    if (db) {
      await db
        .prepare(`
          INSERT INTO telemetry_events (id, event_type, payload, session_id, user_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `)
        .bind(
          event.id,
          event.event_type,
          JSON.stringify(event.payload ?? {}),
          event.session_id,
          event.user_id,
          event.created_at
        )
        .run();
      return;
    }

    if (process.env.NODE_ENV !== 'production' && isSupabaseConfigured()) {
      const admin = createAdminClient();
      await admin.from('telemetry_events').insert({
        event_type: event.event_type,
        payload: event.payload,
        session_id: event.session_id,
        user_id: event.user_id,
      });
    }
  } catch {
    // Non-blocking telemetry
    console.warn(`[TELEMETRY] Server event recording note: ${cleanType}`);
  }
}
