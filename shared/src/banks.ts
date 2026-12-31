// Bank types and names as in the onboarding form used before Relive's own, the states with their codes, and how the names in the
// public directories (PIN codes, bank branches) are matched with them. Used by the form, the API and the script that makes the
// directories (backend/scripts/build-directories.mjs).
export const BANKS: Record<string, string[]> = {
  "Public Sector Bank (PSB)": ["Bank of Baroda", "Bank of India", "Bank of Maharashtra", "Canara Bank", "Central Bank of India", "Indian Bank", "Indian Overseas Bank", "Punjab & Sind Bank", "Punjab National Bank", "State Bank of India", "UCO Bank", "Union Bank of India"],
  "Private Sector Bank": ["Axis Bank", "Bandhan Bank", "City Union Bank", "CSB Bank", "DCB Bank", "Dhanlaxmi Bank", "Federal Bank", "HDFC Bank", "ICICI Bank", "IDBI Bank", "IDFC First Bank", "Indusind Bank", "Jammu & Kashmir Bank", "Karnataka Bank", "Karur Vysya Bank", "Kotak Mahindra Bank", "Nainital Bank", "RBL Bank", "South Indian Bank", "Tamilnad Mercantile Bank", "Yes Bank"],
  "Small Finance Bank (SFB)": ["AU Small Finance Bank", "Capital Small Finance Bank", "Equitas Small Finance Bank", "ESAF Small Finance Bank", "Jana Small Finance Bank", "Shivalik Small Finance Bank", "Slice Small Finance Bank", "Suryoday Small Finance Bank", "Ujjivan Small Finance Bank", "Unity Small Finance Bank", "Utkarsh Small Finance Bank"],
  "Regional Rural Bank (RRB)": ["Andhra Pradesh Grameena Bank", "Arunachal Pradesh Rural Bank", "Assam Gramin Bank", "Bihar Gramin Bank", "Chhattisgarh Gramin Bank", "Gujarat Gramin Bank", "Haryana Gramin Bank", "Himachal Pradesh Gramin Bank", "Jammu and Kashmir Grameen Bank", "Jharkhand Gramin Bank", "Karnataka Grameena Bank", "Kerala Grameena Bank", "Madhya Pradesh Gramin Bank", "Maharashtra Gramin Bank", "Manipur Rural Bank", "Meghalaya Rural Bank", "Mizoram Rural Bank", "Nagaland Rural Bank", "Odisha Grameen Bank", "Puducherry Grama Bank", "Punjab Gramin Bank", "Rajasthan Gramin Bank", "Tamil Nadu Grama Bank", "Telangana Grameena Bank", "Tripura Gramin Bank", "Uttar Pradesh Gramin Bank", "Uttarakhand Gramin Bank", "West Bengal Gramin Bank"],
  "Co-operative Bank": ["Abhyudaya Co-operative Bank", "Apna Sahakari Bank", "Bassein Catholic Co-operative Bank", "Bharat Co-operative Bank (Mumbai)", "Citizencredit Co-operative Bank", "Cosmos Co-operative Bank", "Delhi State Co-operative Bank", "Gujarat State Co-operative Bank", "Janata Sahakari Bank Pune", "Kalyan Janata Sahakari Bank", "Karnataka State Co-operative Apex Bank", "Kerala State Co-operative Bank", "Maharashtra State Co-operative Bank", "Punjab State Co-operative Bank", "Rajasthan State Co-operative Bank", "Saraswat Co-operative Bank", "SVC Co-operative Bank", "Tamil Nadu State Apex Co-operative Bank", "TJSB Sahakari Bank", "West Bengal State Co-operative Bank"],
  "Foreign Bank": ["AB Bank PLC", "American Express Banking Corporation", "Australia and New Zealand Banking Group", "Bank of America National Association", "Bank of Bahrain and Kuwait B.S.C.", "Bank of Ceylon", "Bank of China", "Bank of Nova Scotia", "Barclays Bank PLC", "BNP Paribas", "Citibank N.A.", "Cooperatieve Rabobank U.A.", "Credit Agricole Corporate and Investment Bank", "CTBC Bank CO.", "DBS Bank India", "Deutsche Bank A.G.", "Doha Bank Q.P.S.C.", "Emirates NBD Bank P.J.S.C.", "First Abu Dhabi Bank PJSC", "Firstrand Bank", "Hong Kong and Shanghai Banking Corporation", "Industrial and Commercial Bank of China", "Industrial Bank of Korea", "J.P. Morgan Chase Bank N.A.", "JSC VTB Bank", "KEB Hana Bank", "Kookmin Bank", "Mashreqbank P.S.C", "Mizuho Bank", "MUFG Bank", "Natwest Markets PLC", "Nonghyup Bank", "PT Bank Maybank Indonesia Tbk", "Qatar National Bank", "Sberbank", "SBM Bank (India)", "Shinhan Bank", "Societe Generale", "Sonali Bank PLC", "Standard Chartered Bank", "Sumitomo Mitsui Banking Corporation", "UBS AG", "United Overseas Bank", "Woori Bank"],
  "Payments Bank": ["Airtel Payments Bank", "Fino Payments Bank", "India Post Payments Bank", "Jio Payments Bank", "NSDL Payments Bank", "Paytm Payments Bank"],
  "Local Area Bank (LAB)": ["Coastal Local Area Bank", "Krishna Bhima Samruddhi Local Area Bank"],
  "NBFC / HFC": ["Aditya Birla Capital", "Bajaj Finance", "Bajaj Housing Finance", "Cholamandalam Investment and Finance Company", "HDB Financial Services", "Housing and Urban Development Corporation", "Indian Railway Finance Corporation", "L&T Finance", "LIC Housing Finance", "Mahindra & Mahindra Financial Services", "Muthoot Finance", "Power Finance Corporation", "REC", "Shriram Finance", "Tata Capital"],
  "Microfinance Institution (MFI)": ["Adhikar Microfinance", "Adi Chitragupta Finance", "Agora Microfinance India", "Annapurna Finance", "Arohan Financial Services", "ASA International India Microfinance", "Asirvad Microfinance", "Avanti Finance", "Aviral Finance", "Belstar Microfinance", "BWDA Finance", "Chaitanya India Fin Credit", "Creditaccess Grameen", "DJT Microfinance", "Fusion Finance", "Grameen Shakti Microfinance Services", "Hindusthan Microfinance", "Humana Financial Services", "IIFL Samasta Finance", "Jagaran Microfin", "Janakalyan Financial Services", "Light Microfinance", "LOLC India Finance", "M Power Micro Finance", "Magenta Financial Services"],
};
export const STATES: Record<string, string> = { "Andaman and Nicobar Islands": "AN", "Andhra Pradesh": "AP", "Arunachal Pradesh": "AR", "Assam": "AS", "Bihar": "BR", "Chandigarh": "CH", "Chhattisgarh": "CT", "Dadra and Nagar Haveli and Daman and Diu": "DH", "Delhi": "DL", "Goa": "GA", "Gujarat": "GJ", "Haryana": "HR", "Himachal Pradesh": "HP", "Jammu and Kashmir": "JK", "Jharkhand": "JH", "Karnataka": "KA", "Kerala": "KL", "Ladakh": "LA", "Lakshadweep": "LD", "Madhya Pradesh": "MP", "Maharashtra": "MH", "Manipur": "MN", "Meghalaya": "ML", "Mizoram": "MZ", "Nagaland": "NL", "Odisha": "OR", "Puducherry": "PY", "Punjab": "PB", "Rajasthan": "RJ", "Sikkim": "SK", "Tamil Nadu": "TN", "Telangana": "TG", "Tripura": "TR", "Uttar Pradesh": "UP", "Uttarakhand": "UK", "West Bengal": "WB" };

