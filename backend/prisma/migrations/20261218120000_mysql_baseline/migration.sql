-- relivedb as it was first made on 18 December 2026: customers, partners, referrals, reports and the logs, in one database.
-- Every time is UTC.

SET FOREIGN_KEY_CHECKS=0;

CREATE TABLE `agents` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `name` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `kind` enum('AGENT','MERCHANT') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'AGENT',
  `mobile_hash` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mobile_last4` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mobile_encrypted` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `active` tinyint(1) NOT NULL DEFAULT '1',
  `archived_at` datetime(3) DEFAULT NULL,
  `otp_failed_count` int NOT NULL DEFAULT '0',
  `otp_blocked_until` datetime(3) DEFAULT NULL,
  `public_phone` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `agents_mobile_hash_key` (`mobile_hash`),
  KEY `agents_kind_active_idx` (`kind`,`active`),
  CONSTRAINT `agents_archived_inactive` CHECK (((`archived_at` is null) or (`active` = false))),
  CONSTRAINT `agents_public_phone_format` CHECK (regexp_like(`public_phone`,_utf8mb4'^[6-9][0-9]{9}$'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `api_transactions` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `provider` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `operation` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('SUCCESS','BUSINESS_FAILURE','TECHNICAL_FAILURE','TIMEOUT') COLLATE utf8mb4_unicode_ci NOT NULL,
  `attempt` int NOT NULL DEFAULT '1',
  `idempotency_key` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `error_code` text COLLATE utf8mb4_unicode_ci,
  `duration_ms` int NOT NULL,
  `raw_response` json DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `api_transactions_provider_operation_created_at_idx` (`provider`,`operation`,`created_at`),
  KEY `api_transactions_user_id_fkey` (`user_id`),
  CONSTRAINT `api_transactions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `app_settings` (
  `key` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `value` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `updated_at` datetime(3) NOT NULL,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `audit_logs` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `event_type` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_ref` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `transaction_id` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `request_id` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `metadata` json DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `audit_logs_event_type_created_at_idx` (`event_type`,`created_at`),
  KEY `audit_logs_user_ref_created_at_idx` (`user_ref`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `credit_reports` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `bureau` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'EXPERIAN',
  `score` int NOT NULL,
  `report_json` json NOT NULL,
  `raw_response` json DEFAULT NULL,
  `loan_category` enum('WRITE_OFF','NPA','OTHER') COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dpd_days` json DEFAULT NULL,
  `status` enum('CURRENT','NO_RECORD') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'CURRENT',
  `provider_ref` text COLLATE utf8mb4_unicode_ci,
  `idempotency_key` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `retrieved_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `expires_at` datetime(3) NOT NULL,
  `pdf` longblob,
  `pdf_saved_at` datetime(3) DEFAULT NULL,
  `insight_en` json DEFAULT NULL,
  `insight_en_hash` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `insight_hi` json DEFAULT NULL,
  `insight_hi_hash` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `credit_reports_idempotency_key_key` (`idempotency_key`),
  KEY `credit_reports_user_id_status_expires_at_idx` (`user_id`,`status`,`expires_at`),
  CONSTRAINT `credit_reports_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `error_logs` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `code` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `message` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `request_id` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `user_ref` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `metadata` json DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `error_logs_code_created_at_idx` (`code`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `kyc_verifications` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `pan_hash` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `pan_last4` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `pan_encrypted` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `name_on_pan` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dob_on_pan` date DEFAULT NULL,
  `status` enum('VERIFIED','FAILED','MANUAL_REVIEW','UNVERIFIED') COLLATE utf8mb4_unicode_ci NOT NULL,
  `provider_ref` text COLLATE utf8mb4_unicode_ci,
  `failure_reason` text COLLATE utf8mb4_unicode_ci,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `verified_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `kyc_verifications_user_id_created_at_idx` (`user_id`,`created_at`),
  CONSTRAINT `kyc_verifications_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `onboarding_journeys` (
  `user_ref` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mobile_last4` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'IN_PROGRESS',
  `current_step` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_event` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_outcome` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `identity_source` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `pan_last4` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `alt_mobile_last4` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `bureau` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `otp_sends` int NOT NULL DEFAULT '0',
  `otp_failures` int NOT NULL DEFAULT '0',
  `pan_attempts` int NOT NULL DEFAULT '0',
  `report_attempts` int NOT NULL DEFAULT '0',
  `started_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `last_activity_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `completed_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`user_ref`),
  KEY `onboarding_journeys_status_last_activity_at_idx` (`status`,`last_activity_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `otp_transactions` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `partner_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `otp_hash` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `provider_ref` text COLLATE utf8mb4_unicode_ci,
  `purpose` enum('LOGIN','BUREAU_MOBILE') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'LOGIN',
  `target_mobile_encrypted` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` enum('PENDING','USED','EXPIRED','BLOCKED') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'PENDING',
  `expires_at` datetime(3) NOT NULL,
  `resend_after` datetime(3) NOT NULL,
  `verified_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `otp_transactions_user_id_created_at_idx` (`user_id`,`created_at`),
  KEY `otp_transactions_partner_id_created_at_idx` (`partner_id`,`created_at`),
  CONSTRAINT `otp_transactions_partner_id_fkey` FOREIGN KEY (`partner_id`) REFERENCES `agents` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `otp_transactions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `qr_codes` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `partner_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `label` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `is_default` tinyint(1) NOT NULL DEFAULT '0',
  `archived_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `qr_codes_id_partner_key` (`id`,`partner_id`),
  UNIQUE KEY `qr_codes_one_default_key` (`partner_id`,(if(`is_default`,1,NULL))),
  UNIQUE KEY `qr_codes_partner_label_key` (`partner_id`,(if((`archived_at` is null),`label`,NULL))),
  CONSTRAINT `qr_codes_partner_id_fkey` FOREIGN KEY (`partner_id`) REFERENCES `agents` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `qr_codes_default_not_archived` CHECK (((0 = `is_default`) or (`archived_at` is null))),
  CONSTRAINT `qr_codes_label_length` CHECK ((char_length(trim(`label`)) between 1 and 40))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `referral_visits` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `device_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `partner_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `qr_code_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `landed_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `otp_requested_at` datetime(3) DEFAULT NULL,
  `mobile_verified_at` datetime(3) DEFAULT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `scan_lat` double DEFAULT NULL,
  `scan_lng` double DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `referral_visits_id_partner_key` (`id`,`partner_id`),
  KEY `referral_visits_partner_landed_idx` (`partner_id`,`landed_at`),
  KEY `referral_visits_qr_landed_idx` (`qr_code_id`,`landed_at`),
  KEY `referral_visits_landed_idx` (`landed_at`),
  KEY `referral_visits_qr_code_fkey` (`qr_code_id`,`partner_id`),
  KEY `referral_visits_user_id_fkey` (`user_id`),
  CONSTRAINT `referral_visits_partner_id_fkey` FOREIGN KEY (`partner_id`) REFERENCES `agents` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `referral_visits_qr_code_fkey` FOREIGN KEY (`qr_code_id`, `partner_id`) REFERENCES `qr_codes` (`id`, `partner_id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `referral_visits_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `referral_visits_scan_location` CHECK (((`scan_lat` is null) = (`scan_lng` is null))),
  CONSTRAINT `referral_visits_stage_order` CHECK ((((`otp_requested_at` is null) or (`otp_requested_at` >= `landed_at`)) and ((`mobile_verified_at` is null) or (`mobile_verified_at` >= `landed_at`))))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `referrals` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `referred_user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `agent_user_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `agent_mobile_hash` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `agent_mobile_encrypted` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `agent_mobile_last4` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source` enum('QR','MANUAL') COLLATE utf8mb4_unicode_ci NOT NULL,
  `scan_lat` double DEFAULT NULL,
  `scan_lng` double DEFAULT NULL,
  `scan_accuracy_m` int DEFAULT NULL,
  `scan_address` text COLLATE utf8mb4_unicode_ci,
  `scan_place_label` text COLLATE utf8mb4_unicode_ci,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `partner_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `qr_code_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `visit_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `referrals_referred_user_id_key` (`referred_user_id`),
  UNIQUE KEY `referrals_visit_id_key` (`visit_id`),
  KEY `referrals_agent_user_id_created_at_idx` (`agent_user_id`,`created_at`),
  KEY `referrals_agent_mobile_hash_idx` (`agent_mobile_hash`),
  KEY `referrals_partner_created_idx` (`partner_id`,`created_at`),
  KEY `referrals_qr_code_idx` (`qr_code_id`),
  KEY `referrals_created_at_idx` (`created_at`),
  KEY `referrals_qr_code_fkey` (`qr_code_id`,`partner_id`),
  KEY `referrals_visit_fkey` (`visit_id`,`partner_id`),
  CONSTRAINT `referrals_agent_user_id_fkey` FOREIGN KEY (`agent_user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `referrals_partner_id_fkey` FOREIGN KEY (`partner_id`) REFERENCES `agents` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `referrals_qr_code_fkey` FOREIGN KEY (`qr_code_id`, `partner_id`) REFERENCES `qr_codes` (`id`, `partner_id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `referrals_referred_user_id_fkey` FOREIGN KEY (`referred_user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `referrals_visit_fkey` FOREIGN KEY (`visit_id`, `partner_id`) REFERENCES `referral_visits` (`id`, `partner_id`) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `sessions` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `partner_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `token_hash` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `revoked_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `sessions_token_hash_key` (`token_hash`),
  KEY `sessions_user_id_expires_at_idx` (`user_id`,`expires_at`),
  KEY `sessions_partner_id_expires_at_idx` (`partner_id`,`expires_at`),
  CONSTRAINT `sessions_partner_id_fkey` FOREIGN KEY (`partner_id`) REFERENCES `agents` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `sessions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `support_requests` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `topic` enum('OPTIONS','LENDER_DISCUSSION','NOTICE') COLLATE utf8mb4_unicode_ci NOT NULL,
  `account_label` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `question` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `preferred_time` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `preferred_language` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('NEW','CONTACTED','CLOSED') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'NEW',
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `support_requests_status_created_at_idx` (`status`,`created_at`),
  KEY `support_requests_user_id_fkey` (`user_id`),
  CONSTRAINT `support_requests_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `user_consents` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `purpose` enum('LOGIN','CREDIT_REPORT','MARKETING') COLLATE utf8mb4_unicode_ci NOT NULL,
  `version` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` enum('GRANTED','WITHDRAWN') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'GRANTED',
  `granted_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `withdrawn_at` datetime(3) DEFAULT NULL,
  `ip_address` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `user_agent` text COLLATE utf8mb4_unicode_ci,
  PRIMARY KEY (`id`),
  KEY `user_consents_user_id_purpose_granted_at_idx` (`user_id`,`purpose`,`granted_at`),
  CONSTRAINT `user_consents_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `users` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mobile_hash` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mobile` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `mobile_last4` varchar(191) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mobile_encrypted` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `bureau_mobile_encrypted` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `bureau_mobile_last4` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `referral_code` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `status` enum('ACTIVE','BLOCKED') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'ACTIVE',
  `failed_otp_window` int NOT NULL DEFAULT '0',
  `blocked_until` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL,
  `first_name` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `last_name` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `email` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `date_of_birth` date DEFAULT NULL,
  `profile_source` enum('NSDL','MANUAL_UNVERIFIED') COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `profile_verified` tinyint(1) NOT NULL DEFAULT '0',
  `profile_saved_at` datetime(3) DEFAULT NULL,
  `first_name_hi` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `last_name_hi` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `name_hi_source` varchar(191) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `concerns` json DEFAULT NULL,
  `concern_text_encrypted` text COLLATE utf8mb4_unicode_ci,
  PRIMARY KEY (`id`),
  UNIQUE KEY `users_mobile_hash_key` (`mobile_hash`),
  UNIQUE KEY `users_referral_code_key` (`referral_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE ALGORITHM=UNDEFINED SQL SECURITY DEFINER VIEW `partner_referrals_masked` AS select `r`.`partner_id` AS `partner_id`,`r`.`id` AS `referral_id`,`r`.`qr_code_id` AS `qr_code_id`,`q`.`label` AS `qr_label`,`r`.`source` AS `source`,`r`.`created_at` AS `pan_completed_at`,(case when exists(select 1 from `credit_reports` `cr` where (`cr`.`user_id` = `r`.`referred_user_id`)) then 'COMPLETED' else 'REGISTERED' end) AS `referral_status`,upper(left(`u`.`first_name`,1)) AS `customer_initial`,`u`.`mobile_last4` AS `customer_mobile_last4` from ((`referrals` `r` join `users` `u` on((`u`.`id` = `r`.`referred_user_id`))) left join `qr_codes` `q` on((`q`.`id` = `r`.`qr_code_id`))) where (`r`.`partner_id` is not null);

CREATE ALGORITHM=UNDEFINED SQL SECURITY DEFINER VIEW `referral_journeys` AS with `first_link` as (select `ranked`.`user_id` AS `user_id`,`ranked`.`partner_id` AS `partner_id`,`ranked`.`qr_code_id` AS `qr_code_id`,`ranked`.`landed_at` AS `landed_at`,`ranked`.`mobile_verified_at` AS `mobile_verified_at` from (select `referral_visits`.`user_id` AS `user_id`,`referral_visits`.`partner_id` AS `partner_id`,`referral_visits`.`qr_code_id` AS `qr_code_id`,`referral_visits`.`landed_at` AS `landed_at`,`referral_visits`.`mobile_verified_at` AS `mobile_verified_at`,row_number() OVER (PARTITION BY `referral_visits`.`user_id` ORDER BY `referral_visits`.`mobile_verified_at`,`referral_visits`.`landed_at`,`referral_visits`.`id` )  AS `n` from `referral_visits` where (`referral_visits`.`user_id` is not null)) `ranked` where (`ranked`.`n` = 1)), `customers` as (select `first_link`.`user_id` AS `user_id` from `first_link` union select `referrals`.`referred_user_id` AS `referred_user_id` from `referrals`) select `c`.`user_id` AS `customer_id`,`r`.`id` AS `referral_id`,(case when (`r`.`id` is not null) then `r`.`partner_id` else `v`.`partner_id` end) AS `partner_id`,`r`.`agent_user_id` AS `referrer_customer_id`,(case when (`a`.`id` is not null) then `a`.`kind` when (`r`.`agent_user_id` is not null) then 'CUSTOMER' else 'UNKNOWN' end) AS `referrer_type`,(case when (`r`.`id` is not null) then `r`.`qr_code_id` else `v`.`qr_code_id` end) AS `qr_code_id`,`r`.`source` AS `source`,`v`.`landed_at` AS `scanned_at`,`otp`.`first_verified_at` AS `mobile_verified_at`,coalesce(`k`.`first_attempt_at`,`p`.`profile_saved_at`) AS `pan_attempted_at`,`r`.`created_at` AS `pan_completed_at`,`rep`.`first_report_at` AS `onboarding_completed_at`,`rep`.`first_current_at` AS `report_generated_at`,coalesce(((`r`.`id` is null) and (`p`.`profile_saved_at` < `v`.`mobile_verified_at`)),false) AS `returning_customer`,(case when ((`r`.`id` is null) and (`p`.`profile_saved_at` < `v`.`mobile_verified_at`)) then 'RETURNING_CUSTOMER' when ((`r`.`id` is null) and (`p`.`profile_saved_at` is not null)) then 'PAN_COMPLETED_WITHOUT_REFERRAL' when (`rep`.`first_current_at` is not null) then 'REPORT_GENERATED' when (`rep`.`first_report_at` is not null) then 'ONBOARDING_COMPLETED' when (`r`.`id` is not null) then 'PAN_COMPLETED' when (`k`.`first_attempt_at` is not null) then 'PAN_ATTEMPTED' else 'MOBILE_VERIFIED' end) AS `current_stage`,(case when (`r`.`id` is null) then NULL when (`rep`.`first_report_at` is not null) then 'COMPLETED' else 'REGISTERED' end) AS `referral_status` from (((((((`customers` `c` left join `referrals` `r` on((`r`.`referred_user_id` = `c`.`user_id`))) left join `first_link` `v` on((`v`.`user_id` = `c`.`user_id`))) left join `agents` `a` on((`a`.`id` = (case when (`r`.`id` is not null) then `r`.`partner_id` else `v`.`partner_id` end)))) left join `users` `p` on((`p`.`id` = `c`.`user_id`))) left join lateral (select min(`o`.`verified_at`) AS `first_verified_at` from `otp_transactions` `o` where ((`o`.`user_id` = `c`.`user_id`) and (`o`.`purpose` = 'LOGIN') and (`o`.`status` = 'USED'))) `otp` on(true)) left join lateral (select min(`kv`.`created_at`) AS `first_attempt_at` from `kyc_verifications` `kv` where (`kv`.`user_id` = `c`.`user_id`)) `k` on(true)) left join lateral (select min(`cr`.`retrieved_at`) AS `first_report_at`,min((case when (`cr`.`status` = 'CURRENT') then `cr`.`retrieved_at` end)) AS `first_current_at` from `credit_reports` `cr` where (`cr`.`user_id` = `c`.`user_id`)) `rep` on(true));

SET FOREIGN_KEY_CHECKS=1;
