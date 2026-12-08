-- Re-run of the backfill in migrations/20261205120000_referral_ecosystem (same statements; idempotent, safe to run again).
-- Run right after deploying the code that came with that migration, so referrals and partners the previous code saved
-- in between are credited and get their default QR code:
--   docker compose run --rm migrate npx prisma db execute --config prisma.production.config.ts --file prisma/production/backfills/20261205120000_referral_ecosystem.sql
-- Every partner gets the default QR code that its existing printed codes and shared links count against.
INSERT INTO "qr_codes" ("partner_id", "label", "is_default", "created_at")
SELECT a."id", 'Default', true, a."created_at" FROM "agents" a
WHERE NOT EXISTS (SELECT 1 FROM "qr_codes" q WHERE q."partner_id" = a."id" AND q."is_default");

-- Credit existing referrals: the number belonged to a partner when the referral was made (today's counting rule).
UPDATE "referrals" r SET "partner_id" = a."id"
FROM "agents" a
WHERE r."partner_id" IS NULL AND a."mobile_hash" = r."agent_mobile_hash" AND a."created_at" <= r."created_at";

-- D1: no customer had the number when the referral was made, so it could only have been accepted as an agent's.
-- That agent was deleted and added again later: credit the agent who holds the number now.
UPDATE "referrals" r SET "partner_id" = a."id"
FROM "agents" a
WHERE r."partner_id" IS NULL AND r."agent_user_id" IS NULL AND a."mobile_hash" = r."agent_mobile_hash";

-- QR referrals count against the partner's default QR code.
UPDATE "referrals" r SET "qr_code_id" = q."id"
FROM "qr_codes" q
WHERE r."source" = 'QR' AND r."qr_code_id" IS NULL AND q."partner_id" = r."partner_id" AND q."is_default";