/** A name as compared: "Abhyudaya Co-op. Bank Ltd" and "ABHYUDAYA COOP BANK" are the same. */
export const nameKey = (name: string) =>
  name.toUpperCase().replace(/&/g, " AND ").replace(/CO-OP/g, "COOP").replace(/\b(LIMITED|LTD|THE)\b/g, " ").replace(/[^A-Z0-9]+/g, " ").trim();
/** "THANE WEST" -> "Thane West". Names that aren't all capitals stay as they are. */
export const readable = (text: string) =>
  (text === text.toUpperCase() ? text.toLowerCase().replace(/(^|[^a-z'])([a-z])/g, (_, before: string, letter: string) => before + letter.toUpperCase()) : text);

// Other spellings, old names and typing mistakes in the public directories.
const STATE_ALSO: Record<string, string> = {
  CHATTISGARH: "Chhattisgarh", ORISSA: "Odisha", ODHISA: "Odisha", PONDICHERRY: "Puducherry", UTTARANCHAL: "Uttarakhand", UTTARKHAND: "Uttarakhand",
  "MADHY PRADESH": "Madhya Pradesh", "ANDAMAN AND NICOBAR": "Andaman and Nicobar Islands", LUDHIANA: "Punjab", "DAKSHIN KANNAD": "Karnataka",
  "DADRA AND NAGAR HAVELI": "Dadra and Nagar Haveli and Daman and Diu", "DADAR AND NAGAR HAVELI": "Dadra and Nagar Haveli and Daman and Diu",
  "DAMAN AND DIU": "Dadra and Nagar Haveli and Daman and Diu",
};
export const stateName = (name: string) => STATE_ALSO[nameKey(name)] ?? Object.keys(STATES).find((one) => nameKey(one) === nameKey(name)) ?? readable(name);

/** The name as in our list, with its type. A bank that isn't in the list keeps its own name, and its type is "" when the name doesn't say it. */
export function knownBank(name: string): { bank: string; bankType: string } {
  const words = nameKey(name);
  for (const [bankType, banks] of Object.entries(BANKS)) {
    const bank = banks.find((one) => nameKey(one) === words);
    if (bank) return { bank, bankType };
  }
  const type = [["SMALL FINANCE", "Small Finance"], ["PAYMENTS BANK", "Payments"], ["COOP|SAHAKARI|NAGARI", "Co-operative"], ["GRAMIN|GRAMEEN|GRAMA|RURAL", "Rural"]]
    .find(([pattern]) => new RegExp(pattern!).test(words))?.[1];
  return { bank: readable(name), bankType: Object.keys(BANKS).find((one) => type && one.includes(type)) ?? "" };
}
