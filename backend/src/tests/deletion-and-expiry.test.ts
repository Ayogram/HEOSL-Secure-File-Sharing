import { describe, expect, it } from 'vitest';

process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
process.env.OTP_HMAC_SECRET = 'c'.repeat(64);
process.env.DOWNLOAD_URL_SECRET = 'd'.repeat(64);
process.env.NODE_ENV = 'test';

import { assertSenderCanDelete } from '../modules/files/files.service';
import { deriveFileStatus } from '../modules/dashboard/fileTimeline.service';
import { isAllowedArchiveFile, sanitizeFileName } from '../utils/crypto';
import { ForbiddenError } from '../utils/errors';

describe('Deletion rules, expiry handling & filename sanitization', () => {
  it('allows ONLY the original sender to delete their file', () => {
    const senderId = '11111111-1111-1111-1111-111111111111';
    const otherStaffId = '22222222-2222-2222-2222-222222222222';
    const adminId = '33333333-3333-3333-3333-333333333333';

    expect(() => assertSenderCanDelete(senderId, senderId)).not.toThrow();
    expect(() => assertSenderCanDelete(senderId, otherStaffId)).toThrow(ForbiddenError);
    expect(() => assertSenderCanDelete(senderId, adminId)).toThrow(ForbiddenError);
  });

  it('derives ACTIVE, EXPIRED, and DELETED states accurately', () => {
    const now = new Date('2026-12-03T12:00:00Z');

    expect(
      deriveFileStatus({
        isDeleted: false,
        isExpiredPurged: false,
        existsInFilesTable: true,
        expiresAt: new Date('2026-12-10T12:00:00Z'),
        now,
      }),
    ).toBe('ACTIVE');

    expect(
      deriveFileStatus({
        isDeleted: false,
        isExpiredPurged: false,
        existsInFilesTable: true,
        expiresAt: new Date('2026-12-03T11:59:00Z'),
        now,
      }),
    ).toBe('EXPIRED');

    expect(
      deriveFileStatus({
        isDeleted: false,
        isExpiredPurged: true,
        existsInFilesTable: false,
        expiresAt: new Date('2026-12-01T00:00:00Z'),
        now,
      }),
    ).toBe('EXPIRED');

    expect(
      deriveFileStatus({
        isDeleted: true,
        isExpiredPurged: false,
        existsInFilesTable: false,
        expiresAt: new Date('2026-12-10T12:00:00Z'),
        now,
      }),
    ).toBe('DELETED');
  });

  it('strips path traversal sequences and dangerous characters from uploaded filenames', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('..\\..\\Windows\\System32\\cmd.exe')).toBe('cmd.exe');
    expect(sanitizeFileName('Q4 Report <Final>: 2026?.pdf')).toBe('Q4 Report _Final__ 2026_.pdf');
    expect(sanitizeFileName('..')).toBe('unnamed-file');
  });

  it('strictly allows ONLY .zip and .rar archive files and blocks all other formats', () => {
    expect(isAllowedArchiveFile('seismic-package.zip')).toBe(true);
    expect(isAllowedArchiveFile('Q4_REPORT.ZIP')).toBe(true);
    expect(isAllowedArchiveFile('well_logs.rar')).toBe(true);
    expect(isAllowedArchiveFile('ARCHIVE.RAR')).toBe(true);

    expect(isAllowedArchiveFile('logo.png')).toBe(false);
    expect(isAllowedArchiveFile('photo.jpg')).toBe(false);
    expect(isAllowedArchiveFile('contract.pdf')).toBe(false);
    expect(isAllowedArchiveFile('proposal.docx')).toBe(false);
    expect(isAllowedArchiveFile('sheet.xlsx')).toBe(false);
    expect(isAllowedArchiveFile('archive.7z')).toBe(false);
    expect(isAllowedArchiveFile('payload.zip.exe')).toBe(false);
    expect(isAllowedArchiveFile('.zip')).toBe(false);
    expect(isAllowedArchiveFile('.rar')).toBe(false);
  });
});
