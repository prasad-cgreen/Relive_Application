import axios from "axios";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorCode, apiErrorDetails, apiMessage } from "./api";
import { SUPPORT_PHONE } from "./contact";

/**
 * The message to show for a failed request, in the page's language. In English it is the API's own message, exactly as
 * before. In Hindi it is the Hindi text for the error's code (locales/hi/errors.ts); a code without one falls back to
 * the API's English message rather than a vague "something went wrong".
 */
export function useErrorMessage() {
  const { t, i18n } = useTranslation("errors");
  return useCallback(
    (error: unknown): string => {
      if (i18n.language === "en") return apiMessage(error);
      const code = apiErrorCode(error);
      if (code && i18n.exists(`errors:codes.${code}`)) {
        // The key is built from the code at run time, so it can't be type-checked like a written one.
        const translate = t as unknown as (key: string, values: Record<string, unknown>) => string;
        return translate(`codes.${code}`, { attemptsRemaining: "", mobileLast4: "", ...apiErrorDetails(error), phone: SUPPORT_PHONE });
      }
      // Same cases as apiMessage: not a request error, no message from the API (timeout / unreachable), or the API's own.
      if (!axios.isAxiosError(error)) return t("unknown");
      if (!error.response?.data?.error?.message) return error.code === "ECONNABORTED" ? t("timeout") : t("network");
      return apiMessage(error);
    },
    [t, i18n],
  );
}
