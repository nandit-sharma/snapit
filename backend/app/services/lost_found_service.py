import logging
import re
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException

from app.ai.lost_found_ai import (
    LOST_FOUND_CATEGORIES,
    analyze_lost_found_image,
    build_item_embedding_text,
    compute_hybrid_match_score,
    cosine_similarity,
    generate_embedding,
    parse_pgvector,
    run_lost_found_chat_turn,
)
from app.database.database import supabase

logger = logging.getLogger(__name__)

LOST_FOUND_BUCKET = "lost-found-images"
SIGNED_URL_TTL_SECONDS = 3600

VALID_ITEM_TYPES = {"lost", "found"}
ACTIVE_FOUND_STATUSES = {"open", "matched", "claimed"}
ACTIVE_LOST_STATUSES = {"open", "matched"}
MATCH_SCORE_THRESHOLD = 0.42
HIGH_MATCH_THRESHOLD = 0.75
DUPLICATE_SCORE_THRESHOLD = 0.86

ITEM_PUBLIC_COLUMNS = (
    "id, user_id, item_type, item_name, category, color, brand, description, "
    "distinctive_features, location, latitude, longitude, item_date, image_url, "
    "status, additional_details, created_at, updated_at"
)
ITEM_MATCH_COLUMNS = f"{ITEM_PUBLIC_COLUMNS}, embedding"


def get_lf_user_id(current_user: dict[str, Any]) -> str:
    """Lost & Found tables reference auth.users(id), stored in current_user['auth_user_id']."""
    return str(current_user.get("auth_user_id") or current_user["id"])


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def normalize_item_date(raw_date: Any) -> str:
    if not raw_date:
        return _utc_now_iso()
    s = str(raw_date).strip()
    if not s:
        return _utc_now_iso()
    low = s.lower()
    now = datetime.now(timezone.utc)
    if low in {"today", "just now", "now"}:
        return now.isoformat()
    if low == "yesterday":
        return datetime.fromtimestamp(now.timestamp() - 86400, tz=timezone.utc).isoformat()
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
            return f"{s}T12:00:00+00:00"
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    except Exception:
        return _utc_now_iso()


def extract_storage_path(image_ref: str | None) -> str | None:
    if not image_ref:
        return None
    val = str(image_ref).strip()
    if not val:
        return None
    if not val.startswith("http"):
        return val.lstrip("/")
    marker = f"/{LOST_FOUND_BUCKET}/"
    if marker in val:
        after = val.split(marker, 1)[1]
        return after.split("?", 1)[0].lstrip("/")
    return val


def sign_lost_found_image_url(image_ref: str | None) -> str | None:
    path = extract_storage_path(image_ref)
    if not path:
        return None
    if path.startswith("http"):
        return path
    try:
        res = supabase.storage.from_(LOST_FOUND_BUCKET).create_signed_url(
            path,
            SIGNED_URL_TTL_SECONDS,
        )
        if isinstance(res, dict):
            return res.get("signedURL") or res.get("signedUrl") or None
        return getattr(res, "signed_url", None) or getattr(res, "signedURL", None)
    except Exception:
        logger.exception("Failed to sign lost-found image path=%s", path)
        return None


def upload_lost_found_image(
    file_data: bytes,
    content_type: str | None,
    filename: str | None,
    auth_user_id: str,
) -> dict[str, str | None]:
    if not file_data:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty")
    if len(file_data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Image size must be 10 MB or smaller")

    ct = (content_type or "").lower()
    fn = (filename or "item.jpg").lower()
    if "png" in ct or fn.endswith(".png"):
        ext, final_ct = "png", "image/png"
    elif "webp" in ct or fn.endswith(".webp"):
        ext, final_ct = "webp", "image/webp"
    elif "jpeg" in ct or "jpg" in ct or fn.endswith((".jpg", ".jpeg")):
        ext, final_ct = "jpg", "image/jpeg"
    else:
        raise HTTPException(status_code=400, detail="Only JPEG, PNG, and WebP images are supported")

    storage_path = f"items/{auth_user_id}/{uuid.uuid4()}.{ext}"
    try:
        supabase.storage.from_(LOST_FOUND_BUCKET).upload(
            storage_path,
            file_data,
            {"content-type": final_ct},
        )
    except Exception as exc:
        logger.exception("Failed to upload image to %s", LOST_FOUND_BUCKET)
        raise HTTPException(status_code=500, detail="Failed to store item image") from exc

    signed_url = sign_lost_found_image_url(storage_path)
    return {
        "image_path": storage_path,
        "image_url": signed_url,
    }


def _fetch_users_map(auth_user_ids: list[str]) -> dict[str, dict[str, Any]]:
    unique_ids = [uid for uid in set(auth_user_ids) if uid]
    if not unique_ids:
        return {}
    try:
        res = (
            supabase.table("users")
            .select("id, auth_user_id, name, email, role")
            .in_("auth_user_id", unique_ids)
            .execute()
        )
        return {str(u["auth_user_id"]): u for u in (res.data or []) if u.get("auth_user_id")}
    except Exception:
        logger.exception("Failed to hydrate user profiles")
        return {}


def _format_item(
    row: dict[str, Any],
    users_map: dict[str, dict[str, Any]] | None = None,
    include_sensitive: bool = True,
    include_contact: bool | None = None,
) -> dict[str, Any]:
    item = dict(row)
    item.pop("embedding", None)
    raw_path = extract_storage_path(item.get("image_url"))
    item["image_path"] = raw_path
    item["image_url"] = sign_lost_found_image_url(raw_path)

    raw_details = dict(item.get("additional_details") or {})
    reveal_contact = include_sensitive if include_contact is None else include_contact
    contact_number = raw_details.get("contact_number")

    if not include_sensitive:
        safe_details = {
            k: v
            for k, v in raw_details.items()
            if k not in {"contact_number", "claim_contacts", "verified_claim"}
        }
        item["additional_details"] = safe_details
    else:
        item["additional_details"] = raw_details

    item["contact_number"] = contact_number if reveal_contact else None

    item["display_status"] = (
        raw_details.get("moderation_status")
        or raw_details.get("resolution_type")
        or item.get("status")
    )

    user_info = (users_map or {}).get(str(item.get("user_id")))
    if user_info and reveal_contact:
        item["reporter_name"] = user_info.get("name")
        item["reporter_email"] = user_info.get("email")
    elif user_info:
        item["reporter_name"] = user_info.get("name")

    if not include_sensitive:
        item["approximate_location"] = item.get("location") or "Campus Grounds"
        if item.get("latitude") is not None and item.get("longitude") is not None:
            item["latitude"] = round(float(item["latitude"]), 3)
            item["longitude"] = round(float(item["longitude"]), 3)
    else:
        item["approximate_location"] = item.get("location") or "Campus Grounds"

    return item


def _format_message(row: dict[str, Any]) -> dict[str, Any]:
    msg = dict(row)
    raw_path = extract_storage_path(msg.get("image_url"))
    msg["image_path"] = raw_path
    msg["image_url"] = sign_lost_found_image_url(raw_path)
    return msg


def create_chat(auth_user_id: str, intent: str | None = None) -> dict[str, Any]:
    clean_intent = intent if intent in {"lost", "found"} else None
    res = (
        supabase.table("lost_found_chats")
        .insert({"user_id": auth_user_id, "intent": clean_intent, "status": "active"})
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=500, detail="Failed to create chat session")
    return res.data[0]


def list_user_chats(auth_user_id: str) -> list[dict[str, Any]]:
    res = (
        supabase.table("lost_found_chats")
        .select("*")
        .eq("user_id", auth_user_id)
        .order("updated_at", desc=True)
        .limit(25)
        .execute()
    )
    return res.data or []


def get_chat_with_messages(chat_id: str, current_user: dict[str, Any]) -> dict[str, Any]:
    auth_uid = get_lf_user_id(current_user)
    chat_res = (
        supabase.table("lost_found_chats")
        .select("*")
        .eq("id", chat_id)
        .limit(1)
        .execute()
    )
    if not chat_res.data:
        raise HTTPException(status_code=404, detail="Chat session not found")
    chat = chat_res.data[0]

    if str(chat["user_id"]) != auth_uid and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="You do not have access to this chat")

    msg_res = (
        supabase.table("lost_found_messages")
        .select("*")
        .eq("chat_id", chat_id)
        .order("created_at", desc=False)
        .execute()
    )
    messages = [_format_message(m) for m in (msg_res.data or [])]

    latest_draft: dict[str, Any] = {}
    for m in reversed(msg_res.data or []):
        if isinstance(m.get("extracted_data"), dict) and m["extracted_data"]:
            latest_draft = dict(m["extracted_data"])
            break

    return {
        "chat": chat,
        "messages": messages,
        "extracted_data": latest_draft,
    }


