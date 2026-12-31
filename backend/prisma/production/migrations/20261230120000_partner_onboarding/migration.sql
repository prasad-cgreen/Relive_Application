-- Partner onboarding: someone new fills in their details and documents, confirms their number with an OTP, and becomes a
-- partner (a row in agents) only when the Super Admin approves them. Design: docs/partner-onboarding.md.
-- Only adds new tables; nothing that exists is changed.
CREATE TYPE "OnboardingStatus" AS ENUM ('DRAFT', 'OTP_PENDING', 'WAITING', 'SENT_BACK', 'APPROVED');

CREATE TABLE "partner_onboardings" (
  "id" UUID NOT NULL,
  "kind" "PartnerKind" NOT NULL,
  "parent_id" UUID,
  "status" "OnboardingStatus" NOT NULL DEFAULT 'DRAFT',
  "mobile_hash" TEXT NOT NULL,
  "mobile_last4" TEXT NOT NULL,
  "mobile_encrypted" TEXT NOT NULL,
  "mobile_confirmed_at" TIMESTAMPTZ(3),
  "mobile_was_last4" TEXT,
  "details" BYTEA,
  "pan_hash" TEXT,
  "account_hash" TEXT,
  "placed_by_relive" BOOLEAN NOT NULL DEFAULT false,
  "filled_by" TEXT,
  "consent_at" TIMESTAMPTZ(3),
  "consent_version" TEXT,
  "sent_back_step" INTEGER,
  "sent_back_reason" TEXT,
  "otp_failed_count" INTEGER NOT NULL DEFAULT 0,
  "otp_blocked_until" TIMESTAMPTZ(3),
  "submitted_at" TIMESTAMPTZ(3),
  "approved_at" TIMESTAMPTZ(3),
  "agent_id" UUID,
  "version" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "partner_onboardings_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "partner_onboardings_kind_check" CHECK ("kind" <> 'AGENT'),
  -- Approved, and only then, there is a partner.
  CONSTRAINT "partner_onboardings_approved_check" CHECK (("status" = 'APPROVED') = ("agent_id" IS NOT NULL AND "approved_at" IS NOT NULL)),
  -- Nobody gets as far as an approval without the OTP.
  CONSTRAINT "partner_onboardings_confirmed_check" CHECK ("status" NOT IN ('WAITING', 'APPROVED') OR "mobile_confirmed_at" IS NOT NULL),
  CONSTRAINT "partner_onboardings_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  -- Restrict: a partner with documents is archived instead of deleted.
  CONSTRAINT "partner_onboardings_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
-- One open onboarding for each number. Prisma can't describe a partial index, so it is only here.
CREATE UNIQUE INDEX "partner_onboardings_open_mobile_key" ON "partner_onboardings" ("mobile_hash") WHERE "status" <> 'APPROVED';
CREATE INDEX "partner_onboardings_status_idx" ON "partner_onboardings" ("status", "created_at");
CREATE INDEX "partner_onboardings_parent_idx" ON "partner_onboardings" ("parent_id");
CREATE INDEX "partner_onboardings_agent_idx" ON "partner_onboardings" ("agent_id");
CREATE INDEX "partner_onboardings_pan_idx" ON "partner_onboardings" ("pan_hash");
CREATE INDEX "partner_onboardings_account_idx" ON "partner_onboardings" ("account_hash");

CREATE TABLE "partner_onboarding_photos" (
  "id" UUID NOT NULL,
  "onboarding_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "content" BYTEA NOT NULL,
  "bytes" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_onboarding_photos_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "partner_onboarding_photos_onboarding_id_fkey" FOREIGN KEY ("onboarding_id") REFERENCES "partner_onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "partner_onboarding_photos_kind_key" ON "partner_onboarding_photos" ("onboarding_id", "kind");
-- JPEG is compressed already and it is encrypted: trying to compress it again only costs time.
ALTER TABLE "partner_onboarding_photos" ALTER COLUMN "content" SET STORAGE EXTERNAL;

CREATE TABLE "partner_onboarding_otps" (
  "id" UUID NOT NULL,
  "onboarding_id" UUID NOT NULL,
  "otp_hash" TEXT,
  "provider_ref" TEXT,
  "status" "OtpStatus" NOT NULL DEFAULT 'PENDING',
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "resend_after" TIMESTAMPTZ(3) NOT NULL,
  "verified_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_onboarding_otps_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "partner_onboarding_otps_onboarding_id_fkey" FOREIGN KEY ("onboarding_id") REFERENCES "partner_onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "partner_onboarding_otps_idx" ON "partner_onboarding_otps" ("onboarding_id", "created_at");

CREATE TABLE "partner_onboarding_sessions" (
  "id" UUID NOT NULL,
  "onboarding_id" UUID NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_onboarding_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "partner_onboarding_sessions_onboarding_id_fkey" FOREIGN KEY ("onboarding_id") REFERENCES "partner_onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "partner_onboarding_sessions_token_hash_key" ON "partner_onboarding_sessions" ("token_hash");
CREATE INDEX "partner_onboarding_sessions_idx" ON "partner_onboarding_sessions" ("onboarding_id");

-- What happened, for the Super Admin's page. The audit log has more, but it is kept in another database and has no names.
CREATE TABLE "partner_onboarding_events" (
  "id" UUID NOT NULL,
  "onboarding_id" UUID NOT NULL,
  "by" TEXT NOT NULL,
  "what" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_onboarding_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "partner_onboarding_events_onboarding_id_fkey" FOREIGN KEY ("onboarding_id") REFERENCES "partner_onboardings"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "partner_onboarding_events_idx" ON "partner_onboarding_events" ("onboarding_id", "created_at");
