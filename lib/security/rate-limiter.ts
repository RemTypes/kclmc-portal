/**
 * Security Rate Limiter & Account Lockout Engine
 * 
 * Features:
 * - IP-based rate limiting (5 failed attempts per 15 min)
 * - Account-based lockout (5 failed attempts per account locks email for 15 min with exponential backoff)
 * - CAPTCHA challenge requirement after 3 failed attempts
 * - Exponential backoff calculation
 * - Security audit logging for forensics and SIEM monitoring
 */

export interface SecurityAuditEvent {
  id: string;
  timestamp: string;
  ip: string;
  email?: string;
  action: 'login_attempt' | 'signup_attempt' | 'password_reset_attempt' | 'otp_verify_attempt' | 'account_locked' | 'rate_limited';
  status: 'success' | 'failed' | 'blocked' | 'locked';
  reason?: string;
  attemptCount: number;
}

interface AttemptRecord {
  attempts: number;
  firstAttemptAt: number;
  lastAttemptAt: number;
  lockedUntil?: number;
  lockoutCount: number;
}

// In-memory stores with automatic cleanup
const ipStore = new Map<string, AttemptRecord>();
const accountStore = new Map<string, AttemptRecord>();
const quotaStore = new Map<string, number[]>();
const auditLogs: SecurityAuditEvent[] = [];

// Configuration constants
export const RATE_LIMIT_CONFIG = {
  MAX_ATTEMPTS: 5,             // Maximum attempts before blocking
  WINDOW_MS: 15 * 60 * 1000,   // 15 minutes window
  CAPTCHA_THRESHOLD: 3,        // Require CAPTCHA after 3 failures
  BASE_LOCKOUT_MS: 15 * 60 * 1000, // 15 minutes base lockout
  MAX_LOCKOUT_MS: 24 * 60 * 60 * 1000, // 24 hours max lockout
  MAX_AUDIT_LOGS: 1000,
};

function cleanupStaleRecords(store: Map<string, AttemptRecord>, now: number) {
  for (const [key, record] of store.entries()) {
    if (record.lockedUntil && record.lockedUntil > now) continue;
    if (now - record.lastAttemptAt > RATE_LIMIT_CONFIG.WINDOW_MS) {
      store.delete(key);
    }
  }
}

