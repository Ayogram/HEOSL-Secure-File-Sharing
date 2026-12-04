import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
process.env.OTP_HMAC_SECRET = 'c'.repeat(64);
process.env.DOWNLOAD_URL_SECRET = 'd'.repeat(64);
process.env.NODE_ENV = 'test';

import { auditService } from '../modules/audit/audit.service';

describe('Permanent Audit Log Immutability', () => {
  it('exposes ONLY append operations on auditService (no update/delete/clear methods)', () => {
    const methods = Object.keys(auditService);
    expect(methods).toEqual(['append']);
  });

  it('defines PostgreSQL BEFORE UPDATE/DELETE/TRUNCATE triggers and restricted role privileges in SQL migration', () => {
    const migrationPath = path.resolve(
      __dirname,
      '../../prisma/migrations/20261203000002_audit_logs_immutability/migration.sql',
    );
    const sql = fs.readFileSync(migrationPath, 'utf8');

    expect(sql).toContain('BEFORE UPDATE OR DELETE ON "audit_logs"');
    expect(sql).toContain('BEFORE TRUNCATE ON "audit_logs"');
    expect(sql).toContain('RAISE EXCEPTION');
    expect(sql).toContain('REVOKE ALL ON TABLE "audit_logs" FROM heosl_app');
    expect(sql).toContain('GRANT SELECT, INSERT ON TABLE "audit_logs" TO heosl_app');
  });

  it.skipIf(process.env.RUN_DB_INTEGRATION_TESTS !== '1')(
    'rejects SQL UPDATE and DELETE on audit_logs at the PostgreSQL engine level',
    async () => {
      const { prisma } = await import('../config/prisma');
      const created = await prisma.auditLog.create({
        data: {
          eventType: 'USER_LOGIN',
          actorEmail: 'immutability-test@heosl.com',
        },
      });

      await expect(
        prisma.$executeRaw`UPDATE "audit_logs" SET "actor_email" = 'tampered@evil.com' WHERE id = ${created.id}`,
      ).rejects.toThrow(/append-only|immutable|permission denied/i);

      await expect(
        prisma.$executeRaw`DELETE FROM "audit_logs" WHERE id = ${created.id}`,
      ).rejects.toThrow(/append-only|immutable|permission denied/i);
    },
  );
});
