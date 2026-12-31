import { defineConfig } from "vitest/config";

// Tests always use mock providers: real IndiConnect calls send SMS and are billed. No Turnstile check (empty = unset).
// One file at a time: the end-to-end files share one database (and the admin password).
export default defineConfig({
  test: { fileParallelism: false, env: { NODE_ENV: "test", OTP_PROVIDER: "mock", PAN_PROVIDER: "mock", BUREAU_PROVIDER: "mock", TURNSTILE_SECRET_KEY: "", KYC_ENCRYPTION_KEY: "only-for-the-tests-kyc-key-0123456789" } },
});
