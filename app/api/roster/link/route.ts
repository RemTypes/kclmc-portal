import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { memberRoster } from '@/lib/roster/service';
import { verifyCsrfOrigin, getClientIp } from '@/lib/security/request-guards';
import { consumeRequestQuota } from '@/lib/security/rate-limiter';
import { getD1Database } from '@/lib/db/d1';

export const dynamic = 'force-dynamic';

/**
 * POST /api/roster/link
 * Links a student ID to an authenticated Climber account, validating against KCLSU purchases.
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
        { error: 'Authentication required. Please sign in to link your membership.' },
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const ip = getClientIp(request);
    let db: any = null;
    try {
      db = await getD1Database();
    } catch {}

    const quota = await consumeRequestQuota(`link:${user.id}:${ip}`, 10, 15 * 60 * 1000, db);
    if (!quota.allowed) {
      return NextResponse.json(
        { error: 'Too many linking attempts. Please try again later.' },
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': String(quota.retryAfterSeconds),
          },
        }
      );
    }

    const body = await request.json().catch(() => ({}));
    const rawStudentId = typeof body?.studentId === 'string' ? body.studentId : '';

    const outcome = await memberRoster.linkStudentId(user.id, rawStudentId);

    if (!outcome.success) {
      return NextResponse.json(
        { error: outcome.error },
        { status: outcome.statusCode, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return NextResponse.json(
      {
        success: true,
        member: outcome.member,
        message: outcome.message,
      },
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }
    );
  } catch (err: any) {
    console.error('Error linking student ID:', err);
    return NextResponse.json(
      { error: err?.message || 'Internal server error while linking student ID.' },
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
