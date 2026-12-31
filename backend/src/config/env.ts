import { config as loadEnv } from "dotenv";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

for (const file of [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../frontend/.env.local")]) {
  if (existsSync(file)) loadEnv({ path: file, override: false });
}

const schema = z.object({
  // Unset = production (the strict checks below): local .env files say development explicitly.
  NODE_ENV: z.enum(["development", "test", "production"]).default("production"),
  PORT: z.coerce.number().int().positive().default(4100),
  // 0.0.0.0 in Docker so the container port is reachable; 127.0.0.1 locally.
  HOST: z.string().min(1).default("127.0.0.1"),
  // Every address the web app is served on, staff/merchant address included (production: https://relive.co.in,https://admin.relive.co.in).
  FRONTEND_ORIGIN: z.string().default("http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173,http://admin.localhost:3000,http://admin.localhost:5173"),
  DATABASE_URL: z.string().url(),
  DATABASE_URL_UNPOOLED: z.string().url(),
  AUDIT_DATABASE_URL: z.string().url().optional(),
  AUDIT_DATABASE_URL_UNPOOLED: z.string().url().optional(),
  SESSION_SECRET: z.string().min(24).default("relive-local-session-pepper-change-me"),
  OTP_PEPPER: z.string().min(24).default("relive-local-otp-pepper-change-me-now"),
  DATA_ENCRYPTION_KEY: z.string().min(24).default("relive-local-data-key-change-me-please"),
  // Encrypts what new partners fill in and the photos of their documents. Its own key, as DATA_ENCRYPTION_KEY may still be the
  // placeholder on the live server. It is also the switch: without it partner onboarding is off, its tables aren't needed, and
  // partners are added as before.
  KYC_ENCRYPTION_KEY: z.string().min(24).optional(),
  OTP_MOCK_CODE: z.string().regex(/^\d{6}$/).default("123456"),
  // Per service: mock (local fakes, OTP = OTP_MOCK_CODE) or indiconnect (real, billed API calls).
  OTP_PROVIDER: z.enum(["mock", "indiconnect", "smartping"]).default("mock"),
  // Smartping SPARC SMS account (OTP_PROVIDER=smartping): user ID ending in .trans, and its Secret Key.
  SMARTPING_USERNAME: z.string().min(1).optional(),
  SMARTPING_PASSWORD: z.string().min(1).optional(),
  PAN_PROVIDER: z.enum(["mock", "indiconnect"]).default("mock"),
  BUREAU_PROVIDER: z.enum(["mock", "indiconnect"]).default("mock"),
  INDICONNECT_BASE_URL: z.string().url().default("https://api.staging.indiconnect.in"),
  INDICONNECT_SERVICE_KEY: z.string().min(1).optional(),
  // Full Authorization header value: "x-api-access <indc_key>:<ac_key>"
  INDICONNECT_AUTHORIZATION: z.string().min(1).optional(),
  INDICONNECT_APP_ID: z.string().min(1).default("verification_v1"),
  INDICONNECT_PROVIDER_CODE: z.string().min(1).optional(),
  INDICONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000), // OTP send/verify, PAN; frontend lib/api.ts timeout must stay above 2x this
  // Bureau pulls are slow (report generation) and billable, so they get their own, longer timeout.
  INDICONNECT_BUREAU_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  // "Get help" leads are emailed here. SMTP_URL e.g. smtps://user%40domain:password@smtp.host:465; unset = no emails.
  LEADS_EMAIL: z.string().email().default("relive@cgreen.in"),
  SMTP_URL: z.string().url().optional(),
  // Cloudflare Turnstile: stops bots from triggering (billed) OTP SMS. Unset = no check (local dev, tests).
  TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
  // One switch for the check, website and API together: "false" in frontend/.env.local (also read here) turns it off
  // on a developer's machine. Ignored in production, where the check always runs.
  NEXT_PUBLIC_TURNSTILE_ENABLED: z.enum(["true", "false"]).optional(),
  // OpenAI key for the personalised dashboard summary (prompt: prompts/dashboard-summary.md). Unset = rule-based summary.
  OPENAI_API_KEY: z.string().min(1).optional(),
  OPENAI_MODEL: z.string().min(1).default("gpt-5.4-mini"),
  // Reverse-geocoding for QR scan locations: turns the customer's phone coordinates into a readable address.
  // GEOCODE_ENABLED=false turns it off (coordinates are still stored). The default endpoint is OpenStreetMap's
  // Nominatim (free, no key; mind its usage policy). LocationIQ/MapTiler use the same lat/lon/display_name shape:
  // point GEOCODE_URL at their /reverse endpoint and set GEOCODE_API_KEY. Only coordinates are sent, never user details.
  GEOCODE_ENABLED: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  GEOCODE_URL: z.string().url().default("https://nominatim.openstreetmap.org/reverse"),
  GEOCODE_API_KEY: z.string().min(1).optional(),
  GEOCODE_TIMEOUT_MS: z.coerce.number().int().positive().default(2500), // kept short: saving a referral waits on it
  // CGreen's MySQL, for Super Admin sign-in and the landing page's live collection figures: mysql://user:password@host:port
  // (password URL-encoded). The login needs SELECT on the cgreeninternalworkdb.public_collection_* views and on seven
  // columns of appcgreennewdb.users (docs/partner-hierarchy.md). Locally that's the SSH tunnel (`ssh -N cgreen-db` ->
  // 127.0.0.1:33306). Unset = no Super Admin sign-in, and the landing page's section is hidden.
  CGREEN_DB_URL: z.string().url().optional(),
  // Set by the root `npm run dev` (scripts/dev.mjs): in development, sessions from earlier runs are ignored.
  RELIVE_DEV_RUN_STARTED_AT: z.coerce.number().int().positive().optional(),
}).superRefine((value, ctx) => {
  const services = ["OTP_PROVIDER", "PAN_PROVIDER", "BUREAU_PROVIDER"] as const;
  if (services.some((service) => value[service] === "indiconnect")) {
    for (const key of ["INDICONNECT_SERVICE_KEY", "INDICONNECT_AUTHORIZATION"] as const) {
      if (!value[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required when any *_PROVIDER=indiconnect` });
    }
  }
  if (value.OTP_PROVIDER === "smartping") {
    for (const key of ["SMARTPING_USERNAME", "SMARTPING_PASSWORD"] as const) {
      if (!value[key]) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required when OTP_PROVIDER=smartping` });
    }
  }
  if (value.NODE_ENV === "production") {
    for (const service of services) {
      if (value[service] === "mock") ctx.addIssue({ code: "custom", path: [service], message: `${service}=mock cannot run in production` });
    }
    if (!value.TURNSTILE_SECRET_KEY) ctx.addIssue({ code: "custom", path: ["TURNSTILE_SECRET_KEY"], message: "Set TURNSTILE_SECRET_KEY in production" });
    // OTP_PEPPER only protects 5-minute OTPs: safe to replace any time, so the .env.example placeholder is refused.
    if (/change-me|replace-with/.test(value.OTP_PEPPER)) {
      ctx.addIssue({ code: "custom", path: ["OTP_PEPPER"], message: "Set a real OTP_PEPPER in production (any long random value, e.g. openssl rand -hex 32)" });
    }
    // SESSION_SECRET keys every stored mobile/PAN hash (users, agents, kyc) and DATA_ENCRYPTION_KEY every encrypted
    // value: a new one makes existing accounts unfindable or their data unreadable. Unset (the built-in change-me
    // default) is refused; the .env.example placeholder is only warned about, since the live server was set up with it.
    // ponytail: placeholder tolerated until a re-key migration (rehash mobile_hash/pan_hash, re-encrypt, end sessions).
    for (const key of ["SESSION_SECRET", "DATA_ENCRYPTION_KEY"] as const) {
      if (value[key].includes("change-me")) ctx.addIssue({ code: "custom", path: [key], message: `Set a real ${key} in production` });
      else if (value[key].includes("replace-with")) console.warn(`WARNING: ${key} is still the .env.example placeholder. Do NOT just change it: existing data depends on it (needs a re-key migration).`);
    }
  }
});

// Blank lines like `INDICONNECT_SERVICE_KEY=` in .env mean "not set", not "empty value".
export const env = schema.parse(Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== "")));

/** Whether OTP requests must carry a Cloudflare Turnstile token. */
export const turnstileOn = Boolean(env.TURNSTILE_SECRET_KEY) && (env.NODE_ENV === "production" || env.NEXT_PUBLIC_TURNSTILE_ENABLED !== "false");

/** Whether new partners go through onboarding: with a real key for their documents. */
export const onboardingOn = Boolean(env.KYC_ENCRYPTION_KEY) && !/change-me|replace-with/.test(env.KYC_ENCRYPTION_KEY!);

export function databaseUrl(database = "neondb", pooled = true) {
  if (database === "relive_audit") {
    const explicit = pooled ? env.AUDIT_DATABASE_URL : env.AUDIT_DATABASE_URL_UNPOOLED;
    if (explicit) return explicit;
  }
  const value = pooled ? env.DATABASE_URL : env.DATABASE_URL_UNPOOLED;
  const url = new URL(value);
  url.pathname = `/${database}`;
  return url.toString();
}
