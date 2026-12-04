'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Lock } from 'lucide-react';
import {
  Button,
  HeritageLogo,
  HeoslFooterBlock,
  StrataBackground,
  WaveDivider,
} from '@/components/brand';
import { ApiError, apiRequest } from '@/lib/api';

export default function ResetPasswordPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const token = params?.token || '';

  const [checking, setChecking] = useState(true);
  const [tokenInfo, setTokenInfo] = useState<{
    email: string;
    fullName: string;
    purpose: 'welcome' | 'forgot';
  } | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Success + 10-second automatic redirect back to website (/login)
  const [done, setDone] = useState(false);
  const [countdown, setCountdown] = useState(10);

  useEffect(() => {
    if (!token) {
      setTokenError('Missing reset token.');
      setChecking(false);
      return;
    }

    let cancelled = false;
    apiRequest<{ valid: true; email: string; fullName: string; purpose: 'welcome' | 'forgot' }>(
      `/api/auth/reset-password?token=${encodeURIComponent(token)}`,
      { skipAuthRefresh: true },
    )
      .then((res) => {
        if (!cancelled) {
          setTokenInfo({ email: res.email, fullName: res.fullName, purpose: res.purpose });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setTokenError(
            err instanceof ApiError ? err.message : 'This password reset link is invalid or expired.',
          );
        }
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  // 10-second redirect countdown after password update
  useEffect(() => {
    if (!done) return;
    if (countdown <= 0) {
      router.replace('/login');
      return;
    }
    const timer = setTimeout(() => {
      setCountdown((prev) => prev - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [done, countdown, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (newPassword !== confirmPassword) {
      setFormError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, newPassword }),
        skipAuthRefresh: true,
      });
      setCountdown(10);
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError) {
        setFormError(err.message);
      } else {
        setFormError('Unable to update password. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-heosl-bg px-4 py-10">
      <div className="pointer-events-none fixed inset-x-0 bottom-0 h-[44vh]">
        <StrataBackground variant="subtle" animated className="h-full w-full" />
      </div>

      <div className="relative z-10 w-full max-w-md overflow-hidden rounded-[6px] border border-heosl-border bg-white shadow-elevated">
        <div className="px-7 pt-7 pb-3 text-center">
          <div className="flex justify-center">
            <HeritageLogo width={132} />
          </div>
          <div className="mx-auto mt-4 max-w-xs">
            <WaveDivider tone="navy" withWellboreGap />
          </div>
        </div>

        <div className="px-7 pt-3 pb-7">
          {checking ? (
            <div className="flex flex-col items-center py-10">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-heosl-navy border-t-transparent" />
              <p className="mt-3 text-sm text-heosl-slate">Validating reset link...</p>
            </div>
          ) : done ? (
            <div className="py-5 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-heosl-tint text-heosl-navy">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h1 className="mt-4 font-serif text-2xl font-bold text-heosl-charcoal">
                Password Updated
              </h1>
              <p className="mt-2 text-sm text-heosl-slate">
                Your new password is active. You can now sign in to the HERITAGE (HEOSL) File
                Sharing Portal.
              </p>

              <div className="mt-5 rounded-[5px] border border-heosl-border bg-heosl-bg px-4 py-3 text-xs text-heosl-charcoal">
                Redirecting back to the website in{' '}
                <strong className="tabular-nums text-sm font-extrabold text-heosl-navy">
                  {countdown}s
                </strong>
                ...
              </div>

              <Link
                href="/login"
                className="mt-5 flex w-full items-center justify-center rounded-[5px] bg-heosl-navy px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-heosl-deep"
              >
                Go to Sign In Now
              </Link>
            </div>
          ) : tokenError || !tokenInfo ? (
            <div className="py-6 text-center">
              <AlertCircle className="mx-auto h-10 w-10 text-red-600" />
              <h1 className="mt-3 font-serif text-xl font-bold text-heosl-charcoal">
                Reset Link Unavailable
              </h1>
              <p className="mt-2 text-sm text-heosl-slate">
                {tokenError || 'This password reset link is invalid or has expired.'}
              </p>
              <div className="mt-6 flex flex-col gap-2">
                <Link
                  href="/forgot-password"
                  className="inline-flex w-full items-center justify-center rounded-[5px] bg-heosl-navy px-4 py-2.5 text-sm font-semibold text-white hover:bg-heosl-deep"
                >
                  Request a New Reset Link
                </Link>
                <Link
                  href="/login"
                  className="text-xs font-semibold text-heosl-navy hover:underline"
                >
                  Return to Sign In
                </Link>
              </div>
            </div>
          ) : (
            <div>
              <h1 className="text-center font-serif text-2xl font-bold text-heosl-charcoal">
                {tokenInfo.purpose === 'welcome' ? 'Set Your Password' : 'Reset Your Password'}
              </h1>
              <p className="mt-1.5 text-center text-sm text-heosl-slate">
                Hello <strong className="text-heosl-navy">{tokenInfo.fullName}</strong> (
                {tokenInfo.email}). Choose a strong password for your account.
              </p>

              {formError && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2 rounded-[5px] border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{formError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="new-pw"
                    className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-heosl-charcoal"
                  >
                    New Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-heosl-slate" />
                    <input
                      id="new-pw"
                      type={showPw ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Min 8 chars, upper, lower & number"
                      className="w-full rounded-[5px] border border-heosl-border bg-white py-2.5 pl-10 pr-10 text-sm text-slate-900 focus:border-heosl-navy focus:outline-none focus:ring-2 focus:ring-heosl-navy/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw((p) => !p)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-heosl-slate hover:text-heosl-navy"
                      aria-label={showPw ? 'Hide password' : 'Show password'}
                    >
                      {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="confirm-pw"
                    className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-heosl-charcoal"
                  >
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-heosl-slate" />
                    <input
                      id="confirm-pw"
                      type={showPw ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full rounded-[5px] border border-heosl-border bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 focus:border-heosl-navy focus:outline-none focus:ring-2 focus:ring-heosl-navy/20"
                    />
                  </div>
                </div>

                <Button type="submit" size="lg" loading={submitting} className="w-full">
                  Update Password
                </Button>
              </form>
            </div>
          )}
        </div>

        <HeoslFooterBlock compact />
      </div>
    </div>
  );
}
