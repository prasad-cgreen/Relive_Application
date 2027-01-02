/**
 * Lender names in Hindi (Devanagari) for the Hindi dashboard, e.g. "SBI CARD" -> "एसबीआई कार्ड",
 * "BAJAJ FINANCE LTD" -> "बजाज फाइनेंस लिमिटेड". Bureaus send names in English, in any case.
 *
 * Word by word: known words from the list below, short codes (SBI, HDFC) spelt letter by letter as Hindi writes them.
 * If any word isn't known, the whole name stays in English as sent: never half Hindi, half English, and never guessed.
 * Add the word to WORDS to cover it. Display only: the English name is what's stored, sent to staff and used for avatars.
 */

const LETTERS: Record<string, string> = {
  A: "ए", B: "बी", C: "सी", D: "डी", E: "ई", F: "एफ", G: "जी", H: "एच", I: "आई", J: "जे", K: "के", L: "एल", M: "एम",
  N: "एन", O: "ओ", P: "पी", Q: "क्यू", R: "आर", S: "एस", T: "टी", U: "यू", V: "वी", W: "डब्ल्यू", X: "एक्स", Y: "वाई", Z: "ज़ेड",
};

/** Codes read letter by letter. Words without a vowel (HDFC, PNB) are read that way too, without being listed. */
const CODES = new Set([
  "SBI", "ICICI", "IDBI", "IDFC", "AU", "RBL", "HDB", "IIFL", "LIC", "DCB", "DBS", "HSBC",
  "IFFCO", "SBM", "CSB", "TJSB", "NKGSB", "GP", "DMI", "TVS", "NBFC", "MSME", "DCCB", "UPI", "AMEX", "BOB", "BOI", "IOB",
]);

