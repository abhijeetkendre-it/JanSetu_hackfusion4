"""Dense Semantic Vector Store, Case Memory (RAG), Precedent Synthesis & Explainable Evidence Rationale."""

from __future__ import annotations

import hashlib
import json
import math
import re
import struct
import threading
import time
from collections import Counter, OrderedDict, defaultdict
from datetime import date, datetime, timezone
from typing import TYPE_CHECKING, Any, Dict, List, Optional, Tuple

if TYPE_CHECKING:
    from backend.data_loader import RuntimeStore

MODEL_NAME = "JanSetu-DenseSemantic-192D"
CONCEPT_DIMS = 48
LEXICAL_DIMS = 96
CLUSTER_DIMS = 48
EMBEDDING_DIM = CONCEPT_DIMS + LEXICAL_DIMS + CLUSTER_DIMS  # 192

STOPWORDS = {
    "the", "and", "for", "with", "near", "from", "this", "that", "has", "have",
    "been", "are", "was", "were", "not", "last", "few", "days", "area", "please",
    "issue", "concern", "reported", "report", "reports", "needs", "need", "around",
    "there", "here", "into", "onto", "after", "about", "several", "weeks", "very",
    "mein", "hai", "hain", "ahe", "aahe", "nahi", "karo", "karen", "krupaya", "kripya",
}

# Cross-lingual normalization hints so raw Marathi/Hindi/Hinglish queries map cleanly into semantic space
MULTILINGUAL_ALIASES: List[Tuple[str, str]] = [
    ("पाणी येत नाही", "irregular water supply shortage tap dry"),
    ("पाणी पुरवठा", "water supply"),
    ("गढूळ पाणी", "muddy dirty contaminated water quality"),
    ("घाण पाणी", "dirty contaminated water quality"),
    ("पाईप फुटला", "water pipeline burst leakage"),
    ("पाणी गळती", "water pipeline leakage"),
    ("रस्त्यावर खड्डे", "potholes damaged road"),
    ("रस्ता खराब", "damaged broken road"),
    ("गटार तुंबले", "blocked drainage overflowing gutter"),
    ("नाली तुंबली", "blocked drainage sewer"),
    ("कचरा उचलला नाही", "missed waste collection garbage van"),
    ("कचऱ्याचा ढीग", "open dumping garbage pile litter"),
    ("उघडी तार", "exposed live electrical wire hazard"),
    ("विजेची तार", "electrical wire hazard"),
    ("पथदिवा बंद", "streetlight not working dark street"),
    ("महिला सुरक्षा", "women safety harassment concern"),
    ("छेडछाड", "women harassment stalking"),
    ("बाल संरक्षण", "child safety protection concern"),
    ("रेशन दुकान", "ration shop fair price pds"),
    ("सातबारा", "land record 7/12 satbara mutation"),
    ("दाखला", "certificate service delay"),
    ("धमकी", "public safety threat violence"),
    ("पूर", "flooding storm waterlogging"),
    ("पानी नहीं आ रहा", "irregular water supply shortage tap dry"),
    ("गंदा पानी", "dirty contaminated water quality"),
    ("पाइप फूट", "water pipeline burst leakage"),
    ("सड़क टूटी", "damaged road potholes"),
    ("नाली बंद", "blocked drainage"),
    ("कचरा नहीं उठाया", "missed waste collection"),
    ("बिजली का तार", "exposed electrical wire hazard"),
    ("छेड़छाड़", "women safety harassment"),
    ("बच्चे की सुरक्षा", "child safety protection"),
    ("paani nahi", "water supply shortage tap dry"),
    ("pani nahi", "water supply shortage tap dry"),
    ("rasta kharab", "damaged road potholes"),
    ("khadda", "potholes road damage"),
    ("gaddha", "potholes road damage"),
    ("bijli ka taar", "exposed electrical wire hazard"),
    ("viij chi taar", "exposed electrical wire hazard"),
    ("sparking", "exposed electrical wire sparking shock hazard"),
    ("kachra gadi", "waste collection garbage vehicle"),
    ("mahila suraksha", "women safety harassment"),
    ("bal suraksha", "child safety protection"),
    ("satbara", "land record 7/12 mutation"),
    ("dakhla", "certificate record delay"),
]

