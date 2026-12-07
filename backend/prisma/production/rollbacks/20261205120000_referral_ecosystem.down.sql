-- Rollback for migrations/20261205120000_referral_ecosystem (see docs/referral-database-design.md, 10.4).
-- Prisma never runs this; apply by hand, only with approval, after checking DATABASE_URL.
-- down.sql: kept next to the migration; Prisma doesn't run down migrations, so it's applied by hand.
DROP VIEW IF EXISTS "partner_referrals_masked";
DROP VIEW IF EXISTS "referral_journeys";
ALTER TABLE "referrals"
  DROP CONSTRAINT IF EXISTS "referrals_link_needs_partner",
  DROP CONSTRAINT IF EXISTS "referrals_visit_fkey",
  DROP CONSTRAINT IF EXISTS "referrals_qr_code_fkey",
  DROP CONSTRAINT IF EXISTS "referrals_partner_id_fkey",
  DROP COLUMN IF EXISTS "visit_id",
  DROP COLUMN IF EXISTS "qr_code_id",
  DROP COLUMN IF EXISTS "partner_id";
DROP INDEX IF EXISTS "referrals_created_at_idx"; -- on an existing column, so dropping the new columns doesn't remove it
DROP TABLE IF EXISTS "partner_sessions";
DROP TABLE IF EXISTS "partner_otp_transactions";
DROP TABLE IF EXISTS "referral_visits";
DROP TABLE IF EXISTS "qr_codes";
DROP INDEX IF EXISTS "agents_kind_active_idx";
ALTER TABLE "agents"
  DROP CONSTRAINT IF EXISTS "agents_public_phone_format",
  DROP CONSTRAINT IF EXISTS "agents_archived_inactive",
  DROP COLUMN IF EXISTS "public_phone",
  DROP COLUMN IF EXISTS "otp_blocked_until",
  DROP COLUMN IF EXISTS "otp_failed_count",
  DROP COLUMN IF EXISTS "archived_at",
  DROP COLUMN IF EXISTS "kind";
DROP TYPE IF EXISTS "PartnerKind";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261205120000_referral_ecosystem';