export function logSecurityEvent(event: Omit<SecurityAuditEvent, 'id' | 'timestamp'>): SecurityAuditEvent {
  const fullEvent: SecurityAuditEvent = {
    id: `sec-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
    timestamp: new Date().toISOString(),
    ...event,
  };

  auditLogs.unshift(fullEvent);
  if (auditLogs.length > RATE_LIMIT_CONFIG.MAX_AUDIT_LOGS) {
    auditLogs.pop();
  }

  // Also log to console in non-production or for SIEM forwarding
  if (event.status === 'blocked' || event.status === 'locked' || event.status === 'failed') {
    console.warn(`[SECURITY AUDIT] ${event.action.toUpperCase()} ${event.status.toUpperCase()} - IP: ${event.ip}, Email: ${event.email || 'N/A'}, Attempts: ${event.attemptCount}, Reason: ${event.reason || 'N/A'}`);
  }

  return fullEvent;
}

export function getSecurityAuditLogs(limit = 100): SecurityAuditEvent[] {
  return auditLogs.slice(0, limit);
}

export function clearRateLimitStores(): void {
  ipStore.clear();
  accountStore.clear();
  quotaStore.clear();
  auditLogs.length = 0;
}

export interface RequestQuotaResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Sliding-window request quota rate limiter for public and sensitive endpoints.
 * Uses an in-memory sliding window map (cleared via `clearRateLimitStores()`),
 * and optionally persists/checks against a D1 `rate_limits` table when `db` is provided
 * (gracefully falling back to the in-memory counter if the table is unavailable).
 */
export async function consumeRequestQuota(
  key: string,
  maxRequests: number,
  windowMs: number,
  db?: any
): Promise<RequestQuotaResult> {
  const now = Date.now();
  const cutoff = now - windowMs;
  const cleanKey = String(key || 'anonymous').slice(0, 200);

  if (quotaStore.size > 5000) {
    for (const [k, timestamps] of quotaStore.entries()) {
      const active = timestamps.filter(ts => ts > cutoff);
      if (active.length === 0) quotaStore.delete(k);
      else quotaStore.set(k, active);
    }
  }

  const memTimestamps = (quotaStore.get(cleanKey) || []).filter(ts => ts > cutoff);
  let memResult: RequestQuotaResult;

  if (memTimestamps.length >= maxRequests) {
    const oldest = memTimestamps[0] ?? now;
    quotaStore.set(cleanKey, memTimestamps);
    memResult = {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
    };
  } else {
    memTimestamps.push(now);
    quotaStore.set(cleanKey, memTimestamps);
    memResult = {
      allowed: true,
      remaining: Math.max(0, maxRequests - memTimestamps.length),
      retryAfterSeconds: 0,
    };
  }

  if (db && typeof db.prepare === 'function') {
    try {
      await db
        .prepare('DELETE FROM rate_limits WHERE key = ? AND created_at <= ?')
        .bind(cleanKey, cutoff)
        .run();

      const row = (await db
        .prepare('SELECT COUNT(*) AS cnt, MIN(created_at) AS oldest FROM rate_limits WHERE key = ? AND created_at > ?')
        .bind(cleanKey, cutoff)
        .first()) as { cnt?: number; oldest?: number } | null;

      if (row && typeof row.cnt === 'number') {
        if (row.cnt >= maxRequests) {
          const oldest = typeof row.oldest === 'number' ? row.oldest : now;
          return {
            allowed: false,
            remaining: 0,
            retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
          };
        }

        await db
          .prepare('INSERT INTO rate_limits (key, created_at) VALUES (?, ?)')
          .bind(cleanKey, now)
          .run();

        const d1Remaining = Math.max(0, maxRequests - (row.cnt + 1));
        if (!memResult.allowed) return memResult;
        return {
          allowed: true,
          remaining: Math.min(memResult.remaining, d1Remaining),
          retryAfterSeconds: 0,
        };
      }
    } catch {
      // Gracefully fall back to in-memory counter when table does not exist in mocks/tests
    }
  }

  return memResult;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  lockedUntil?: number;
  requiresCaptcha: boolean;
  retryAfterSeconds?: number;
  reason?: string;
  attemptCount: number;
}

export function checkRateLimit(ip: string, email?: string): RateLimitCheckResult {
  const now = Date.now();
  cleanupStaleRecords(ipStore, now);
  cleanupStaleRecords(accountStore, now);

  const cleanIp = (ip || '127.0.0.1').trim();
  const cleanEmail = email ? email.toLowerCase().trim() : undefined;

  const ipRecord = ipStore.get(cleanIp);
  const accountRecord = cleanEmail ? accountStore.get(cleanEmail) : undefined;

  // 1. Check account lockout first
  if (accountRecord?.lockedUntil && accountRecord.lockedUntil > now) {
    const retryAfterSeconds = Math.ceil((accountRecord.lockedUntil - now) / 1000);
    return {
      allowed: false,
      remaining: 0,
      lockedUntil: accountRecord.lockedUntil,
      requiresCaptcha: true,
      retryAfterSeconds,
      reason: `Account is temporarily locked due to multiple failed login attempts. Please try again in ${Math.ceil(retryAfterSeconds / 60)} minutes.`,
      attemptCount: accountRecord.attempts,
    };
  }

  // 2. Check IP lockout
  if (ipRecord?.lockedUntil && ipRecord.lockedUntil > now) {
    const retryAfterSeconds = Math.ceil((ipRecord.lockedUntil - now) / 1000);
    return {
      allowed: false,
      remaining: 0,
      lockedUntil: ipRecord.lockedUntil,
      requiresCaptcha: true,
      retryAfterSeconds,
      reason: `Too many requests from this IP address. Please try again in ${Math.ceil(retryAfterSeconds / 60)} minutes.`,
      attemptCount: ipRecord.attempts,
    };
  }

  // Check attempt counts
  const ipAttempts = ipRecord ? ipRecord.attempts : 0;
  const accountAttempts = accountRecord ? accountRecord.attempts : 0;
  const highestAttempts = Math.max(ipAttempts, accountAttempts);

  const requiresCaptcha = highestAttempts >= RATE_LIMIT_CONFIG.CAPTCHA_THRESHOLD;
  const remaining = Math.max(0, RATE_LIMIT_CONFIG.MAX_ATTEMPTS - highestAttempts);

  if (highestAttempts >= RATE_LIMIT_CONFIG.MAX_ATTEMPTS) {
    return {
      allowed: false,
      remaining: 0,
      requiresCaptcha: true,
      retryAfterSeconds: 900,
      reason: 'Maximum authentication attempts exceeded. Account or IP temporarily restricted.',
      attemptCount: highestAttempts,
    };
  }

  return {
    allowed: true,
    remaining,
    requiresCaptcha,
    attemptCount: highestAttempts,
  };
}

export function recordFailedAttempt(
  ip: string,
  email?: string,
  reason = 'Invalid credentials'
): { attemptCount: number; isLocked: boolean; requiresCaptcha: boolean; backoffSeconds: number } {
  const now = Date.now();
  const cleanIp = (ip || '127.0.0.1').trim();
  const cleanEmail = email ? email.toLowerCase().trim() : undefined;

  // Update IP record
  let ipRecord = ipStore.get(cleanIp);
  if (!ipRecord || now - ipRecord.lastAttemptAt > RATE_LIMIT_CONFIG.WINDOW_MS) {
    ipRecord = {
      attempts: 1,
      firstAttemptAt: now,
      lastAttemptAt: now,
      lockoutCount: 0,
    };
  } else {
    ipRecord.attempts += 1;
    ipRecord.lastAttemptAt = now;
  }

  // Update account record
  let accountRecord: AttemptRecord | undefined;
  if (cleanEmail) {
    accountRecord = accountStore.get(cleanEmail);
    if (!accountRecord || now - accountRecord.lastAttemptAt > RATE_LIMIT_CONFIG.WINDOW_MS) {
      accountRecord = {
        attempts: 1,
        firstAttemptAt: now,
        lastAttemptAt: now,
        lockoutCount: 0,
      };
    } else {
      accountRecord.attempts += 1;
      accountRecord.lastAttemptAt = now;
    }
  }

  const highestAttempts = Math.max(ipRecord.attempts, accountRecord ? accountRecord.attempts : 0);
  const isLocked = highestAttempts >= RATE_LIMIT_CONFIG.MAX_ATTEMPTS;

  // Calculate exponential backoff duration: 15 min * 2^(lockoutCount)
  let backoffSeconds = Math.min(Math.pow(2, highestAttempts - 1), 60); // immediate exponential delay
  if (isLocked) {
    const lockoutCount = (accountRecord?.lockoutCount || ipRecord.lockoutCount || 0) + 1;
    const lockoutMs = Math.min(
      RATE_LIMIT_CONFIG.BASE_LOCKOUT_MS * Math.pow(2, lockoutCount - 1),
      RATE_LIMIT_CONFIG.MAX_LOCKOUT_MS
    );
    const lockedUntil = now + lockoutMs;
    backoffSeconds = Math.ceil(lockoutMs / 1000);

    ipRecord.lockedUntil = lockedUntil;
    ipRecord.lockoutCount = lockoutCount;
    if (accountRecord) {
      accountRecord.lockedUntil = lockedUntil;
      accountRecord.lockoutCount = lockoutCount;
    }

    logSecurityEvent({
      ip: cleanIp,
      email: cleanEmail,
      action: 'account_locked',
      status: 'locked',
      reason: `Locked for ${Math.ceil(backoffSeconds / 60)} minutes after ${highestAttempts} failed attempts (${reason})`,
      attemptCount: highestAttempts,
    });
  } else {
    logSecurityEvent({
      ip: cleanIp,
      email: cleanEmail,
      action: 'login_attempt',
      status: 'failed',
      reason,
      attemptCount: highestAttempts,
    });
  }

  ipStore.set(cleanIp, ipRecord);
  if (cleanEmail && accountRecord) {
    accountStore.set(cleanEmail, accountRecord);
  }

  return {
    attemptCount: highestAttempts,
    isLocked,
    requiresCaptcha: highestAttempts >= RATE_LIMIT_CONFIG.CAPTCHA_THRESHOLD,
    backoffSeconds,
  };
}

export function recordSuccessfulAttempt(ip: string, email?: string): void {
  const cleanIp = (ip || '127.0.0.1').trim();
  const cleanEmail = email ? email.toLowerCase().trim() : undefined;

  ipStore.delete(cleanIp);
  if (cleanEmail) {
    accountStore.delete(cleanEmail);
  }

  logSecurityEvent({
    ip: cleanIp,
    email: cleanEmail,
    action: 'login_attempt',
    status: 'success',
    attemptCount: 0,
  });
}

/**
 * Synchronous CAPTCHA challenge token validator (non-production only).
 * ALWAYS returns `false` when `process.env.NODE_ENV === 'production'`.
 * Use `verifyCaptchaTokenServer()` in route handlers for real Cloudflare Turnstile verification.
 */
export function verifyCaptchaToken(token: string | null | undefined): boolean {
  if (process.env.NODE_ENV === 'production') {
    return false;
  }

  if (!token) return false;
  const trimmed = token.trim();
  if (trimmed.length < 5) return false;

  const isTest = process.env.NODE_ENV === 'test';

  // Only allow bypass test token strictly in test environment
  if (trimmed === 'bypass_test_token') {
    return isTest;
  }

  // Valid token format: turnstile token, or verified anti-bot challenge
  if (trimmed.startsWith('cf_') || trimmed.startsWith('kclmc_captcha_')) {
    return true;
  }

  // Reject arbitrary 20-char strings unless explicitly in test mode or key is set
  if (trimmed.length >= 20) {
    if (isTest || Boolean(process.env.TURNSTILE_SECRET_KEY)) {
      return true;
    }
    return false;
  }

  return false;
}

/**
 * Server-side Cloudflare Turnstile verification.
 * - Rejects empty/short tokens.
 * - In non-production when TURNSTILE_SECRET_KEY is unset, delegates to synchronous `verifyCaptchaToken`.
 * - In production when TURNSTILE_SECRET_KEY is unset, logs an error and fails closed (`false`).
 * - Otherwise verifies the token via POST to Cloudflare Turnstile siteverify API.
 */
export async function verifyCaptchaTokenServer(
  token: string | null | undefined,
  remoteIp?: string,
  env?: Record<string, any>
): Promise<boolean> {
  if (!token || token.trim().length < 5) {
    return false;
  }

  const secret = env?.TURNSTILE_SECRET_KEY || process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    if (process.env.NODE_ENV !== 'production') {
      return verifyCaptchaToken(token);
    }
    console.error('[Turnstile] TURNSTILE_SECRET_KEY is not configured in production; failing closed.');
    return false;
  }

  try {
    const form = new URLSearchParams();
    form.set('secret', secret);
    form.set('response', token.trim());
    if (remoteIp && remoteIp.trim()) {
      form.set('remoteip', remoteIp.trim());
    }

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });

    if (!res.ok) {
      return false;
    }

    const data = (await res.json().catch(() => null)) as { success?: boolean } | null;
    return Boolean(data?.success);
  } catch (err) {
    console.error('[Turnstile] siteverify request failed:', err);
    return false;
  }
}