# 48 Interpretable Civic Semantic Concept Axes (dims 0..47)
# Each tuple: (label, category_ids, cluster_name, keywords/paraphrases)
SEMANTIC_CONCEPTS: List[Tuple[str, List[str], str, List[str]]] = [
    ("Road Potholes & Surface Damage", ["C001"], "roads_mobility", ["pothole", "potholes", "damaged road", "broken road", "tar road", "highway", "crater", "asphalt", "bumpy", "road repair", "road"]),
    ("Footpath & Pedestrian Walkway", ["C002"], "roads_mobility", ["footpath", "sidewalk", "pavement", "loose tiles", "pedestrian", "walkway", "curb", "tiles"]),
    ("Water Pipeline Burst & Leakage", ["C003"], "water_infra", ["pipeline", "pipe leak", "leaking", "burst pipe", "water flowing", "pipe damaged", "main leak", "valve leak", "pipe", "burst"]),
    ("Irregular Water Supply & Dry Taps", ["C004"], "water_infra", ["irregular water", "no water", "water shortage", "dry tap", "tap dry", "low pressure", "water supply", "tanker", "scarcity", "tap", "dry", "pressure", "shortage"]),
    ("Water Contamination & Quality", ["C005"], "water_infra", ["water quality", "dirty water", "muddy", "contaminated", "unusual colour", "smelly water", "foul water", "turbid", "impure", "contamination"]),
    ("Missed Door-to-Door Waste Collection", ["C006"], "sanitation_waste", ["waste collection", "garbage van", "garbage truck", "missed waste", "trash not collected", "dustbin", "refuse pickup", "collection"]),
    ("Open Dumping & Public Litter", ["C007"], "sanitation_waste", ["open dumping", "litter", "garbage dump", "open plot", "heap of garbage", "plastic waste", "trash pile", "accumulating", "dumping"]),
    ("Blocked Drainage & Stagnant Water", ["C008"], "sanitation_waste", ["blocked drainage", "blocked drain", "roadside drain", "drain water", "overflowing", "gutter", "sewer", "stagnant", "manhole", "clogged", "drain", "drainage"]),
    ("Streetlight Outage & Dark Roads", ["C009"], "electricity_lighting", ["streetlight", "street light", "lamp post", "dark street", "bulb fused", "pole light", "not glowing", "lamp", "dark"]),
    ("Exposed Live Wire & Electrical Hazard", ["C010"], "electricity_lighting", ["exposed wire", "electrical hazard", "hanging wire", "live wire", "electric shock", "sparking", "short circuit", "transformer danger", "wire", "electrical", "cable"]),
    ("Public Health Centre & Medical Staff", ["C011"], "health_sanitation", ["health centre", "phc", "clinic", "hospital", "doctor absent", "medicine stock", "ambulance", "dispensary"]),
    ("Public Toilet & Sanitation Hygiene", ["C012"], "health_sanitation", ["public toilet", "unsafe sanitation", "dirty washroom", "urinal", "foul smell", "toilet", "sanitation conditions"]),
    ("Citizen Certificate & Revenue Delay", ["C013"], "revenue_records", ["certificate", "residence certificate", "caste certificate", "income certificate", "birth certificate", "tehsil", "document delay"]),
    ("Land Record, 7/12 & Mutation", ["C014"], "revenue_records", ["land record", "7/12", "satbara", "mutation", "ferfar", "khata", "property record", "bhulekh"]),
    ("Gram Panchayat & Village Water Point", ["C015"], "rural_civic", ["gram panchayat", "sarpanch", "gramsevak", "village service", "community water point", "panchayat"]),
    ("Public Park & Civic Space Upkeep", ["C016"], "rural_civic", ["public park", "garden", "playground", "park bench", "open gym", "public space", "swings"]),
    ("Women Safety & Harassment Protection", ["C017"], "sensitive_protection", ["women safety", "harassment", "stalking", "eve teasing", "molestation", "domestic violence", "unsafe for women"]),
    ("Child Safety & Protection", ["C018"], "sensitive_protection", ["child safety", "child protection", "child labour", "minor safety", "child abuse", "missing child"]),
    ("Social Welfare & Pension Scheme Delay", ["C019"], "welfare_education", ["welfare scheme", "pension", "scholarship", "pmay", "subsidy", "benefit delay", "scheme application"]),
    ("Government School Infrastructure", ["C020"], "welfare_education", ["school", "classroom", "school roof", "school washroom", "school toilet", "zilha parishad", "teacher", "bench"]),
    ("Bus Shelter & Public Transport", ["C021"], "roads_mobility", ["bus stop", "bus shelter", "st stand", "bus service", "public transport", "seating", "bus sign"]),
    ("Agricultural Extension & Farmer Support", ["C022"], "agri_irrigation", ["agriculture", "farmer", "crop", "fertilizer", "seed", "advisory", "extension", "soil testing"]),
    ("Canal & Irrigation Water Release", ["C023"], "agri_irrigation", ["canal", "irrigation", "dam water", "minor canal", "water release", "distributary"]),
    ("Veterinary & Livestock Care", ["C024"], "agri_irrigation", ["veterinary", "livestock", "cattle", "cow", "buffalo", "stray dog", "animal hospital"]),
    ("Ration Shop & PDS Food Supplies", ["C025"], "welfare_education", ["ration", "pds", "fair price shop", "ration shop", "ration distribution", "wheat", "rice", "beneficiary"]),
    ("Immediate Public Safety & Threat", ["C026"], "sensitive_protection", ["public safety", "threat", "violence", "weapon", "assault", "riot", "extortion", "safety threat"]),
    ("Flooding, Storm & Disaster Response", ["C027"], "disaster_coord", ["flood", "flooding", "storm", "cyclone", "tree fallen", "waterlogging", "heavy rain", "landslide"]),
    ("Misrouted Department Grievance", ["C028"], "disaster_coord", ["wrong department", "misrouted", "transferred wrongly", "wrongly assigned", "review routing"]),
    ("Recurring Unresolved Civic Issue", ["C029"], "disaster_coord", ["repeated", "recurring", "recurred", "unresolved", "multiple complaints", "again and again", "no action"]),
    ("Confidential Medical Access Concern", ["C030"], "sensitive_protection", ["confidential medical", "medical-service access", "hiv", "mental health", "reproductive health", "medical privacy"]),
    # Cross-cutting operational / semantic themes (axes 30..47)
    ("Acute Physical Hazard & Emergency", ["C010", "C026", "C027"], "sensitive_protection", ["hazard", "danger", "emergency", "immediate", "urgent", "critical", "shock", "sparking"]),
    ("Confidential & Identity-Protected Review", ["C010", "C017", "C018", "C026", "C030"], "sensitive_protection", ["confidential", "authorised review", "protected", "privacy", "human assessment", "discreet"]),
    ("Public Infrastructure Repair Needed", ["C001", "C002", "C003", "C020", "C021"], "roads_mobility", ["damaged", "broken", "roof", "wall", "repair", "maintenance", "loose", "missing"]),
    ("Water & Liquid Overflow / Stagnation", ["C003", "C008", "C027"], "water_infra", ["overflowing", "flowing", "stagnating", "stagnant", "waterlogging", "rainfall", "flooded"]),
    ("Civic Cleanliness & Odour Nuisance", ["C006", "C007", "C012"], "sanitation_waste", ["garbage", "litter", "dirty", "smell", "foul", "odour", "sanitation", "unclean"]),
    ("Service Delivery & Administrative Delay", ["C013", "C014", "C019", "C025"], "revenue_records", ["delay", "pending", "several weeks", "not changed", "waiting", "not received", "status"]),
    ("Rural & Village Civic Infrastructure", ["C015", "C022", "C023", "C024"], "rural_civic", ["village", "gram", "panchayat", "rural", "community", "farm", "canal"]),
    ("Urban Street & Ward Utilities", ["C001", "C002", "C006", "C009"], "roads_mobility", ["roadside", "street", "ward", "town", "intersection", "junction", "crossing"]),
    ("Public Health & Preventive Hygiene", ["C005", "C011", "C012", "C030"], "health_sanitation", ["health", "medical", "hygiene", "disease", "clinic", "patient", "treatment"]),
    ("Household Utility Disruption", ["C004", "C006", "C009", "C025"], "water_infra", ["household", "residents", "supply", "regularly", "scheduled", "daily", "missed"]),
    ("Safety of Vulnerable Groups", ["C017", "C018", "C030"], "sensitive_protection", ["women", "child", "minor", "girl", "student", "vulnerable", "harassment"]),
    ("Escalation & Cross-Department Routing", ["C028", "C029"], "disaster_coord", ["department", "routing", "escalate", "cross-department", "repeatedly", "unresolved"]),
    ("Public Facility Maintenance", ["C012", "C016", "C020", "C021"], "rural_civic", ["facility", "bench", "seating", "shed", "shelter", "washroom", "park", "premises"]),
    ("Inspection & Field Verification Request", ["C003", "C005", "C008", "C012"], "sanitation_waste", ["inspection", "check", "verify", "quality check", "survey", "assessment"]),
    ("Monsoon & Weather Impact", ["C001", "C008", "C027"], "disaster_coord", ["rain", "rainfall", "monsoon", "storm", "fallen", "waterlogged", "drain"]),
    ("Essential Entitlements & Subsidies", ["C019", "C025"], "welfare_education", ["beneficiary", "entitlement", "ration", "pension", "scholarship", "welfare", "quota"]),
    ("Electrical & Lighting Safety", ["C009", "C010"], "electricity_lighting", ["light", "wire", "electricity", "power", "pole", "lamp", "current", "cable"]),
    ("District Governance & Accountability", ["C013", "C014", "C028", "C029"], "revenue_records", ["office", "record", "application", "grievance", "correction", "officer"]),
]

