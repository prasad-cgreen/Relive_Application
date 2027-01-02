# Partner hierarchy

**Super Admin > super distributor > distributor > CSP.** Decided 25 December 2026.

**Agents** stand beside these levels (decided 31 December 2026). They are hired by the Relive team and work directly under the Super Admin, never under a super distributor or distributor. Only the Super Admin can add them. They bring in customers like a CSP and have the same dashboard, but no shop. Their own mobile number is their referral code, so customers see it on their posters; a CSP's number is never shown. Agents from before 31 December 2026 are the same and can now sign in too.

On screen a merchant is called a **CSP**. In the code and database it is still `MERCHANT`, so existing shops, QR codes and sign-ins carry on unchanged.

**New partners fill in a form with their documents, and work after the Super Admin approves them:** [partner-onboarding.md](partner-onboarding.md) (31 December 2026). It is on unless the server has `PARTNER_ONBOARDING=off`. What changes here then is marked "with onboarding on".

## Who signs in where

| Level | Signs in at (on `admin.relive.co.in`) | With | Opens |
|---|---|---|---|
| Super Admin | `/` | Their alias and password from CGreen's app | `/`: every partner |
| Super distributor | `/merchant/login` | Mobile number and OTP | `/network`: their distributors and those distributors' CSPs |
| Distributor | `/merchant/login` | Mobile number and OTP | `/network`: their CSPs |
| CSP | `/merchant/login` | Mobile number and OTP | `/merchant`: their own numbers and QR codes |
| Agent | `/merchant/login` | Mobile number and OTP | `/merchant`: the same as a CSP |

## Super Admin sign-in

Since 29 December 2026 a Super Admin signs in with the alias and password they already have in CGreen's own app. There is no Relive password any more. Relive reads `appcgreennewdb.users` over `CGREEN_DB_URL`, the same connection as the landing page's figures, and never writes to it or keeps a copy.

- **Who:** `user_type = 'super_admin'`, `is_active = 1`, not deleted, with an alias. Capital letters in the alias don't matter.
- **Leaving:** someone switched off, given another role or given a new password in CGreen's app is out of Relive within 30 seconds. Otherwise a sign-in lasts 8 hours.
- **CGreen's database can't be reached:** nobody can sign in. People already signed in can carry on for 10 minutes.
- **Too many tries:** 10 in 15 minutes from one internet address.
- **Audit log:** `ADMIN_LOGIN` with the person's CGreen user id and alias, or `WRONG_PASSWORD` without what was typed.

### Before the live site can use it

1. The live server's `CGREEN_DB_URL` login must be allowed to read these columns, and needs no others from that table:

   ```sql
   GRANT SELECT (id, name, alias, password, user_type, is_active, is_deleted) ON appcgreennewdb.users TO '<Relive's login>'@'<host>';
   ```

2. Check it before the deploy, signed in as that login: `SELECT COUNT(*) FROM (SELECT id, alias, password FROM appcgreennewdb.users WHERE user_type = 'super_admin' AND is_active = 1) x;` gives at least 1. Without this nobody can sign in as Super Admin after the deploy.
3. After the deploy, remove `backend/src/database/admin-password.ts`, its npm script and the `admin_password` row in `app_settings`. The older version still on the live site needs them until then.

On a developer's computer the CGreen VPN and the SSH tunnel must be on to sign in as Super Admin.

## Who may do what

"Network" means everyone under a partner. Nobody can see or change a partner outside their own network.

| | Super Admin | Super distributor | Distributor |
|---|---|---|---|
| Add partners (one, or a sheet) | Any level, and agents | Distributors, and CSPs under one of their distributors | CSPs under themselves |
| The same, with onboarding on | One at a time with the form, or a sheet without it | One at a time with the form, no sheet | One at a time with the form, no sheet |
| Add a number that is already registered | Updates that partner | Refused | Refused |
| See scans, referrals and onboarded customers | Everyone | Their network | Their network |
| See customers | Full name, full mobile number and loan status; also scan locations | First name, last 4 digits and loan status | First name, last 4 digits and loan status |
| See the list of all customers, and open a customer's own page (below) | Yes | No | No |
| See why a registered customer isn't onboarded yet | The reason, what happened and when it was last tried | The reason and what the customer can do | The reason and what the customer can do |
| Show QR codes, set a CSP's pamphlet number | Yes | Their network | Their network |
| Switch off and on | Yes | Their network, but can't undo a switch-off by Relive | Their network, but can't undo a switch-off from above |
| Move under someone else, delete | Yes | No | No |

