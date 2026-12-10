// Type-checks translation keys: t("nav.logIn") must exist in locales/en, or the build fails instead of showing a raw key.
import type en from "./locales/en";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "common";
    resources: typeof en;
  }
}
