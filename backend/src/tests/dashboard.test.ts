import { describe, expect, it } from 'vitest';

process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
process.env.OTP_HMAC_SECRET = 'c'.repeat(64);
process.env.DOWNLOAD_URL_SECRET = 'd'.repeat(64);
process.env.NODE_ENV = 'test';

import {
  buildDailySeries,
  filterSortPaginate,
  parseMonthBounds,
  type UnifiedFileRecord,
} from '../modules/dashboard/fileTimeline.service';

describe('Monthly Dashboard Filtering, Daily Charts & Pagination', () => {
  it('computes exact UTC month boundaries including leap years', () => {
    const dec = parseMonthBounds('2026-12');
    expect(dec.start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(dec.end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(dec.daysInMonth).toBe(31);

    const leapFeb = parseMonthBounds('2028-02');
    expect(leapFeb.daysInMonth).toBe(29);

    expect(() => parseMonthBounds('2026-13')).toThrow();
    expect(() => parseMonthBounds('invalid')).toThrow();
  });

  it('buckets daily sent and received counts strictly inside the selected month', () => {
    const series = buildDailySeries(
      2026,
      11, // December (0-indexed)
      31,
      [
        { uploadedAt: '2026-12-03T09:00:00Z' },
        { uploadedAt: '2026-12-03T15:00:00Z' },
        { uploadedAt: '2026-11-30T23:59:59Z' }, // Out of month -> ignored
      ],
      [{ uploadedAt: '2026-12-03T11:00:00Z' }, { uploadedAt: '2026-12-15T10:00:00Z' }],
    );

    expect(series).toHaveLength(31);
    expect(series[2]).toEqual({ day: '03', date: '2026-12-03', sent: 2, received: 1 });
    expect(series[14]).toEqual({ day: '15', date: '2026-12-15', sent: 0, received: 1 });
    expect(series[0]).toEqual({ day: '01', date: '2026-12-01', sent: 0, received: 0 });
  });

  it('filters by search and status (retaining DELETED rows), sorts, and paginates', () => {
    const records: UnifiedFileRecord[] = [
      {
        fileId: '1',
        fileName: 'Seismic_Survey_OML30.zip',
        sizeBytes: 500_000_000,
        senderId: 'u1',
        senderEmail: 'ayo@heosl.com',
        recipients: ['partner@shell.com'],
        uploadedAt: '2026-12-01T10:00:00Z',
        expiresAt: '2026-12-15T10:00:00Z',
        deletedAt: null,
        status: 'ACTIVE',
        downloadCount: 3,
        canDelete: true,
      },
      {
        fileId: '2',
        fileName: 'Well_Log_Draft.pdf',
        sizeBytes: 12_000_000,
        senderId: 'u1',
        senderEmail: 'ayo@heosl.com',
        recipients: ['ops@heosl.com'],
        uploadedAt: '2026-12-02T10:00:00Z',
        expiresAt: '2026-12-10T10:00:00Z',
        deletedAt: '2026-12-03T08:00:00Z',
        status: 'DELETED',
        downloadCount: 1,
        canDelete: false,
      },
      {
        fileId: '3',
        fileName: 'Budget_2026.xlsx',
        sizeBytes: 2_000_000,
        senderId: 'u1',
        senderEmail: 'ayo@heosl.com',
        recipients: ['finance@heosl.com'],
        uploadedAt: '2026-12-03T10:00:00Z',
        expiresAt: '2026-12-03T11:00:00Z',
        deletedAt: null,
        status: 'EXPIRED',
        downloadCount: 5,
        canDelete: true,
      },
    ];

    const deletedOnly = filterSortPaginate(records, { status: 'DELETED' });
    expect(deletedOnly.total).toBe(1);
    expect(deletedOnly.items[0].fileName).toBe('Well_Log_Draft.pdf');

    const sortedByDownloads = filterSortPaginate(records, {
      sortBy: 'downloads',
      sortDir: 'desc',
      pageSize: 2,
      page: 1,
    });
    expect(sortedByDownloads.items.map((i) => i.fileId)).toEqual(['3', '1']);
    expect(sortedByDownloads.totalPages).toBe(2);
  });
});
