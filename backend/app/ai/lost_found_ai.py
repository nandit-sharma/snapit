import base64
import json
import logging
import math
import os
import re
from datetime import datetime, timezone
from io import BytesIO
from typing import Any

import requests
from PIL import Image, UnidentifiedImageError

logger = logging.getLogger(__name__)

# Bypass system HTTP proxies (e.g., WARP) for local loopback Ollama calls
_ollama_session = requests.Session()
_ollama_session.trust_env = False

OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
VISION_MODEL = os.getenv("OLLAMA_LOST_FOUND_VISION_MODEL", "qwen3-vl:4b-instruct")
CHAT_MODEL = os.getenv("OLLAMA_LOST_FOUND_CHAT_MODEL", "llama3.1:8b")
EMBED_MODEL = os.getenv("OLLAMA_EMBED_MODEL", "nomic-embed-text")

LOST_FOUND_CATEGORIES = [
    "Electronics",
    "Keys & ID Cards",
    "Bags & Wallets",
    "Bottles & Accessories",
    "Books & Stationery",
    "Clothing & Eyewear",
    "Jewellery & Watches",
    "Sports & Lab Gear",
    "Other",
]

VALID_ITEM_TYPES = {"lost", "found"}

TRACKED_FIELDS = [
    "item_type",
    "item_name",
    "category",
    "color",
    "brand",
    "location",
    "item_date",
    "distinctive_features",
    "contact_number",
    "description",
]

NIL_PHRASES = {
    "nil",
    "none",
    "no",
    "nope",
    "nah",
    "nothing",
    "na",
    "n/a",
    "not sure",
    "dont know",
    "don't know",
    "no idea",
    "not specified",
    "skip",
    "no brand",
    "no color",
    "no features",
    "no photo",
    "no image",
    "no contact",
    "not available",
    "none visible",
}

NOT_SPECIFIED = "Not specified"


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    """Parse a JSON object from model output, tolerating fenced markdown if present."""
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("Model returned empty response")

    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    match = re.search(r"\{[\s\S]*\}", text)
    if match:
        parsed = json.loads(match.group(0))
        if isinstance(parsed, dict):
            return parsed

    raise ValueError(f"Model returned invalid JSON: {text[:300]}")


def _clean_str(val: Any, preserve_not_specified: bool = False) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    low = s.lower()
    if low in {"null", "unknown", "unspecified"}:
        return ""
    if low in NIL_PHRASES:
        return NOT_SPECIFIED if preserve_not_specified else ""
    return s


def _is_nil_user_reply(text: str) -> bool:
    cleaned = re.sub(r"[^\w\s'/]", "", (text or "").strip().lower()).strip()
    if not cleaned:
        return False
    if cleaned in NIL_PHRASES:
        return True
    tokens = cleaned.split()
    if len(tokens) <= 4 and any(t in {"nil", "nothing", "none", "nope", "nah"} for t in tokens):
        return True
    if cleaned.startswith(("no ", "nothing ", "none ", "not sure", "dont have", "don't have")):
        return len(tokens) <= 5
    return False


def _is_filled(val: Any) -> bool:
    return bool(str(val or "").strip())


