-- Partner hierarchy: Super Admin (the admin page) > super distributor > distributor > CSP (kind MERCHANT).
-- Additive only: no existing column is renamed, retyped or dropped, and every existing partner stays directly under the
-- Super Admin (parent_id NULL).

ALTER TYPE "PartnerKind" ADD VALUE 'SUPER_DISTRIBUTOR';
ALTER TYPE "PartnerKind" ADD VALUE 'DISTRIBUTOR';

ALTER TABLE "agents"
  ADD COLUMN "parent_id" UUID,
  -- Who switched an inactive partner off: a distributor above them, or NULL for the Super Admin.
  ADD COLUMN "deactivated_by_id" UUID,
  -- What else their onboarding sheet says (firm, address, commission...): encrypted JSON, for the Super Admin only.
  ADD COLUMN "details_encrypted" TEXT,
  -- Restrict: a partner with others under them can't be deleted.
  ADD CONSTRAINT "agents_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "agents_deactivated_by_id_fkey" FOREIGN KEY ("deactivated_by_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "agents_parent_idx" ON "agents" ("parent_id");

-- parent_id decides whose numbers a distributor sees, so the levels are enforced here too: a distributor only under a
-- super distributor, a CSP only under a distributor, nobody else under anyone. Fixed levels also make a loop impossible.
-- Compared as text: values added to an enum can't be used as enum values in the same transaction.
CREATE FUNCTION "agents_check_parent"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent_kind TEXT;
BEGIN
  IF NEW."parent_id" IS NOT NULL THEN
    SELECT "kind"::text INTO parent_kind FROM "agents" WHERE "id" = NEW."parent_id" FOR SHARE;
    IF ((NEW."kind"::text = 'DISTRIBUTOR' AND parent_kind = 'SUPER_DISTRIBUTOR')
        OR (NEW."kind"::text = 'MERCHANT' AND parent_kind = 'DISTRIBUTOR')) IS NOT TRUE THEN
      RAISE EXCEPTION 'a % cannot be under a %', NEW."kind", coalesce(parent_kind, 'missing partner')
        USING ERRCODE = 'check_violation', CONSTRAINT = 'agents_parent_level';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."kind" IS DISTINCT FROM OLD."kind" AND EXISTS (SELECT 1 FROM "agents" WHERE "parent_id" = NEW."id") THEN
    RAISE EXCEPTION 'a partner with others under them cannot change level'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'agents_parent_level';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "agents_check_parent" BEFORE INSERT OR UPDATE OF "kind", "parent_id" ON "agents"
  FOR EACH ROW EXECUTE FUNCTION "agents_check_parent"();