- The Super Admin sees customers in full, on the page and in the report (decided 28 December 2026). Everyone else, CSPs and agents included, sees "Neha ####" and "###### 6009": the first name and the last 4 digits. The rest never leaves the server. Since 28 December 2026 a CSP also sees each customer's loan status or why they aren't onboarded yet, as their commission depends on it.
- The privacy policy says that partners see this ("Who we share it with", added 28 December 2026). Customers who sign in from then on are recorded as agreeing to `relive-consent-v4`; older consents are for a policy without that line.
- A super distributor's or distributor's numbers are the totals of everyone under them. They have no QR code, and their mobile number is not a referral code.
- Switching off a distributor signs them out. The CSPs under them keep working.
- Someone with partners under them can't be deleted until those are moved or deleted.
- To change someone's level, delete them, then add the number again at the new level. Their history stays. A sheet can't do it in passing: a CSP listed as an agent is refused, because that would show their number to customers. With onboarding on, the Super Admin can change it before approving them, and nothing has to be filled in again.
- Moving a CSP or distributor moves all their numbers, past ones too, to the new network.

## The dashboard, top to bottom

Made simpler on 28 December 2026, for a Super Admin who sees it for the first time.

1. **Who manages whom:** how many super distributors, distributors and CSPs there are, and beside them the agents. A click shows them in the list.
2. **Four numbers since the start:** QR scans, Registered (signed up and gave their PAN), Onboarded (their credit report is ready), and Commission (paid and still to pay, from the sheet).
3. **The last 30 days** as a chart, and the CSPs who bring in most. A distributor sees their own commission there.
4. **The list,** with everyone right under the person they work under. "View team" opens a distributor's page, "QR code" a CSP's code.

Words on screen: "switched off" is `active = false`, and "deleted" with past numbers kept is `archived_at`.

## All customers

Added 28 December 2026, for the Super Admin only. **Partners | Customers** at the top of the first page switches to a list of every customer, also those who came without a partner, newest first. Search by name or mobile number, or show only: Write-off, NPA, Asked for help, Not onboarded.

**Only the newest 10 are shown** (decided 31 December 2026); the search finds the others. A picked list, such as Write-off, also starts with 10 and has a "Show all" button. The customers on a partner's page and on the partners' own dashboards work the same way. There the search looks through that partner's latest 2,000, and partners still get only the first name and last 4 digits, so they can search by those.

- Someone is in the list once they have entered the OTP. A number that was only typed isn't: it may be someone else's.
- "Only signed in": they confirmed their number and stopped before giving their name.
- **Download report** at the top has all of them too, as Excel or CSV (see "The report").

Code: `allCustomers` in `backend/src/services/customer.ts`, `frontend/components/customer-board.tsx`.

## A customer's page

Added 28 December 2026, for the Super Admin only. A click on a customer opens it, in the list of all customers or on the page of the CSP or agent who brought them.

- **Credit score:** the score of their latest report, what it means, their loan status, how much is still to pay and how much is overdue. **Download credit report** saves the bureau's own PDF, which has the customer's full PAN and addresses. Reports from before 18 November 2026, and some from that day, have no saved PDF; the page says so.
- **Loan status:** which loan makes it Write-off or NPA. That loan has the same label in the list of loans.
- **An old report:** the page says so when it is over 30 days old. Only the customer can get a new one, on their dashboard.
- **What they need:** their answers at signup, and their requests for help with the best time to call and the language. The team gets those requests by email too. Whether someone has called isn't recorded.
- **Where they signed up:** the address and GPS of their phone when they opened the QR link. It isn't always the shop, and a customer can refuse to share it.
- **Loans and cards:** the open ones, most overdue first, and the closed ones.
- **Credit enquiries** (added 2 January 2027): the lenders who checked their credit, newest first, with the date, the kind of loan and the amount asked for, where the bureau gave them. CRIF sends the kind of loan in words, Experian as a number without a list of what it means: only the four kinds we could work out are named (`EXPERIAN_ENQUIRY_REASONS` in `backend/src/services/bureau.ts`), others show "Loan type not given". Customers see the same list on their dashboard, under Accounts → Enquiries. Partners don't.
- **What happened:** every visit through a QR link with its city, when they signed up, and every try for a credit report with why it failed.

