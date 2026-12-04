-- Resolved POS, with the rule set on 4 Dec 2026: a payment resolves its account's POS when, in the account's latest
-- allocation (dossier row) uploaded before the payment,
--   * the EMI is set and the payment matches it (to within ₹1, as EMIs carry paise), or
--   * there is no EMI and the payment is more than ₹3,000.
-- EMI = next_due_amount_a ("next due amount (A)" in the lender's file; dossier has no other EMI column).
-- Payments, each counted once (same account + date + amount = one payment: the lenders' report files are uploaded again
-- and again, and a payment's message is sometimes sent twice):
--   * the lenders' report files (collection_outcome), up to the latest payment date they hold (27 Nov 2026 as of the
--     28 Nov upload). They give the day, not the time, so any allocation uploaded by the end of that day counts;
--   * after that day, the live feed (collections_messages), up to now. The switch moves forward with each upload.
-- A lender whose files stop earlier (some reach only the 18th-25th) misses its payments up to that day until its next file.
-- An account counts once a month, on its first resolving payment that month.
-- POS above 1.5 x the loan amount is a broken value in some lender files: such an account counts with ₹0 POS.
-- Allocations start on 15 Jan 2026, so most payments before February have none and can't resolve.
-- Read-only: run in DBeaver. dossier.created_at is UTC and payment times are IST, hence the 330 minutes.
-- Every payment is worked out afresh on each run, so past and new payments need no extra step.

-- A. Every payment with its allocation, EMI, POS and whether it resolved. Export from the grid for a sheet.
WITH
cut AS (
  SELECT MAX(collection_date) AS last_day
  FROM appcgreennewdb.collection_outcome
  WHERE collection_amount > 0 AND loan_account_number <> '' AND collection_date <= DATE(UTC_TIMESTAMP() + INTERVAL 330 MINUTE)
),
pay AS (
  SELECT 'Lender file' AS source, u.loan_account_number AS loan_no, u.collection_amount AS amount,
         CAST(u.collection_date AS DATETIME) AS paid_at, CAST(u.collection_date AS DATETIME) + INTERVAL 1 DAY AS allocated_by
  FROM (SELECT DISTINCT loan_account_number, collection_date, collection_amount
        FROM appcgreennewdb.collection_outcome
        WHERE collection_amount > 0 AND loan_account_number <> '' AND collection_date IS NOT NULL) u
  JOIN cut ON u.collection_date <= cut.last_day
  UNION ALL
  SELECT 'Live', m.loan_no, m.amount_collected, MIN(m.date_of_message_sent), MIN(m.date_of_message_sent)
  FROM appcgreennewdb.collections_messages m
  JOIN cut ON m.date_of_message_sent >= cut.last_day + INTERVAL 1 DAY
  WHERE m.amount_collected > 0
    AND (m.version_status IS NULL OR m.version_status <> 'DELETED')
    AND m.date_of_message_sent <= UTC_TIMESTAMP() + INTERVAL 330 MINUTE
    AND m.loan_no IS NOT NULL AND m.loan_no <> ''
  GROUP BY m.loan_no, DATE(m.date_of_message_sent), m.amount_collected
),
matched AS (
  SELECT p.*, a.dossier_code, a.lender_id, a.allocated_on_utc, COALESCE(a.emi, 0) AS emi, a.loan_amount, a.pos_in_file,
         CASE WHEN a.pos_in_file > 0 AND (a.loan_amount IS NULL OR a.loan_amount = 0 OR a.pos_in_file <= a.loan_amount * 1.5)
              THEN a.pos_in_file END AS pos
  FROM pay p
  LEFT JOIN LATERAL (
    SELECT d.dossier_code, d.lender_id, d.created_at AS allocated_on_utc, d.next_due_amount_a AS emi, d.loan_amount,
           d.portfolio_outstanding AS pos_in_file
    FROM appcgreennewdb.dossier d
    WHERE d.loan_account_number = p.loan_no AND d.is_removed = 0 AND d.created_at <= p.allocated_by - INTERVAL 330 MINUTE
    ORDER BY d.created_at DESC, d.id DESC
    LIMIT 1
  ) a ON TRUE
),
rated AS (
  SELECT matched.*,
         allocated_on_utc IS NOT NULL AND ((emi > 0 AND ABS(amount - emi) <= 1) OR (emi = 0 AND amount > 3000)) AS resolved
  FROM matched
),
counted AS (
  SELECT rated.*,
         resolved AND ROW_NUMBER() OVER (PARTITION BY loan_no, DATE_FORMAT(paid_at, '%Y-%m'), resolved ORDER BY paid_at, amount DESC) = 1 AS counts
  FROM rated
)
SELECT c.source, c.paid_at, c.loan_no, l.name AS lender, c.amount, c.dossier_code, c.allocated_on_utc, c.emi, c.loan_amount,
       c.pos_in_file, c.pos,
       CASE WHEN c.allocated_on_utc IS NULL           THEN 'No allocation before the payment'
            WHEN c.emi > 0 AND ABS(c.amount - c.emi) <= 1 THEN 'Paid the EMI'
            WHEN c.emi > 0                             THEN 'Did not match the EMI'
            WHEN c.amount > 3000                       THEN 'No EMI, paid over 3,000'
            ELSE 'No EMI, paid 3,000 or less' END AS rule,
       c.resolved,
       c.counts,                                                 -- 1 = its POS is added to the cards
       IF(c.counts, COALESCE(c.pos, 0), 0) AS pos_added,
       IF(c.resolved AND c.pos IS NULL, 'POS missing or broken in lender file', '') AS note
FROM counted c
LEFT JOIN appcgreennewdb.lenders l ON l.id = c.lender_id
ORDER BY c.paid_at DESC, c.loan_no;

-- B. The four cards: resolved POS and accounts today, this month, this financial year (from 1 April) and till date.
-- Repeats A's steps, as DBeaver runs each statement on its own.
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
),
counted AS (
  SELECT loan_no, paid_at, COALESCE(pos, 0) AS pos
  FROM (SELECT matched.*, ROW_NUMBER() OVER (PARTITION BY loan_no, DATE_FORMAT(paid_at, '%Y-%m') ORDER BY paid_at, amount DESC) AS nth
        FROM matched
        WHERE allocated_on_utc IS NOT NULL AND ((emi > 0 AND ABS(amount - emi) <= 1) OR (emi = 0 AND amount > 3000))) r
  WHERE nth = 1
),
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
FROM counted c CROSS JOIN b;
