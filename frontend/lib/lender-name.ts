import { accountTypeFor, lenderNameFor } from "@relive/shared";
import { useTranslation } from "react-i18next";

// What backend/src/services/bureau.ts sends when the bureau gave no lender name.
const UNKNOWN_LENDER = "Unknown lender";

/** Shows a lender's name in the page language: Hindi on the Hindi site. The English name stays the stored value. */
export function useLenderName() {
  const { t, i18n } = useTranslation("report");
  return (name: string) => (name === UNKNOWN_LENDER ? t("accounts.unknownLender") : lenderNameFor(name, i18n.language));
}

/** Shows a loan/card type ("Credit Card") in the page language. Checks like /card/i keep using the English type. */
export function useAccountType() {
  const { i18n } = useTranslation();
  return (type: string) => accountTypeFor(type, i18n.language);
}
