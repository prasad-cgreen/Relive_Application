import type { Translation } from "../../lib/i18n";
import type en from "../en/legal";

const legal: Translation<typeof en> = {
  privacy: "प्राइवेसी पॉलिसी",
  terms: "उपयोग की शर्तें",
  lastUpdated: "आखिरी बदलाव {{date}}",
  contents: "विषय सूची",
  breadcrumb: "पेज का रास्ता",
  englishOnly: "यह दस्तावेज़ अभी केवल अंग्रेज़ी में उपलब्ध है। कोई सवाल हो तो कस्टमर केयर से {{phone}} पर बात करें।",
};

export default legal;
