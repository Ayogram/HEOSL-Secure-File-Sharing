'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  Button,
  HeritageLogo,
  HeoslFooterBlock,
  StrataBackground,
  WaveDivider,
} from '@/components/brand';
import { ApiError, apiRequest, getApiBaseUrl } from '@/lib/api';
import { formatBytes, formatDateTime, formatDurationSeconds } from '@/lib/format';

type LinkStatusResponse =
  | {
      status: 'EMAIL_VERIFY_REQUIRED';
      notifyRecipients: boolean;
      expiresAt: string;
      resendCooldownRemaining: number;
      attemptsRemaining: number;
    }
  | {
      status: 'OTP_REQUIRED';
      maskedEmail: string;
      expiresAt: string;
      resendCooldownRemaining: number;
      attemptsRemaining: number;
    }
  | { status: 'DELETED'; message: string }
  | { status: 'EXPIRED'; message: string }
  | { status: 'SCANNING'; message: string }
  | { status: 'BLOCKED'; message: string }
  | { status: 'NOT_FOUND'; message: string }
  | { status: 'LOCKED'; message: string; lockedUntil: string; remainingSeconds: number };

interface UnlockedPayload {
  unlocked: true;
  file: {
    id: string;
    name: string;
    sizeBytes: number;
    mimeType: string;
    senderName: string;
    senderEmail: string;
    note?: string | null;
    uploadedAt: string;
    expiresAt: string;
  };
  downloadUrl: string;
  signedUrlExpiresInSeconds: number;
}