def process_chat_message(
    auth_user_id: str,
    chat_id: str | None,
    message_text: str,
    file_data: bytes | None = None,
    content_type: str | None = None,
    filename: str | None = None,
    existing_image_path: str | None = None,
) -> dict[str, Any]:
    if not (message_text or "").strip() and not file_data and not existing_image_path:
        raise HTTPException(status_code=400, detail="Please enter a message or attach an image")

    if chat_id:
        chat_res = (
            supabase.table("lost_found_chats")
            .select("*")
            .eq("id", chat_id)
            .limit(1)
            .execute()
        )
        if not chat_res.data:
            raise HTTPException(status_code=404, detail="Chat session not found")
        chat = chat_res.data[0]
        if str(chat["user_id"]) != str(auth_user_id):
            raise HTTPException(status_code=403, detail="You do not have access to this chat")
    else:
        chat = create_chat(auth_user_id=auth_user_id, intent=None)
        chat_id = chat["id"]

    prev_res = (
        supabase.table("lost_found_messages")
        .select("*")
        .eq("chat_id", chat_id)
        .order("created_at", desc=False)
        .execute()
    )
    prev_messages = prev_res.data or []

    latest_draft: dict[str, Any] = {}
    prior_image_path: str | None = None
    for m in prev_messages:
        if m.get("image_url"):
            prior_image_path = extract_storage_path(m["image_url"])
        if isinstance(m.get("extracted_data"), dict) and m["extracted_data"]:
            latest_draft = dict(m["extracted_data"])

    uploaded_path = extract_storage_path(existing_image_path)
    vision_extraction: dict[str, Any] | None = None

    if file_data:
        upload_res = upload_lost_found_image(file_data, content_type, filename, auth_user_id)
        uploaded_path = upload_res["image_path"]
        hint_type = latest_draft.get("item_type") or chat.get("intent")
        try:
            vision_extraction = analyze_lost_found_image(file_data, hint_type=hint_type)
        except Exception:
            logger.exception("Qwen3-VL extraction failed during chat turn; continuing with text")
            vision_extraction = None

    effective_image_path = uploaded_path or prior_image_path
    has_image = bool(effective_image_path)

    user_msg_insert = {
        "chat_id": chat_id,
        "sender": "user",
        "message": (message_text or "").strip() or "(Uploaded an image)",
        "image_url": uploaded_path,
        "extracted_data": vision_extraction,
    }
    user_msg_res = supabase.table("lost_found_messages").insert(user_msg_insert).execute()
    saved_user_msg = _format_message(user_msg_res.data[0]) if user_msg_res.data else user_msg_insert

    turn_result = run_lost_found_chat_turn(
        history=prev_messages,
        current_draft=latest_draft,
        user_message=(message_text or "").strip(),
        vision_extraction=vision_extraction,
        has_image=has_image,
    )

    extracted_data = dict(turn_result["extracted_data"])
    if effective_image_path:
        extracted_data["image_path"] = effective_image_path
        extracted_data["image_url"] = sign_lost_found_image_url(effective_image_path)

    assistant_insert = {
        "chat_id": chat_id,
        "sender": "assistant",
        "message": turn_result["assistant_reply"],
        "image_url": None,
        "extracted_data": {
            k: v for k, v in extracted_data.items() if k != "image_url"
        },
    }
    assistant_res = supabase.table("lost_found_messages").insert(assistant_insert).execute()
    saved_assistant_msg = (
        _format_message(assistant_res.data[0]) if assistant_res.data else assistant_insert
    )

    detected_intent = turn_result["intent"]
    db_intent = detected_intent if detected_intent in {"lost", "found"} else chat.get("intent")
    if db_intent not in {"lost", "found"}:
        db_intent = None
    supabase.table("lost_found_chats").update(
        {"intent": db_intent, "updated_at": _utc_now_iso()}
    ).eq("id", chat_id).execute()

    return {
        "chat_id": chat_id,
        "intent": db_intent or "unknown",
        "user_message": saved_user_msg,
        "assistant_message": saved_assistant_msg,
        "extracted_data": extracted_data,
        "missing_fields": turn_result["missing_fields"],
        "ready_to_submit": turn_result["ready_to_submit"],
        "vision_analysis": vision_extraction,
    }


def _find_and_persist_matches_for_lost(lost_row: dict[str, Any]) -> list[dict[str, Any]]:
    found_res = (
        supabase.table("lost_found_items")
        .select(ITEM_MATCH_COLUMNS)
        .eq("item_type", "found")
        .in_("status", list(ACTIVE_FOUND_STATUSES))
        .execute()
    )
    candidates = found_res.data or []
    if not candidates:
        return []

    lost_vec = parse_pgvector(lost_row.get("embedding"))
    scored: list[tuple[float, str, dict[str, Any]]] = []

    for cand in candidates:
        if str(cand.get("user_id")) == str(lost_row.get("user_id")):
            continue
        cand_vec = parse_pgvector(cand.get("embedding"))
        vec_sim = cosine_similarity(lost_vec, cand_vec)
        score, reason = compute_hybrid_match_score(lost_row, cand, vector_similarity=vec_sim)
        if score >= MATCH_SCORE_THRESHOLD:
            scored.append((score, reason, cand))

    scored.sort(key=lambda x: x[0], reverse=True)
    top = scored[:10]
    if not top:
        return []

    users_map = _fetch_users_map([str(c["user_id"]) for _, _, c in top])
    results: list[dict[str, Any]] = []

    for score, reason, found_item in top:
        existing = (
            supabase.table("lost_found_matches")
            .select("*")
            .eq("lost_item_id", lost_row["id"])
            .eq("found_item_id", found_item["id"])
            .limit(1)
            .execute()
        )
        if existing.data:
            match_row = existing.data[0]
            supabase.table("lost_found_matches").update(
                {"match_score": score, "match_reason": reason}
            ).eq("id", match_row["id"]).execute()
            match_row["match_score"] = score
            match_row["match_reason"] = reason
        else:
            ins = (
                supabase.table("lost_found_matches")
                .insert(
                    {
                        "lost_item_id": lost_row["id"],
                        "found_item_id": found_item["id"],
                        "match_score": score,
                        "match_reason": reason,
                        "status": "pending",
                    }
                )
                .execute()
            )
            match_row = ins.data[0] if ins.data else {
                "lost_item_id": lost_row["id"],
                "found_item_id": found_item["id"],
                "match_score": score,
                "match_reason": reason,
                "status": "pending",
            }

        results.append(
            {
                **match_row,
                "match_percentage": round(float(score) * 100),
                "is_high_match": float(score) >= HIGH_MATCH_THRESHOLD,
                "is_confirmed": False,
                "disclaimer": "Potential AI match — verify details and initiate a claim before handover.",
                "found_item": _format_item(found_item, users_map, include_sensitive=False),
            }
        )

    if results and lost_row.get("status") == "open":
        supabase.table("lost_found_items").update({"status": "matched", "updated_at": _utc_now_iso()}).eq(
            "id", lost_row["id"]
        ).execute()

    return results


