import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { apiErrorCode, apiErrorDetails, apiMessage, fallbackErrorKey, hasApiMessage } from "./api";
import { SUPPORT_PHONE } from "./contact";

/**
 * The message to show for a failed request, in the page's language. In English it is the API's own message, exactly as
 * before, or the code's text when there is none (an error remembered as just its code: apiErrorFrom). In Hindi it is the
 * Hindi text for the error's code (locales/hi/errors.ts); a code without one falls back to the API's English message
 * rather than a vague "something went wrong". Without an API message or code (no reply, or a reply from the server in
 * front of the API), the text for what happened: see fallbackErrorKey.
 */
export function useErrorMessage() {
  const { t, i18n } = useTranslation("errors");
  return useCallback(
    (error: unknown): string => {
      if (i18n.language === "en" && hasApiMessage(error)) return apiMessage(error);
      const code = apiErrorCode(error);
      // SMARTPING_TEMPLATE_MISSING, SMARTPING_DLT_*...: the SMS service refused for a reason on our side.
      if (code?.startsWith("SMARTPING_")) return t("otpUnavailable");
      if (code && i18n.exists(`errors:codes.${code}`)) {
        // The key is built from the code at run time, so it can't be type-checked like a written one.
        const translate = t as unknown as (key: string, values: Record<string, unknown>) => string;
        return translate(`codes.${code}`, { attemptsRemaining: "", mobileLast4: "", ...apiErrorDetails(error), phone: SUPPORT_PHONE });
      }
      return hasApiMessage(error) ? apiMessage(error) : t(fallbackErrorKey(error));
    },
    [t, i18n],
  );
}
