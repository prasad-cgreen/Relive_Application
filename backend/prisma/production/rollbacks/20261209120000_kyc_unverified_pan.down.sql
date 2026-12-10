-- Rollback for migrations/20261209120000_kyc_unverified_pan. Prisma never runs this; apply by hand, only with
-- approval, after checking DATABASE_URL (prisma db execute --config prisma.production.config.ts --file <this file>).
-- Postgres can't drop one enum value: typed-PAN rows are deleted and the type is rebuilt without it.
DELETE FROM "kyc_verifications" WHERE "status" = 'UNVERIFIED';
ALTER TYPE "KycStatus" RENAME TO "KycStatus_old";
CREATE TYPE "KycStatus" AS ENUM ('VERIFIED', 'FAILED', 'MANUAL_REVIEW');
ALTER TABLE "kyc_verifications" ALTER COLUMN "status" TYPE "KycStatus" USING "status"::text::"KycStatus";
DROP TYPE "KycStatus_old";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261209120000_kyc_unverified_pan';
