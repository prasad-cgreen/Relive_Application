-- relivedb (MySQL): everything the live database gained after the baseline of 18 December 2026: partner levels (25 December),
-- commissions (26 December), help tickets (28 December) and partner onboarding (30 December).
-- Only adds: nothing that exists is changed or removed. Times are UTC, like everywhere in relivedb.

-- Partner levels
ALTER TABLE `agents`
  MODIFY `kind` ENUM('AGENT', 'MERCHANT', 'SUPER_DISTRIBUTOR', 'DISTRIBUTOR') NOT NULL DEFAULT 'AGENT',
  ADD COLUMN `parent_id` CHAR(36) NULL,
  ADD COLUMN `deactivated_by_id` CHAR(36) NULL,
  ADD COLUMN `details_encrypted` TEXT NULL,
  ADD KEY `agents_parent_idx` (`parent_id`);
ALTER TABLE `agents`
  ADD CONSTRAINT `agents_parent_id_fkey` FOREIGN KEY (`parent_id`) REFERENCES `agents` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `agents_deactivated_by_id_fkey` FOREIGN KEY (`deactivated_by_id`) REFERENCES `agents` (`id`) ON DELETE SET NULL ON UPDATE RESTRICT;

-- Commissions
CREATE TABLE `partner_commissions` (
  `id` CHAR(36) NOT NULL,
  `partner_id` CHAR(36) NOT NULL,
  `enquiries` INT NULL,
  `per_enquiry` DECIMAL(14, 2) NULL,
  `enquiry_commission` DECIMAL(14, 2) NULL,
  `amount_settled` DECIMAL(14, 2) NULL,
  `settled_commission` DECIMAL(14, 2) NULL,
  `total` DECIMAL(14, 2) NULL,
  `paid` DECIMAL(14, 2) NULL,
  `pending` DECIMAL(14, 2) NULL,
  `uploaded_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `partner_commissions_partner_idx` (`partner_id`, `uploaded_at`)
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
ALTER TABLE `partner_commissions`
  ADD CONSTRAINT `partner_commissions_partner_id_fkey` FOREIGN KEY (`partner_id`) REFERENCES `agents` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Help tickets
CREATE TABLE `partner_tickets` (
  `id` CHAR(36) NOT NULL,
  `number` INT NOT NULL AUTO_INCREMENT,
  `partner_id` CHAR(36) NOT NULL,
  `topic` ENUM('COMMISSION', 'QR_CODE', 'CUSTOMER', 'PARTNERS', 'ACCOUNT', 'OTHER') NOT NULL,
  `status` ENUM('OPEN', 'ANSWERED', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  `unread` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `last_message_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `partner_tickets_number_key` (`number`),
  KEY `partner_tickets_partner_idx` (`partner_id`, `last_message_at`),
  KEY `partner_tickets_status_idx` (`status`, `last_message_at`),
  -- Restrict: a partner with tickets is archived instead of deleted.
  CONSTRAINT `partner_tickets_partner_id_fkey` FOREIGN KEY (`partner_id`) REFERENCES `agents` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE `partner_ticket_messages` (
  `id` CHAR(36) NOT NULL,
  `ticket_id` CHAR(36) NOT NULL,
  `from_relive` TINYINT(1) NOT NULL,
  `body` TEXT NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `partner_ticket_messages_ticket_idx` (`ticket_id`, `created_at`),
  CONSTRAINT `partner_ticket_messages_ticket_id_fkey` FOREIGN KEY (`ticket_id`) REFERENCES `partner_tickets` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- Partner onboarding (docs/partner-onboarding.md). `details` and the photos are encrypted by the app.
CREATE TABLE `partner_onboardings` (
  `id` CHAR(36) NOT NULL,
  `kind` ENUM('AGENT', 'MERCHANT', 'SUPER_DISTRIBUTOR', 'DISTRIBUTOR') NOT NULL,
  `parent_id` CHAR(36) NULL,
  `status` ENUM('DRAFT', 'OTP_PENDING', 'WAITING', 'SENT_BACK', 'APPROVED') NOT NULL DEFAULT 'DRAFT',
  `mobile_hash` VARCHAR(191) NOT NULL,
  `mobile_last4` VARCHAR(191) NOT NULL,
  `mobile_encrypted` VARCHAR(191) NOT NULL,
  `mobile_confirmed_at` DATETIME(3) NULL,
  `mobile_was_last4` VARCHAR(191) NULL,
  `details` LONGBLOB NULL,
  `pan_hash` VARCHAR(191) NULL,
  `account_hash` VARCHAR(191) NULL,
  `placed_by_relive` TINYINT(1) NOT NULL DEFAULT 0,
  `filled_by` VARCHAR(191) NULL,
  `consent_at` DATETIME(3) NULL,
  `consent_version` VARCHAR(191) NULL,
  `sent_back_step` INT NULL,
  `sent_back_reason` TEXT NULL,
  `otp_failed_count` INT NOT NULL DEFAULT 0,
  `otp_blocked_until` DATETIME(3) NULL,
  `submitted_at` DATETIME(3) NULL,
  `approved_at` DATETIME(3) NULL,
  `agent_id` CHAR(36) NULL,
  `version` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  -- One open onboarding for each number.
  UNIQUE KEY `partner_onboardings_open_mobile_key` ((IF(`status` <> 'APPROVED', `mobile_hash`, NULL))),
  KEY `partner_onboardings_status_idx` (`status`, `created_at`),
  KEY `partner_onboardings_parent_idx` (`parent_id`),
  KEY `partner_onboardings_agent_idx` (`agent_id`),
  KEY `partner_onboardings_pan_idx` (`pan_hash`),
  KEY `partner_onboardings_account_idx` (`account_hash`),
  -- Approved, and only then, there is a partner.
  CONSTRAINT `partner_onboardings_approved_check` CHECK ((`status` = 'APPROVED') = (`agent_id` IS NOT NULL AND `approved_at` IS NOT NULL)),
  -- Nobody gets as far as an approval without the OTP.
  CONSTRAINT `partner_onboardings_confirmed_check` CHECK (`status` NOT IN ('WAITING', 'APPROVED') OR `mobile_confirmed_at` IS NOT NULL),
  CONSTRAINT `partner_onboardings_parent_id_fkey` FOREIGN KEY (`parent_id`) REFERENCES `agents` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  -- Restrict: a partner with documents is archived instead of deleted. No cascade: MySQL refuses one on a column in a check.
  CONSTRAINT `partner_onboardings_agent_id_fkey` FOREIGN KEY (`agent_id`) REFERENCES `agents` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE `partner_onboarding_photos` (
  `id` CHAR(36) NOT NULL,
  `onboarding_id` CHAR(36) NOT NULL,
  `kind` VARCHAR(191) NOT NULL,
  `content` LONGBLOB NOT NULL,
  `bytes` INT NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `partner_onboarding_photos_kind_key` (`onboarding_id`, `kind`),
  CONSTRAINT `partner_onboarding_photos_onboarding_id_fkey` FOREIGN KEY (`onboarding_id`) REFERENCES `partner_onboardings` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE `partner_onboarding_otps` (
  `id` CHAR(36) NOT NULL,
  `onboarding_id` CHAR(36) NOT NULL,
  `otp_hash` VARCHAR(191) NULL,
  `provider_ref` TEXT NULL,
  `status` ENUM('PENDING', 'USED', 'EXPIRED', 'BLOCKED') NOT NULL DEFAULT 'PENDING',
  `expires_at` DATETIME(3) NOT NULL,
  `resend_after` DATETIME(3) NOT NULL,
  `verified_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `partner_onboarding_otps_idx` (`onboarding_id`, `created_at`),
  CONSTRAINT `partner_onboarding_otps_onboarding_id_fkey` FOREIGN KEY (`onboarding_id`) REFERENCES `partner_onboardings` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE `partner_onboarding_sessions` (
  `id` CHAR(36) NOT NULL,
  `onboarding_id` CHAR(36) NOT NULL,
  `token_hash` VARCHAR(191) NOT NULL,
  `expires_at` DATETIME(3) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `partner_onboarding_sessions_token_hash_key` (`token_hash`),
  KEY `partner_onboarding_sessions_idx` (`onboarding_id`),
  CONSTRAINT `partner_onboarding_sessions_onboarding_id_fkey` FOREIGN KEY (`onboarding_id`) REFERENCES `partner_onboardings` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

CREATE TABLE `partner_onboarding_events` (
  `id` CHAR(36) NOT NULL,
  `onboarding_id` CHAR(36) NOT NULL,
  `by` VARCHAR(191) NOT NULL,
  `what` TEXT NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `partner_onboarding_events_idx` (`onboarding_id`, `created_at`),
  CONSTRAINT `partner_onboarding_events_onboarding_id_fkey` FOREIGN KEY (`onboarding_id`) REFERENCES `partner_onboardings` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;

-- The two views again, with their own words (COMPLETED, PAN_ATTEMPTED, …) in the tables' collation: without it they only compare
-- with text from a connection that uses the same one as whoever made the view (error 1267).
CREATE OR REPLACE ALGORITHM=UNDEFINED SQL SECURITY DEFINER VIEW `partner_referrals_masked` AS select `r`.`partner_id` AS `partner_id`,`r`.`id` AS `referral_id`,`r`.`qr_code_id` AS `qr_code_id`,`q`.`label` AS `qr_label`,`r`.`source` AS `source`,`r`.`created_at` AS `pan_completed_at`,(case when exists(select 1 from `credit_reports` `cr` where (`cr`.`user_id` = `r`.`referred_user_id`)) then 'COMPLETED' collate utf8mb4_unicode_ci else 'REGISTERED' collate utf8mb4_unicode_ci end) AS `referral_status`,upper(left(`u`.`first_name`,1)) AS `customer_initial`,`u`.`mobile_last4` AS `customer_mobile_last4` from ((`referrals` `r` join `users` `u` on((`u`.`id` = `r`.`referred_user_id`))) left join `qr_codes` `q` on((`q`.`id` = `r`.`qr_code_id`))) where (`r`.`partner_id` is not null);

CREATE OR REPLACE ALGORITHM=UNDEFINED SQL SECURITY DEFINER VIEW `referral_journeys` AS with `first_link` as (select `ranked`.`user_id` AS `user_id`,`ranked`.`partner_id` AS `partner_id`,`ranked`.`qr_code_id` AS `qr_code_id`,`ranked`.`landed_at` AS `landed_at`,`ranked`.`mobile_verified_at` AS `mobile_verified_at` from (select `referral_visits`.`user_id` AS `user_id`,`referral_visits`.`partner_id` AS `partner_id`,`referral_visits`.`qr_code_id` AS `qr_code_id`,`referral_visits`.`landed_at` AS `landed_at`,`referral_visits`.`mobile_verified_at` AS `mobile_verified_at`,row_number() OVER (PARTITION BY `referral_visits`.`user_id` ORDER BY `referral_visits`.`mobile_verified_at`,`referral_visits`.`landed_at`,`referral_visits`.`id` )  AS `n` from `referral_visits` where (`referral_visits`.`user_id` is not null)) `ranked` where (`ranked`.`n` = 1)), `customers` as (select `first_link`.`user_id` AS `user_id` from `first_link` union select `referrals`.`referred_user_id` AS `referred_user_id` from `referrals`) select `c`.`user_id` AS `customer_id`,`r`.`id` AS `referral_id`,(case when (`r`.`id` is not null) then `r`.`partner_id` else `v`.`partner_id` end) AS `partner_id`,`r`.`agent_user_id` AS `referrer_customer_id`,(case when (`a`.`id` is not null) then `a`.`kind` when (`r`.`agent_user_id` is not null) then 'CUSTOMER' collate utf8mb4_unicode_ci else 'UNKNOWN' collate utf8mb4_unicode_ci end) AS `referrer_type`,(case when (`r`.`id` is not null) then `r`.`qr_code_id` else `v`.`qr_code_id` end) AS `qr_code_id`,`r`.`source` AS `source`,`v`.`landed_at` AS `scanned_at`,`otp`.`first_verified_at` AS `mobile_verified_at`,coalesce(`k`.`first_attempt_at`,`p`.`profile_saved_at`) AS `pan_attempted_at`,`r`.`created_at` AS `pan_completed_at`,`rep`.`first_report_at` AS `onboarding_completed_at`,`rep`.`first_current_at` AS `report_generated_at`,coalesce(((`r`.`id` is null) and (`p`.`profile_saved_at` < `v`.`mobile_verified_at`)),false) AS `returning_customer`,(case when ((`r`.`id` is null) and (`p`.`profile_saved_at` < `v`.`mobile_verified_at`)) then 'RETURNING_CUSTOMER' collate utf8mb4_unicode_ci when ((`r`.`id` is null) and (`p`.`profile_saved_at` is not null)) then 'PAN_COMPLETED_WITHOUT_REFERRAL' collate utf8mb4_unicode_ci when (`rep`.`first_current_at` is not null) then 'REPORT_GENERATED' collate utf8mb4_unicode_ci when (`rep`.`first_report_at` is not null) then 'ONBOARDING_COMPLETED' collate utf8mb4_unicode_ci when (`r`.`id` is not null) then 'PAN_COMPLETED' collate utf8mb4_unicode_ci when (`k`.`first_attempt_at` is not null) then 'PAN_ATTEMPTED' collate utf8mb4_unicode_ci else 'MOBILE_VERIFIED' collate utf8mb4_unicode_ci end) AS `current_stage`,(case when (`r`.`id` is null) then NULL when (`rep`.`first_report_at` is not null) then 'COMPLETED' collate utf8mb4_unicode_ci else 'REGISTERED' collate utf8mb4_unicode_ci end) AS `referral_status` from (((((((`customers` `c` left join `referrals` `r` on((`r`.`referred_user_id` = `c`.`user_id`))) left join `first_link` `v` on((`v`.`user_id` = `c`.`user_id`))) left join `agents` `a` on((`a`.`id` = (case when (`r`.`id` is not null) then `r`.`partner_id` else `v`.`partner_id` end)))) left join `users` `p` on((`p`.`id` = `c`.`user_id`))) left join lateral (select min(`o`.`verified_at`) AS `first_verified_at` from `otp_transactions` `o` where ((`o`.`user_id` = `c`.`user_id`) and (`o`.`purpose` = 'LOGIN') and (`o`.`status` = 'USED'))) `otp` on(true)) left join lateral (select min(`kv`.`created_at`) AS `first_attempt_at` from `kyc_verifications` `kv` where (`kv`.`user_id` = `c`.`user_id`)) `k` on(true)) left join lateral (select min(`cr`.`retrieved_at`) AS `first_report_at`,min((case when (`cr`.`status` = 'CURRENT') then `cr`.`retrieved_at` end)) AS `first_current_at` from `credit_reports` `cr` where (`cr`.`user_id` = `c`.`user_id`)) `rep` on(true));
