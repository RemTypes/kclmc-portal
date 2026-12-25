import { NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { checkRateLimit, recordFailedAttempt, recordSuccessfulAttempt } from '@/lib/security/rate-limiter';
import { getClientIp } from '@/lib/security/request-guards';
import { validatePasswordStrength } from '@/lib/security/password-validator';
import { applySessionCookies, setSessionCookies } from '@/lib/security/cookies';
import { getUserRole, sanitizeEmail, sanitizeStudentId, sanitizeUniversity } from '@/lib/auth';
import { trackServerEvent } from '@/lib/telemetry-server';
import { memberRoster } from '@/lib/roster/service';
import { autoBumpUserPasswordInD1 } from '@/lib/security/password-hasher';
import { getCloudflareEnv, getD1Database } from '@/lib/db/d1';
import { createBetterAuth } from '@/lib/auth/better-auth';

export async function POST(request: Request) {
  const ip = getClientIp(request);

  try {
    const body = await request.json().catch(() => ({}));
    const { email, password, fullName, studentId, university } = body;

    const cleanEmail = sanitizeEmail(email);
    let cleanStudentId = sanitizeStudentId(studentId);
    if (/^\d{6,9}$/.test(cleanStudentId)) {
      cleanStudentId = `K${cleanStudentId}`;
    }
    const cleanFullName = (fullName || '').trim().slice(0, 100);
    const cleanUniversity = sanitizeUniversity(university);

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return NextResponse.json({ error: 'Please enter a valid email address' }, { status: 400 });
    }

    // 1. Rate limiting on signup
    const rateCheck = checkRateLimit(ip, cleanEmail);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: rateCheck.reason || 'Too many attempts. Please try again later.' },
        { status: 429 }
      );
    }

    // 2. Strict Server-Side Password Policy Enforcement
    const pwdValidation = validatePasswordStrength(password);
    if (!pwdValidation.isValid) {
      recordFailedAttempt(ip, cleanEmail, 'Password does not meet security policy');
      return NextResponse.json(
        {
          error: pwdValidation.errors[0] || 'Password does not meet security requirements',
          details: pwdValidation.errors,
          suggestions: pwdValidation.suggestions,
          score: pwdValidation.score,
        },
        { status: 400 }
      );
    }

    // 3. When D1 is bound, create account via Better Auth & upsert profile strictly in D1
    const origin = new URL(request.url).origin;
    const cfEnv = await getCloudflareEnv();
    const db = (await getD1Database()) || cfEnv?.DB;

    if (db) {
      const auth = createBetterAuth({ ...cfEnv, DB: db, BETTER_AUTH_URL: origin });
      const baRes = await auth.api.signUpEmail({
        body: {
          email: cleanEmail,
          password,
          name: cleanFullName || cleanEmail.split('@')[0],
        },
        asResponse: true,
      });

      if (!baRes.ok) {
        const errData = await baRes.json().catch(() => ({} as any));
        const errMsg = errData?.message || errData?.error || 'Could not create account.';
        recordFailedAttempt(ip, cleanEmail, errMsg);
        return NextResponse.json({ error: errMsg }, { status: 400 });
      }

      const baData = await baRes.json().catch(() => ({} as any));
      const newUserId: string | undefined = baData?.user?.id;
      const role = getUserRole(cleanEmail);
      const now = new Date().toISOString();

      recordSuccessfulAttempt(ip, cleanEmail);

      if (newUserId) {
        await db
          .prepare('UPDATE "user" SET role = ?, name = ? WHERE id = ?')
          .bind(role, cleanFullName || cleanEmail.split('@')[0], newUserId)
          .run()
          .catch(() => {});

        await db
          .prepare(`
            INSERT INTO profiles (
              id, full_name, student_id, university, role, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              full_name = excluded.full_name,
              student_id = COALESCE(NULLIF(excluded.student_id, ''), profiles.student_id),
              university = excluded.university,
              role = MAX(profiles.role, excluded.role),
              updated_at = excluded.updated_at
          `)
          .bind(
            newUserId,
            cleanFullName,
            cleanStudentId || null,
            cleanUniversity || "King's College London",
            role,
            now,
            now
          )
          .run()
          .catch((profileErr: any) => {
            console.warn('[Signup] D1 profile upsert warning:', profileErr);
          });

        if (cleanStudentId) {
          await memberRoster.linkStudentId(newUserId, cleanStudentId).catch(() => {});
        }
      }

      trackServerEvent('user_signup', {
        userId: newUserId,
        emailDomain: cleanEmail.split('@')[1],
        university: cleanUniversity || "King's College London",
      }).catch(() => {});

      const response = NextResponse.json({
        success: true,
        user: baData?.user ? { id: baData.user.id, email: baData.user.email } : null,
        message: 'Account created successfully.',
      });

      const rawCookies =
        typeof (baRes.headers as any).getSetCookie === 'function'
          ? (baRes.headers as any).getSetCookie()
          : [baRes.headers.get('set-cookie')].filter(Boolean);
      const parsedCookies: Array<{ name: string; value: string; options?: any }> = [];
      for (const headerStr of rawCookies) {
        if (!headerStr) continue;
        const [nv] = headerStr.split(';');
        const eqIdx = nv.indexOf('=');
        if (eqIdx !== -1) {
          const cName = nv.slice(0, eqIdx).trim();
          const rawVal = nv.slice(eqIdx + 1).trim();
          let cVal = rawVal;
          try {
            if (rawVal.includes('%')) cVal = decodeURIComponent(rawVal);
          } catch {}
          parsedCookies.push({
            name: cName,
            value: cVal,
            options: {
              path: '/',
              httpOnly: true,
              secure: process.env.NODE_ENV === 'production',
              sameSite: 'lax',
              maxAge: 60 * 60 * 24 * 7,
            },
          });
        }
      }

      if (parsedCookies.length > 0) {
        applySessionCookies(response, parsedCookies);
      }

      return response;
    }

    // 4. Production safeguard: never write new accounts to read-only Supabase fallback
    if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'Account registration service is temporarily unavailable (D1 unbound).' },
        { status: 503 }
      );
    }

    // 5. Dev/test fallback when D1 is unbound
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
    const supabaseKey =
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      '';

    if (!supabaseUrl || !supabaseKey) {
      return NextResponse.json(
        { error: 'Authentication backend is not configured.' },
        { status: 503 }
      );
    }

    let cookiesToSet: any[] = [];
    const serverSupabase = createServerClient(supabaseUrl, supabaseKey, {
      cookies: {
        getAll() {
          const cookieHeader = request.headers.get('cookie') || '';
          return cookieHeader.split(';').map(c => {
            const [name, ...rest] = c.trim().split('=');
            return { name, value: rest.join('=') };
          });
        },
        setAll(toSet) {
          cookiesToSet = toSet;
        },
      },
    });

    const { data: authData, error: authError } = await serverSupabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: {
          full_name: cleanFullName,
          student_id: cleanStudentId,
          university: cleanUniversity,
        },
        emailRedirectTo: `${origin}/auth/callback?next=/membership`,
      },
    });

    if (authError) {
      recordFailedAttempt(ip, cleanEmail, authError.message);
      return NextResponse.json({ error: authError.message }, { status: 400 });
    }

    recordSuccessfulAttempt(ip, cleanEmail);

    // Ensure profiles table row immediately receives student_id and university
    if (authData.user?.id) {
      const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (serviceRoleKey) {
        try {
          const { createClient: createAdminClient } = await import('@supabase/supabase-js');
          const adminSupabase = createAdminClient(supabaseUrl, serviceRoleKey);
          await adminSupabase.from('profiles').upsert({
            id: authData.user.id,
            full_name: cleanFullName,
            student_id: cleanStudentId || null,
            university: cleanUniversity || "King's College London",
            updated_at: new Date().toISOString(),
          }, { onConflict: 'id' });
        } catch (profileSyncErr) {
          console.warn('Direct profile sync on signup warning:', profileSyncErr);
        }
      }
      if (cleanStudentId) {
        await memberRoster.linkStudentId(authData.user.id, cleanStudentId).catch(() => {});
      }
      // JIT Password Auto-Bump to Cloudflare D1
      try {
        await autoBumpUserPasswordInD1(authData.user.id, cleanEmail, password);
      } catch (bumpErr) {
        console.warn('[Signup] JIT password auto-bump non-fatal error:', bumpErr);
      }
    }

    // Track user signup conversion event
    trackServerEvent('user_signup', {
      userId: authData.user?.id,
      emailDomain: cleanEmail.split('@')[1],
      university: cleanUniversity || "King's College London",
    }).catch(() => {});

    const response = NextResponse.json({
      success: true,
      user: authData.user ? { id: authData.user.id, email: authData.user.email } : null,
      message: 'Account created successfully.',
    });

    // If session was generated immediately, attach httpOnly cookies
    if (authData.session) {
      setSessionCookies(response, authData.session);
    }

    return response;
  } catch (err: any) {
    console.error('Signup error:', err);
    return NextResponse.json(
      { error: 'An unexpected error occurred while creating your account.' },
      { status: 500 }
    );
  }
}