const WORDS: Record<string, string> = {
  // Common words in lender names
  BANK: "बैंक", BANKS: "बैंक", BANKING: "बैंकिंग", FINANCE: "फाइनेंस", FINANCIAL: "फाइनेंशियल", FINANCIERS: "फाइनेंसर्स",
  FINSERV: "फिनसर्व", FINVEST: "फिनवेस्ट", FINCORP: "फिनकॉर्प", FINCARE: "फिनकेयर", FINTECH: "फिनटेक",
  SERVICES: "सर्विसेज", SERVICE: "सर्विस", LIMITED: "लिमिटेड", LTD: "लिमिटेड", PRIVATE: "प्राइवेट", PVT: "प्राइवेट",
  COMPANY: "कंपनी", CO: "को", OP: "ऑप", OPERATIVE: "ऑपरेटिव", COOP: "को-ऑप", COOPERATIVE: "को-ऑपरेटिव",
  CARD: "कार्ड", CARDS: "कार्ड्स", CREDIT: "क्रेडिट", CAPITAL: "कैपिटल", HOUSING: "हाउसिंग", HOME: "होम", HOMES: "होम्स",
  LOAN: "लोन", LOANS: "लोन्स", LENDING: "लेंडिंग", SMALL: "स्मॉल", MICRO: "माइक्रो", MICROFIN: "माइक्रोफिन",
  MICROFINANCE: "माइक्रोफाइनेंस", INVESTMENT: "इन्वेस्टमेंट", INVESTMENTS: "इन्वेस्टमेंट्स", HOLDINGS: "होल्डिंग्स",
  FIRST: "फर्स्ट", NATIONAL: "नेशनल", STATE: "स्टेट", CENTRAL: "सेंट्रल", UNION: "यूनियन", OF: "ऑफ", AND: "एंड",
  THE: "द", INDIA: "इंडिया", INDIAN: "इंडियन", OVERSEAS: "ओवरसीज़", DISTRICT: "डिस्ट्रिक्ट", REGIONAL: "रीजनल",
  RURAL: "रूरल", URBAN: "अर्बन", GRAMIN: "ग्रामीण", GRAMEEN: "ग्रामीण", GRAMEENA: "ग्रामीण", SAHAKARI: "सहकारी",
  NAGARI: "नागरी", JANATA: "जनता", MAHILA: "महिला", KISAN: "किसान", BHARAT: "भारत", BHARATIYA: "भारतीय",
  DEVELOPMENT: "डेवलपमेंट", SOCIETY: "सोसाइटी", NIDHI: "निधि", TRUST: "ट्रस्ट", GOLD: "गोल्ड", MOTOR: "मोटर",
  MOTORS: "मोटर्स", AUTO: "ऑटो", VEHICLE: "व्हीकल", VEHICLES: "व्हीकल्स", INSURANCE: "इंश्योरेंस", LIFE: "लाइफ",
  PAYMENTS: "पेमेंट्स", PAYMENT: "पेमेंट", EXPRESS: "एक्सप्रेस", STANDARD: "स्टैंडर्ड", CHARTERED: "चार्टर्ड",
  SOUTH: "साउथ", NORTH: "नॉर्थ", EAST: "ईस्ट", WEST: "वेस्ट", CITY: "सिटी", GROUP: "ग्रुप", CORPORATION: "कॉर्पोरेशन",
  CORP: "कॉर्प", ENTERPRISES: "एंटरप्राइजेज", SOLUTIONS: "सॉल्यूशंस", TECHNOLOGIES: "टेक्नोलॉजीज", DIGITAL: "डिजिटल",
  MONEY: "मनी", CASH: "कैश", FUND: "फंड", FUNDS: "फंड्स", LEASING: "लीजिंग", COMMERCIAL: "कमर्शियल", TRADING: "ट्रेडिंग",
  CONSUMER: "कंज़्यूमर", DURABLE: "ड्यूरेबल", PERSONAL: "पर्सनल", BUSINESS: "बिज़नेस", AGRI: "एग्री", AGRICULTURE: "एग्रीकल्चर",
  // Lender names
  UCO: "यूको", SIDBI: "सिडबी", NABARD: "नाबार्ड", ESAF: "ईसाफ़",
  PUNJAB: "पंजाब", SIND: "सिंध", BARODA: "बड़ौदा", MAHARASHTRA: "महाराष्ट्र", CANARA: "केनरा", FEDERAL: "फेडरल",
  KARNATAKA: "कर्नाटक", KERALA: "केरल", GUJARAT: "गुजरात", RAJASTHAN: "राजस्थान", MADHYA: "मध्य", PRADESH: "प्रदेश",
  UTTAR: "उत्तर", ANDHRA: "आंध्र", TAMILNAD: "तमिलनाड", MERCANTILE: "मर्चेंटाइल", KARUR: "करूर", VYSYA: "वैश्य",
  DHANLAXMI: "धनलक्ष्मी", DHANALAKSHMI: "धनलक्ष्मी", JAMMU: "जम्मू", KASHMIR: "कश्मीर",
  NAINITAL: "नैनीताल", KOTAK: "कोटक", MAHINDRA: "महिंद्रा", AXIS: "एक्सिस", YES: "यस", INDUSIND: "इंडसइंड",
  BANDHAN: "बंधन", BAJAJ: "बजाज", TATA: "टाटा", ADITYA: "आदित्य", BIRLA: "बिड़ला", HERO: "हीरो", HONDA: "होंडा",
  SHRIRAM: "श्रीराम", CHOLAMANDALAM: "चोलामंडलम", MUTHOOT: "मुथूट", MANAPPURAM: "मणप्पुरम", SARASWAT: "सारस्वत",
  COSMOS: "कॉसमॉस", ABHYUDAYA: "अभ्युदय", BHARTI: "भारती", AIRTEL: "एयरटेल", EQUITAS: "इक्विटास", UJJIVAN: "उज्जीवन",
  JANA: "जन", SURYODAY: "सूर्योदय", UTKARSH: "उत्कर्ष", SHIVALIK: "शिवालिक", UNITY: "यूनिटी",
  CREDITACCESS: "क्रेडिटऐक्सेस", SATIN: "सैटिन", CREDITCARE: "क्रेडिटकेयर", SPANDANA: "स्पंदना", SPHOORTY: "स्फूर्ति",
  ANNAPURNA: "अन्नपूर्णा", ASIRVAD: "आशीर्वाद", AROHAN: "आरोहण", SVATANTRA: "स्वतंत्र", MIDLAND: "मिडलैंड",
  PIRAMAL: "पीरामल", POONAWALLA: "पूनावाला", FULLERTON: "फुलर्टन", NAVI: "नवी", KREDITBEE: "क्रेडिटबी", PAYTM: "पेटीएम",
  MONEYVIEW: "मनीव्यू", SLICE: "स्लाइस", ONECARD: "वनकार्ड", LAZYPAY: "लेज़ीपे", SIMPL: "सिम्पल", ZESTMONEY: "ज़ेस्टमनी",
  FIBE: "फाइब", CASHE: "कैशे", AMERICAN: "अमेरिकन", CITIBANK: "सिटीबैंक", CITI: "सिटी", RELIANCE: "रिलायंस",
  JIO: "जियो", HINDUJA: "हिंदुजा", LEYLAND: "लेलैंड", SUNDARAM: "सुंदरम", MAGMA: "मैग्मा", CLIX: "क्लिक्स",
  INDOSTAR: "इंडोस्टार", APTUS: "एप्टस", AAVAS: "आवास", AADHAR: "आधार", HOMEFIRST: "होमफर्स्ट", REPCO: "रेपको",
  GIC: "जीआईसी", VASTU: "वास्तु", AVANSE: "अवान्से", CREDILA: "क्रेडिला",
  INCRED: "इनक्रेड", LENDINGKART: "लेंडिंगकार्ट", OXYZO: "ऑक्सीज़ो", KINARA: "किनारा", ARMAN: "अरमान", BELSTAR: "बेलस्टार",
  FUSION: "फ्यूज़न", MUTHOOTTU: "मुथूट्टू", MINI: "मिनी", NORTHERN: "नॉर्दर्न", ARC: "एआरसी", SAMASTA: "समस्ता",
  PUNE: "पुणे", MUMBAI: "मुंबई", THANE: "ठाणे", NASHIK: "नाशिक", NAGPUR: "नागपुर", KOLHAPUR: "कोल्हापुर", DELHI: "दिल्ली",
  KALYAN: "कल्याण", VASAI: "वसई", VIKAS: "विकास", SAMARTH: "समर्थ", SHREE: "श्री", SHRI: "श्री", SRI: "श्री",
  GANESH: "गणेश", LAXMI: "लक्ष्मी", LAKSHMI: "लक्ष्मी", MAHALAXMI: "महालक्ष्मी", DEEPAK: "दीपक", APNA: "अपना",
  SAHYADRI: "सह्याद्रि", VIDARBHA: "विदर्भ", KONKAN: "कोंकण", MARATHA: "मराठा", BASSEIN: "बसीन", CATHOLIC: "कैथोलिक",
  GREATER: "ग्रेटर", NEW: "न्यू", SHELTER: "शेल्टर",
};

