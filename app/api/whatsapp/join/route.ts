import { NextResponse } from 'next/server';
import { createClient, createAdminClient, isSupabaseConfigured } from '@/lib/supabase/server';
import { checkSafetyProfileCompleteness } from '@/lib/safety';
import { findMemberByCardNumber } from '@/lib/roster';
import { getAuthenticatedUser } from '@/lib/auth/server';
import { memberRoster } from '@/lib/roster/service';

export const dynamic = 'force-dynamic';

/**
 * Protected WhatsApp Community Gateway Route
 *
 * Prevents public invite link leakage by keeping the destination URL strictly on the server.
 * Only authenticated members who satisfy the following conditions are redirected to WhatsApp:
 * 1. Logged into an active account
 * 2. Student ID verified against official KCLSU purchase roster
 * 3. Mobile phone number & emergency contact registered (Safety Gate passed)
 *
 * If a link is copied and sent to an unpaid friend or non-member, they are blocked with
 * a 307 redirect to /login or /membership, ensuring the WhatsApp invite link is never disclosed.
 */
export async function GET(request: Request) {
  try {
    const requestUrl = new URL(request.url);
    const hostUrl = `${requestUrl.protocol}//${requestUrl.host}`;

    const user = await getAuthenticatedUser(request);

    // 1. Authentication Check
    if (!user) {
      return NextResponse.redirect(`${hostUrl}/login?next=/membership`, {
        status: 307,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    // 2. Profile & Safety Gate Check
    const { getD1Database } = await import('@/lib/db/d1');
    const d1 = await getD1Database();
    let profile: any = null;
    if (d1) {
      try {
        profile = await d1.prepare('SELECT * FROM profiles WHERE id = ?').bind(user.id).first();
      } catch {}
    }
    if (!profile && isSupabaseConfigured()) {
      try {
        const supabase = await createClient();
        const res = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
        profile = res.data;
      } catch {}
    }

    const safetyCheck = checkSafetyProfileCompleteness(profile);
    if (!safetyCheck.isComplete) {
      return NextResponse.redirect(`${hostUrl}/membership?error=safety_required`, {
        status: 307,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    // 3. Student ID & KCLSU Roster Verification Check
    const activeStudentId = profile?.student_id;
    if (!activeStudentId) {
      return NextResponse.redirect(`${hostUrl}/membership?error=unlinked_student_id`, {
        status: 307,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    const passState = await memberRoster.resolveMemberPass(user as any);
    if (!passState.membership || !passState.suRecord || passState.suRecord.suStatus === 'revoked') {
      return NextResponse.redirect(`${hostUrl}/membership?error=not_on_roster`, {
        status: 307,
        headers: { 'Cache-Control': 'no-store' },
      });
    }

    // 4. Success: Redirect to secret WhatsApp Community URL (kept strictly in Worker secrets / env)
    const { getCloudflareEnv } = await import('@/lib/db/d1');
    const cfEnv = await getCloudflareEnv();
    const destinationUrl = cfEnv?.WHATSAPP_COMMUNITY_INVITE_URL || process.env.WHATSAPP_COMMUNITY_INVITE_URL;

    if (!destinationUrl || destinationUrl.includes('YOUR_COMMUNITY_INVITE_SECRET')) {
      return NextResponse.redirect(`${hostUrl}/membership?error=whatsapp_unavailable`, {
        status: 307,
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
          'Pragma': 'no-cache',
          'Expires': '0',
        },
      });
    }

    return NextResponse.redirect(destinationUrl, {
      status: 307,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
        'Pragma': 'no-cache',
        'Expires': '0',
      },
    });
  } catch (err: any) {
    console.error('API /api/whatsapp/join error:', err);
    return NextResponse.json({ error: 'Failed to access WhatsApp gateway' }, { status: 500 });
  }
}
