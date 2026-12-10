/**
 * A person's name in Hindi (Devanagari) without AI: the backup when the AI conversion is off or fails.
 * Common Indian first names and surnames come from the list; any other word is spelt out by sound with simple rules.
 * English spelling doesn't show long vowels ("Prasad" is प्रसाद, not प्रसद), so the rules can be slightly off
 * for names that aren't listed: add them to NAMES.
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

// Longest spellings first: "chh" before "ch" before "c".
const CONSONANTS: [string, string][] = [
  ["chh", "छ"], ["ksh", "क्ष"], ["shr", "श्र"], ["kh", "ख"], ["gh", "घ"], ["ch", "च"], ["jh", "झ"], ["th", "थ"], ["dh", "ध"],
  ["ph", "फ"], ["bh", "भ"], ["sh", "श"], ["k", "क"], ["g", "ग"], ["c", "क"], ["j", "ज"], ["t", "त"], ["d", "द"], ["n", "न"],
  ["p", "प"], ["b", "ब"], ["m", "म"], ["y", "य"], ["r", "र"], ["l", "ल"], ["v", "व"], ["w", "व"], ["s", "स"], ["h", "ह"],
  ["z", "ज़"], ["f", "फ़"], ["q", "क"], ["x", "क्स"],
];
// [spelling, letter at the start of a word or after a vowel, sign after a consonant]
const VOWELS: [string, string, string][] = [
  ["aa", "आ", "ा"], ["ai", "ऐ", "ै"], ["au", "औ", "ौ"], ["ee", "ई", "ी"], ["ii", "ई", "ी"], ["oo", "ऊ", "ू"], ["uu", "ऊ", "ू"],
  ["a", "अ", ""], ["i", "इ", "ि"], ["u", "उ", "ु"], ["e", "ए", "े"], ["o", "ओ", "ो"],
];
const VIRAMA = "्";

function spell(word: string) {
  const w = word.toLowerCase();
  let out = "";
  let afterConsonant = false;
  for (let i = 0; i < w.length; ) {
    const vowel = VOWELS.find(([latin]) => w.startsWith(latin, i));
    if (vowel) {
      const [latin, letter, sign] = vowel;
      const end = i + latin.length === w.length;
      // Names usually end long: "Meena" मीना, "Joshi" जोशी.
      const long = end && afterConsonant && latin === "a" ? "ा" : end && afterConsonant && latin === "i" ? "ी" : null;
      out += afterConsonant ? (long ?? sign) : letter;
      afterConsonant = false;
      i += latin.length;
      continue;
    }
    if (w[i] === "y" && i === w.length - 1 && afterConsonant) {
      out += "ी"; // "Shetty", "Pandy"
      afterConsonant = false;
      i += 1;
      continue;
    }
    const consonant = CONSONANTS.find(([latin]) => w.startsWith(latin, i));
    if (!consonant) {
      out += w[i];
      afterConsonant = false;
      i += 1;
      continue;
    }
    const next = w.slice(i + consonant[0].length);
    // "n" before a consonant (and "m" before b/p) is written ं: "Sanket" संकेत, "Ambekar" अंबेकर.
    if (out && ((consonant[0] === "n" && /^[bcdfgjklmpqrstvwxz]/.test(next)) || (consonant[0] === "m" && /^[bp]/.test(next)))) {
      out += "ं";
      afterConsonant = false;
      i += 1;
      continue;
    }
    if (afterConsonant) out += VIRAMA;
    out += consonant[1];
    afterConsonant = true;
    i += consonant[0].length;
  }
  return out;
}

/** "Prasad Nikam" -> "प्रसाद निकम". Text already in Devanagari is returned as it is. */
export function nameToHindi(name: string) {
  return name.trim().replace(/[A-Za-z]+/g, (word) => NAMES[word.toLowerCase()] ?? spell(word));
}

/** True when the text is a usable Hindi name: Devanagari letters, spaces, dots and hyphens only. */
export const isDevanagariName = (text: string) => /^[ऀ-ॿ\s.\-']+$/.test(text) && /[ऀ-ॿ]/.test(text);