CLUSTER_NAMES = sorted({c[2] for c in SEMANTIC_CONCEPTS})
CLUSTER_TO_INDEX = {name: idx for idx, name in enumerate(CLUSTER_NAMES)}


def _normalize_for_embedding(text: str) -> str:
    lowered = text.lower().strip()
    for src, tgt in MULTILINGUAL_ALIASES:
        if src in lowered:
            lowered = lowered.replace(src, f" {tgt} ")
    return re.sub(r"\s+", " ", lowered).strip()


def _tokenize_words(text: str) -> List[str]:
    cleaned = re.sub(r"[^\w\u0900-\u097F/]+", " ", text.lower()).strip()
    return [w for w in cleaned.split() if len(w) >= 2]


def _tokenize_subwords_and_bigrams(text: str) -> List[str]:
    words = _tokenize_words(text)
    bigrams = [f"bg:{words[i]}_{words[i+1]}" for i in range(len(words) - 1)]
    compact = re.sub(r"\s+", "_", " ".join(words))
    char_ngrams: List[str] = []
    if len(compact) >= 4:
        for i in range(0, min(len(compact) - 3, 240)):
            char_ngrams.append(f"c:{compact[i:i+4]}")
    return words + bigrams + char_ngrams


def _parse_date(val: str) -> Optional[date]:
    try:
        return datetime.strptime(val.strip(), "%Y-%m-%d").date()
    except (ValueError, AttributeError):
        return None


def _pack_vector(vec: List[float]) -> bytes:
    return struct.pack(f"<{len(vec)}f", *vec)


def _unpack_vector(blob: bytes, dim: int = EMBEDDING_DIM) -> List[float]:
    return list(struct.unpack(f"<{dim}f", blob))


def _l2_normalize(vec: List[float]) -> List[float]:
    norm = math.sqrt(sum(x * x for x in vec))
    if norm <= 1e-12:
        return vec
    return [x / norm for x in vec]


def _content_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:24]


