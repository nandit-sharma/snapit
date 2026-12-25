"""
Semantic, multi-turn English conversational complaint registration agent for SnapIT.

Uses:
- Local Ollama `llama3.1:8b` for semantic understanding, intent recognition,
  entity extraction, context merging, corrections, and generating natural
  one-at-a-time English follow-up questions.
- Existing Qwen3-VL vision analysis (`app.ai.vision.analyze_image`) when a
  photograph is provided, merged with voice-derived details.
- Existing Supabase `departments`, `locations`, and optional `campus_blocks`
  tables for strict grounding and anti-hallucination validation.
- Existing `app.agent.agent.process_complaint` for department routing and
  safety/priority validation.
"""

from __future__ import annotations

import json
import logging
import os
import re
from typing import Any

import requests

from app.agent.agent import VALID_SEVERITIES, process_complaint
from app.database.database import supabase

logger = logging.getLogger(__name__)

# Bypass system HTTP proxies (e.g., WARP) for local loopback Ollama calls.
_ollama_session = requests.Session()
_ollama_session.trust_env = False

OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
COMPLAINT_CHAT_MODEL = os.getenv("OLLAMA_COMPLAINT_CHAT_MODEL", "llama3.1:8b")

VALID_INTENTS = {
    "report_complaint",
    "provide_info",
    "correct_info",
    "confirm_submit",
    "decline_submit",
    "attach_photo",
    "skip_photo",
    "cancel",
    "restart",
    "unclear",
}

SEVERITY_RANK = {
    "low": 1,
    "medium": 2,
    "high": 3,
    "critical": 4,
}

# English keyword fallback used strictly when Llama 3.1 fails to respond or misses an obvious department.
VOICE_DEPARTMENT_KEYWORDS: list[tuple[str, tuple[str, ...]]] = [
    (
        "Electrical Maintenance",
        (
            "electrical", "electric", "fan", "light", "lights",
            "bulb", "tube", "tubelight", "wiring", "wire", "socket",
            "switch", "power", "ac", "air conditioner", "cooler",
            "short circuit", "spark", "sparking", "shock", "inverter", "fuse",
        ),
    ),
    (
        "Plumbing",
        (
            "plumbing", "plumber", "tap", "pipe", "leak",
            "leakage", "leaking", "water", "flush", "sink",
            "basin", "drain", "sewage", "geyser", "washroom", "toilet",
            "bathroom",
        ),
    ),
    (
        "Cleaning & Sanitation",
        (
            "garbage", "waste", "trash", "dirty",
            "clean", "cleaning", "smell", "dustbin", "litter",
            "sweep", "mop", "sanitation", "mosquito", "pest", "cockroach",
        ),
    ),
    (
        "Furniture Maintenance",
        (
            "furniture", "chair", "desk", "table", "bed",
            "cupboard", "wardrobe", "door", "window", "bench", "lock", "latch",
            "hinge", "shelf", "drawer",
        ),
    ),
    (
        "IT & Networking",
        (
            "wifi", "wi-fi", "internet", "net", "network", "lan", "ethernet",
            "router", "computer", "pc", "laptop", "projector", "screen",
            "printer", "keyboard", "mouse", "modem",
        ),
    ),
    (
        "Civil Maintenance",
        (
            "wall", "ceiling", "floor",
            "crack", "paint", "plaster", "tile", "tiles", "roof",
            "seepage", "damp", "glass", "railing", "stair", "stairs",
            "brick", "pothole", "road",
        ),
    ),
]

VOICE_CRITICAL_KEYWORDS = (
    "fire", "smoke", "electric shock", "gas leak", "short circuit", "collapse",
    "falling ceiling", "structural damage",
)

VOICE_HIGH_KEYWORDS = (
    "sparking", "exposed wire", "flooding", "major leak", "burst pipe",
    "hanging fan", "broken glass", "deep crack", "large crack", "no water",
    "no power", "no electricity", "urgent", "emergency", "danger", "hazard",
)

VOICE_LOW_KEYWORDS = (
    "minor", "small scratch", "peeling paint", "dusty", "dim light",
    "slow wifi", "slow internet",
)

YES_PATTERNS = re.compile(
    r"^(yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|submit|submit it|go ahead|"
    r"please submit|send it|do it|yes please|yes submit|sounds good|looks good|"
    r"please go ahead|go for it|absolutely|definitely)[\s.!?,]*$",
    re.IGNORECASE,
)

NO_PATTERNS = re.compile(
    r"^(no|nope|nah|wait|not yet|don't submit|do not submit|hold on|stop|"
    r"change|edit|correct|wrong|no thanks)[\s.!?,]*$",
    re.IGNORECASE,
)

SKIP_PHOTO_PATTERNS = re.compile(
    r"\b(no photo|without photo|without a photo|without it|no image|no picture|"
    r"skip photo|skip|continue without|submit without|don'?t have (a )?photo|"
    r"no need|not now|proceed without)\b|^(no|nope|nah|none|no thanks|don'?t want to)[\s.!?,]*$",
    re.IGNORECASE,
)

ATTACH_PHOTO_PATTERNS = re.compile(
    r"\b(attach|upload|add|take|capture|snap|click|share|send|include)\s*(a\s*)?(photo|picture|image|pic)\b|"
    r"\b(use camera|open camera|from gallery|choose gallery)\b|"
    r"^(yes|yeah|yep|yup|sure|ok|okay|yes please|photo|camera|gallery)[\s.!?,]*$",
    re.IGNORECASE,
)

CANCEL_PATTERNS = re.compile(
    r"\b(cancel|abort|never\s*mind|stop\s+complaint|exit|drop\s+it)\b",
    re.IGNORECASE,
)

RESTART_PATTERNS = re.compile(
    r"\b(restart|start\s+over|start\s+again|reset|new\s+complaint)\b",
    re.IGNORECASE,
)

SKIP_PATTERNS = re.compile(
    r"^(skip|none|no|na|n/a|dont know|don't know|not sure|no idea|unknown|"
    r"corridor|outside|outdoor|open area)[\s.!?,]*$",
    re.IGNORECASE,
)

CORRECTION_MARKERS = re.compile(
    r"\b(actually|sorry|i meant|make it|change|instead|correction|not\s+room|not\s+block|"
    r"wrong|no\s+it'?s)\b",
    re.IGNORECASE,
)


def _matches_keyword(text: str, keyword: str) -> bool:
    if keyword.isascii() and " " not in keyword and "-" not in keyword and len(keyword) <= 4:
        return re.search(rf"\b{re.escape(keyword)}\b", text) is not None
    return keyword in text


def _clean_str(val: Any) -> str:
    if val is None:
        return ""
    s = " ".join(str(val).strip().split())
    if s.lower() in {"null", "none", "n/a", "na", "unknown", "unspecified", "not specified"}:
        return ""
    return s


def _normalize_compare(val: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (val or "").lower()).strip()


def _extract_json_object(raw_text: str) -> dict[str, Any]:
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


