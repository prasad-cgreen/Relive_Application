# Relive: login and onboarding flow

This document describes how login and onboarding behave in the code today. All steps happen inside the login dialog on the landing page. The user only reaches `/portal` once they have a report (or a confirmed "no credit history").

## Flowchart

```mermaid
flowchart TD
    A([Get Started]) --> S{Already signed in?}
    S -- "yes, has report" --> DASH([Dashboard])
    S -- "yes, no report" --> RESUME[Resume onboarding at saved step]
    S -- no --> M[Mobile number as on PAN + one consent checkbox]

    M --> MV{Valid mobile and box ticked?}
    MV -- no --> M
    MV -- yes --> ML{Number locked or blocked?}
    ML -- "locked (3 wrong OTPs)" --> M
    ML -- no --> MC{"Resend cooldown (10s) or 5 sends / 30 min?"}
    MC -- hit --> M
    MC -- ok --> CON[Save consent: LOGIN, CREDIT_REPORT, MARKETING] --> SEND{Send OTP}
    SEND -- "provider error" --> M
    SEND -- sent --> O[Enter OTP]

    O --> OV{OTP check}
    OV -- wrong --> OW{3rd wrong attempt?}
    OW -- no --> O
    OW -- "yes: 15-min lock" --> M
    OV -- "expired / used" --> RS[Resend OTP] --> O
    OV -- "provider down" --> O
    OV -- correct --> U{Saved report for this user?}

    U -- "yes (current, expired or no-record)" --> DASH
    U -- "no, profile saved" --> R
    U -- "no, last fetch refused or found nothing (24 h)" --> NR
    U -- "no profile" --> P

    RESUME --> U

    P["Name as on PAN (last name optional) + PAN (optional)"] --> PV{Checks}
    PV -- "not English letters / bad PAN format" --> P
    PV -- "PAN verified on another account" --> PL[Log in with that number, or fix typo] --> P
    PV -- "saved (PAN typed, not looked up)" --> R

    R[Fetch report] --> RG{Pre-checks}
    RG -- "current report exists" --> DASH
    RG -- "6 billed bureau answers today" --> STOP([Try tomorrow])
    RG -- "consent or mobile missing" --> RELOG([Log in again])
    RG -- ok --> E{"Experian: name + mobile (+ PAN if given)"}
    E -- score --> ID
    E -- "any failure" --> C{CRIF: same}
    C -- score --> ID{Report is this user's?}
    ID -- yes --> SAVE[Save report] --> DASH
    ID -- "other PAN / mobile not listed / DOB differs" --> IDF[Not shown] --> NR
    C -- failure --> BOTH{Did BOTH say no record?}
    BOTH -- "no: at least one outage" --> RT[Try again] --> R
    BOTH -- "yes" --> NR[No credit record found]

    NR -- "Try another mobile" --> AM[Number registered with bank] --> AMO{OTP to that number}
    AMO -- "same as login number / another account's" --> AM
    AMO -- "wrong / locked / expired" --> AM
    AMO -- verified --> R
    NR -- "Edit name / PAN" --> P
    NR -- "No other number / never had credit" --> NH[Save NO_RECORD] --> DASHN([Dashboard: No credit history yet])
    DASHN -- "Try again / another mobile / edit details" --> R
```

## Every branch, step by step

### 1. Entry

| Situation | Result |
|---|---|
| Already signed in, has a report | Straight to the dashboard |
| Already signed in, onboarding unfinished | Dialog opens at the step they left |
| Opens `/portal` with onboarding unfinished | Redirected to `/?onboarding=1`, dialog opens at that step |
| Refreshes mid-onboarding | URL is `/?onboarding=1`, so the dialog reopens at the saved step |
| Session expired / not signed in | Mobile step |

The login dialog closes only through its Close button or on success. Clicking the backdrop and pressing Escape do nothing, so a stray click can't lose a half-entered OTP or PAN. The Cloudflare check sits directly above the Continue / Verify button and only takes up space while Cloudflare asks for a click.

### Session and protected routes

