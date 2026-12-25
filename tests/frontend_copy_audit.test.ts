import { describe, it, expect } from 'vitest';
import {
  auditFileContent,
  COPY_AUDIT_RULES,
  runFrontendCopyAudit,
  findFilesToScan
} from '../scripts/check_frontend_copy';

describe('Frontend Copy & Text Audit Engine', () => {
  it('detects outdated Supabase references in JSX text and string literals', () => {
    const mockJsx = `
      export default function AdminPage() {
        return (
          <div>
            <h1>Admin Panel</h1>
            <p>All data is synced with Supabase Postgres automatically.</p>
            <span>Supabase Connected</span>
          </div>
        );
      }
    `;

    const violations = auditFileContent('/test/mock/page.tsx', mockJsx);
    const supabaseErrors = violations.filter(v => v.ruleId === 'OUTDATED_STORAGE_SUPABASE');

    expect(supabaseErrors.length).toBe(2);
    expect(supabaseErrors[0].match.toLowerCase()).toBe('supabase');
    expect(supabaseErrors[0].severity).toBe('error');
    expect(supabaseErrors[0].suggestion).toContain('Cloudflare D1');
  });

  it('ignores standard import statements for legacy code seams', () => {
    const mockCode = `
      import { createClient } from '@/lib/supabase/client';
      import { supabaseMock } from '@/lib/supabase';
      
      export const config = { runtime: 'edge' };
    `;

    const violations = auditFileContent('/test/mock/page.tsx', mockCode);
    const supabaseErrors = violations.filter(v => v.ruleId === 'OUTDATED_STORAGE_SUPABASE');

    expect(supabaseErrors.length).toBe(0);
  });

  it('detects retired Email OTP and legacy 2FA messaging while allowing active TOTP copy', () => {
    const mockLegacyJsx = `
      export default function LoginPage() {
        return (
          <div>
            <p>Email OTP code sent to your inbox.</p>
            <p>Call /api/auth/verify-otp to verify.</p>
          </div>
        );
      }
    `;

    const violations = auditFileContent('/test/mock/login.tsx', mockLegacyJsx);
    const twoFactorWarnings = violations.filter(v => v.ruleId === 'DEPRECATED_2FA_MESSAGING');

    expect(twoFactorWarnings.length).toBeGreaterThan(0);
    expect(twoFactorWarnings.some(w => w.context.includes('Email OTP code sent'))).toBe(true);

    const activeTotpJsx = `
      export default function LoginPage() {
        return (
          <div>
            <h2>Two-Factor Authentication</h2>
            <p>Enter the 6-digit code from your authenticator app.</p>
          </div>
        );
      }
    `;
    const activeViolations = auditFileContent('/test/mock/active-login.tsx', activeTotpJsx);
    expect(activeViolations.filter(v => v.ruleId === 'DEPRECATED_2FA_MESSAGING').length).toBe(0);
  });

  it('detects hardcoded localhost URLs in client components', () => {
    const mockJsx = `
      export function Banner() {
        return <a href="http://localhost:3000/api/download">Download</a>;
      }
    `;

    const violations = auditFileContent('/test/mock/banner.tsx', mockJsx);
    const localhostErrors = violations.filter(v => v.ruleId === 'DEV_LOCALHOST_URL_IN_UI');

    expect(localhostErrors.length).toBe(1);
    expect(localhostErrors[0].severity).toBe('error');
  });

  it('flags only retired /api/auth/verify-otp endpoint and allows active 2FA endpoints', () => {
    const mockJsx = `
      async function setup() {
        await fetch('/api/auth/setup-2fa');
        await fetch('/api/auth/verify-2fa', { method: 'POST' });
        await fetch('/api/admin/reset-2fa', { method: 'POST' });
        await fetch('/api/auth/verify-otp', { method: 'POST' });
      }
    `;

    const violations = auditFileContent('/test/mock/setup.tsx', mockJsx);
    const deadEndpointWarnings = violations.filter(v => v.ruleId === 'DEAD_2FA_API_ENDPOINTS');

    expect(deadEndpointWarnings.length).toBe(1);
    expect(deadEndpointWarnings[0].match).toBe('/api/auth/verify-otp');
  });

  it('scans frontend directories and collects files successfully', () => {
    const files = findFilesToScan(process.cwd());
    expect(files.length).toBeGreaterThan(10);
    expect(files.some(f => f.includes('app/'))).toBe(true);
  });
});