It only shows what is already saved: opening it asks no bureau and costs nothing. Every look is recorded in the audit log (`CUSTOMER_VIEWED`), and every PDF downloaded (`REPORT_PDF_EXPORTED`).

Code: `backend/src/services/customer.ts`, `frontend/components/customer-detail.tsx`.

## The report

Added 28 December 2026. Every level has **Download report** at the top of their dashboard:

| Choice | What is in it |
|---|---|
| Excel: full report | Tabs: Summary, Partners, Customers, Last 30 days. The Super Admin also gets Asked for help and Credit enquiries. A CSP has QR codes instead of Partners |
| Excel: onboarding with photos | Only for the Super Admin, on the Partners page: what partners filled in when they joined, and their photos ([partner-onboarding.md](partner-onboarding.md), "The Excel file") |
| Excel: loans of all customers | Only for the Super Admin: every loan of every onboarded customer. See "The loan report" below |
| CSV: partners | The Partners tab. Not for a CSP |
| CSV: customers | The Customers tab: all of them, not only the newest 10 as on the page |

- It shows nothing the person can't see on their pages. The Super Admin: every partner and **every customer, also those who came without a partner** ("Relive directly"), with full names and numbers, and the sheet's other columns. The same file is on their Partners and Customers pages. Distributors: only the people under them. For distributors and CSPs, customers show as "Neha ####" and "###### 6009".
- Only the Super Admin's Excel has the tab **Asked for help**: one line for each "Get help" request from a customer's dashboard, newest first, with what they need, what they wrote, the best time to call and the language.
- Only the Super Admin's Excel has the tab **Credit enquiries**: one line for each enquiry, with the customer, the lender who checked, the kind of loan, the amount asked for and the date.
- Only the Super Admin's Customers tab has **Credit enquiries, last 6 months**: how many lenders checked the customer's credit in the 6 months before their latest report. 0: none did; empty: no report, or the bureau didn't say. The Partners tab's "Enquiries" are something else: the number in the commission sheet.
- In the Partners tab a distributor's numbers include everyone under them, as on the page, so adding up that column counts people twice. The Summary has the right totals. The Super Admin's Summary counts all customers, and those brought in by partners apart.
- Every download is recorded in the audit log (`REPORT_DOWNLOADED`: who, which file, how many customers).

### The loan report

Added 2 January 2027, for the Super Admin only: **Excel: loans of all customers**, on the Partners and Customers pages. It is the Excel that CGreen's "CRIF PDF to Excel" tool makes of one report, but for every onboarded customer at once. Nothing is uploaded: it reads the bureau's answer that is saved with each customer's latest report.

- **Loan accounts**: one line for each loan, with the tool's 16 columns in the same order and with the same headings. Active loans are on yellow, overdue amounts in red.
- **Primary Account Summary**: one line for each customer, with the tool's 15 columns. "CRIF Score" is called "Credit Score" here, as many customers have an Experian report.
- Both end with **Mobile** (two customers can have the same name) and **Bureau**. A customer neither bureau knows has one line of zeros and "No credit history".
- As in the tool, 0 can also mean that the bureau left it empty. An empty "Last Payment Amount" means that Experian never gives it.
- The totals are the bureau's own, as in its PDF, so they can differ a little from the loans added up. Worked out from the loans: for CRIF the secured and unsecured balance (its PDF has only a dash there); for Experian the overdue, secured and unsecured numbers and the sanctioned, disbursed and overdue amounts (it gives one amount for a loan, used for both sanctioned and disbursed).
- Names, mobile numbers and account numbers are in full. Keep the file safe.

Code: `backend/src/services/loan-report.ts`, `reportedLoans` in `bureau.ts`.
- Code: `backend/src/services/report.ts` (what is in it), `backend/src/lib/spreadsheet.ts` (writes the files), `frontend/components/download-report.tsx`.

## Help tickets

Added 28 December 2026. Super distributors, distributors and CSPs have a **Help** button at the top of their dashboard: raise a ticket and read the answer there, or email `relive@cgreen.in`. Partners are given the email address, not the customer care number. The Super Admin has **Tickets**, with a number for how many wait for an answer.