def _sanitize_for_speech(text: str) -> str:
    """Strip markdown tokens so expo-speech reads responses naturally."""
    cleaned = (text or "").strip()
    cleaned = re.sub(r"[*_`#]+", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def _format_location_phrase(block: str, floor: str, room_number: str) -> str:
    parts: list[str] = []
    if block:
        parts.append(block)
    if floor:
        floor_clean = floor
        if not re.search(r"\bfloor\b", floor_clean, re.IGNORECASE):
            floor_clean = f"{floor_clean} floor"
        parts.append(floor_clean)
    if room_number:
        room_clean = room_number
        if not re.search(r"\broom\b|\blab\b|\bhall\b|\bwashroom\b|\bcorridor\b", room_clean, re.IGNORECASE):
            room_clean = f"Room {room_clean}"
        parts.append(room_clean)
    return ", ".join(parts)


def empty_draft(language: str = "en") -> dict[str, Any]:
    return {
        "issue_type": "",
        "description": "",
        "department": "",
        "department_id": "",
        "severity": "medium",
        "block": "",
        "floor": "",
        "room_number": "",
        "location_id": None,
        "location_verified": False,
        "location_validation_status": "",
        "location_note": "",
        "source": "voice",
        "language": "en",
        "confidence": 0.0,
    }


def _default_state(language: str = "en") -> dict[str, Any]:
    return {
        "draft": empty_draft("en"),
        "history": [],
        "asked_fields": [],
        "declined_fields": [],
        "awaiting_confirmation": False,
        "awaiting_photo_choice": False,
        "photo_status": "pending",  # pending | asked | attached | skipped
        "last_asked_field": None,
        "vision_analysis": None,
        "image_url": "",
        "language": "en",
    }


def normalize_state(raw_state: dict[str, Any] | None, language: str = "en") -> dict[str, Any]:
    base = _default_state("en")
    if not isinstance(raw_state, dict):
        return base

    incoming_draft = raw_state.get("draft")
    if isinstance(incoming_draft, dict):
        for key in base["draft"]:
            if key in incoming_draft and incoming_draft[key] is not None:
                base["draft"][key] = incoming_draft[key]
        base["draft"]["language"] = "en"

    if isinstance(raw_state.get("history"), list):
        base["history"] = [
            {
                "sender": str(m.get("sender", "user")),
                "message": str(m.get("message", "")).strip(),
            }
            for m in raw_state["history"][-20:]
            if isinstance(m, dict) and str(m.get("message", "")).strip()
        ]

    if isinstance(raw_state.get("asked_fields"), list):
        base["asked_fields"] = [str(f).strip() for f in raw_state["asked_fields"] if str(f).strip()]
    if isinstance(raw_state.get("declined_fields"), list):
        base["declined_fields"] = [str(f).strip() for f in raw_state["declined_fields"] if str(f).strip()]

    base["awaiting_confirmation"] = bool(raw_state.get("awaiting_confirmation", False))
    base["awaiting_photo_choice"] = bool(raw_state.get("awaiting_photo_choice", False))

    photo_status = str(raw_state.get("photo_status") or "pending").strip().lower()
    if photo_status in {"pending", "asked", "attached", "skipped"}:
        base["photo_status"] = photo_status

    last_asked = raw_state.get("last_asked_field")
    base["last_asked_field"] = str(last_asked).strip() if last_asked else None

    if isinstance(raw_state.get("vision_analysis"), dict):
        base["vision_analysis"] = raw_state["vision_analysis"]
    if raw_state.get("image_url"):
        base["image_url"] = str(raw_state["image_url"]).strip()
        base["photo_status"] = "attached"
        base["awaiting_photo_choice"] = False

    base["language"] = "en"
    return base


# ---------------------------------------------------------------------------
# Live Database Catalog Loading & Grounded Validation
# ---------------------------------------------------------------------------

def load_campus_catalog() -> dict[str, Any]:
    """Load real departments, locations, and optional campus_blocks from Supabase."""
    departments: list[dict[str, Any]] = []
    locations: list[dict[str, Any]] = []
    blocks: list[dict[str, Any]] = []

    try:
        dept_res = supabase.table("departments").select("id, name").execute()
        departments = [
            {"id": str(d["id"]), "name": str(d["name"]).strip()}
            for d in (dept_res.data or [])
            if d.get("id") and d.get("name")
        ]
    except Exception:
        logger.exception("Failed loading departments catalog from Supabase")

    try:
        loc_res = supabase.table("locations").select("*").execute()
        locations = [row for row in (loc_res.data or []) if isinstance(row, dict)]
    except Exception:
        logger.warning("Failed loading locations catalog from Supabase")

    try:
        blk_res = supabase.table("campus_blocks").select("id, name, code").execute()
        blocks = [row for row in (blk_res.data or []) if isinstance(row, dict)]
    except Exception:
        blocks = []

    return {
        "departments": departments,
        "locations": locations,
        "blocks": blocks,
    }


def resolve_valid_department(
    candidate: str | None,
    issue_text: str,
    description_text: str,
    departments: list[dict[str, Any]],
) -> tuple[str, str]:
    """Return a strictly DB-validated (department_id, department_name) pair."""
    by_lower = {d["name"].lower(): d for d in departments}

    cleaned = _clean_str(candidate)
    if cleaned and cleaned.lower() in by_lower:
        hit = by_lower[cleaned.lower()]
        return hit["id"], hit["name"]

    if cleaned:
        norm_cand = _normalize_compare(cleaned)
        matches = [
            d for d in departments
            if norm_cand and (norm_cand in _normalize_compare(d["name"]) or _normalize_compare(d["name"]) in norm_cand)
        ]
        if len(matches) == 1:
            return matches[0]["id"], matches[0]["name"]

    combined = f"{issue_text} {description_text}".lower()
    best_dept = None
    best_hits = 0
    for dept_name, keywords in VOICE_DEPARTMENT_KEYWORDS:
        hits = sum(1 for kw in keywords if _matches_keyword(combined, kw))
        if hits > best_hits:
            best_hits = hits
            best_dept = dept_name

    if best_dept and best_dept.lower() in by_lower:
        hit = by_lower[best_dept.lower()]
        return hit["id"], hit["name"]

    if "general maintenance" in by_lower:
        hit = by_lower["general maintenance"]
        return hit["id"], hit["name"]

    if departments:
        return departments[0]["id"], departments[0]["name"]

    return "", "General Maintenance"


def validate_location_against_db(
    block: str,
    floor: str,
    room_number: str,
    locations: list[dict[str, Any]],
    blocks: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Validate extracted block/floor/room against live DB location records.
    Never hallucinates or fabricates a location_id or missing field.
    """
    b_norm = _normalize_compare(block)
    f_norm = _normalize_compare(floor)
    r_norm = _normalize_compare(room_number)

    room_digits = re.sub(r"\D+", "", room_number or "")
    floor_digits = re.sub(r"\D+", "", floor or "")

    if not locations and not blocks:
        if not block and not floor and not room_number:
            return {
                "status": "missing",
                "verified": False,
                "location_id": None,
                "canonical_block": "",
                "canonical_floor": "",
                "canonical_room": "",
                "note": "No campus location records exist yet.",
                "valid_options": [],
            }
        return {
            "status": "unverified_catalog_empty",
            "verified": False,
            "location_id": None,
            "canonical_block": block,
            "canonical_floor": floor,
            "canonical_room": room_number,
            "note": "Location saved from your description (campus location directory is not populated yet).",
            "valid_options": [],
        }

    def _row_building(row: dict[str, Any]) -> str:
        return str(row.get("building") or row.get("block") or row.get("name") or "").strip()

    def _row_floor(row: dict[str, Any]) -> str:
        return str(row.get("floor") or "").strip()

    def _row_room(row: dict[str, Any]) -> str:
        return str(row.get("room") or row.get("room_number") or "").strip()

    known_buildings: list[str] = []
    seen_b: set[str] = set()
    for blk in blocks:
        name = str(blk.get("name") or "").strip()
        if name and name.lower() not in seen_b:
            seen_b.add(name.lower())
            known_buildings.append(name)
    for row in locations:
        name = _row_building(row)
        if name and name.lower() not in seen_b:
            seen_b.add(name.lower())
            known_buildings.append(name)

    if not block and not floor and not room_number:
        return {
            "status": "missing",
            "verified": False,
            "location_id": None,
            "canonical_block": "",
            "canonical_floor": "",
            "canonical_room": "",
            "note": "",
            "valid_options": known_buildings[:10],
        }

    block_candidates: list[dict[str, Any]] = []
    block_matched_name = ""
    if b_norm:
        for row in locations:
            rb = _row_building(row)
            rb_norm = _normalize_compare(rb)
            if rb_norm and (b_norm == rb_norm or b_norm in rb_norm or rb_norm in b_norm):
                block_candidates.append(row)
                if not block_matched_name:
                    block_matched_name = rb

        if not block_matched_name:
            for blk in blocks:
                bn = str(blk.get("name") or "").strip()
                bc = str(blk.get("code") or "").strip()
                if (bn and (b_norm == _normalize_compare(bn) or b_norm in _normalize_compare(bn) or _normalize_compare(bn) in b_norm)) or (
                    bc and b_norm == _normalize_compare(bc)
                ):
                    block_matched_name = bn
                    break

        if not block_matched_name and locations:
            return {
                "status": "block_not_found",
                "verified": False,
                "location_id": None,
                "canonical_block": block,
                "canonical_floor": floor,
                "canonical_room": room_number,
                "note": f"'{block}' was not found in the campus locations database.",
                "valid_options": known_buildings[:10],
            }
    else:
        block_candidates = list(locations)

    floor_candidates = block_candidates
    if f_norm and block_candidates:
        matched_floor = []
        for row in block_candidates:
            rf = _row_floor(row)
            rf_norm = _normalize_compare(rf)
            rf_digits = re.sub(r"\D+", "", rf)
            if (rf_norm and (f_norm == rf_norm or f_norm in rf_norm or rf_norm in f_norm)) or (
                floor_digits and rf_digits and floor_digits == rf_digits
            ):
                matched_floor.append(row)
        if matched_floor:
            floor_candidates = matched_floor

    if r_norm and floor_candidates:
        matched_room = []
        for row in floor_candidates:
            rr = _row_room(row)
            rr_norm = _normalize_compare(rr)
            rr_digits = re.sub(r"\D+", "", rr)
            if (rr_norm and (r_norm == rr_norm or r_norm in rr_norm or rr_norm in r_norm)) or (
                room_digits and rr_digits and room_digits == rr_digits
            ):
                matched_room.append(row)

        if len(matched_room) == 1:
            row = matched_room[0]
            return {
                "status": "matched",
                "verified": True,
                "location_id": str(row["id"]) if row.get("id") else None,
                "canonical_block": _row_building(row) or block_matched_name or block,
                "canonical_floor": _row_floor(row) or floor,
                "canonical_room": _row_room(row) or room_number,
                "note": "Matched an existing campus location record.",
                "valid_options": [],
            }
        if len(matched_room) > 1:
            return {
                "status": "ambiguous",
                "verified": False,
                "location_id": None,
                "canonical_block": block_matched_name or block,
                "canonical_floor": floor,
                "canonical_room": room_number,
                "note": "Multiple matching rooms were found; please confirm the floor or block.",
                "valid_options": [
                    _format_location_phrase(_row_building(r), _row_floor(r), _row_room(r))
                    for r in matched_room[:6]
                ],
            }

        available_rooms = [_row_room(r) for r in floor_candidates if _row_room(r)]
        if block_matched_name:
            return {
                "status": "room_not_found",
                "verified": False,
                "location_id": None,
                "canonical_block": block_matched_name or block,
                "canonical_floor": floor,
                "canonical_room": room_number,
                "note": f"Room '{room_number}' was not found under {block_matched_name}.",
                "valid_options": available_rooms[:8],
            }

    if block_matched_name and not room_number:
        available_rooms = [_row_room(r) for r in floor_candidates if _row_room(r)]
        return {
            "status": "partial_block_match",
            "verified": True if blocks or block_candidates else False,
            "location_id": None,
            "canonical_block": block_matched_name,
            "canonical_floor": floor,
            "canonical_room": "",
            "note": "Block matched an existing campus record.",
            "valid_options": available_rooms[:8],
        }

    if block_matched_name:
        return {
            "status": "partial_block_match",
            "verified": False,
            "location_id": None,
            "canonical_block": block_matched_name,
            "canonical_floor": floor,
            "canonical_room": room_number,
            "note": "Block matched campus records; exact room is not listed in locations table.",
            "valid_options": [],
        }

    return {
        "status": "unverified",
        "verified": False,
        "location_id": None,
        "canonical_block": block,
        "canonical_floor": floor,
        "canonical_room": room_number,
        "note": "Location could not be verified against existing records.",
        "valid_options": known_buildings[:8],
    }


def _is_grounded_in_text(value: str, corpus: str, catalog_names: list[str] | None = None) -> bool:
    """Reject LLM-hallucinated locations that neither appear in user speech nor DB catalog."""
    cleaned = _clean_str(value)
    if not cleaned:
        return False
    norm_val = _normalize_compare(cleaned)
    norm_corpus = _normalize_compare(corpus)
    if not norm_val:
        return False

    digits = re.findall(r"\d+", norm_val)
    if digits and all(d in norm_corpus for d in digits):
        non_digit = re.sub(r"\b(room|rm|no|number|floor|flr|lab|block|building|hall)\b|\d+", "", norm_val).strip()
        if not non_digit or non_digit in norm_corpus:
            return True

    if norm_val in norm_corpus:
        return True

    tokens = [t for t in norm_val.split() if len(t) >= 2 or t.isdigit()]
    if tokens and all(t in norm_corpus for t in tokens):
        return True

    if catalog_names:
        for cn in catalog_names:
            norm_cn = _normalize_compare(cn)
            if norm_cn and norm_val == norm_cn and any(
                tok in norm_corpus for tok in norm_cn.split() if len(tok) >= 2 or tok.isdigit()
            ):
                return True

    return False


# ---------------------------------------------------------------------------
# Deterministic Fallback Extraction (English only)
# ---------------------------------------------------------------------------

def _fallback_extract_location(text: str) -> dict[str, str]:
    out = {"block": "", "floor": "", "room_number": ""}
    if not text:
        return out

    block_match = re.search(
        r"\b((?:lab|hostel|academic|admin|science|engineering|main|library|canteen|sports|boys|girls|new|old)?\s*"
        r"(?:block|building|wing|hall)\s*[a-z0-9\-]+)\b",
        text,
        re.IGNORECASE,
    )
    if not block_match:
        block_match = re.search(r"\b([a-z]\s+block)\b", text, re.IGNORECASE)
    if block_match:
        candidate = " ".join(block_match.group(1).strip().split())
        candidate = re.sub(r"^(?:in|at|near|from|the|of)\s+", "", candidate, flags=re.IGNORECASE)
        out["block"] = candidate.strip()
    elif re.search(r"\b(library|canteen|auditorium|cafeteria|gym|parking|reception|mess)\b", text, re.IGNORECASE):
        m = re.search(r"\b(library|canteen|auditorium|cafeteria|gym|parking|reception|mess)\b", text, re.IGNORECASE)
        if m:
            out["block"] = m.group(1).capitalize()

    floor_match = re.search(
        r"\b((?:ground|first|second|third|fourth|fifth|basement|\d+(?:st|nd|rd|th)?)\s*floor)\b",
        text,
        re.IGNORECASE,
    )
    if floor_match:
        out["floor"] = " ".join(floor_match.group(1).strip().split())

    room_match = re.search(
        r"\b(?:room|rm)\s*(?:no\.?|number|#)?\s*([a-z]?\d+[a-z]?)\b",
        text,
        re.IGNORECASE,
    )
    if room_match:
        out["room_number"] = room_match.group(1).upper()
    elif re.search(r"\b(washroom|toilet|bathroom|restroom|corridor|staircase|balcony|hallway)\b", text, re.IGNORECASE):
        m = re.search(r"\b(washroom|toilet|bathroom|restroom|corridor|staircase|balcony|hallway)\b", text, re.IGNORECASE)
        if m:
            out["room_number"] = m.group(1).capitalize()
    else:
        bare_num = re.fullmatch(r"\s*([a-z]?\d{1,4}[a-z]?)\s*[.!]?\s*", text, re.IGNORECASE)
        if bare_num:
            out["room_number"] = bare_num.group(1).upper()

    return out


def _compute_missing_fields(
    draft: dict[str, Any],
    declined_fields: list[str],
    location_validation: dict[str, Any],
) -> list[str]:
    missing: list[str] = []
    declined = set(declined_fields)

    if not _clean_str(draft.get("issue_type")):
        missing.append("issue_type")

    if not _clean_str(draft.get("block")) and "block" not in declined:
        missing.append("block")
    elif location_validation.get("status") == "block_not_found":
        missing.append("block")

    if not _clean_str(draft.get("room_number")) and "room_number" not in declined:
        missing.append("room_number")
    elif location_validation.get("status") == "room_not_found":
        missing.append("room_number")

    if (
        not _clean_str(draft.get("floor"))
        and "floor" not in declined
        and "room_number" in declined
        and not _clean_str(draft.get("room_number"))
    ):
        missing.append("floor")

    return missing


def _build_issue_summary_text(draft: dict[str, Any], photo_attached: bool = False) -> str:
    issue = _clean_str(draft.get("issue_type")) or "maintenance issue"
    loc = _format_location_phrase(
        _clean_str(draft.get("block")),
        _clean_str(draft.get("floor")),
        _clean_str(draft.get("room_number")),
    )
    dept = _clean_str(draft.get("department"))
    photo_phrase = " with your attached photo" if photo_attached else " without a photo"
    if loc and dept:
        return (
            f"I've prepared a {issue.lower()} complaint for {loc}{photo_phrase}, "
            f"routed to {dept}. Would you like me to submit it?"
        )
    if loc:
        return f"I've prepared a {issue.lower()} complaint for {loc}{photo_phrase}. Would you like me to submit it?"
    return f"I've prepared a {issue.lower()} complaint{photo_phrase}. Would you like me to submit it?"


def _build_fallback_question(
    missing_field: str,
    draft: dict[str, Any],
    location_validation: dict[str, Any],
) -> str:
    options = location_validation.get("valid_options") or []
    options_hint = f" Available options include {', '.join(options[:4])}." if options else ""

    if missing_field == "issue_type":
        return "Sure, what maintenance issue would you like to report?"

    if missing_field == "block":
        if location_validation.get("status") == "block_not_found":
            bad_block = _clean_str(draft.get("block"))
            return (
                f"I couldn't find {bad_block} in our campus locations."
                f"{options_hint} Which block is this happening in?"
            )
        return "Got it. Which block is this happening in?"

    if missing_field == "room_number":
        if location_validation.get("status") == "room_not_found":
            bad_room = _clean_str(draft.get("room_number"))
            blk = _clean_str(draft.get("block"))
            return (
                f"I couldn't find Room {bad_room} in {blk}."
                f"{options_hint} Could you confirm the room number?"
            )
        return "Thanks. Could you tell me the room number?"

    if missing_field == "floor":
        return "No problem. Which floor is this on?"

    return _build_issue_summary_text(draft)


def _merge_vision_analysis(
    draft: dict[str, Any],
    vision_analysis: dict[str, Any] | None,
    departments: list[dict[str, Any]],
) -> dict[str, Any]:
    """Combine Qwen3-VL image analysis with voice-derived complaint details."""
    if not isinstance(vision_analysis, dict) or not vision_analysis:
        return draft

    merged = dict(draft)
    vis_issue = _clean_str(vision_analysis.get("issue"))
    vis_desc = _clean_str(vision_analysis.get("description"))
    vis_cat = _clean_str(vision_analysis.get("category"))
    vis_sev = _clean_str(vision_analysis.get("severity")).lower()

    if vis_issue and not _clean_str(merged.get("issue_type")):
        merged["issue_type"] = vis_issue

    cur_desc = _clean_str(merged.get("description"))
    if vis_desc:
        if not cur_desc:
            merged["description"] = vis_desc
        elif _normalize_compare(vis_desc) not in _normalize_compare(cur_desc):
            merged["description"] = f"{cur_desc} Photo observation: {vis_desc}"

    cur_dept = _clean_str(merged.get("department"))
    if vis_cat and (not cur_dept or cur_dept.lower() == "general maintenance"):
        dept_id, dept_name = resolve_valid_department(
            vis_cat,
            merged.get("issue_type", ""),
            merged.get("description", ""),
            departments,
        )
        merged["department_id"] = dept_id
        merged["department"] = dept_name

    if vis_sev in VALID_SEVERITIES:
        cur_sev = _clean_str(merged.get("severity")).lower() or "medium"
        if SEVERITY_RANK.get(vis_sev, 2) > SEVERITY_RANK.get(cur_sev, 2):
            merged["severity"] = vis_sev

    vis_conf = vision_analysis.get("confidence")
    if isinstance(vis_conf, (int, float)):
        cur_conf = merged.get("confidence") or 0.0
        merged["confidence"] = round(max(float(cur_conf), float(vis_conf)), 3)

    return merged


def _build_complaint_description(draft: dict[str, Any], vision_analysis: dict[str, Any] | None) -> str:
    base = _clean_str(draft.get("description"))
    issue = _clean_str(draft.get("issue_type"))
    loc = _format_location_phrase(
        _clean_str(draft.get("block")),
        _clean_str(draft.get("floor")),
        _clean_str(draft.get("room_number")),
    )
    if not base and issue:
        base = f"{issue} reported in {loc}." if loc else f"{issue} reported via voice assistant."
    elif base and loc and _normalize_compare(draft.get("block", "")) not in _normalize_compare(base):
        base = f"{base} Location: {loc}."
    if isinstance(vision_analysis, dict):
        vis_desc = _clean_str(vision_analysis.get("description"))
        if vis_desc and _normalize_compare(vis_desc) not in _normalize_compare(base):
            base = f"{base} Photo observation: {vis_desc}"
    return base.strip()


def _infer_severity(text: str, current: str = "medium") -> str:
    low = (text or "").lower()
    if any(_matches_keyword(low, kw) for kw in VOICE_CRITICAL_KEYWORDS):
        return "critical"
    if any(_matches_keyword(low, kw) for kw in VOICE_HIGH_KEYWORDS):
        return "high"
    if any(_matches_keyword(low, kw) for kw in VOICE_LOW_KEYWORDS):
        return "low"
    return current if current in VALID_SEVERITIES else "medium"


def _build_ai_analysis_payload(
    draft: dict[str, Any],
    vision_analysis: dict[str, Any] | None,
) -> dict[str, Any]:
    raw = {
        "issue": draft.get("issue_type") or "Campus maintenance issue",
        "category": draft.get("department") or "General Maintenance",
        "severity": draft.get("severity") or "medium",
        "description": draft.get("description") or draft.get("issue_type") or "Voice complaint",
        "confidence": draft.get("confidence") or 0.75,
        "source": "voice+vision" if vision_analysis else "voice",
        "language": "en",
        "voice_details": {
            "block": draft.get("block") or None,
            "floor": draft.get("floor") or None,
            "room_number": draft.get("room_number") or None,
            "location_id": draft.get("location_id"),
            "location_verified": bool(draft.get("location_verified")),
            "location_validation_status": draft.get("location_validation_status") or None,
        },
    }
    if vision_analysis:
        raw["vision_analysis"] = vision_analysis
    processed = process_complaint(raw)
    if draft.get("department"):
        processed["category"] = draft["department"]
        if isinstance(processed.get("agent_decisions"), dict):
            processed["agent_decisions"]["department"] = draft["department"]
    return processed


# ---------------------------------------------------------------------------
# Main Conversational Turn Handler (Llama 3.1 8B + Deterministic Validation)
# ---------------------------------------------------------------------------

def run_complaint_conversation_turn(
    user_message: str = "",
    raw_state: dict[str, Any] | None = None,
    language: str = "en",
    vision_analysis: dict[str, Any] | None = None,
    image_url: str | None = None,
    catalog: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Process a single English conversational turn for the SnapIT complaint voice agent.

    Flow:
    1. Gather issue_type, block, room_number (one question at a time).
    2. Ask whether the student wants to attach a photo or continue without one
       (`action="ask_photo"`, skipped if a photo is already attached).
    3. Read back the summary and ask explicit confirmation (`action="confirm"`).
    4. Return `action="submit"` only after explicit confirmation while awaiting_confirmation.
    """
    cleaned_msg = " ".join((user_message or "").strip().split())
    state = normalize_state(raw_state, language="en")

    photo_just_attached = False
    if image_url is not None and str(image_url).strip():
        if state["image_url"] != str(image_url).strip():
            photo_just_attached = True
        state["image_url"] = str(image_url).strip()
        state["photo_status"] = "attached"
        state["awaiting_photo_choice"] = False
    if isinstance(vision_analysis, dict) and vision_analysis:
        state["vision_analysis"] = vision_analysis
        state["photo_status"] = "attached"
        state["awaiting_photo_choice"] = False

    effective_vision = state.get("vision_analysis")
    has_photo = bool(state.get("image_url") or effective_vision)

    if catalog is None:
        catalog = load_campus_catalog()
    departments: list[dict[str, Any]] = catalog.get("departments") or []
    locations: list[dict[str, Any]] = catalog.get("locations") or []
    blocks: list[dict[str, Any]] = catalog.get("blocks") or []

    dept_names = [d["name"] for d in departments]
    draft = dict(state["draft"])
    history: list[dict[str, str]] = list(state["history"])
    asked_fields: list[str] = list(state["asked_fields"])
    declined_fields: list[str] = list(state["declined_fields"])
    awaiting_confirmation: bool = state["awaiting_confirmation"]
    awaiting_photo_choice: bool = state["awaiting_photo_choice"]
    photo_status: str = state["photo_status"]
    last_asked_field: str | None = state["last_asked_field"]

    if cleaned_msg:
        history.append({"sender": "user", "message": cleaned_msg})

    # Fast deterministic cancel/restart guards
    if cleaned_msg and CANCEL_PATTERNS.search(cleaned_msg):
        reply = "Okay, I've cancelled this complaint. Tap the mic whenever you're ready to report an issue."
        history.append({"sender": "assistant", "message": reply})
        new_state = _default_state("en")
        return _build_turn_response(
            reply=reply,
            intent="cancel",
            asked_field=None,
            action="cancel",
            draft=new_state["draft"],
            missing_fields=[],
            ready_for_confirmation=False,
            state=new_state,
            location_validation={"status": "cancelled", "verified": False, "valid_options": []},
            departments=dept_names,
            vision_analysis=None,
            image_url="",
            llm_used=False,
        )

    if cleaned_msg and RESTART_PATTERNS.search(cleaned_msg):
        reply = "Sure, let's start fresh. What maintenance issue would you like to report?"
        new_state = _default_state("en")
        new_state["history"] = [{"sender": "assistant", "message": reply}]
        new_state["asked_fields"] = ["issue_type"]
        new_state["last_asked_field"] = "issue_type"
        return _build_turn_response(
            reply=reply,
            intent="restart",
            asked_field="issue_type",
            action="restart",
            draft=new_state["draft"],
            missing_fields=["issue_type", "block", "room_number"],
            ready_for_confirmation=False,
            state=new_state,
            location_validation={"status": "missing", "verified": False, "valid_options": []},
            departments=dept_names,
            vision_analysis=None,
            image_url="",
            llm_used=False,
        )

    # Handle explicit response when the assistant asked about attaching a photo
    if awaiting_photo_choice and cleaned_msg and not CORRECTION_MARKERS.search(cleaned_msg):
        if SKIP_PHOTO_PATTERNS.search(cleaned_msg):
            photo_status = "skipped"
            awaiting_photo_choice = False
            draft = _merge_vision_analysis(draft, effective_vision, departments)
            dept_id, dept_name = resolve_valid_department(
                draft.get("department"),
                draft.get("issue_type", ""),
                draft.get("description", ""),
                departments,
            )
            draft["department_id"] = dept_id
            draft["department"] = dept_name
            draft["description"] = _build_complaint_description(draft, effective_vision)
            loc_val = validate_location_against_db(
                draft.get("block", ""),
                draft.get("floor", ""),
                draft.get("room_number", ""),
                locations,
                blocks,
            )
            reply = _build_issue_summary_text(draft, photo_attached=has_photo)
            history.append({"sender": "assistant", "message": reply})
            updated_state = {
                "draft": draft,
                "history": history[-20:],
                "asked_fields": asked_fields,
                "declined_fields": declined_fields,
                "awaiting_confirmation": True,
                "awaiting_photo_choice": False,
                "photo_status": photo_status,
                "last_asked_field": None,
                "vision_analysis": effective_vision,
                "image_url": state["image_url"],
                "language": "en",
            }
            return _build_turn_response(
                reply=reply,
                intent="skip_photo",
                asked_field=None,
                action="confirm",
                draft=draft,
                missing_fields=[],
                ready_for_confirmation=True,
                state=updated_state,
                location_validation=loc_val,
                departments=dept_names,
                vision_analysis=effective_vision,
                image_url=state["image_url"],
                llm_used=False,
            )

        if ATTACH_PHOTO_PATTERNS.search(cleaned_msg):
            reply = "Sure, go ahead and take a photo or choose one from your gallery."
            history.append({"sender": "assistant", "message": reply})
            loc_val = validate_location_against_db(
                draft.get("block", ""),
                draft.get("floor", ""),
                draft.get("room_number", ""),
                locations,
                blocks,
            )
            updated_state = {
                "draft": draft,
                "history": history[-20:],
                "asked_fields": asked_fields,
                "declined_fields": declined_fields,
                "awaiting_confirmation": False,
                "awaiting_photo_choice": True,
                "photo_status": "asked",
                "last_asked_field": "photo",
                "vision_analysis": effective_vision,
                "image_url": state["image_url"],
                "language": "en",
            }
            return _build_turn_response(
                reply=reply,
                intent="attach_photo",
                asked_field="photo",
                action="open_camera",
                draft=draft,
                missing_fields=[],
                ready_for_confirmation=False,
                state=updated_state,
                location_validation=loc_val,
                departments=dept_names,
                vision_analysis=effective_vision,
                image_url=state["image_url"],
                llm_used=False,
            )

    # Explicit verbal confirmation while waiting for final submit yes/no
    if awaiting_confirmation and cleaned_msg and YES_PATTERNS.match(cleaned_msg):
        draft = _merge_vision_analysis(draft, effective_vision, departments)
        dept_id, dept_name = resolve_valid_department(
            draft.get("department"),
            draft.get("issue_type", ""),
            draft.get("description", ""),
            departments,
        )
        draft["department_id"] = dept_id
        draft["department"] = dept_name
        draft["description"] = _build_complaint_description(draft, effective_vision)
        loc_val = validate_location_against_db(
            draft.get("block", ""),
            draft.get("floor", ""),
            draft.get("room_number", ""),
            locations,
            blocks,
        )
        reply = "Submitting your complaint now."
        history.append({"sender": "assistant", "message": reply})
        updated_state = {
            "draft": draft,
            "history": history[-20:],
            "asked_fields": asked_fields,
            "declined_fields": declined_fields,
            "awaiting_confirmation": True,
            "awaiting_photo_choice": False,
            "photo_status": photo_status,
            "last_asked_field": None,
            "vision_analysis": effective_vision,
            "image_url": state["image_url"],
            "language": "en",
        }
        return _build_turn_response(
            reply=reply,
            intent="confirm_submit",
            asked_field=None,
            action="submit",
            draft=draft,
            missing_fields=[],
            ready_for_confirmation=True,
            state=updated_state,
            location_validation=loc_val,
            departments=dept_names,
            vision_analysis=effective_vision,
            image_url=state["image_url"],
            llm_used=False,
        )

    # Explicit "No" while waiting for confirmation -> invite a correction
    if awaiting_confirmation and cleaned_msg and NO_PATTERNS.match(cleaned_msg):
        reply = "No problem, I won't submit it yet. What would you like to change?"
        history.append({"sender": "assistant", "message": reply})
        updated_state = {
            "draft": draft,
            "history": history[-20:],
            "asked_fields": asked_fields,
            "declined_fields": declined_fields,
            "awaiting_confirmation": False,
            "awaiting_photo_choice": False,
            "photo_status": photo_status,
            "last_asked_field": None,
            "vision_analysis": effective_vision,
            "image_url": state["image_url"],
            "language": "en",
        }
        return _build_turn_response(
            reply=reply,
            intent="decline_submit",
            asked_field=None,
            action="continue",
            draft=draft,
            missing_fields=[],
            ready_for_confirmation=False,
            state=updated_state,
            location_validation=validate_location_against_db(
                draft.get("block", ""),
                draft.get("floor", ""),
                draft.get("room_number", ""),
                locations,
                blocks,
            ),
            departments=dept_names,
            vision_analysis=effective_vision,
            image_url=state["image_url"],
            llm_used=False,
        )

    # Handle "don't know / skip / none" directly for the field we just asked
    if last_asked_field in {"block", "floor", "room_number"} and cleaned_msg and SKIP_PATTERNS.match(cleaned_msg):
        if last_asked_field not in declined_fields:
            declined_fields.append(last_asked_field)

    user_corpus = " ".join(m["message"] for m in history if m.get("sender") == "user")
    if effective_vision:
        user_corpus = f"{user_corpus} {effective_vision.get('issue', '')} {effective_vision.get('description', '')}"

    llm_parsed, llm_used = _call_llama_complaint_agent(
        user_message=cleaned_msg,
        draft=draft,
        history=history,
        dept_names=dept_names,
        locations=locations,
        blocks=blocks,
        declined_fields=declined_fields,
        last_asked_field=last_asked_field,
        awaiting_confirmation=awaiting_confirmation,
        vision_analysis=effective_vision,
    )

    intent = str(llm_parsed.get("intent") or "").strip().lower()
    if intent not in VALID_INTENTS:
        intent = "correct_info" if (cleaned_msg and CORRECTION_MARKERS.search(cleaned_msg)) else "provide_info"

    if intent == "cancel":
        reply = "Okay, I've cancelled this complaint. Tap the mic whenever you're ready to report an issue."
        history.append({"sender": "assistant", "message": reply})
        new_state = _default_state("en")
        return _build_turn_response(
            reply=reply,
            intent="cancel",
            asked_field=None,
            action="cancel",
            draft=new_state["draft"],
            missing_fields=[],
            ready_for_confirmation=False,
            state=new_state,
            location_validation={"status": "cancelled", "verified": False, "valid_options": []},
            departments=dept_names,
            vision_analysis=None,
            image_url="",
            llm_used=llm_used,
        )

    if intent == "restart":
        reply = "Sure, let's start fresh. What maintenance issue would you like to report?"
        new_state = _default_state("en")
        new_state["history"] = [{"sender": "assistant", "message": reply}]
        new_state["asked_fields"] = ["issue_type"]
        new_state["last_asked_field"] = "issue_type"
        return _build_turn_response(
            reply=reply,
            intent="restart",
            asked_field="issue_type",
            action="restart",
            draft=new_state["draft"],
            missing_fields=["issue_type", "block", "room_number"],
            ready_for_confirmation=False,
            state=new_state,
            location_validation={"status": "missing", "verified": False, "valid_options": []},
            departments=dept_names,
            vision_analysis=None,
            image_url="",
            llm_used=llm_used,
        )

    extracted = llm_parsed.get("extracted") if isinstance(llm_parsed.get("extracted"), dict) else {}
    is_correction = intent == "correct_info" or bool(cleaned_msg and CORRECTION_MARKERS.search(cleaned_msg))

    catalog_block_names = [
        str(b.get("name") or "") for b in blocks if b.get("name")
    ] + [
        str(l.get("building") or l.get("block") or "") for l in locations if (l.get("building") or l.get("block"))
    ]
    catalog_room_names = [
        str(l.get("room") or l.get("room_number") or "") for l in locations if (l.get("room") or l.get("room_number"))
    ]

    fb_loc = _fallback_extract_location(cleaned_msg)

    new_issue = _clean_str(extracted.get("issue_type"))
    if new_issue and (is_correction or not _clean_str(draft.get("issue_type"))):
        draft["issue_type"] = new_issue
    elif not _clean_str(draft.get("issue_type")) and cleaned_msg and not awaiting_confirmation and last_asked_field not in {"block", "floor", "room_number", "photo"}:
        first_clause = re.split(r"[.!?\n]+", cleaned_msg, maxsplit=1)[0].strip()
        if len(first_clause) >= 5:
            draft["issue_type"] = first_clause[:72]

    new_desc = _clean_str(extracted.get("description"))
    if new_desc:
        draft["description"] = new_desc

    cand_block = _clean_str(extracted.get("block")) or fb_loc["block"]
    if cand_block and _is_grounded_in_text(cand_block, user_corpus, catalog_block_names):
        if is_correction or not _clean_str(draft.get("block")) or last_asked_field == "block":
            draft["block"] = cand_block
            if "block" in declined_fields:
                declined_fields.remove("block")

    cand_floor = _clean_str(extracted.get("floor")) or fb_loc["floor"]
    if cand_floor and _is_grounded_in_text(cand_floor, user_corpus):
        if is_correction or not _clean_str(draft.get("floor")) or last_asked_field == "floor":
            draft["floor"] = cand_floor
            if "floor" in declined_fields:
                declined_fields.remove("floor")

    cand_room = _clean_str(extracted.get("room_number")) or fb_loc["room_number"]
    if cand_room and _is_grounded_in_text(cand_room, user_corpus, catalog_room_names):
        if is_correction or not _clean_str(draft.get("room_number")) or last_asked_field == "room_number":
            draft["room_number"] = cand_room
            if "room_number" in declined_fields:
                declined_fields.remove("room_number")

    if last_asked_field == "block" and not _clean_str(draft.get("block")) and cleaned_msg and not SKIP_PATTERNS.match(cleaned_msg):
        if len(cleaned_msg.split()) <= 5:
            draft["block"] = cleaned_msg.rstrip(".!")
    elif last_asked_field == "room_number" and not _clean_str(draft.get("room_number")) and cleaned_msg and not SKIP_PATTERNS.match(cleaned_msg):
        if len(cleaned_msg.split()) <= 4:
            room_cand = re.sub(r"^(?:room|rm|no\.?|number)\s*", "", cleaned_msg.rstrip(".!"), flags=re.IGNORECASE).strip()
            if room_cand:
                draft["room_number"] = room_cand
    elif last_asked_field == "floor" and not _clean_str(draft.get("floor")) and cleaned_msg and not SKIP_PATTERNS.match(cleaned_msg):
        if len(cleaned_msg.split()) <= 4:
            draft["floor"] = cleaned_msg.rstrip(".!")

    cand_sev = _clean_str(extracted.get("severity")).lower()
    if cand_sev in VALID_SEVERITIES:
        if is_correction or SEVERITY_RANK.get(cand_sev, 2) >= SEVERITY_RANK.get(draft.get("severity", "medium"), 2):
            draft["severity"] = cand_sev
    else:
        draft["severity"] = _infer_severity(
            f"{cleaned_msg} {draft.get('issue_type', '')} {draft.get('description', '')}",
            current=draft.get("severity", "medium"),
        )

    draft = _merge_vision_analysis(draft, effective_vision, departments)

    cand_dept = _clean_str(extracted.get("department"))
    if is_correction and cand_dept:
        dept_id, dept_name = resolve_valid_department(
            cand_dept,
            draft.get("issue_type", ""),
            draft.get("description", ""),
            departments,
        )
    elif _clean_str(draft.get("department")) and _clean_str(draft.get("department")).lower() != "general maintenance" and (
        not cand_dept or cand_dept.lower() == "general maintenance"
    ):
        dept_id, dept_name = resolve_valid_department(
            draft.get("department"),
            draft.get("issue_type", ""),
            draft.get("description", ""),
            departments,
        )
    else:
        dept_id, dept_name = resolve_valid_department(
            cand_dept or draft.get("department"),
            f"{draft.get('issue_type', '')} {cleaned_msg}",
            draft.get("description", ""),
            departments,
        )

    draft["department_id"] = dept_id
    draft["department"] = dept_name

    location_validation = validate_location_against_db(
        draft.get("block", ""),
        draft.get("floor", ""),
        draft.get("room_number", ""),
        locations,
        blocks,
    )
    if location_validation.get("canonical_block"):
        draft["block"] = location_validation["canonical_block"]
    if location_validation.get("canonical_floor"):
        draft["floor"] = location_validation["canonical_floor"]
    if location_validation.get("canonical_room"):
        draft["room_number"] = location_validation["canonical_room"]
    draft["location_id"] = location_validation.get("location_id")
    draft["location_verified"] = bool(location_validation.get("verified"))
    draft["location_validation_status"] = location_validation.get("status") or ""
    draft["location_note"] = location_validation.get("note") or ""

    draft["description"] = _build_complaint_description(draft, effective_vision)
    draft["language"] = "en"
    draft["source"] = "voice+vision" if effective_vision else "voice"
    if not draft.get("confidence"):
        draft["confidence"] = 0.85 if llm_used else 0.65

    missing_fields = _compute_missing_fields(draft, declined_fields, location_validation)

    # Check if student verbally confirmed submission after summary was already read aloud
    if awaiting_confirmation and intent == "confirm_submit" and not is_correction and not missing_fields:
        reply = "Submitting your complaint now."
        history.append({"sender": "assistant", "message": reply})
        updated_state = {
            "draft": draft,
            "history": history[-20:],
            "asked_fields": asked_fields,
            "declined_fields": declined_fields,
            "awaiting_confirmation": True,
            "awaiting_photo_choice": False,
            "photo_status": photo_status,
            "last_asked_field": None,
            "vision_analysis": effective_vision,
            "image_url": state["image_url"],
            "language": "en",
        }
        return _build_turn_response(
            reply=reply,
            intent="confirm_submit",
            asked_field=None,
            action="submit",
            draft=draft,
            missing_fields=[],
            ready_for_confirmation=True,
            state=updated_state,
            location_validation=location_validation,
            departments=dept_names,
            vision_analysis=effective_vision,
            image_url=state["image_url"],
            llm_used=llm_used,
        )

    llm_reply = _sanitize_for_speech(llm_parsed.get("assistant_reply", ""))
    llm_asked = _clean_str(llm_parsed.get("asked_field"))

    if missing_fields:
        next_field = missing_fields[0]
        awaiting_confirmation = False
        awaiting_photo_choice = False
        action = "continue"
        ready_for_confirmation = False

        question_count = llm_reply.count("?")
        asks_answered_field = any(
            (f == "block" and _clean_str(draft.get("block")) and location_validation.get("status") != "block_not_found" and re.search(r"\bwhich\s+block\b|\bwhat\s+block\b", llm_reply, re.IGNORECASE))
            or (f == "room_number" and _clean_str(draft.get("room_number")) and location_validation.get("status") != "room_not_found" and re.search(r"\broom\s+number\b", llm_reply, re.IGNORECASE))
            for f in ("block", "room_number")
        )
        mentions_expected_field = (
            (next_field == "block" and bool(re.search(r"\b(block|building|wing)\b", llm_reply, re.IGNORECASE)))
            or (next_field == "room_number" and bool(re.search(r"\b(room|lab|hall|washroom|area)\b", llm_reply, re.IGNORECASE)))
            or (next_field == "floor" and bool(re.search(r"\b(floor|level)\b", llm_reply, re.IGNORECASE)))
            or (next_field == "issue_type" and bool(re.search(r"\b(issue|problem|wrong|happening|report)\b", llm_reply, re.IGNORECASE)))
        )

        if (
            llm_used
            and llm_reply
            and llm_asked == next_field
            and question_count <= 1
            and mentions_expected_field
            and not asks_answered_field
            and location_validation.get("status") not in {"block_not_found", "room_not_found"}
        ):
            assistant_reply = llm_reply
        else:
            assistant_reply = _build_fallback_question(next_field, draft, location_validation)

        if photo_just_attached:
            assistant_reply = f"I've added your photo. {assistant_reply}"

        asked_field_out: str | None = next_field
        if next_field not in asked_fields:
            asked_fields.append(next_field)
        last_asked_field = next_field

    elif not has_photo and photo_status not in {"skipped", "attached"}:
        # Step 2: Ask whether the student wants to attach a photo or continue without one
        awaiting_confirmation = False
        awaiting_photo_choice = True
        photo_status = "asked"
        ready_for_confirmation = False
        action = "ask_photo"
        asked_field_out = "photo"
        last_asked_field = "photo"
        if "photo" not in asked_fields:
            asked_fields.append("photo")
        assistant_reply = (
            "Got it. Would you like to attach a photo of the issue, or continue without one?"
        )

    else:
        # Step 3: Read concise summary and ask explicit confirmation before submission
        awaiting_confirmation = True
        awaiting_photo_choice = False
        ready_for_confirmation = True
        action = "confirm"
        asked_field_out = None
        last_asked_field = None
        summary = _build_issue_summary_text(draft, photo_attached=has_photo)
        assistant_reply = (
            f"I've analyzed your photo and updated the complaint. {summary}"
            if photo_just_attached
            else summary
        )

    history.append({"sender": "assistant", "message": assistant_reply})

    updated_state = {
        "draft": draft,
        "history": history[-20:],
        "asked_fields": asked_fields,
        "declined_fields": declined_fields,
        "awaiting_confirmation": awaiting_confirmation,
        "awaiting_photo_choice": awaiting_photo_choice,
        "photo_status": photo_status,
        "last_asked_field": last_asked_field,
        "vision_analysis": effective_vision,
        "image_url": state["image_url"],
        "language": "en",
    }

    return _build_turn_response(
        reply=assistant_reply,
        intent=intent,
        asked_field=asked_field_out,
        action=action,
        draft=draft,
        missing_fields=missing_fields,
        ready_for_confirmation=ready_for_confirmation,
        state=updated_state,
        location_validation=location_validation,
        departments=dept_names,
        vision_analysis=effective_vision,
        image_url=state["image_url"],
        llm_used=llm_used,
    )


def _call_llama_complaint_agent(
    user_message: str,
    draft: dict[str, Any],
    history: list[dict[str, str]],
    dept_names: list[str],
    locations: list[dict[str, Any]],
    blocks: list[dict[str, Any]],
    declined_fields: list[str],
    last_asked_field: str | None,
    awaiting_confirmation: bool,
    vision_analysis: dict[str, Any] | None,
) -> tuple[dict[str, Any], bool]:
    """Invoke local Ollama `llama3.1:8b` for English semantic complaint NLU."""
    recent_history = history[-10:]
    history_block = "\n".join(
        f"{m['sender'].upper()}: {m['message']}" for m in recent_history
    ) or "(new conversation)"

    known_locs_summary = []
    for row in locations[:40]:
        label = _format_location_phrase(
            str(row.get("building") or row.get("block") or ""),
            str(row.get("floor") or ""),
            str(row.get("room") or row.get("room_number") or ""),
        )
        if label:
            known_locs_summary.append(label)
    if not known_locs_summary and blocks:
        known_locs_summary = [str(b.get("name")) for b in blocks[:25] if b.get("name")]

    locations_block = (
        ", ".join(known_locs_summary)
        if known_locs_summary
        else "(Campus locations table is currently empty; accept only verbatim locations stated by the student and never invent any.)"
    )

    draft_snapshot = {
        "issue_type": draft.get("issue_type", ""),
        "description": draft.get("description", ""),
        "department": draft.get("department", ""),
        "severity": draft.get("severity", "medium"),
        "block": draft.get("block", ""),
        "floor": draft.get("floor", ""),
        "room_number": draft.get("room_number", ""),
    }

    system_prompt = (
        "You are SnapIT's warm, polite, natural-sounding English Campus Complaint Voice Assistant.\n"
        "Respond strictly in clear, conversational English.\n\n"
        "VALID DEPARTMENTS (pick strictly from this list, never invent one):\n"
        f"{json.dumps(dept_names, ensure_ascii=False)}\n\n"
        "KNOWN CAMPUS LOCATIONS IN DATABASE:\n"
        f"{locations_block}\n\n"
        "CRITICAL RULES:\n"
        "1. Extract ONLY facts stated by the student or present in the Qwen3-VL photo analysis. "
        "NEVER hallucinate block, floor, room number, department, or issue details.\n"
        "2. Preserve previously collected draft fields unless the student explicitly corrects them.\n"
        "3. If a student says 'actually Room 205' or 'no, Block B', set intent='correct_info' and update ONLY the corrected field.\n"
        "4. Never invent a floor from a room number (leave floor empty unless the student states it).\n"
        "5. Ask STRICTLY ONE short, warm, spoken-friendly English question for the SINGLE next missing field "
        "(order: issue_type -> block -> room_number). Use natural contractions (I've, I'll, couldn't). "
        "Do NOT use markdown, bullet points, or emojis.\n"
        "6. Never ask again for a field that already has a value in the draft or is in declined_fields.\n"
        "7. When asking for the block, explicitly include the word 'block'. When asking for the room, explicitly include the word 'room'.\n"
        "8. Set intent to one of: report_complaint, provide_info, correct_info, confirm_submit, decline_submit, attach_photo, skip_photo, cancel, restart, unclear.\n\n"
        "Respond ONLY with a valid JSON object:\n"
        "{\n"
        '  "intent": "report_complaint | provide_info | correct_info | confirm_submit | decline_submit | attach_photo | skip_photo | cancel | restart | unclear",\n'
        '  "assistant_reply": "one short natural spoken English sentence with at most one question",\n'
        '  "asked_field": "issue_type | block | floor | room_number | null",\n'
        '  "extracted": {\n'
        '    "issue_type": "short English issue title or empty string",\n'
        '    "description": "clean 1 sentence English complaint description or empty string",\n'
        '    "department": "one valid department name from the list above or empty string",\n'
        '    "severity": "low | medium | high | critical",\n'
        '    "block": "block/building stated by user or empty string",\n'
        '    "floor": "floor explicitly stated by user or empty string",\n'
        '    "room_number": "room number/area stated by user or empty string"\n'
        "  }\n"
        "}\n"
    )

    user_prompt = (
        f"Conversation history:\n{history_block}\n\n"
        f"Current draft:\n{json.dumps(draft_snapshot, ensure_ascii=False)}\n\n"
        f"Declined/skipped fields: {json.dumps(declined_fields)}\n"
        f"Last field asked by assistant: {last_asked_field or 'none'}\n"
        f"Awaiting final submission confirmation: {awaiting_confirmation}\n"
        f"Qwen3-VL photo analysis: {json.dumps(vision_analysis, ensure_ascii=False) if vision_analysis else 'None'}\n\n"
        f"Latest student utterance: {user_message or '(Student uploaded a photograph)'}\n"
    )

    try:
        logger.info("Running Llama 3.1 English complaint turn (model=%s)", COMPLAINT_CHAT_MODEL)
        resp = _ollama_session.post(
            f"{OLLAMA_BASE_URL}/api/chat",
            json={
                "model": COMPLAINT_CHAT_MODEL,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "stream": False,
                "format": "json",
                "options": {
                    "temperature": 0.15,
                    "num_ctx": 4096,
                    "num_predict": 450,
                },
            },
            timeout=(10.0, 90.0),
        )
        resp.raise_for_status()
        data = resp.json()
        raw_content = data.get("message", {}).get("content", "")
        parsed = _extract_json_object(raw_content)
        return parsed, True
    except Exception:
        logger.exception("Llama 3.1 complaint conversation turn failed; using deterministic fallback")
        return {}, False


def _build_turn_response(
    *,
    reply: str,
    intent: str,
    asked_field: str | None,
    action: str,
    draft: dict[str, Any],
    missing_fields: list[str],
    ready_for_confirmation: bool,
    state: dict[str, Any],
    location_validation: dict[str, Any],
    departments: list[str],
    vision_analysis: dict[str, Any] | None,
    image_url: str,
    llm_used: bool,
) -> dict[str, Any]:
    ai_analysis = _build_ai_analysis_payload(draft, vision_analysis)
    return {
        "assistant_reply": reply,
        "intent": intent,
        "asked_field": asked_field,
        "action": action,
        "draft": draft,
        "missing_fields": missing_fields,
        "ready_for_confirmation": ready_for_confirmation,
        "state": state,
        "location_validation": location_validation,
        "valid_departments": departments,
        "ai_analysis": ai_analysis,
        "vision_analysis": vision_analysis,
        "image_url": image_url,
        "llm_model": COMPLAINT_CHAT_MODEL,
        "llm_used": llm_used,
    }