// Y counts as a vowel: "MY", "SKY" are words, not codes to spell out.
const VOWEL = /[AEIOUY]/;

/** A word in Hindi, or null when it isn't known. */
function word(token: string): string | null {
  const upper = token.toUpperCase();
  if (WORDS[upper]) return WORDS[upper];
  // Short codes: SBI, HDFC, ICICI. A longer word without a vowel is a code too (e.g. "NKGSB"); a mask ("XXXX") is not.
  if (CODES.has(upper) || (upper.length <= 6 && !VOWEL.test(upper) && !/^X+$/.test(upper))) {
    return [...upper].map((letter) => LETTERS[letter] ?? letter).join("");
  }
  return null;
}

/**
 * Every word of `text` in Hindi, or null when any word isn't known. Letters are translated; spaces, hyphens, dots,
 * slashes and digits are kept. "&" reads "एंड".
 */
function translateWords(text: string, wordHi: (token: string) => string | null) {
  let unknown = false;
  const hindi = text.replace(/[A-Za-z]+|&/g, (token) => {
    const hi = token === "&" ? "एंड" : wordHi(token);
    if (hi == null) unknown = true;
    return hi ?? token;
  });
  return unknown ? null : hindi;
}

export function lenderNameHi(name: string) {
  const hindi = translateWords(name.trim().replace(/\s*&\s*/g, " & "), word); // "L&T" -> "एल एंड टी"
  if (hindi == null) return name;
  return hindi
    .replace(/([ऀ-ॿ])\./g, "$1") // "Ltd." -> "लिमिटेड", not "लिमिटेड."
    .replace(/\s+/g, " ");
}

/** The lender name to show for this language: Hindi for "hi", as sent by the bureau otherwise. */
export const lenderNameFor = (name: string, language: string | undefined) => (language?.startsWith("hi") ? lenderNameHi(name) : name);

// ---- Account types (CRIF sends free text, Experian a fixed list in backend/src/services/bureau.ts) ----

/**
 * Simple Hindi for the common types. Anything else goes word by word, like lender names, and stays English if a word
 * isn't known. "X against Y" types are listed here: Hindi puts them the other way round ("Y पर X"), so word by word
 * would get them wrong.
 */