| Situation | Result |
|---|---|
| Signed-in member (has a report) opens `/`, or reaches it with Back | Redirected to `/portal` (`location.replace`, so no landing entry is added to history) |
| Moves between dashboard tabs | Each tab is its own URL (`/portal?tab=accounts`): Back/Forward move between tabs, refresh keeps the tab |
| Opens `/portal` with no valid session | `/?login=1` (login dialog). If this browser was signed in, also `&expired=1` → "Your session has expired" notice |
| Session expires while the dashboard is open | Redirected to login when the expiry time passes, on the next API call (any 401), when the tab regains focus, or when the page is restored from the back/forward cache |
| Logs out (or logs out in another tab) | Session revoked, cookie cleared, `location.replace("/")`; Back can't show dashboard data |

The backend is the source of truth. `GET /auth/session` returns `{ authenticated, stage, expiresAt }` (always 200), and every API response is `Cache-Control: no-store`. `POST /auth/logout` succeeds even with an expired session, so the UI can always sign out.

### 2. Mobile and consent (`POST /auth/request-otp`)

| Check | Code | User sees / can do |
|---|---|---|
| Not 10 digits starting 6–9 (a pasted `+91` or leading `0`, spaces and dashes are dropped first) | client + `VALIDATION_ERROR` | "Enter a valid 10-digit mobile number" |
| Consent box not ticked | client + `VALIDATION_ERROR` | "Consent is required to proceed" |
| Account blocked by admin | `ACCOUNT_BLOCKED` 403 | Contact support |
| Locked after 3 wrong OTPs | `OTP_ATTEMPTS_EXCEEDED` 429 | Wait 15 minutes |
| Asked again within 10 s | `RESEND_TOO_SOON` 429 | Countdown restarts |
| 5 OTPs in 30 min | `OTP_SEND_LIMIT` 429 | Wait 30 minutes |
| Too many requests from one IP (20 / 10 min) | `RATE_LIMITED` 429 | Wait |
| OTP provider rejects number | `OTP_SEND_FAILED` 422 | Check the number |
| OTP provider down / slow | 503 / 504 | Try again (never auto-retried: no double SMS) |
| OK | 201 | New user created if unknown; consent saved per purpose (LOGIN, CREDIT_REPORT, MARKETING) with version, IP and browser; OTP step |

### 3. OTP (`POST /auth/verify-otp`)