class DenseSemanticEmbedder:
    """Deterministic 192-D Dense Semantic Embedding Model for multilingual civic grievances."""

    model_name = MODEL_NAME
    dimensions = EMBEDDING_DIM

    def __init__(self) -> None:
        self.idf: Dict[str, float] = {}
        self._idf_sig: str = "empty"
        self._proj_cache: "OrderedDict[str, List[Tuple[int, float]]]" = OrderedDict()
        self._proj_cache_cap: int = 50_000

    def idf_signature(self) -> str:
        return self._idf_sig

    def fit_corpus(self, texts: List[str]) -> None:
        n_docs = len(texts)
        if n_docs == 0:
            self.idf = {}
            self._idf_sig = "empty"
            return
        df: Dict[str, int] = defaultdict(int)
        for raw in texts:
            norm = _normalize_for_embedding(raw)
            seen = set(_tokenize_subwords_and_bigrams(norm))
            for tok in seen:
                df[tok] += 1
        self.idf = {tok: math.log((1 + n_docs) / (1 + freq)) + 1.0 for tok, freq in df.items()}
        h = hashlib.sha256()
        for tok in sorted(self.idf.keys()):
            h.update(f"{tok}:{self.idf[tok]:.6f}|".encode("utf-8"))
        self._idf_sig = h.hexdigest()[:16]

    def _token_projections(self, tok: str) -> List[Tuple[int, float]]:
        cached = self._proj_cache.get(tok)
        if cached is not None:
            self._proj_cache.move_to_end(tok)
            return cached
        digest = hashlib.blake2b(tok.encode("utf-8"), digest_size=16).digest()
        probes: List[Tuple[int, float]] = []
        scale = 0.5  # 1 / sqrt(4)
        for p in range(4):
            raw_idx = int.from_bytes(digest[p * 4 : p * 4 + 2], "little")
            sign = 1.0 if (digest[p * 4 + 2] & 1) == 0 else -1.0
            probes.append((raw_idx % LEXICAL_DIMS, sign * scale))
        self._proj_cache[tok] = probes
        while len(self._proj_cache) > self._proj_cache_cap:
            self._proj_cache.popitem(last=False)
        return probes

    def encode(self, text: str, category_hint: str = "", taluka_hint: str = "") -> Tuple[List[float], List[Dict[str, Any]]]:
        """Encode text into an L2-normalized 192-D float vector and extract top semantic concepts."""
        norm_text = _normalize_for_embedding(text)
        tokens = _tokenize_subwords_and_bigrams(norm_text)
        tf = Counter(tokens)
        words_set = set(_tokenize_words(norm_text))

        # 1) Concept Axes (0..47)
        concept_vec = [0.0] * CONCEPT_DIMS
        cluster_scores: Dict[str, float] = defaultdict(float)
        activated_concepts: List[Tuple[int, str, float]] = []

        for idx, (label, cat_ids, cluster_name, kws) in enumerate(SEMANTIC_CONCEPTS):
            score = 0.0
            for kw in kws:
                if " " in kw:
                    if kw in norm_text:
                        score += 1.45
                elif kw in words_set:
                    score += 1.05
                elif len(kw) >= 5 and kw in norm_text:
                    score += 0.65
            if category_hint and category_hint in cat_ids:
                score += 0.75
            if score > 0.0:
                val = math.log1p(score)
                concept_vec[idx] = val
                cluster_scores[cluster_name] += val
                activated_concepts.append((idx, label, val))

        concept_vec = _l2_normalize(concept_vec)

        # 2) Dense Lexical Subspace Projection (48..143)
        lexical_vec = [0.0] * LEXICAL_DIMS
        for tok, cnt in tf.items():
            idf_w = self.idf.get(tok, 1.8)
            weight = (1.0 + math.log(cnt)) * idf_w
            if tok.startswith("bg:"):
                weight *= 1.15
            elif tok.startswith("c:"):
                weight *= 0.35
            for dim_idx, sign_w in self._token_projections(tok):
                lexical_vec[dim_idx] += weight * sign_w
        lexical_vec = _l2_normalize(lexical_vec)

        # 3) Cluster & Geographic Contextual Subspace (144..191)
        cluster_vec = [0.0] * CLUSTER_DIMS
        for cname, cval in cluster_scores.items():
            cidx = CLUSTER_TO_INDEX.get(cname)
            if cidx is not None and cidx < 24:
                cluster_vec[cidx] = cval
        if taluka_hint:
            tdigest = hashlib.blake2b(taluka_hint.lower().encode("utf-8"), digest_size=4).digest()
            t_idx = 24 + (int.from_bytes(tdigest, "little") % (CLUSTER_DIMS - 24))
            cluster_vec[t_idx] = 1.0
        cluster_vec = _l2_normalize(cluster_vec)

        # Weighted concatenation -> L2-normalized 192-D vector
        combined = (
            [x * 0.62 for x in concept_vec]
            + [x * 0.30 for x in lexical_vec]
            + [x * 0.08 for x in cluster_vec]
        )
        dense_vec = _l2_normalize(combined)

        activated_concepts.sort(key=lambda item: -item[2])
        top_concepts = [
            {"axis": idx, "concept": label, "weight": round(dense_vec[idx], 3)}
            for idx, label, _ in activated_concepts[:5]
            if dense_vec[idx] > 0.01
        ]
        return dense_vec, top_concepts