- A ticket is read only by the partner who raised it and the Super Admin. The distributors above don't see it, because it may be about them.
- "To answer": the partner wrote last. "Answered": Relive wrote last. "Closed": done; if the partner writes again, it opens again.
- `LEADS_EMAIL` gets an email when a ticket is raised and for every later message from the partner, sent the same way as customers' help requests (needs `SMTP_URL`). Its button opens that ticket on the Super Admin's page. Answers are written there, not by replying to the email.
- The partner sees a number on their Help button when there is an answer. No SMS or WhatsApp is sent.
- The audit log records who wrote on which ticket (`TICKET_OPENED`, `TICKET_REPLIED`, `TICKET_CLOSED`), never the text. A failed email is `TICKET_EMAIL_FAILED`; the ticket itself is saved.
- A partner with tickets is archived instead of deleted, so their tickets stay.
- Code: `backend/src/services/tickets.ts`, `frontend/components/help-tickets.tsx`. Tables: `partner_tickets`, `partner_ticket_messages`.

## The onboarding sheet

The Super Admin uploads the company's sheet ("Relive Import Format.xlsx") at **Partners > Upload sheet**. Every row becomes a partner's profile, and they can sign in at once. The page shows every row before anything is saved, and has a template to download with the same columns plus "Works Under".

| Column | Needed | What to write |
|---|---|---|
| User Type | No | Super Distributor, Distributor, CSP or Agent (leave "works under" blank for an agent). Blank: the level picked on the page |
| User Name | Yes | Shop, business or person |
| User Mobile No | Yes | The number they sign in with |
| No of Enquiry, Commission of Per Enquiry, Enquiry Commission Generated, Amount Settled, Settled Amount Commission, Total Commission, Commission Paid, Commission Pending | No | A whole number of enquiries, and amounts in rupees (not percentages). Shown on the dashboards under "Commission" |
| Works Under | No | **Not in the company's sheet yet: add it to place people.** The mobile number or full name of the partner above them, who can be in the same sheet, in any order. Blank or missing: the one picked on the page; someone new is then under nobody, and someone already added stays where they are |
| Anything else (User Whats App No, Email ID, firm name, address, PAN...) | No | Kept on their profile, exactly as written |

- Columns can be in any order, similar headers are understood ("Name", "Mobile", "Role", "Amount Settelled"), and a title may stand above them. The row of letters under the headings, "Sr No" and rows with only formulas are skipped. Only the first tab with partners in it is read.
- **Commission is copied from the sheet.** Relive only compares it with the policy, as below. A partner's figures are seen by that partner, the distributor and super distributor above them, and the Super Admin; nobody beside or below them. The dashboards show the latest figures; each upload that changes them is kept as a new row in `partner_commissions`, so earlier figures aren't lost. Blank cells in an upload that changes the figures count as blank, not as "same as before".
- **The page checks the commission against the published policy before saving** (added 28 December 2026): CSP ₹40 and 2% of the settlement (4% for customers who registered 1 to 31 December 2026), distributor ₹10 and 0.5% (1%), for customers with an NPA or written-off loan. How many customers count comes from Relive; the amount settled and paid from the sheet. Each figure that is different shows next to the policy's, and a tick saves the policy's amounts instead. Without the tick the sheet's are saved as they are. Super distributors have no rate yet, so theirs aren't checked. When a partner has customers from both inside and outside the offer, the sheet doesn't say whose loan was settled, so the settlement commission is only checked to be between the two rates. The rates are in `shared/src/commission-policy.ts`.
- Uploading the sheet again doesn't switch on someone who is switched off. Someone deleted earlier does come back; the page says so first.
- A row with a problem is listed by its row number and left out; the others are saved. Fix it and upload the same sheet again: partners already added are updated, not doubled.
- The "anything else" columns are stored encrypted and only the Super Admin sees them. Of an Aadhaar number only the last 4 digits are kept; the rest never leaves the browser.
- Super distributors and distributors can upload a sheet too, but only its names and mobile numbers are used. Not with onboarding on: their new partners fill in the form.

Later, partners are meant to come from the company's own user table instead of a sheet.

## Where it lives

