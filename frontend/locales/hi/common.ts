import type { Translation } from "../../lib/i18n";
import type en from "../en/common";

const common: Translation<typeof en> = {
  meta: {
    title: "Relive | अपनी क्रेडिट सेहत समझें",
    description: "अपना Experian क्रेडिट स्कोर और रिपोर्ट आसानी से और सुरक्षित तरीके से समझें।",
  },
  brand: {
    home: "Relive होम",
    logoAlt: "Relive",
  },
  nav: {
    label: "मुख्य मेन्यू",
    home: "होम",
    howItWorks: "यह कैसे काम करता है",
    security: "सुरक्षा",
    logIn: "लॉग इन",
    getStarted: "शुरू करें",
    startJourney: "अभी शुरू करें",
  },
  dock: {
    resolvedToday: "आज <strong>{{amount}}</strong> का हल हुआ",
    noImpact: "आपके क्रेडिट स्कोर पर कोई असर नहीं",
  },
  language: {
    label: "Language / भाषा",
    english: "English",
    hindi: "हिंदी",
  },
  closeDialog: "बंद करें",
};

export default common;