class VectorRAGEngine:
    """Thread-safe MySQL-backed Dense Vector Store & Explainable Case Memory (RAG) Engine."""

    def __init__(self, grievances: List[Dict[str, Any]], store: Optional[RuntimeStore] = None) -> None:
        self.store = store
        self._lock = threading.RLock()
        self.embedder = DenseSemanticEmbedder()
        self.records: List[Dict[str, Any]] = []
        self.doc_vectors: List[List[float]] = []
        self.doc_terms: List[set] = []
        self.doc_concepts: List[List[Dict[str, Any]]] = []
        self._id_to_index: Dict[str, int] = {}
        self.rebuild(grievances)

    @staticmethod
    def _record_embedding_text(rec: Dict[str, Any]) -> str:
        return (
            f"{rec.get('complaint_text', '')} "
            f"{rec.get('category', '')} "
            f"{rec.get('subcategory', '')} "
            f"{rec.get('broad_location_taluka', '')}"
        ).strip()

    def _record_content_hash(self, text: str, category_id: str) -> str:
        return _content_hash(f"{MODEL_NAME}|{EMBEDDING_DIM}|{text}|{category_id}")

    def _encode_record(self, rec: Dict[str, Any]) -> Tuple[List[float], List[Dict[str, Any]], set, tuple]:
        text = self._record_embedding_text(rec)
        gid = rec["grievance_id"]
        c_hash = self._record_content_hash(text, rec.get("category_id", ""))
        vec, concepts = self.embedder.encode(
            text,
            category_hint=rec.get("category_id", ""),
            taluka_hint=rec.get("broad_location_taluka", ""),
        )
        norm_words = set(_tokenize_words(_normalize_for_embedding(rec.get("complaint_text", ""))))
        terms = {w for w in norm_words if w not in STOPWORDS}
        now_iso = datetime.now(timezone.utc).isoformat()
        db_row = (
            gid,
            MODEL_NAME,
            EMBEDDING_DIM,
            c_hash,
            _pack_vector(vec),
            json.dumps(concepts),
            json.dumps([round(x, 4) for x in vec[:12]]),
            rec.get("data_origin", "SYNTHETIC_DEMO"),
            now_iso,
        )
        return vec, concepts, terms, db_row

    def prepare_vector_payload(
        self, rec: Dict[str, Any]
    ) -> Tuple[Tuple[List[float], List[Dict[str, Any]], set], tuple]:
        """Encode one record's dense vector outside a DB transaction to minimize lock hold time."""
        with self._lock:
            vec, concepts, terms, db_row = self._encode_record(rec)
        return (vec, concepts, terms), db_row

    def persist_vector_for_record(self, rec: Dict[str, Any]) -> Tuple[List[float], List[Dict[str, Any]], set]:
        """Encode and persist one record's dense vector into SQL (participates in active transaction)."""
        precomputed, db_row = self.prepare_vector_payload(rec)
        if self.store is not None:
            self.store.upsert_vector_records([db_row])
        return precomputed

    def upsert_in_memory(
        self,
        rec: Dict[str, Any],
        precomputed: Optional[Tuple[List[float], List[Dict[str, Any]], set]] = None,
    ) -> None:
        """Thread-safe O(1) incremental update of in-memory vector index after DB commit."""
        if precomputed is not None:
            vec, concepts, terms = precomputed
        else:
            with self._lock:
                vec, concepts, terms, _ = self._encode_record(rec)

        gid = rec["grievance_id"]
        with self._lock:
            idx = self._id_to_index.get(gid)
            if idx is not None:
                self.records[idx] = rec
                self.doc_vectors[idx] = vec
                self.doc_concepts[idx] = concepts
                self.doc_terms[idx] = terms
            else:
                self._id_to_index[gid] = len(self.records)
                self.records.append(rec)
                self.doc_vectors.append(vec)
                self.doc_concepts.append(concepts)
                self.doc_terms.append(terms)

    def _snapshot(self) -> Tuple[List[Dict[str, Any]], List[List[float]], List[set]]:
        with self._lock:
            return list(self.records), list(self.doc_vectors), list(self.doc_terms)

    def rebuild(self, grievances: List[Dict[str, Any]]) -> None:
        new_records = list(grievances)
        new_vectors: List[List[float]] = []
        new_terms: List[set] = []
        new_concepts: List[List[Dict[str, Any]]] = []
        new_index: Dict[str, int] = {}

        if not new_records:
            with self._lock:
                self.records = []
                self.doc_vectors = []
                self.doc_terms = []
                self.doc_concepts = []
                self._id_to_index = {}
            return

        doc_texts = [self._record_embedding_text(r) for r in new_records]
        with self._lock:
            self.embedder.fit_corpus(doc_texts)

        cached = self.store.load_vector_records() if self.store is not None else {}
        to_upsert: List[tuple] = []
        now_iso = datetime.now(timezone.utc).isoformat()

        for i, (rec, text) in enumerate(zip(new_records, doc_texts)):
            gid = rec["grievance_id"]
            c_hash = self._record_content_hash(text, rec.get("category_id", ""))
            hit = cached.get(gid)

            if (
                hit is not None
                and hit["model_name"] == MODEL_NAME
                and hit["dimensions"] == EMBEDDING_DIM
                and hit["content_hash"] == c_hash
                and len(hit["vector_blob"]) == EMBEDDING_DIM * 4
            ):
                vec = _unpack_vector(hit["vector_blob"], EMBEDDING_DIM)
                concepts = hit["top_concepts"]
            else:
                with self._lock:
                    vec, concepts = self.embedder.encode(
                        text,
                        category_hint=rec.get("category_id", ""),
                        taluka_hint=rec.get("broad_location_taluka", ""),
                    )
                if self.store is not None:
                    to_upsert.append(
                        (
                            gid,
                            MODEL_NAME,
                            EMBEDDING_DIM,
                            c_hash,
                            _pack_vector(vec),
                            json.dumps(concepts),
                            json.dumps([round(x, 4) for x in vec[:12]]),
                            rec.get("data_origin", "SYNTHETIC_DEMO"),
                            now_iso,
                        )
                    )

            new_index[gid] = i
            new_vectors.append(vec)
            new_concepts.append(concepts)
            norm_words = set(_tokenize_words(_normalize_for_embedding(rec.get("complaint_text", ""))))
            new_terms.append({w for w in norm_words if w not in STOPWORDS})

        if self.store is not None and to_upsert:
            self.store.upsert_vector_records(to_upsert)

        with self._lock:
            self.records = new_records
            self.doc_vectors = new_vectors
            self.doc_concepts = new_concepts
            self.doc_terms = new_terms
            self._id_to_index = new_index

    @staticmethod
    def _dense_cosine(v1: List[float], v2: List[float]) -> float:
        # Vectors are L2-normalized, so dot product equals cosine similarity
        return sum(a * b for a, b in zip(v1, v2))

    @staticmethod
    def _shared_semantic_concepts(q_vec: List[float], d_vec: List[float], top_n: int = 3) -> List[str]:
        contributions: List[Tuple[float, str]] = []
        for idx in range(CONCEPT_DIMS):
            prod = q_vec[idx] * d_vec[idx]
            if prod > 0.012:
                contributions.append((prod, SEMANTIC_CONCEPTS[idx][0]))
        contributions.sort(key=lambda x: -x[0])
        return [label for _, label in contributions[:top_n]]

    def embed_query(self, query_text: str, taluka: Optional[str] = None) -> Tuple[List[float], Dict[str, Any]]:
        t0 = time.perf_counter()
        q_vec, top_concepts = self.embedder.encode(query_text, taluka_hint=taluka or "")
        latency_ms = round((time.perf_counter() - t0) * 1000, 2)
        norm = round(math.sqrt(sum(x * x for x in q_vec)), 4)
        return q_vec, {
            "model_name": MODEL_NAME,
            "dimensions": EMBEDDING_DIM,
            "l2_norm": norm,
            "top_activated_concepts": top_concepts,
            "vector_preview": [round(x, 4) for x in q_vec[:12]],
            "embedding_latency_ms": latency_ms,
        }

    def get_vector_store_info(self) -> Dict[str, Any]:
        if self.store is not None:
            stats = self.store.get_vector_store_stats()
        else:
            with self._lock:
                records_snap = list(self.records)
            history_count = sum(1 for r in records_snap if r.get("data_origin", "SYNTHETIC_DEMO") == "SYNTHETIC_DEMO")
            stats = {
                "total_vectors": len(records_snap),
                "mock_history_vectors": history_count,
                "live_submission_vectors": len(records_snap) - history_count,
                "model_name": MODEL_NAME,
                "dimensions": EMBEDDING_DIM,
                "last_indexed_at": None,
            }
        stats["concept_axes_count"] = CONCEPT_DIMS
        stats["lexical_subspace_dims"] = LEXICAL_DIMS
        stats["cluster_subspace_dims"] = CLUSTER_DIMS
        stats["semantic_clusters"] = CLUSTER_NAMES
        return stats

    def search_precedents_with_synthesis(
        self,
        query_text: str,
        category_id: Optional[str] = None,
        taluka: Optional[str] = None,
        top_k: int = 5,
        exclude_id: Optional[str] = None,
        redact_sensitive: bool = True,
        history_only: bool = True,
        status_filter: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Embed inbound complaint, retrieve top-k dense matches, and synthesize supporting evidence."""
        records, doc_vectors, doc_terms = self._snapshot()
        with self._lock:
            q_vec, query_meta = self.embed_query(query_text, taluka=taluka)
        q_words = {
            w for w in _tokenize_words(_normalize_for_embedding(query_text))
            if w not in STOPWORDS
        }

        has_history_rows = any(r.get("data_origin", "SYNTHETIC_DEMO") == "SYNTHETIC_DEMO" for r in records)
        use_history_filter = history_only and has_history_rows

        scored: List[Tuple[float, float, Dict[str, Any], List[float], set]] = []
        for rec, d_vec, d_terms in zip(records, doc_vectors, doc_terms):
            if exclude_id and rec["grievance_id"] == exclude_id:
                continue
            if use_history_filter and rec.get("data_origin", "SYNTHETIC_DEMO") != "SYNTHETIC_DEMO":
                continue
            if status_filter and rec.get("status") != status_filter:
                continue

            dense_cos = max(0.0, self._dense_cosine(q_vec, d_vec))
            cat_boost = 0.10 if (category_id and rec["category_id"] == category_id) else 0.0
            taluka_boost = 0.05 if (taluka and rec["broad_location_taluka"].lower() == taluka.lower()) else 0.0
            resolved_boost = 0.04 if rec["status"] in {"Resolved", "Closed"} else 0.0
            final_score = min(0.99, dense_cos + cat_boost + taluka_boost + resolved_boost)

            if dense_cos >= 0.14 or final_score >= 0.22:
                scored.append((final_score, dense_cos, rec, d_vec, d_terms))

        scored.sort(
            key=lambda x: (
                -x[0],
                -x[1],
                0 if x[2]["status"] in {"Resolved", "Closed"} else 1,
            )
        )

        precedents: List[Dict[str, Any]] = []
        for final_score, dense_cos, rec, d_vec, d_terms in scored[:top_k]:
            sub_d = _parse_date(rec.get("submission_date", ""))
            res_d = _parse_date(rec.get("resolution_date", ""))
            days_taken = max(1, (res_d - sub_d).days) if (sub_d and res_d) else None
            sla_met = (days_taken <= rec["sla_days"]) if days_taken is not None else None

            is_sensitive_hidden = bool(rec.get("identity_hiding") or rec.get("sensitive")) and redact_sensitive
            snippet = (
                rec.get("pii_redacted_summary")
                or f"Protected {rec['category']} case in {rec['broad_location_taluka']} taluka."
                if is_sensitive_hidden
                else rec["complaint_text"]
            )
            locality_val = "Protected" if is_sensitive_hidden else rec["broad_location_locality"]
            resolution_val = (
                "[PROTECTED — Confidential Human Officer Resolution]"
                if is_sensitive_hidden and rec.get("resolution_text")
                else (rec["resolution_text"] or "Pending officer action")
            )

            shared_concepts = self._shared_semantic_concepts(q_vec, d_vec, top_n=3)
            matched_terms = sorted((q_words & d_terms) - ({rec["broad_location_locality"].lower()} if is_sensitive_hidden else set()))[:6]

            alignment_signals: List[str] = []
            cat_b = 0.10 if (category_id and rec["category_id"] == category_id) else 0.0
            tal_b = 0.05 if (taluka and rec["broad_location_taluka"].lower() == taluka.lower()) else 0.0
            res_b = 0.04 if rec["status"] in {"Resolved", "Closed"} else 0.0
            if cat_b > 0:
                alignment_signals.append(f"Same Category ({rec['category_id']})")
            if tal_b > 0:
                alignment_signals.append(f"Same Taluka ({rec['broad_location_taluka']})")
            if res_b > 0:
                alignment_signals.append(f"Resolved Case ({rec['resolution_actor']})")
            if not alignment_signals:
                alignment_signals.append("Pure Dense Semantic Match")

            if rec["status"] in {"Resolved", "Closed"}:
                evidence_role = (
                    "Resolved Precedent (SLA Met)"
                    if sla_met
                    else "Resolved Precedent (SLA Breached)"
                )
            else:
                evidence_role = f"Open Historical Reference ({rec['status']})"

            rationale_parts = [
                f"Dense vector cosine {dense_cos:.0%}"
                + (f" via themes [{', '.join(shared_concepts)}]" if shared_concepts else "")
            ]
            if matched_terms:
                rationale_parts.append(f"shared terms [{', '.join(matched_terms[:4])}]")
            if cat_b > 0 or tal_b > 0:
                aligned = []
                if cat_b > 0:
                    aligned.append(f"category {rec['category_id']}")
                if tal_b > 0:
                    aligned.append(f"{rec['broad_location_taluka']} taluka")
                rationale_parts.append(f"aligned on {' & '.join(aligned)}")
            if days_taken is not None:
                rationale_parts.append(f"resolved in {days_taken}d vs {rec['sla_days']}d SLA by {rec['resolution_actor']}")
            else:
                rationale_parts.append(f"currently {rec['status']}")

            precedents.append(
                {
                    "grievance_id": rec["grievance_id"],
                    "data_origin": rec.get("data_origin", "SYNTHETIC_DEMO"),
                    "source_dataset": (
                        "mock_grievance_history.csv"
                        if rec.get("data_origin", "SYNTHETIC_DEMO") == "SYNTHETIC_DEMO"
                        else "live_runtime_submissions"
                    ),
                    "semantic_similarity": round(dense_cos, 3),
                    "similarity_score": round(final_score, 3),
                    "score_breakdown": {
                        "dense_cosine": round(dense_cos, 3),
                        "category_alignment_boost": round(cat_b, 3),
                        "taluka_alignment_boost": round(tal_b, 3),
                        "resolved_precedent_boost": round(res_b, 3),
                    },
                    "category_id": rec["category_id"],
                    "category": rec["category"],
                    "subcategory": rec["subcategory"],
                    "taluka": rec["broad_location_taluka"],
                    "locality": locality_val,
                    "status": rec["status"],
                    "resolution_actor": rec["resolution_actor"],
                    "resolution_days": days_taken,
                    "sla_days": rec["sla_days"],
                    "sla_met": sla_met,
                    "citizen_feedback": rec["citizen_feedback"],
                    "complaint_snippet": snippet,
                    "resolution_text": resolution_val,
                    "sensitive": rec["sensitive"],
                    "evidence_rationale": {
                        "evidence_role": evidence_role,
                        "matched_semantic_concepts": shared_concepts,
                        "matched_terms": matched_terms,
                        "alignment_signals": alignment_signals,
                        "why_retrieved": "; ".join(rationale_parts) + ".",
                        "policy_caution": "Historical precedent only — verify current field conditions and Category Master policy before acting.",
                    },
                    "precedent_disclaimer": "Supporting historical precedent only — not a final decision.",
                }
            )

        synthesis = self._synthesize_precedents(
            precedents=precedents,
            query_category_id=category_id,
            query_taluka=taluka,
            redact_sensitive=redact_sensitive,
        )
        return {
            "precedents": precedents,
            "synthesis": synthesis,
            "query_embedding": query_meta,
        }

    def _synthesize_precedents(
        self,
        precedents: List[Dict[str, Any]],
        query_category_id: Optional[str] = None,
        query_taluka: Optional[str] = None,
        redact_sensitive: bool = True,
    ) -> Dict[str, Any]:
        with self._lock:
            records_snap = list(self.records)
        history_total = sum(
            1 for r in records_snap if r.get("data_origin", "SYNTHETIC_DEMO") == "SYNTHETIC_DEMO"
        )
        if not precedents:
            return {
                "total_retrieved": 0,
                "history_corpus_size": history_total,
                "embedding_model": MODEL_NAME,
                "embedding_dimensions": EMBEDDING_DIM,
                "avg_semantic_similarity": 0.0,
                "dominant_precedent_category": None,
                "status_breakdown": {},
                "resolution_actor_breakdown": {},
                "sla_benchmark": {
                    "resolved_count": 0,
                    "sla_met_count": 0,
                    "sla_breached_count": 0,
                    "avg_resolution_days": None,
                    "min_resolution_days": None,
                    "max_resolution_days": None,
                    "target_sla_days": None,
                },
                "feedback_breakdown": {},
                "common_resolution_actions": [],
                "synthesized_context": "No sufficiently similar historical precedents exceeded the dense semantic similarity threshold.",
                "agent_evidence_rationale": "Proceeding without historical precedent consensus; rely on NLP classification and Category Master Policy Gates.",
                "reviewer_guidance": "No close historical case match found. Apply standard field inspection and Category Master SLA rules.",
                "contains_sensitive_precedents": False,
                "non_decision_disclaimer": "Retrieved cases are supporting evidence only, not the final decision.",
            }

        status_counts: Counter = Counter(p["status"] for p in precedents)
        actor_counts: Counter = Counter(
            p["resolution_actor"] for p in precedents if p["resolution_actor"] != "NOT_RESOLVED"
        )
        cat_counts: Counter = Counter((p["category_id"], p["category"]) for p in precedents)
        (dom_cid, dom_cat), dom_count = cat_counts.most_common(1)[0]

        resolved_days = [p["resolution_days"] for p in precedents if p["resolution_days"] is not None]
        sla_met_count = sum(1 for p in precedents if p["sla_met"] is True)
        sla_breached_count = sum(1 for p in precedents if p["sla_met"] is False)
        avg_days = round(sum(resolved_days) / len(resolved_days), 1) if resolved_days else None

        action_counts: Counter = Counter(
            p["resolution_text"]
            for p in precedents
            if p["resolution_text"]
            and p["resolution_text"] != "Pending officer action"
            and not (redact_sensitive and p.get("sensitive"))
        )
        common_actions = [{"action": act, "count": cnt} for act, cnt in action_counts.most_common(3)]

        feedback_counts: Counter = Counter(
            p["citizen_feedback"]
            for p in precedents
            if p["citizen_feedback"] and p["citizen_feedback"] != "Not yet provided"
        )
        avg_sim = round(sum(p["semantic_similarity"] for p in precedents) / len(precedents), 3)
        contains_sensitive = any(p["sensitive"] for p in precedents)

        all_concepts: Counter = Counter()
        for p in precedents:
            for c in p["evidence_rationale"]["matched_semantic_concepts"]:
                all_concepts[c] += 1
        top_themes = [c for c, _ in all_concepts.most_common(3)]

        resolved_total = sla_met_count + sla_breached_count
        actor_summary = ", ".join(f"{cnt} by {act}" for act, cnt in actor_counts.most_common()) or "none resolved yet"
        target_sla = precedents[0]["sla_days"]

        context_parts = [
            f"Retrieved {len(precedents)} top-k similar cases from Mock Grievance History (avg dense cosine {avg_sim:.0%}).",
            f"{resolved_total} of {len(precedents)} are resolved/closed ({actor_summary})",
        ]
        if avg_days is not None:
            context_parts[-1] += f", averaging {avg_days}d vs {target_sla}d target SLA ({sla_met_count} met, {sla_breached_count} breached)."
        else:
            context_parts[-1] += "."
        if common_actions:
            actions_str = "; ".join(a["action"].rstrip(".") for a in common_actions[:2])
            context_parts.append(f"Recurring precedent actions: {actions_str}.")

        theme_str = ", ".join(top_themes) if top_themes else dom_cat
        agent_rationale = (
            f"Case Memory aligns with {dom_cat} ({dom_cid}, {dom_count}/{len(precedents)} precedents) "
            f"via semantic themes [{theme_str}]. "
            + (
                f"Historical SLA breach observed in {sla_breached_count}/{resolved_total} resolved matches — prioritize proactive dispatch."
                if sla_breached_count > sla_met_count
                else "Past resolution pattern provides an actionable advisory baseline."
            )
        )

        if contains_sensitive:
            reviewer_guidance = (
                "Sensitive precedent(s) present: maintain strict identity hiding and mandatory human officer review. "
                "Use historical HUMAN_OFFICER resolution notes strictly as non-binding context."
            )
        else:
            loc_note = f" in {query_taluka}" if query_taluka else ""
            reviewer_guidance = (
                f"Review the {len(precedents)} historical precedents{loc_note} to validate department routing and field steps. "
                "Retrieved cases are supporting evidence only — verify current site conditions before closure."
            )

        return {
            "total_retrieved": len(precedents),
            "history_corpus_size": history_total,
            "embedding_model": MODEL_NAME,
            "embedding_dimensions": EMBEDDING_DIM,
            "avg_semantic_similarity": avg_sim,
            "dominant_precedent_category": {
                "category_id": dom_cid,
                "category": dom_cat,
                "count": dom_count,
            },
            "status_breakdown": dict(status_counts),
            "resolution_actor_breakdown": dict(actor_counts),
            "sla_benchmark": {
                "resolved_count": resolved_total,
                "sla_met_count": sla_met_count,
                "sla_breached_count": sla_breached_count,
                "avg_resolution_days": avg_days,
                "min_resolution_days": min(resolved_days) if resolved_days else None,
                "max_resolution_days": max(resolved_days) if resolved_days else None,
                "target_sla_days": target_sla,
            },
            "feedback_breakdown": dict(feedback_counts),
            "common_resolution_actions": common_actions,
            "synthesized_context": " ".join(context_parts),
            "agent_evidence_rationale": agent_rationale,
            "reviewer_guidance": reviewer_guidance,
            "contains_sensitive_precedents": contains_sensitive,
            "non_decision_disclaimer": (
                "Retrieved cases are supporting evidence only, not the final decision. "
                "Final routing and closure remain governed by Category Master Policy Gates and authorised human review."
            ),
        }

    def search_precedents(
        self,
        query_text: str,
        category_id: Optional[str] = None,
        taluka: Optional[str] = None,
        top_k: int = 5,
        exclude_id: Optional[str] = None,
        redact_sensitive: bool = True,
        history_only: bool = True,
    ) -> List[Dict[str, Any]]:
        """Backwards-compatible wrapper returning only the ranked precedent list."""
        return self.search_precedents_with_synthesis(
            query_text=query_text,
            category_id=category_id,
            taluka=taluka,
            top_k=top_k,
            exclude_id=exclude_id,
            redact_sensitive=redact_sensitive,
            history_only=history_only,
        )["precedents"]

    def detect_duplicates(
        self,
        query_text: str,
        category_id: str,
        taluka: str,
        locality: str,
        reference_date: Optional[date] = None,
        window_days: int = 45,
        exclude_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Detect potential duplicate/cluster cases using dense semantic vectors WITHOUT ever merging records."""
        records, doc_vectors, _ = self._snapshot()
        ref_d = reference_date or date.today()
        with self._lock:
            q_vec, _ = self.embed_query(f"{query_text} {taluka} {locality}", taluka=taluka)
        matches: List[Dict[str, Any]] = []

        for rec, d_vec in zip(records, doc_vectors):
            if exclude_id and rec["grievance_id"] == exclude_id:
                continue
            if rec["category_id"] != category_id:
                continue

            same_taluka = rec["broad_location_taluka"].lower() == taluka.lower()
            same_locality = (
                locality != "Unspecified Locality"
                and rec["broad_location_locality"].lower() == locality.lower()
            )
            if not (same_taluka or same_locality):
                continue

            sub_d = _parse_date(rec.get("submission_date", ""))
            days_apart = abs((ref_d - sub_d).days) if sub_d else 999
            is_open = rec["status"] in {"Submitted", "In Progress"}
            if not is_open and days_apart > window_days:
                continue

            dense_sim = max(0.0, self._dense_cosine(q_vec, d_vec))
            combined_score = dense_sim + (0.16 if same_locality else 0.06) + (0.08 if is_open else 0.0)
            if combined_score >= 0.50:
                matches.append(
                    {
                        "grievance_id": rec["grievance_id"],
                        "status": rec["status"],
                        "submission_date": rec["submission_date"],
                        "taluka": rec["broad_location_taluka"],
                        "locality": (
                            "Protected"
                            if (rec.get("identity_hiding") or rec.get("sensitive"))
                            else rec["broad_location_locality"]
                        ),
                        "similarity_score": round(min(0.99, combined_score), 3),
                        "dense_semantic_similarity": round(dense_sim, 3),
                        "same_locality": same_locality,
                        "is_open_case": is_open,
                        "complaint_snippet": (
                            rec.get("pii_redacted_summary", "Protected case")
                            if (rec.get("identity_hiding") or rec.get("sensitive"))
                            else rec["complaint_text"]
                        ),
                    }
                )

        matches.sort(key=lambda m: (-int(m["is_open_case"]), -m["similarity_score"]))
        top_matches = matches[:5]
        return {
            "duplicate_detected": len(top_matches) > 0,
            "cluster_size": len(top_matches),
            "merge_policy": "NEVER_SILENTLY_MERGE — Preserve every grievance_id and link as related cluster.",
            "related_cases": top_matches,
        }
