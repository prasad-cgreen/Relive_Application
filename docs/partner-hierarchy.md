# Partner hierarchy

**Super Admin > super distributor > distributor > CSP.** Decided 25 December 2026. Company agents are from before these levels. They can't be added any more, on the page or from a sheet. Those already there keep their QR codes and referral codes, and show under "Everyone", marked Agent.

On screen a merchant is called a **CSP**. In the code and database it is still `MERCHANT`, so existing shops, QR codes and sign-ins carry on unchanged.

## Who signs in where

| Level | Signs in at (on `admin.relive.co.in`) | With | Opens |
|---|---|---|---|
| Super Admin | `/` | The shared admin password | `/`: every partner |
| Super distributor | `/merchant/login` | Mobile number and OTP | `/network`: their distributors and those distributors' CSPs |
| Distributor | `/merchant/login` | Mobile number and OTP | `/network`: their CSPs |
| CSP | `/merchant/login` | Mobile number and OTP | `/merchant`: their own numbers and QR codes |

## Who may do what

"Network" means everyone under a partner. Nobody can see or change a partner outside their own network.

| | Super Admin | Super distributor | Distributor |
|---|---|---|---|
| Add partners (one, or a sheet) | Any level | Distributors, and CSPs under one of their distributors | CSPs under themselves |
| Add a number that is already registered | Updates that partner | Refused | Refused |
| See scans, referrals and onboarded customers | Everyone | Their network | Their network |
| See customers | Full name, full mobile number and loan status; also why there is no report, and scan locations | First name, last 4 digits and loan status | First name, last 4 digits and loan status |
| Show QR codes, set a CSP's pamphlet number | Yes | Their network | Their network |
| Switch off and on | Yes | Their network, but can't undo a switch-off by Relive | Their network, but can't undo a switch-off from above |
| Move under someone else, delete | Yes | No | No |

- The Super Admin sees customers in full, on the page and in the report (decided 28 December 2026). For distributors, names show as "Neha ####" with the last 4 digits; the rest never leaves the server. A CSP still sees the first letter and last 4 digits, and loan status as totals only.
- A super distributor's or distributor's numbers are the totals of everyone under them. They have no QR code, and their mobile number is not a referral code.
- Switching off a distributor signs them out. The CSPs under them keep working.
- Someone with partners under them can't be deleted until those are moved or deleted.
- To change someone's level, delete them, then add the number again at the new level. Their history stays.
- Moving a CSP or distributor moves all their numbers, past ones too, to the new network.

## The dashboard, top to bottom

Made simpler on 28 December 2026, for a Super Admin who sees it for the first time.

1. **Who manages whom:** how many super distributors, distributors and CSPs there are. A click shows them in the list.
2. **Four numbers since the start:** QR scans, Registered (signed up and gave their PAN), Onboarded (their credit report is ready), and Commission (paid and still to pay, from the sheet).
3. **The last 30 days** as a chart, and the CSPs who bring in most. A distributor sees their own commission there.
4. **The list,** with everyone right under the person they work under. "View team" opens a distributor's page, "QR code" a CSP's code.

Words on screen: "switched off" is `active = false`, and "deleted" with past numbers kept is `archived_at`.

## The report

Added 28 December 2026. Every level has **Download report** at the top of their dashboard:

| Choice | What is in it |
|---|---|
| Excel: full report | Tabs: Summary, Partners, Customers, Last 30 days. A CSP has QR codes instead of Partners |
| CSV: partners | The Partners tab. Not for a CSP |
| CSV: customers | The Customers tab: all of them, not only the latest 50 as on the page |

- It shows nothing the person can't see on their pages. The Super Admin: everyone, with customers' full names and numbers, and the sheet's other columns. Distributors: only the people under them, names as "Neha ####", the last 4 digits of the number. A CSP gets the first letter only, and loan status as totals.
- In the Partners tab a distributor's numbers include everyone under them, as on the page, so adding up that column counts people twice. The Summary has the right totals.
- Every download is recorded in the audit log (`REPORT_DOWNLOADED`: who, which file, how many customers).
- Code: `backend/src/services/report.ts` (what is in it), `backend/src/lib/spreadsheet.ts` (writes the files), `frontend/components/download-report.tsx`.

## The onboarding sheet

