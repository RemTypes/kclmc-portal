import { NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { checkRateLimit, recordFailedAttempt, recordSuccessfulAttempt } from '@/lib/security/rate-limiter';
import { validatePasswordStrength } from '@/lib/security/password-validator';
import { applySessionCookies, setSessionCookies, clearSessionCookies } from '@/lib/security/cookies';
import { autoBumpUserPasswordInD1 } from '@/lib/security/password-hasher';
import { getCloudflareEnv, getD1Database } from '@/lib/db/d1';
import { createBetterAuth } from '@/lib/auth/better-auth';
import { getUserRole } from '@/lib/auth';
import { requiresMandatory2FA } from '@/lib/security/two-factor';

function getClientIp(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  const realIp = request.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  return '127.0.0.1';
}

export async function POST(request: Request) {
  const ip = getClientIp(request);

  try {
    const body = await request.json().catch(() => ({}));
    const { password, token } = body;

    // 1. Rate limiting on password reset
    const rateCheck = checkRateLimit(ip);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: rateCheck.reason || 'Too many attempts. Please try again later.' },
        { status: 429 }
      );
    }

    // 2. Strict password strength validation
    const pwdValidation = validatePasswordStrength(password);
    if (!pwdValidation.isValid) {
      recordFailedAttempt(ip, undefined, 'Password does not meet security policy');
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

    // 3. If a Better Auth reset token was provided in the request
    if (token && typeof token === 'string' && token.trim()) {
      const cleanToken = token.trim();
      const env = await getCloudflareEnv();
      const db = (await getD1Database()) || env?.DB;

      if (db) {
        try {
          const origin = new URL(request.url).origin;
          const auth = createBetterAuth({ ...env, DB: db, BETTER_AUTH_URL: origin });
          const baRes = await auth.api.resetPassword({
            body: {
              newPassword: password,
              token: cleanToken,
            },
            asResponse: true,
          });

          if (baRes.ok) {
            recordSuccessfulAttempt(ip);
            const baData = await baRes.clone().json().catch(() => ({} as any));
            let resetUserId: string | undefined = baData?.user?.id;
            let resetEmail: string = baData?.user?.email || '';
            let resetRole: number = getUserRole(resetEmail);

            // Resolve user identity & role from D1 if Better Auth response omits user payload
            if (!resetEmail || resetRole < 1) {
              try {
                const verificationRow = (await db
                  .prepare('SELECT value FROM "verification" WHERE identifier = ? LIMIT 1')
                  .bind(`reset-password:${cleanToken}`)
                  .first()) as { value?: string } | null;
                const lookupId = resetUserId || verificationRow?.value;
                if (lookupId) {
                  const uRow = (await db
                    .prepare(`
                      SELECT u.id, u.email, COALESCE(p.role, u.role, 0) AS role
                      FROM "user" u
                      LEFT JOIN profiles p ON p.id = u.id
                      WHERE u.id = ?
                      LIMIT 1
                    `)
                    .bind(lookupId)
                    .first()) as { id?: string; email?: string; role?: number } | null;
                  if (uRow) {
                    resetUserId = uRow.id || resetUserId;
                    resetEmail = uRow.email || resetEmail;
                    resetRole = Math.max(resetRole, getUserRole(resetEmail), Number(uRow.role ?? 0));
                  }
                }
              } catch {}
            }

            // Always revoke prior sessions in D1 after a password reset
            if (resetUserId) {
              await db
                .prepare('DELETE FROM "session" WHERE "userId" = ?')
                .bind(resetUserId)
                .run()
                .catch(() => {});
            }

            const enforce2FA = (env?.ENFORCE_MANDATORY_2FA ?? process.env.ENFORCE_MANDATORY_2FA) !== 'false';
            const mustRequire2FALogin = enforce2FA && requiresMandatory2FA(resetEmail, resetRole);

            if (mustRequire2FALogin || (!resetUserId && !resetEmail)) {
              const response = NextResponse.json({
                success: true,
                requiresLogin: true,
                destination: '/login',
                message: 'Your password has been updated. Please sign in and complete 2FA verification.',
              });
              clearSessionCookies(response);
              return response;
            }

            const rawCookies = typeof (baRes.headers as any).getSetCookie === 'function'
              ? (baRes.headers as any).getSetCookie()
              : [baRes.headers.get('set-cookie')].filter(Boolean);
            const parsedCookies: { name: string; value: string }[] = [];
            for (const headerStr of rawCookies) {
              if (!headerStr) continue;
              const [nv] = headerStr.split(';');
              const eqIdx = nv.indexOf('=');
              if (eqIdx !== -1) {
                parsedCookies.push({
                  name: nv.slice(0, eqIdx).trim(),
                  value: nv.slice(eqIdx + 1).trim(),
                });
              }
            }
            const response = NextResponse.json({
              success: true,
              message: 'Your password has been reset successfully. You are now logged in.',
            });
            if (parsedCookies.length > 0) {
              applySessionCookies(response, parsedCookies);
            }
            return response;
          } else {
            const errData = await baRes.json().catch(() => ({}));
            const errMsg = errData.message || 'The password reset link is invalid or has expired.';
            recordFailedAttempt(ip, undefined, errMsg);
            return NextResponse.json({ error: errMsg }, { status: 400 });
          }
        } catch (baErr: any) {
          console.warn('[RESET PASSWORD] Better Auth reset failed:', baErr);
        }
      }
    }

    // 4. Fallback: Update password via Supabase server client (supports cookie session and Bearer token)
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://bsvnyibipcwrcyzqilge.supabase.co';
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_IZmrUzhCzPpLG5ZuWVxY_A_QxQJl5Hg';

    let cookiesToSet: any[] = [];
    const authHeader = request.headers.get('authorization') || '';
    const bearerToken = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : (typeof body.accessToken === 'string' && body.accessToken.trim() ? body.accessToken.trim() : null);

    let data: any = null;
    let error: any = null;

    if (bearerToken) {
      const tokenClient = createServerClient(supabaseUrl, supabaseKey, {
        cookies: {
          getAll: () => [],
          setAll: (toSet) => { cookiesToSet = toSet; },
        },
        global: {
          headers: {
            Authorization: `Bearer ${bearerToken}`,
          },
        },
      });
      const res = await tokenClient.auth.updateUser({ password });
      data = res.data;
      error = res.error;
    } else {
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
      const res = await serverSupabase.auth.updateUser({ password });
      data = res.data;
      error = res.error;
    }

    if (error) {
      recordFailedAttempt(ip, undefined, error.message);
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    recordSuccessfulAttempt(ip);

    // Auto-bump the newly set password into Cloudflare D1
    const fallbackEmail = data?.user?.email || '';
    const fallbackRole = Math.max(getUserRole(fallbackEmail), Number(data?.user?.app_metadata?.role ?? 0));
    if (data?.user?.id && fallbackEmail) {
      try {
        await autoBumpUserPasswordInD1(data.user.id, fallbackEmail, password, fallbackRole, true);
      } catch (bumpErr) {
        console.warn('[RESET PASSWORD] D1 auto-bump notice:', bumpErr);
      }
    }

    const enforce2FA = process.env.ENFORCE_MANDATORY_2FA !== 'false';
    if (enforce2FA && requiresMandatory2FA(fallbackEmail, fallbackRole)) {
      const env = await getCloudflareEnv();
      const db = (await getD1Database()) || env?.DB;
      if (db && data?.user?.id) {
        await db.prepare('DELETE FROM "session" WHERE "userId" = ?').bind(data.user.id).run().catch(() => {});
      }
      const response = NextResponse.json({
        success: true,
        requiresLogin: true,
        destination: '/login',
        message: 'Password updated successfully. Please sign in and verify 2FA.',
      });
      clearSessionCookies(response);
      return response;
    }

    const response = NextResponse.json({
      success: true,
      message: 'Password updated successfully.',
    });

    if (cookiesToSet.length > 0) {
      applySessionCookies(response, cookiesToSet);
    } else if (data?.session) {
      setSessionCookies(response, data.session);
    }

    return response;
  } catch (err: any) {
    console.error('Password reset handler error:', err);
    return NextResponse.json(
      { error: 'An unexpected error occurred. Please try again later.' },
      { status: 500 }
    );
  }
}
