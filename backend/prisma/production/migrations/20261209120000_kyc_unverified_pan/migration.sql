-- Signup asks for first name, last name and PAN, then goes straight to the bureaus (no NSDL "PAN Premium" lookup).
-- The typed PAN is kept on a kyc_verifications row with this status, encrypted, so report retries can send it again.
-- Rollback: prisma/production/rollbacks/20261209120000_kyc_unverified_pan.down.sql
ALTER TYPE "KycStatus" ADD VALUE 'UNVERIFIED';
