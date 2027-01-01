import axios, { AxiosError, type AxiosResponse } from "axios";
import enErrors from "../locales/en/errors";

const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:4100/api/v1";
const isThisComputer = (host: string) => host === "127.0.0.1" || host === "localhost" || host.endsWith(".localhost");

/**
 * Running locally, the API is called on the same name as the page. The browser treats localhost, 127.0.0.1 and
 * admin.localhost as different sites, and drops the login cookies (SameSite) when page and API are on different ones:
 * the password is accepted, then every request answers 401. Real domains are used exactly as configured.
 */
function apiBaseUrl() {
  if (typeof window === "undefined" || !isThisComputer(window.location.hostname)) return configuredApiUrl;
  const url = new URL(configuredApiUrl, window.location.href);
  if (!isThisComputer(url.hostname)) return configuredApiUrl;
  url.hostname = window.location.hostname;
  return url.href;
}

export const api = axios.create({
  baseURL: apiBaseUrl(),
  withCredentials: true,
  // Must outlast the backend's worst case, or the browser gives up while the server still sends the OTP:
  // Turnstile 10s + INDICONNECT_TIMEOUT_MS 30s (PAN retries once: 2 x 30s). /credit/report sets its own longer timeout.
  timeout: 90_000,
  headers: { "Content-Type": "application/json" },
});

/** Fetches a file and saves it on the person's computer as `fileName`. A failure throws like any other request's. */
export async function downloadFile(path: string, fileName: string, timeout?: number) {
  try {
    const { data } = await api.get<Blob>(path, { responseType: "blob", ...(timeout && { timeout }) });
    const url = URL.createObjectURL(data);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (error) {
    // With a file request, the API's JSON error arrives as a Blob too: read it back in, so its message and code are
    // where the functions below look for them.
    const response = (error as { response?: { data?: unknown } }).response;
    if (response?.data instanceof Blob) {
      try {
        const parsed = JSON.parse(await response.data.text());
        if (parsed?.error?.message) response.data = parsed;
      } catch {
        /* not JSON: use the generic message */
      }
    }
    throw error;
  }
}

export function apiErrorCode(error: unknown): string | undefined {
  return axios.isAxiosError(error) ? error.response?.data?.error?.code : undefined;
}

/** Values that came with the error (e.g. attemptsRemaining, mobileLast4), used to fill in translated messages. */
export function apiErrorDetails(error: unknown): Record<string, unknown> | undefined {
  const details = axios.isAxiosError(error) ? error.response?.data?.error?.details : undefined;
  return details && typeof details === "object" ? details : undefined;
}

export function apiRetryAfter(error: unknown): number | undefined {
  return axios.isAxiosError(error) ? error.response?.data?.error?.details?.retryAfterSeconds : undefined;
}

/** The API's own message ({ error: { message } }), or undefined when the reply isn't the API's error shape. */
const ownMessage = (error: unknown): string | undefined => {
  const message = axios.isAxiosError(error) ? error.response?.data?.error?.message : undefined;
  return typeof message === "string" && message ? message : undefined;
};

/**
 * The text (a key in locales/<language>/errors.ts) for a failure without the API's own message, by what happened:
 * a reply from the server in front of the API (429, 502-504, or another status), a timeout, or no reply at all.
 * Only the last is "Unable to reach Relive".
 */
export function fallbackErrorKey(error: unknown) {
  if (!axios.isAxiosError(error)) return "unknown" as const;
  const status = error.response?.status;
  if (status === 429) return "codes.RATE_LIMITED" as const;
  if (status === 502 || status === 503 || status === 504) return "busy" as const;
  if (status) return "unknown" as const;
  return error.code === "ECONNABORTED" ? ("timeout" as const) : ("network" as const);
}

/** English message for a failed request: the API's own, or the fallback for what happened (fallbackErrorKey). */
export function apiMessage(error: unknown) {
  const own = ownMessage(error);
  if (own) return own;
  const key = fallbackErrorKey(error);
  return key === "codes.RATE_LIMITED" ? enErrors.codes.RATE_LIMITED : enErrors[key];
}

export const hasApiMessage = (error: unknown) => ownMessage(error) !== undefined;

/**
 * A failed request rebuilt from an error the API sent earlier ({ code, details }, e.g. GET /workflow lastReportError),
 * so it shows like one that just happened: same message, same options.
 */
export const apiErrorFrom = (error: { code: string; details?: Record<string, unknown> }) =>
  new AxiosError(undefined, undefined, undefined, undefined, { status: 422, data: { error } } as AxiosResponse);