def _normalize_category(category: str, item_name: str = "", description: str = "") -> str:
    c = _clean_str(category)
    for valid in LOST_FOUND_CATEGORIES:
        if c.lower() == valid.lower():
            return valid

    text = f"{c} {item_name} {description}".lower()
    if any(k in text for k in ["phone", "laptop", "earbud", "airpod", "headphone", "charger", "calculator", "usb", "pendrive", "powerbank", "smartwatch", "tablet", "mouse", "electronics"]):
        return "Electronics"
    if any(k in text for k in ["key", "keychain", "id card", "student id", "card", "badge", "lanyard", "access"]):
        return "Keys & ID Cards"
    if any(k in text for k in ["bag", "backpack", "wallet", "purse", "pouch", "clutch", "tote"]):
        return "Bags & Wallets"
    if any(k in text for k in ["bottle", "flask", "thermos", "umbrella", "lunch", "tiffin", "mug", "cup"]):
        return "Bottles & Accessories"
    if any(k in text for k in ["book", "notebook", "pen", "pencil", "folder", "file", "stationery", "diary"]):
        return "Books & Stationery"
    if any(k in text for k in ["jacket", "hoodie", "shirt", "cap", "hat", "scarf", "glass", "spectacle", "sunglass", "shoe"]):
        return "Clothing & Eyewear"
    if any(k in text for k in ["watch", "ring", "chain", "bracelet", "earring", "jewel"]):
        return "Jewellery & Watches"
    if any(k in text for k in ["lab", "coat", "goggle", "racket", "ball", "helmet", "sport"]):
        return "Sports & Lab Gear"
    return "Other"


def analyze_lost_found_image(image_data: bytes, hint_type: str | None = None) -> dict[str, Any]:
    """Use local Qwen3-VL vision model to extract visual details of a lost or found item."""
    if not image_data:
        raise ValueError("Uploaded image is empty")

    try:
        image = Image.open(BytesIO(image_data)).convert("RGB")
    except UnidentifiedImageError as exc:
        raise ValueError("Uploaded file is not a valid image") from exc

    image.thumbnail((512, 512))
    buffer = BytesIO()
    image.save(buffer, format="JPEG", quality=80)
    image_base64 = base64.b64encode(buffer.getvalue()).decode("utf-8")

    context_hint = f"The user indicates this is a {hint_type} item.\n" if hint_type in VALID_ITEM_TYPES else ""
    categories_str = ", ".join(LOST_FOUND_CATEGORIES)

    prompt = (
        "You are an AI visual analyzer for a university campus Lost & Found system.\n"
        f"{context_hint}"
        "Inspect the uploaded image and extract visual details of the primary personal item shown.\n"
        "Only describe what is visibly present. Do not invent brand names or text that cannot be seen.\n\n"
        "Return ONLY a valid JSON object with these exact keys:\n"
        "{\n"
        '  "item_name": "short clear item name e.g. Blue Insulated Water Bottle",\n'
        f'  "category": "one of: {categories_str}",\n'
        '  "color": "primary and secondary colors visible",\n'
        '  "brand": "visible brand/logo or Not specified",\n'
        '  "distinctive_features": "scratches, stickers, charms, patterns, case, tags, material",\n'
        '  "description": "concise 1-2 sentence visual description",\n'
        '  "confidence": 0.0\n'
        "}\n"
    )

    logger.info("Running Qwen3-VL lost/found image analysis (model=%s, size=%s)", VISION_MODEL, image.size)
    response = _ollama_session.post(
        f"{OLLAMA_BASE_URL}/api/generate",
        json={
            "model": VISION_MODEL,
            "prompt": prompt,
            "images": [image_base64],
            "stream": False,
            "format": "json",
            "think": False,
            "options": {
                "num_predict": 1024,
                "num_ctx": 4096,
                "temperature": 0,
            },
        },
        timeout=(10.0, 240.0),
    )
    response.raise_for_status()
    data = response.json()
    raw = data.get("response", "")
    parsed = _extract_json_object(raw)

    item_name = _clean_str(parsed.get("item_name")) or "Personal Item"
    description = _clean_str(parsed.get("description"))
    category = _normalize_category(parsed.get("category", ""), item_name, description)
    color = _clean_str(parsed.get("color"))
    brand = _clean_str(parsed.get("brand"), preserve_not_specified=True)
    distinctive = _clean_str(parsed.get("distinctive_features"), preserve_not_specified=True)

    try:
        confidence = float(parsed.get("confidence", 0.75))
        confidence = max(0.0, min(1.0, confidence))
    except (TypeError, ValueError):
        confidence = 0.75

    return {
        "item_name": item_name,
        "category": category,
        "color": color,
        "brand": brand,
        "distinctive_features": distinctive,
        "description": description or f"{color} {item_name}".strip(),
        "confidence": round(confidence, 2),
    }


