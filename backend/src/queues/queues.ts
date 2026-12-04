import { Queue } from 'bullmq';
import { env } from '../config/env';

function parseRedisConnection(redisUrl: string) {
  const url = new URL(redisUrl);
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
    maxRetriesPerRequest: null as null,
  };
}

export const bullConnection = parseRedisConnection(env.REDIS_URL);

export const emailQueue = new Queue('heosl-emails', {
  connection: bullConnection,
  defaultJobOptions: {
    attempts: 4,
    backoff: { type: 'exponential', delay: 3000 },
    removeOnComplete: 500,
    removeOnFail: 1000,
  },
});

export const scanQueue = new Queue('heosl-scan', {
  connection: bullConnection,
  defaultJobOptions: {
    attempts: 2,
    backoff: { type: 'fixed', delay: 5000 },
    removeOnComplete: 200,
    removeOnFail: 500,
  },
});

export const maintenanceQueue = new Queue('heosl-maintenance', {
  connection: bullConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 10_000 },
    removeOnComplete: 100,
    removeOnFail: 200,
  },
});

export interface TwoEmailBundleJob {
  fileId: string;
  fileName: string;
  fileSizeBytes: number;
  senderName: string;
  senderEmail: string;
  expiresAtIso: string;
  note?: string | null;
  otpTtlMinutes: number;
  recipients: Array<{
    recipientId: string;
    email: string;
    downloadPageUrl: string;
    otpCode: string;
  }>;
}

export interface ResendOtpEmailJob {
  recipientEmail: string;
  senderName: string;
  senderEmail: string;
  fileName: string;
  expiresAtIso: string;
  otpCode: string;
  otpTtlMinutes: number;
}

export interface QuotaAlertJob {
  adminEmails: string[];
  usedBytes: number;
  quotaBytes: number;
  freeBytes: number;
  usedPercent: number;
  level: 'WARNING' | 'CRITICAL';
}

export async function enqueueTwoEmailDelivery(payload: TwoEmailBundleJob): Promise<void> {
  await emailQueue.add('send-two-email-bundle', payload);
}

export async function enqueueResendOtpEmail(payload: ResendOtpEmailJob): Promise<void> {
  await emailQueue.add('send-resend-otp', payload);
}

export async function enqueueQuotaAlertEmail(payload: QuotaAlertJob): Promise<void> {
  await emailQueue.add('send-quota-alert', payload);
}

export async function enqueueClamAvScan(payload: {
  fileId: string;
  emailBundle: TwoEmailBundleJob;
}): Promise<void> {
  await scanQueue.add('scan-file', payload);
}
