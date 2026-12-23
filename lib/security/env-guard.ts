/**
 * KCLMC Platform - Production Environment & Secrets Guard
 * Validates that production environments do NOT run with test keys or insecure defaults.
 */

export interface EnvValidationResult {
  isValid: boolean;
  warnings: string[];
  errors: string[];
}

export function validateProductionSecrets(env?: Record<string, any>): EnvValidationResult {
  const isProd = process.env.NODE_ENV === 'production';
  const warnings: string[] = [];
  const errors: string[] = [];

  // 1. Stripe & Payment Provider Verification
  const stripeSecretKey = env?.STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY || '';
  const stripePublishableKey = env?.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || '';

  if (isProd) {
    if (stripeSecretKey.startsWith('sk_test_')) {
      errors.push('CRITICAL: STRIPE_SECRET_KEY is configured with a test key (sk_test_...) in production environment!');
    }
    if (stripePublishableKey.startsWith('pk_test_')) {
      errors.push('CRITICAL: NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is configured with a test key (pk_test_...) in production environment!');
    }
  }

  // 2. Supabase URL & Keys Verification
  const supabaseUrl = env?.NEXT_PUBLIC_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  if (isProd && supabaseUrl.includes('localhost')) {
    errors.push('CRITICAL: NEXT_PUBLIC_SUPABASE_URL points to localhost in production.');
  }

  // 3. Platform Site Canonical URL Verification (Kill localhost URLs)
  const siteUrl = env?.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || '';
  if (isProd && siteUrl.includes('localhost')) {
    errors.push('CRITICAL: NEXT_PUBLIC_SITE_URL points to localhost in production.');
  }

  // 4. Admin credentials
  const superadminEmail = env?.SUPERADMIN_EMAIL || process.env.SUPERADMIN_EMAIL || '';
  if (!superadminEmail) {
    warnings.push('NOTICE: SUPERADMIN_EMAIL is not explicitly defined; falling back to default committee whitelist.');
  }

  // 5. Better Auth Secret Verification
  const betterAuthSecret = env?.BETTER_AUTH_SECRET || process.env.BETTER_AUTH_SECRET || '';
  const leakedBetterAuthSecrets = new Set([
    'kclmc-secret-production-auth-key-2026-edge',
    '1ee648c7f7b07ffcce236264aad790a17d390b39ba5f2c9df02a7d5919925278',
    'kclmc-d1-auth-edge-seal:25583bc2-683b-49ac-a5c0-2419a66f651a',
  ]);
  if (isProd) {
    if (leakedBetterAuthSecrets.has(betterAuthSecret)) {
      errors.push('CRITICAL: BETTER_AUTH_SECRET is configured with a publicly leaked key in production!');
    } else if (!betterAuthSecret) {
      if (env !== undefined) {
        errors.push('CRITICAL: BETTER_AUTH_SECRET is missing from production runtime environment!');
      } else {
        warnings.push('NOTICE: BETTER_AUTH_SECRET is not configured in process.env; ensure it is provisioned via Cloudflare Worker secrets binding.');
      }
    }
  }

  if (isProd && errors.length > 0) {
    console.error('[ENV GUARD CRITICAL ERROR]', errors.join('; '));
  }

  return {
    isValid: errors.length === 0,
    warnings,
    errors,
  };
}
