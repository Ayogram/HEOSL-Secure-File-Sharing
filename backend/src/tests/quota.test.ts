import { describe, expect, it } from 'vitest';

process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
process.env.OTP_HMAC_SECRET = 'c'.repeat(64);
process.env.DOWNLOAD_URL_SECRET = 'd'.repeat(64);
process.env.NODE_ENV = 'test';

import { evaluateQuotaStatus } from '../modules/storage/quota.service';

describe('Storage Quota Thresholds (300 GB budget, 80% / 95% warnings, 100% block)', () => {
  const QUOTA_300_GIB = 300 * 1024 ** 3;

  it('reports OK below 80%', () => {
    expect(evaluateQuotaStatus(100 * 1024 ** 3, QUOTA_300_GIB, 80, 95)).toBe('OK');
    expect(evaluateQuotaStatus(239 * 1024 ** 3, QUOTA_300_GIB, 80, 95)).toBe('OK');
  });

  it('reports WARNING_80 between 80% and 94.99%', () => {
    expect(evaluateQuotaStatus(240 * 1024 ** 3, QUOTA_300_GIB, 80, 95)).toBe('WARNING_80');
    expect(evaluateQuotaStatus(280 * 1024 ** 3, QUOTA_300_GIB, 80, 95)).toBe('WARNING_80');
  });

  it('reports CRITICAL_95 between 95% and 99.99%', () => {
    expect(evaluateQuotaStatus(285 * 1024 ** 3, QUOTA_300_GIB, 80, 95)).toBe('CRITICAL_95');
    expect(evaluateQuotaStatus(299 * 1024 ** 3, QUOTA_300_GIB, 80, 95)).toBe('CRITICAL_95');
  });

  it('reports FULL at or above 100% to block new uploads', () => {
    expect(evaluateQuotaStatus(QUOTA_300_GIB, QUOTA_300_GIB, 80, 95)).toBe('FULL');
    expect(evaluateQuotaStatus(QUOTA_300_GIB + 1024, QUOTA_300_GIB, 80, 95)).toBe('FULL');
  });
});
