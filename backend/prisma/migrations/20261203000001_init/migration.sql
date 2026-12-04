-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'USER');
CREATE TYPE "StorageDriver" AS ENUM ('LOCAL', 'MINIO');
CREATE TYPE "ScanStatus" AS ENUM ('SKIPPED', 'PENDING', 'CLEAN', 'INFECTED');
CREATE TYPE "UploadSessionStatus" AS ENUM ('UPLOADING', 'COMPLETED', 'ABORTED');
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
  'FILE_INFECTED_REJECTED',
  'QUOTA_WARNING',
  'USER_CREATED',
  'USER_UPDATED',
  'USER_DISABLED',
  'USER_LOGIN',
  'USER_LOGOUT'
);

-- CreateTable: users
CREATE TABLE "users" (
  "id" UUID NOT NULL,
  "email" VARCHAR(255) NOT NULL,
  "full_name" VARCHAR(160) NOT NULL,
  "password_hash" VARCHAR(255) NOT NULL,
  "role" "UserRole" NOT NULL DEFAULT 'USER',
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "last_login_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "users_email_key" ON "users"("email");
CREATE UNIQUE INDEX "users_email_lower_idx" ON "users"(LOWER("email"));
CREATE INDEX "users_role_is_active_idx" ON "users"("role", "is_active");

-- CreateTable: refresh_tokens
CREATE TABLE "refresh_tokens" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "token_hash" VARCHAR(128) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "revoked_at" TIMESTAMPTZ(6),
  "ip_address" VARCHAR(64),
  "user_agent" VARCHAR(512),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "refresh_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");
CREATE INDEX "refresh_tokens_user_id_expires_at_idx" ON "refresh_tokens"("user_id", "expires_at");

