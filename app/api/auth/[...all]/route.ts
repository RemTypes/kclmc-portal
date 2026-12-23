import { getCloudflareEnv, getD1Database } from "@/lib/db/d1";
import { createBetterAuth } from "@/lib/auth/better-auth";
import { checkRateLimit, consumeRequestQuota } from "@/lib/security/rate-limiter";
import { getClientIp } from "@/lib/security/request-guards";
import { getUserRole } from "@/lib/auth";

export const dynamic = 'force-dynamic';

async function handler(request: Request) {
  const url = new URL(request.url);
  const ip = getClientIp(request);

  let normalizedPath = '';
  try {
    normalizedPath = decodeURIComponent(url.pathname).replace(/\/+/g, '/').replace(/\/$/, '');
  } catch {
    return new Response(
      JSON.stringify({ error: "Malformed request path." }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  }

  const env = await getCloudflareEnv();
  const db = (await getD1Database()) || env?.DB;

  if (request.method === "POST") {
    const rate = checkRateLimit(ip);
    if (!rate.allowed) {
      return new Response(
        JSON.stringify({ error: "Too many requests. Please try again later." }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(rate.retryAfterSeconds || 900),
          },
        }
      );
    }

    const quota = await consumeRequestQuota(`ba:${ip}`, 15, 15 * 60 * 1000, db);
    if (!quota.allowed) {
      return new Response(
        JSON.stringify({ error: "Too many authentication requests. Please try again later." }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(quota.retryAfterSeconds),
          },
        }
      );
    }

    // Block direct password sign-in, sign-up, and password reset/change bypasses
    if (normalizedPath.endsWith("/sign-in/email")) {
      return new Response(
        JSON.stringify({ error: "Direct sign-in disabled. Use /api/auth/login for 2FA enforcement." }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
    }

    if (normalizedPath.endsWith("/sign-up/email")) {
      return new Response(
        JSON.stringify({ error: "Direct sign-up disabled. Use /api/auth/signup for password policy enforcement." }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
    }

    if (normalizedPath.endsWith("/reset-password") || normalizedPath.endsWith("/change-password")) {
      return new Response(
        JSON.stringify({ error: "Direct password modification disabled. Use /api/auth/reset-password for policy enforcement." }),
        { status: 403, headers: { "Content-Type": "application/json" } }
      );
    }

    // Block magic link 2FA bypass for committee accounts (static list + database profiles)
    if (normalizedPath.endsWith("/sign-in/magic-link")) {
      let email = '';
      try {
        const cloned = request.clone();
        const contentType = (cloned.headers.get("content-type") || "").toLowerCase();
        if (contentType.includes("application/x-www-form-urlencoded")) {
          const text = await cloned.text();
          const params = new URLSearchParams(text);
          email = String(params.get("email") || "").trim().toLowerCase();
        } else {
          const body = await cloned.json();
          if (body && typeof body === "object") {
            email = String((body as any).email || "").trim().toLowerCase();
          }
        }
      } catch {
        return new Response(
          JSON.stringify({ error: "Unable to parse magic-link request body." }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        );
      }

      if (!email) {
        return new Response(
          JSON.stringify({ error: "Email address is required for magic-link sign-in." }),
          { status: 400, headers: { "Content-Type": "application/json" } }
        );
      }

      let isCommittee = getUserRole(email) >= 1;

      if (!isCommittee && db) {
        try {
          const row = (await db
            .prepare(`
              SELECT COALESCE(p.role, u.role, 0) AS role
              FROM users u
              LEFT JOIN profiles p ON p.id = u.id
              WHERE LOWER(u.email) = LOWER(?)
              UNION ALL
              SELECT COALESCE(p.role, ba.role, 0) AS role
              FROM "user" ba
              LEFT JOIN profiles p ON p.id = ba.id
              WHERE LOWER(ba.email) = LOWER(?)
              LIMIT 1
            `)
            .bind(email, email)
            .first()) as { role: number } | null;
          if (row && Number(row.role) >= 1) {
            isCommittee = true;
          }
        } catch {}
      }

      if (isCommittee) {
        return new Response(
          JSON.stringify({ error: "Magic link sign-in is disabled for Committee members. Please sign in with password and mandatory 2FA at /login." }),
          { status: 403, headers: { "Content-Type": "application/json" } }
        );
      }
    }
  }

  if (!db) {
    return new Response(
      JSON.stringify({ error: "Database connection unavailable" }),
      {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }
    );
  }

  try {
    const origin = new URL(request.url).origin;
    const auth = createBetterAuth({ ...env, DB: db, BETTER_AUTH_URL: origin });
    return await auth.handler(request);
  } catch (authErr: any) {
    console.error("[BetterAuth] Handler unhandled exception:", authErr);
    return new Response(
      JSON.stringify({
        error: "Authentication service temporarily unavailable",
      }),
      {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }
    );
  }
}

export const GET = handler;
export const POST = handler;
