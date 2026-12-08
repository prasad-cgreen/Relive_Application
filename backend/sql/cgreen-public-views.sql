-- The views behind the landing page's "Resolution in action" strip (GET /api/v1/public/collections), in CGreen's MySQL
-- database cgreeninternalworkdb. They read appcgreennewdb (payments, allocations). The two public_* views expose only
-- totals and the 3 latest resolutions: no loan numbers or lenders, and of a borrower's name only its first two letters.
-- The website's login needs SELECT on those two only; pos_resolutions (which has loan numbers) is read through them.
-- Run in DBeaver (or any MySQL client) by a user with CREATE VIEW on cgreeninternalworkdb and SELECT on appcgreennewdb.
-- The database's clock (and dossier.created_at) is UTC while payment times are IST wall-clock, hence the 330 minutes.

-- Every POS resolution: one row per account per month, on its first resolving payment. A payment resolves its
-- account's POS when, in the account's latest allocation (dossier row) uploaded before it, the EMI (next_due_amount_a)
-- is set and the payment matches it to within ₹1, or there is no EMI and the payment is over ₹3,000. Payments, each
-- counted once (same account + date + amount): the lenders' report files (collection_outcome) up to the latest payment
-- date they hold, then the live feed (collections_messages) from the next day to now. POS above 1.5 x the loan amount is
-- broken in some lender files and counts as ₹0. Statement B of backend/sql/pos-resolved-emi.sql, which lists every
-- payment, is the same rule. Takes ~4 s, so the API reads the views below once a minute.
CREATE OR REPLACE VIEW cgreeninternalworkdb.pos_resolutions AS
WITH
cut AS (
  SELECT MAX(collection_date) AS last_day
  FROM appcgreennewdb.collection_outcome
  WHERE collection_amount > 0 AND loan_account_number <> '' AND collection_date <= DATE(UTC_TIMESTAMP() + INTERVAL 330 MINUTE)
),
pay AS (
  SELECT u.loan_account_number AS loan_no, u.collection_amount AS amount,
         CAST(u.collection_date AS DATETIME) AS paid_at, CAST(u.collection_date AS DATETIME) + INTERVAL 1 DAY AS allocated_by
  FROM (SELECT DISTINCT loan_account_number, collection_date, collection_amount
        FROM appcgreennewdb.collection_outcome
        WHERE collection_amount > 0 AND loan_account_number <> '' AND collection_date IS NOT NULL) u
  JOIN cut ON u.collection_date <= cut.last_day
  UNION ALL
  SELECT m.loan_no, m.amount_collected, MIN(m.date_of_message_sent), MIN(m.date_of_message_sent)
  FROM appcgreennewdb.collections_messages m
  JOIN cut ON m.date_of_message_sent >= cut.last_day + INTERVAL 1 DAY
  WHERE m.amount_collected > 0
    AND (m.version_status IS NULL OR m.version_status <> 'DELETED')
    AND m.date_of_message_sent <= UTC_TIMESTAMP() + INTERVAL 330 MINUTE
    AND m.loan_no IS NOT NULL AND m.loan_no <> ''
  GROUP BY m.loan_no, DATE(m.date_of_message_sent), m.amount_collected
),
matched AS (
  SELECT p.*, a.allocated_on_utc, COALESCE(a.emi, 0) AS emi,
         CASE WHEN a.pos_in_file > 0 AND (a.loan_amount IS NULL OR a.loan_amount = 0 OR a.pos_in_file <= a.loan_amount * 1.5)
              THEN a.pos_in_file END AS pos
  FROM pay p
  LEFT JOIN LATERAL (
    SELECT d.created_at AS allocated_on_utc, d.next_due_amount_a AS emi, d.loan_amount, d.portfolio_outstanding AS pos_in_file
    FROM appcgreennewdb.dossier d
    WHERE d.loan_account_number = p.loan_no AND d.is_removed = 0 AND d.created_at <= p.allocated_by - INTERVAL 330 MINUTE
    ORDER BY d.created_at DESC, d.id DESC
    LIMIT 1
  ) a ON TRUE
)
SELECT loan_no, paid_at, COALESCE(pos, 0) AS pos
FROM (SELECT matched.*, ROW_NUMBER() OVER (PARTITION BY loan_no, DATE_FORMAT(paid_at, '%Y-%m') ORDER BY paid_at, amount DESC) AS nth
      FROM matched
      WHERE allocated_on_utc IS NOT NULL AND ((emi > 0 AND ABS(amount - emi) <= 1) OR (emi = 0 AND amount > 3000))) r
