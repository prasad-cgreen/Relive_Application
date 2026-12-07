-- Referral ecosystem: agents and merchants, QR codes, scans, merchant login, and links from referrals to them.
-- Additive only: no existing column is renamed, retyped or dropped.

CREATE TYPE "PartnerKind" AS ENUM ('AGENT', 'MERCHANT');

-- Partners
ALTER TABLE "agents"
  ADD COLUMN "kind" "PartnerKind" NOT NULL DEFAULT 'AGENT',
  ADD COLUMN "archived_at" TIMESTAMPTZ(3),
  ADD COLUMN "otp_failed_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "otp_blocked_until" TIMESTAMPTZ(3),
  -- Optional number a merchant chooses to print on their pamphlets. Never the sign-in number, which stays private.
  ADD COLUMN "public_phone" TEXT,
  ADD CONSTRAINT "agents_archived_inactive" CHECK ("archived_at" IS NULL OR "active" = false),
  ADD CONSTRAINT "agents_public_phone_format" CHECK ("public_phone" ~ '^[6-9][0-9]{9}$');
CREATE INDEX "agents_kind_active_idx" ON "agents" ("kind", "active");

-- QR codes / pamphlets
CREATE TABLE "qr_codes" (
  "id"          UUID NOT NULL DEFAULT gen_random_uuid(),
  "partner_id"  UUID NOT NULL,
  "label"       TEXT NOT NULL,
  "is_default"  BOOLEAN NOT NULL DEFAULT false,
  "archived_at" TIMESTAMPTZ(3),
  "created_at"  TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "qr_codes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "qr_codes_id_partner_key" UNIQUE ("id", "partner_id"),
  -- Cascade: a partner with no history goes with its unused QR codes. Scans and referrals refuse the delete.
  CONSTRAINT "qr_codes_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "qr_codes_label_length" CHECK (char_length(btrim("label")) BETWEEN 1 AND 40),
  CONSTRAINT "qr_codes_default_not_archived" CHECK (NOT ("is_default" AND "archived_at" IS NOT NULL))
);
CREATE UNIQUE INDEX "qr_codes_partner_label_key" ON "qr_codes" ("partner_id", lower("label")) WHERE "archived_at" IS NULL;
CREATE UNIQUE INDEX "qr_codes_one_default_key" ON "qr_codes" ("partner_id") WHERE "is_default";

-- QR scans
CREATE TABLE "referral_visits" (
  "id"                 UUID NOT NULL,
  "device_id"          UUID,
  "partner_id"         UUID NOT NULL,
  "qr_code_id"         UUID NOT NULL,
  "landed_at"          TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "otp_requested_at"   TIMESTAMPTZ(3),
  "mobile_verified_at" TIMESTAMPTZ(3),
  "user_id"            UUID,
  "scan_lat"           DOUBLE PRECISION,
  "scan_lng"           DOUBLE PRECISION,
  CONSTRAINT "referral_visits_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "referral_visits_id_partner_key" UNIQUE ("id", "partner_id"),
  CONSTRAINT "referral_visits_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "referral_visits_qr_code_fkey" FOREIGN KEY ("qr_code_id", "partner_id") REFERENCES "qr_codes"("id", "partner_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "referral_visits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "referral_visits_user_verified" CHECK ("user_id" IS NULL OR "mobile_verified_at" IS NOT NULL),
  CONSTRAINT "referral_visits_stage_order" CHECK (
    ("otp_requested_at" IS NULL OR "otp_requested_at" >= "landed_at") AND
    ("mobile_verified_at" IS NULL OR "mobile_verified_at" >= "landed_at")),
  CONSTRAINT "referral_visits_scan_location" CHECK (("scan_lat" IS NULL) = ("scan_lng" IS NULL))
);
CREATE INDEX "referral_visits_partner_landed_idx" ON "referral_visits" ("partner_id", "landed_at");
CREATE INDEX "referral_visits_qr_landed_idx" ON "referral_visits" ("qr_code_id", "landed_at");
CREATE INDEX "referral_visits_landed_idx" ON "referral_visits" ("landed_at");
CREATE INDEX "referral_visits_user_idx" ON "referral_visits" ("user_id") WHERE "user_id" IS NOT NULL;

