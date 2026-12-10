import { accountTypeFor, lenderNameFor } from "@relive/shared";
import { useTranslation } from "react-i18next";

/** Shows a lender's name in the page language: Hindi on the Hindi site. The English name stays the stored value. */
export function useLenderName() {
  const { i18n } = useTranslation();
  return (name: string) => lenderNameFor(name, i18n.language);
}

/** Shows a loan/card type ("Credit Card") in the page language. Checks like /card/i keep using the English type. */
export function useAccountType() {
  const { i18n } = useTranslation();
  return (type: string) => accountTypeFor(type, i18n.language);
}
