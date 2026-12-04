-- Dossier details of the accounts that paid (unique payments in collection_outcome): one row per account per month it
-- was allocated, with what it paid that month. Same as the "Dossiers (unique)" sheet. Read-only: run in DBeaver.
-- For every dossier column, replace the final SELECT list with r.* (that includes customer names, phones and addresses).
WITH
-- Unique payments: the same lender report files are uploaded again and again, so account + date + amount = one payment.
payments AS (
  SELECT DISTINCT loan_account_number, collection_date, collection_amount
  FROM appcgreennewdb.collection_outcome
  WHERE collection_amount > 0 AND loan_account_number <> '' AND collection_date IS NOT NULL
),
paid AS (
  SELECT loan_account_number, DATE_FORMAT(collection_date, '%Y-%m') AS month,
         COUNT(*) AS payments, SUM(collection_amount) AS amount_paid
  FROM payments
  GROUP BY loan_account_number, month
),
-- Every allocation row of those accounts (removed ones left out). An account sent more than once in a month is kept
-- once: a processed row before a failed one, then the latest upload.
ranked AS (
  SELECT d.*, DATE_FORMAT(d.created_at, '%Y-%m') AS month,
         COUNT(*) OVER (PARTITION BY d.loan_account_number, DATE_FORMAT(d.created_at, '%Y-%m')) AS rows_that_month,
         ROW_NUMBER() OVER (PARTITION BY d.loan_account_number, DATE_FORMAT(d.created_at, '%Y-%m')
                            ORDER BY d.status = 'failed', d.created_at DESC, d.id DESC) AS nth
  FROM appcgreennewdb.dossier d
  WHERE d.is_removed = 0
    AND d.loan_account_number IN (SELECT loan_account_number FROM payments)
)
SELECT r.month,
       r.loan_account_number,
       r.dossier_code          AS allocation_file,
       r.created_at            AS allocated_on,
       r.status                AS allocation_status, -- "failed": received, but the import job crashed; the data is real
       r.rows_that_month,
       l.name                  AS lender,
       p.name                  AS product,
       r.loan_product_category,
       r.dpd_bucket,
       r.dpd_days,
       r.loan_amount,
       r.portfolio_outstanding AS pos_in_file,
       -- POS above 1.5 x the loan amount is a broken value in some lender files
       CASE WHEN r.portfolio_outstanding > 0 AND (r.loan_amount IS NULL OR r.loan_amount = 0 OR r.portfolio_outstanding <= r.loan_amount * 1.5)
            THEN r.portfolio_outstanding END AS pos_cleaned,
       r.total_demand,
       r.overdue_amount_b      AS overdue_amount,
       r.settlement_amount,
       r.status_of_loan,
       COALESCE(pd.payments, 0)    AS payments_that_month,
       COALESCE(pd.amount_paid, 0) AS paid_that_month
FROM ranked r
LEFT JOIN appcgreennewdb.lenders l ON l.id = r.lender_id
LEFT JOIN appcgreennewdb.product p ON p.id = r.product_id
LEFT JOIN paid pd ON pd.loan_account_number = r.loan_account_number AND pd.month = r.month
WHERE r.nth = 1
ORDER BY r.month DESC, r.loan_account_number;
