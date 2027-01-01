# Relive referral ecosystem: database design

**Since 2027** the tables are in MySQL and some are merged (profiles in `users`, partner logins in `sessions` and `otp_transactions`): `backend/prisma/schema.prisma` is what counts. The SQL below is the Postgres of that time.

**Status:** final design, awaiting approval (5 December 2026). Decisions D1–D7 are adopted (section 12). Nothing in this document has been applied to any database.

**After approval:**
- Implementation goes to a Neon branch (staging), never to production.
- Running a migration or the tests against production needs your explicit approval each time. So does any deploy.

While writing this, the live database was only read: table names, columns and row counts, no customer data.

**Tested on a throwaway database:** every SQL block below was run end to end on a temporary in-memory Postgres (PGlite), built from this repo's migrations and seeded with one example of each case. That run covered:
- the migration, and running the backfill a second time
- the views, and all 11 analytics queries
- 16 kinds of bad data, each of which the constraints rejected
- deleting a partner with no history
- the scan retention statement
- the checks in 10.2
- the rollback, and applying the migration again afterwards

---

## 0. Changes since the draft

| Change | Why |
|---|---|
| Decisions D1–D7 adopted as recommended (section 12) | Your review |
| Only two partner kinds: `AGENT` and `MERCHANT` | Your scope. Adding a kind later is one statement (section 11). |
| Removed the visit "channel" (QR or shared link). Every visit now belongs to a QR code; a shared link counts against the partner's default QR. | It was unrequested extra functionality. A column can bring it back later without touching existing data. |
| Milestones renamed to yours: **QR scan, mobile verification, PAN completion, onboarding completion, credit report generation.** "Registration" now means PAN completion. | Your wording. |
| Deleting a partner (D3): archived if it has any scans or referrals. Otherwise it's deleted, together with its unused QR codes. | Every partner has a default QR code, so "no QR codes" could never be true. |
| Scan retention (D4): after 24 months a scan is **anonymised** (unlinked from the customer and the phone), not deleted. | Deleting old scans would erase historical scan counts and trends, which you want kept. |
| Super Admin performance query (8.3) shows agents and merchants together, archived partners included, with a status column. | "Consolidated view" and "preserve historical analytics when partners are archived". |
| **Clarification 1:** the device id is a random id with no fingerprinting. Unique scans count the device if known, else the customer, else the visit. **Changed 5 Dec, after the staging click-through:** a scan keeps its device id when it is linked to a customer (it used to be cleared), so signing in no longer makes the same browser count as a second unique visitor. It's still cleared after 24 months (D4). | Avoid unnecessary personal information (section 5.3); accurate unique counts (your review of the click-through) |
| **Clarification 2:** the exact fields and events for onboarding completion and credit report generation are named, and kept as separate milestones | Section 2 |
| **Clarification 3:** attribution is **first touch**: the partner of the first QR visit the customer signed in on. It's fixed on the server; later scans, typed codes and direct visits can't change it. This replaces the approved D6, which credited whichever partner the browser carried at PAN completion. | Your instruction (section 7.1) |
| Pamphlets are created by merchants. Super Admin sees every pamphlet's performance but doesn't create pamphlets. | Not required; agents keep their single default QR code |
| **5 Dec, after the click-through: a merchant's mobile number is private.** It's used only to sign in (and as a typed referral code). Customers get a merchant's name only. A new optional `agents.public_phone` is the number printed on their pamphlets; with none, no number is printed. Staff or the merchant can set or remove it. An agent's number is still shown, since it is their printed referral code. | Your review of the click-through (section 9) |
| **5 Dec: returning customers counted apart.** "Mobile verification" for a partner counts new customers only. Customers already registered with Relive when they signed in on a partner's scan are a separate figure, and (as before) never credited. First-touch rules are unchanged. | Your review of the click-through (sections 2 and 7.1) |
| **5 Dec: the admin list's All tab includes archived partners,** so it matches its count. They show as Archived, with their numbers. | Your review of the click-through |
| **5 Dec: merchants can delete pamphlets.** An unused one is deleted; one with scans or referrals is archived, keeping its numbers. Printed copies still count, on the main QR code. The main QR code can't be deleted. | Your request |
| **7 Dec: staff and merchants get their own address.** `admin.relive.co.in` is the admin page, and `admin.relive.co.in/merchant` the merchant sign-in and dashboard; customers stay on `relive.co.in`, where every QR code points (even one made on the admin address). One deployment serves both: `frontend/proxy.ts` routes by address (the admin address sends customer pages to `relive.co.in`; `relive.co.in` keeps serving `/admin/agents` and `/merchant`, so nobody is locked out while the new address is set up). Production needs DNS and TLS for `admin.relive.co.in`, its front server passing the visitor's Host (and X-Forwarded-Proto) to the web app, and both addresses in `FRONTEND_ORIGIN`. | Your request |
| **7 Dec: onboarded customers are split by loan category:** write-off, NPA or other, from their credit report (see section 2). Staff see the counts and each customer's category; merchants see the counts only. | Your request; visibility as you chose |
| **23 Dec: each partner has their own page in the admin,** opened by clicking them (`?partner=<id>`; it replaces the numbers dialog). It shows everything the merchant sees on `/merchant`, plus staff-only data: scans and registrations per day for the last 30 days (Indian time), each customer's loan category, or why they have no report yet (no credit record, details that didn't match, a technical error: from their latest fetch in `api_transactions`), scans per city and state, never coordinates on screen since 28 Dec (`services/geocode.ts`: only coordinates rounded to about 1 km are sent), last scan and last sign-in. Customers stay masked, and staff still don't create or delete pamphlets. No database change. | Your request |
| **5 Dec: each scan keeps a rough location** (`referral_visits.scan_lat`, `scan_lng`), if the customer allows it: rounded to about 100 m, staff only, cleared after 24 months (D4). Until now a location was kept only for customers who registered, on `referrals`. | Your request: see where scans happen, not only registrations |

---

## 1. Summary

1. **Two partner kinds, one table.** The existing `agents` table gets `kind` = `AGENT` or `MERCHANT`. Existing agents become `AGENT` with nothing else changing. Super Admin adds merchants, who sign in with their own OTP login. QR links, referral checks and the "Referred by" line already work off this table, so merchants get them without code changes.
2. **`referrals` keeps its current meaning:** one row per customer who completed the PAN step with a referrer, and only one per customer. It gains three columns that link the row to the partner, the QR code and the scan, instead of matching the referrer by mobile number. Existing columns are not changed.
3. **Scans live in a new table (`referral_visits`) and never count as referrals.** Each milestone has its own timestamp.
4. **Customer progress is read, not copied.** PAN, onboarding and report milestones come from the tables that already record them, through a view. No customer data is duplicated.
5. **Partner login is separate.** Merchant OTPs and sessions have their own tables and cookie and never touch customer tables.
6. **History is never lost.** A partner with history is archived, not deleted (the database refuses the delete). Archived partners stay in every analytics query.
7. **The migration only adds things.** The code running today keeps working on the migrated database.

---

## 2. Milestones and metrics

**Milestones** (tracked separately; a later milestone never makes an earlier one count twice):

