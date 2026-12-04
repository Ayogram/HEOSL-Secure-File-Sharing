import crypto from 'crypto';
import path from 'path';
import { serverConfig } from './supabase';

export function generateSecureToken(byteLength = 48): string {
  return crypto.randomBytes(byteLength).toString('base64url');
}

export function generateSixDigitOtp(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function hashOtp(otp: string, salt: string): string {
  return crypto
    .createHmac('sha256', serverConfig.otpHmacSecret)
    .update(`${salt}:${otp}`, 'utf8')
    .digest('hex');
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function sanitizeFileName(rawName: string): string {
  const base = path.basename(rawName.replace(/\\/g, '/'));
  const cleaned = base
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'unnamed-file';
  return cleaned.slice(0, 240);
}

export function normalizeMimeType(fileName: string, rawMime?: string): string {
  if (rawMime && rawMime.trim()) return rawMime.trim().slice(0, 160);
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.gz') || lower.endsWith('.tgz')) return 'application/gzip';
  if (lower.endsWith('.7z')) return 'application/x-7z-compressed';
  if (lower.endsWith('.rar')) return 'application/vnd.rar';
  return 'application/octet-stream';
}

export interface SignedDownloadPayload {
  fileId: string;
  recipientId: string;
  recipientEmail: string;
  exp: number;
}

export function createSignedDownloadToken(payload: Omit<SignedDownloadPayload, 'exp'>) {
  const expiresInSeconds = serverConfig.signedDownloadTtlMinutes * 60;
  const full: SignedDownloadPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + expiresInSeconds,
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', serverConfig.downloadUrlSecret)
    .update(encoded)
    .digest('base64url');
  return { token: `${encoded}.${sig}`, expiresInSeconds };
}

export function verifySignedDownloadToken(token: string): SignedDownloadPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expected = crypto
    .createHmac('sha256', serverConfig.downloadUrlSecret)
    .update(encoded)
    .digest('base64url');
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as SignedDownloadPayload;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}
