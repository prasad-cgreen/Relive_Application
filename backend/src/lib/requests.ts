// Limits and OTP rules that every sign-in shares: customers, partners, and partners being onboarded.
import type { Request } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { env } from "../config/env.js";
import type { MockScenario } from "../services/providers.js";
import { HttpError } from "./errors.js";

// Per-IP limits. Skipped under the test runner (one IP for every test); per-user OTP/PAN/report limits still apply.
// Over the limit: the same JSON error as every other failure, so the app says "too many tries", not "can't reach Relive".
export const perIp = (windowMs: number, limit: number) => rateLimit({
  windowMs, limit, standardHeaders: "draft-8", legacyHeaders: false, skip: () => env.NODE_ENV === "test",
  handler: (_req, _res, next) => next(new HttpError(429, "RATE_LIMITED", "Too many requests. Please wait a few minutes and try again", true)),
});

const scenarios = z.enum(["success", "business_failure", "technical_failure", "timeout", "invalid_response", "no_record"]);
export function scenario(req: Request): MockScenario {
  if (env.NODE_ENV === "production") return "success";
  return scenarios.catch("success").parse(req.header("x-relive-mock-scenario"));
}

export const OTP_TTL_MS = 5 * 60_000;
export const OTP_RESEND_AFTER_MS = 10_000;
export const OTP_MAX_FAILED_ATTEMPTS = 3; // counted per user, so resending does not reset them
const OTP_MAX_SENDS = 5; // per OTP_SEND_WINDOW_MS per user
export const OTP_SEND_WINDOW_MS = 30 * 60_000;
export const LOCKOUT_MS = 15 * 60_000;

export const secondsUntil = (date: Date) => Math.max(1, Math.ceil((date.getTime() - Date.now()) / 1000));

/** Resend gap and send limit, from the latest OTP and the number sent in the last OTP_SEND_WINDOW_MS (customers and partners). */
export function assertSendAllowed(last: { resendAfter: Date } | null, recentSends: number) {
  if (last && last.resendAfter > new Date()) {
    throw new HttpError(429, "RESEND_TOO_SOON", "Please wait before requesting another OTP", true, { retryAfterSeconds: secondsUntil(last.resendAfter) });
  }
  if (recentSends >= OTP_MAX_SENDS) {
    throw new HttpError(429, "OTP_SEND_LIMIT", "Too many OTP requests. Please try again in 30 minutes", true);
  }
}
