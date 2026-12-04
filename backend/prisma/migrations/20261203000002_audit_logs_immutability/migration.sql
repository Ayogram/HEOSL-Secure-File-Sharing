-- Enforce strict append-only immutability on audit_logs at the PostgreSQL engine level.
-- No user, application process, or administrator may UPDATE, DELETE, or TRUNCATE audit_logs.

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only and immutable: % operations are strictly prohibited', TG_OP
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update_delete ON "audit_logs";
CREATE TRIGGER trg_audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

DROP TRIGGER IF EXISTS trg_audit_logs_no_truncate ON "audit_logs";
CREATE TRIGGER trg_audit_logs_no_truncate
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_audit_log_mutation();

-- If the least-privilege heosl_app role exists, explicitly restrict its privileges on audit_logs
-- to SELECT and INSERT only, while granting full CRUD on operational tables.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'heosl_app') THEN
    GRANT USAGE ON SCHEMA public TO heosl_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      "users",
      "refresh_tokens",
      "upload_sessions",
      "files",
      "recipients",
      "otp_tokens",
      "download_logs"
    TO heosl_app;

    REVOKE ALL ON TABLE "audit_logs" FROM heosl_app;
    GRANT SELECT, INSERT ON TABLE "audit_logs" TO heosl_app;
    GRANT USAGE, SELECT ON SEQUENCE "audit_logs_id_seq" TO heosl_app;
  END IF;
END
$$;