- `backend/src/services/hierarchy.ts`: the rules. `networkOf` is the filter that limits a distributor to their own network. `importPartners` saves a sheet.
- `shared/src/partner-sheet.ts` finds the columns, and `checkSheetRow` in `shared/src/index.ts` checks a row: used by the page and again by the server. `frontend/lib/partner-file.ts` opens the Excel or CSV file.
- `partner_commissions`: the sheet's commission figures. `agents.details_encrypted`: its other columns.
- `backend/src/app.ts`: one set of partner routes, at `/api/v1/admin/agents` for the Super Admin and `/api/v1/merchant/network` for distributors.
- `frontend/components/partner-board.tsx`: the list and actions, used by both `/admin/agents` and `/network`.
- `agents.parent_id`: who a partner works under (empty = directly under the Super Admin). `agents.deactivated_by_id`: the distributor who switched them off (empty = the Super Admin). The app refuses any other order of levels (`services/hierarchy.ts`); the database can't, so never change these two by hand.
- `backend/src/partner-hierarchy.e2e.test.ts`, `partner-sheet.e2e.test.ts` and `partner-tickets.e2e.test.ts`: the tests.

## Release

The levels went live on 31 December 2026 (`c401bf1`). On 1 January 2027 the tables for help tickets and onboarding were added to the live database (Neon branch `production`). A copy from just before is the Neon branch `backup-production-2027-01-01`.

Next is [partner onboarding](partner-onboarding.md#release): only a deploy, no migrations and no new settings.

### After the first deploy

1. Upload the onboarding sheet, or add the super distributors and then the distributors by hand. The existing CSPs can be in the sheet too (same mobile number, with "Works Under"), or use "Change who they work under".
2. Before the next `sync-relivedb`, add the same columns and tables to `relivedb` (MySQL). Until then the script stops without changing anything:

```sql
ALTER TABLE agents
  MODIFY kind ENUM('AGENT','MERCHANT','SUPER_DISTRIBUTOR','DISTRIBUTOR') NOT NULL DEFAULT 'AGENT',
  ADD COLUMN parent_id CHAR(36) NULL,
  ADD COLUMN deactivated_by_id CHAR(36) NULL,
  ADD COLUMN details_encrypted TEXT NULL,
  ADD KEY agents_parent_idx (parent_id);

CREATE TABLE partner_commissions (
  id CHAR(36) NOT NULL PRIMARY KEY,
  partner_id CHAR(36) NOT NULL,
  enquiries INT NULL,
  per_enquiry DECIMAL(14,2) NULL,
  enquiry_commission DECIMAL(14,2) NULL,
  amount_settled DECIMAL(14,2) NULL,
  settled_commission DECIMAL(14,2) NULL,
  total DECIMAL(14,2) NULL,
  paid DECIMAL(14,2) NULL,
  pending DECIMAL(14,2) NULL,
  uploaded_at DATETIME(3) NOT NULL,
  KEY partner_commissions_partner_idx (partner_id, uploaded_at)
);

CREATE TABLE partner_tickets (
  id CHAR(36) NOT NULL PRIMARY KEY,
  number INT NOT NULL UNIQUE,
  partner_id CHAR(36) NOT NULL,
  topic ENUM('COMMISSION','QR_CODE','CUSTOMER','PARTNERS','ACCOUNT','OTHER') NOT NULL,
  status ENUM('OPEN','ANSWERED','CLOSED') NOT NULL DEFAULT 'OPEN',
  unread TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL,
  last_message_at DATETIME(3) NOT NULL,
  KEY partner_tickets_partner_idx (partner_id, last_message_at)
);

CREATE TABLE partner_ticket_messages (
  id CHAR(36) NOT NULL PRIMARY KEY,
  ticket_id CHAR(36) NOT NULL,
  from_relive TINYINT(1) NOT NULL,
  body TEXT NOT NULL,
  created_at DATETIME(3) NOT NULL,
  KEY partner_ticket_messages_ticket_idx (ticket_id, created_at)
);
```

## Undo

The older code can't read the two new levels, so run this on the live database before going back to it. Distributors become switched-off merchants, and who works under whom is lost. Scans, referrals and customers are untouched. The new columns and table can stay.

```sql
BEGIN;
UPDATE agents SET parent_id = NULL WHERE parent_id IS NOT NULL;
UPDATE agents SET kind = 'MERCHANT', active = false WHERE kind IN ('SUPER_DISTRIBUTOR', 'DISTRIBUTOR');
COMMIT;
```
