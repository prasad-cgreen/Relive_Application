-- All additive and nullable, so the running API keeps working before and after.

-- What NSDL answered for each PAN lookup (name and date of birth), kept on the lookup row itself. Until now it lived
-- only in user_profiles, where a later manual edit replaces it, and a mobile-mismatch lookup kept nothing.
ALTER TABLE "kyc_verifications"
  ADD COLUMN "name_on_pan" TEXT,
  ADD COLUMN "dob_on_pan" DATE;

-- Verified lookups made before this: the profile still holds NSDL's answer wherever the user has not replaced it.
-- (Earlier mobile-mismatch lookups cannot be filled: their answer was never stored.)
UPDATE "kyc_verifications" k
SET "name_on_pan" = btrim(p."first_name" || ' ' || p."last_name"), "dob_on_pan" = p."date_of_birth"
FROM "user_profiles" p
WHERE p."user_id" = k."user_id" AND k."status" = 'VERIFIED' AND p."source" = 'NSDL';

-- The user's mobile number, readable. Existing rows are filled by `npm run backfill-mobile -w backend`
-- (it has to decrypt users.mobile_encrypted, which SQL cannot do).
ALTER TABLE "users" ADD COLUMN "mobile" TEXT;
