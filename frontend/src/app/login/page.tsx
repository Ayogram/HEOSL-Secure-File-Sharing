'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Lock, Mail, ShieldCheck, AlertCircle } from 'lucide-react';
import {
  Button,
  HeritageLogo,
  HeoslFooterBlock,
  StrataBackground,
  WaveDivider,
} from '@/components/brand';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function LoginPage() {
  const router = useRouter();
  const { user, loading, login } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && user) {
      router.replace('/dashboard');
    }
  }, [loading, user, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      router.replace('/dashboard');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to sign in right now. Please check your connection and try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-heosl-bg">
      <div className="grid flex-1 lg:grid-cols-12">
        {/* Left Split Panel: Navy Strata-Band Artwork + Logo + Animated Waves */}
        <section className="relative hidden flex-col justify-between overflow-hidden bg-heosl-navy p-10 text-white lg:col-span-6 lg:flex xl:col-span-7 xl:p-14">
          {/* Background Seismic Strata Artwork */}
          <div className="absolute inset-x-0 bottom-0 h-[58%]">
            <StrataBackground variant="hero" animated className="h-full w-full" />
          </div>

          <div className="relative z-10">
            <div className="inline-block rounded-[6px] bg-white px-5 py-4 shadow-elevated">
              <HeritageLogo width={164} />
            </div>

            <div className="mt-10 max-w-lg">
              <p className="text-xs font-bold uppercase tracking-[0.22em] text-white/75">
                Enterprise Document Exchange
              </p>
              <h1 className="mt-3 font-serif text-4xl font-bold leading-tight text-white">
                Secure, Self-Hosted File Sharing for HERITAGE
              </h1>
              <div className="mt-5 max-w-sm">
                <WaveDivider animated tone="white" withWellboreGap />
              </div>
              <p className="mt-5 text-sm leading-relaxed text-white/85">
                Transfer operational reports, subsurface datasets, and confidential files up to
                1.5 GB with dual-channel OTP verification, automatic expiry, and an immutable
                compliance audit ledger.
              </p>
            </div>
          </div>

          <div className="relative z-10 mt-10 grid max-w-lg grid-cols-3 gap-4 border-t border-white/20 pt-6 text-xs text-white/85">
            <div>
              <p className="font-bold text-white">1.5 GB Resumable</p>
              <p className="mt-0.5 text-white/70">Chunked tus transfers</p>
            </div>
            <div>
              <p className="font-bold text-white">Two-Email OTP</p>
              <p className="mt-0.5 text-white/70">Link + separate 6-digit code</p>
            </div>
            <div>
              <p className="font-bold text-white">100% On-Prem</p>
              <p className="mt-0.5 text-white/70">Immutable audit trail</p>
            </div>
          </div>
        </section>

        {/* Right Split Panel: Clean White Login Card */}
        <section className="flex flex-col items-center justify-center px-5 py-10 sm:px-8 lg:col-span-6 xl:col-span-5">
          <div className="w-full max-w-md">
            {/* Mobile Brand Header */}
            <div className="mb-6 flex flex-col items-center lg:hidden">
              <HeritageLogo width={144} />
              <div className="mt-3 w-48">
                <WaveDivider animated tone="navy" withWellboreGap />
              </div>
            </div>

            <div className="overflow-hidden rounded-[6px] border border-heosl-border bg-white shadow-elevated">
              <div className="px-7 pt-8 pb-7 sm:px-9">
                <div className="mb-6">
                  <h2 className="font-serif text-2xl font-bold text-heosl-charcoal">
                    Staff Sign In
                  </h2>
                  <p className="mt-1 text-sm text-heosl-slate">
                    Sign in with your HERITAGE (HEOSL) organization credentials.
                  </p>
                  <div className="mt-3 w-44">
                    <WaveDivider tone="navy" />
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="mb-5 flex items-start gap-2.5 rounded-[5px] border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="email"
                      className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-heosl-charcoal"
                    >
                      Work Email
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-heosl-slate" />
                      <input
                        id="email"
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

                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label
                        htmlFor="password"
                        className="block text-xs font-semibold uppercase tracking-wider text-heosl-charcoal"
                      >
                        Password
                      </label>
                      <Link
                        href="/forgot-password"
                        className="text-xs font-semibold text-heosl-navy hover:underline"
                      >
                        Forgot password?
                      </Link>
                    </div>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-heosl-slate" />
                      <input
                        id="password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full rounded-[5px] border border-heosl-border bg-white py-2.5 pl-10 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-heosl-navy focus:outline-none focus:ring-2 focus:ring-heosl-navy/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-heosl-slate hover:text-heosl-navy"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <Button
                    type="submit"
                    loading={submitting}
                    size="lg"
                    className="mt-2 w-full"
                  >
                    Sign In to Portal
                  </Button>
                </form>

                <div className="mt-6 flex items-center gap-2 rounded-[5px] bg-heosl-bg px-3.5 py-2.5 text-xs text-heosl-slate">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-heosl-navy" />
                  <span>
                    Authorized HERITAGE personnel only. All file transfers and sign-in events
                    are permanently audited.
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Solid Navy Footer Block with Bold White HEOSL Text */}
      <HeoslFooterBlock subtitle="HERITAGE ENERGY OPERATIONAL SERVICES LIMITED • SECURE FILE EXCHANGE" />
    </div>
  );
}
