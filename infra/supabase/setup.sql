-- =============================================================================
-- HERITAGE (HEOSL) Secure File Sharing — Supabase One-Click Database Setup
-- Paste this entire script into: Supabase Dashboard -> SQL Editor -> New Query -> Run
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Enums
DO $$ BEGIN
  CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'USER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "AuditEventType" AS ENUM (
    'FILE_UPLOADED',
    'LINK_ACCESSED',
    'EMAIL_VERIFIED',
    'OTP_SENT',
    'OTP_VERIFIED',
    'OTP_FAILED',
    'OTP_LOCKED',
    'FILE_DOWNLOADED',
    'FILE_DELETED',
    'FILE_EXPIRED_PURGED',
    'QUOTA_WARNING',
    'USER_CREATED',
    'USER_UPDATED',
    'USER_DISABLED',
    'USER_LOGIN',
    'USER_LOGOUT'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Users Table
CREATE TABLE IF NOT EXISTS public.users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         VARCHAR(255) NOT NULL UNIQUE,
  full_name     VARCHAR(160) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role          "UserRole" NOT NULL DEFAULT 'USER',
  is_active     BOOLEAN NOT NULL DEFAULT true,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON public.users (LOWER(email));

-- 3. Active Files Table (hard-deleted immediately when deleted by owner or purged on expiry)
CREATE TABLE IF NOT EXISTS public.files (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id         UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  original_name     VARCHAR(255) NOT NULL,
  sanitized_name    VARCHAR(255) NOT NULL,
  mime_type         VARCHAR(160) NOT NULL DEFAULT 'application/octet-stream',
  size_bytes        BIGINT NOT NULL,
  storage_key       VARCHAR(255) NOT NULL UNIQUE,
  note              TEXT,
  notify_recipients BOOLEAN NOT NULL DEFAULT true,
  expires_at        TIMESTAMPTZ NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS files_sender_created_idx ON public.files (sender_id, created_at DESC);
CREATE INDEX IF NOT EXISTS files_expires_at_idx ON public.files (expires_at);

-- 4. Recipients Table (cascades on file delete)
CREATE TABLE IF NOT EXISTS public.recipients (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id             UUID NOT NULL REFERENCES public.files(id) ON DELETE CASCADE,
  email               VARCHAR(255) NOT NULL,
  token_hash          VARCHAR(128) NOT NULL UNIQUE,
  email_verified_at   TIMESTAMPTZ,
  last_accessed_at    TIMESTAMPTZ,
  failed_otp_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until        TIMESTAMPTZ,
  last_otp_sent_at    TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS recipients_file_idx ON public.recipients (file_id);
CREATE INDEX IF NOT EXISTS recipients_email_lower_idx ON public.recipients (LOWER(email), created_at DESC);

-- 5. OTP Tokens Table (hashed HMAC-SHA256, single-use, 10-min TTL)
CREATE TABLE IF NOT EXISTS public.otp_tokens (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id   UUID NOT NULL REFERENCES public.recipients(id) ON DELETE CASCADE,
  otp_hash       VARCHAR(128) NOT NULL,
  salt           VARCHAR(64) NOT NULL,
  expires_at     TIMESTAMPTZ NOT NULL,
  used_at        TIMESTAMPTZ,
  invalidated_at TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS otp_tokens_recipient_idx ON public.otp_tokens (recipient_id, created_at DESC);

-- 6. Download Logs Table
CREATE TABLE IF NOT EXISTS public.download_logs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id         UUID NOT NULL REFERENCES public.files(id) ON DELETE CASCADE,
  recipient_id    UUID NOT NULL REFERENCES public.recipients(id) ON DELETE CASCADE,
  recipient_email VARCHAR(255) NOT NULL,
  ip_address      VARCHAR(64),
  user_agent      VARCHAR(512),
  bytes_served    BIGINT NOT NULL DEFAULT 0,
  downloaded_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS download_logs_file_idx ON public.download_logs (file_id, downloaded_at DESC);

-- 7. PERMANENT APPEND-ONLY AUDIT LOGS TABLE
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id                     BIGSERIAL PRIMARY KEY,
  event_type             "AuditEventType" NOT NULL,
  file_id                UUID,
  file_name              VARCHAR(255),
  file_size_bytes        BIGINT,
  sender_id              UUID,
  sender_email           VARCHAR(255),
  recipient_emails       TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  recipient_token_hashes TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  actor_user_id          UUID,
  actor_email            VARCHAR(255),
  ip_address             VARCHAR(64),
  user_agent             VARCHAR(512),
  file_uploaded_at       TIMESTAMPTZ,
  file_expires_at        TIMESTAMPTZ,
  file_deleted_at        TIMESTAMPTZ,
  accessed_at            TIMESTAMPTZ,
  downloaded_at          TIMESTAMPTZ,
  deleted_by_email       VARCHAR(255),
  metadata               JSONB,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS audit_logs_sender_created_idx ON public.audit_logs (sender_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_created_idx ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_file_event_idx ON public.audit_logs (file_id, event_type);
CREATE INDEX IF NOT EXISTS audit_logs_recipients_gin_idx ON public.audit_logs USING GIN (recipient_emails);
CREATE INDEX IF NOT EXISTS audit_logs_tokens_gin_idx ON public.audit_logs USING GIN (recipient_token_hashes);

-- 8. ENGINE-LEVEL IMMUTABILITY TRIGGERS ON audit_logs (NEVER UPDATE, DELETE, OR TRUNCATE)
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only and immutable: % operations are strictly prohibited', TG_OP
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update_delete ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_no_truncate ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_no_truncate
  BEFORE TRUNCATE ON public.audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_audit_log_mutation();

-- 9. Lock down Row-Level Security so anonymous client keys can NEVER access tables directly
-- (Only our Vercel server API routes using SUPABASE_SERVICE_ROLE_KEY can read/write)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.otp_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.download_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 10. Create private Supabase Storage bucket `heosl-files` (accepts .zip & all file types)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('heosl-files', 'heosl-files', false, 52428800, NULL)
ON CONFLICT (id) DO UPDATE SET public = false, allowed_mime_types = NULL;

-- 11. Bootstrap Initial Admin User (admin@heosl.com / Admin@Heosl2026!)
-- Change this password immediately after your first login!
INSERT INTO public.users (email, full_name, password_hash, role, is_active)
VALUES (
  'admin@heosl.com',
  'HEOSL IT Administrator',
  crypt('Admin@Heosl2026!', gen_salt('bf', 12)),
  'ADMIN',
  true
)
ON CONFLICT (email) DO NOTHING;