def _merge_extracted_data(
    existing: dict[str, Any] | None,
    incoming: dict[str, Any] | None,
    vision: dict[str, Any] | None = None,
) -> dict[str, Any]:
    merged: dict[str, Any] = dict(existing or {})

    if vision:
        for key in ["item_name", "category", "color", "brand", "distinctive_features", "description"]:
            val = _clean_str(vision.get(key), preserve_not_specified=(key in {"brand", "distinctive_features"}))
            if val and not _is_filled(merged.get(key)):
                merged[key] = val
        merged["visual_analysis"] = vision

    if incoming:
        for key in TRACKED_FIELDS:
            val = _clean_str(incoming.get(key), preserve_not_specified=True)
            if not val:
                continue
            if key == "item_type":
                low = val.lower()
                if low in VALID_ITEM_TYPES:
                    merged[key] = low
            else:
                # Never overwrite a specific non-empty value with "Not specified" unless it was empty
                if val == NOT_SPECIFIED and _is_filled(merged.get(key)) and merged.get(key) != NOT_SPECIFIED:
                    continue
                merged[key] = val

    if merged.get("category") or merged.get("item_name"):
        merged["category"] = _normalize_category(
            merged.get("category", ""),
            merged.get("item_name", ""),
            merged.get("description", ""),
        )

    return merged


def _compute_missing_fields(draft: dict[str, Any], has_image: bool) -> list[str]:
    missing: list[str] = []
    if draft.get("item_type") not in VALID_ITEM_TYPES:
        missing.append("item_type")
    if not _is_filled(draft.get("item_name")):
        missing.append("item_name")
    if not _is_filled(draft.get("color")):
        missing.append("color")
    if not _is_filled(draft.get("brand")):
        missing.append("brand")
    if not _is_filled(draft.get("location")):
        missing.append("location")
    if not _is_filled(draft.get("item_date")):
        missing.append("item_date")
    if not _is_filled(draft.get("distinctive_features")):
        missing.append("distinctive_features")
    if not _is_filled(draft.get("contact_number")):
        missing.append("contact_number")
    if draft.get("item_type") == "found" and not has_image and not draft.get("image_declined"):
        missing.append("image")
    return missing


def _infer_asked_fields_from_reply(reply: str, missing_after: list[str]) -> list[str]:
    low = (reply or "").lower()
    inferred: list[str] = []
    checks = [
        ("item_type", ["lost or found", "lost it or found", "lose or find"]),
        ("item_name", ["what item", "what did you", "item name", "kind of item"]),
        ("color", ["color", "colour"]),
        ("brand", ["brand", "make", "manufacturer", "logo"]),
        ("location", ["where", "location", "place", "building", "block"]),
        ("item_date", ["when", "date", "what day", "time"]),
        ("distinctive_features", ["distinctive", "feature", "sticker", "scratch", "mark", "unique", "identifying"]),
        ("contact_number", ["contact", "phone", "mobile", "whatsapp", "number", "reach you"]),
        ("image", ["photo", "picture", "image", "upload", "attach"]),
    ]
    for field, keywords in checks:
        if any(k in low for k in keywords) and field in missing_after:
            inferred.append(field)
    if not inferred and missing_after:
        inferred.append(missing_after[0])
    return inferred