| Milestone | Counted when | Recorded in |
|---|---|---|
| 1. **QR scan** | The landing page opens from a QR code or referral link | `referral_visits.landed_at` (new) |
| 2. **Mobile verification** | The customer enters the right OTP | `referral_visits.mobile_verified_at` + `user_id` (new); first login time from `otp_transactions` |
| 3. **PAN completion** (= **registration**, a successful referral) | The PAN is verified, or name and date of birth are saved. Same moment a referral is recorded today | `referrals.created_at` (existing) |
| 4. **Onboarding completion** | The customer reaches the dashboard: a credit report, or a confirmed "no credit history" | `min(credit_reports.retrieved_at)` over the customer's rows of **any** status (existing) |
| 5. **Credit report generated** | A bureau returned a real report | `min(credit_reports.retrieved_at)` over the customer's rows with `status = 'CURRENT'` (existing) |

**Exactly where milestones 4 and 5 come from.** Both read the existing `credit_reports` table:

- **Which events write it.** Only two:
  - `POST /api/v1/credit/report` (`app.ts`, `creditReport.create` with `status: "CURRENT"`): a bureau returned a report.
  - `POST /api/v1/credit/no-history` (`app.ts`, `creditReport.create` with `status: "NO_RECORD"`): both bureaus said "no record" and the customer confirmed they have no other number.
- **It matches the app's own rule.** "Onboarding complete" is the same test the app uses to send a customer to the dashboard: `getWorkflow` returns stage `DASHBOARD` as soon as any `credit_reports` row exists (`services/workflow.ts`).
- **The timestamps never change.** `retrieved_at` is set when the row is inserted and never updated, and the app never deletes these rows. Erasing a customer deletes them along with the customer.
- **The milestones stay separate.** A "no credit history" customer reaches milestone 4 but not 5. If they later get a report through another mobile number, milestone 5 gets its own later time. A refreshed report adds a new row, but the earliest one still sets the milestone.

**Onboarded, by loan category** (7 Dec). Each onboarded customer is counted once, by their worst loan in their latest credit report:

- **Write-off:** any loan written off. Experian `Written_off_Settled_Status` 02, 04, 06 or 08, or a written-off amount; CRIF "Written Off" / "Write Off" in the status, or a write-off amount.
- **NPA:** otherwise, an open loan whose latest reported month is 90+ days past due, or classed sub-standard, doubtful or loss (Experian B/D/L, CRIF SUB/DBT/LSS).
- **Settled loans** (Experian 03 or 09, CRIF "Settled") are never Other: **Write-off** if the loan was ever 90+ days past due in its reported history (after settling it shows 0), otherwise **NPA**. The waived (written-off) amount of a settlement doesn't decide it. Your decision, 7 Dec.
- **Other:** everything else, including "no credit history".

It's worked out when the report is fetched (`services/bureau.ts`) and stored for **every** customer's report, referred or not, in its own column: `credit_reports.loan_category` (enum `LoanCategory`: `WRITE_OFF`, `NPA`, `OTHER`), added by migration `20261207120000_credit_report_loan_category` (rollback next to the other one). Beside it, `credit_reports.dpd_days` (JSONB) keeps each loan's days past due as the rule saw them: `[{ loan, open, dpd_now, dpd_highest, month }]`, where `dpd_now` is the latest reported month and `dpd_highest` the highest ever reported (null when the bureau gave no number); `[]` for no credit history. Write-off and settled checks read every loan; the NPA check reads every open loan. The migration sets "no credit history" reports to `OTHER`; older reports get theirs from `npm run backfill-loan-category -w backend`, which re-reads the stored bureau answer and doesn't call the bureau again. To read it: `SELECT loan_category, count(*) FROM credit_reports GROUP BY 1`.

**Drop-off checkpoints** between the milestones (for "where do people stop"; not milestones):

| Checkpoint | Recorded in |
|---|---|
| Login started: mobile number entered, OTP requested | `referral_visits.otp_requested_at` (new) |
| PAN attempted: a PAN or details submitted, whether or not accepted | First `kyc_verifications` / `user_profiles` row (existing) |

