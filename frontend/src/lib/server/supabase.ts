import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const STORAGE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || 'heosl-files';

export const serverConfig = {
  // Default 50 MB on Supabase Free tier; increase to 1610612736 (1.5 GiB) on Supabase Pro
  maxFileSizeBytes: Number(process.env.MAX_FILE_SIZE_BYTES || 52428800),
  // Default 1 GB on Supabase Free tier; increase to 322122547200 (300 GiB) on Pro / self-hosted
  storageQuotaBytes: Number(process.env.STORAGE_QUOTA_BYTES || 1073741824),
  quotaWarnPct: Number(process.env.QUOTA_WARN_THRESHOLD_PCT || 80),
  quotaCriticalPct: Number(process.env.QUOTA_CRITICAL_THRESHOLD_PCT || 95),
  otpTtlMinutes: Number(process.env.OTP_TTL_MINUTES || 10),
  otpMaxAttempts: Number(process.env.OTP_MAX_ATTEMPTS || 5),
  otpLockoutMinutes: Number(process.env.OTP_LOCKOUT_MINUTES || 15),
  otpResendCooldownSeconds: Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || 60),
  signedDownloadTtlMinutes: Number(process.env.SIGNED_DOWNLOAD_TTL_MINUTES || 15),
  jwtSecret:
    process.env.JWT_ACCESS_SECRET ||
    'dev-fallback-secret-change-in-vercel-env-min-32-chars',
  otpHmacSecret:
    process.env.OTP_HMAC_SECRET ||
    process.env.JWT_ACCESS_SECRET ||
    'dev-fallback-otp-secret-change-in-vercel-env-32',
  downloadUrlSecret:
    process.env.DOWNLOAD_URL_SECRET ||
    process.env.JWT_ACCESS_SECRET ||
    'dev-fallback-download-secret-change-in-vercel-32',
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS || 12),
};

export function getPublicAppUrl(req?: Request): string {
  if (process.env.APP_PUBLIC_URL) {
    return process.env.APP_PUBLIC_URL.replace(/\/$/, '');
  }
  if (req) {
    const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
    const proto = req.headers.get('x-forwarded-proto') || 'https';
    if (host) return `${proto}://${host}`;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return 'http://localhost:3000';
}

let cachedClient: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error(
      'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables.',
    );
  }

  cachedClient = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedClient;
}
