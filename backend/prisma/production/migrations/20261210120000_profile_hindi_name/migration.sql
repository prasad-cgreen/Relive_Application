-- Customer name in Hindi (Devanagari) for the Hindi dashboard. Nullable: existing rows are unchanged.
ALTER TABLE "user_profiles" ADD COLUMN "first_name_hi" TEXT;
ALTER TABLE "user_profiles" ADD COLUMN "last_name_hi" TEXT;
ALTER TABLE "user_profiles" ADD COLUMN "name_hi_source" TEXT;
