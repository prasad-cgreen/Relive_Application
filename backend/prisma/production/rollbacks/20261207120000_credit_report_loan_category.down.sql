-- Rollback for migrations/20261207120000_credit_report_loan_category. Prisma never runs this; apply by hand, only with
-- approval, after checking DATABASE_URL (prisma db execute --config prisma.production.config.ts --file <this file>).
ALTER TABLE "credit_reports" DROP COLUMN IF EXISTS "dpd_days", DROP COLUMN IF EXISTS "loan_category";
DROP TYPE IF EXISTS "LoanCategory";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261207120000_credit_report_loan_category';
