import 'dotenv/config';
import { z } from 'zod';

const booleanFromString = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    return val.toLowerCase() === 'true' || val === '1';
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_NAME: z.string().default('HERITAGE (HEOSL) Secure File Share'),
  APP_DOMAIN: z.string().default('localhost'),
  APP_PUBLIC_URL: z.string().url().default('http://localhost:3000'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  OTP_HMAC_SECRET: z.string().min(32),
  DOWNLOAD_URL_SECRET: z.string().min(32),
  JWT_ACCESS_TTL_MINUTES: z.coerce.number().int().positive().default(15),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
  COOKIE_SECURE: booleanFromString.default(false),
  COOKIE_DOMAIN: z.string().optional().default(''),
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),

  STORAGE_DRIVER: z.enum(['local', 'minio']).default('local'),
  STORAGE_LOCAL_PATH: z.string().default('./storage-data'),
  // 1.5 GiB = 1,610,612,736 bytes
  MAX_FILE_SIZE_BYTES: z.coerce.number().int().positive().default(1610612736),
  // 300 GiB = 322,122,547,200 bytes
  STORAGE_QUOTA_BYTES: z.coerce.number().int().positive().default(322122547200),
  QUOTA_WARN_THRESHOLD_PCT: z.coerce.number().min(1).max(99).default(80),
  QUOTA_CRITICAL_THRESHOLD_PCT: z.coerce.number().min(1).max(100).default(95),
  TUS_CHUNK_SIZE_BYTES: z.coerce.number().int().positive().default(8388608),

  MINIO_ENDPOINT: z.string().optional().default('http://minio:9000'),
  MINIO_REGION: z.string().optional().default('us-east-1'),
  MINIO_BUCKET: z.string().optional().default('heosl-files'),
  MINIO_ACCESS_KEY: z.string().optional().default(''),
  MINIO_SECRET_KEY: z.string().optional().default(''),

  MAIL_DRIVER: z.enum(['smtp', 'msgraph']).default('smtp'),
  SMTP_HOST: z.string().default('smtp.office365.com'),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: booleanFromString.default(false),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_FROM_NAME: z.string().default('HERITAGE (HEOSL) File Share'),
  SMTP_FROM_EMAIL: z.string().default('fileshare@heosl.com'),
  SMTP_TLS_REJECT_UNAUTHORIZED: booleanFromString.default(true),

  // Office 365 / Microsoft 365 Graph API OAuth2 (used when MAIL_DRIVER=msgraph)
  MSGRAPH_TENANT_ID: z.string().optional().default(''),
  MSGRAPH_CLIENT_ID: z.string().optional().default(''),
  MSGRAPH_CLIENT_SECRET: z.string().optional().default(''),
  MSGRAPH_SENDER_EMAIL: z.string().optional().default(''),

  OTP_TTL_MINUTES: z.coerce.number().int().positive().default(10),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_LOCKOUT_MINUTES: z.coerce.number().int().positive().default(15),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().positive().default(60),
  SIGNED_DOWNLOAD_TTL_MINUTES: z.coerce.number().int().positive().default(15),

  CLAMAV_ENABLED: booleanFromString.default(false),
  CLAMAV_HOST: z.string().default('clamav'),
  CLAMAV_PORT: z.coerce.number().int().positive().default(3310),

  EXPIRY_CLEANUP_CRON: z.string().default('0 2 * * *'),

  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'http', 'debug']).default('info'),
  LOG_DIR: z.string().default('./logs'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
export type Env = typeof env;
