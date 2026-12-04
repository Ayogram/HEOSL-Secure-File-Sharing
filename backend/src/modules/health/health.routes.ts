import fs from 'fs';
import path from 'path';
import { Router, Request, Response } from 'express';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { redis } from '../../config/redis';

export const healthRouter = Router();

healthRouter.get('/', async (_req: Request, res: Response) => {
  const checks: Record<string, { status: 'ok' | 'error'; detail?: string }> = {
    database: { status: 'ok' },
    redis: { status: 'ok' },
    storage: { status: 'ok' },
  };

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (err) {
    checks.database = {
      status: 'error',
      detail: err instanceof Error ? err.message : 'Database unreachable',
    };
  }

  try {
    const pong = await redis.ping();
    if (pong !== 'PONG') {
      checks.redis = { status: 'error', detail: `Unexpected response: ${pong}` };
    }
  } catch (err) {
    checks.redis = {
      status: 'error',
      detail: err instanceof Error ? err.message : 'Redis unreachable',
    };
  }

  if (env.STORAGE_DRIVER === 'local') {
    try {
      const storagePath = path.resolve(env.STORAGE_LOCAL_PATH);
      fs.mkdirSync(storagePath, { recursive: true });
      fs.accessSync(storagePath, fs.constants.R_OK | fs.constants.W_OK);
    } catch (err) {
      checks.storage = {
        status: 'error',
        detail: err instanceof Error ? err.message : 'Storage path not writable',
      };
    }
  }

  const healthy = Object.values(checks).every((c) => c.status === 'ok');

  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'healthy' : 'degraded',
    service: 'heosl-fileshare-api',
    timestamp: new Date().toISOString(),
    checks,
  });
});
