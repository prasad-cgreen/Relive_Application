// Onboarding after OTP: PAN (step 2 of 3), name as on PAN, alternate mobile, fetching the credit report (step 3).
const onboarding = {
  step: "Step {{step}} of 3",
  // What is being done while the spinner shows (components/onboarding-flow.tsx, PHASE_TITLES).
  phase: {
    pan: "Saving your details",
    details: "Saving your details",
    altMobile: "Verifying your number",
    report: "Fetching your credit report",
    noHistory: "Setting up your account",
  },
  reportWait: "Checking Experian, then CRIF High Mark if needed. This can take up to a minute; please keep this window open.",
  pleaseWait: "Please wait…",
  // <change> becomes the "Use a different number" button.
  signedInAs: "Signed in as +91 ••••••{{last4}} · <change>Use a different number</change>",
  optional: "(optional)",
  tryAgain: "Try again",
  back: "Back",
  // Step 2: first name + last name (one row; last name optional), PAN (optional), optional referral code.
  pan: {
    title: "Enter your PAN",
    text: "Enter your name and PAN exactly as printed on your PAN card, in English letters (A–Z). We use them to fetch your credit report from the bureaus.",
    firstName: "First name",
    lastName: "Last name",
    lastNameHint: "Leave blank if your PAN card shows only one name.",
    // A PAN is on file (typed earlier): left blank, it stays.
    kept: "Leave blank to keep your PAN ending {{last4}}.",
    remove: "Continue without a PAN",
    // Shown when a name is typed in another script (e.g. Hindi): the bureaus only match English letters.
    englishLetters: "Type your name in English letters (A–Z), exactly as on your PAN card",
    label: "PAN",
    format: "10 characters, e.g. ABCDE1234F",
    continue: "Continue",
    reloginOther: "Log in with a different mobile number",
  },
  // The same form, opened again after a failed report ("Edit my name and PAN").
  details: {
    title: "Check your name and PAN",
    text: "Credit bureaus match your record on your name, PAN and mobile number, so enter them exactly as printed on your PAN card, in English letters (A–Z).",
    submit: "Fetch my credit report",
  },
  altMobile: {
    title: "Try another mobile number",
    text: "Bureaus find your record using the mobile number you gave your bank or lender. We'll verify it with an OTP first.",
    label: "Mobile number registered with your bank or lender",
    placeholder: "10-digit mobile number",
    invalid: "Enter a valid 10-digit mobile number",
    sendOtp: "Send OTP",
    otpSentTo: "OTP sent to +91 ••••••{{last4}}",
    testMode: "Test Mode OTP:",
    verify: "Verify and fetch my report",
    changeNumber: "Change number",
    resend: "Resend OTP",
  },
  report: {
    title: "Fetch your credit report",
    failedTitle: "We couldn't fetch your credit report",
    fetch: "Fetch my credit report",
    editName: "Edit my name and PAN",
    noHistory: "I don’t have another number, or I’ve never had a loan or credit card",
    relogin: "Log in again",
  },
  referral: {
    label: "Referral code",
    placeholder: "Mobile number of who referred you",
    locked: "Locked",
    referredBy: "Referred by:",
    fromQr: "Added from the QR code you scanned.",
    help: "Were you referred? Enter their mobile number.",
    invalid: "Enter the referrer's 10-digit mobile number, or leave the referral code blank",
  },
};

export default onboarding;