**Metric rules:**
- **A scan is never a referral.** A referral exists only from PAN completion onward, as today.
- **Unique scans** count the phone (`device_id`) if known, otherwise the customer, otherwise the visit. **Scans** count page visits.
- **Mobile verification counts new customers only:** people not yet registered with Relive (no `user_profiles` row before they signed in on the partner's scan). Returning customers are counted separately and are never credited (7.1).
- **Registrations include customers who typed a partner's number** instead of scanning. So "scan → registration %" uses QR registrations only (`source = 'QR'`).
- **A QR scan is the landing page opening.** The system can't see a scan that never opens the page (D7).
- **Two kinds of report.**
  - **Activity** counts each milestone on the day it happened, for totals and trends.
  - **Cohort** follows the people who scanned in a period, for funnel conversion.

---

## 3. What exists today, and what changes

- **`agents`**: name, mobile (hashed, last 4, encrypted) and an active flag. 2 rows live.
- **`referrals`**: one per customer, with the referrer's number, the referrer's customer account (if any), the source (QR or MANUAL) and where the QR was scanned. 2 rows live, both typed.
- **How a referral is credited today:** by matching numbers. A referral counts for an agent if its number matches the agent's and it was made after the agent was added.
- **QR links** look like `/?login=1&ref=<agent id>`, sometimes with `&loc=<place>`.
- **The audit database (`relive_audit`) is a separate database.** It tracks onboarding steps, but Postgres can't join across databases, so it isn't used for referral analytics. It stays as it is.
- **Finding 1, resolved by D1.** Both live referrals were made when their number belonged to an active agent. That agent was later deleted and added again, so today's count skips both. The backfill credits them to the agent who holds that number now.
- **Finding 2, resolved by D3 and the new `partner_id` column.** Deleting an agent today removes the attribution of its referrals. From now on, referrals are linked by id, and partners with history are archived instead.

---

## 4. ER diagram

New tables and columns are marked **NEW**. Tables without a marker are existing and unchanged, apart from what section 5 lists.

```mermaid
erDiagram
    agents ||--o{ qr_codes : "owns"
    agents ||--o{ referral_visits : "is scanned for"
    agents |o--o{ referrals : "is credited with"
    agents ||--o{ partner_otp_transactions : "logs in with"
    agents ||--o{ partner_sessions : "is signed in as"
    qr_codes ||--o{ referral_visits : "is scanned as"
    qr_codes |o--o{ referrals : "converts into"
    referral_visits |o--o| referrals : "converts into"
    users |o--o{ referral_visits : "verifies mobile during"
    users ||--o| referrals : "is referred (one first referrer)"
    users |o--o{ referrals : "refers (customer referrer)"
    users ||--o| user_profiles : "has"
    users ||--o{ otp_transactions : "verifies with"
    users ||--o{ kyc_verifications : "submits PAN"
    users ||--o{ credit_reports : "receives"

    agents {
        uuid id PK
        text name
        PartnerKind kind "NEW: AGENT or MERCHANT"
        text mobile_hash UK
        text mobile_last4
        text mobile_encrypted
        boolean active
        timestamptz archived_at "NEW"
        int otp_failed_count "NEW"
        timestamptz otp_blocked_until "NEW"
        timestamptz created_at
    }
    qr_codes {
        uuid id PK "NEW TABLE"
        uuid partner_id FK
        text label
        boolean is_default
        timestamptz archived_at
        timestamptz created_at
    }
    referral_visits {
        uuid id PK "NEW TABLE: made by the browser"
        uuid device_id
        uuid partner_id FK
        uuid qr_code_id FK
        timestamptz landed_at "QR scan"
        timestamptz otp_requested_at
        timestamptz mobile_verified_at "mobile verification"
        uuid user_id FK
    }
    referrals {
        uuid id PK
        uuid referred_user_id FK,UK
        uuid agent_user_id FK "customer referrer"
        uuid partner_id FK "NEW"
        uuid qr_code_id FK "NEW"
        uuid visit_id FK,UK "NEW"
        ReferralSource source
        text agent_mobile_hash
        text agent_mobile_last4
        text agent_mobile_encrypted
        text scan_place_label
        timestamptz created_at "PAN completion"
    }
    partner_otp_transactions {
        uuid id PK "NEW TABLE"
        uuid partner_id FK
        text otp_hash
        text provider_ref
        OtpStatus status
        timestamptz expires_at
        timestamptz resend_after
        timestamptz verified_at
        timestamptz created_at
    }
    partner_sessions {
        uuid id PK "NEW TABLE"
        uuid partner_id FK
        text token_hash UK
        timestamptz expires_at
        timestamptz revoked_at
        timestamptz created_at
    }
    users {
        uuid id PK
        text mobile_hash UK
        text mobile_last4
    }
    user_profiles {
        uuid user_id FK,UK
        text first_name
        timestamptz created_at
    }
    otp_transactions {
        uuid user_id FK
        OtpPurpose purpose
        OtpStatus status
        timestamptz verified_at
    }
    kyc_verifications {
        uuid user_id FK
        KycStatus status
        timestamptz created_at
    }
    credit_reports {
        uuid user_id FK
        ReportStatus status
        timestamptz retrieved_at "onboarding completion / report"
    }
```

**Views:** `referral_journeys` (one row per referred customer, every milestone) and `partner_referrals_masked` (what a merchant may see). See 5.8.

---

## 5. Tables

The table is still named `agents` because renaming it would break the live code. In this document, "partner" means a row in `agents`, whether agent or merchant.

### 5.1 `agents` (existing, modified): agents and merchants

| Column | Type | Null | Change | Notes |
|---|---|---|---|---|
| id | uuid | no | | Primary key. Goes into QR links (`ref=`). |
| name | text | no | | Agent's or shop's name. Shown as "Referred by". |
| kind | `PartnerKind` | no | **NEW**, default `AGENT` | `AGENT` or `MERCHANT`. Existing rows become `AGENT`. |
| mobile_hash | text | no | | Unique. Used for merchant login and typed referral codes. |
| mobile_last4 | text | no | | |
| mobile_encrypted | text | no | | AES-256-GCM. |
| active | boolean | no | | False: QR code and number stop earning referrals; a merchant can't log in. |
| archived_at | timestamptz | yes | **NEW** | Set instead of deleting a partner with history (D3). Listed as Archived, with its numbers; kept in analytics. |
| otp_failed_count | integer | no | **NEW**, default 0 | Merchant-login lockout counter. |
| otp_blocked_until | timestamptz | yes | **NEW** | 15-minute lock after 3 wrong OTPs. |
| public_phone | text | yes | **NEW** | A merchant's optional contact number, printed on their pamphlets. Never their sign-in number unless they choose it. Plain text: it's meant to be public. |
| created_at | timestamptz | no | | |

- Constraints: `UNIQUE (mobile_hash)` (existing); `CHECK (archived_at IS NULL OR active = false)`; `public_phone` is a 10-digit Indian mobile number.
- A merchant's `mobile_*` columns are never sent to customers: the referral endpoints return a merchant's name only. An agent's number is returned, since it is their referral code.
- Index: `(kind, active)`.
- Login rule (in code): only `kind = 'MERCHANT'`, `active` and not archived. Agents don't log in.
- Re-adding an archived partner's number brings back the same row (same id), so its history reconnects.
- If an agent is later changed into a merchant (or back), their whole history moves with them.

### 5.2 `qr_codes` (new): one row per QR code or pamphlet

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | Primary key. Goes into the QR link as `&qr=<id>`. |
| partner_id | uuid | no | References `agents(id)`. Deleted with the partner, which the database only allows when no scan or referral uses this QR code. |
| label | text | no | "Counter", "Flyer", "Visiting card". 1–40 characters, unique per partner ignoring case among pamphlets that aren't archived. |
| is_default | boolean | no | Exactly one per partner. Links without `&qr=` count against it: every code printed so far, and shared links. |
| archived_at | timestamptz | yes | Set when a merchant deletes a pamphlet that has scans or referrals (an unused one is deleted). Hidden from their list; its past numbers stay in the totals; new scans of printed copies count on the default QR. A default QR can't be archived. |
| created_at | timestamptz | no | |

- Constraints:
  - `UNIQUE (id, partner_id)`, so other tables can require that a QR belongs to the same partner
  - unique `(partner_id, lower(label))` among rows not archived, so a deleted pamphlet's label can be used again
  - one default per partner, enforced by a partial unique index
  - a default QR can't be archived
  - the label isn't blank
- New QR link: `/?login=1&ref=<partner id>&qr=<qr code id>`. Old links keep working.

### 5.3 `referral_visits` (new): one row per QR scan

| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | Primary key, **made by the customer's browser** when the landing page opens. A refresh sends the same id, so it isn't counted twice. |
| device_id | uuid | yes | Random anonymous id, used only to count unique scans (D5). Kept when the scan is linked to a customer; cleared after 24 months (D4). |
| partner_id | uuid | no | References `agents(id)`; deleting the partner is refused. |
| qr_code_id | uuid | no | `(qr_code_id, partner_id)` references `qr_codes(id, partner_id)`. |
| landed_at | timestamptz | no | **QR scan** milestone. Server time. |
| otp_requested_at | timestamptz | yes | "Login started" checkpoint. |
| mobile_verified_at | timestamptz | yes | **Mobile verification** milestone: the signed-in customer was linked to this visit. |
| user_id | uuid | yes | References `users(id)`; set to null if the customer is deleted. Set once, only after OTP verification. Cleared after 24 months (D4). |
| scan_lat, scan_lng | double precision | yes | Where the QR code was scanned, if the customer allowed location. **Rounded to 3 decimals (about 100 m)** by the server; readings less accurate than 1 km are refused. Sent once the phone answers, after the scan; the first reading stays. Staff only. Cleared after 24 months (D4). |

- Constraints:
  - `UNIQUE (id, partner_id)`
  - `scan_lat` and `scan_lng` are both set or both null
  - `CHECK (user_id IS NULL OR mobile_verified_at IS NOT NULL)`
  - stage timestamps can't come before `landed_at`
- Indexes: `(partner_id, landed_at)`, `(qr_code_id, landed_at)`, `(landed_at)`, and `(user_id)` where it isn't null.
- No IP address, user agent, name or mobile number is stored. The location is rounded so it can tell shops and areas apart, not pinpoint anyone.

**How the device id works (D5):**

- **What it is.** The browser makes it with `crypto.randomUUID()` the first time a QR page opens, and keeps it in local storage under one key. Nothing is read from the device (no fingerprinting: no user agent, screen size, fonts, canvas or IP). Clearing site data gives a new id. If storage is blocked, the scan is counted without one.
- **What it's used for.** Only counting: unique scans = distinct `coalesce(device_id, user_id, id)`, which counts the phone if known, otherwise the customer, otherwise the visit. It's never used to identify anyone, credit a partner, link scans or reject a request.
- **Kept when a scan is linked to a customer** (changed 5 Dec). Clearing it made a phone that scanned anonymously and then signed in count as two unique visitors. The id is random and stays inside `referral_visits`; it's cleared with the customer link after 24 months (D4), and erasing a customer leaves only the anonymous id.
- **Deduplication never blocks a customer.**
  - A refresh sends the same scan id (stored per browser tab), and the insert just does nothing on a repeat.
  - Registration doesn't depend on scan rows at all; if the scan was never recorded, the referral is still saved.
  - Two people on one phone each register and are each credited.

### 5.4 `referrals` (existing, modified): one row per registration

| Column | Type | Null | Change | Notes |
|---|---|---|---|---|
| id | uuid | no | | |
| referred_user_id | uuid | no | | The customer. **Unique: one first referrer per customer.** |
| agent_user_id | uuid | yes | | The referrer's customer account, if any (customer-to-customer referrals, as today). |
| partner_id | uuid | yes | **NEW** | The agent or merchant credited, fixed at PAN completion. Deleting that partner is refused. |
| qr_code_id | uuid | yes | **NEW** | The QR code the customer came through. |
| visit_id | uuid | yes | **NEW** | The scan that converted. Unique. |
| source | `ReferralSource` | no | | `QR` or `MANUAL` (typed), as today. |
| agent_mobile_hash / _last4 / _encrypted | text | | | The referrer's number at the time. Still written, for compatibility and audit. |
| scan_lat, scan_lng, scan_accuracy_m, scan_address, scan_place_label | | yes | | Unchanged. Staff only. |
| created_at | timestamptz | no | | **PAN completion** milestone (registration). |

- Constraints:
  - New:
    - `partner_id` references `agents(id)`, and deleting that partner is refused
    - `(qr_code_id, partner_id)` references `qr_codes(id, partner_id)`, so the QR belongs to the credited partner
    - `(visit_id, partner_id)` references `referral_visits(id, partner_id)`, so the scan belongs to the credited partner
    - `UNIQUE (visit_id)`
    - `CHECK ((qr_code_id IS NULL AND visit_id IS NULL) OR partner_id IS NOT NULL)`
  - Existing and kept: `UNIQUE (referred_user_id)`, `CHECK (agent_user_id IS DISTINCT FROM referred_user_id)`
- Indexes: `(partner_id, created_at)`, `(qr_code_id)`, `(created_at)`.
- **Referrer type** (AGENT, MERCHANT, CUSTOMER) isn't stored, because it can be worked out: the partner's `kind` if `partner_id` is set, otherwise CUSTOMER if `agent_user_id` is set, otherwise UNKNOWN (only possible for old rows). The view in 5.8 exposes it as `referrer_type`.

### 5.5 `partner_otp_transactions` (new): merchant login OTPs

`id`, `partner_id` (references `agents(id)`, deleted with the partner), `otp_hash`, `provider_ref`, `status` (reuses the existing `OtpStatus`), `expires_at`, `resend_after`, `verified_at`, `created_at`. Index: `(partner_id, created_at)`. Same rules as customer OTPs: one use only, expiry, resend gap and lockout.

### 5.6 `partner_sessions` (new): merchant sign-ins

`id`, `partner_id` (references `agents(id)`, deleted with the partner), `token_hash` (unique; only the token's hash is stored), `expires_at`, `revoked_at`, `created_at`. Index: `(partner_id, expires_at)`. The cookie is `relive_merchant`, sent only to `/api/v1/merchant`, separate from the customer and admin cookies.

### 5.7 Existing tables that are read but not changed

| Table | Provides |
|---|---|
| `users` | Customer id, `mobile_last4` for masked lists |
| `user_profiles` | `first_name` (initial only, for merchants); `created_at` = details saved |
| `otp_transactions` | First verified login (index on `(user_id, created_at)` exists) |
| `kyc_verifications` | First PAN attempt (index on `(user_id, created_at)` exists) |
| `credit_reports` | Onboarding completion (any report) and credit report generated (`CURRENT`) (index on `(user_id, status, expires_at)` exists) |
| `audit_logs` (audit database) | Who did what: partner added, activated, archived, logged in, pamphlet created |

`users.referral_code` is left alone. Other work on the production database sets it, and nothing here uses it.

### 5.8 Views

**`referral_journeys`**: one row per customer who either has a referral or verified their mobile during a referral visit.

| Column | Meaning |
|---|---|
| customer_id | `users.id` |
| referral_id | null = PAN not completed with a referrer (yet) |
| partner_id, referrer_customer_id, referrer_type | Who referred them: AGENT, MERCHANT, CUSTOMER or UNKNOWN |
| qr_code_id, source | Which QR code or channel |
| scanned_at, mobile_verified_at, pan_completed_at, onboarding_completed_at, report_generated_at | The five milestones |
| pan_attempted_at | Checkpoint: first PAN or details submission |
| returning_customer | Already registered before scanning. Excluded from referral funnels. |
| current_stage | `MOBILE_VERIFIED`, `PAN_ATTEMPTED`, `PAN_COMPLETED`, `ONBOARDING_COMPLETED`, `REPORT_GENERATED`, `PAN_COMPLETED_WITHOUT_REFERRAL` (came through a QR but finished without the referral, e.g. the partner was deactivated meanwhile), `RETURNING_CUSTOMER` |
| referral_status | `REGISTERED` or `COMPLETED` (null if no referral) |

**`partner_referrals_masked`**: the only thing merchant-facing code reads. Per registration: `partner_id`, `referral_id`, `qr_code_id`, `qr_label`, `source`, `pan_completed_at`, `referral_status`, `customer_initial` and `customer_mobile_last4`. No full names, numbers, PAN, location or report details.

The full SQL for both views is in section 10.

---

## 6. Relationships and integrity rules

| From | To | On delete | Why |
|---|---|---|---|
| qr_codes.partner_id | agents.id | Delete with the partner | A partner with no history goes with its unused QR codes. If any scan or referral uses them, the delete is refused. |
| referral_visits.partner_id | agents.id | **Refuse** | History |
| referral_visits.(qr_code_id, partner_id) | qr_codes.(id, partner_id) | **Refuse** | A scan's QR belongs to its partner |
| referral_visits.user_id | users.id | Set to null | Erasing a customer anonymises their scans |
| referrals.partner_id | agents.id | **Refuse** | Credit can't be orphaned |
| referrals.(qr_code_id, partner_id) | qr_codes.(id, partner_id) | **Refuse** | The QR belongs to the credited partner |
| referrals.(visit_id, partner_id) | referral_visits.(id, partner_id) | **Refuse** | The scan belongs to the credited partner |
| referrals.referred_user_id | users.id | Delete with the customer (existing) | Erasing a customer removes their referral |
| referrals.agent_user_id | users.id | Set to null (existing) | |
| partner_otp_transactions / partner_sessions .partner_id | agents.id | Delete with the partner | Login data only |

How each requirement is enforced by the database, not just the code:

| Requirement | Enforced by |
|---|---|
| One first referrer per customer | `UNIQUE (referrals.referred_user_id)`: once written, a referral can't be replaced. Which partner gets written is decided on the server by the first-touch rule (7.1). |
| No duplicate attribution | `UNIQUE (referrals.visit_id)`; the visit primary key (a refresh can't add a second scan); `user_id` is set on a visit only while it's still empty |
| Credit, QR code and scan always agree | Composite foreign keys on `(qr_code_id, partner_id)` and `(visit_id, partner_id)` |
| Existing agents and their history kept | `kind` defaults to `AGENT`; existing columns untouched; backfill credits every existing referral (section 10) |
| History kept when partners are deactivated or archived | Deactivating only flips `active`; archiving only sets `archived_at`. The database refuses a delete that would orphan scans or referrals. |
| Customer can't refer themselves | Existing check constraint plus the existing mobile-number check in code |

---

## 7. How each event is recorded

```mermaid
sequenceDiagram
    autonumber
    participant P as Customer's phone
    participant W as Relive website
    participant A as Relive API
    participant D as Database
    P->>W: Scans QR: /?login=1&ref=PARTNER&qr=QR
    W->>A: POST /public/referral-visits {visitId, deviceId, partnerId, qrCodeId}
    A->>D: INSERT referral_visits (QR scan) unless the id exists
    P->>W: Enters mobile number, asks for OTP
    W->>A: POST /auth/request-otp (unchanged)
    W->>A: POST /public/referral-visits/{visitId}/otp-requested
    A->>D: SET otp_requested_at (first time only)
    P->>W: Enters OTP
    W->>A: POST /auth/verify-otp (unchanged)
    W->>A: POST /referral/visits/{visitId}/link (needs the customer's session)
    A->>D: SET user_id, mobile_verified_at (mobile verification; only if not linked yet)
    P->>W: Submits PAN, or name and date of birth (referral locked)
    W->>A: POST /kyc/verify or /profile/manual {..., referral: {agentId, visitId, qrCodeId}}
    A->>D: INSERT referrals with partner_id, qr_code_id, visit_id (PAN completion; first referral only)
    A->>D: credit_reports row when the report is fetched (onboarding completion / report; existing)
```

| # | Event | Triggered by | Writes | Rules |
|---|---|---|---|---|
| 1 | Partner added (agent or merchant) | Super Admin (page or sheet, choosing the kind) | `agents` row + its default `qr_codes` row; audit log | Adding an existing number updates that row and brings it back if it was archived. Same id, so the history reconnects. |
| 2 | Pamphlet created / deleted | Merchant (own) | `qr_codes` row; audit log | Max 50 per partner, not counting deleted ones; label unique per partner. Deleting: archived (`archived_at`) if it has scans or referrals, otherwise deleted. The main QR code can't be deleted. |
| 3 | **QR scan** | Landing page, in the background | `referral_visits` row; then `scan_lat`, `scan_lng` if the customer allows location | Recorded for active and inactive partners, not archived ones. A failure never shows to the customer. The location is a second call, after the scan's; it fills in a scan that has none. |
| 4 | Login started | Login dialog, in the background | `referral_visits.otp_requested_at` | First request only |
| 5 | **Mobile verification** | Login dialog, after a successful OTP, or opening a QR page while already signed in | `referral_visits.user_id`, `mobile_verified_at`; `device_id` kept | Needs the customer's session. Links only an unlinked visit, so nobody can attach someone else's account. A customer's first linked visit is their first touch (7.1). |
| 6 | PAN attempted | Existing PAN/details submission | `kyc_verifications` / `user_profiles` (existing) | Nothing new written |
| 7 | **PAN completion** (registration) | Existing PAN/details submission | `referrals` row, now with `partner_id`, `qr_code_id`, `visit_id` | Partner chosen by the first-touch rule (7.1), not by what the browser sends. If step 5 never reached the server, the browser's visit is linked here first. A scan is attached only if it's linked to this customer. |
| 8 | **Onboarding completion**, **credit report generated** | Existing report fetch | `credit_reports` (existing) | Nothing new written |
| 9 | Partner deactivated / reactivated | Super Admin | `agents.active`; audit log | A merchant's sessions stop working at once |
| 10 | Partner deleted | Super Admin | Archived (`archived_at`, `active = false`) if it has any scans or referrals; otherwise the partner and its unused QR codes are deleted | D3. Its analytics stay. |
| 11 | Merchant login / logout | Merchant | `partner_otp_transactions`, `partner_sessions`, `agents.otp_*`; audit log | Only active, unarchived merchants |
| 12 | Scan anonymised | Monthly job | `referral_visits.user_id`, `device_id`, `scan_lat`, `scan_lng` cleared after 24 months | D4 (section 9) |

**The customer login and onboarding endpoints don't change.** The website adds three background calls (steps 3–5), and the referral it already sends at the PAN step gets one optional field (`visitId`). Onboarding also asks the server who the first-touch partner is, so the locked "Referred by" shows the partner who will actually be credited. If any tracking call fails, login and onboarding carry on unchanged.

### 7.1 Attribution: first touch

**Rule:** a customer is credited to the partner of the **first QR visit on which they signed in**: their earliest `referral_visits` row linked to them, by `mobile_verified_at`. The server applies it when the PAN step is completed and writes the referral once (`UNIQUE (referred_user_id)`).

| After the first touch, the customer… | Effect on attribution |
|---|---|
| Scans another partner's QR, in a new tab or on a later day | **None.** The scan is still recorded for that partner's scan counts, but credit stays with the first touch. |
| Types a different partner's or customer's number at the PAN step | **None.** The field shows the first-touch partner, locked, and the server ignores a typed code. |
| Opens relive.co.in directly, without a QR | **None.** No visit, nothing linked. |
| Has already completed the PAN step | **None.** The referral row exists and can't be replaced or updated. |

**The first touch must be verified.** A touch counts only once the customer has signed in during that visit. Anonymous scans before signing in are counted for the partner but never credited, because the database doesn't connect a phone's anonymous scans to a person. If a customer scans merchant A, leaves without signing in, then signs in from merchant B's QR, B is the first touch.

**If the first-touch partner is inactive or archived at PAN completion, nobody is credited.** The customer still registers normally (never blocked), and a later partner doesn't take over the credit.

**Customers with no linked QR visit** keep today's behaviour: a typed referral code (an agent's, merchant's or customer's number) is checked and saved as before.

**Returning customers** (registered before they scanned) are never credited: their scans are counted, but they never reach the PAN step again.

**It's tested:** the end-to-end tests cover every row of the table above, plus two people registering on one phone.

---

## 8. Super Admin analytics: example SQL

`:from`, `:to`, `:grain` and `:partner_id` are query parameters. Times are reported in India time. Archived partners are included everywhere unless a query says otherwise.

**8.1 Platform totals**
```sql
SELECT
  (SELECT count(*) FROM referral_visits)                                            AS scans,
  (SELECT count(DISTINCT coalesce(device_id, user_id, id)) FROM referral_visits)             AS unique_scans,
  (SELECT count(*) FROM referral_journeys WHERE NOT returning_customer)             AS mobile_verified,
  (SELECT count(*) FROM referrals)                                                  AS registrations,
  (SELECT count(*) FROM referral_journeys WHERE referral_id IS NOT NULL
                                            AND onboarding_completed_at IS NOT NULL) AS onboarding_completed,
  (SELECT count(*) FROM referral_journeys WHERE referral_id IS NOT NULL
                                            AND report_generated_at IS NOT NULL)     AS reports_generated;
```

**8.2 Registrations by referrer type** (agents, merchants, customers)
```sql
SELECT coalesce(referrer_type, 'ALL') AS referrer_type,
       count(*)                                                    AS registrations,
       count(*) FILTER (WHERE onboarding_completed_at IS NOT NULL) AS onboarding_completed,
       count(*) FILTER (WHERE report_generated_at IS NOT NULL)     AS reports_generated
FROM referral_journeys
WHERE referral_id IS NOT NULL
GROUP BY ROLLUP (referrer_type);
```

**8.3 All agents and merchants in one table** (the dashboard can filter by `kind` or `status`)
```sql
WITH s AS (
  -- mobile_verified: new customers only (not registered when they signed in on the scan)
  SELECT v.partner_id, count(*) AS scans, count(DISTINCT coalesce(v.device_id, v.user_id, v.id)) AS unique_scans,
         count(DISTINCT coalesce(v.user_id, v.id)) FILTER (
           WHERE v.mobile_verified_at IS NOT NULL AND (p.created_at IS NULL OR p.created_at >= v.mobile_verified_at)) AS mobile_verified
  FROM referral_visits v LEFT JOIN user_profiles p ON p.user_id = v.user_id
  WHERE v.landed_at >= :from GROUP BY v.partner_id
), r AS (
  SELECT partner_id,
         count(*)                                                    AS registrations,
         count(*) FILTER (WHERE source = 'QR')                       AS qr_registrations,
         count(*) FILTER (WHERE onboarding_completed_at IS NOT NULL) AS onboarding_completed,
         count(*) FILTER (WHERE report_generated_at IS NOT NULL)     AS reports_generated
  FROM referral_journeys
  WHERE referral_id IS NOT NULL AND pan_completed_at >= :from
  GROUP BY partner_id
)
SELECT a.id, a.name, a.kind,
       CASE WHEN a.archived_at IS NOT NULL THEN 'ARCHIVED' WHEN a.active THEN 'ACTIVE' ELSE 'INACTIVE' END AS status,
       coalesce(s.scans, 0)                AS scans,
       coalesce(s.unique_scans, 0)         AS unique_scans,
       coalesce(s.mobile_verified, 0)      AS mobile_verified,
       coalesce(r.registrations, 0)        AS registrations,
       coalesce(r.onboarding_completed, 0) AS onboarding_completed,
       coalesce(r.reports_generated, 0)    AS reports_generated,
       round(100.0 * r.qr_registrations / nullif(s.unique_scans, 0), 1)         AS scan_to_registration_pct,
       round(100.0 * r.onboarding_completed / nullif(r.registrations, 0), 1)    AS registration_to_onboarding_pct
FROM agents a
LEFT JOIN s ON s.partner_id = a.id
LEFT JOIN r ON r.partner_id = a.id
ORDER BY registrations DESC, scans DESC;
```

**8.4 QR / pamphlet performance**
```sql
WITH v AS (
  SELECT v.qr_code_id,
         count(*)                                                AS scans,
         count(DISTINCT coalesce(v.device_id, v.user_id, v.id))  AS unique_scans,
         count(DISTINCT coalesce(v.user_id, v.id)) FILTER (
           WHERE v.mobile_verified_at IS NOT NULL AND (p.created_at IS NULL OR p.created_at >= v.mobile_verified_at)) AS mobile_verified,
         min(v.landed_at) AS first_scan_at, max(v.landed_at) AS last_scan_at
  FROM referral_visits v LEFT JOIN user_profiles p ON p.user_id = v.user_id GROUP BY v.qr_code_id
), r AS (
  SELECT qr_code_id, count(*) AS registrations,
         count(*) FILTER (WHERE onboarding_completed_at IS NOT NULL) AS onboarding_completed
  FROM referral_journeys WHERE referral_id IS NOT NULL GROUP BY qr_code_id
)
SELECT q.id AS qr_code_id, a.name AS partner, a.kind, q.label, q.created_at,
       coalesce(v.scans, 0) AS scans, coalesce(v.unique_scans, 0) AS unique_scans,
       coalesce(v.mobile_verified, 0) AS mobile_verified,
       coalesce(r.registrations, 0) AS registrations, coalesce(r.onboarding_completed, 0) AS onboarding_completed,
       round(100.0 * r.registrations / nullif(v.unique_scans, 0), 1) AS conversion_pct,
       v.first_scan_at, v.last_scan_at
FROM qr_codes q
JOIN agents a ON a.id = q.partner_id
LEFT JOIN v ON v.qr_code_id = q.id
LEFT JOIN r ON r.qr_code_id = q.id
ORDER BY registrations DESC, scans DESC;
```

**8.5 Daily, weekly or monthly trend** (`:grain` = 'day', 'week' or 'month')
```sql
WITH b AS (
  SELECT generate_series(date_trunc(:grain, :from AT TIME ZONE 'Asia/Kolkata'),
                         date_trunc(:grain, now() AT TIME ZONE 'Asia/Kolkata'),
                         ('1 ' || :grain)::interval) AS bucket
), s AS (
  SELECT date_trunc(:grain, landed_at AT TIME ZONE 'Asia/Kolkata') AS bucket, count(*) AS scans
  FROM referral_visits WHERE landed_at >= :from GROUP BY 1
), r AS (
  SELECT date_trunc(:grain, created_at AT TIME ZONE 'Asia/Kolkata') AS bucket, count(*) AS registrations
  FROM referrals WHERE created_at >= :from GROUP BY 1
)
SELECT b.bucket::date AS period_start, coalesce(s.scans, 0) AS scans, coalesce(r.registrations, 0) AS registrations
FROM b LEFT JOIN s USING (bucket) LEFT JOIN r USING (bucket)
ORDER BY period_start;
```

**8.6 Conversion at every milestone** (people who scanned between `:from` and `:to`; add `AND partner_id = :partner_id` to both parts for one partner)
```sql
WITH cohort AS (
  SELECT * FROM referral_visits WHERE landed_at >= :from AND landed_at < :to
), people AS (
  SELECT j.* FROM referral_journeys j
  WHERE j.customer_id IN (SELECT user_id FROM cohort WHERE user_id IS NOT NULL) AND NOT j.returning_customer
), f AS (
  SELECT 1 AS step, 'QR scan' AS stage, count(DISTINCT coalesce(device_id, user_id, id)) AS reached FROM cohort
  UNION ALL SELECT 2, 'Login started (checkpoint)', count(DISTINCT coalesce(device_id, user_id, id)) FROM cohort WHERE otp_requested_at IS NOT NULL
  UNION ALL SELECT 3, 'Mobile verification',        count(*) FROM people
  UNION ALL SELECT 4, 'PAN attempted (checkpoint)', count(*) FROM people WHERE pan_attempted_at IS NOT NULL
  UNION ALL SELECT 5, 'PAN completion',             count(*) FROM people WHERE pan_completed_at IS NOT NULL
  UNION ALL SELECT 6, 'Onboarding completion',      count(*) FROM people WHERE onboarding_completed_at IS NOT NULL
  UNION ALL SELECT 7, 'Credit report generated',    count(*) FROM people WHERE report_generated_at IS NOT NULL
)
SELECT stage, reached,
       round(100.0 * reached / nullif(lag(reached) OVER (ORDER BY step), 0), 1)         AS pct_of_previous_stage,
       round(100.0 * reached / nullif(first_value(reached) OVER (ORDER BY step), 0), 1) AS pct_of_scans
FROM f ORDER BY step;
```

**8.7 Active, inactive and archived agents and merchants**
```sql
SELECT kind,
       count(*) FILTER (WHERE active)                              AS active,
       count(*) FILTER (WHERE NOT active AND archived_at IS NULL)  AS inactive,
       count(*) FILTER (WHERE archived_at IS NOT NULL)             AS archived
FROM agents GROUP BY kind;
```

**8.8 Top 10 referrers, last 30 days** (customers who refer are included, masked)
```sql
SELECT j.referrer_type,
       coalesce(a.name, 'Customer ••••' || u.mobile_last4, 'Unknown') AS referrer,
       count(*)                                                       AS registrations,
       count(*) FILTER (WHERE j.onboarding_completed_at IS NOT NULL)  AS onboarding_completed
FROM referral_journeys j
LEFT JOIN agents a ON a.id = j.partner_id
LEFT JOIN users  u ON u.id = j.referrer_customer_id
WHERE j.referral_id IS NOT NULL AND j.pan_completed_at >= now() - interval '30 days'
GROUP BY j.referrer_type, j.partner_id, j.referrer_customer_id, a.name, u.mobile_last4
ORDER BY registrations DESC
LIMIT 10;
```

**8.9 Customers who started but didn't finish onboarding** (masked, with where they stopped)
```sql
SELECT upper(left(p.first_name, 1))  AS initial,
       '••••' || u.mobile_last4      AS mobile,
       j.referrer_type, a.name AS partner, q.label AS qr_label,
       j.current_stage               AS stopped_at,
       greatest(j.mobile_verified_at, j.pan_attempted_at, j.pan_completed_at)                     AS last_progress_at,
       date_part('day', now() - greatest(j.mobile_verified_at, j.pan_attempted_at, j.pan_completed_at)) AS days_since
FROM referral_journeys j
JOIN users u ON u.id = j.customer_id
LEFT JOIN user_profiles p ON p.user_id = j.customer_id
LEFT JOIN agents a        ON a.id = j.partner_id
LEFT JOIN qr_codes q      ON q.id = j.qr_code_id
WHERE j.onboarding_completed_at IS NULL AND NOT j.returning_customer
ORDER BY last_progress_at DESC;
```

**8.10 Where people drop off**
```sql
SELECT 'Scanned, never started login' AS stopped_at, count(*) AS people
FROM referral_visits WHERE otp_requested_at IS NULL
UNION ALL
SELECT 'Started login, never verified', count(*)
FROM referral_visits WHERE otp_requested_at IS NOT NULL AND mobile_verified_at IS NULL
UNION ALL
SELECT current_stage, count(*)
FROM referral_journeys
WHERE onboarding_completed_at IS NULL AND NOT returning_customer
GROUP BY current_stage;
```

**8.11 A merchant's own dashboard** (`:partner_id` always comes from the merchant's session, never from the request)
```sql
-- signed_in: one row per customer who signed in on this partner's scans; new unless every such sign-in came after they
-- registered with Relive (returning customers, counted apart and never credited)
WITH signed_in AS (
  SELECT bool_or(p.created_at IS NULL OR p.created_at >= v.mobile_verified_at) AS new_customer
  FROM referral_visits v LEFT JOIN user_profiles p ON p.user_id = v.user_id
  WHERE v.partner_id = :partner_id AND v.mobile_verified_at IS NOT NULL
  GROUP BY coalesce(v.user_id, v.id)
)
SELECT
  (SELECT count(*) FROM referral_visits WHERE partner_id = :partner_id)                                AS scans,
  (SELECT count(DISTINCT coalesce(device_id, user_id, id)) FROM referral_visits WHERE partner_id = :partner_id) AS unique_scans,
  (SELECT count(*) FILTER (WHERE new_customer) FROM signed_in)                                         AS mobile_verified,
  (SELECT count(*) FILTER (WHERE NOT new_customer) FROM signed_in)                                     AS returning_customers,
  (SELECT count(*) FROM partner_referrals_masked WHERE partner_id = :partner_id)                       AS registrations,
  (SELECT count(*) FROM partner_referrals_masked WHERE partner_id = :partner_id
                                                   AND referral_status = 'COMPLETED')                   AS onboarding_completed;

SELECT pan_completed_at, customer_initial, '••••' || customer_mobile_last4 AS mobile, qr_label, source, referral_status
FROM partner_referrals_masked
WHERE partner_id = :partner_id
ORDER BY pan_completed_at DESC
LIMIT 50;
```

---

## 9. Security and privacy

- **No new copies of customer data.** The new tables hold ids, timestamps and pamphlet labels. Names and numbers stay in `users` and `user_profiles`, and numbers stay encrypted.
- **Merchants see masked data only.** Merchant-facing code gets the first name ("Neha ####", since 28 Dec 2026; before that only the first letter), last 4 digits of the mobile, date and status. The rest of the name and number is cut off in the query (`customersOf` in `services/referral.ts`). Customers who started but didn't complete the PAN step appear to merchants only as counts.
- **Merchant data is scoped to the session.** The partner id always comes from the session cookie, never from the URL or request body.
- **A merchant's mobile number stays private.** It's their sign-in number. Customers get a merchant's name only (the "Referred by" line), and their pamphlets print only the optional `public_phone` they or staff chose. Staff see both on the admin page.
- **Merchants see each customer's loan category since 28 Dec 2026** (before that only the totals), as their commission is paid only for customers with an NPA or written-off loan. Of the name they get only the first name. The privacy policy names this sharing; see docs/partner-hierarchy.md.
- **Scan location stays staff-only.** The existing GPS and address columns on `referrals` and the rounded location on each scan are never shown to merchants. Staff see scans per area (top 10) in a partner's numbers, with a map link. The browser asks for location only on a QR arrival; refusing changes nothing.
- **Scans can't be used to take credit.** The scan endpoint is public and rate-limited per IP, so a script could inflate scan counts, but it can't create a referral. Linking a scan to a customer needs that customer's OTP-verified session and works only once per scan. The partner, QR code and visit on a referral are always taken from the server's records, not from what the browser sends.
- **Merchant login security.**
  - OTPs are stored hashed and can be used once.
  - 3 wrong OTPs lock login for 15 minutes.
  - Session tokens are stored hashed.
  - The cookie is httpOnly and strict, and only sent to `/api/v1/merchant`.
  - Only active, unarchived merchants can log in.
- **Erasing a customer.** Deleting a customer removes their referral (as today) and turns their scans into anonymous ones.
- **Scan retention (D4).** Once a month, scans older than 24 months are unlinked from the customer and the phone, and lose their location. The rows stay, so scan counts, trends, QR performance and which pamphlet converted are all kept. What's lost after 24 months:
  - unique scans for those months become plain scan counts
  - customer-level funnels for those months show only the scan stages

  The first rows qualify in December 2028.

```sql
UPDATE referral_visits
SET user_id = NULL, device_id = NULL, scan_lat = NULL, scan_lng = NULL
WHERE landed_at < now() - interval '24 months' AND (user_id IS NOT NULL OR device_id IS NOT NULL OR scan_lat IS NOT NULL);
```

---

## 10. Migration and rollback

### 10.1 Migration (applied on the staging branch only)

`backend/prisma/production/migrations/20261205120000_referral_ecosystem/migration.sql`

```sql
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
```

`schema.prisma` will mirror the tables, the enum and the composite relations. Prisma can't express the expression index, the partial indexes, the checks or the views, so those live only in this SQL file, as the existing `referrals_not_self` check already does. The views are queried with `$queryRaw`, the same way `listAgents` queries today. Migrations are only ever applied with `prisma migrate deploy`; never run `prisma migrate dev` against a shared database.

### 10.2 Checks after applying

```sql
SELECT count(*) FROM referrals;                       -- same as before (2 today)
SELECT referrer_type, count(*) FROM referral_journeys WHERE referral_id IS NOT NULL GROUP BY 1;  -- no UNKNOWN expected
SELECT a.id FROM agents a                              -- expect no rows: every partner has exactly one default QR
LEFT JOIN qr_codes q ON q.partner_id = a.id AND q.is_default
GROUP BY a.id HAVING count(q.id) <> 1;
SELECT a.name,                                         -- new count vs today's rule; should differ only where D1 applies
       (SELECT count(*) FROM referrals r WHERE r.partner_id = a.id) AS new_count,
       (SELECT count(*) FROM referrals r WHERE r.agent_mobile_hash = a.mobile_hash AND r.created_at >= a.created_at) AS old_count
FROM agents a;
```

### 10.3 Rollout

| Step | Where | Needs your approval |
|---|---|---|
| 1. Approve this design | | **Yes** (pending) |
| 2. Create a Neon branch from production. It's an instant copy and doesn't touch the live database. | Staging branch | |
| 3. Point the local backend at the branch, and confirm `DATABASE_URL` names the branch before every run | Local | |
| 4. Build; apply the migration; run the checks in 10.2, the full test suite (old and new tests) and a click-through of customer, merchant and admin flows | Staging branch | |
| 5. Report the results to you | | |
| 6. Apply the migration to production (note the time first, for the restore option in 10.4) | Production | **Yes** |
| 7. Deploy the backend, then the frontend; run the backfill statements again | Production | **Yes** |

A Neon branch needs access to the Neon project. Either you create it and share its connection string, or you authorise Neon access for this tool.

On production (step 6):
- All live tables are tiny (2 agents, 2 referrals, 88 users).
- Adding a column with a fixed default doesn't rewrite the table on Postgres 18.
- The locks last milliseconds.

The backfill is re-run in step 7 to credit any referral the old code saved between the migration and the deploy.

**Old code on the new schema** (between steps 6 and 7) is safe:
- New columns have defaults or allow nulls, so old inserts and reads work.
- Old code still counts referrals by number.
- The one difference: deleting an agent that has referrals is refused, because the database now protects history.

**New code on the old schema** isn't supported, which is why the migration goes first.

### 10.4 Rollback

From least to most drastic:

1. **Code only (preferred).** Redeploy the previous version. It works on the new schema; see "Old code on the new schema" above.
2. **Schema.** Run the down script below. It removes only what the migration added. Existing columns and rows are untouched. You lose only data recorded after the migration: scans, pamphlets, merchant logins and the new referral links. Archived partners reappear as inactive, and merchants become ordinary agents.
3. **Last resort.** Neon point-in-time restore to the time noted before migrating, within the project's restore window. This also loses customer activity recorded after that time.

```sql
-- Rollback for migrations/20261205120000_referral_ecosystem (see docs/referral-database-design.md, 10.4).
-- Prisma never runs this; apply by hand, only with approval, after checking DATABASE_URL.
-- down.sql: kept next to the migration; Prisma doesn't run down migrations, so it's applied by hand.
DROP VIEW IF EXISTS "partner_referrals_masked";
DROP VIEW IF EXISTS "referral_journeys";
ALTER TABLE "referrals"
  DROP CONSTRAINT IF EXISTS "referrals_link_needs_partner",
  DROP CONSTRAINT IF EXISTS "referrals_visit_fkey",
  DROP CONSTRAINT IF EXISTS "referrals_qr_code_fkey",
  DROP CONSTRAINT IF EXISTS "referrals_partner_id_fkey",
  DROP COLUMN IF EXISTS "visit_id",
  DROP COLUMN IF EXISTS "qr_code_id",
  DROP COLUMN IF EXISTS "partner_id";
DROP INDEX IF EXISTS "referrals_created_at_idx"; -- on an existing column, so dropping the new columns doesn't remove it
DROP TABLE IF EXISTS "partner_sessions";
DROP TABLE IF EXISTS "partner_otp_transactions";
DROP TABLE IF EXISTS "referral_visits";
DROP TABLE IF EXISTS "qr_codes";
DROP INDEX IF EXISTS "agents_kind_active_idx";
ALTER TABLE "agents"
  DROP CONSTRAINT IF EXISTS "agents_public_phone_format",
  DROP CONSTRAINT IF EXISTS "agents_archived_inactive",
  DROP COLUMN IF EXISTS "public_phone",
  DROP COLUMN IF EXISTS "otp_blocked_until",
  DROP COLUMN IF EXISTS "otp_failed_count",
  DROP COLUMN IF EXISTS "archived_at",
  DROP COLUMN IF EXISTS "kind";
DROP TYPE IF EXISTS "PartnerKind";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261205120000_referral_ecosystem';
```

---

## 11. Adding to it later

This design built `AGENT` and `MERCHANT`. Super distributors and distributors were added on 25 December 2026 ([partner-hierarchy.md](partner-hierarchy.md)). The structure is ready for more without reshaping anything:

| Future need | Change |
|---|---|
| New partner type (e.g. affiliate) | `ALTER TYPE "PartnerKind" ADD VALUE 'AFFILIATE'`. Tables, views and queries don't change. Login for the new type is a one-line rule in code. |
| Telling shared links apart from QR scans | Add a `channel` column to `referral_visits` with default `'QR'`. Existing rows stay valid. |
| Partner details (shop name, city, category, GST) | Columns on `agents`, when there is a form for them |
| Commissions and payouts | A `partner_payouts` table, one row per credited referral |
| Millions of scans | A nightly summary table per partner, QR code and day for trends. The views keep working for drill-downs. |
| Several Super Admin accounts | An `admin_users` table, with each admin's actions in `audit_logs` |

---

## 12. Decisions (adopted 5 December 2026)

| # | Decision | Where it shows up |
|---|---|---|
| D1 | The 2 existing referrals are credited to the agent who holds their number now. They were made through that agent before it was deleted and added again. | Second backfill UPDATE (10.1); check 10.2 shows `new_count` 1 vs `old_count` 0 for that agent |
| D2 | **Registration = PAN completion** (PAN verified or details saved), as today. Mobile verification is its own earlier milestone. | `referrals.created_at` = `pan_completed_at`; milestones in section 2 |
| D3 | A partner with any scans or referrals is **archived, not deleted**. A partner with neither is deleted, with its unused QR codes. Re-adding an archived partner's number brings back the same row, so its history reconnects. | `agents.archived_at`; foreign keys in section 6; event 10 |
| D4 | Scans are kept **24 months**, then anonymised (customer link, device id and location cleared). The rows and counts stay. | Section 9 statement; event 12 |
| D5 | A random anonymous **device id** in the customer's browser counts unique scans. No fingerprinting; kept when the scan is linked to a customer (changed 5 Dec), cleared after 24 months; never blocks or credits anything. | `referral_visits.device_id`; 5.3 |
| D6 | **First touch** (clarification 3): the partner of the customer's first QR visit on which they signed in. Fixed on the server; later scans, typed codes and direct visits can't change it; once recorded it can't be replaced. | Section 7.1; `UNIQUE (referrals.referred_user_id)` |
| D7 | **No redirect link** to split "QR scan" from "landing page". A QR scan is recorded when the landing page opens. | `referral_visits.landed_at` |
