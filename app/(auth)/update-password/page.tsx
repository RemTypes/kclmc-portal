'use client';

import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { createClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { validatePasswordStrength, PasswordValidationResult } from '@/lib/security/password-validator';

function UpdatePasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const resetToken = searchParams.get('token') || searchParams.get('token_hash');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [success, setSuccess] = useState(false);
  const [checkingSession, setCheckingSession] = useState(!resetToken);
  const [hasSession, setHasSession] = useState(Boolean(resetToken));

  const authClient = useMemo(() => createClient(), []);

  const pwdValidation = useMemo<PasswordValidationResult>(() => {
    return validatePasswordStrength(newPassword);
  }, [newPassword]);

  useEffect(() => {
    let mounted = true;

    if (resetToken) {
      setHasSession(true);
      setCheckingSession(false);
      return;
    }

    async function checkAuth() {
      // First, check server-side session via /api/auth/me (handles httpOnly cookies set by auth callback)
      try {
        const res = await fetch('/api/auth/me');
        if (res.ok) {
          const data = await res.json();
          if (mounted && data?.authenticated && data?.user) {
            setHasSession(true);
            setCheckingSession(false);
            return;
          }
        }
      } catch {
        // Fall back to client-side check below
      }

      if (!isSupabaseConfigured()) {
        if (mounted) {
          setErrorMsg('Authentication service is not connected yet.');
          setCheckingSession(false);
        }
        return;
      }

      // Check client-side session as fallback
      const { data: { session } } = await authClient.auth.getSession();
      if (mounted) {
        if (session) {
          setHasSession(true);
          setCheckingSession(false);
        } else {
          // Listen in case session is being initialized from the recovery token
          const { data: authListener } = authClient.auth.onAuthStateChange((event, s) => {
            if (s) {
              setHasSession(true);
              setCheckingSession(false);
            }
          });
          const timer = setTimeout(() => {
            if (mounted) setCheckingSession(false);
          }, 1500);

          return () => {
            clearTimeout(timer);
            authListener.subscription.unsubscribe();
          };
        }
      }
    }

    checkAuth();

    return () => {
      mounted = false;
    };
  }, [authClient]);

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!pwdValidation.isValid) {
      setErrorMsg(pwdValidation.errors[0] || 'Password does not meet the security policy requirements.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMsg('Passwords do not match. Please re-enter.');
      return;
    }

    setLoading(true);

    try {
      const { data: sessionData } = await authClient.auth.getSession();
      const accessToken = sessionData?.session?.access_token;

      // Submit to server-side rate-limited password reset endpoint
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          password: newPassword,
          token: resetToken || undefined,
          accessToken,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        // Fallback to client-side session update if server session cookies weren't detected
        if (sessionData?.session) {
          const { error: clientErr } = await authClient.auth.updateUser({ password: newPassword });
          if (!clientErr) {
            setSuccess(true);
            setTimeout(() => {
              router.push('/membership');
              router.refresh();
            }, 2500);
            return;
          }
        }

        if (data.details && Array.isArray(data.details)) {
          setErrorMsg(data.details.join('. '));
        } else {
          setErrorMsg(data.error || 'Failed to update password. Your recovery link may have expired.');
        }
        return;
      }

      const nextDest = data?.requiresLogin ? '/login' : (data?.destination || '/membership');
      setSuccess(true);
      setTimeout(() => {
        router.push(nextDest);
        router.refresh();
      }, 2500);
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to update password. Your recovery link may have expired.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-kclmc-pine text-slate-100 flex items-center justify-center p-4 sm:p-6 relative overflow-hidden font-sans topo-pattern">
      <div className="max-w-md w-full bg-kclmc-green border-2 border-kclmc-gold/35 rounded-3xl p-6 sm:p-10 shadow-2xl relative z-10">
        {/* Header */}
        <div className="flex flex-col items-center text-center mb-8">
          <div className="w-12 h-12 rounded-xl bg-kclmc-forest border border-kclmc-gold/50 flex items-center justify-center text-2xl shadow-sm mb-3">
            ⛰️
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-kclmc-forest border border-kclmc-gold/30 text-kclmc-gold font-heading font-bold text-xs uppercase tracking-wider mb-2">
            Security // Password Reset
          </div>
          <h1 className="text-3xl sm:text-4xl font-black font-heading uppercase tracking-tight text-kclmc-gold">
            Set New Password
          </h1>
          <p className="text-sm text-zinc-300 font-sans mt-2 max-w-xs leading-relaxed">
            Enter and confirm a secure new password for your KCLMC account.
          </p>
        </div>

        {checkingSession ? (
          <div className="py-12 text-center space-y-3">
            <div className="inline-block w-8 h-8 border-2 border-kclmc-gold border-t-transparent rounded-full animate-spin" />
            <p className="text-xs text-zinc-400 font-mono tracking-wider uppercase">
              Verifying recovery session...
            </p>
          </div>
        ) : !hasSession ? (
          <div className="bg-kclmc-pine border border-amber-500/40 rounded-2xl p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-amber-500/20 text-amber-300 flex items-center justify-center mx-auto text-xl">
              ⚠️
            </div>
            <h3 className="text-lg font-heading font-bold uppercase tracking-wide text-white">
              Link Expired or Invalid
            </h3>
            <p className="text-xs text-zinc-300 font-sans leading-relaxed">
              This password reset link is invalid, has expired, or has already been used. Please request a new recovery link.
            </p>
            <Link
              href="/login"
              className="inline-block w-full py-3.5 bg-kclmc-gold text-kclmc-green font-heading font-black uppercase tracking-wider text-sm rounded-xl hover:bg-kclmc-goldLight transition-all shadow-md text-center"
            >
              Request New Reset Link →
            </Link>
          </div>
        ) : success ? (
          <div className="bg-kclmc-pine border border-emerald-500/40 rounded-2xl p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto text-xl">
              ✔
            </div>
            <h3 className="text-lg font-heading font-bold uppercase tracking-wide text-white">
              Password Updated!
            </h3>
            <p className="text-xs text-zinc-300 font-sans leading-relaxed">
              Your password has been successfully updated. Redirecting you to your membership dashboard...
            </p>
            <Link
              href="/membership"
              className="inline-block w-full py-3.5 bg-kclmc-gold text-kclmc-green font-heading font-black uppercase tracking-wider text-sm rounded-xl hover:bg-kclmc-goldLight transition-all shadow-md text-center"
            >
              Go to Dashboard Now →
            </Link>
          </div>
        ) : (
          <form onSubmit={handleUpdate} className="space-y-4">
            {errorMsg && (
              <div className="p-3.5 bg-red-950/70 border border-red-500/50 rounded-xl text-red-300 text-xs font-sans leading-relaxed">
                {errorMsg}
              </div>
            )}

            <div>
              <label className="block text-xs font-heading font-bold uppercase tracking-wider text-zinc-300 mb-1.5">
                New Password
              </label>
              <input
                type="password"
                required
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
                placeholder="Min 12 chars, upper, lower, #, symbol"
                className="w-full bg-kclmc-pine border border-kclmc-gold/30 rounded-xl px-4 py-3 text-white placeholder-zinc-500 focus:outline-none focus:border-kclmc-gold focus:ring-1 focus:ring-kclmc-gold text-sm font-sans transition-colors"
              />
            </div>

            {/* Real-time Password Strength Feedback */}
            {newPassword.length > 0 && (
              <div className="p-3 bg-kclmc-pine border border-kclmc-gold/20 rounded-xl space-y-2.5">
                <div className="flex justify-between items-center text-xs">
                  <span className="font-heading font-bold uppercase tracking-wider text-zinc-400 text-[10px]">
                    Strength
                  </span>
                  <span className="font-bold text-xs" style={{ color: pwdValidation.color }}>
                    {pwdValidation.label} ({pwdValidation.entropyBits} bits)
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-1.5 h-1.5 w-full bg-zinc-800 rounded-full overflow-hidden">
                  {[1, 2, 3, 4].map(step => (
                    <div
                      key={step}
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        backgroundColor: step <= pwdValidation.score ? pwdValidation.color : 'transparent',
                      }}
                    />
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-1 text-[11px] pt-1 font-sans">
                  <div className={`flex items-center gap-1.5 ${pwdValidation.hasMinLength ? 'text-emerald-400' : 'text-zinc-500'}`}>
                    <span>{pwdValidation.hasMinLength ? '✓' : '○'}</span>
                    <span>12+ characters</span>
                  </div>
                  <div className={`flex items-center gap-1.5 ${pwdValidation.hasUpperCase ? 'text-emerald-400' : 'text-zinc-500'}`}>
                    <span>{pwdValidation.hasUpperCase ? '✓' : '○'}</span>
                    <span>Uppercase (A-Z)</span>
                  </div>
                  <div className={`flex items-center gap-1.5 ${pwdValidation.hasLowerCase ? 'text-emerald-400' : 'text-zinc-500'}`}>
                    <span>{pwdValidation.hasLowerCase ? '✓' : '○'}</span>
                    <span>Lowercase (a-z)</span>
                  </div>
                  <div className={`flex items-center gap-1.5 ${pwdValidation.hasNumber ? 'text-emerald-400' : 'text-zinc-500'}`}>
                    <span>{pwdValidation.hasNumber ? '✓' : '○'}</span>
                    <span>Number (0-9)</span>
                  </div>
                  <div className={`flex items-center gap-1.5 ${pwdValidation.hasSymbol ? 'text-emerald-400' : 'text-zinc-500'}`}>
                    <span>{pwdValidation.hasSymbol ? '✓' : '○'}</span>
                    <span>Symbol (!@#$)</span>
                  </div>
                  <div className={`flex items-center gap-1.5 ${pwdValidation.isNotCommon ? 'text-emerald-400' : 'text-red-400'}`}>
                    <span>{pwdValidation.isNotCommon ? '✓' : '✗'}</span>
                    <span>Not breached</span>
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-heading font-bold uppercase tracking-wider text-zinc-300 mb-1.5">
                Confirm New Password
              </label>
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                placeholder="Repeat new password"
                className="w-full bg-kclmc-pine border border-kclmc-gold/30 rounded-xl px-4 py-3 text-white placeholder-zinc-500 focus:outline-none focus:border-kclmc-gold focus:ring-1 focus:ring-kclmc-gold text-sm font-sans transition-colors"
              />
            </div>

            <button
              type="submit"
              disabled={loading || !pwdValidation.isValid}
              className="w-full py-3.5 mt-2 bg-kclmc-gold text-kclmc-green font-heading font-black uppercase tracking-wider text-sm rounded-xl hover:bg-kclmc-goldLight transition-all shadow-md hover:shadow-lg disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'Updating Password...' : 'Save New Password →'}
            </button>
          </form>
        )}

        {/* Footer */}
        <div className="mt-8 pt-4 border-t border-kclmc-gold/20 text-center font-heading uppercase text-xs tracking-wider text-zinc-400">
          <Link href="/login" className="hover:text-white transition-colors inline-flex items-center gap-1.5">
            <span>←</span>
            <span>Back to Sign In</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function UpdatePasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-kclmc-green text-white flex items-center justify-center font-mono">Loading...</div>}>
      <UpdatePasswordForm />
    </Suspense>
  );
}
