-- POS resolution from the live payments (collections_messages) and the allocation (dossier) of each account that paid.
-- Read-only: run in DBeaver against the company MySQL, then export the results to Excel (right-click the grid > Export).
-- Same payment filters as the landing page's live strip (cgreen-public-views.sql), so "Any payment" lines up with the site.
-- An account's POS comes from its latest dossier row created before the payment month ended; POS above 1.5 x the loan
-- amount is a broken value in the lender's file and is left out. Names are left out: the loan number identifies the account.

-- A. Detail: one row per account per month it paid, with its allocation that month and which definitions it meets.
WITH
paid AS (
  SELECT loan_no,
         CAST(DATE_FORMAT(date_of_message_sent, '%Y-%m-01') AS DATE) AS month,
         MAX(client_name)          AS client_name,
         COUNT(*)                  AS payments,
         SUM(amount_collected)     AS collected,
         MIN(date_of_message_sent) AS first_paid,
         MAX(date_of_message_sent) AS last_paid
  FROM appcgreennewdb.collections_messages
  WHERE amount_collected > 0
    AND (version_status IS NULL OR version_status <> 'DELETED')
    AND date_of_message_sent <= UTC_TIMESTAMP() + INTERVAL 330 MINUTE
    AND loan_no IS NOT NULL AND loan_no <> ''
  GROUP BY loan_no, month
),
matched AS (
  SELECT p.*, a.dossier_code, a.allocated_on, a.lender_id, a.loan_amount, a.total_demand, a.settlement_amount, a.raw_pos,
         CASE WHEN a.raw_pos > 0 AND (a.loan_amount IS NULL OR a.loan_amount = 0 OR a.raw_pos <= a.loan_amount * 1.5) THEN a.raw_pos END AS pos
  FROM paid p
  LEFT JOIN LATERAL (
    SELECT d.dossier_code, d.created_at AS allocated_on, d.lender_id, d.portfolio_outstanding AS raw_pos,
           d.loan_amount, d.total_demand, d.settlement_amount
    FROM appcgreennewdb.dossier d
    WHERE d.loan_account_number = p.loan_no AND d.created_at < p.month + INTERVAL 1 MONTH
    ORDER BY d.created_at DESC
    LIMIT 1
  ) a ON TRUE
)
SELECT month, loan_no, client_name, lender_id, payments, ROUND(collected) AS collected, first_paid, last_paid,
       dossier_code, allocated_on, ROUND(pos) AS pos, ROUND(raw_pos) AS pos_in_file, loan_amount, total_demand, settlement_amount,
       CASE WHEN allocated_on IS NULL THEN 'No allocation found'
            WHEN pos IS NULL THEN 'POS missing or broken'
            ELSE '' END AS pos_note,
       total_demand > 0 AND collected >= total_demand AS overdue_cleared,
       (settlement_amount > 0 AND collected >= settlement_amount) OR (pos > 0 AND collected >= pos) AS closed_or_settled
FROM matched
ORDER BY month DESC, collected DESC;

-- B. Summary by month (the last row, with an empty month, is the total): the POS resolved under each definition, and as
-- a % of the POS allocated that month. Repeats A's first two steps, as DBeaver runs each statement on its own.
WITH
paid AS (
  SELECT loan_no,
         CAST(DATE_FORMAT(date_of_message_sent, '%Y-%m-01') AS DATE) AS month,
         SUM(amount_collected) AS collected
  FROM appcgreennewdb.collections_messages
  WHERE amount_collected > 0
    AND (version_status IS NULL OR version_status <> 'DELETED')
    AND date_of_message_sent <= UTC_TIMESTAMP() + INTERVAL 330 MINUTE
    AND loan_no IS NOT NULL AND loan_no <> ''
  GROUP BY loan_no, month
),
matched AS (
  SELECT p.month, p.collected, a.total_demand, a.settlement_amount,
         CASE WHEN a.raw_pos > 0 AND (a.loan_amount IS NULL OR a.loan_amount = 0 OR a.raw_pos <= a.loan_amount * 1.5) THEN a.raw_pos END AS pos
  FROM paid p
  LEFT JOIN LATERAL (
    SELECT d.portfolio_outstanding AS raw_pos, d.loan_amount, d.total_demand, d.settlement_amount
    FROM appcgreennewdb.dossier d
    WHERE d.loan_account_number = p.loan_no AND d.created_at < p.month + INTERVAL 1 MONTH
    ORDER BY d.created_at DESC
    LIMIT 1
  ) a ON TRUE
),
totals AS (
  SELECT month,
         COUNT(*)                AS accounts_paid,
         ROUND(SUM(collected))   AS amount_collected,
         SUM(pos IS NULL)        AS accounts_without_pos,
         -- 1. Any payment: every account that paid counts its POS
         ROUND(SUM(pos))         AS pos_any_payment,
         -- 2. Overdue cleared: paid at least the full overdue demand that month
         SUM(total_demand > 0 AND collected >= total_demand)                                   AS accounts_overdue_cleared,
         ROUND(SUM(CASE WHEN total_demand > 0 AND collected >= total_demand THEN pos END))     AS pos_overdue_cleared,
         -- 3. Closed or settled: paid at least the settlement amount, or the whole POS
         SUM((settlement_amount > 0 AND collected >= settlement_amount) OR (pos > 0 AND collected >= pos)) AS accounts_closed_or_settled,
         ROUND(SUM(CASE WHEN (settlement_amount > 0 AND collected >= settlement_amount) OR (pos > 0 AND collected >= pos) THEN pos END)) AS pos_closed_or_settled
  FROM matched
  GROUP BY month WITH ROLLUP
),
-- POS allocated each month, counting an account once even when it came in more than one file that month (latest row).
allocated AS (
  SELECT month, SUM(pos) AS pos_allocated
  FROM (
    SELECT CAST(DATE_FORMAT(created_at, '%Y-%m-01') AS DATE) AS month,
           CASE WHEN portfolio_outstanding > 0 AND (loan_amount IS NULL OR loan_amount = 0 OR portfolio_outstanding <= loan_amount * 1.5)
                THEN portfolio_outstanding END AS pos,
           ROW_NUMBER() OVER (PARTITION BY loan_account_number, CAST(DATE_FORMAT(created_at, '%Y-%m-01') AS DATE)
                              ORDER BY created_at DESC, id DESC) AS nth
    FROM appcgreennewdb.dossier
    WHERE created_at >= (SELECT MIN(month) FROM paid)
  ) rows_by_account
  WHERE nth = 1
  GROUP BY month
)
SELECT t.*,
       ROUND(a.pos_allocated)                                AS pos_allocated,
       ROUND(100 * t.pos_any_payment / a.pos_allocated, 1)       AS pct_any_payment,
       ROUND(100 * t.pos_overdue_cleared / a.pos_allocated, 1)   AS pct_overdue_cleared,
       ROUND(100 * t.pos_closed_or_settled / a.pos_allocated, 1) AS pct_closed_or_settled
FROM totals t
LEFT JOIN allocated a ON a.month = t.month
ORDER BY t.month IS NULL, t.month DESC;
