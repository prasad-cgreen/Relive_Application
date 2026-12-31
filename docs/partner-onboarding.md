# Partner onboarding

How someone new becomes a super distributor, distributor, CSP or agent: they fill in their details and documents, confirm their mobile number with an OTP, and work after the Super Admin approves them. Built 30 and 31 December 2026. The levels themselves are in [partner-hierarchy.md](partner-hierarchy.md).

It is **off** until the server has `KYC_ENCRYPTION_KEY` (see "Release"). While it is off, partners are added as before and the new tables aren't needed.

## From start to finish

| | Who | What happens | Status |
|---|---|---|---|
| 1 | The Super Admin, a super distributor or a distributor | **Add partner** on their dashboard: only the level, who they work under and the mobile number. Then either "I fill it in with them" (the main button) or "They fill it in themselves" (a message to forward, with the link) | Not finished (`DRAFT`) |
| 2 | The new partner | Types their number at the normal sign-in page (`/merchant/login`). Their form opens instead of a dashboard, without an OTP | Not finished |
| 3 | The new partner, or whoever fills it in with them | Five steps: basic information, area of operations, KYC, bank details, a last look. Everything is saved while they type | Not finished |
| 4 | The same | **Save and submit.** The details are saved first. Only then the OTP is asked | OTP pending (`OTP_PENDING`) |
| 5 | The new partner | Types the OTP. Or later: by signing in with their number, or by reading it out to whoever added them | Waiting for approval (`WAITING`) |
| 6 | The Super Admin | Compares the details with the photos. **Approve**, or **Send back** with the step and the reason | Approved (`APPROVED`), or sent back (`SENT_BACK`) |
| 7 | The new partner | Gets an email. Signs in as always: now their dashboard opens, and a CSP's QR code works | |

- **Someone who never gives the OTP isn't lost.** Their details stay as a lead, and the Super Admin sees the number to call. They can't be approved without the OTP.
- **There is no partner before the approval.** The row in `agents`, the QR code and the referral code are made when the Super Admin approves. Their name on the dashboards is the firm name, and an agent's is their own name.
- A form that was sent back opens at the part to fix, and the rest is still there. A partner who fixes it themselves isn't asked for an OTP again. When someone else fixed it for them, they are.

## Agents

Relive hires them, so only the Super Admin adds them, and nobody is asked who they work under: always directly under Relive. The form is the same, except:

- There is no firm name.
- "Shop address" is "Work address", and the shop selfie is a selfie at the place where they work. The location is still needed.
- If the Super Admin makes an agent a CSP, distributor or super distributor before approving them, the firm name is missing. The Super Admin adds it with **Edit** (or sends the form back for it) before approving.

## What guards against mistakes

- **Who is under whom** isn't typed. The new partner sees "You will be a CSP under Joshi Agencies" and says yes or no. If they say no, the Super Admin has to settle it (**Change level**, **Change who they work under**) before approving.
- **A wrong mobile number** can be corrected until it is confirmed. The Super Admin sees that it was changed. The Super Admin can also correct a confirmed one until the approval; the new number then needs an OTP.
- **Everything is in capitals**, however it is typed, and so are the names in the lists. The same name is then never written in two ways. Emails go to the address in small letters, which is the same mailbox.
- **PIN code, place, IFSC and branch fill each other in**, both ways, and the account number is typed twice.
- **The Super Admin's page lists what doesn't fit:** the PAN's letters against the name, a PAN or bank account that someone else has too, a location more than 10 km from the PIN code, a PIN code or IFSC that isn't in our lists. These are only shown, never refused.
- **Five things have to be ticked** next to the photos before Approve works.
- Everything that happened is in the history on that page, with who did it.

The PAN isn't checked with the tax department: that lookup is off for customers too.

## Who may do what

| | Super Admin | Super distributor | Distributor | New partner |
|---|---|---|---|---|
| Add | Any level, and agents | Distributors, and CSPs under one of their distributors | CSPs under themselves | |
| Fill in, and enter the OTP | Everyone | Those who will work in their network | Those who will work under them | Their own |
| See the details after submitting | Yes | Name and firm only | Name and firm only | Their own |
| Open the photos | Yes, and every look is recorded | No | No | Their own |
| Change something after submitting | Yes, at any time, also after the approval | No | No | Only when it was sent back |
| Remove | Anyone not approved yet | Only while nothing is filled in | Only while nothing is filled in | |
| Change the level, send back, approve | Yes | No | No | |