WHERE nth = 1;

-- The 3 latest resolutions (with a POS), newest first: the first two letters of the borrower's name and the product,
-- from the account's latest live-feed message; the POS resolved; and when (IST; a lender-file payment has no time).
CREATE OR REPLACE VIEW cgreeninternalworkdb.public_collection_feed AS
SELECT
  LEFT(TRIM(m.customer_name), 2) AS name_start,
  CASE
    WHEN UPPER(m.client_name) LIKE '%CC%'                       THEN 'Credit card'
    WHEN UPPER(m.client_name) LIKE '%JLG%'                      THEN 'Microfinance / group loan'
    WHEN UPPER(m.client_name) REGEXP 'TW|TVS'                   THEN 'Two-wheeler loan'
    WHEN UPPER(m.client_name) LIKE '%AVIOM%'                    THEN 'Home loan'
    WHEN UPPER(m.client_name) REGEXP 'CHOLA|SHRI|SRFC|MAHINDRA' THEN 'Vehicle loan'
    ELSE 'Personal loan'
  END                             AS product,
  ROUND(r.pos)                    AS pos,
  r.paid_at                       AS resolved_at_ist
FROM (
  SELECT loan_no, paid_at, pos FROM cgreeninternalworkdb.pos_resolutions pr
  WHERE pos > 0
  ORDER BY paid_at DESC, loan_no
  LIMIT 3
) r
LEFT JOIN LATERAL (
  SELECT customer_name, client_name FROM appcgreennewdb.collections_messages
  WHERE loan_no = r.loan_no AND (version_status IS NULL OR version_status <> 'DELETED')
  ORDER BY id DESC
  LIMIT 1
) m ON TRUE
ORDER BY r.paid_at DESC, r.loan_no;

-- Resolved POS and the accounts it came from: today, this month, this financial year (from 1 April) and till date.
-- An account counts once a month (see pos_resolutions).
CREATE OR REPLACE VIEW cgreeninternalworkdb.public_collection_totals AS
WITH
b AS (
  SELECT DATE(n) AS today, CAST(DATE_FORMAT(n, '%Y-%m-01') AS DATE) AS month_start,
         MAKEDATE(YEAR(n) - (MONTH(n) < 4), 1) + INTERVAL 3 MONTH AS fy_start
  FROM (SELECT UTC_TIMESTAMP() + INTERVAL 330 MINUTE AS n) x
)
SELECT ROUND(SUM(IF(c.paid_at >= b.today, c.pos, 0)))                      AS today_pos,
       COUNT(DISTINCT IF(c.paid_at >= b.today, c.loan_no, NULL))           AS today_accounts,
       ROUND(SUM(IF(c.paid_at >= b.month_start, c.pos, 0)))                AS month_pos,
       COUNT(DISTINCT IF(c.paid_at >= b.month_start, c.loan_no, NULL))     AS month_accounts,
       ROUND(SUM(IF(c.paid_at >= b.fy_start, c.pos, 0)))                   AS year_pos,
       COUNT(DISTINCT IF(c.paid_at >= b.fy_start, c.loan_no, NULL))        AS year_accounts,
       ROUND(SUM(c.pos))                                                   AS all_pos,
       COUNT(DISTINCT c.loan_no)                                           AS all_accounts
FROM cgreeninternalworkdb.pos_resolutions c CROSS JOIN b;
