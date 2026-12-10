"use client";

import { createInstance, type i18n as I18n } from "i18next";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { LANGUAGE_COOKIE, loadMessages, type Language, type Messages } from "../lib/i18n";

// One i18next instance per page load, started with the language the server rendered in (from the cookie, see
// app/layout.tsx) and only that language's text. Synchronous start (initAsync: false), so server and browser render
// the same words and hydration matches.
function createI18n(language: Language, messages: Messages): I18n {
  const instance = createInstance();
  void instance.init({
    lng: language,
    fallbackLng: false,
    resources: { [language]: messages },
    ns: Object.keys(messages),
    defaultNS: "common",
    initAsync: false,
    interpolation: { escapeValue: false }, // React already escapes text
    react: { useSuspense: false },
  });
  return instance;
}

type LanguageState = {
  language: Language;
  /** Switches every page to this language: loads its text if needed and remembers the choice for a year. */
  setLanguage: (next: Language) => Promise<void>;
  switching: boolean;
};

const LanguageContext = createContext<LanguageState | null>(null);

export function I18nProvider({ language, messages, children }: { language: Language; messages: Messages; children: ReactNode }) {
  const [i18n] = useState(() => createI18n(language, messages));
  const [current, setCurrent] = useState(language);
  const [switching, setSwitching] = useState(false);

  const setLanguage = useCallback(
    async (next: Language) => {
      if (next === i18n.language) return;
      setSwitching(true);
      try {
        // The other language's text is a separate download (a few KB), fetched only the first time it's picked.
        if (!i18n.hasResourceBundle(next, "common")) {
          const loaded = await loadMessages(next);
          for (const [namespace, bundle] of Object.entries(loaded)) i18n.addResourceBundle(next, namespace, bundle, true, true);
        }
        await i18n.changeLanguage(next);
        const secure = window.location.protocol === "https:" ? "; secure" : "";
        document.cookie = `${LANGUAGE_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax${secure}`;
        document.documentElement.lang = next;
        document.title = i18n.t("common:meta.title");
        setCurrent(next);
      } finally {
        setSwitching(false);
      }
    },
    [i18n],
  );

  const state = useMemo(() => ({ language: current, setLanguage, switching }), [current, setLanguage, switching]);
  return (
    <LanguageContext.Provider value={state}>
      <I18nextProvider i18n={i18n} defaultNS="common">
        {children}
      </I18nextProvider>
    </LanguageContext.Provider>
  );
}

/** The current language and a way to switch it. Only inside <I18nProvider> (every page, via app/layout.tsx). */
export function useLanguage() {
  const state = useContext(LanguageContext);
  if (!state) throw new Error("useLanguage must be used inside <I18nProvider>");
  return state;
}
