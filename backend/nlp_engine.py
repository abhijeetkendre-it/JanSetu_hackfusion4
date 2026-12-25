"""Multilingual (Marathi, Hindi, English & Code-Mixed) Complaint Structuring & Classification Engine."""

from __future__ import annotations

import re
from typing import Any, Dict, List, Tuple

# Rich multilingual keyword + colloquial phrase lexicon mapped to C001..C030
CATEGORY_LEXICON: Dict[str, List[str]] = {
    "C001": [
        "pothole", "potholes", "damaged road", "broken road", "road repair", "tar road", "highway pit",
        "खड्डा", "खड्डे", "रस्ता खराब", "रस्त्यावर खड्डे", "सड़क टूटी", "गड्ढा", "गड्ढे",
        "rasta kharab", "khadda", "khadde", "sadak tuti", "gaddha", "gaddhe", "road toot",
    ],
    "C002": [
        "footpath", "sidewalk", "pavement", "loose tiles", "pedestrian", "walkway",
        "फूटपाथ", "पायवाट", "फरशी", "फुटपाथ", "tiles loose", "footpath tutla", "chalne ki jagah",
    ],
    "C003": [
        "pipeline leakage", "pipe leak", "leaking pipe", "burst pipe", "water flowing on road",
        "पाईप फुटला", "पाईपलाईन गळती", "पाणी गळती", "पाइप लीक", "पाइप फूट", "पानी बह रहा",
        "pipe foot", "paani beh", "pipeline leak", "nal tutla", "paani galat", "pani waste",
    ],
    "C004": [
        "irregular water", "no water", "water shortage", "low water pressure", "water supply", "tap dry",
        "water not coming", "no water supply",
        "पाणी येत नाही", "पाणी पुरवठा", "कमी दाबाने पाणी", "पानी नहीं आ रहा", "पानी की कमी", "नल सूखा",
        "paani nahi", "pani nahi", "paani yet nahi", "pani yet nahi", "pani nahi yet", "paani nahi yet",
        "paani kam", "pani kami", "pani band", "paani band", "water nahi aa raha", "nal mein pani",
        "nal ko pani nahi", "pani samasya", "paani samasya",
    ],
    "C005": [
        "water quality", "dirty water", "muddy water", "contaminated water", "smelly water", "unusual colour",
        "गढूळ पाणी", "घाण पाणी", "दुर्गंधीयुक्त पाणी", "गंदा पानी", "बदबूदार पानी", "दूषित पानी",
        "ganda paani", "gandhu paani", "dirty pani", "paani kharab", "kala pani", "smell in water",
    ],
    "C006": [
        "waste collection", "garbage van", "garbage truck", "missed waste", "trash not collected", "dustbin",
        "garbage collection", "garbage not collected", "garbage",
        "कचरा गाडी", "कचरा गाडी नाही", "कचरा गाडी आली नाही", "कचरा उचलला नाही", "कचरा संकलन",
        "कचरा गाड़ी", "कचरा गाड़ी नहीं", "कूड़ा नहीं उठा", "कचरा नहीं उठाया",
        "kachra gaadi", "kachra gadi", "kachra van", "kachra nahi uthaya", "kachra nahi", "kachra collection",
        "ghanta gadi", "ghanta gaadi", "kuda nahi", "kuda gaadi", "kuda gadi",
    ],
    "C007": [
        "open dumping", "litter", "garbage dump", "heap of garbage", "plastic waste", "trash pile",
        "कचऱ्याचा ढीग", "उघड्यावर कचरा", "घाण साचली", "कूड़े का ढेर", "खुले में कचरा",
        "kachryacha dhig", "ughdyavar kachra", "kachra pheka", "gandagi", "open garbage",
    ],
    "C008": [
        "blocked drainage", "blocked drain", "roadside drain", "drain water", "drainage", "drain",
        "gutter", "sewer", "stagnant water", "overflowing drain", "overflowing", "manhole",
        "गटार", "नाली तुंबली", "सांडपाणी", "ड्रेनेज", "नाला जाम", "गटर ओवरफ्लो", "नाली बंद",
        "gatar", "naali", "nali jam", "drainage jam", "saandpani", "drain overflow", "naali band",
    ],
    "C009": [
        "streetlight", "street light", "lamp post", "dark street", "light not working", "bulb fused",
        "पथदिवा", "स्ट्रीट लाईट", "दिवा बंद", "अंधार", "स्ट्रीट लाइट", "खंभे की लाइट", "अंधेरा",
        "street light band", "diva band", "batti band", "andhera", "light nahi jal rahi", "khamba light",
    ],
    "C010": [
        "exposed wire", "electrical hazard", "hanging wire", "live wire", "electric shock", "sparking", "short circuit",
        "उघडी तार", "विजेची तार", "शॉक", "तारेला करंट", "बिजली का तार", "नंगा तार", "करंट", "चिंगारी",
        "viij chi taar", "bijli ka taar", "live wire", "current", "sparking", "taar latak", "taar tutli",
    ],
    "C011": [
        "health centre", "phc", "clinic", "hospital facility", "doctor absent", "medicine stock", "ambulance",
        "आरोग्य केंद्र", "दवाखाना", "डॉक्टर नाही", "औषध नाही", "अस्पताल", "स्वास्थ्य केंद्र", "दवाई नहीं",
        "dawakhana", "arogya kendra", "hospital", "doctor nahi", "dawai nahi",
    ],
    "C012": [
        "public toilet", "unsafe sanitation", "dirty washroom", "urinal", "foul smell toilet",
        "सार्वजनिक शौचालय", "स्वच्छतागृह", "संडास", "शौचालय गंदा", "पब्लिक टॉयलेट",
        "shauchalay", "public toilet", "washroom dirty", "toilet cleaning",
    ],
    "C013": [
        "certificate", "residence certificate", "caste certificate", "income certificate", "record delay", "birth certificate",
        "दाखला", "प्रमाणपत्र", "उत्पन्नाचा दाखला", "रहिवासी दाखला", "प्रमाण पत्र", "निवास प्रमाणपत्र",
        "dakhla", "certificate pending", "pramanpatra", "domicile", "tehsil office delay",
    ],
    "C014": [
        "land record", "7/12", "satbara", "mutation", "ferfar", "khata", "property record", "bhulekh",
        "सातबारा", "फेरफार", "जमीन नोंद", "भूलेख", "खतौनी", "जमीन रिकॉर्ड",
        "satbara", "7/12", "ferfar", "land record", "mutation", "jamin nond",
    ],
    "C015": [
        "gram panchayat", "sarpanch", "gramsevak", "village service", "panchayat",
        "ग्रामपंचायत", "ग्रामसेवक", "सरपंच", "गांव की समस्या", "ग्राम पंचायत",
        "gram panchayat", "gramsevak", "village water point", "panchayat",
    ],
    "C016": [
        "public park", "garden", "playground", "park bench", "public space", "open gym",
        "उद्यान", "बगीचा", "बाग", "पार्क", "मैदान", "झूला टूटा",
        "udyan", "bagicha", "park maintenance", "garden bench",
    ],
    "C017": [
        "women safety", "harassment", "stalking", "eve teasing", "molestation", "domestic violence", "unsafe for women",
        "महिला सुरक्षा", "छेडछाड", "त्रास", "महिला अत्याचार", "छेड़छाड़", "उत्पीड़न", "महिला धमकी",
        "mahila suraksha", "chedchad", "women harassment", "stalking", "mahila tras", "eve teasing",
    ],
    "C018": [
        "child safety", "child protection", "child labour", "minor safety", "child abuse", "missing child", "school child danger",
        "बाल संरक्षण", "बाल सुरक्षा", "बालमजुरी", "लहान मूल", "बच्चे की सुरक्षा", "बाल श्रम", "नाबालिग",
        "bal suraksha", "child protection", "bacche ki suraksha", "minor abuse", "bal majuri",
    ],
    "C019": [
        "welfare scheme", "pension", "scholarship", "pmay", "ration card scheme", "subsidy", "benefit delay", "scheme application",
        "योजना", "पेन्शन", "शिष्यवृत्ती", "अनुदान", "योजना लाभ", "पेंशन रुकी", "छात्रवृत्ति",
        "yojana", "pension", "scholarship", "scheme delay", "anudan", "labh nahi",
    ],
    "C020": [
        "school", "classroom", "school roof", "school toilet", "zilha parishad school", "teacher", "bench",
        "शाळा", "वर्गखोली", "शाळेचे छत", "शाळेचे शौचालय", "स्कूल", "कक्षा", "सरकारी स्कूल",
        "shala", "school roof", "school washroom", "zp school", "school wall",
    ],
    "C021": [
        "bus stop", "bus shelter", "st stand", "bus service", "public transport", "bus route",
        "बस स्टॉप", "बस स्थानक", "एसटी बस", "बस शेड", "बस अड्डा", "परिवहन",
        "bus stop", "bus shelter", "st bus", "bus stand", "bus nahi aati",
    ],
    "C022": [
        "agriculture", "farmer", "crop", "fertilizer", "seed", "advisory", "krishi", "soil testing",
        "शेतकरी", "पीक", "खते", "बियाणे", "कृषी सल्ला", "किसान", "फसल", "खाद", "बीज", "कृषि",
        "shetkari", "kisan", "krishi", "fasal", "khad", "beej", "agriculture advisory",
    ],
    "C023": [
        "canal", "irrigation", "dam water", "minor canal", "water release", "nahar",
        "कालवा", "सिंचन", "पाटबंधारे", "नहर", "सिंचाई", "नहर टूटी",
        "kalva", "nahar", "canal", "irrigation", "sinchai", "patbandhare",
    ],
    "C024": [
        "veterinary", "livestock", "cattle", "cow", "buffalo", "stray dog", "animal doctor", "pashudhan",
        "पशुवैद्यकीय", "जनावर", "गाय", "म्हैस", "कुत्रा", "पशु चिकित्सक", "मवेशी", "आवारा कुत्ते",
        "pashu", "veterinary", "janavar", "stray", "cow", "cattle", "animal hospital",
    ],
    "C025": [
        "ration", "pds", "fair price shop", "ration shop", "wheat", "rice", "kerosene", "biometric ration",
        "रेशन", "स्वस्त धान्य", "रेशन दुकान", "राशन", "राशन की दुकान", "कोटा", "अनाज",
        "ration", "rashan", "pds", "sasta anaj", "ration dealer", "ration shop",
    ],
    "C026": [
        "public safety", "threat", "violence", "weapon", "assault", "riot", "extortion", "bomb", "attack", "robbery",
        "धमकी", "हल्ला", "जीवाला धोका", "मारहाण", "गुंडगिरी", "जान से मारने की धमकी", "हमला", "हथियार", "सुरक्षा खतरा",
        "dhamki", "threat", "marpit", "hamla", "public safety", "gundagardi", "khatra",
    ],
    "C027": [
        "flood", "flooding", "storm", "cyclone", "tree fallen", "waterlogging", "heavy rain damage", "landslide",
        "पूर", "वादळ", "झाड पडले", "पाणी साचले", "अतिवृष्टी", "बाढ़", "तूफान", "पेड़ गिरा", "जलभराव",
        "poor", "baadh", "flood", "storm", "tufan", "tree fell", "jhad padle", "waterlogging",
    ],
    "C028": [
        "wrong department", "misrouted", "transferred wrongly", "wrongly assigned",
        "चुकीचा विभाग", "चुकीच्या विभागात", "गलत विभाग",
        "wrong department", "chukicha vibhag", "galat vibhag",
    ],
    "C029": [
        "repeated", "recurring", "again and again", "unresolved for months", "multiple complaints", "no action taken",
        "पुन्हा पुन्हा", "वारंवार", "कारवाई नाही", "बार बार", "कोई कार्रवाई नहीं", "दोबारा शिकायत",
        "punha punha", "bar bar", "unresolved", "repeated issue", "koi karwai nahi",
    ],
    "C030": [
        "confidential medical", "hiv", "mental health", "reproductive health", "medical privacy", "denied treatment confidential",
        "गोपनीय वैद्यकीय", "गोपनीय आरोग्य", "गोपनीय चिकित्सा", "इलाज से इनकार",
        "confidential medical", "medical privacy", "gopniya vaidyakiy", "gopniya ilaj",
    ],
}