const ACCOUNT_TYPES: Record<string, string> = {
  "auto loan": "गाड़ी लोन", "auto loan (personal)": "गाड़ी लोन", "vehicle loan": "गाड़ी लोन", "housing loan": "होम लोन",
  "home loan": "होम लोन", "property loan": "प्रॉपर्टी लोन", "loan against property": "प्रॉपर्टी पर लोन",
  "loan against shares": "शेयर पर लोन", "loan against shares/securities": "शेयर पर लोन", "loan against securities": "शेयर पर लोन",
  "loan against fixed deposit": "FD पर लोन", "loan against fd": "FD पर लोन", "loan against bank deposits": "FD पर लोन",
  "business loan against bank deposits": "FD पर बिज़नेस लोन", "loan against card": "कार्ड पर लोन",
  "microfinance / group loan": "माइक्रोफ़ाइनेंस / ग्रुप लोन", "personal loan": "पर्सनल लोन", "consumer loan": "सामान खरीदने का लोन",
  "gold loan": "गोल्ड लोन", "education loan": "पढ़ाई का लोन", "loan to professional": "प्रोफेशनल लोन",
  "credit card": "क्रेडिट कार्ड", "kisan credit card": "किसान क्रेडिट कार्ड", "corporate credit card": "कंपनी क्रेडिट कार्ड",
  "secured credit card": "सिक्योर्ड क्रेडिट कार्ड", "leasing": "लीज़", "overdraft": "ओवरड्राफ्ट", "two-wheeler loan": "दोपहिया लोन",
  "two wheeler loan": "दोपहिया लोन", "commercial vehicle loan": "कमर्शियल गाड़ी लोन", "used car loan": "पुरानी कार लोन",
  "tractor loan": "ट्रैक्टर लोन", "business loan": "बिज़नेस लोन", "business loan (secured)": "बिज़नेस लोन (गिरवी पर)",
  "business loan (unsecured)": "बिज़नेस लोन (बिना गिरवी)", "loan on credit card": "क्रेडिट कार्ड पर लोन",
  "business loan - general": "बिज़नेस लोन", "business loan general": "बिज़नेस लोन", "short-term personal loan": "छोटी अवधि का पर्सनल लोन",
  "microfinance - business loan": "माइक्रोफाइनेंस बिज़नेस लोन", "microfinance - personal loan": "माइक्रोफाइनेंस पर्सनल लोन",
  "microfinance - housing loan": "माइक्रोफाइनेंस होम लोन", "microfinance - others": "माइक्रोफाइनेंस लोन", "microfinance other": "माइक्रोफाइनेंस लोन", "jlg group": "समूह लोन (JLG)",
  "jlg individual": "समूह लोन (JLG)", "shg group": "स्वयं सहायता समूह लोन", "shg individual": "स्वयं सहायता समूह लोन",
  "credit account": "क्रेडिट खाता", "other": "अन्य", "others": "अन्य", "mudra loans - shishu / kishor / tarun": "मुद्रा लोन",
  "pradhan mantri awas yojana - credit link subsidy scheme may clss": "प्रधानमंत्री आवास योजना लोन",
};

const TYPE_WORDS: Record<string, string> = {
  EDUCATION: "पढ़ाई", CONSUMER: "कंज़्यूमर", PROFESSIONAL: "प्रोफेशनल", VEHICLE: "गाड़ी", TRACTOR: "ट्रैक्टर", PROPERTY: "प्रॉपर्टी",
  SHARES: "शेयर", SECURITIES: "सिक्योरिटीज़", SECURED: "सिक्योर्ड", UNSECURED: "अनसिक्योर्ड", GENERAL: "जनरल",
  OTHERS: "अन्य", OTHER: "अन्य", OVERDRAFT: "ओवरड्राफ्ट", LEASE: "लीज़", TWO: "दो", WHEELER: "पहिया", USED: "पुरानी", CAR: "कार",
  CORPORATE: "कंपनी", PRIORITY: "प्रायोरिटी", SECTOR: "सेक्टर", AGRICULTURE: "खेती", AGRICULTURAL: "खेती", GROUP: "समूह",
  INDIVIDUAL: "व्यक्तिगत", TERM: "टर्म", SHORT: "छोटी", LONG: "लंबी", FLEET: "फ्लीट", EQUIPMENT: "उपकरण", CONSTRUCTION: "कंस्ट्रक्शन",
  NON: "नॉन", FUNDED: "फंडेड", FACILITY: "सुविधा", MUDRA: "मुद्रा", DEPOSIT: "जमा", FIXED: "फिक्स्ड", DEMAND: "डिमांड",
};

export function accountTypeHi(type: string) {
  const known = ACCOUNT_TYPES[type.trim().toLowerCase().replace(/\s+/g, " ")];
  if (known) return known;
  const hindi = translateWords(type.trim(), (token) => TYPE_WORDS[token.toUpperCase()] ?? word(token));
  return hindi == null ? type : hindi.replace(/\s+/g, " ");
}

/** The account type to show for this language: Hindi for "hi", as sent by the bureau otherwise. */
export const accountTypeFor = (type: string, language: string | undefined) => (language?.startsWith("hi") ? accountTypeHi(type) : type);
