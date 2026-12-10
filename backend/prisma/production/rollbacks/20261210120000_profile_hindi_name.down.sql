-- Rollback for migrations/20261210120000_profile_hindi_name. Prisma never runs this; apply by hand, only with
-- approval, after checking DATABASE_URL (prisma db execute --config prisma.production.config.ts --file <this file>).
ALTER TABLE "user_profiles" DROP COLUMN "first_name_hi";
ALTER TABLE "user_profiles" DROP COLUMN "last_name_hi";
ALTER TABLE "user_profiles" DROP COLUMN "name_hi_source";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261210120000_profile_hindi_name';
