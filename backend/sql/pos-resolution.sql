-- POS resolution by month, from the company MySQL (appcgreennewdb). Read-only: run it in DBeaver as it is.
-- Payments come from the lenders' report files uploaded into collection_outcome, so the figures are as of the latest upload.

-- A. What we resolved: accounts that paid each month and the POS (principal outstanding) of those accounts
WITH
-- 1. Unique payments. The same report files are uploaded again whenever they are updated, so drop the repeated rows.
payments AS (
  SELECT DISTINCT loan_account_number, collection_date, collection_amount
  FROM appcgreennewdb.collection_outcome
  WHERE collection_amount > 0 AND loan_account_number <> '' AND collection_date IS NOT NULL
),
-- 2. Total paid per account per month
paid AS (
  SELECT loan_account_number, CAST(DATE_FORMAT(collection_date, '%Y-%m-01') AS DATE) AS month, SUM(collection_amount) AS collected
  FROM payments
  GROUP BY loan_account_number, month
),
-- 3. The account's allocation for that month (its latest dossier row created before the month ended): POS, overdue and settlement amount
matched AS (
  SELECT p.month, p.collected, a.lender_id, a.total_demand, a.settlement_amount,
         CASE WHEN a.pos > 0 AND (a.loan_amount IS NULL OR a.loan_amount = 0 OR a.pos <= a.loan_amount * 1.5) THEN a.pos END AS pos -- some files have broken POS values
  FROM paid p
  LEFT JOIN LATERAL (
    SELECT d.lender_id, d.portfolio_outstanding AS pos, d.loan_amount, d.total_demand, d.settlement_amount
    FROM appcgreennewdb.dossier d
    WHERE d.loan_account_number = p.loan_account_number AND d.created_at < p.month + INTERVAL 1 MONTH
    ORDER BY d.created_at DESC
    LIMIT 1
  ) a ON TRUE
)
-- 4. Add up per month (the last row, with an empty month, is the total)
SELECT month,
       COUNT(*) AS accounts_paid,
       ROUND(SUM(collected)) AS amount_collected,
       ROUND(SUM(pos)) AS pos_of_paying_accounts,
       SUM(total_demand > 0 AND collected >= total_demand) AS accounts_overdue_cleared,
       ROUND(SUM(CASE WHEN total_demand > 0 AND collected >= total_demand THEN pos END)) AS pos_overdue_cleared,
       SUM((settlement_amount > 0 AND collected >= settlement_amount) OR (pos > 0 AND collected >= pos)) AS accounts_closed_or_settled,
       ROUND(SUM(CASE WHEN (settlement_amount > 0 AND collected >= settlement_amount) OR (pos > 0 AND collected >= pos) THEN pos END)) AS pos_closed_or_settled
FROM matched
GROUP BY month WITH ROLLUP;

-- B. What we were given: accounts and POS allocated each month (resolution % = A's POS / this POS)
SELECT CAST(DATE_FORMAT(created_at, '%Y-%m-01') AS DATE) AS month,
       COUNT(DISTINCT loan_account_number) AS accounts_allocated,
       ROUND(SUM(CASE WHEN portfolio_outstanding > 0 AND (loan_amount IS NULL OR loan_amount = 0 OR portfolio_outstanding <= loan_amount * 1.5) THEN portfolio_outstanding END)) AS pos_allocated
FROM appcgreennewdb.dossier
GROUP BY month
ORDER BY month;