# Colloquial Marathi / Hindi -> English normalization hints for clean structured drafts
PHRASE_REPLACEMENTS: List[Tuple[str, str]] = [
    ("पाणी येत नाही", "water supply is not arriving"),
    ("गढूळ पाणी", "muddy/contaminated water"),
    ("पाईप फुटला", "water pipeline has burst/leaked"),
    ("पाणी गळती", "water pipeline leakage"),
    ("रस्त्यावर खड्डे", "potholes on the road"),
    ("रस्ता खराब", "damaged road"),
    ("गटार तुंबले", "drainage is blocked"),
    ("नाली तुंबली", "drainage is blocked"),
    ("कचरा उचलला नाही", "waste was not collected"),
    ("कचरा गाडी", "waste collection vehicle"),
    ("उघडी तार", "exposed live electrical wire"),
    ("विजेची तार", "electrical wire"),
    ("पथदिवा बंद", "streetlight is not working"),
    ("महिला सुरक्षा", "women safety / harassment concern"),
    ("छेडछाड", "harassment concern"),
    ("बाल संरक्षण", "child safety / protection concern"),
    ("रेशन दुकान", "ration shop grievance"),
    ("सातबारा", "7/12 land record correction"),
    ("दाखला", "certificate service delay"),
    ("धमकी", "immediate safety threat"),
    ("पूर", "flooding / storm damage"),
    ("पाणी नहीं आ रहा", "water supply is not arriving"),
    ("गंदा पानी", "contaminated/dirty water"),
    ("पाइप फूट", "water pipeline burst/leakage"),
    ("सड़क टूटी", "damaged road with potholes"),
    ("नाली बंद", "blocked drainage"),
    ("कचरा नहीं उठाया", "waste collection missed"),
    ("बिजली का तार", "exposed electrical wire hazard"),
    ("छेड़छाड़", "women safety / harassment concern"),
    ("बच्चे की सुरक्षा", "child protection concern"),
    ("paani nahi yet", "water supply is not arriving"),
    ("paani yet nahi", "water supply is not arriving"),
    ("pani yet nahi", "water supply is not arriving"),
    ("pani nahi yet", "water supply is not arriving"),
    ("paani nahi aa raha", "water supply is not arriving"),
    ("rasta kharab", "road is damaged with potholes"),
    ("viij chi taar", "exposed electrical wire"),
    ("bijli ka taar", "exposed electrical wire"),
    ("kachra gaadi", "waste collection vehicle"),
    ("kachra gadi", "waste collection vehicle"),
    ("kachra nahi uthaya", "waste collection missed"),
    ("mahila suraksha", "women safety concern"),
    ("bal suraksha", "child protection concern"),
]