def run_lost_found_chat_turn(
    history: list[dict[str, Any]],
    current_draft: dict[str, Any] | None,
    user_message: str,
    vision_extraction: dict[str, Any] | None = None,
    has_image: bool = False,
) -> dict[str, Any]:
    """
    Use local Llama 3.1 to manage the Lost & Found reporting conversation
    and extract structured item metadata.
    Never re-asks fields answered with nil/no/nothing, and collects contact_number.
    """
    draft_before = _merge_extracted_data(current_draft, None, vision_extraction)
    today_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    categories_str = ", ".join(LOST_FOUND_CATEGORIES)

    # Extract phone number directly if user wrote one in their message
    phone_match = re.search(r"(?:\+?\d[\d\s\-]{7,14}\d)", user_message or "")
    if phone_match and not _is_filled(draft_before.get("contact_number")):
        draft_before["contact_number"] = re.sub(r"\s+", "", phone_match.group(0))

    # If user replied with "nil" / "no" / "nothing" / "none" to previously asked fields,
    # immediately fill those fields as "Not specified" (or image_declined) so we NEVER loop!
    last_asked = list(draft_before.get("last_asked_fields") or [])
    if _is_nil_user_reply(user_message) and last_asked:
        for f in last_asked:
            if f == "image":
                draft_before["image_declined"] = True
            elif f in TRACKED_FIELDS and not _is_filled(draft_before.get(f)):
                draft_before[f] = NOT_SPECIFIED

    missing_before_llm = _compute_missing_fields(draft_before, has_image=has_image)

    recent_history = history[-8:] if history else []
    history_lines = []
    for m in recent_history:
        role = m.get("sender", "user")
        txt = _clean_str(m.get("message"))
        if txt:
            history_lines.append(f"{role.upper()}: {txt}")
    history_block = "\n".join(history_lines) if history_lines else "(new conversation)"

    vision_block = json.dumps(vision_extraction, ensure_ascii=False) if vision_extraction else "None"
    draft_block = json.dumps(
        {k: draft_before.get(k, "") for k in TRACKED_FIELDS},
        ensure_ascii=False,
    )

    system_prompt = (
        "You are SnapIT's friendly, concise Campus Lost & Found AI Assistant.\n"
        f"Today's date is {today_iso}.\n"
        "Your job:\n"
        "1. Identify whether the user is reporting a LOST item or a FOUND item (`item_type`: 'lost' or 'found').\n"
        "2. Extract and update structured item fields from the user's message and any uploaded photo analysis.\n"
        "3. Collect missing key details concisely (ask ONLY 1-2 uncollected fields per turn): "
        "item_name, color, brand, location on campus, date/time (convert 'today'/'yesterday' to YYYY-MM-DD), distinctive_features, and contact_number (phone/WhatsApp number for ownership coordination).\n"
        "4. CRITICAL RULE FOR 'NIL' / 'NO' / 'NOTHING':\n"
        "   - If the user answers 'nil', 'no', 'nothing', 'none', 'N/A', or 'not sure' to any field (such as brand, color, distinctive_features, or contact_number), set that field to 'Not specified' and NEVER ask about that field again.\n"
        "   - Never re-ask any field that already has a value (including 'Not specified') in the Current collected draft.\n"
        "5. IMAGE POLICY:\n"
        "   - If `item_type` is 'found' and `has_image` is false, politely ask for a clear photo (unless already declined).\n"
        "   - If `item_type` is 'lost' and `has_image` is false, mention once that a reference photo is optional.\n"
        "6. Set `ready_to_submit` to true once `item_type`, `item_name`, `location`, and `contact_number` (or user declined) are filled, or when no important missing fields remain.\n\n"
        "Respond ONLY with a valid JSON object matching this schema:\n"
        "{\n"
        '  "assistant_reply": "friendly concise reply asking only uncollected fields",\n'
        '  "asked_fields": ["list of field names asked in assistant_reply, or empty list"],\n'
        '  "extracted": {\n'
        '    "item_type": "lost or found or empty string",\n'
        '    "item_name": "string",\n'
        f'    "category": "one of: {categories_str}",\n'
        '    "color": "string or Not specified",\n'
        '    "brand": "string or Not specified",\n'
        '    "location": "campus building/area",\n'
        '    "item_date": "YYYY-MM-DD or descriptive date",\n'
        '    "distinctive_features": "string or Not specified",\n'
        '    "contact_number": "phone number or Not specified",\n'
        '    "description": "clean 1-2 sentence summary of the item"\n'
        "  },\n"
        '  "ready_to_submit": false\n'
        "}\n"
    )

    user_prompt = (
        f"Conversation so far:\n{history_block}\n\n"
        f"Current collected draft (already collected fields must NOT be asked again):\n{draft_block}\n\n"
        f"Remaining missing fields: {json.dumps(missing_before_llm)}\n"
        f"Image attached in this chat: {has_image}\n"
        f"Latest photo visual analysis (Qwen3-VL): {vision_block}\n\n"
        f"Latest user message: {user_message or '(User uploaded an image)'}\n"
    )

    parsed: dict[str, Any] = {}
    try:
        logger.info("Running Llama 3.1 Lost & Found chat turn (model=%s)", CHAT_MODEL)
        resp = _ollama_session.post(
            f"{OLLAMA_BASE_URL}/api/chat",
            json={
                "model": CHAT_MODEL,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "stream": False,
                "format": "json",
                "options": {
                    "temperature": 0.2,
                    "num_ctx": 4096,
                    "num_predict": 800,
                },
            },
            timeout=(10.0, 120.0),
        )
        resp.raise_for_status()
        data = resp.json()
        raw_content = data.get("message", {}).get("content", "")
        parsed = _extract_json_object(raw_content)
    except Exception:
        logger.exception("Llama 3.1 chat turn failed; using deterministic fallback")

    extracted_incoming = parsed.get("extracted") if isinstance(parsed.get("extracted"), dict) else {}

    lower_msg = (user_message or "").lower()
    if not _clean_str(extracted_incoming.get("item_type")) and not draft_before.get("item_type"):
        if re.search(r"\b(found|picked up|turned in|someone left|lying near)\b", lower_msg):
            extracted_incoming["item_type"] = "found"
        elif re.search(r"\b(lost|misplaced|missing|can't find|cannot find|left my|dropped my)\b", lower_msg):
            extracted_incoming["item_type"] = "lost"

    merged_draft = _merge_extracted_data(draft_before, extracted_incoming, vision_extraction)
    if not _clean_str(merged_draft.get("description")) and _clean_str(merged_draft.get("item_name")):
        parts = [
            merged_draft.get("color", ""),
            merged_draft.get("brand", ""),
            merged_draft.get("item_name", ""),
        ]
        base_desc = " ".join(p for p in parts if p and p != NOT_SPECIFIED).strip()
        if merged_draft.get("distinctive_features") and merged_draft.get("distinctive_features") != NOT_SPECIFIED:
            base_desc += f" ({merged_draft['distinctive_features']})"
        if merged_draft.get("location"):
            base_desc += f" near {merged_draft['location']}"
        merged_draft["description"] = base_desc

    missing = _compute_missing_fields(merged_draft, has_image=has_image)

    has_core = (
        merged_draft.get("item_type") in VALID_ITEM_TYPES
        and _is_filled(merged_draft.get("item_name"))
        and _is_filled(merged_draft.get("location"))
    )
    ready_to_submit = bool(has_core and (len(missing) == 0 or (_is_filled(merged_draft.get("contact_number")) and len(missing) <= 2)))

    assistant_reply = _clean_str(parsed.get("assistant_reply"))

    # Guard against LLM looping on an already-filled field: if LLM asks for something no longer missing,
    # replace with a crisp prompt for the actual next missing field (or ready summary).
    asked_from_llm = parsed.get("asked_fields") if isinstance(parsed.get("asked_fields"), list) else []
    asked_clean = [str(f).strip() for f in asked_from_llm if str(f).strip() in missing]

    if not assistant_reply or (missing and not asked_clean and asked_from_llm):
        if not merged_draft.get("item_type"):
            assistant_reply = (
                "I can help you report that! Could you let me know if you **lost** this item or **found** it?"
            )
            asked_clean = ["item_type"]
        elif merged_draft.get("item_type") == "found" and not has_image and not merged_draft.get("image_declined"):
            assistant_reply = (
                f"Got it — a found {merged_draft.get('item_name') or 'item'}. "
                "Please upload a photo using the camera or gallery button, and share your contact number so the owner can coordinate pickup."
            )
            asked_clean = ["image", "contact_number"] if "contact_number" in missing else ["image"]
        elif missing:
            next_fields = missing[:2]
            labels = {
                "item_name": "item name",
                "color": "color",
                "brand": "brand (or say 'nil' if none)",
                "location": "campus location",
                "item_date": "date you lost/found it",
                "distinctive_features": "any distinctive features (or say 'nil')",
                "contact_number": "your contact phone number",
                "image": "a photo of the item",
            }
            readable = [labels.get(m, m.replace("_", " ")) for m in next_fields]
            assistant_reply = f"Thanks! Could you share {' and '.join(readable)}?"
            asked_clean = next_fields
        else:
            assistant_reply = (
                "All details are collected! Tap 'Review & Submit' below to verify or edit before submitting."
            )
            asked_clean = []

    if not asked_clean and missing:
        asked_clean = _infer_asked_fields_from_reply(assistant_reply, missing)

    merged_draft["last_asked_fields"] = asked_clean
    merged_draft["missing_fields"] = missing
    merged_draft["ready_to_submit"] = ready_to_submit
    merged_draft["has_image"] = has_image

    return {
        "assistant_reply": assistant_reply,
        "intent": merged_draft.get("item_type") or "unknown",
        "extracted_data": merged_draft,
        "missing_fields": missing,
        "ready_to_submit": ready_to_submit,
    }