def _find_matches_and_duplicates_for_found(found_row: dict[str, Any]) -> dict[str, Any]:
    found_vec = parse_pgvector(found_row.get("embedding"))

    duplicates: list[dict[str, Any]] = []
    other_found = (
        supabase.table("lost_found_items")
        .select(ITEM_MATCH_COLUMNS)
        .eq("item_type", "found")
        .in_("status", list(ACTIVE_FOUND_STATUSES))
        .neq("id", found_row["id"])
        .execute()
    ).data or []

    for other in other_found:
        vec_sim = cosine_similarity(found_vec, parse_pgvector(other.get("embedding")))
        score, reason = compute_hybrid_match_score(found_row, other, vector_similarity=vec_sim)
        threshold = 0.80 if str(other.get("user_id")) == str(found_row.get("user_id")) else DUPLICATE_SCORE_THRESHOLD
        if score >= threshold:
            duplicates.append(
                {
                    "item_id": other["id"],
                    "item_name": other.get("item_name"),
                    "location": other.get("location"),
                    "similarity_percentage": round(score * 100),
                    "reason": reason,
                }
            )

    if duplicates:
        existing_details = dict(found_row.get("additional_details") or {})
        existing_details["possible_duplicate"] = True
        existing_details["duplicate_candidates"] = duplicates[:3]
        supabase.table("lost_found_items").update(
            {"additional_details": existing_details}
        ).eq("id", found_row["id"]).execute()

    open_lost = (
        supabase.table("lost_found_items")
        .select(ITEM_MATCH_COLUMNS)
        .eq("item_type", "lost")
        .in_("status", list(ACTIVE_LOST_STATUSES))
        .execute()
    ).data or []

    matched_lost: list[dict[str, Any]] = []
    for lost_item in open_lost:
        if str(lost_item.get("user_id")) == str(found_row.get("user_id")):
            continue
        vec_sim = cosine_similarity(found_vec, parse_pgvector(lost_item.get("embedding")))
        score, reason = compute_hybrid_match_score(lost_item, found_row, vector_similarity=vec_sim)
        if score >= MATCH_SCORE_THRESHOLD:
            existing = (
                supabase.table("lost_found_matches")
                .select("id")
                .eq("lost_item_id", lost_item["id"])
                .eq("found_item_id", found_row["id"])
                .limit(1)
                .execute()
            )
            if not existing.data:
                ins = (
                    supabase.table("lost_found_matches")
                    .insert(
                        {
                            "lost_item_id": lost_item["id"],
                            "found_item_id": found_row["id"],
                            "match_score": score,
                            "match_reason": reason,
                            "status": "pending",
                        }
                    )
                    .execute()
                )
                match_id = ins.data[0]["id"] if ins.data else None
                supabase.table("lost_found_items").update(
                    {"status": "matched", "updated_at": _utc_now_iso()}
                ).eq("id", lost_item["id"]).eq("status", "open").execute()
            else:
                match_id = existing.data[0]["id"]

            matched_lost.append(
                {
                    "match_id": match_id,
                    "lost_item_id": lost_item["id"],
                    "lost_item_name": lost_item.get("item_name"),
                    "lost_user_id": lost_item.get("user_id"),
                    "match_percentage": round(score * 100),
                    "is_high_match": score >= HIGH_MATCH_THRESHOLD or vec_sim >= HIGH_MATCH_THRESHOLD,
                    "match_reason": reason,
                }
            )

    matched_lost.sort(key=lambda x: x["match_percentage"], reverse=True)
    return {
        "possible_duplicates": duplicates[:3],
        "matched_lost_notifications": matched_lost[:10],
    }