- **The Super Admin can edit everything**, on the page where they check it: **Edit** at each part of the details, with the same fields and auto-fill as the form. Nothing changes before **Save**.
  - What was complete has to stay complete, and a photo that is needed can be replaced but not removed.
  - The history says what was changed ("Changed: Account number"), never from what to what.
  - The photos then have to be compared again, and an approval of what was on screen before is refused.
  - After the approval, a new firm name (an agent's: their own name) also changes on the dashboards. The mobile number can't be changed any more: it is how they sign in.
- With onboarding on, super distributors and distributors can't add partners directly or by sheet any more. The Super Admin can still upload the sheet, and those partners work at once, without a form.
- Without an OTP a form only opens while nothing personal is in it, or on the phone where it was opened before (for 7 days). In every other case the OTP comes first.
- After the approval the Super Admin opens the form and the documents from the partner's page ("Form and documents").

## What is kept, and how

- **Aadhaar: only the last 4 digits.** The whole number is checked on the phone and never sent. The photos of the card do show it.
- **Details and photos are encrypted** in the database with `KYC_ENCRYPTION_KEY`, each one sealed to its own row. Photos are made smaller in the browser (at most 1600 pixels, about 300 KB) and are only accepted as JPEG, up to 3 MB. A small photo of a document (under 800 pixels) is taken with a note to check that it can be read; only tiny ones (under 160 pixels) are refused.
- PAN and account number are also kept as a hash, to find the same one with someone else.
- The consent is recorded with its time and version (`partner-onboarding-v1`).
- The audit log records what was done and by whom (`ONBOARDING_ADDED`, `_OPENED`, `_SUBMITTED`, `_OTP_SENT`, `_CONFIRMED`, `_MOBILE_CORRECTED`, `_VIEWED`, `_EDITED`, `_PHOTO_VIEWED`, `_PLACED`, `_SENT_BACK`, `_APPROVED`, `_REMOVED`), never what is in the form.
- Removing someone deletes their details and photos for good.
- **Nothing is deleted by itself.** How long to keep the documents of people who never finish still has to be decided.

## The PIN code and bank lists

They are in `backend/data`, made from public lists of India Post and RBI/NPCI, so the form doesn't depend on other websites. No list is complete. A PIN code that isn't in it is accepted with a warning. An IFSC that isn't in it is looked up at `ifsc.razorpay.com`; only the code is sent there. If that doesn't answer, the bank and branch are typed by hand and marked for the Super Admin.

To renew the lists, now and then: `npm run build -w shared && node backend/scripts/build-directories.mjs`, look at the numbers it prints, and commit the two files.

## Where it lives

- `shared/src/onboarding.ts`: the fields and what each step needs. The form and the server use the same rules.
- `backend/src/services/onboarding.ts`: the rules, from adding to approving. `backend/src/routes/onboarding.ts`: the API. `services/directories.ts`: the lists. `services/partner-email.ts`: the two emails.
- `frontend/components/onboarding/`: the form, the list with **Add partner**, and the Super Admin's page. `frontend/app/merchant/onboarding/page.tsx`: a new partner's own page.
- Tables: `partner_onboardings`, `partner_onboarding_photos`, `partner_onboarding_otps`, `partner_onboarding_sessions`, `partner_onboarding_events`.
- `backend/src/partner-onboarding.e2e.test.ts`: the tests.

## Release

This comes with the move to the new database, after the new code is live: see [the order](partner-hierarchy.md#release). Until then onboarding stays off: don't set the key on a database without these tables.

1. Run the migrations on the new database first: `npm run db:migrate` (`docker compose run --rm migrate`). `20261230120000_partner_onboarding` only adds five tables. It ran on the Neon branch `partner-hierarchy` on 31 December 2026, **not on the live database**.
2. Build both images again and deploy the API and the website together. The API's image now needs `backend/data`; the Dockerfile copies it.
3. Set `KYC_ENCRYPTION_KEY` in `backend/.env` to a long random value (`openssl rand -base64 32`) and restart the API. This switches onboarding on. **Keep a copy somewhere safe and never change it:** without it nobody can open the documents again.
4. `SMTP_URL` has to be set, or new partners get no email when they are approved or have to fix something.
5. The server needs to reach `https://ifsc.razorpay.com`. Without it the form still works, as above.
6. If a proxy or load balancer in front of the API limits the size of uploads, allow at least 4 MB. The live site is behind nginx, which allows 1 MB unless it is told otherwise (`client_max_body_size 4m;`).

**To switch it off again,** remove `KYC_ENCRYPTION_KEY` and restart the API: partners are added as before. Those who are approved keep working, and those who aren't are still there when it is switched on again with the same key.

Once these tables are on the live database, `sync-relivedb` stops without changing anything, until its layout says what to do with them. Decide first whether documents should be copied to `relivedb` at all.

## Not decided or not built yet

- How long to keep the documents of people who never finish (90 days was suggested).
- Whether the Aadhaar number has to be covered on the photos.
- Checking the PAN's name with the tax department.
- Onboarding the partners who were there before this.
- A line in the privacy policy about partners' documents.