def build_item_embedding_text(item: dict[str, Any]) -> str:
    """Create a rich normalized text representation for nomic-embed-text."""
    fields = [
        ("Item", item.get("item_name")),
        ("Category", item.get("category")),
        ("Color", item.get("color")),
        ("Brand", item.get("brand")),
        ("Features", item.get("distinctive_features")),
        ("Description", item.get("description")),
        ("Location", item.get("location")),
    ]
    lines = [
        f"{label}: {str(val).strip()}"
        for label, val in fields
        if _clean_str(val) and str(val).strip() != NOT_SPECIFIED
    ]
    return " | ".join(lines) if lines else "Campus personal item"


def generate_embedding(text: str) -> list[float]:
    """Generate a 768-dimension embedding via local Ollama nomic-embed-text."""
    clean = (text or "").strip() or "Campus personal item"
    try:
        resp = _ollama_session.post(
            f"{OLLAMA_BASE_URL}/api/embed",
            json={"model": EMBED_MODEL, "input": clean},
            timeout=(5.0, 60.0),
        )
        if resp.status_code == 404:
            raise FileNotFoundError("/api/embed not available")
        resp.raise_for_status()
        data = resp.json()
        embeddings = data.get("embeddings")
        if isinstance(embeddings, list) and embeddings and isinstance(embeddings[0], list):
            return [float(x) for x in embeddings[0]]
    except FileNotFoundError:
        pass

    resp = _ollama_session.post(
        f"{OLLAMA_BASE_URL}/api/embeddings",
        json={"model": EMBED_MODEL, "prompt": clean},
        timeout=(5.0, 60.0),
    )
    resp.raise_for_status()
    data = resp.json()
    emb = data.get("embedding")
    if not isinstance(emb, list) or not emb:
        raise ValueError("Ollama embedding response missing vector")
    return [float(x) for x in emb]