def create_item_report(auth_user_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    item_type = str(payload.get("item_type") or "").strip().lower()
    if item_type not in VALID_ITEM_TYPES:
        raise HTTPException(status_code=400, detail="item_type must be 'lost' or 'found'")

    item_name = str(payload.get("item_name") or "").strip()
    if not item_name:
        raise HTTPException(status_code=400, detail="item_name is required")

    location = str(payload.get("location") or "").strip()
    if not location:
        raise HTTPException(status_code=400, detail="location is required")

    image_path = extract_storage_path(payload.get("image_path") or payload.get("image_url"))
    if item_type == "found" and not image_path and not payload.get("allow_without_image"):
        raise HTTPException(
            status_code=400,
            detail="A photograph is required when reporting a found item.",
        )

    category = str(payload.get("category") or "Other").strip()
    if category not in LOST_FOUND_CATEGORIES:
        category = "Other"

    color = str(payload.get("color") or "").strip()
    brand = str(payload.get("brand") or "").strip()
    distinctive = str(payload.get("distinctive_features") or "").strip()
    description = str(payload.get("description") or "").strip() or f"{color} {brand} {item_name}".strip()
    item_date = normalize_item_date(payload.get("item_date"))

    additional_details = dict(payload.get("additional_details") or {})
    contact_number = str(payload.get("contact_number") or "").strip()
    if contact_number:
        additional_details["contact_number"] = contact_number
    chat_id = payload.get("chat_id")
    if chat_id:
        additional_details["chat_id"] = chat_id

    embedding_text = build_item_embedding_text(
        {
            "item_name": item_name,
            "category": category,
            "color": color,
            "brand": brand,
            "distinctive_features": distinctive,
            "description": description,
            "location": location,
        }
    )

    embedding_vec: list[float] | None = None
    try:
        embedding_vec = generate_embedding(embedding_text)
    except Exception:
        logger.exception("nomic-embed-text embedding generation failed; item saved without vector")

    insert_data: dict[str, Any] = {
        "user_id": auth_user_id,
        "item_type": item_type,
        "item_name": item_name,
        "category": category,
        "color": color or None,
        "brand": brand or None,
        "description": description,
        "distinctive_features": distinctive or None,
        "location": location,
        "latitude": payload.get("latitude"),
        "longitude": payload.get("longitude"),
        "item_date": item_date,
        "image_url": image_path,
        "status": "open",
        "additional_details": additional_details,
    }
    if embedding_vec:
        insert_data["embedding"] = embedding_vec

    res = supabase.table("lost_found_items").insert(insert_data).execute()
    if not res.data:
        raise HTTPException(status_code=500, detail="Failed to save Lost & Found listing")

    saved_raw = res.data[0]
    if embedding_vec and "embedding" not in saved_raw:
        saved_raw["embedding"] = embedding_vec

    if chat_id:
        try:
            supabase.table("lost_found_chats").update(
                {"status": "completed", "intent": item_type, "updated_at": _utc_now_iso()}
            ).eq("id", chat_id).eq("user_id", auth_user_id).execute()
        except Exception:
            logger.exception("Could not mark chat_id=%s completed", chat_id)

    # Generate AI semantic match suggestions strictly for ADMIN review (never exposed directly to students).
    if item_type == "lost":
        suggested_matches = _find_and_persist_matches_for_lost(saved_raw)
        if suggested_matches:
            saved_raw["status"] = "matched"
    else:
        found_intel = _find_matches_and_duplicates_for_found(saved_raw)
        if found_intel.get("possible_duplicates"):
            refreshed = (
                supabase.table("lost_found_items")
                .select(ITEM_PUBLIC_COLUMNS)
                .eq("id", saved_raw["id"])
                .limit(1)
                .execute()
            )
            if refreshed.data:
                saved_raw = refreshed.data[0]

    users_map = _fetch_users_map([auth_user_id])
    return {
        "message": (
            f"{item_type.capitalize()} item submitted securely. "
            "Admin desk will review any AI-suggested matches before notifying the owner."
        ),
        "item": _format_item(saved_raw, users_map, include_sensitive=True),
        # Privacy guarantee: unapproved matches and other students' items are never returned on submit.
        "potential_matches": [],
        "possible_duplicates": [],
        "notified_lost_matches": [],
        "awaiting_admin_review": True,
    }


def list_found_items(
    search: str | None = None,
    category: str | None = None,
    color: str | None = None,
    limit: int = 50,
) -> list[dict[str, Any]]:
    query = (
        supabase.table("lost_found_items")
        .select(ITEM_PUBLIC_COLUMNS)
        .eq("item_type", "found")
        .in_("status", list(ACTIVE_FOUND_STATUSES))
        .order("created_at", desc=True)
        .limit(min(max(limit, 1), 100))
    )
    if category and category.lower() != "all":
        query = query.eq("category", category)

    rows = (query.execute()).data or []

    if color and color.strip():
        c_low = color.strip().lower()
        rows = [r for r in rows if c_low in str(r.get("color") or "").lower()]

    if search and search.strip():
        q = search.strip().lower()
        rows = [
            r
            for r in rows
            if q in str(r.get("item_name") or "").lower()
            or q in str(r.get("description") or "").lower()
            or q in str(r.get("brand") or "").lower()
            or q in str(r.get("color") or "").lower()
            or q in str(r.get("location") or "").lower()
            or q in str(r.get("category") or "").lower()
        ]

    users_map = _fetch_users_map([str(r["user_id"]) for r in rows])
    return [_format_item(r, users_map, include_sensitive=False) for r in rows]


def list_user_items(auth_user_id: str) -> dict[str, Any]:
    res = (
        supabase.table("lost_found_items")
        .select(ITEM_PUBLIC_COLUMNS)
        .eq("user_id", auth_user_id)
        .order("created_at", desc=True)
        .execute()
    )
    rows = res.data or []
    item_ids = [r["id"] for r in rows]

    match_counts: dict[str, int] = {}
    claim_counts: dict[str, int] = {}

    if item_ids:
        lost_ids = [r["id"] for r in rows if r["item_type"] == "lost"]
        found_ids = [r["id"] for r in rows if r["item_type"] == "found"]
        if lost_ids:
            # Students only count admin-approved matches ('confirmed').
            m_res = (
                supabase.table("lost_found_matches")
                .select("lost_item_id, status")
                .in_("lost_item_id", lost_ids)
                .eq("status", "confirmed")
                .execute()
            )
            for m in (m_res.data or []):
                lid = str(m["lost_item_id"])
                match_counts[lid] = match_counts.get(lid, 0) + 1
        if found_ids:
            c_res = (
                supabase.table("lost_found_claims")
                .select("item_id, status")
                .in_("item_id", found_ids)
                .execute()
            )
            for c in (c_res.data or []):
                fid = str(c["item_id"])
                claim_counts[fid] = claim_counts.get(fid, 0) + 1

    users_map = _fetch_users_map([auth_user_id])
    items = []
    for r in rows:
        fmt = _format_item(r, users_map, include_sensitive=True)
        fmt["match_count"] = match_counts.get(str(r["id"]), 0)
        fmt["claim_count"] = claim_counts.get(str(r["id"]), 0)
        items.append(fmt)

    return {
        "items": items,
        "lost_items": [i for i in items if i["item_type"] == "lost"],
        "found_items": [i for i in items if i["item_type"] == "found"],
    }


def get_item_detail(item_id: str, current_user: dict[str, Any]) -> dict[str, Any]:
    auth_uid = get_lf_user_id(current_user)
    res = (
        supabase.table("lost_found_items")
        .select(ITEM_PUBLIC_COLUMNS)
        .eq("id", item_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="Lost & Found item not found")

    raw = res.data[0]
    is_owner = str(raw["user_id"]) == auth_uid
    is_admin = current_user.get("role") == "admin"

    claims_query = supabase.table("lost_found_claims").select("*").eq("item_id", item_id)
    if not (is_owner or is_admin):
        claims_query = claims_query.eq("claimant_id", auth_uid)
    claims_rows = (claims_query.order("created_at", desc=True).execute()).data or []
    has_user_claimed = len(claims_rows) > 0

    # Privacy enforcement: non-admin students may ONLY access:
    # (1) items they raised themselves,
    # (2) a found item that an admin has explicitly approved as a match ('confirmed') for one of their lost items, or
    # (3) an item on which they already submitted a claim.
    if not is_admin and not is_owner and not has_user_claimed:
        has_approved_match = False
        if raw["item_type"] == "found":
            my_lost = (
                supabase.table("lost_found_items")
                .select("id")
                .eq("user_id", auth_uid)
                .eq("item_type", "lost")
                .execute()
            ).data or []
            my_lost_ids = [str(l["id"]) for l in my_lost]
            if my_lost_ids:
                approved_m = (
                    supabase.table("lost_found_matches")
                    .select("id")
                    .eq("found_item_id", item_id)
                    .in_("lost_item_id", my_lost_ids)
                    .eq("status", "confirmed")
                    .limit(1)
                    .execute()
                )
                has_approved_match = bool(approved_m.data)
        if not has_approved_match:
            raise HTTPException(
                status_code=403,
                detail="You can only view Lost & Found items you reported or matches approved by an admin.",
            )

    users_map = _fetch_users_map([str(raw["user_id"])])
    item = _format_item(
        raw,
        users_map,
        include_sensitive=(is_owner or is_admin),
        include_contact=(is_owner or is_admin or has_user_claimed),
    )

    matches: list[dict[str, Any]] = []
    if raw["item_type"] == "lost" and (is_owner or is_admin):
        m_query = (
            supabase.table("lost_found_matches")
            .select("*")
            .eq("lost_item_id", item_id)
        )
        # Students ONLY see admin-approved matches ('confirmed'); admins see pending & confirmed.
        if is_admin:
            m_query = m_query.neq("status", "rejected")
        else:
            m_query = m_query.eq("status", "confirmed")
        m_res = m_query.order("match_score", desc=True).execute()
        m_rows = m_res.data or []
        approved_meta_map = dict((raw.get("additional_details") or {}).get("approved_matches") or {})
        found_ids = [m["found_item_id"] for m in m_rows]
        found_map: dict[str, dict[str, Any]] = {}
        if found_ids:
            f_res = (
                supabase.table("lost_found_items")
                .select(ITEM_PUBLIC_COLUMNS)
                .in_("id", found_ids)
                .execute()
            )
            f_users = _fetch_users_map([str(f["user_id"]) for f in (f_res.data or [])])
            found_map = {
                str(f["id"]): _format_item(f, f_users, include_sensitive=is_admin)
                for f in (f_res.data or [])
            }
        for m in m_rows:
            meta = approved_meta_map.get(str(m["id"])) or {}
            matches.append(
                {
                    **m,
                    "match_percentage": round(float(m.get("match_score") or 0) * 100),
                    "is_high_match": float(m.get("match_score") or 0) >= HIGH_MATCH_THRESHOLD,
                    "is_confirmed": m.get("status") == "confirmed",
                    "admin_approved": m.get("status") == "confirmed",
                    "approval_note": meta.get("note"),
                    "approved_at": meta.get("approved_at"),
                    "disclaimer": "Admin-approved match — inspect details and initiate a claim to coordinate handover.",
                    "found_item": found_map.get(str(m["found_item_id"])),
                }
            )

    claim_contacts = dict((raw.get("additional_details") or {}).get("claim_contacts") or {})
    claimants_map = _fetch_users_map([str(c["claimant_id"]) for c in claims_rows])
    claims = []
    for c in claims_rows:
        cu = claimants_map.get(str(c["claimant_id"]), {})
        cid_str = str(c["id"])
        claims.append(
            {
                **c,
                "claimant_name": cu.get("name"),
                "claimant_email": cu.get("email") if (is_owner or is_admin) else None,
                "claimant_contact": claim_contacts.get(cid_str) if (is_owner or is_admin or str(c["claimant_id"]) == auth_uid) else None,
                "owner_contact": (raw.get("additional_details") or {}).get("contact_number") if (is_owner or is_admin or str(c["claimant_id"]) == auth_uid) else None,
            }
        )

    return {
        "item": item,
        "matches": matches,
        "claims": claims,
        "is_owner": is_owner,
    }


def get_user_matches_and_claims(auth_user_id: str) -> dict[str, Any]:
    my_items_res = (
        supabase.table("lost_found_items")
        .select(ITEM_PUBLIC_COLUMNS)
        .eq("user_id", auth_user_id)
        .execute()
    )
    my_items = my_items_res.data or []
    my_lost_map = {str(i["id"]): i for i in my_items if i["item_type"] == "lost"}
    my_found_map = {str(i["id"]): i for i in my_items if i["item_type"] == "found"}

    submitted_claims_rows = (
        supabase.table("lost_found_claims")
        .select("*")
        .eq("claimant_id", auth_user_id)
        .order("created_at", desc=True)
        .execute()
    ).data or []
    claimed_item_ids = {str(c["item_id"]) for c in submitted_claims_rows if c.get("status") in {"pending", "approved"}}

    potential_matches: list[dict[str, Any]] = []
    notifications: list[dict[str, Any]] = []

    if my_lost_map:
        # Privacy enforcement: students ONLY receive matches explicitly approved by an admin ('confirmed').
        m_res = (
            supabase.table("lost_found_matches")
            .select("*")
            .in_("lost_item_id", list(my_lost_map.keys()))
            .eq("status", "confirmed")
            .order("match_score", desc=True)
            .execute()
        )
        m_rows = m_res.data or []
        found_ids = [m["found_item_id"] for m in m_rows]
        found_map: dict[str, dict[str, Any]] = {}
        if found_ids:
            f_res = (
                supabase.table("lost_found_items")
                .select(ITEM_PUBLIC_COLUMNS)
                .in_("id", found_ids)
                .execute()
            )
            f_users = _fetch_users_map([str(f["user_id"]) for f in (f_res.data or [])])
            found_map = {
                str(f["id"]): _format_item(
                    f,
                    f_users,
                    include_sensitive=False,
                    include_contact=(str(f["id"]) in claimed_item_ids),
                )
                for f in (f_res.data or [])
            }

        for m in m_rows:
            lost_raw = my_lost_map.get(str(m["lost_item_id"]))
            found_item = found_map.get(str(m["found_item_id"]))
            if not found_item:
                continue
            has_claim = str(found_item["id"]) in claimed_item_ids
            approved_meta_map = dict(((lost_raw or {}).get("additional_details") or {}).get("approved_matches") or {})
            meta = approved_meta_map.get(str(m["id"])) or {}
            score_val = float(m.get("match_score") or 0)
            entry = {
                **m,
                "status": "claim_initiated" if has_claim else "confirmed",
                "match_percentage": round(score_val * 100),
                "is_high_match": score_val >= HIGH_MATCH_THRESHOLD,
                "is_confirmed": True,
                "admin_approved": True,
                "approval_note": meta.get("note"),
                "approved_at": meta.get("approved_at"),
                "disclaimer": "Admin-approved match — inspect details and initiate a claim to coordinate handover.",
                "lost_item": _format_item(lost_raw, None, include_sensitive=True) if lost_raw else None,
                "found_item": found_item,
            }
            potential_matches.append(entry)
            if (
                not has_claim
                and lost_raw
                and lost_raw.get("status") in ACTIVE_LOST_STATUSES
            ):
                notifications.append(
                    {
                        "match_id": m["id"],
                        "notification_role": "lost_owner",
                        "is_high_match": score_val >= HIGH_MATCH_THRESHOLD,
                        "lost_item_id": lost_raw["id"],
                        "lost_item_name": lost_raw.get("item_name"),
                        "found_item_id": found_item["id"],
                        "found_item_name": found_item.get("item_name"),
                        "match_percentage": entry["match_percentage"],
                        "created_at": meta.get("approved_at") or m.get("created_at"),
                    }
                )

    # Privacy enforcement: Do NOT notify found-item reporters about unapproved matches or other users' lost items.

    received_claims_rows: list[dict[str, Any]] = []
    if my_found_map:
        received_claims_rows = (
            supabase.table("lost_found_claims")
            .select("*")
            .in_("item_id", list(my_found_map.keys()))
            .order("created_at", desc=True)
            .execute()
        ).data or []

    related_item_ids = list({c["item_id"] for c in submitted_claims_rows + received_claims_rows})
    related_items_raw_map: dict[str, dict[str, Any]] = {}
    related_items_map: dict[str, dict[str, Any]] = {}
    if related_item_ids:
        ri_res = (
            supabase.table("lost_found_items")
            .select(ITEM_PUBLIC_COLUMNS)
            .in_("id", related_item_ids)
            .execute()
        )
        ri_users = _fetch_users_map([str(r["user_id"]) for r in (ri_res.data or [])])
        for r in (ri_res.data or []):
            related_items_raw_map[str(r["id"])] = r
            is_mine_or_claimed = str(r["id"]) in my_found_map or str(r["id"]) in claimed_item_ids
            related_items_map[str(r["id"])] = _format_item(
                r,
                ri_users,
                include_sensitive=(str(r["id"]) in my_found_map),
                include_contact=is_mine_or_claimed,
            )

    claimant_users = _fetch_users_map([str(c["claimant_id"]) for c in received_claims_rows])

    my_claims = []
    for c in submitted_claims_rows:
        raw_item = related_items_raw_map.get(str(c["item_id"]), {})
        raw_details = dict(raw_item.get("additional_details") or {})
        claim_contacts = dict(raw_details.get("claim_contacts") or {})
        my_claims.append(
            {
                **c,
                "owner_contact": raw_details.get("contact_number"),
                "claimant_contact": claim_contacts.get(str(c["id"])),
                "item": related_items_map.get(str(c["item_id"])),
            }
        )

    incoming_claims = []
    for c in received_claims_rows:
        raw_item = related_items_raw_map.get(str(c["item_id"]), {})
        raw_details = dict(raw_item.get("additional_details") or {})
        claim_contacts = dict(raw_details.get("claim_contacts") or {})
        incoming_claims.append(
            {
                **c,
                "claimant_name": claimant_users.get(str(c["claimant_id"]), {}).get("name"),
                "claimant_contact": claim_contacts.get(str(c["id"])),
                "owner_contact": raw_details.get("contact_number"),
                "item": related_items_map.get(str(c["item_id"])),
            }
        )

    return {
        "potential_matches": potential_matches,
        "notifications": notifications,
        "my_claims": my_claims,
        "incoming_claims": incoming_claims,
    }


def refresh_matches_for_lost_item(item_id: str, current_user: dict[str, Any]) -> list[dict[str, Any]]:
    auth_uid = get_lf_user_id(current_user)
    res = (
        supabase.table("lost_found_items")
        .select(ITEM_MATCH_COLUMNS)
        .eq("id", item_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="Item not found")
    row = res.data[0]
    if str(row["user_id"]) != auth_uid and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized")
    if row["item_type"] != "lost":
        raise HTTPException(status_code=400, detail="Matching search applies to lost items")
    return _find_and_persist_matches_for_lost(row)


def submit_ownership_claim(
    item_id: str,
    claimant_auth_id: str,
    claim_description: str,
    contact_number: str | None = None,
    match_id: str | None = None,
) -> dict[str, Any]:
    desc = (claim_description or "").strip()
    if len(desc) < 10:
        raise HTTPException(
            status_code=400,
            detail="Please provide a clear ownership description (at least 10 characters).",
        )

    item_res = (
        supabase.table("lost_found_items")
        .select(ITEM_PUBLIC_COLUMNS)
        .eq("id", item_id)
        .limit(1)
        .execute()
    )
    if not item_res.data:
        raise HTTPException(status_code=404, detail="Item not found")
    item = item_res.data[0]

    if item["item_type"] != "found":
        raise HTTPException(status_code=400, detail="Ownership claims can only be submitted for found items")
    if item["status"] in {"resolved", "closed"}:
        raise HTTPException(status_code=400, detail=f"This item is already {item['status']} and cannot be claimed")
    if str(item["user_id"]) == str(claimant_auth_id):
        raise HTTPException(status_code=400, detail="You cannot submit an ownership claim on your own found report")

    # Privacy enforcement: students may only claim found items that an admin has approved & matched to their lost report.
    my_lost = (
        supabase.table("lost_found_items")
        .select("id")
        .eq("user_id", claimant_auth_id)
        .eq("item_type", "lost")
        .execute()
    ).data or []
    my_lost_ids = [str(l["id"]) for l in my_lost]
    approved_match = None
    if my_lost_ids:
        am_res = (
            supabase.table("lost_found_matches")
            .select("id")
            .eq("found_item_id", item_id)
            .in_("lost_item_id", my_lost_ids)
            .eq("status", "confirmed")
            .limit(1)
            .execute()
        )
        approved_match = am_res.data[0] if am_res.data else None
    if not approved_match:
        raise HTTPException(
            status_code=403,
            detail="Claims can only be submitted after an admin approves and sends you this match.",
        )

    existing_claim = (
        supabase.table("lost_found_claims")
        .select("id, status")
        .eq("item_id", item_id)
        .eq("claimant_id", claimant_auth_id)
        .eq("status", "pending")
        .limit(1)
        .execute()
    )
    if existing_claim.data:
        raise HTTPException(status_code=409, detail="You already have a pending claim for this item")

    claim_res = (
        supabase.table("lost_found_claims")
        .insert(
            {
                "item_id": item_id,
                "claimant_id": claimant_auth_id,
                "claim_description": desc,
                "status": "pending",
            }
        )
        .execute()
    )
    if not claim_res.data:
        raise HTTPException(status_code=500, detail="Failed to submit ownership claim")

    claim_row = claim_res.data[0]
    clean_contact = (contact_number or "").strip()
    details = dict(item.get("additional_details") or {})
    if clean_contact:
        claim_contacts = dict(details.get("claim_contacts") or {})
        claim_contacts[str(claim_row["id"])] = clean_contact
        details["claim_contacts"] = claim_contacts

    update_fields: dict[str, Any] = {
        "additional_details": details,
        "updated_at": _utc_now_iso(),
    }
    if item["status"] in {"open", "matched"}:
        update_fields["status"] = "claimed"

    supabase.table("lost_found_items").update(update_fields).eq("id", item_id).execute()

    return {
        "message": "Ownership claim submitted for verification",
        "claim": {
            **claim_row,
            "claimant_contact": clean_contact or None,
            "owner_contact": details.get("contact_number"),
        },
    }


def resolve_user_item(
    item_id: str,
    current_user: dict[str, Any],
    resolution_type: str,
) -> dict[str, Any]:
    if resolution_type not in {"recovered", "returned", "closed"}:
        raise HTTPException(status_code=400, detail="Status must be recovered, returned, or closed")

    auth_uid = get_lf_user_id(current_user)
    item_res = (
        supabase.table("lost_found_items")
        .select(ITEM_PUBLIC_COLUMNS)
        .eq("id", item_id)
        .limit(1)
        .execute()
    )
    if not item_res.data:
        raise HTTPException(status_code=404, detail="Item not found")
    item = item_res.data[0]

    is_owner = str(item["user_id"]) == auth_uid
    is_admin = current_user.get("role") == "admin"
    if not (is_owner or is_admin):
        raise HTTPException(status_code=403, detail="Only the listing owner or admin can resolve this item")

    db_status = "closed" if resolution_type == "closed" else "resolved"
    details = dict(item.get("additional_details") or {})
    details["resolution_type"] = resolution_type
    details["resolved_at"] = _utc_now_iso()

    updated = (
        supabase.table("lost_found_items")
        .update(
            {
                "status": db_status,
                "additional_details": details,
                "updated_at": _utc_now_iso(),
            }
        )
        .eq("id", item_id)
        .execute()
    )
    if not updated.data:
        raise HTTPException(status_code=500, detail="Failed to update item status")

    users_map = _fetch_users_map([str(updated.data[0]["user_id"])])
    return _format_item(updated.data[0], users_map, include_sensitive=True)


def dismiss_match(match_id: str, current_user: dict[str, Any]) -> dict[str, Any]:
    auth_uid = get_lf_user_id(current_user)
    m_res = (
        supabase.table("lost_found_matches")
        .select("*")
        .eq("id", match_id)
        .limit(1)
        .execute()
    )
    if not m_res.data:
        raise HTTPException(status_code=404, detail="Match not found")
    m = m_res.data[0]

    lost_res = (
        supabase.table("lost_found_items")
        .select("user_id")
        .eq("id", m["lost_item_id"])
        .limit(1)
        .execute()
    )
    if not lost_res.data:
        raise HTTPException(status_code=404, detail="Associated lost item not found")
    if str(lost_res.data[0]["user_id"]) != auth_uid and current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Not authorized to dismiss this match")
    if current_user.get("role") != "admin" and m.get("status") != "confirmed":
        raise HTTPException(status_code=403, detail="Only admin-approved matches can be dismissed by students")

    upd = (
        supabase.table("lost_found_matches")
        .update({"status": "rejected"})
        .eq("id", match_id)
        .execute()
    )
    return upd.data[0] if upd.data else {**m, "status": "rejected"}


# ---------------------------------------------------------------------------
# Admin Lost & Found Operations
# ---------------------------------------------------------------------------

def admin_list_items(
    status: str | None = None,
    item_type: str | None = None,
    flagged_only: bool = False,
) -> list[dict[str, Any]]:
    query = (
        supabase.table("lost_found_items")
        .select(ITEM_PUBLIC_COLUMNS)
        .order("created_at", desc=True)
        .limit(150)
    )
    if status and status != "all":
        query = query.eq("status", status)
    if item_type and item_type != "all":
        query = query.eq("item_type", item_type)

    rows = (query.execute()).data or []
    if flagged_only:
        rows = [
            r
            for r in rows
            if (r.get("additional_details") or {}).get("moderation_status") in {"flagged", "duplicate"}
            or bool((r.get("additional_details") or {}).get("possible_duplicate"))
        ]

    users_map = _fetch_users_map([str(r["user_id"]) for r in rows])
    return [_format_item(r, users_map, include_sensitive=True) for r in rows]


def admin_review_item(
    item_id: str,
    action: str,
    note: str | None,
    admin_auth_id: str,
) -> dict[str, Any]:
    action_to_db_status = {
        "approve": "open",
        "flag_fraud": "closed",
        "mark_duplicate": "closed",
        "close": "closed",
        "mark_returned": "resolved",
    }
    if action not in action_to_db_status:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid action. Choose from: {', '.join(sorted(action_to_db_status))}",
        )

    existing = (
        supabase.table("lost_found_items")
        .select(ITEM_PUBLIC_COLUMNS)
        .eq("id", item_id)
        .limit(1)
        .execute()
    )
    if not existing.data:
        raise HTTPException(status_code=404, detail="Item not found")

    details = dict(existing.data[0].get("additional_details") or {})
    details["admin_review"] = {
        "action": action,
        "note": note,
        "reviewed_by": admin_auth_id,
        "reviewed_at": _utc_now_iso(),
    }
    if action == "approve":
        details.pop("moderation_status", None)
        details["possible_duplicate"] = False
    elif action == "flag_fraud":
        details["moderation_status"] = "flagged"
    elif action == "mark_duplicate":
        details["moderation_status"] = "duplicate"
    elif action == "mark_returned":
        details["resolution_type"] = "returned"

    upd = (
        supabase.table("lost_found_items")
        .update(
            {
                "status": action_to_db_status[action],
                "additional_details": details,
                "updated_at": _utc_now_iso(),
            }
        )
        .eq("id", item_id)
        .execute()
    )
    if not upd.data:
        raise HTTPException(status_code=500, detail="Failed to update item")

    users_map = _fetch_users_map([str(upd.data[0]["user_id"])])
    return _format_item(upd.data[0], users_map, include_sensitive=True)


def admin_list_claims(status: str | None = None) -> list[dict[str, Any]]:
    query = supabase.table("lost_found_claims").select("*").order("created_at", desc=True).limit(150)
    if status and status != "all":
        query = query.eq("status", status)
    claims = (query.execute()).data or []
    if not claims:
        return []

    item_ids = list({str(c["item_id"]) for c in claims})
    items_res = (
        supabase.table("lost_found_items")
        .select(ITEM_PUBLIC_COLUMNS)
        .in_("id", item_ids)
        .execute()
    )
    item_rows = items_res.data or []
    user_ids = [str(c["claimant_id"]) for c in claims] + [str(i["user_id"]) for i in item_rows]
    users_map = _fetch_users_map(user_ids)
    items_map = {
        str(i["id"]): _format_item(i, users_map, include_sensitive=True)
        for i in item_rows
    }

    result = []
    for c in claims:
        claimant = users_map.get(str(c["claimant_id"]), {})
        result.append(
            {
                **c,
                "claimant_name": claimant.get("name"),
                "claimant_email": claimant.get("email"),
                "item": items_map.get(str(c["item_id"])),
            }
        )
    return result


def admin_verify_claim(
    claim_id: str,
    decision: str,
    note: str | None,
    admin_auth_id: str,
) -> dict[str, Any]:
    if decision not in {"approve", "reject"}:
        raise HTTPException(status_code=400, detail="Decision must be 'approve' or 'reject'")

    c_res = (
        supabase.table("lost_found_claims")
        .select("*")
        .eq("id", claim_id)
        .limit(1)
        .execute()
    )
    if not c_res.data:
        raise HTTPException(status_code=404, detail="Claim not found")
    claim = c_res.data[0]
    item_id = claim["item_id"]

    new_claim_status = "approved" if decision == "approve" else "rejected"
    upd_claim = (
        supabase.table("lost_found_claims")
        .update({"status": new_claim_status, "updated_at": _utc_now_iso()})
        .eq("id", claim_id)
        .execute()
    )

    if decision == "approve":
        supabase.table("lost_found_claims").update(
            {"status": "rejected", "updated_at": _utc_now_iso()}
        ).eq("item_id", item_id).eq("status", "pending").neq("id", claim_id).execute()

        item_res = (
            supabase.table("lost_found_items")
            .select("additional_details")
            .eq("id", item_id)
            .limit(1)
            .execute()
        )
        details = dict((item_res.data[0].get("additional_details") if item_res.data else None) or {})
        details["resolution_type"] = "returned"
        details["verified_claim"] = {
            "claim_id": claim_id,
            "claimant_id": claim["claimant_id"],
            "verified_by": admin_auth_id,
            "note": note,
            "verified_at": _utc_now_iso(),
        }
        supabase.table("lost_found_items").update(
            {
                "status": "resolved",
                "additional_details": details,
                "updated_at": _utc_now_iso(),
            }
        ).eq("id", item_id).execute()

        matches_res = (
            supabase.table("lost_found_matches")
            .select("id, lost_item_id")
            .eq("found_item_id", item_id)
            .execute()
        )
        for m in (matches_res.data or []):
            # Confirm the match belonging to the approved claimant's lost item
            lost_res = (
                supabase.table("lost_found_items")
                .select("id, user_id, additional_details")
                .eq("id", m["lost_item_id"])
                .limit(1)
                .execute()
            )
            lost_row = lost_res.data[0] if lost_res.data else None
            if lost_row and str(lost_row["user_id"]) == str(claim["claimant_id"]):
                supabase.table("lost_found_matches").update({"status": "confirmed"}).eq("id", m["id"]).execute()
                l_details = dict(lost_row.get("additional_details") or {})
                l_details["resolution_type"] = "recovered"
                supabase.table("lost_found_items").update(
                    {
                        "status": "resolved",
                        "additional_details": l_details,
                        "updated_at": _utc_now_iso(),
                    }
                ).eq("id", lost_row["id"]).execute()
            else:
                supabase.table("lost_found_matches").update({"status": "rejected"}).eq("id", m["id"]).execute()
    else:
        remaining = (
            supabase.table("lost_found_claims")
            .select("id")
            .eq("item_id", item_id)
            .in_("status", ["pending", "approved"])
            .execute()
        )
        if not remaining.data:
            supabase.table("lost_found_items").update(
                {"status": "open", "updated_at": _utc_now_iso()}
            ).eq("id", item_id).eq("status", "claimed").execute()

    return {
        "message": f"Claim {new_claim_status}",
        "claim": upd_claim.data[0] if upd_claim.data else {**claim, "status": new_claim_status},
    }


def admin_list_matches(status: str | None = None) -> list[dict[str, Any]]:
    """Return AI-suggested Lost ↔ Found semantic match combinations for admin review."""
    query = (
        supabase.table("lost_found_matches")
        .select("*")
        .order("match_score", desc=True)
        .limit(200)
    )
    if status and status != "all":
        if status not in {"pending", "confirmed", "rejected"}:
            raise HTTPException(status_code=400, detail="Invalid match status filter")
        query = query.eq("status", status)

    rows = (query.execute()).data or []
    if not rows:
        return []

    item_ids: set[str] = set()
    for m in rows:
        if m.get("lost_item_id"):
            item_ids.add(str(m["lost_item_id"]))
        if m.get("found_item_id"):
            item_ids.add(str(m["found_item_id"]))

    items_raw: list[dict[str, Any]] = []
    if item_ids:
        items_raw = (
            supabase.table("lost_found_items")
            .select(ITEM_PUBLIC_COLUMNS)
            .in_("id", list(item_ids))
            .execute()
        ).data or []

    users_map = _fetch_users_map([str(i["user_id"]) for i in items_raw])
    items_map = {
        str(i["id"]): _format_item(i, users_map, include_sensitive=True)
        for i in items_raw
    }
    raw_map = {str(i["id"]): i for i in items_raw}

    result = []
    for m in rows:
        lost_raw = raw_map.get(str(m["lost_item_id"])) or {}
        approved_meta = dict((lost_raw.get("additional_details") or {}).get("approved_matches") or {}).get(
            str(m["id"])
        ) or {}
        score_val = float(m.get("match_score") or 0)
        result.append(
            {
                **m,
                "match_percentage": round(score_val * 100),
                "is_high_match": score_val >= HIGH_MATCH_THRESHOLD,
                "is_confirmed": m.get("status") == "confirmed",
                "admin_approved": m.get("status") == "confirmed",
                "approval_note": approved_meta.get("note"),
                "approved_at": approved_meta.get("approved_at"),
                "approved_by": approved_meta.get("approved_by"),
                "disclaimer": "AI-suggested semantic combination — review before sending to student.",
                "lost_item": items_map.get(str(m["lost_item_id"])),
                "found_item": items_map.get(str(m["found_item_id"])),
            }
        )
    return result


def admin_review_match(
    match_id: str,
    decision: str,
    note: str | None,
    admin_auth_id: str,
) -> dict[str, Any]:
    """
    Admin approves or rejects an AI-suggested Lost ↔ Found combination.
    - approve -> status='confirmed' (sent & visible to the lost-item student owner)
    - reject  -> status='rejected'  (stays hidden from students)
    """
    if decision not in {"approve", "reject"}:
        raise HTTPException(status_code=400, detail="Decision must be 'approve' or 'reject'")

    m_res = (
        supabase.table("lost_found_matches")
        .select("*")
        .eq("id", match_id)
        .limit(1)
        .execute()
    )
    if not m_res.data:
        raise HTTPException(status_code=404, detail="Match not found")
    match = m_res.data[0]

    new_status = "confirmed" if decision == "approve" else "rejected"
    now_iso = _utc_now_iso()
    clean_note = (note or "").strip() or None

    upd = (
        supabase.table("lost_found_matches")
        .update({"status": new_status})
        .eq("id", match_id)
        .execute()
    )
    updated_match = upd.data[0] if upd.data else {**match, "status": new_status}

    # Audit approval metadata on the lost item without altering DB schema
    lost_res = (
        supabase.table("lost_found_items")
        .select("id, additional_details")
        .eq("id", match["lost_item_id"])
        .limit(1)
        .execute()
    )
    if lost_res.data:
        details = dict(lost_res.data[0].get("additional_details") or {})
        approved_map = dict(details.get("approved_matches") or {})
        if decision == "approve":
            approved_map[str(match_id)] = {
                "approved_by": admin_auth_id,
                "approved_at": now_iso,
                "note": clean_note,
            }
            details["approved_matches"] = approved_map
        else:
            rejected_map = dict(details.get("rejected_matches") or {})
            rejected_map[str(match_id)] = {
                "rejected_by": admin_auth_id,
                "rejected_at": now_iso,
                "note": clean_note,
            }
            details["rejected_matches"] = rejected_map
            approved_map.pop(str(match_id), None)
            details["approved_matches"] = approved_map

        supabase.table("lost_found_items").update(
            {"additional_details": details, "updated_at": now_iso}
        ).eq("id", match["lost_item_id"]).execute()

    return {
        "message": (
            "Match approved and sent to the student who reported the lost item."
            if decision == "approve"
            else "Match suggestion rejected and hidden from student."
        ),
        "match": {
            **updated_match,
            "match_percentage": round(float(updated_match.get("match_score") or 0) * 100),
            "admin_approved": new_status == "confirmed",
            "approval_note": clean_note if decision == "approve" else None,
            "approved_at": now_iso if decision == "approve" else None,
        },
    }


def admin_get_summary() -> dict[str, int]:
    items = (
        supabase.table("lost_found_items")
        .select("item_type, status, additional_details")
        .execute()
    ).data or []
    claims = (supabase.table("lost_found_claims").select("status").execute()).data or []
    matches = (supabase.table("lost_found_matches").select("status").execute()).data or []

    return {
        "total_items": len(items),
        "open_lost": sum(1 for i in items if i["item_type"] == "lost" and i["status"] in ACTIVE_LOST_STATUSES),
        "open_found": sum(1 for i in items if i["item_type"] == "found" and i["status"] in ACTIVE_FOUND_STATUSES),
        "flagged_or_duplicate": sum(
            1
            for i in items
            if (i.get("additional_details") or {}).get("moderation_status") in {"flagged", "duplicate"}
            or bool((i.get("additional_details") or {}).get("possible_duplicate"))
        ),
        "resolved_items": sum(1 for i in items if i["status"] in {"resolved", "closed"}),
        "pending_claims": sum(1 for c in claims if c["status"] == "pending"),
        "pending_matches": sum(1 for m in matches if m["status"] == "pending"),
        "approved_matches": sum(1 for m in matches if m["status"] == "confirmed"),
    }
