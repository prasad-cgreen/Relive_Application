-- Commission figures from the Super Admin's sheet, copied as they are: the sheet works them out, Relive only keeps them.
-- One row per partner each time their figures change, so earlier ones stay; the latest is what counts. NULL: blank there.
CREATE TABLE "partner_commissions" (
  "id" UUID NOT NULL,
  "partner_id" UUID NOT NULL,
  "enquiries" INTEGER,
  "per_enquiry" NUMERIC(14,2),
  "enquiry_commission" NUMERIC(14,2),
  "amount_settled" NUMERIC(14,2),
  "settled_commission" NUMERIC(14,2),
  "total" NUMERIC(14,2),
  "paid" NUMERIC(14,2),
  "pending" NUMERIC(14,2),
  "uploaded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_commissions_pkey" PRIMARY KEY ("id"),
  -- Restrict: a partner with figures is archived instead of deleted.
  CONSTRAINT "partner_commissions_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "partner_commissions_partner_idx" ON "partner_commissions" ("partner_id", "uploaded_at");
