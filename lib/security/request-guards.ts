/**
 * Centralized Request Security Guards
 *
 * Provides authoritative client IP resolution (Cloudflare Workers safe)
 * and CSRF Origin / Fetch-Metadata validation for mutating endpoints.
 */

import { getSiteUrl } from '@/config/club.config';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Extracts the authoritative client IP address from a Request.
 * Precedence:
 * 1. cf-connecting-ip (set by Cloudflare edge; cannot be spoofed by clients behind Cloudflare)
 * 2. x-forwarded-for (first comma-separated entry)
 * 3. x-real-ip
 * 4. '127.0.0.1' fallback
 */
export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp && cfIp.trim()) return cfIp.trim();

  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }

  const realIp = request.headers.get('x-real-ip');
  if (realIp && realIp.trim()) return realIp.trim();

  return '127.0.0.1';
}

function tryParseOrigin(candidate?: string | null): string | null {
  if (!candidate || typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

/**
 * Validates Fetch Metadata (`Sec-Fetch-Site`) and `Origin` header on mutating HTTP methods.
 * - Rejects `Sec-Fetch-Site: cross-site`.
 * - If `Origin` is present, requires it to match the request origin, the configured site URL,
 *   or `BETTER_AUTH_URL` (from `env` or `process.env`).
 * - If `Origin` is absent (e.g. non-browser API calls or unit tests), allows unless
 *   `Sec-Fetch-Site` is explicitly `cross-site`.
 */
export function verifyCsrfOrigin(
  request: Request,
  env?: Record<string, any>
): { ok: boolean; error?: string } {
  const method = (request.method || 'GET').toUpperCase();
  if (!MUTATING_METHODS.has(method)) {
    return { ok: true };
  }

  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    return {
      ok: false,
      error: 'Forbidden: Cross-site request blocked by CSRF protection',
    };
  }

  const rawOrigin = request.headers.get('origin');
  if (rawOrigin !== null && rawOrigin.trim() !== '') {
    const requestOrigin = tryParseOrigin(rawOrigin);
    if (!requestOrigin) {
      return {
        ok: false,
        error: 'Forbidden: Invalid Origin header',
      };
    }

    const allowedOrigins = new Set<string>();
    const canonicalOrigin = tryParseOrigin(getSiteUrl(env));
    if (canonicalOrigin) allowedOrigins.add(canonicalOrigin);
    const ownOrigin = tryParseOrigin(request.url);
    if (ownOrigin) allowedOrigins.add(ownOrigin);

    const envAuthOrigin = tryParseOrigin(env?.BETTER_AUTH_URL);
    if (envAuthOrigin) allowedOrigins.add(envAuthOrigin);

    const processAuthOrigin = tryParseOrigin(process.env.BETTER_AUTH_URL);
    if (processAuthOrigin) allowedOrigins.add(processAuthOrigin);

    if (!allowedOrigins.has(requestOrigin)) {
      return {
        ok: false,
        error: 'Forbidden: Cross-origin request blocked by CSRF protection',
      };
    }
  }

  return { ok: true };
}