URGENCY_WORDS = {
    "urgent", "immediately", "emergency", "danger", "hazard", "sparking", "shock",
    "live wire", "threat", "attack", "harassment", "child", "flood", "collapse",
    "bleeding", "toxic", "धोका", "तात्काळ", "धमकी", "खतरा", "तुरंत", "करंट",
    "dhoka", "khatra", "tatkal", "turant",
}

MARATHI_MARKERS = {
    "आहे", "नाही", "येत", "येथे", "माझ्या", "आमच्या", "कृपया", "रस्ता", "पाणी", "खड्डे",
    "कचरा", "गटार", "दाखला", "शाळा", "वीज", "तार", "महिला", "बाल", "शेतकरी", "पूर",
    "aahe", "yet", "amchya", "mazya", "tumhi", "krupaya", "khup", "paani", "rasta",
    "viij", "dakhla", "shetkari", "punha", "chukicha",
}

HINDI_MARKERS = {
    "है", "नहीं", "रहा", "रही", "मेरा", "हमारा", "कृपया", "सड़क", "पानी", "गड्ढे",
    "कचरा", "नाली", "बिजली", "तार", "महिला", "बच्चे", "किसान", "राशन", "बाढ़",
    "nahi", "raha", "rahi", "hai", "hain", "humara", "mera", "kripya", "bahut",
    "sadak", "bijli", "kisan", "rashan", "ganda", "dhamki",
}

