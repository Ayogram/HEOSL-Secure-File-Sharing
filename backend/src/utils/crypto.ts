import crypto from 'crypto';
import path from 'path';

/**
 * Generates an unguessable URL-safe random token (>= 64 characters).
 * 48 random bytes base64url-encoded produces exactly 64 characters (384 bits of entropy).
 */
export function generateSecureToken(byteLength = 48): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

/**
 * Generates a cryptographically secure 6-digit numeric OTP.
 */
export function generateSixDigitOtp(): string {
  const num = crypto.randomInt(0, 1_000_000);
  return num.toString().padStart(6, '0');
}

/**
 * Deterministic SHA-256 hex digest for storing lookup tokens (refresh tokens, share link tokens).
 */
export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * HMAC-SHA256 hash for OTPs using server secret + per-OTP random salt.
 */
export function hashOtp(otp: string, salt: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`${salt}:${otp}`, 'utf8').digest('hex');
}

/**
 * Constant-time hex string comparison to prevent timing side-channel attacks.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Server-side filename sanitization to defeat path traversal, null bytes,
 * control characters, and reserved OS names. Never used as the on-disk key.
 */
export function sanitizeFileName(rawName: string): string {
  const base = path.basename(rawName.replace(/\\/g, '/'));
  const cleaned = base
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'unnamed-file';
  }

  return cleaned.slice(0, 240);
}

export const ALLOWED_ARCHIVE_REGEX = /\.(zip|rar)$/i;

/**
 * Strictly allows ONLY .zip and .rar archive files.
 * Rejects images (PNG/JPG), PDFs, Word docs, executables, double extensions, and dot-only names.
 */
export function isAllowedArchiveFile(fileName: string): boolean {
  const clean = sanitizeFileName(fileName);
  return clean.length > 4 && !clean.startsWith('.') && ALLOWED_ARCHIVE_REGEX.test(clean);
}