export default function RecipientOtpPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token || '';

  const [loading, setLoading] = useState(true);
  const [linkStatus, setLinkStatus] = useState<LinkStatusResponse | null>(null);
  const [unlocked, setUnlocked] = useState<UnlockedPayload | null>(null);

  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [emailInput, setEmailInput] = useState('');
  const [verifyingEmail, setVerifyingEmail] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [lockSeconds, setLockSeconds] = useState(0);

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const fetchStatus = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<LinkStatusResponse>(
        `/api/share/${encodeURIComponent(token)}/status`,
        { skipAuthRefresh: true },
      );
      setLinkStatus(res);
      if (res.status === 'OTP_REQUIRED') {
        setResendCooldown(res.resendCooldownRemaining);
      } else if (res.status === 'LOCKED') {
        setLockSeconds(res.remainingSeconds);
      }
    } catch {
      setLinkStatus({
        status: 'NOT_FOUND',
        message: 'Unable to validate this download link.',
      });
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  // Cooldown & lock countdown timers
  useEffect(() => {
    if (resendCooldown <= 0 && lockSeconds <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
      setLockSeconds((prev) => {
        if (prev <= 1) {
          if (prev === 1) void fetchStatus();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown, lockSeconds, fetchStatus]);

  const handleDigitChange = (idx: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...digits];
      next[idx] = '';
      setDigits(next);
      return;
    }

    // Handle paste of full 6-digit code
    if (cleaned.length > 1) {
      const next = [...digits];
      for (let i = 0; i < 6 && i < cleaned.length; i++) {
        next[i] = cleaned[i];
      }
      setDigits(next);
      const focusIdx = Math.min(cleaned.length, 5);
      inputRefs.current[focusIdx]?.focus();
      return;
    }

    const next = [...digits];
    next[idx] = cleaned[0];
    setDigits(next);
    if (idx < 5) {
      inputRefs.current[idx + 1]?.focus();
    }
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[idx] && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    }
  };

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyingEmail(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{
        verified: boolean;
        maskedEmail: string;
        otpDispatched: boolean;
        cooldownSeconds: number;
        message: string;
      }>(`/api/share/${encodeURIComponent(token)}/verify-email`, {
        method: 'POST',
        body: JSON.stringify({ email: emailInput.trim() }),
        skipAuthRefresh: true,
      });
      setResendCooldown(res.cooldownSeconds);
      setNotice(res.message);
      setLinkStatus({
        status: 'OTP_REQUIRED',
        maskedEmail: res.maskedEmail,
        expiresAt:
          linkStatus && 'expiresAt' in linkStatus ? linkStatus.expiresAt : new Date().toISOString(),
        resendCooldownRemaining: res.cooldownSeconds,
        attemptsRemaining: 5,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.status === 423 || err.code === 'FILE_DELETED' || err.code === 'FILE_EXPIRED') {
          void fetchStatus();
        }
      } else {
        setError('Unable to verify email address.');
      }
    } finally {
      setVerifyingEmail(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const otp = digits.join('');
    if (otp.length !== 6) {
      setError('Please enter all 6 digits of your verification code.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);

    try {
      const data = await apiRequest<UnlockedPayload>(
        `/api/share/${encodeURIComponent(token)}/verify-otp`,
        {
          method: 'POST',
          body: JSON.stringify({ otp }),
          skipAuthRefresh: true,
        },
      );
      setUnlocked(data);
    } catch (err) {
      setDigits(['', '', '', '', '', '']);
      inputRefs.current[0]?.focus();
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.status === 423 || err.code === 'FILE_DELETED' || err.code === 'FILE_EXPIRED') {
          void fetchStatus();
        }
      } else {
        setError('Verification failed. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || resending) return;
    setResending(true);
    setError(null);
    setNotice(null);

    try {
      const res = await apiRequest<{ cooldownSeconds: number; message: string }>(
        `/api/share/${encodeURIComponent(token)}/resend-otp`,
        { method: 'POST', skipAuthRefresh: true },
      );
      setResendCooldown(res.cooldownSeconds);
      setNotice(res.message);
      setDigits(['', '', '', '', '', '']);
      inputRefs.current[0]?.focus();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to resend OTP right now.');
      }
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-heosl-bg px-4 py-10">
      {/* Subtle Strata-Band Seismic Background */}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 h-[45vh]">
        <StrataBackground variant="subtle" animated className="h-full w-full" />
      </div>

      <div className="relative z-10 w-full max-w-md overflow-hidden rounded-[6px] border border-heosl-border bg-white shadow-elevated">
        {/* Top Logo + Wave Divider */}
        <div className="px-7 pt-7 pb-3 text-center">
          <div className="flex justify-center">
            <HeritageLogo width={132} />
          </div>
          <div className="mx-auto mt-4 max-w-xs">
            <WaveDivider tone="navy" withWellboreGap />
          </div>
        </div>

        {/* Card Body */}
        <div className="px-7 pt-3 pb-7">
          {loading ? (
            <div className="flex flex-col items-center py-10">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-heosl-navy border-t-transparent" />
              <p className="mt-3 text-sm text-heosl-slate">Validating secure link...</p>
            </div>
          ) : unlocked ? (
            <div>
              <div className="mb-4 flex items-center justify-center gap-2 text-heosl-navy">
                <CheckCircle2 className="h-5 w-5" />
                <span className="text-xs font-bold uppercase tracking-wider">
                  Identity Verified — File Unlocked
                </span>
              </div>

              <h1 className="text-center font-serif text-2xl font-bold text-heosl-charcoal">
                Ready to Download
              </h1>

              <div className="mt-5 rounded-[5px] border border-heosl-border bg-heosl-bg p-4 text-sm">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[5px] bg-heosl-navy text-white">
                    <FileText className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold text-slate-900" title={unlocked.file.name}>
                      {unlocked.file.name}
                    </p>
                    <p className="mt-0.5 tabular-nums text-xs text-heosl-slate">
                      {formatBytes(unlocked.file.sizeBytes)} • Shared by {unlocked.file.senderName}
                    </p>
                    <p className="mt-1 text-xs text-heosl-slate">
                      Expires: {formatDateTime(unlocked.file.expiresAt)}
                    </p>
                  </div>
                </div>

                {unlocked.file.note && (
                  <div className="mt-3 border-t border-heosl-border pt-3 text-xs text-heosl-charcoal">
                    <span className="font-bold uppercase tracking-wider text-heosl-slate">
                      Sender Note:
                    </span>
                    <p className="mt-1 whitespace-pre-line">{unlocked.file.note}</p>
                  </div>
                )}
              </div>

              <a
                href={`${getApiBaseUrl()}${unlocked.downloadUrl}`}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-[5px] bg-heosl-navy px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-heosl-deep"
              >
                <Download className="h-4 w-4" />
                Download File ({formatBytes(unlocked.file.sizeBytes)})
              </a>

              <p className="mt-3 text-center text-[11px] text-heosl-slate">
                Resumable download link valid for{' '}
                {Math.round(unlocked.signedUrlExpiresInSeconds / 60)} minutes. All downloads are
                logged for compliance.
              </p>
            </div>
          ) : linkStatus?.status === 'DELETED' ? (
            <div className="py-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-neutral-200 text-neutral-700">
                <Trash2 className="h-6 w-6" />
              </div>
              <h1 className="mt-4 font-serif text-2xl font-bold text-heosl-charcoal">
                Deleted by owner
              </h1>
              <p className="mt-2 text-sm text-heosl-slate">
                This file has been permanently removed by the owner and is no longer available for
                download.
              </p>
            </div>
          ) : linkStatus?.status === 'EXPIRED' ? (
            <div className="py-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-200 text-slate-700">
                <Clock className="h-6 w-6" />
              </div>
              <h1 className="mt-4 font-serif text-2xl font-bold text-heosl-charcoal">
                This file has expired
              </h1>
              <p className="mt-2 text-sm text-heosl-slate">
                The sharing window for this file has ended and access is now blocked. Contact the
                sender if you need a new copy.
              </p>
            </div>
          ) : linkStatus?.status === 'LOCKED' ? (
            <div className="py-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-700">
                <Lock className="h-6 w-6" />
              </div>
              <h1 className="mt-4 font-serif text-2xl font-bold text-heosl-charcoal">
                Link Temporarily Locked
              </h1>
              <p className="mt-2 text-sm text-heosl-slate">
                Maximum incorrect OTP attempts reached. Please try again in{' '}
                <strong className="tabular-nums text-heosl-navy">
                  {formatDurationSeconds(lockSeconds)}
                </strong>
                .
              </p>
            </div>
          ) : linkStatus?.status === 'SCANNING' ? (
            <div className="py-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-heosl-tint text-heosl-navy">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <h1 className="mt-4 font-serif text-2xl font-bold text-heosl-charcoal">
                Security Scan in Progress
              </h1>
              <p className="mt-2 text-sm text-heosl-slate">{linkStatus.message}</p>
              <Button variant="secondary" size="sm" className="mt-4" onClick={fetchStatus}>
                <RefreshCw className="h-3.5 w-3.5" />
                Check Again
              </Button>
            </div>
          ) : linkStatus?.status === 'EMAIL_VERIFY_REQUIRED' ? (
            <div>
              <p className="text-center text-[11px] font-bold uppercase tracking-widest text-heosl-navy">
                Step 1 of 2 • Security Check
              </p>
              <h1 className="mt-1 text-center font-serif text-2xl font-bold text-heosl-charcoal">
                Verify Your Email
              </h1>
              <p className="mt-1.5 text-center text-sm text-heosl-slate">
                {linkStatus.notifyRecipients
                  ? 'Enter your email address to verify your identity. Once verified, your 6-digit OTP will be sent immediately.'
                  : 'Enter your email address to verify your identity before entering your 6-digit OTP.'}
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

              <form onSubmit={handleVerifyEmail} className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="recipient-verify-email"
                    className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-heosl-charcoal"
                  >
                    Your Email Address
                  </label>
                  <input
                    id="recipient-verify-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder="Enter the email this file was shared with"
                    className="w-full rounded-[5px] border border-heosl-border bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-heosl-navy focus:outline-none focus:ring-2 focus:ring-heosl-navy/20"
                  />
                </div>
                <Button type="submit" size="lg" loading={verifyingEmail} className="w-full">
                  {linkStatus.notifyRecipients
                    ? 'Verify Email & Send OTP'
                    : 'Verify Email & Continue'}
                </Button>
              </form>
            </div>
          ) : linkStatus?.status === 'OTP_REQUIRED' ? (
            <div>
              <h1 className="text-center font-serif text-2xl font-bold text-heosl-charcoal">
                Enter Verification Code
              </h1>
              <p className="mt-1.5 text-center text-sm text-heosl-slate">
                Enter the 6-digit OTP sent to{' '}
                <strong className="text-heosl-navy">{linkStatus.maskedEmail}</strong> in a separate
                email to unlock your file.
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

              {notice && (
                <div className="mt-4 rounded-[5px] border border-heosl-navy/25 bg-heosl-tint px-3 py-2.5 text-xs font-medium text-heosl-navy">
                  {notice}
                </div>
              )}

              <form onSubmit={handleVerifyOtp} className="mt-5">
                {/* Six Separate Digit Input Boxes */}
                <div className="flex items-center justify-center gap-2 sm:gap-2.5">
                  {digits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        inputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      value={digit}
                      aria-label={`OTP digit ${idx + 1}`}
                      onChange={(e) => handleDigitChange(idx, e.target.value)}
                      onKeyDown={(e) => handleKeyDown(idx, e)}
                      className="h-12 w-11 rounded-[5px] border-2 border-heosl-border bg-heosl-bg/60 text-center font-mono text-xl font-extrabold text-heosl-navy transition-colors focus:border-heosl-navy focus:bg-white focus:outline-none sm:h-14 sm:w-12 sm:text-2xl"
                    />
                  ))}
                </div>

                <Button
                  type="submit"
                  size="lg"
                  loading={submitting}
                  className="mt-6 w-full"
                >
                  Verify & Unlock File
                </Button>
              </form>

              <div className="mt-5 flex items-center justify-between border-t border-heosl-border pt-4 text-xs">
                <span className="text-heosl-slate">Didn&apos;t receive the code?</span>
                <button
                  type="button"
                  disabled={resendCooldown > 0 || resending}
                  onClick={handleResendOtp}
                  className="font-semibold text-heosl-navy hover:underline disabled:cursor-not-allowed disabled:text-slate-400"
                >
                  {resending
                    ? 'Sending...'
                    : resendCooldown > 0
                      ? `Resend OTP in ${resendCooldown}s`
                      : 'Resend OTP'}
                </button>
              </div>
            </div>
          ) : (
            <div className="py-6 text-center">
              <AlertCircle className="mx-auto h-10 w-10 text-heosl-slate" />
              <h1 className="mt-3 font-serif text-xl font-bold text-heosl-charcoal">
                Link Unavailable
              </h1>
              <p className="mt-1.5 text-sm text-heosl-slate">
                {linkStatus?.message || 'This download link is invalid or unavailable.'}
              </p>
            </div>
          )}
        </div>

        {/* Solid Navy Bottom HEOSL Block */}
        <HeoslFooterBlock compact />
      </div>
    </div>
  );
}
