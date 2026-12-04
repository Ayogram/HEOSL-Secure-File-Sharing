'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeft, CheckCircle2, Mail } from 'lucide-react';
import {
  Button,
  HeritageLogo,
  HeoslFooterBlock,
  StrataBackground,
  WaveDivider,
} from '@/components/brand';
import { ApiError, apiRequest } from '@/lib/api';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);

    try {
      const res = await apiRequest<{ sent: boolean; message: string }>(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          body: JSON.stringify({ email: email.trim() }),
          skipAuthRefresh: true,
        },
      );
      setSuccessMsg(res.message);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to process password reset request right now.');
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
          {successMsg ? (
            <div className="py-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-heosl-tint text-heosl-navy">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h1 className="mt-4 font-serif text-2xl font-bold text-heosl-charcoal">
                Reset Email Sent
              </h1>
              <p className="mt-2 text-sm text-heosl-slate">{successMsg}</p>
              <p className="mt-2 text-xs text-heosl-slate">
                The reset link is single-use and valid for 30 minutes.
              </p>
              <Link
                href="/login"
                className="mt-6 inline-flex items-center gap-1.5 text-sm font-semibold text-heosl-navy hover:underline"
              >
                <ArrowLeft className="h-4 w-4" />
                Return to Sign In
              </Link>
            </div>
          ) : (
            <div>
              <h1 className="text-center font-serif text-2xl font-bold text-heosl-charcoal">
                Forgot Password
              </h1>
              <p className="mt-1.5 text-center text-sm text-heosl-slate">
                For registered HERITAGE (HEOSL) users only. Enter your registered email address to
                receive a password reset link.
              </p>

              {error && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2 rounded-[5px] border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="forgot-email"
                    className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-heosl-charcoal"
                  >
                    Registered Work Email
                  </label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-heosl-slate" />
                    <input
                      id="forgot-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@heosl.com"
                      className="w-full rounded-[5px] border border-heosl-border bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-heosl-navy focus:outline-none focus:ring-2 focus:ring-heosl-navy/20"
                    />
                  </div>
                </div>

                <Button type="submit" size="lg" loading={submitting} className="w-full">
                  Send Password Reset Link
                </Button>
              </form>

              <div className="mt-5 border-t border-heosl-border pt-4 text-center">
                <Link
                  href="/login"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-heosl-navy hover:underline"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Sign In
                </Link>
              </div>
            </div>
          )}
        </div>

        <HeoslFooterBlock compact />
      </div>
    </div>
  );
}
