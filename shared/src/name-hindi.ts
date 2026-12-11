/**
 * A person's name in Hindi (Devanagari) without AI: the backup when the AI conversion is off or fails.
 * Only names whose every word is in the list below are converted; any other name stays in English as typed. Spelling
 * an unlisted name by sound gets too many wrong (English spelling hides long vowels and retroflex letters: Rajkumar is
 * राजकुमार, not रज्कुमर), and a wrong spelling of someone's own name is worse than the English one. Add names to NAMES.
 */

const NAMES: Record<string, string> = {
  // First names
  aarav: "आरव", aarti: "आरती", abhay: "अभय", abhishek: "अभिषेक", aditya: "आदित्य", ajay: "अजय", akash: "आकाश", akshay: "अक्षय",
  amit: "अमित", amol: "अमोल", anand: "आनंद", anil: "अनिल", anita: "अनीता", anjali: "अंजली", ankit: "अंकित", anup: "अनूप",
  arjun: "अर्जुन", arun: "अरुण", asha: "आशा", ashish: "आशीष", ashok: "अशोक", ashwini: "अश्विनी", avinash: "अविनाश",
  balaji: "बालाजी", bharat: "भरत", bhavna: "भावना", chetan: "चेतन", deepak: "दीपक", deepali: "दीपाली", dev: "देव",
  dhanashree: "धनश्री", dilip: "दिलीप", dinesh: "दिनेश", ganesh: "गणेश", gaurav: "गौरव", geeta: "गीता", gita: "गीता",
  hari: "हरि", harish: "हरीश", hemant: "हेमंत", jaya: "जया", jyoti: "ज्योति", kailas: "कैलास", kailash: "कैलाश",
  kajal: "काजल", kalpana: "कल्पना", kavita: "कविता", kiran: "किरण", kishor: "किशोर", kishore: "किशोर", komal: "कोमल",
  krishna: "कृष्णा", kunal: "कुणाल", lakshmi: "लक्ष्मी", laxmi: "लक्ष्मी", mahesh: "महेश", manish: "मनीष", manisha: "मनीषा",
  manoj: "मनोज", meena: "मीना", mohan: "मोहन", mukesh: "मुकेश", nagesh: "नागेश", namrata: "नम्रता", narayan: "नारायण",
  neha: "नेहा", nikhil: "निखिल", nilesh: "नीलेश", nitin: "नितिन", omkar: "ओंकार", pankaj: "पंकज", pooja: "पूजा",
  puja: "पूजा", prachi: "प्राची", pradeep: "प्रदीप", prakash: "प्रकाश", pramod: "प्रमोद", pranav: "प्रणव", prasad: "प्रसाद",
  prashant: "प्रशांत", pratik: "प्रतीक", priya: "प्रिया", priyanka: "प्रियंका", rahul: "राहुल", raj: "राज", rajesh: "राजेश",
  raju: "राजू", ram: "राम", ramesh: "रमेश", ravi: "रवि", rekha: "रेखा", ritesh: "रितेश", rohan: "रोहन", rohit: "रोहित",
  sachin: "सचिन", sagar: "सागर", sahil: "साहिल", sameer: "समीर", sandeep: "संदीप", sangita: "संगीता", sanjay: "संजय",
  santosh: "संतोष", sarika: "सारिका", satish: "सतीश", shankar: "शंकर", sharad: "शरद", shilpa: "शिल्पा", shital: "शीतल",
  shivaji: "शिवाजी", shubham: "शुभम", siddharth: "सिद्धार्थ", sneha: "स्नेहा", sonali: "सोनाली", sudhir: "सुधीर",
  sujata: "सुजाता", sumit: "सुमित", sunil: "सुनील", sunita: "सुनीता", suraj: "सूरज", suresh: "सुरेश", swapnil: "स्वप्निल",
  swati: "स्वाति", tanvi: "तन्वी", tushar: "तुषार", uday: "उदय", umesh: "उमेश", vaibhav: "वैभव", varsha: "वर्षा",
  vijay: "विजय", vikas: "विकास", vikram: "विक्रम", vinay: "विनय", vinod: "विनोद", vishal: "विशाल", vivek: "विवेक",
  yash: "यश", yogesh: "योगेश",
  // Surnames
  ambekar: "आंबेकर", bhosale: "भोसले", bhosle: "भोसले", chavan: "चव्हाण", deshmukh: "देशमुख", deshpande: "देशपांडे",
  gaikwad: "गायकवाड", gupta: "गुप्ता", jadhav: "जाधव", jain: "जैन", joshi: "जोशी", kadam: "कदम", kale: "काळे",
  kamble: "कांबळे", kulkarni: "कुलकर्णी", kumar: "कुमार", more: "मोरे", nikam: "निकम", pandey: "पांडे", patel: "पटेल",
  patil: "पाटील", pawar: "पवार", pol: "पोळ", rao: "राव", sawant: "सावंत", shah: "शाह", sharma: "शर्मा", shetty: "शेट्टी",
  shinde: "शिंदे", singh: "सिंह", salunkhe: "साळुंखे", thakur: "ठाकूर", verma: "वर्मा", yadav: "यादव", mane: "माने",
  mali: "माळी", londhe: "लोंढे", gawade: "गावडे", shirke: "शिर्के", mhatre: "म्हात्रे", naik: "नाईक", sutar: "सुतार",
  waghmare: "वाघमारे", ghule: "घुले", dhole: "ढोले", khan: "खान", shaikh: "शेख", sheikh: "शेख",
};

/** "Prasad Nikam" -> "प्रसाद निकम"; "Prasad Zorbo" stays "Prasad Zorbo" (Zorbo isn't listed). Devanagari is kept as it is. */
export function nameToHindi(name: string) {
  const trimmed = name.trim();
  const hindi = (word: string) => (Object.prototype.hasOwnProperty.call(NAMES, word.toLowerCase()) ? NAMES[word.toLowerCase()] : undefined);
  if (!(trimmed.match(/[A-Za-z]+/g) ?? []).every(hindi)) return trimmed;
  return trimmed.replace(/[A-Za-z]+/g, (word) => hindi(word)!);
}

/** True when the text is a usable Hindi name: Devanagari letters, spaces, dots and hyphens only. */
export const isDevanagariName = (text: string) => /^[ऀ-ॿ\s.\-']+$/.test(text) && /[ऀ-ॿ]/.test(text);