DEVANAGARI_TALUKA_MAP: Dict[str, str] = {
    "अर्धापूर": "Ardhapur",
    "हिमायतनगर": "Himayatnagar",
    "धर्माबाद": "Dharmabad",
    "देगलूर": "Degloor",
    "मुदखेड": "Mudkhed",
    "बिलोली": "Biloli",
    "हदगांव": "Hadgaon",
    "हदगाव": "Hadgaon",
    "नायगांव": "Naigaon",
    "नायगाव": "Naigaon",
    "किनवट": "Kinwat",
    "कंधार": "Kandhar",
    "मुखेड": "Mukhed",
    "नांदेड": "Nanded",
    "भोकर": "Bhokar",
    "माहूर": "Mahur",
    "उमरी": "Umri",
    "लोहा": "Loha",
}


class MultilingualNLPEngine:
    """Detects language, extracts Nanded locations/PII, and classifies into C001-C030."""

    def __init__(self, categories: List[Dict[str, Any]], talukas: Dict[str, List[str]], localities_to_taluka: Dict[str, str]) -> None:
        self.categories = categories
        self.category_by_id = {c["category_id"]: c for c in categories}
        self.talukas = talukas
        self.localities_to_taluka = localities_to_taluka

    def detect_language(self, text: str) -> str:
        lower = text.lower()
        tokens = set(re.findall(r"[\w\u0900-\u097F]+", lower))
        has_devanagari = bool(re.search(r"[\u0900-\u097F]", text))

        mr_hits = len(tokens & MARATHI_MARKERS) + sum(1 for m in ("आहे", "येथे", "आमच्या", "नाहीये", "पाहिजे") if m in text)
        hi_hits = len(tokens & HINDI_MARKERS) + sum(1 for h in ("है", "नहीं", "रहा", "रही", "में", "के लिए") if h in text)

        if has_devanagari:
            if mr_hits >= hi_hits and mr_hits > 0:
                return "Marathi (Devanagari)"
            if hi_hits > 0:
                return "Hindi (Devanagari)"
            # Marathi-specific Devanagari characters like ळ
            if "ळ" in text:
                return "Marathi (Devanagari)"
            return "Hindi/Marathi (Devanagari)"

        if mr_hits > 0 and hi_hits > 0:
            return "Code-Mixed (MR/HI/EN)"
        if mr_hits >= 1:
            return "Marathi (Romanized)"
        if hi_hits >= 1:
            return "Hindi (Hinglish)"
        return "English"

    def extract_location(self, text: str, explicit_taluka: str = "", explicit_locality: str = "") -> Tuple[str, str]:
        lower = text.lower()
        taluka = explicit_taluka.strip()
        locality = explicit_locality.strip()

        if not locality:
            # Sort longest locality first to prefer 'Bhokar Town' over 'Bhokar'
            for loc_lower, parent_taluka in sorted(self.localities_to_taluka.items(), key=lambda x: -len(x[0])):
                if re.search(rf"\b{re.escape(loc_lower)}\b", lower):
                    # Recover original casing from talukas dict
                    for orig_loc in self.talukas.get(parent_taluka, []):
                        if orig_loc.lower() == loc_lower:
                            locality = orig_loc
                            break
                    if not taluka:
                        taluka = parent_taluka
                    break

        if not taluka:
            for t in sorted(self.talukas.keys(), key=lambda x: -len(x)):
                if re.search(rf"\b{re.escape(t.lower())}\b", lower):
                    taluka = t
                    break

        if not taluka:
            for dev_tal, eng_tal in sorted(DEVANAGARI_TALUKA_MAP.items(), key=lambda x: -len(x[0])):
                if dev_tal in text:
                    taluka = eng_tal
                    break

        return taluka or "Unspecified Taluka", locality or "Unspecified Locality"

    @staticmethod
    def _mask_phone_match(match: re.Match[str]) -> str:
        raw = match.group(0)
        # Preserve optional +91 prefix spacing, keep first 2 subscriber digits, mask remaining 8
        prefix_match = re.match(r"^(\+91[-\s]?)?([6-9]\d)(\d{8})$", raw)
        if not prefix_match:
            digits = re.sub(r"\D", "", raw)
            if len(digits) >= 10:
                subscriber = digits[-10:]
                return f"{subscriber[:2]}{'*' * 8}"
            return "**********"
        prefix, first_two, _rest = prefix_match.groups()
        return f"{prefix or ''}{first_two}{'*' * 8}"

    @staticmethod
    def _mask_aadhaar_match(match: re.Match[str]) -> str:
        raw = match.group(0)
        digits = re.sub(r"\D", "", raw)
        last4 = digits[-4:] if len(digits) >= 4 else "****"
        if "-" in raw:
            return f"****-****-{last4}"
        if " " in raw:
            return f"**** **** {last4}"
        return f"{'*' * 8}{last4}"

    @staticmethod
    def _mask_email_match(match: re.Match[str]) -> str:
        raw = match.group(0)
        local, domain = raw.split("@", 1)
        keep = local[:2] if len(local) > 2 else local[:1]
        return f"{keep}***@{domain}"

    @staticmethod
    def _mask_pan_match(match: re.Match[str]) -> str:
        raw = match.group(0)
        return f"{raw[:2]}{'*' * 7}{raw[-1]}"

    @staticmethod
    def _mask_name_match(match: re.Match[str]) -> str:
        prefix = match.group(1)
        name_val = match.group(2)
        non_name_words = {
            "facing", "having", "reporting", "writing", "calling", "complaining",
            "suffering", "living", "staying", "working", "very", "extremely", "really",
            "unable", "not", "from", "here", "there", "worried", "scared", "angry",
            "बहुत", "परेशान", "खूप", "त्रास",
        }
        tokens = name_val.split()
        if tokens and tokens[0].lower() in non_name_words:
            return match.group(0)
        masked_tokens = [
            f"{tok[0]}{'*' * max(3, len(tok) - 1)}" if len(tok) > 1 else "*"
            for tok in tokens
        ]
        return f"{prefix}{' '.join(masked_tokens)}"

    @staticmethod
    def mask_person_name(name: str) -> str:
        clean = name.strip()
        if not clean:
            return ""
        masked_tokens = [
            f"{tok[0]}{'*' * max(3, len(tok) - 1)}" if len(tok) > 1 else "*"
            for tok in clean.split()
        ]
        return " ".join(masked_tokens)

    @classmethod
    def mask_mobile_number(cls, mobile: str) -> str:
        clean = mobile.strip()
        if not clean:
            return ""
        digits = re.sub(r"\D", "", clean)
        if len(digits) >= 10:
            sub = digits[-10:]
            prefix = "+91 " if clean.startswith("+91") else ""
            return f"{prefix}{sub[:2]}{'*' * 8}"
        return f"{clean[:2]}{'*' * max(4, len(clean) - 2)}"

    @staticmethod
    def mask_email_address(email: str) -> str:
        clean = email.strip()
        if not clean or "@" not in clean:
            return ""
        local, domain = clean.split("@", 1)
        keep = local[:2] if len(local) > 2 else local[:1]
        return f"{keep}***@{domain}"

    def detect_and_mask_pii(
        self,
        text: str,
        extra_name: str = "",
        extra_mobile: str = "",
        extra_email: str = "",
        mask_contact_info: bool = True,
    ) -> Tuple[str, List[str]]:
        pii_flags: List[str] = []
        masked = text
        if mask_contact_info:
            # Explicit citizen mobile entered in form -> mask occurrences inside message too
            clean_mob = re.sub(r"\D", "", extra_mobile or "")
            if len(clean_mob) >= 10:
                sub = clean_mob[-10:]
                mob_pat = rf"(?<!\d)(?:\+91[-\s]?|0)?{re.escape(sub[:5])}[-\s]?{re.escape(sub[5:])}(?!\d)"
                if re.search(mob_pat, masked):
                    pii_flags.append("PHONE_NUMBER")
                    masked = re.sub(mob_pat, self._mask_phone_match, masked)
            # Indian mobile numbers (including optional +91/0 and space/hyphen separators) -> e.g., 99********
            phone_re = r"(?<!\d)(?:\+91[-\s]?|0)?[6-9]\d{4}[-\s]?\d{5}(?!\d)"
            if re.search(phone_re, masked):
                if "PHONE_NUMBER" not in pii_flags:
                    pii_flags.append("PHONE_NUMBER")
                masked = re.sub(phone_re, self._mask_phone_match, masked)

        # High-risk IDs: 12-digit Aadhaar, PAN, and Email are ALWAYS masked by default
        aadhaar_re = r"(?<!\d)\d{4}[-\s]?\d{4}[-\s]?\d{4}(?!\d)"
        if re.search(aadhaar_re, masked):
            pii_flags.append("GOVT_ID_NUMBER")
            masked = re.sub(aadhaar_re, self._mask_aadhaar_match, masked)
        pan_re = r"\b[A-Z]{5}\d{4}[A-Z]\b"
        if re.search(pan_re, masked):
            pii_flags.append("PAN_NUMBER")
            masked = re.sub(pan_re, self._mask_pan_match, masked)
        email_re = r"[\w.+-]+@[\w-]+\.[\w.-]+"
        if re.search(email_re, masked):
            pii_flags.append("EMAIL")
            masked = re.sub(email_re, self._mask_email_match, masked)
        if mask_contact_info and extra_email and "@" in extra_email.strip():
            em_pat = re.escape(extra_email.strip())
            if re.search(em_pat, masked, re.IGNORECASE):
                if "EMAIL" not in pii_flags:
                    pii_flags.append("EMAIL")
                masked = re.sub(em_pat, self.mask_email_address(extra_email), masked, flags=re.IGNORECASE)

        if mask_contact_info:
            # Self-identification phrases (case-insensitive prefix, ASCII or Devanagari name)
            name_pattern = (
                r"((?i:my name is|i am|this is|name:|माझे नाव|नाव|मेरा नाम|मैं)\s*)"
                r"([A-Za-z\u0900-\u097F][a-zA-Z\u0900-\u097F]*(?:\s+[A-Za-z\u0900-\u097F][a-zA-Z\u0900-\u097F]*)?)"
            )
            for m in re.finditer(name_pattern, masked):
                if self._mask_name_match(m) != m.group(0):
                    pii_flags.append("PERSON_NAME")
                    break
            if "PERSON_NAME" in pii_flags:
                masked = re.sub(name_pattern, self._mask_name_match, masked)

            # Mask explicit citizen_name (and parts >= 3 chars) anywhere inside the message
            clean_name = (extra_name or "").strip()
            if len(clean_name) >= 2:
                full_pat = rf"\b{re.escape(clean_name)}\b"
                if re.search(full_pat, masked, re.IGNORECASE):
                    if "PERSON_NAME" not in pii_flags:
                        pii_flags.append("PERSON_NAME")
                    masked = re.sub(full_pat, self.mask_person_name(clean_name), masked, flags=re.IGNORECASE)
                for part in clean_name.split():
                    if len(part) >= 3:
                        part_pat = rf"\b{re.escape(part)}\b"
                        if re.search(part_pat, masked, re.IGNORECASE):
                            if "PERSON_NAME" not in pii_flags:
                                pii_flags.append("PERSON_NAME")
                            masked = re.sub(part_pat, self.mask_person_name(part), masked, flags=re.IGNORECASE)
        return masked, pii_flags

    @staticmethod
    def _keyword_matches(kw_lower: str, text_lower: str) -> bool:
        if re.search(r"[\u0900-\u097F/]", kw_lower):
            return kw_lower in text_lower
        return bool(re.search(rf"\b{re.escape(kw_lower)}\b", text_lower))

    def normalize_to_english(self, text: str, detected_lang: str) -> str:
        if detected_lang == "English":
            return re.sub(r"\s+", " ", text).strip()

        normalized = text
        for src, tgt in PHRASE_REPLACEMENTS:
            if src in normalized or src.lower() in normalized.lower():
                normalized = re.sub(re.escape(src), tgt, normalized, flags=re.IGNORECASE)

        # Clean up extra whitespace and tag translation provenance
        cleaned = re.sub(r"\s+", " ", normalized).strip()
        return cleaned

    def classify(
        self,
        raw_text: str,
        explicit_category_id: str = "",
        explicit_taluka: str = "",
        explicit_locality: str = "",
        citizen_name: str = "",
        citizen_mobile: str = "",
        citizen_email: str = "",
    ) -> Dict[str, Any]:
        detected_lang = self.detect_language(raw_text)
        masked_text, pii_flags = self.detect_and_mask_pii(
            raw_text,
            extra_name=citizen_name,
            extra_mobile=citizen_mobile,
            extra_email=citizen_email,
            mask_contact_info=True,
        )
        officer_masked_text, high_risk_flags = self.detect_and_mask_pii(
            raw_text,
            mask_contact_info=False,
        )
        normalized_text = self.normalize_to_english(masked_text, detected_lang)
        officer_normalized_text = self.normalize_to_english(officer_masked_text, detected_lang)
        taluka, locality = self.extract_location(raw_text, explicit_taluka, explicit_locality)

        combined_lower = f"{raw_text} {normalized_text}".lower()
        scores: List[Tuple[str, float, List[str]]] = []

        for cat in self.categories:
            cid = cat["category_id"]
            lex = CATEGORY_LEXICON.get(cid, [])
            matched_terms: List[str] = []
            score = 0.0
            for kw in lex:
                kw_l = kw.lower()
                if self._keyword_matches(kw_l, combined_lower):
                    matched_terms.append(kw)
                    # Multi-word or Devanagari exact phrase gets stronger weight
                    weight = 2.4 if (" " in kw_l or re.search(r"[\u0900-\u097F]", kw)) else 1.4
                    score += weight

            # Also match against category + subcategory tokens
            meta_tokens = set(re.findall(r"[a-z]{4,}", f"{cat['category']} {cat['subcategory']}".lower()))
            text_tokens = set(re.findall(r"[a-z]{4,}", combined_lower))
            overlap = meta_tokens & text_tokens
            if overlap:
                score += 0.65 * len(overlap)
                matched_terms.extend(sorted(overlap))

            if explicit_category_id and cid == explicit_category_id:
                score += 6.0

            scores.append((cid, score, list(dict.fromkeys(matched_terms))))

        scores.sort(key=lambda x: -x[1])
        top_cid, top_score, top_terms = scores[0]
        second_score = scores[1][1] if len(scores) > 1 else 0.0

        # Calibrate confidence cleanly into [0.35, 0.98]
        if explicit_category_id and explicit_category_id in self.category_by_id:
            confidence = 0.97
        elif top_score <= 0.1:
            # Ambiguous zero-keyword fallback -> District Grievance Coordination Cell (C029 recurring/general triage) with low confidence
            top_cid = "C029"
            confidence = 0.38
        else:
            margin = max(0.0, top_score - second_score)
            raw_conf = 0.56 + min(0.32, top_score * 0.075) + min(0.11, margin * 0.04)
            confidence = round(min(0.98, raw_conf), 2)

        top_candidates = []
        for cid, sc, terms in scores[:3]:
            cat = self.category_by_id[cid]
            top_candidates.append(
                {
                    "category_id": cid,
                    "category": cat["category"],
                    "subcategory": cat["subcategory"],
                    "score": round(sc, 2),
                    "matched_signals": terms[:5],
                    "sensitive": cat["sensitive"],
                }
            )

        urgency_hits = [u for u in URGENCY_WORDS if self._keyword_matches(u.lower(), combined_lower)]
        missing_fields: List[str] = []
        if locality == "Unspecified Locality":
            missing_fields.append("broad_location_locality")
        if confidence < 0.60:
            missing_fields.append("clarify_issue_details")

        clarification_prompt = ""
        if missing_fields:
            parts = []
            if "broad_location_locality" in missing_fields:
                parts.append(f"which village/ward/locality in {taluka} taluka is affected")
            if "clarify_issue_details" in missing_fields:
                parts.append("a brief clarification of the specific issue (e.g., water, road, electricity, health, or safety)")
            clarification_prompt = "To route accurately, please confirm " + " and ".join(parts) + "."

        selected_cat = self.category_by_id[top_cid]
        # Construct clean structured summary
        loc_phrase = f"{locality}, {taluka}" if locality != "Unspecified Locality" else f"{taluka} taluka"
        structured_summary = (
            f"[{selected_cat['category']} — {selected_cat['subcategory']}] "
            f"Reported in {loc_phrase}: {normalized_text}"
        )

        return {
            "detected_language": detected_lang,
            "original_text": raw_text,
            "pii_masked_text": masked_text,
            "officer_masked_text": officer_masked_text,
            "pii_detected": pii_flags,
            "high_risk_pii_detected": high_risk_flags,
            "normalized_english": normalized_text,
            "officer_normalized_english": officer_normalized_text,
            "structured_summary": structured_summary,
            "category_id": top_cid,
            "category": selected_cat["category"],
            "subcategory": selected_cat["subcategory"],
            "confidence": confidence,
            "matched_signals": top_terms[:6],
            "top_candidates": top_candidates,
            "broad_location_taluka": taluka,
            "broad_location_locality": locality,
            "urgency_signals": urgency_hits,
            "missing_fields": missing_fields,
            "clarification_prompt": clarification_prompt,
        }