The Super Admin uploads the company's sheet ("Relive Import Format.xlsx") at **Partners > Upload sheet**. Every row becomes a partner's profile, and they can sign in at once. The page shows every row before anything is saved, and has a template to download with the same columns plus "Works Under".

| Column | Needed | What to write |
|---|---|---|
| User Type | No | Super Distributor, Distributor or CSP. Blank: the level picked on the page |
| User Name | Yes | Shop, business or person |
| User Mobile No | Yes | The number they sign in with |
| No of Enquiry, Commission of Per Enquiry, Enquiry Commission Generated, Amount Settled, Settled Amount Commission, Total Commission, Commission Paid, Commission Pending | No | A whole number of enquiries, and amounts in rupees (not percentages). Shown on the dashboards under "Commission" |
| Works Under | No | **Not in the company's sheet yet: add it to place people.** The mobile number or full name of the partner above them, who can be in the same sheet, in any order. Blank or missing: the one picked on the page; someone new is then under nobody, and someone already added stays where they are |
| Anything else (User Whats App No, Email ID, firm name, address, PAN...) | No | Kept on their profile, exactly as written |

- Columns can be in any order, similar headers are understood ("Name", "Mobile", "Role", "Amount Settelled"), and a title may stand above them. The row of letters under the headings, "Sr No" and rows with only formulas are skipped. Only the first tab with partners in it is read.
- **Commission is copied from the sheet, never worked out or checked by Relive.** A partner's figures are seen by that partner, the distributor and super distributor above them, and the Super Admin; nobody beside or below them. The dashboards show the latest figures; each upload that changes them is kept as a new row in `partner_commissions`, so earlier figures aren't lost. Blank cells in an upload that changes the figures count as blank, not as "same as before".
- Uploading the sheet again doesn't switch on someone who is switched off. Someone deleted earlier does come back; the page says so first.
- A row with a problem is listed by its row number and left out; the others are saved. Fix it and upload the same sheet again: partners already added are updated, not doubled.
- The "anything else" columns are stored encrypted and only the Super Admin sees them. Of an Aadhaar number only the last 4 digits are kept; the rest never leaves the browser.
- Super distributors and distributors can upload a sheet too, but only its names and mobile numbers are used.

Later, partners are meant to come from the company's own user table instead of a sheet.

## Where it lives

- `backend/src/services/hierarchy.ts`: the rules. `networkOf` is the filter that limits a distributor to their own network. `importPartners` saves a sheet.
- `shared/src/partner-sheet.ts` finds the columns, and `checkSheetRow` in `shared/src/index.ts` checks a row: used by the page and again by the server. `frontend/lib/partner-file.ts` opens the Excel or CSV file.
- `partner_commissions`: the sheet's commission figures. `agents.details_encrypted`: its other columns.
- `backend/src/app.ts`: one set of partner routes, at `/api/v1/admin/agents` for the Super Admin and `/api/v1/merchant/network` for distributors.
- `frontend/components/partner-board.tsx`: the list and actions, used by both `/admin/agents` and `/network`.
- `agents.parent_id`: who a partner works under (empty = directly under the Super Admin). `agents.deactivated_by_id`: the distributor who switched them off (empty = the Super Admin). A database trigger refuses any other order of levels.
- `backend/src/partner-hierarchy.e2e.test.ts` and `partner-sheet.e2e.test.ts`: the tests.

## Release

No new environment variables.

1. Run the two migrations on the live database **before** deploying: `npm run db:migrate`. They only add to the database, and the code already running keeps working with it.
2. Deploy the API and the website together. Every existing merchant becomes a CSP directly under the Super Admin.
3. Upload the onboarding sheet, or add the super distributors and then the distributors by hand. The existing CSPs can be in the sheet too (same mobile number, with "Works Under"), or use "Change who they work under".
4. Before the next `sync-relivedb`, add the same columns and table to `relivedb` (MySQL). Until then the script stops without changing anything:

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
```

## Undo

The older code can't read the two new levels, so run this on the live database before going back to it. Distributors become switched-off merchants, and who works under whom is lost. Scans, referrals and customers are untouched. The new columns and table can stay.

```sql
BEGIN;
UPDATE agents SET parent_id = NULL WHERE parent_id IS NOT NULL;
UPDATE agents SET kind = 'MERCHANT', active = false WHERE kind IN ('SUPER_DISTRIBUTOR', 'DISTRIBUTOR');
COMMIT;
```