| Check | Code | User sees / can do |
|---|---|---|
| Wrong OTP (1st/2nd) | `INVALID_OTP` 400 | "Invalid OTP. N attempts left" |
| Wrong OTP (3rd, counted across resends; guesses sent in parallel can't beat the count) | `OTP_ATTEMPTS_EXCEEDED` 429 | Back to mobile step, locked 15 min |
| OTP older than 5 min | `OTP_EXPIRED` 410 | Resend enabled |
| Superseded by a resend / already used | `OTP_EXPIRED` / `OTP_ALREADY_USED` | Resend enabled |
| Provider down while verifying | 503 / 504 | Try again; **not** counted as a wrong attempt |
| Correct | 200 + session cookie (8 h) | Routed by the table below |

| After OTP | Goes to |
|---|---|
| Any saved report (current, expired, or "no credit history") | Dashboard |
| Profile saved, no report | Fetch report step. If the last fetch in the past 24 h found nothing or was refused, that message and its options show instead (from `GET /workflow` → `lastReportError`), with no new billed pull |
| No profile | Name and PAN step |

### 4. Name and PAN (`POST /profile/pan`)

One form: first name (required), last name (optional: single-name PANs have none), PAN (optional), and a referral code when there is one. The button reads "Continue" when the PAN is blank.

| Check | Code | User sees / can do |
|---|---|---|
| Name missing or not in English letters (bureaus match English only) | client + `VALIDATION_ERROR` | Fix and retry |
| PAN in the wrong format (not ABCDE1234F) | client + `VALIDATION_ERROR` | Fix, or clear it |
| PAN already verified on another account | `PAN_ALREADY_LINKED` 409 | Retry (typo) or log in with the other number |
| Name already verified from the PAN (profile tab) | `PROFILE_VERIFIED` 409 | Can't be changed here |
| Referral number unknown / QR code switched off | `REFERRAL_NOT_FOUND` / `REFERRAL_QR_INACTIVE` | Fix or remove the code |
| OK | 200 | Saved as unverified (`MANUAL_UNVERIFIED`) → report fetched immediately |

- The PAN is **not** looked up (no billed NSDL call). It is sent to the bureaus with the name and mobile, and the report must match it (step 5).
- Coming back to fix the name: the field shows the PAN on file as `••••••1234`. Left blank, that PAN is kept. "Continue without a PAN" (`removePan`) stops sending it to the bureaus (the row stays for the audit trail).
- A date of birth typed on the old form is cleared on save, so it can't refuse a report with nothing on screen to fix it.
- The profile tab's **Verify PAN** (`POST /kyc/verify`) is the only billed PAN lookup: 5 per 24 h. When the PAN's record names this mobile, the name and DOB are saved as verified (`NSDL`).

### 5. Credit report (`POST /credit/report`)

Bureaus match on **name + mobile**, plus the PAN when one is on file. The mobile used is the OTP-verified alternate number if there is one, otherwise the login number.

| Check (in order) | Code | User sees / can do |
|---|---|---|
| Current report (< 30 days) exists | 200 | Reused, no new billed pull → dashboard |
| No profile | `PROFILE_REQUIRED` 409 | Back to the name and PAN step |
| Same `idempotencyKey` as another user's request | `IDEMPOTENCY_CONFLICT` 409 | — (client bug) |
| No bureau consent (old account) | `CONSENT_REQUIRED` 409 | Log in again (re-consents) |
| 6 billed bureau answers in 24 h (a report or "no record", Experian and CRIF together; outages don't count) | `REPORT_ATTEMPT_LIMIT` 429 | Try tomorrow |
| Stored mobile unreadable | `MOBILE_REVERIFY_REQUIRED` 409 | Log in again |
| Already fetching | `REPORT_IN_PROGRESS` 409 | Wait / try again |
| Experian returns a score (300–900) | — | Identity check below, then saved → dashboard |
| Experian fails for **any** reason | — | CRIF is called |
| CRIF returns a score | — | Identity check below, then saved → dashboard |
| Typed PAN, report names a different PAN | `REPORT_PAN_MISMATCH` 422 | Not shown → edit name / PAN |
| Typed PAN, report doesn't list the OTP-verified mobile | `REPORT_MOBILE_NOT_LISTED` 422 | Not shown → try another mobile / edit name / PAN |
| Verified PAN or DOB doesn't match the report | `REPORT_IDENTITY_MISMATCH` 422 | Not shown → try another mobile / edit details |
| Both said "no record" | `NO_CREDIT_RECORD` 422 | Try another mobile / edit name / "no other number" |
| Anything else (any outage or timeout) | `REPORT_UNAVAILABLE` 503 | Try again (we can't conclude "no record") |

- "No record" means `ok: false`, no score, or a score outside 300–900. An `ok: false` with a 5xx status or a message like "Internal server error" is an outage (`PROVIDER_UNAVAILABLE`), not "no record".
- The identity check guards against shared phones, recycled numbers and someone typing another person's name and PAN. A refused report is never saved: its raw response is wiped from `api_transactions` and only the refusal code is kept (`error_code`). That is how `GET /workflow` shows the same message again for 24 h.
- Bureau calls are never retried automatically (each is billed).

### 6. No record: alternate mobile (`/credit/bureau-mobile/request-otp` → `/verify`)

| Check | Code | User sees / can do |
|---|---|---|
| Same as the login number | `SAME_MOBILE` 400 | Enter a different number |
| A current report exists, or no fetch has found nothing / been refused yet | `ALT_MOBILE_NOT_ALLOWED` 409 | Each OTP is a billed SMS to an unproven number: only after a failed fetch |
| Number is another Relive account's login | `ALT_MOBILE_NOT_ALLOWED` 409 | Log in with that number instead |
| Cooldown / send limits / lockout | same as step 2 | Same handling (limits are shared with login) |
| Wrong / expired OTP | same as step 3 | Same handling; lockout returns to the number step |
| Verified | 200 | Number saved (encrypted) as the bureau number → report fetched again |

### 7. No record: no other number (`POST /credit/no-history`)

| Check | Code | Result |
|---|---|---|
| Last bureau answer (within 24 h) was not "no record" from both | `NO_RECORD_UNCONFIRMED` 409 | Must fetch first (an outage or a refused report is not "no history") |
| OK | 200 | `NO_RECORD` saved → dashboard shows "No credit history yet" with tips |

### 8. Dashboard: refresh and "no credit history"

The "No credit history yet" card, and a failed refresh that has a way out (`NO_CREDIT_RECORD` or a refused report), show the onboarding options inside the dashboard: try again, another mobile, edit name / PAN. **Get help** and the **Profile** tab work without a score.

## Limits at a glance

| Limit | Value |
|---|---|
| OTP validity | 5 min |
| Resend cooldown | 10 s |
| OTP sends | 5 per 30 min per user (login + alternate number combined) |
| Wrong OTPs | 3 per user, across resends and numbers → 15-min lock |
| PAN lookups (profile tab, billed) | 5 per 24 h per user |
| Report fetches | 6 billed bureau answers per 24 h per user (Experian + CRIF together; outages don't count) |
| Report reuse | 30 days |
| Session | 8 h |
| Per-IP | 20 auth requests and 30 sensitive requests per 10 min |

## Audit trail (audit database)

Nothing about onboarding is kept in the browser: it holds only the httpOnly session cookie, the theme setting, and a `relive:signed-in` flag in localStorage. The flag is not a credential. It only lets the landing page hide itself while it checks the session, so Back from the dashboard doesn't flash the landing page. Progress lives on the server, and every step is recorded in the **audit database** (`relive_audit`). Only the last 4 digits of mobile and PAN numbers are stored there. These writes are best-effort: if the audit database is down, login and the report still work and the miss is logged.

**`audit_logs`**: one row per event, in order:

| Event | Recorded when |
|---|---|
| `CONSENT_GRANTED` | Checkbox accepted (version, purposes, IP, browser) |
| `OTP_SENT` / `OTP_SEND_FAILED` | Login or alternate-number OTP sent / provider failed |
| `OTP_INVALID` / `OTP_LOCKED` | Wrong OTP / 3rd wrong OTP |
| `LOGIN` | OTP verified (new vs existing user, where they land) |
| `PAN_VERIFIED` / `PAN_FAILED` | Profile-tab PAN lookup result (with reason, e.g. `PAN_MOBILE_MISMATCH`, `PAN_NOT_CONFIRMED`) |
| `DETAILS_SAVED` | Name (and PAN last 4, if typed) saved |
| `BUREAU_FAILED` | Experian or CRIF failed (which bureau, why, which mobile) |
| `REPORT_FETCHED` | Score saved (bureau, score, whether CRIF fallback was used) |
| `REPORT_IDENTITY_MISMATCH` | Report refused: PAN, DOB or mobile didn't match (not saved) |
| `ONBOARDING_EMAIL_FAILED` | The "new customer" email to the team failed |
| `REPORT_NO_RECORD` / `REPORT_UNAVAILABLE` | Both bureaus had no record / an outage |
| `ALT_MOBILE_VERIFIED` | Alternate number verified |
| `NO_CREDIT_HISTORY_CONFIRMED` | User confirmed they're new to credit |
| `LOGOUT` | User logged out |
| `API_ERROR` | Any rejected request (error code + endpoint) |

**`onboarding_journeys`**: one row per user with `status` (`IN_PROGRESS`, `COMPLETED`, `NO_CREDIT_HISTORY`), `current_step`, last event and outcome, identity source (`PAN` after a profile-tab lookup, otherwise `MANUAL`), counters (OTP sends and failures, PAN and report attempts), and start / last activity / completion times. Unfinished onboardings are `status = 'IN_PROGRESS'`.

To view them:

```powershell
npm run journey -w backend                 # everyone with unfinished onboarding
npm run journey -w backend -- 9876543210   # one user's summary + full timeline
```

## Not covered yet

- Experian V3 (PAN-only lookup) is not activated. When it is, it can find the bureau-registered mobile for the "no record" case (then OTP that number and use V2 for the full report).
- OTP and PAN APIs run on mocks until IndiConnect activates them (`OTP_PROVIDER`, `PAN_PROVIDER` in `backend/.env`).
