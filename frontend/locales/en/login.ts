// The login dialog on the homepage: mobile number + consent, then OTP (step 1 of 3).
const login = {
  step: "Step 1 of 3",
  title: {
    mobile: "Welcome to Relive",
    otp: "Verify It’s You",
  },
  intro: {
    mobile: "Enter the mobile number linked to your PAN. New here? We'll set you up.",
    otp: "Enter the 6-digit OTP sent to +91 ••••••{{last4}}",
  },
  sessionExpired: "Your session has expired. Please log in again to continue.",
  mobile: {
    label: "Mobile number (as linked to your PAN)",
    placeholder: "10-digit mobile number",
    required: "Mobile number is required",
    invalid: "Enter a valid 10-digit mobile number",
  },
  consent: {
    // <terms> and <privacy> become the links to the full documents.
    agree: "I agree to the <terms>Terms of Use</terms> and <privacy>Privacy Policy</privacy>, and consent to Relive fetching my credit report and contacting me.",
    required: "Consent is required to proceed",
    showDetails: "View details",
    hideDetails: "Hide details",
    verificationTitle: "Verification",
    verificationText: "Verify my mobile number with a one-time password (OTP).",
    reportTitle: "Credit report",
    reportText: "Fetch my credit report from Experian and CRIF High Mark using my PAN, name and mobile number, and store it securely to show my score and insights.",
    aiTitle: "AI summary",
    aiText: "Use an AI service to summarise my report and what I tell Relive. My name, PAN, mobile number and account numbers are not shared with it.",
    contactTitle: "Communication",
    contactText: "Contact me by SMS, WhatsApp, email and phone about my credit health and relevant offers.",
  },
  // Cloudflare's bot check before an OTP is sent. "checking" is the button while waiting for it (sent automatically after);
  // "pending" only shows if it hasn't finished after 30 seconds.
  captcha: {
    checking: "Checking, please wait…",
    failed: "The security check could not load. Check your connection and refresh the page.",
    pending: "The security check is taking longer than usual. If you see a \"Verify you are human\" box, tick it, then press Continue again.",
  },
  sendOtp: "Continue",
  sendingOtp: "Sending OTP...",
  otp: {
    label: "Enter 6-Digit OTP",
    invalid: "Enter the 6-digit OTP",
    changeNumber: "Change number",
    resendIn: "Resend in 00:{{seconds}}",
    resend: "Resend OTP",
    verify: "Verify & Access Report",
    verifying: "Verifying...",
    testMode: "Test Mode OTP:",
  },
};

export default login;
