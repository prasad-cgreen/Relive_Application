import { api } from "./api";

// An agent's or merchant's QR code opens "/?login=1&ref=<partner id>", plus "&qr=<QR code id>" for a merchant's pamphlet
// (QR codes printed earlier carry the agent's mobile number instead). The landing page keeps it for this tab
// (sessionStorage: it survives a refresh mid-signup, not a shared phone's next visitor), and onboarding locks it in as
// the referral, showing the partner's number fetched after sign-in.
const KEY = "relive:qr-referral";
const MOBILE = /^[6-9]\d{9}$/;
const AGENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isReferralMobile = (value: string) => MOBILE.test(value);
export const isAgentId = (value: string) => AGENT_ID.test(value);

export function rememberQrReferral(value: string | null) {
  const raw = (value ?? "").trim();
  const ref = AGENT_ID.test(raw) ? raw.toLowerCase() : raw.replace(/\D/g, "").slice(-10);
  if (!AGENT_ID.test(ref) && !isReferralMobile(ref)) return;
  try {
    sessionStorage.setItem(KEY, ref);
  } catch {
    /* storage blocked: the user can still type the number */
  }
}

export function qrReferral() {
  try {
    return sessionStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

// ─── Scan location ───────────────────────────────────────────────────────────
// Where the QR code was scanned: the customer's phone GPS (optional — they can deny the prompt) plus the place printed
// into the QR (?loc=). Captured on the landing page and sent when the referral is saved, so we can see which shops and
// malls bring in leads, and spot a QR that was copied to a different place.
const LOC_KEY = "relive:qr-scan-loc";
type ScanLocation = { lat?: number; lng?: number; accuracy?: number; label?: string };

const readScan = (): ScanLocation => {
  try {
    return { ...(JSON.parse(sessionStorage.getItem(LOC_KEY) || "{}") as ScanLocation) };
  } catch {
    return {};
  }
};
const writeScan = (value: ScanLocation) => {
  try {
    if (value.lat === undefined && value.lng === undefined && !value.label) return;
    sessionStorage.setItem(LOC_KEY, JSON.stringify(value));
  } catch {
    /* storage blocked: location is optional, signup continues */
  }
};

/**
 * On a QR arrival, remember the place printed into the QR (?loc=) and silently ask the browser for the phone's
 * location. If the customer allows it, the coordinates are added; if they deny it or it's unavailable, only the
 * printed label (if any) is kept. Never blocks: geolocation resolves in the background.
 */
export function captureScanLocation(params: URLSearchParams) {
  const label = (params.get("loc") ?? "").trim().slice(0, 120);
  if (label) writeScan({ ...readScan(), label });
  // Geolocation needs a secure context (HTTPS, or localhost): on a plain-http LAN address the prompt never shows.
  if (typeof navigator === "undefined" || !navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      writeScan({ ...readScan(), lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy });
      // And on this tab's scan (rounded to ~100 m by the server), once it's recorded. A reading worse than 1 km isn't sent.
      const visit = qrVisit();
      if (visit && coords.accuracy <= 1000) {
        const body = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy };
        void scanSaved.then(() => api.post(`/public/referral-visits/${visit.visitId}/location`, body)).catch(() => undefined);
      }
    },
    () => undefined, // denied or unavailable: fine, the label alone still tells us the intended place
    { enableHighAccuracy: false, timeout: 10_000, maximumAge: 600_000 },
  );
}

/** The scan location for a referral request, or undefined when nothing was captured. */
export function scanLocationBody(): ScanLocation | undefined {
  const scan = readScan();
  return scan.lat !== undefined || scan.label ? scan : undefined;
}

/**
 * The request body for a referral that came from a QR code: the partner's id with this tab's scan and QR code, or the
 * number on an older QR code. (Once the customer has signed in on a QR scan, the server credits that first scan's
 * partner whatever is sent.)
 */
export const qrReferralBody = (ref: string) => {
  const visit = qrVisit();
  const scan = visit?.partnerId === ref ? { visitId: visit.visitId, ...(visit.qrCodeId && { qrCodeId: visit.qrCodeId }) } : {};
  const base = AGENT_ID.test(ref) ? { agentId: ref, source: "QR", ...scan } : { mobile: ref, source: "QR" };
  const location = scanLocationBody();
  return location ? { ...base, location } : base;
};

// ─── QR scans ────────────────────────────────────────────────────────────────
// Each QR arrival is recorded once, as a scan, so scans can be told apart from registrations. The scan's id is made
// here and kept for this tab, so a refresh isn't a second scan. The device id is a random id kept in local storage,
// used only to count unique scans: nothing is read from the device (no fingerprinting). None of these calls can block
// or fail signup.
const VISIT_KEY = "relive:qr-visit";
let scanSaved: Promise<unknown> = Promise.resolve(); // this page's scan request, so its location is sent after it
const DEVICE_KEY = "relive:device";
type QrVisit = { visitId: string; partnerId: string; qrCodeId?: string };

function qrVisit(): QrVisit | null {
  try {
    return JSON.parse(sessionStorage.getItem(VISIT_KEY) ?? "null") as QrVisit | null;
  } catch {
    return null;
  }
}

function deviceId() {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id || !AGENT_ID.test(id)) {
      id = crypto.randomUUID();
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return undefined; // storage blocked: the scan still counts, just not towards unique scans by device
  }
}

/** On a QR arrival (?ref=<partner id>, optional &qr=<QR code id>): records the scan in the background. */
export function recordQrScan(params: URLSearchParams) {
  const partnerId = (params.get("ref") ?? "").trim().toLowerCase();
  const qr = (params.get("qr") ?? "").trim().toLowerCase();
  if (!AGENT_ID.test(partnerId)) return; // an older QR code carrying a number: not tracked as a scan
  const qrCodeId = AGENT_ID.test(qr) ? qr : undefined;
  let visit = qrVisit();
  try {
    if (!visit || visit.partnerId !== partnerId || visit.qrCodeId !== qrCodeId) {
      visit = { visitId: crypto.randomUUID(), partnerId, ...(qrCodeId && { qrCodeId }) };
      sessionStorage.setItem(VISIT_KEY, JSON.stringify(visit));
    }
  } catch {
    return; // storage blocked, or not HTTPS (no crypto.randomUUID): not counted, so a refresh can't count it twice
  }
  scanSaved = api.post("/public/referral-visits", { ...visit, deviceId: deviceId() }).catch(() => undefined);
}

/** "Login started" on this tab's scan, once the OTP is sent. */
export function markQrOtpRequested() {
  const visit = qrVisit();
  if (visit) void api.post(`/public/referral-visits/${visit.visitId}/otp-requested`).catch(() => undefined);
}

/** Right after the OTP is verified: links this tab's scan to the customer (mobile verification). Never throws. */
export async function linkQrVisit() {
  const visit = qrVisit();
  if (visit) await api.post(`/referral/visits/${visit.visitId}/link`).catch(() => undefined);
}

/** After a QR referral was rejected (e.g. the agent was deactivated): stop locking it in. */
export function forgetQrReferral() {
  try {
    sessionStorage.removeItem(KEY);
    sessionStorage.removeItem(LOC_KEY);
  } catch {
    /* ignore */
  }
}