def parse_pgvector(raw_vec: Any) -> list[float] | None:
    if isinstance(raw_vec, list):
        return [float(x) for x in raw_vec]
    if isinstance(raw_vec, str):
        s = raw_vec.strip()
        if s.startswith("[") and s.endswith("]"):
            try:
                return [float(x) for x in s[1:-1].split(",") if x.strip()]
            except ValueError:
                return None
    return None


def cosine_similarity(vec_a: list[float] | None, vec_b: list[float] | None) -> float:
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return max(0.0, min(1.0, dot / (norm_a * norm_b)))


def _token_overlap(a: str, b: str) -> float:
    ta = set(re.findall(r"[a-z0-9]+", (a or "").lower()))
    tb = set(re.findall(r"[a-z0-9]+", (b or "").lower()))
    stop = {"the", "a", "an", "near", "in", "at", "on", "of", "my", "with", "and", "not", "specified"}
    ta -= stop
    tb -= stop
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / max(len(ta), len(tb))


def compute_hybrid_match_score(
    lost_item: dict[str, Any],
    found_item: dict[str, Any],
    vector_similarity: float | None = None,
) -> tuple[float, str]:
    """
    Combine pgvector semantic similarity (nomic-embed-text) with structured signals.
    """
    if vector_similarity is None:
        vec_a = parse_pgvector(lost_item.get("embedding"))
        vec_b = parse_pgvector(found_item.get("embedding"))
        vector_similarity = cosine_similarity(vec_a, vec_b)

    reasons: list[str] = []
    if vector_similarity >= 0.45:
        reasons.append(f"{round(vector_similarity * 100)}% semantic match")

    cat_a = _clean_str(lost_item.get("category")).lower()
    cat_b = _clean_str(found_item.get("category")).lower()
    cat_score = 1.0 if cat_a and cat_b and cat_a == cat_b else 0.0
    if cat_score == 1.0:
        reasons.append(f"Same category ({found_item.get('category')})")

    color_a = _clean_str(lost_item.get("color")).lower()
    color_b = _clean_str(found_item.get("color")).lower()
    color_overlap = _token_overlap(color_a, color_b)
    if color_overlap > 0:
        reasons.append(f"Matching color ({found_item.get('color')})")

    brand_a = _clean_str(lost_item.get("brand")).lower()
    brand_b = _clean_str(found_item.get("brand")).lower()
    brand_score = 0.0
    if brand_a and brand_b:
        if brand_a == brand_b or brand_a in brand_b or brand_b in brand_a:
            brand_score = 1.0
            reasons.append(f"Matching brand ({found_item.get('brand')})")

    loc_a = _clean_str(lost_item.get("location"))
    loc_b = _clean_str(found_item.get("location"))
    loc_overlap = _token_overlap(loc_a, loc_b)
    if loc_overlap > 0:
        reasons.append(f"Similar location ({found_item.get('location')})")

    name_overlap = _token_overlap(
        f"{lost_item.get('item_name', '')} {lost_item.get('distinctive_features', '')}",
        f"{found_item.get('item_name', '')} {found_item.get('distinctive_features', '')}",
    )
    if name_overlap >= 0.35:
        reasons.append("Similar item name/features")

    date_score = 0.0
    try:
        da = datetime.fromisoformat(str(lost_item.get("item_date")).replace("Z", "+00:00"))
        db = datetime.fromisoformat(str(found_item.get("item_date")).replace("Z", "+00:00"))
        diff_days = (db - da).total_seconds() / 86400.0
        if -1.0 <= diff_days <= 14.0:
            date_score = 1.0
            reasons.append("Close timeframe")
    except Exception:
        pass

    score = (
        0.55 * vector_similarity
        + 0.14 * cat_score
        + 0.12 * min(1.0, color_overlap * 1.5)
        + 0.08 * min(1.0, loc_overlap * 1.5)
        + 0.06 * min(1.0, name_overlap * 1.4)
        + 0.03 * brand_score
        + 0.02 * date_score
    )

    if cat_a and cat_b and cat_a != cat_b and "other" not in {cat_a, cat_b}:
        score *= 0.82

    score = round(max(0.0, min(0.99, score)), 4)
    reason_text = " • ".join(reasons) if reasons else f"{round(vector_similarity * 100)}% description similarity"
    return score, reason_text
