import { SUPPORT_EMAIL, SUPPORT_PHONE } from "./contact";

// Company details shown in the Terms of Use and Privacy Policy.
// Pages render the address as `${company}, ${address}`.
export const LEGAL = {
  company: "Matference Technologies India Private Limited",
  brand: "Relive",
  address: "Building No. 1 (61), B Wing, Sector 2, Millennium Business Park, Mahape, Navi Mumbai – 400710 (Landmark: Near Post Office Building)",
  grievanceOfficer: "Makrand Manjrekar",
  email: SUPPORT_EMAIL,
  phone: SUPPORT_PHONE,
  jurisdiction: "Mumbai",
  lastUpdated: "2026-11-17", // ISO date: shown in the page's language (components/legal-chrome.tsx)
};
