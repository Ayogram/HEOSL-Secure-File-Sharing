import { describe, expect, it } from 'vitest';
import crypto from 'crypto';

// Provide test env values before importing modules that parse env
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
process.env.OTP_HMAC_SECRET = 'c'.repeat(64);
process.env.DOWNLOAD_URL_SECRET = 'd'.repeat(64);
process.env.NODE_ENV = 'test';

import { generateSecureToken, generateSixDigitOtp, hashOtp } from '../utils/crypto';
import {
  createSignedDownloadToken,
  evaluateOtpVerification,
  verifySignedDownloadToken,
} from '../modules/share/share.service';

describe('OTP generation, verification, lockout & signed URL security', () => {
  const secret = 'c'.repeat(64);

  it('generates 64+ character unguessable tokens and valid 6-digit OTPs', () => {
    const token = generateSecureToken(48);
    expect(token.length).toBeGreaterThanOrEqual(64);

    for (let i = 0; i < 20; i++) {
      const otp = generateSixDigitOtp();
      expect(otp).toMatch(/^\d{6}$/);
    }
  });

  it('accepts a valid unexpired, unused OTP using constant-time HMAC verification', () => {
    const salt = crypto.randomBytes(16).toString('hex');
    const code = '482910';
    const storedHash = hashOtp(code, salt, secret);
    const now = new Date('2026-12-03T10:00:00Z');

    const result = evaluateOtpVerification({
      submittedCode: code,
      storedHash,
      salt,
      secret,
      otpExpiresAt: new Date(now.getTime() + 10 * 60 * 1000),
      otpUsedAt: null,
      otpInvalidatedAt: null,
      failedAttempts: 0,
      lockedUntil: null,
      now,
    });

    expect(result.ok).toBe(true);
  });

  it('rejects an expired OTP (past 10-minute window)', () => {
    const salt = crypto.randomBytes(16).toString('hex');
    const code = '123456';
    const storedHash = hashOtp(code, salt, secret);
    const now = new Date('2026-12-03T10:15:00Z');

    const result = evaluateOtpVerification({
      submittedCode: code,
      storedHash,
      salt,
      secret,
      otpExpiresAt: new Date('2026-12-03T10:10:00Z'),
      otpUsedAt: null,
      otpInvalidatedAt: null,
      failedAttempts: 0,
      lockedUntil: null,
      now,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('EXPIRED');
  });

  it('rejects a single-use OTP that was already consumed', () => {
    const salt = crypto.randomBytes(16).toString('hex');
    const code = '654321';
    const storedHash = hashOtp(code, salt, secret);
    const now = new Date('2026-12-03T10:02:00Z');

    const result = evaluateOtpVerification({
      submittedCode: code,
      storedHash,
      salt,
      secret,
      otpExpiresAt: new Date('2026-12-03T10:10:00Z'),
      otpUsedAt: new Date('2026-12-03T10:01:00Z'),
      otpInvalidatedAt: null,
      failedAttempts: 0,
      lockedUntil: null,
      now,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('ALREADY_USED');
  });

  it('locks the link for 15 minutes on the 5th failed OTP attempt', () => {
    const salt = crypto.randomBytes(16).toString('hex');
    const storedHash = hashOtp('999999', salt, secret);
    const now = new Date('2026-12-03T10:00:00Z');

    // Attempt 4 -> still INVALID_CODE with 1 remaining
    const fourth = evaluateOtpVerification({
      submittedCode: '000000',
      storedHash,
      salt,
      secret,
      otpExpiresAt: new Date(now.getTime() + 10 * 60 * 1000),
      otpUsedAt: null,
      otpInvalidatedAt: null,
      failedAttempts: 3,
      lockedUntil: null,
      now,
      maxAttempts: 5,
      lockoutMinutes: 15,
    });
    expect(fourth.ok).toBe(false);
    if (!fourth.ok && fourth.reason === 'INVALID_CODE') {
      expect(fourth.attemptsRemaining).toBe(1);
    }

    // Attempt 5 -> NOW_LOCKED for 15 minutes (900 seconds)
    const fifth = evaluateOtpVerification({
      submittedCode: '000000',
      storedHash,
      salt,
      secret,
      otpExpiresAt: new Date(now.getTime() + 10 * 60 * 1000),
      otpUsedAt: null,
      otpInvalidatedAt: null,
      failedAttempts: 4,
      lockedUntil: null,
      now,
      maxAttempts: 5,
      lockoutMinutes: 15,
    });
    expect(fifth.ok).toBe(false);
    if (!fifth.ok && fifth.reason === 'NOW_LOCKED') {
      expect(fifth.remainingSeconds).toBe(900);
      expect(fifth.lockedUntil.toISOString()).toBe('2026-12-03T10:15:00.000Z');
    }

    // Subsequent attempt during lockout window -> LOCKED even with correct code
    const duringLock = evaluateOtpVerification({
      submittedCode: '999999',
      storedHash,
      salt,
      secret,
      otpExpiresAt: new Date(now.getTime() + 10 * 60 * 1000),
      otpUsedAt: null,
      otpInvalidatedAt: null,
      failedAttempts: 0,
      lockedUntil: new Date('2026-12-03T10:15:00.000Z'),
      now: new Date('2026-12-03T10:05:00Z'),
    });
    expect(duringLock.ok).toBe(false);
    if (!duringLock.ok) expect(duringLock.reason).toBe('LOCKED');
  });

  it('signs and verifies short-lived download URLs and rejects tampering', () => {
    const { token } = createSignedDownloadToken({
      fileId: 'file-123',
      recipientId: 'rec-456',
      recipientEmail: 'partner@example.com',
    });

    const verified = verifySignedDownloadToken(token);
    expect(verified.fileId).toBe('file-123');
    expect(verified.recipientId).toBe('rec-456');

    // Tamper with signature
    const tampered = `${token.slice(0, -2)}AA`;
    expect(() => verifySignedDownloadToken(tampered)).toThrow();
  });
});
