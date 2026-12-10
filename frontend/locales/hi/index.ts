// All Hindi text, by area: the same areas and keys as locales/en (TypeScript checks), in simple, spoken Hindi.
// Words people already use stay as they are: PAN, OTP, EMI, CIBIL, Experian, Relive, bank and lender names.
import type { Translation } from "../../lib/i18n";
import type en from "../en";
import common from "./common";
import dashboard from "./dashboard";
import errors from "./errors";
import landing from "./landing";
import legal from "./legal";
import login from "./login";
import onboarding from "./onboarding";
import report from "./report";

const hi: Translation<typeof en> = { common, login, landing, onboarding, dashboard, report, legal, errors };

export default hi;
