-- Everything a provider answered (OTP, NSDL PAN, Experian, CRIF), kept with each call. Additive and nullable:
-- earlier calls stay empty (their answers were not kept), and the running API keeps working.
ALTER TABLE "api_transactions" ADD COLUMN "raw_response" JSONB;