-- Referrals: link to partner, QR code and scan
ALTER TABLE "referrals"
  ADD COLUMN "partner_id" UUID,
  ADD COLUMN "qr_code_id" UUID,
  ADD COLUMN "visit_id"   UUID,
  ADD CONSTRAINT "referrals_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "referrals_qr_code_fkey" FOREIGN KEY ("qr_code_id", "partner_id") REFERENCES "qr_codes"("id", "partner_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "referrals_visit_fkey" FOREIGN KEY ("visit_id", "partner_id") REFERENCES "referral_visits"("id", "partner_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "referrals_link_needs_partner" CHECK (("qr_code_id" IS NULL AND "visit_id" IS NULL) OR "partner_id" IS NOT NULL);
CREATE UNIQUE INDEX "referrals_visit_id_key" ON "referrals" ("visit_id");
CREATE INDEX "referrals_partner_created_idx" ON "referrals" ("partner_id", "created_at");
CREATE INDEX "referrals_qr_code_idx" ON "referrals" ("qr_code_id");
CREATE INDEX "referrals_created_at_idx" ON "referrals" ("created_at");

-- Merchant login
CREATE TABLE "partner_otp_transactions" (
  "id"           UUID NOT NULL,
  "partner_id"   UUID NOT NULL,
  "otp_hash"     TEXT,
  "provider_ref" TEXT,
  "status"       "OtpStatus" NOT NULL DEFAULT 'PENDING',
  "expires_at"   TIMESTAMPTZ(3) NOT NULL,
  "resend_after" TIMESTAMPTZ(3) NOT NULL,
  "verified_at"  TIMESTAMPTZ(3),
  "created_at"   TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_otp_transactions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "partner_otp_transactions_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "partner_otp_transactions_partner_created_idx" ON "partner_otp_transactions" ("partner_id", "created_at");

CREATE TABLE "partner_sessions" (
  "id"         UUID NOT NULL,
  "partner_id" UUID NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "revoked_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "partner_sessions_token_hash_key" UNIQUE ("token_hash"),
  CONSTRAINT "partner_sessions_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "agents"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "partner_sessions_partner_expires_idx" ON "partner_sessions" ("partner_id", "expires_at");

-- Backfill (idempotent: safe to run again after the code is deployed)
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

-- Views
CREATE VIEW "referral_journeys" AS
WITH first_link AS (
  SELECT DISTINCT ON ("user_id") "user_id", "partner_id", "qr_code_id", "landed_at", "mobile_verified_at"
  FROM "referral_visits"
  WHERE "user_id" IS NOT NULL
  ORDER BY "user_id", "mobile_verified_at"
), customers AS (
  SELECT "user_id" FROM first_link
  UNION
  SELECT "referred_user_id" FROM "referrals"
)
SELECT
  c."user_id"                                                               AS customer_id,
  r."id"                                                                    AS referral_id,
  CASE WHEN r."id" IS NOT NULL THEN r."partner_id" ELSE v."partner_id" END  AS partner_id,
  r."agent_user_id"                                                         AS referrer_customer_id,
  CASE WHEN a."id" IS NOT NULL THEN a."kind"::text
       WHEN r."agent_user_id" IS NOT NULL THEN 'CUSTOMER'
       ELSE 'UNKNOWN' END                                                   AS referrer_type,
  CASE WHEN r."id" IS NOT NULL THEN r."qr_code_id" ELSE v."qr_code_id" END  AS qr_code_id,
  r."source"                                                                AS source,
  v."landed_at"                                                             AS scanned_at,
  otp.first_verified_at                                                     AS mobile_verified_at,
  coalesce(k.first_attempt_at, p."created_at")                              AS pan_attempted_at,
  r."created_at"                                                            AS pan_completed_at,
  rep.first_report_at                                                       AS onboarding_completed_at,
  rep.first_current_at                                                      AS report_generated_at,
  coalesce(r."id" IS NULL AND p."created_at" < v."mobile_verified_at", false) AS returning_customer,
  CASE
    WHEN r."id" IS NULL AND p."created_at" < v."mobile_verified_at" THEN 'RETURNING_CUSTOMER'
    WHEN r."id" IS NULL AND p."user_id" IS NOT NULL                 THEN 'PAN_COMPLETED_WITHOUT_REFERRAL'
    WHEN rep.first_current_at IS NOT NULL                            THEN 'REPORT_GENERATED'
    WHEN rep.first_report_at IS NOT NULL                             THEN 'ONBOARDING_COMPLETED'
    WHEN r."id" IS NOT NULL                                          THEN 'PAN_COMPLETED'
    WHEN k.first_attempt_at IS NOT NULL                              THEN 'PAN_ATTEMPTED'
    ELSE 'MOBILE_VERIFIED'
  END                                                                       AS current_stage,
  CASE WHEN r."id" IS NULL THEN NULL
       WHEN rep.first_report_at IS NOT NULL THEN 'COMPLETED'
       ELSE 'REGISTERED' END                                                AS referral_status
FROM customers c
LEFT JOIN "referrals" r     ON r."referred_user_id" = c."user_id"
LEFT JOIN first_link v      ON v."user_id" = c."user_id"
LEFT JOIN "agents" a        ON a."id" = CASE WHEN r."id" IS NOT NULL THEN r."partner_id" ELSE v."partner_id" END
LEFT JOIN "user_profiles" p ON p."user_id" = c."user_id"
LEFT JOIN LATERAL (
  SELECT min(o."verified_at") AS first_verified_at FROM "otp_transactions" o
  WHERE o."user_id" = c."user_id" AND o."purpose" = 'LOGIN' AND o."status" = 'USED'
) otp ON true
LEFT JOIN LATERAL (
  SELECT min(kv."created_at") AS first_attempt_at FROM "kyc_verifications" kv WHERE kv."user_id" = c."user_id"
) k ON true
LEFT JOIN LATERAL (
  SELECT min(cr."retrieved_at") AS first_report_at,
         min(cr."retrieved_at") FILTER (WHERE cr."status" = 'CURRENT') AS first_current_at
  FROM "credit_reports" cr WHERE cr."user_id" = c."user_id"
) rep ON true;

-- What a merchant may see about the customers they referred: a simple view, so merchant queries use the indexes.
CREATE VIEW "partner_referrals_masked" AS
SELECT r."partner_id",
       r."id"                          AS referral_id,
       r."qr_code_id",
       q."label"                       AS qr_label,
       r."source",
       r."created_at"                  AS pan_completed_at,
       CASE WHEN EXISTS (SELECT 1 FROM "credit_reports" cr WHERE cr."user_id" = r."referred_user_id")
            THEN 'COMPLETED' ELSE 'REGISTERED' END AS referral_status,
       upper(left(p."first_name", 1))  AS customer_initial,
       u."mobile_last4"                AS customer_mobile_last4
FROM "referrals" r
JOIN "users" u              ON u."id" = r."referred_user_id"
LEFT JOIN "user_profiles" p ON p."user_id" = r."referred_user_id"
LEFT JOIN "qr_codes" q      ON q."id" = r."qr_code_id"
WHERE r."partner_id" IS NOT NULL;
