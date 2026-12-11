# Hindi glossary

The Hindi site (`frontend/locales/hi/*`, plus `shared/src/lender-name.ts` and `shared/src/name-hindi.ts`) follows the terms below. A native speaker should sign off on all of them. "Applied" terms are already used across the site. "Open" items have not been changed and need a decision.

## Applied

| English | Hindi | Where / rule |
|---|---|---|
| Lender (label, table header) | बैंक/लोन कंपनी | `report.accounts.lender`, dashboard footers, "Unknown lender" |
| Lender (in a sentence) | बैंक या लोन कंपनी | landing concerns, help text |
| Unknown lender | बैंक/लोन कंपनी (नाम नहीं मिला) | `report.accounts.unknownLender` (bureau sends "Unknown lender") |
| Payment (any) | पेमेंट | `report.next.allOnTime`, `onTime`, payment history |
| Instalment / EMI | किस्त | only where it really means a monthly instalment (landing slides, "monthly instalments") |
| Status | हालत | `report.accounts.status` |
| Date of birth | जन्मतिथि | `dashboard.profile.dateOfBirth` |
| Fetch / pull a report | (रिपोर्ट) निकालना | onboarding buttons, consent text ("रिपोर्ट निकालने की सहमति") |
| Account blocked | ब्लॉक कर दिया गया | `errors.codes.ACCOUNT_BLOCKED` |
| Analysis (tab) | क्रेडिट विश्लेषण / विश्लेषण | `dashboard.tabs.analysis.title`, `short.analysis`, `report.analysis.empty*` |
| Two-wheeler loan | दोपहिया लोन | landing sort demo, account types |
| Group loan / microfinance | ग्रुप लोन / माइक्रोफ़ाइनेंस | account types, landing tag |
| Breadcrumb (screen reader) | पेज का रास्ता | `legal.breadcrumb` |
| FY 2026-27 | वित्त वर्ष 2026-27 | `landing.live.financialYear` |
| ₹1.2 cr / ₹4.5 L | ₹1.2 करोड़ / ₹4.5 लाख | `landing.live.crore`, `landing.live.lakh` |
| Continue (login/PAN step) | आगे बढ़ें | `onboarding.pan.continue`, captcha hint |
| Optional | (वैकल्पिक) in onboarding form labels; ज़रूरी नहीं on the landing form | `onboarding.optional`, `landing.…detailsLabel` (open: use one?) |
| Busy (502/503/504) | Relive अभी व्यस्त है | `errors.busy` |
| Months (count 0 / 1 / many) | महीने / महीना / महीने | `report.age.*`, with `_zero` keys |
| "… ago" | oblique form: "3 महीने पहले", "2 साल 1 महीने पहले" | `report.ageAgo.*` |
| Dates | long month name ("17 नवंबर 2026") everywhere in Hindi | `intlMonth()` in `frontend/lib/i18n.ts` |

Lender names and account types from the bureau are translated only when every word is known. Otherwise the original English stays, so you won't see half-English, half-Hindi names. People's names work the same way: Devanagari only if every word is in `NAMES`.

## Open (not changed, needs a native speaker)

| Item | Current | Question |
|---|---|---|
| Score band ladder | VERY_GOOD काफ़ी अच्छा, EXCELLENT बहुत अच्छा | Does the order read right (Excellent above Very Good)? The AI summary prompt uses the same mapping (`backend/src/services/dashboard-insight.ts`) |
| Opened (account) | खुला ("… को खुला") | खुला vs खोला गया |
| Highest credit | सबसे ज़्यादा क्रेडिट | clear to users, or use "सबसे ज़्यादा लिमिट/रकम"? |
| More (nav) | और | too short / ambiguous on its own? |
| Resolved amount (live strip) | "आज हल हुई बाकी रकम", "… की बाकी रकम हल की" | natural phrasing for "resolved outstanding" |
| Outstanding vs overdue | बाकी रकम (outstanding), बकाया (overdue) | keep these two apart everywhere? |
| Resend OTP countdown | "00:{{seconds}} में दोबारा भेजें" | reads as "send again in"? |
| Gendered placeholder | `landing.…detailsPlaceholder` "…चाहता हूँ…", `concerns.overdue` "परेशान हूँ" | use a gender-neutral wording? |
| Last name | आखिरी नाम | vs उपनाम / सरनेम |
| Call-back button | हमें कॉल करने को कहें | vs "मुझे कॉल करें" |
| Bureaus title | RBI के नियमों वाले क्रेडिट ब्यूरो | vs "RBI से मान्यता प्राप्त क्रेडिट ब्यूरो" |
| Greeting | नमस्ते for morning, afternoon and evening, then "नमस्ते, {{name}}" | duplicated greeting; fine? |
| Month letters (history grid) | single letters (ज, फ, …) | several months share a letter; use 3-letter forms? |
| Marathi spellings in names | काळे, कांबळे, पोळ, साळुंखे, माळी | ळ (Marathi) vs ल (Hindi) |
| Small Devanagari labels | same font size as English | matras clip or read poorly at the smallest sizes? |
| Secured / unsecured | गिरवी वाला / बिना गिरवी का (report), सिक्योर्ड (lender-name types) | pick one |
| Nukta | site copy uses फ़/ज़; lender-name words mostly don't | standardise? |
| "/" vs "या" | labels use बैंक/लोन कंपनी | fine in labels, or always या? |
| Refresh report | "रिपोर्ट अपडेट करें" (dashboard) vs "रिपोर्ट निकालें" (onboarding) | same verb for both? |