-- CreateTable: upload_sessions
CREATE TABLE "upload_sessions" (
  "id" UUID NOT NULL,
  "tus_id" VARCHAR(128),
  "sender_id" UUID NOT NULL,
  "original_name" VARCHAR(255) NOT NULL,
  "sanitized_name" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(160) NOT NULL,
  "expected_size_bytes" BIGINT NOT NULL,
  "recipient_emails" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "note" TEXT,
  "notify_recipients" BOOLEAN NOT NULL DEFAULT true,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "status" "UploadSessionStatus" NOT NULL DEFAULT 'UPLOADING',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "upload_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "upload_sessions_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "upload_sessions_tus_id_key" ON "upload_sessions"("tus_id");
CREATE INDEX "upload_sessions_status_created_at_idx" ON "upload_sessions"("status", "created_at");
CREATE INDEX "upload_sessions_sender_id_status_idx" ON "upload_sessions"("sender_id", "status");

-- CreateTable: files
CREATE TABLE "files" (
  "id" UUID NOT NULL,
  "sender_id" UUID NOT NULL,
  "original_name" VARCHAR(255) NOT NULL,
  "sanitized_name" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(160) NOT NULL,
  "size_bytes" BIGINT NOT NULL,
  "storage_key" VARCHAR(255) NOT NULL,
  "storage_driver" "StorageDriver" NOT NULL DEFAULT 'LOCAL',
  "sha256_checksum" VARCHAR(64),
  "note" TEXT,
  "notify_recipients" BOOLEAN NOT NULL DEFAULT true,
  "scan_status" "ScanStatus" NOT NULL DEFAULT 'SKIPPED',
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "files_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "files_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "files_storage_key_key" ON "files"("storage_key");
CREATE INDEX "files_sender_id_created_at_idx" ON "files"("sender_id", "created_at" DESC);
CREATE INDEX "files_expires_at_idx" ON "files"("expires_at");
CREATE INDEX "files_created_at_idx" ON "files"("created_at" DESC);

-- CreateTable: recipients
CREATE TABLE "recipients" (
  "id" UUID NOT NULL,
  "file_id" UUID NOT NULL,
  "email" VARCHAR(255) NOT NULL,
  "token_hash" VARCHAR(128) NOT NULL,
  "email_verified_at" TIMESTAMPTZ(6),
  "last_accessed_at" TIMESTAMPTZ(6),
  "failed_otp_attempts" INTEGER NOT NULL DEFAULT 0,
  "locked_until" TIMESTAMPTZ(6),
  "last_otp_sent_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recipients_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recipients_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "recipients_token_hash_key" ON "recipients"("token_hash");
CREATE INDEX "recipients_file_id_idx" ON "recipients"("file_id");
CREATE INDEX "recipients_email_created_at_idx" ON "recipients"("email", "created_at" DESC);
CREATE INDEX "recipients_email_lower_created_at_idx" ON "recipients"(LOWER("email"), "created_at" DESC);

-- CreateTable: otp_tokens
CREATE TABLE "otp_tokens" (
  "id" UUID NOT NULL,
  "recipient_id" UUID NOT NULL,
  "otp_hash" VARCHAR(128) NOT NULL,
  "salt" VARCHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "used_at" TIMESTAMPTZ(6),
  "invalidated_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "otp_tokens_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "otp_tokens_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "otp_tokens_recipient_id_created_at_idx" ON "otp_tokens"("recipient_id", "created_at" DESC);
CREATE INDEX "otp_tokens_expires_at_idx" ON "otp_tokens"("expires_at");

-- CreateTable: download_logs
CREATE TABLE "download_logs" (
  "id" UUID NOT NULL,
  "file_id" UUID NOT NULL,
  "recipient_id" UUID NOT NULL,
  "recipient_email" VARCHAR(255) NOT NULL,
  "ip_address" VARCHAR(64),
  "user_agent" VARCHAR(512),
  "bytes_served" BIGINT NOT NULL DEFAULT 0,
  "downloaded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "download_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "download_logs_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "download_logs_recipient_id_fkey" FOREIGN KEY ("recipient_id") REFERENCES "recipients"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "download_logs_file_id_downloaded_at_idx" ON "download_logs"("file_id", "downloaded_at" DESC);
CREATE INDEX "download_logs_recipient_id_downloaded_at_idx" ON "download_logs"("recipient_id", "downloaded_at" DESC);
CREATE INDEX "download_logs_downloaded_at_idx" ON "download_logs"("downloaded_at" DESC);

-- CreateTable: audit_logs (APPEND-ONLY PERMANENT LEDGER)
CREATE TABLE "audit_logs" (
  "id" BIGSERIAL NOT NULL,
  "event_type" "AuditEventType" NOT NULL,
  "file_id" UUID,
  "file_name" VARCHAR(255),
  "file_size_bytes" BIGINT,
  "sender_id" UUID,
  "sender_email" VARCHAR(255),
  "recipient_emails" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "recipient_token_hashes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "actor_user_id" UUID,
  "actor_email" VARCHAR(255),
  "ip_address" VARCHAR(64),
  "user_agent" VARCHAR(512),
  "file_uploaded_at" TIMESTAMPTZ(6),
  "file_expires_at" TIMESTAMPTZ(6),
  "file_deleted_at" TIMESTAMPTZ(6),
  "accessed_at" TIMESTAMPTZ(6),
  "downloaded_at" TIMESTAMPTZ(6),
  "deleted_by_email" VARCHAR(255),
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "audit_logs_sender_id_created_at_idx" ON "audit_logs"("sender_id", "created_at" DESC);
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at" DESC);
CREATE INDEX "audit_logs_file_id_event_type_idx" ON "audit_logs"("file_id", "event_type");
CREATE INDEX "audit_logs_event_type_created_at_idx" ON "audit_logs"("event_type", "created_at" DESC);
CREATE INDEX "audit_logs_recipient_emails_gin_idx" ON "audit_logs" USING GIN ("recipient_emails");
CREATE INDEX "audit_logs_recipient_token_hashes_gin_idx" ON "audit_logs" USING GIN ("recipient_token_hashes");
