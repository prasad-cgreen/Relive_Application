-- Each credit report's loan category: the customer's worst loan in it (services/bureau.ts). WRITE_OFF if any loan was
-- written off; else NPA if an open loan is 90+ days past due or classed sub-standard, doubtful or loss; else OTHER.
-- Beside it, dpd_days: each loan's days past due as the category saw them, [{ loan, open, dpd_now, dpd_highest, month }].
-- New reports get both when they're saved. Older ones: "no credit history" here; the rest from their stored bureau answer
-- with `npm run backfill-loan-category -w backend` (re-reads raw_response; the bureau isn't called again).
-- Rollback: prisma/production/rollbacks/20261207120000_credit_report_loan_category.down.sql
CREATE TYPE "LoanCategory" AS ENUM ('WRITE_OFF', 'NPA', 'OTHER');

ALTER TABLE "credit_reports" ADD COLUMN "loan_category" "LoanCategory", ADD COLUMN "dpd_days" JSONB;

UPDATE "credit_reports" SET "loan_category" = 'OTHER', "dpd_days" = '[]' WHERE "status" = 'NO_RECORD';
