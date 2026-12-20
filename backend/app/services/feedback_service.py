"""
Human-in-the-Loop (HITL) Feedback Service for SnapIT.

Handles:
- HMAC-SHA256 signing & verification of server-generated AI predictions
  (prevents client tampering with original predictions, model name, or inference time)
- Automatic diffing between original AI predictions and student-edited details
- CRUD & ownership checks for:
  - ai_feedback
  - resolution_feedback
  - lost_found_feedback
- Admin-only verification workflows with authoritative admin corrections
- Analytics computed strictly from verified records (for accuracy & match precision)
  with explicit insufficient-data handling
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import uuid
from datetime import datetime, timezone
from statistics import median
from typing import Any

from fastapi import HTTPException

from app.ai.vision import MODEL as DEFAULT_VISION_MODEL
from app.config import SUPABASE_KEY
from app.database.database import supabase

logger = logging.getLogger(__name__)

VALID_FEEDBACK_RATINGS = {"correct", "partially_correct", "incorrect"}
VALID_VERIFICATION_STATUSES = {"pending", "verified", "rejected"}
VALID_SEVERITIES = {"low", "medium", "high", "critical"}
ANALYSIS_TOKEN_MAX_AGE_SECONDS = 60 * 60 * 24  # 24 hours
MIN_CONFIDENT_SAMPLE_SIZE = 5


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _signing_secret() -> bytes:
    raw = os.getenv("FEEDBACK_SIGNING_SECRET") or SUPABASE_KEY or ""
    if not raw:
        raise RuntimeError("Missing server secret for signing AI predictions")
    return hashlib.sha256(f"snapit-hitl-v1:{raw}".encode("utf-8")).digest()


def _is_valid_uuid(value: str | None) -> bool:
    if not value or not isinstance(value, str):
        return False
    try:
        uuid.UUID(value)
        return True
    except ValueError:
        return False


def _ensure_uuid(value: str, field_name: str = "id") -> str:
    if not _is_valid_uuid(value):
        raise HTTPException(status_code=400, detail=f"Invalid {field_name} format")
    return value


def _norm_text(value: Any) -> str:
    if value is None:
        return ""
    return " ".join(str(value).strip().split()).lower()


def _clean_text(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


# ---------------------------------------------------------------------------
# Prediction Snapshot & HMAC Token Signing / Verification
# ---------------------------------------------------------------------------

def build_original_prediction(
    ai_analysis: dict[str, Any],
    department_id: str | None = None,
    department_name: str | None = None,
) -> dict[str, Any]:
    """Extract a canonical, normalized prediction snapshot from an AI analysis dict."""
    if not isinstance(ai_analysis, dict):
        ai_analysis = {}

    agent_decisions = ai_analysis.get("agent_decisions")
    resolved_dept_name = (
        department_name
        or (agent_decisions.get("department") if isinstance(agent_decisions, dict) else None)
        or ai_analysis.get("category")
        or "General Maintenance"
    )
    resolved_severity = str(ai_analysis.get("severity") or "medium").lower().strip()
    if resolved_severity not in VALID_SEVERITIES:
        resolved_severity = "medium"

    return {
        "issue": _clean_text(ai_analysis.get("issue") or ai_analysis.get("issue_type")),
        "category": _clean_text(ai_analysis.get("category") or resolved_dept_name),
        "department_id": str(department_id) if department_id else None,
        "department_name": _clean_text(resolved_dept_name),
        "severity": resolved_severity,
        "description": _clean_text(ai_analysis.get("description")),
        "confidence": ai_analysis.get("confidence"),
        "agent_decisions": agent_decisions if isinstance(agent_decisions, dict) else None,
    }


def create_analysis_token(
    user_id: str,
    image_url: str,
    original_prediction: dict[str, Any],
    model_name: str,
    inference_time_ms: int | None,
) -> str:
    """Create a tamper-evident HMAC-SHA256 token binding server AI output to the user & image."""
    payload = {
        "user_id": str(user_id),
        "image_url": str(image_url),
        "original_prediction": original_prediction,
        "model_name": str(model_name or DEFAULT_VISION_MODEL),
        "inference_time_ms": int(inference_time_ms) if inference_time_ms is not None else None,
        "iat": int(datetime.now(timezone.utc).timestamp()),
    }
    raw_bytes = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    body_b64 = base64.urlsafe_b64encode(raw_bytes).rstrip(b"=").decode("ascii")
    sig = hmac.new(_signing_secret(), body_b64.encode("ascii"), hashlib.sha256).digest()
    sig_b64 = base64.urlsafe_b64encode(sig).rstrip(b"=").decode("ascii")
    return f"{body_b64}.{sig_b64}"


def verify_analysis_token(
    token: str,
    expected_user_id: str,
    expected_image_url: str,
) -> dict[str, Any]:
    """Verify HMAC signature, expiration, user ownership, and image URL binding."""
    if not isinstance(token, str) or "." not in token:
        raise HTTPException(status_code=400, detail="Invalid AI analysis token")

    parts = token.split(".")
    if len(parts) != 2:
        raise HTTPException(status_code=400, detail="Malformed AI analysis token")

    body_b64, sig_b64 = parts
    expected_sig = hmac.new(_signing_secret(), body_b64.encode("ascii"), hashlib.sha256).digest()
    expected_sig_b64 = base64.urlsafe_b64encode(expected_sig).rstrip(b"=").decode("ascii")

    if not hmac.compare_digest(sig_b64, expected_sig_b64):
        raise HTTPException(status_code=400, detail="AI analysis token signature mismatch")

    try:
        padding = "=" * (-len(body_b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(body_b64 + padding).decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Corrupted AI analysis token") from exc

    now_ts = int(datetime.now(timezone.utc).timestamp())
    iat = payload.get("iat")
    if not isinstance(iat, int) or (now_ts - iat) > ANALYSIS_TOKEN_MAX_AGE_SECONDS or (iat - now_ts) > 300:
        raise HTTPException(status_code=400, detail="AI analysis token expired; please re-analyze the image")

    if str(payload.get("user_id")) != str(expected_user_id):
        raise HTTPException(status_code=403, detail="AI analysis token does not belong to this user")

    if str(payload.get("image_url")) != str(expected_image_url):
        raise HTTPException(status_code=400, detail="AI analysis token does not match the uploaded image")

    return payload


# ---------------------------------------------------------------------------
# Diff Computation
# ---------------------------------------------------------------------------

def compute_prediction_diff(
    original_prediction: dict[str, Any],
    final_issue_type: str,
    final_department_id: str | None,
    final_department_name: str | None,
    final_severity: str,
    final_description: str,
) -> dict[str, Any] | None:
    """
    Compare original AI prediction with student-submitted values.
    Returns structured diff JSONB or None if no field was modified.
    """
    orig_issue = _clean_text(original_prediction.get("issue") or original_prediction.get("issue_type"))
    orig_dept_id = original_prediction.get("department_id")
    orig_dept_name = _clean_text(
        original_prediction.get("department_name") or original_prediction.get("category")
    )
    orig_severity = _clean_text(original_prediction.get("severity")).lower()
    orig_desc = _clean_text(original_prediction.get("description"))

    new_issue = _clean_text(final_issue_type)
    new_dept_name = _clean_text(final_department_name)
    new_severity = _clean_text(final_severity).lower()
    new_desc = _clean_text(final_description)

    changes: dict[str, dict[str, Any]] = {}
    edited_fields: list[str] = []

    if _norm_text(orig_issue) != _norm_text(new_issue):
        edited_fields.append("issue_type")
        changes["issue_type"] = {"original": orig_issue, "corrected": new_issue}

    dept_changed = False
    if orig_dept_id and final_department_id:
        dept_changed = str(orig_dept_id) != str(final_department_id)
    elif orig_dept_name and new_dept_name:
        dept_changed = _norm_text(orig_dept_name) != _norm_text(new_dept_name)

    if dept_changed:
        edited_fields.append("department_name")
        changes["department_name"] = {
            "original": orig_dept_name,
            "corrected": new_dept_name,
            "original_id": orig_dept_id,
            "corrected_id": final_department_id,
        }

    if orig_severity != new_severity:
        edited_fields.append("severity")
        changes["severity"] = {"original": orig_severity, "corrected": new_severity}

    if _norm_text(orig_desc) != _norm_text(new_desc):
        edited_fields.append("description")
        changes["description"] = {"original": orig_desc, "corrected": new_desc}

    if not edited_fields:
        return None

    return {
        "edited_fields": edited_fields,
        "changes": changes,
        "final": {
            "issue_type": new_issue,
            "department_id": str(final_department_id) if final_department_id else None,
            "department_name": new_dept_name,
            "severity": new_severity,
            "description": new_desc,
        },
    }


def _fetch_departments_map() -> dict[str, dict[str, Any]]:
    res = supabase.table("departments").select("id, name").execute()
    return {str(d["id"]): d for d in (res.data or [])}


def _resolve_department_name(department_id: str | None, depts_map: dict[str, dict[str, Any]] | None = None) -> str:
    if not department_id:
        return "General Maintenance"
    if depts_map is not None:
        dept = depts_map.get(str(department_id))
        return dept["name"] if dept else "General Maintenance"
    res = supabase.table("departments").select("name").eq("id", department_id).limit(1).execute()
    return res.data[0]["name"] if res.data else "General Maintenance"


def _fetch_users_by_ids(user_ids: list[str]) -> dict[str, dict[str, Any]]:
    unique_ids = [uid for uid in set(user_ids) if uid]
    if not unique_ids:
        return {}
    res = (
        supabase.table("users")
        .select("id, name, email, role")
        .in_("id", unique_ids)
        .execute()
    )
    return {str(u["id"]): u for u in (res.data or [])}


def _fetch_complaint_row(complaint_id: str) -> dict[str, Any]:
    _ensure_uuid(complaint_id, "complaint_id")
    res = (
        supabase.table("complaints")
        .select("*, departments(id, name), users!complaints_user_id_fkey(id, name, email)")
        .eq("id", complaint_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="Complaint not found")
    return res.data[0]


def _extract_server_prediction_from_complaint(complaint: dict[str, Any]) -> tuple[dict[str, Any], str, int | None]:
    """Derive original_prediction, model_name, inference_time_ms purely from stored DB complaint."""
    ai_analysis = complaint.get("ai_analysis") if isinstance(complaint.get("ai_analysis"), dict) else {}
    hitl_meta = ai_analysis.get("_hitl_meta") if isinstance(ai_analysis.get("_hitl_meta"), dict) else {}

    stored_original = hitl_meta.get("original_prediction")
    if isinstance(stored_original, dict) and stored_original:
        original_prediction = stored_original
    else:
        dept = complaint.get("departments")
        dept_name = dept.get("name") if isinstance(dept, dict) else None
        original_prediction = build_original_prediction(
            ai_analysis,
            department_id=complaint.get("department_id"),
            department_name=dept_name,
        )

    model_name = str(hitl_meta.get("model_name") or DEFAULT_VISION_MODEL)
    raw_inf = hitl_meta.get("inference_time_ms")
    inference_time_ms = int(raw_inf) if isinstance(raw_inf, (int, float)) and raw_inf >= 0 else None

    return original_prediction, model_name, inference_time_ms


# ---------------------------------------------------------------------------
# AI Feedback (Campus Complaints)
# ---------------------------------------------------------------------------

def record_ai_feedback_on_submit(
    complaint: dict[str, Any],
    user_id: str,
    original_prediction: dict[str, Any],
    model_name: str,
    inference_time_ms: int | None,
    feedback_rating: str | None = None,
    feedback_comment: str | None = None,
) -> dict[str, Any] | None:
    """
    Create the initial ai_feedback row right after a complaint is saved.
    Automatically computes student_correction by comparing original_prediction
    against the final saved complaint values.
    """
    complaint_id = complaint["id"]
    clean_rating: str | None = None
    if feedback_rating is not None and str(feedback_rating).strip() != "":
        candidate = str(feedback_rating).strip().lower()
        if candidate not in VALID_FEEDBACK_RATINGS:
            raise HTTPException(
                status_code=400,
                detail="Invalid feedback_rating. Use correct, partially_correct, or incorrect.",
            )
        clean_rating = candidate

    clean_comment = _clean_text(feedback_comment) or None
    if clean_comment and len(clean_comment) > 1500:
        raise HTTPException(status_code=400, detail="feedback_comment must be 1500 characters or fewer")

    dept = complaint.get("departments")
    dept_name = dept.get("name") if isinstance(dept, dict) else complaint.get("department_name")
    student_correction = compute_prediction_diff(
        original_prediction=original_prediction,
        final_issue_type=complaint.get("issue_type", ""),
        final_department_id=complaint.get("department_id"),
        final_department_name=dept_name,
        final_severity=complaint.get("severity", "medium"),
        final_description=complaint.get("description", ""),
    )

    payload = {
        "complaint_id": complaint_id,
        "user_id": user_id,
        "original_prediction": original_prediction,
        "student_correction": student_correction,
        "feedback_rating": clean_rating,
        "feedback_comment": clean_comment,
        "model_name": model_name or DEFAULT_VISION_MODEL,
        "inference_time_ms": inference_time_ms,
        "verification_status": "pending",
    }

    res = supabase.table("ai_feedback").insert(payload).execute()
    return res.data[0] if res.data else None


def submit_ai_feedback(
    complaint_id: str,
    current_user: dict[str, Any],
    feedback_rating: str | None,
    feedback_comment: str | None,
) -> dict[str, Any]:
    """
    Student submits or updates AI feedback for their own complaint.
    Never trusts client-supplied user_id, original_prediction, model_name,
    inference_time_ms, or verification_status.
    """
    complaint = _fetch_complaint_row(complaint_id)
    user_id = str(current_user["id"])

    if str(complaint["user_id"]) != user_id:
        raise HTTPException(
            status_code=403,
            detail="You can only submit AI feedback for your own complaints",
        )

    clean_rating: str | None = None
    if feedback_rating is not None:
        candidate = feedback_rating.strip().lower()
        if candidate not in VALID_FEEDBACK_RATINGS:
            raise HTTPException(
                status_code=400,
                detail="Invalid feedback_rating. Use correct, partially_correct, or incorrect.",
            )
        clean_rating = candidate

    if not clean_rating:
        raise HTTPException(status_code=400, detail="feedback_rating is required")

    clean_comment = _clean_text(feedback_comment) or None
    if clean_comment and len(clean_comment) > 1500:
        raise HTTPException(status_code=400, detail="feedback_comment must be 1500 characters or fewer")

    original_prediction, model_name, inference_time_ms = _extract_server_prediction_from_complaint(complaint)
    dept = complaint.get("departments")
    dept_name = dept.get("name") if isinstance(dept, dict) else None
    student_correction = compute_prediction_diff(
        original_prediction=original_prediction,
        final_issue_type=complaint.get("issue_type", ""),
        final_department_id=complaint.get("department_id"),
        final_department_name=dept_name,
        final_severity=complaint.get("severity", "medium"),
        final_description=complaint.get("description", ""),
    )

    existing_res = (
        supabase.table("ai_feedback")
        .select("*")
        .eq("complaint_id", complaint_id)
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )

    if existing_res.data:
        existing = existing_res.data[0]
        if existing.get("verification_status") in {"verified", "rejected"}:
            raise HTTPException(
                status_code=409,
                detail="This feedback has already been reviewed by an admin and cannot be modified",
            )
        upd = (
            supabase.table("ai_feedback")
            .update({
                "feedback_rating": clean_rating,
                "feedback_comment": clean_comment,
                "student_correction": student_correction,
                "updated_at": _utc_now_iso(),
            })
            .eq("id", existing["id"])
            .execute()
        )
        return upd.data[0] if upd.data else existing

    inserted = (
        supabase.table("ai_feedback")
        .insert({
            "complaint_id": complaint_id,
            "user_id": user_id,
            "original_prediction": original_prediction,
            "student_correction": student_correction,
            "feedback_rating": clean_rating,
            "feedback_comment": clean_comment,
            "model_name": model_name,
            "inference_time_ms": inference_time_ms,
            "verification_status": "pending",
        })
        .execute()
    )
    if not inserted.data:
        raise HTTPException(status_code=500, detail="Failed to save AI feedback")
    return inserted.data[0]


def get_ai_feedback_for_complaint(complaint_id: str, current_user: dict[str, Any]) -> dict[str, Any] | None:
    complaint = _fetch_complaint_row(complaint_id)
    if current_user["role"] != "admin" and str(complaint["user_id"]) != str(current_user["id"]):
        raise HTTPException(status_code=403, detail="You do not have permission to view this feedback")

    res = (
        supabase.table("ai_feedback")
        .select("*")
        .eq("complaint_id", complaint_id)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )
    return res.data[0] if res.data else None


def admin_list_ai_feedback(
    verification_status: str = "all",
    rating: str = "all",
) -> list[dict[str, Any]]:
    query = supabase.table("ai_feedback").select("*").order("created_at", desc=True).limit(200)
    if verification_status and verification_status != "all":
        if verification_status not in VALID_VERIFICATION_STATUSES:
            raise HTTPException(status_code=400, detail="Invalid verification_status filter")
        query = query.eq("verification_status", verification_status)
    if rating and rating != "all":
        if rating not in VALID_FEEDBACK_RATINGS:
            raise HTTPException(status_code=400, detail="Invalid rating filter")
        query = query.eq("feedback_rating", rating)

    rows = (query.execute()).data or []
    if not rows:
        return []

    complaint_ids = list({str(r["complaint_id"]) for r in rows if r.get("complaint_id")})
    user_ids = list(
        {str(r["user_id"]) for r in rows if r.get("user_id")}
        | {str(r["verified_by"]) for r in rows if r.get("verified_by")}
    )
    users_map = _fetch_users_by_ids(user_ids)
    depts_map = _fetch_departments_map()

    complaints_map: dict[str, dict[str, Any]] = {}
    if complaint_ids:
        c_res = (
            supabase.table("complaints")
            .select("id, issue_type, description, severity, status, department_id, image_url, created_at")
            .in_("id", complaint_ids)
            .execute()
        )
        for c in (c_res.data or []):
            c["department_name"] = _resolve_department_name(c.get("department_id"), depts_map)
            complaints_map[str(c["id"])] = c

    result = []
    for r in rows:
        student = users_map.get(str(r.get("user_id")), {})
        verifier = users_map.get(str(r.get("verified_by")), {}) if r.get("verified_by") else {}
        result.append({
            **r,
            "student_name": student.get("name"),
            "student_email": student.get("email"),
            "verifier_name": verifier.get("name"),
            "complaint": complaints_map.get(str(r.get("complaint_id"))),
        })
    return result


def admin_verify_ai_feedback(
    feedback_id: str,
    decision: str,
    admin_correction: dict[str, Any] | None,
    admin_user: dict[str, Any],
    apply_to_complaint: bool = False,
) -> dict[str, Any]:
    _ensure_uuid(feedback_id, "feedback_id")
    if decision not in {"verified", "rejected"}:
        raise HTTPException(status_code=400, detail="Decision must be 'verified' or 'rejected'")

    existing_res = supabase.table("ai_feedback").select("*").eq("id", feedback_id).limit(1).execute()
    if not existing_res.data:
        raise HTTPException(status_code=404, detail="AI feedback record not found")
    existing = existing_res.data[0]

    sanitized_admin_corr: dict[str, Any] | None = None
    depts_map = _fetch_departments_map()
    if admin_correction is not None:
        if not isinstance(admin_correction, dict):
            raise HTTPException(status_code=400, detail="admin_correction must be an object")

        cleaned: dict[str, Any] = {}
        if admin_correction.get("issue_type") is not None:
            val = _clean_text(admin_correction.get("issue_type"))
            if val:
                if len(val) > 200:
                    raise HTTPException(status_code=400, detail="issue_type too long (max 200)")
                cleaned["issue_type"] = val

        if admin_correction.get("department_id"):
            dept_id = str(admin_correction["department_id"])
            if dept_id not in depts_map:
                raise HTTPException(status_code=400, detail="Selected correction department does not exist")
            cleaned["department_id"] = dept_id
            cleaned["department_name"] = depts_map[dept_id]["name"]
        elif admin_correction.get("department_name"):
            raw_dname = _clean_text(admin_correction["department_name"])
            matched = next(
                (d for d in depts_map.values() if _norm_text(d["name"]) == _norm_text(raw_dname)),
                None,
            )
            if matched:
                cleaned["department_id"] = matched["id"]
                cleaned["department_name"] = matched["name"]
            else:
                cleaned["department_name"] = raw_dname

        if admin_correction.get("severity") is not None and _clean_text(admin_correction.get("severity")):
            sev = _clean_text(admin_correction.get("severity")).lower()
            if sev not in VALID_SEVERITIES:
                raise HTTPException(status_code=400, detail="Invalid severity in admin_correction")
            cleaned["severity"] = sev

        if admin_correction.get("description") is not None:
            desc = _clean_text(admin_correction.get("description"))
            if desc:
                if len(desc) > 5000:
                    raise HTTPException(status_code=400, detail="description too long (max 5000)")
                cleaned["description"] = desc

        if admin_correction.get("notes") is not None:
            notes = _clean_text(admin_correction.get("notes"))
            if notes:
                if len(notes) > 1500:
                    raise HTTPException(status_code=400, detail="notes too long (max 1500)")
                cleaned["notes"] = notes

        sanitized_admin_corr = cleaned or None

    now_iso = _utc_now_iso()
    update_fields: dict[str, Any] = {
        "verification_status": decision,
        "verified_by": str(admin_user["id"]),
        "verified_at": now_iso,
        "updated_at": now_iso,
    }
    if sanitized_admin_corr is not None:
        update_fields["admin_correction"] = sanitized_admin_corr
    elif decision == "verified" and not existing.get("admin_correction"):
        # DB check constraint (ai_feedback_check) requires admin_correction on verified rows.
        # Record the confirmed authoritative label (student's edit if present, else original AI output).
        student_corr = existing.get("student_correction")
        orig = existing.get("original_prediction") or {}
        if isinstance(student_corr, dict) and isinstance(student_corr.get("final"), dict):
            final = student_corr["final"]
            confirmed = {
                "issue_type": final.get("issue_type") or orig.get("issue"),
                "department_id": final.get("department_id") or orig.get("department_id"),
                "department_name": final.get("department_name") or orig.get("department_name") or orig.get("category"),
                "severity": final.get("severity") or orig.get("severity"),
                "description": final.get("description") or orig.get("description"),
                "verification_source": "student_correction_confirmed",
            }
        else:
            confirmed = {
                "issue_type": orig.get("issue") or orig.get("issue_type"),
                "department_id": orig.get("department_id"),
                "department_name": orig.get("department_name") or orig.get("category"),
                "severity": orig.get("severity"),
                "description": orig.get("description"),
                "verification_source": "original_prediction_confirmed",
            }
        sanitized_admin_corr = {k: v for k, v in confirmed.items() if v is not None}
        update_fields["admin_correction"] = sanitized_admin_corr

    upd = supabase.table("ai_feedback").update(update_fields).eq("id", feedback_id).execute()
    if not upd.data:
        raise HTTPException(status_code=500, detail="Failed to update AI feedback verification status")

    # Optionally apply authoritative correction to the linked complaint
    if apply_to_complaint and decision == "verified" and sanitized_admin_corr:
        complaint_updates: dict[str, Any] = {}
        if "issue_type" in sanitized_admin_corr:
            complaint_updates["issue_type"] = sanitized_admin_corr["issue_type"]
        if "department_id" in sanitized_admin_corr:
            complaint_updates["department_id"] = sanitized_admin_corr["department_id"]
        if "severity" in sanitized_admin_corr:
            complaint_updates["severity"] = sanitized_admin_corr["severity"]
        if "description" in sanitized_admin_corr:
            complaint_updates["description"] = sanitized_admin_corr["description"]
        if complaint_updates:
            supabase.table("complaints").update(complaint_updates).eq("id", existing["complaint_id"]).execute()
            c_res = supabase.table("complaints").select("status").eq("id", existing["complaint_id"]).limit(1).execute()
            c_status = c_res.data[0]["status"] if c_res.data else "submitted"
            supabase.table("complaint_updates").insert({
                "complaint_id": existing["complaint_id"],
                "updated_by": str(admin_user["id"]),
                "old_status": c_status,
                "new_status": c_status,
                "comment": "Authoritative AI feedback correction applied by admin.",
            }).execute()

    return upd.data[0]


# ---------------------------------------------------------------------------
# Resolution Feedback (Resolved Complaints)
# ---------------------------------------------------------------------------

def submit_resolution_feedback(
    complaint_id: str,
    current_user: dict[str, Any],
    rating: int,
    issue_resolved: bool,
    comment: str | None = None,
) -> dict[str, Any]:
    complaint = _fetch_complaint_row(complaint_id)
    user_id = str(current_user["id"])

    if str(complaint["user_id"]) != user_id:
        raise HTTPException(
            status_code=403,
            detail="You can only rate resolution for your own complaints",
        )

    if complaint.get("status") != "resolved":
        raise HTTPException(
            status_code=400,
            detail="Resolution feedback can only be submitted for resolved complaints",
        )

    if not isinstance(rating, int) or isinstance(rating, bool) or not (1 <= rating <= 5):
        raise HTTPException(status_code=400, detail="Rating must be an integer between 1 and 5")

    clean_comment = _clean_text(comment) or None
    if clean_comment and len(clean_comment) > 1500:
        raise HTTPException(status_code=400, detail="comment must be 1500 characters or fewer")

    existing_res = (
        supabase.table("resolution_feedback")
        .select("*")
        .eq("complaint_id", complaint_id)
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )

    if existing_res.data:
        upd = (
            supabase.table("resolution_feedback")
            .update({
                "rating": rating,
                "issue_resolved": bool(issue_resolved),
                "comment": clean_comment,
                "updated_at": _utc_now_iso(),
            })
            .eq("id", existing_res.data[0]["id"])
            .execute()
        )
        return upd.data[0] if upd.data else existing_res.data[0]

    inserted = (
        supabase.table("resolution_feedback")
        .insert({
            "complaint_id": complaint_id,
            "user_id": user_id,
            "rating": rating,
            "issue_resolved": bool(issue_resolved),
            "comment": clean_comment,
        })
        .execute()
    )
    if not inserted.data:
        raise HTTPException(status_code=500, detail="Failed to save resolution feedback")
    return inserted.data[0]


def get_resolution_feedback_for_complaint(
    complaint_id: str,
    current_user: dict[str, Any],
) -> dict[str, Any] | None:
    complaint = _fetch_complaint_row(complaint_id)
    if current_user["role"] != "admin" and str(complaint["user_id"]) != str(current_user["id"]):
        raise HTTPException(status_code=403, detail="You do not have permission to view this feedback")

    res = (
        supabase.table("resolution_feedback")
        .select("*")
        .eq("complaint_id", complaint_id)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )
    return res.data[0] if res.data else None


def admin_list_resolution_feedback() -> list[dict[str, Any]]:
    rows = (
        supabase.table("resolution_feedback")
        .select("*")
        .order("created_at", desc=True)
        .limit(200)
        .execute()
    ).data or []
    if not rows:
        return []

    complaint_ids = list({str(r["complaint_id"]) for r in rows if r.get("complaint_id")})
    user_ids = list({str(r["user_id"]) for r in rows if r.get("user_id")})
    users_map = _fetch_users_by_ids(user_ids)
    depts_map = _fetch_departments_map()

    complaints_map: dict[str, dict[str, Any]] = {}
    if complaint_ids:
        c_res = (
            supabase.table("complaints")
            .select("id, issue_type, department_id, severity, status")
            .in_("id", complaint_ids)
            .execute()
        )
        for c in (c_res.data or []):
            c["department_name"] = _resolve_department_name(c.get("department_id"), depts_map)
            complaints_map[str(c["id"])] = c

    return [
        {
            **r,
            "student_name": users_map.get(str(r.get("user_id")), {}).get("name"),
            "student_email": users_map.get(str(r.get("user_id")), {}).get("email"),
            "complaint": complaints_map.get(str(r.get("complaint_id"))),
        }
        for r in rows
    ]


# ---------------------------------------------------------------------------
# Lost & Found Match Feedback
# ---------------------------------------------------------------------------

def _get_match_with_items(match_id: str) -> tuple[dict[str, Any], dict[str, Any] | None, dict[str, Any] | None]:
    _ensure_uuid(match_id, "match_id")
    m_res = supabase.table("lost_found_matches").select("*").eq("id", match_id).limit(1).execute()
    if not m_res.data:
        raise HTTPException(status_code=404, detail="Lost & Found match not found")
    match = m_res.data[0]

    item_ids = [i for i in [match.get("lost_item_id"), match.get("found_item_id")] if i]
    items_map: dict[str, dict[str, Any]] = {}
    if item_ids:
        i_res = (
            supabase.table("lost_found_items")
            .select("id, user_id, item_type, item_name, category, color, brand, location, status")
            .in_("id", item_ids)
            .execute()
        )
        items_map = {str(i["id"]): i for i in (i_res.data or [])}

    return (
        match,
        items_map.get(str(match.get("lost_item_id"))),
        items_map.get(str(match.get("found_item_id"))),
    )


def _authorize_match_access(
    current_user: dict[str, Any],
    lost_item: dict[str, Any] | None,
    found_item: dict[str, Any] | None,
    match: dict[str, Any] | None = None,
) -> None:
    if current_user.get("role") == "admin":
        return
    if match is not None and match.get("status") != "confirmed":
        raise HTTPException(
            status_code=403,
            detail="Match feedback is only available after an admin approves this match",
        )
    auth_uid = str(current_user.get("auth_user_id") or "")
    lost_owner = str(lost_item["user_id"]) if lost_item else ""
    found_owner = str(found_item["user_id"]) if found_item else ""
    if auth_uid and auth_uid in {lost_owner, found_owner}:
        return
    raise HTTPException(
        status_code=403,
        detail="You do not have permission to access feedback for this match",
    )


def submit_lost_found_feedback(
    match_id: str,
    current_user: dict[str, Any],
    is_correct_match: bool,
    feedback_comment: str | None = None,
) -> dict[str, Any]:
    """
    Submit or update Lost & Found match correctness feedback.
    Always pulls original_match_score from the database — never trusts client values.
    Uses public.users.id for lost_found_feedback.user_id FK.
    """
    match, lost_item, found_item = _get_match_with_items(match_id)
    _authorize_match_access(current_user, lost_item, found_item, match)

    user_id = str(current_user["id"])
    clean_comment = _clean_text(feedback_comment) or None
    if clean_comment and len(clean_comment) > 1500:
        raise HTTPException(status_code=400, detail="feedback_comment must be 1500 characters or fewer")

    server_score = match.get("match_score")
    try:
        numeric_score = round(float(server_score), 4) if server_score is not None else None
    except (TypeError, ValueError):
        numeric_score = None

    existing_res = (
        supabase.table("lost_found_feedback")
        .select("*")
        .eq("match_id", match_id)
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )

    if existing_res.data:
        existing = existing_res.data[0]
        if existing.get("verification_status") in {"verified", "rejected"}:
            raise HTTPException(
                status_code=409,
                detail="This match feedback has already been reviewed by an admin and cannot be modified",
            )
        upd = (
            supabase.table("lost_found_feedback")
            .update({
                "is_correct_match": bool(is_correct_match),
                "feedback_comment": clean_comment,
                "original_match_score": numeric_score,
                "updated_at": _utc_now_iso(),
            })
            .eq("id", existing["id"])
            .execute()
        )
        return upd.data[0] if upd.data else existing

    inserted = (
        supabase.table("lost_found_feedback")
        .insert({
            "match_id": match_id,
            "user_id": user_id,
            "is_correct_match": bool(is_correct_match),
            "feedback_comment": clean_comment,
            "original_match_score": numeric_score,
            "verification_status": "pending",
        })
        .execute()
    )
    if not inserted.data:
        raise HTTPException(status_code=500, detail="Failed to save match feedback")
    return inserted.data[0]


def get_lost_found_feedback_for_match(
    match_id: str,
    current_user: dict[str, Any],
) -> dict[str, Any] | list[dict[str, Any]] | None:
    match, lost_item, found_item = _get_match_with_items(match_id)
    _authorize_match_access(current_user, lost_item, found_item, match)

    query = supabase.table("lost_found_feedback").select("*").eq("match_id", match_id)
    if current_user.get("role") != "admin":
        query = query.eq("user_id", str(current_user["id"]))
    res = query.order("created_at", desc=True).execute()
    rows = res.data or []
    if current_user.get("role") == "admin":
        return rows
    return rows[0] if rows else None


def get_my_lost_found_feedback(current_user: dict[str, Any]) -> list[dict[str, Any]]:
    res = (
        supabase.table("lost_found_feedback")
        .select("*")
        .eq("user_id", str(current_user["id"]))
        .order("created_at", desc=True)
        .execute()
    )
    return res.data or []


def admin_list_lost_found_feedback(verification_status: str = "all") -> list[dict[str, Any]]:
    query = supabase.table("lost_found_feedback").select("*").order("created_at", desc=True).limit(200)
    if verification_status and verification_status != "all":
        if verification_status not in VALID_VERIFICATION_STATUSES:
            raise HTTPException(status_code=400, detail="Invalid verification_status filter")
        query = query.eq("verification_status", verification_status)

    rows = (query.execute()).data or []
    if not rows:
        return []

    match_ids = list({str(r["match_id"]) for r in rows if r.get("match_id")})
    user_ids = list(
        {str(r["user_id"]) for r in rows if r.get("user_id")}
        | {str(r["verified_by"]) for r in rows if r.get("verified_by")}
    )
    users_map = _fetch_users_by_ids(user_ids)

    matches_map: dict[str, dict[str, Any]] = {}
    item_ids: set[str] = set()
    if match_ids:
        m_res = supabase.table("lost_found_matches").select("*").in_("id", match_ids).execute()
        for m in (m_res.data or []):
            matches_map[str(m["id"])] = m
            if m.get("lost_item_id"):
                item_ids.add(str(m["lost_item_id"]))
            if m.get("found_item_id"):
                item_ids.add(str(m["found_item_id"]))

    items_map: dict[str, dict[str, Any]] = {}
    if item_ids:
        i_res = (
            supabase.table("lost_found_items")
            .select("id, item_type, item_name, category, color, brand, location, status")
            .in_("id", list(item_ids))
            .execute()
        )
        items_map = {str(i["id"]): i for i in (i_res.data or [])}

    result = []
    for r in rows:
        m = matches_map.get(str(r.get("match_id")))
        student = users_map.get(str(r.get("user_id")), {})
        verifier = users_map.get(str(r.get("verified_by")), {}) if r.get("verified_by") else {}
        result.append({
            **r,
            "student_name": student.get("name"),
            "student_email": student.get("email"),
            "verifier_name": verifier.get("name"),
            "match": {
                **m,
                "lost_item": items_map.get(str(m.get("lost_item_id"))),
                "found_item": items_map.get(str(m.get("found_item_id"))),
            } if m else None,
        })
    return result


def admin_verify_lost_found_feedback(
    feedback_id: str,
    decision: str,
    admin_user: dict[str, Any],
) -> dict[str, Any]:
    _ensure_uuid(feedback_id, "feedback_id")
    if decision not in {"verified", "rejected"}:
        raise HTTPException(status_code=400, detail="Decision must be 'verified' or 'rejected'")

    existing_res = supabase.table("lost_found_feedback").select("*").eq("id", feedback_id).limit(1).execute()
    if not existing_res.data:
        raise HTTPException(status_code=404, detail="Lost & Found feedback record not found")

    now_iso = _utc_now_iso()
    upd = (
        supabase.table("lost_found_feedback")
        .update({
            "verification_status": decision,
            "verified_by": str(admin_user["id"]),
            "verified_at": now_iso,
            "updated_at": now_iso,
        })
        .eq("id", feedback_id)
        .execute()
    )
    if not upd.data:
        raise HTTPException(status_code=500, detail="Failed to verify Lost & Found feedback")
    return upd.data[0]


# ---------------------------------------------------------------------------
# Analytics (VERIFIED records only for accuracy & precision!)
# ---------------------------------------------------------------------------

def _metric_payload(correct: int, total: int) -> dict[str, Any]:
    if total == 0:
        return {
            "percentage": None,
            "correct": 0,
            "total": 0,
            "status": "insufficient_data",
            "low_sample": False,
        }
    return {
        "percentage": round((correct / total) * 100.0, 1),
        "correct": correct,
        "total": total,
        "status": "low_sample" if total < MIN_CONFIDENT_SAMPLE_SIZE else "sufficient",
        "low_sample": total < MIN_CONFIDENT_SAMPLE_SIZE,
    }


def _evaluate_field_accuracy(row: dict[str, Any], field: str) -> bool | None:
    """
    Evaluate whether the original AI prediction was correct for a specific field
    on a VERIFIED ai_feedback row.

    Priority of ground truth:
    1. Explicit admin_correction value for this field.
    2. Student correction diff for this field (accepted by admin verification).
    3. Student rating == 'correct' (no edits) -> True.
    4. Student rating == 'partially_correct' and field NOT in edited_fields -> True.
    5. Otherwise (e.g. 'incorrect' with no field-level correction) -> None (ambiguous).
    """
    orig = row.get("original_prediction") or {}
    student_corr = row.get("student_correction") or {}
    admin_corr = row.get("admin_correction") or {}
    rating = row.get("feedback_rating")
    edited_fields = set(student_corr.get("edited_fields") or []) if isinstance(student_corr, dict) else set()

    if field == "classification":
        orig_val = _norm_text(orig.get("issue") or orig.get("issue_type"))
        if isinstance(admin_corr, dict) and admin_corr.get("issue_type"):
            return orig_val == _norm_text(admin_corr["issue_type"])
        if "issue_type" in edited_fields:
            return False
        if rating in {"correct", "partially_correct"}:
            return True
        if not rating and not edited_fields:
            return True
        return None

    if field == "department":
        orig_id = orig.get("department_id")
        orig_name = _norm_text(orig.get("department_name") or orig.get("category"))
        if isinstance(admin_corr, dict) and (admin_corr.get("department_id") or admin_corr.get("department_name")):
            if orig_id and admin_corr.get("department_id"):
                return str(orig_id) == str(admin_corr["department_id"])
            return orig_name == _norm_text(admin_corr.get("department_name"))
        if "department_name" in edited_fields:
            return False
        if rating in {"correct", "partially_correct"}:
            return True
        if not rating and not edited_fields:
            return True
        return None

    if field == "severity":
        orig_sev = _norm_text(orig.get("severity"))
        if isinstance(admin_corr, dict) and admin_corr.get("severity"):
            return orig_sev == _norm_text(admin_corr["severity"])
        if "severity" in edited_fields:
            return False
        if rating in {"correct", "partially_correct"}:
            return True
        if not rating and not edited_fields:
            return True
        return None

    return None


def compute_feedback_analytics() -> dict[str, Any]:
    """Compute HITL feedback analytics directly from live Supabase records."""
    ai_rows = (supabase.table("ai_feedback").select("*").execute()).data or []
    res_rows = (supabase.table("resolution_feedback").select("*").execute()).data or []
    lf_rows = (supabase.table("lost_found_feedback").select("*").execute()).data or []

    # Pipeline counts
    ai_counts = {
        "total": len(ai_rows),
        "pending": sum(1 for r in ai_rows if r.get("verification_status") == "pending"),
        "verified": sum(1 for r in ai_rows if r.get("verification_status") == "verified"),
        "rejected": sum(1 for r in ai_rows if r.get("verification_status") == "rejected"),
        "with_student_corrections": sum(1 for r in ai_rows if r.get("student_correction")),
        "with_admin_corrections": sum(1 for r in ai_rows if r.get("admin_correction")),
    }
    lf_counts = {
        "total": len(lf_rows),
        "pending": sum(1 for r in lf_rows if r.get("verification_status") == "pending"),
        "verified": sum(1 for r in lf_rows if r.get("verification_status") == "verified"),
        "rejected": sum(1 for r in lf_rows if r.get("verification_status") == "rejected"),
    }

    verified_ai = [r for r in ai_rows if r.get("verification_status") == "verified"]
    verified_lf = [r for r in lf_rows if r.get("verification_status") == "verified"]

    # Verified-only accuracies
    cls_ok = cls_tot = 0
    dept_ok = dept_tot = 0
    sev_ok = sev_tot = 0
    dept_breakdown_raw: dict[str, dict[str, int]] = {}

    for r in verified_ai:
        c_res = _evaluate_field_accuracy(r, "classification")
        if c_res is not None:
            cls_tot += 1
            if c_res:
                cls_ok += 1

        d_res = _evaluate_field_accuracy(r, "department")
        if d_res is not None:
            dept_tot += 1
            if d_res:
                dept_ok += 1
            orig_dept = (
                (r.get("original_prediction") or {}).get("department_name")
                or (r.get("original_prediction") or {}).get("category")
                or "General Maintenance"
            )
            bucket = dept_breakdown_raw.setdefault(orig_dept, {"correct": 0, "total": 0})
            bucket["total"] += 1
            if d_res:
                bucket["correct"] += 1

        s_res = _evaluate_field_accuracy(r, "severity")
        if s_res is not None:
            sev_tot += 1
            if s_res:
                sev_ok += 1

    # Feedback rating distribution (verified + all)
    rating_dist_verified = {"correct": 0, "partially_correct": 0, "incorrect": 0, "unrated": 0}
    for r in verified_ai:
        key = r.get("feedback_rating")
        if key in {"correct", "partially_correct", "incorrect"}:
            rating_dist_verified[key] += 1
        else:
            rating_dist_verified["unrated"] += 1

    rating_dist_all = {"correct": 0, "partially_correct": 0, "incorrect": 0, "unrated": 0}
    for r in ai_rows:
        key = r.get("feedback_rating")
        if key in {"correct", "partially_correct", "incorrect"}:
            rating_dist_all[key] += 1
        else:
            rating_dist_all["unrated"] += 1

    # Inference time stats (across all measured complaints)
    inf_times = [
        int(r["inference_time_ms"])
        for r in ai_rows
        if isinstance(r.get("inference_time_ms"), (int, float)) and r["inference_time_ms"] >= 0
    ]
    inference_stats = {
        "avg_ms": round(sum(inf_times) / len(inf_times), 1) if inf_times else None,
        "median_ms": round(float(median(inf_times)), 1) if inf_times else None,
        "min_ms": min(inf_times) if inf_times else None,
        "max_ms": max(inf_times) if inf_times else None,
        "sample_count": len(inf_times),
        "status": "insufficient_data" if not inf_times else ("low_sample" if len(inf_times) < MIN_CONFIDENT_SAMPLE_SIZE else "sufficient"),
    }

    # Lost & Found match precision (VERIFIED records only)
    lf_correct = sum(1 for r in verified_lf if r.get("is_correct_match") is True)
    lf_total = len(verified_lf)
    score_buckets = [
        {"label": "< 50%", "min": 0.0, "max": 0.5, "correct": 0, "total": 0},
        {"label": "50–74%", "min": 0.5, "max": 0.75, "correct": 0, "total": 0},
        {"label": "75–89%", "min": 0.75, "max": 0.9, "correct": 0, "total": 0},
        {"label": "90–100%", "min": 0.9, "max": 1.01, "correct": 0, "total": 0},
    ]
    for r in verified_lf:
        raw_score = r.get("original_match_score")
        if raw_score is None:
            continue
        try:
            score = float(raw_score)
        except (TypeError, ValueError):
            continue
        if score > 1.0:
            score = score / 100.0
        for b in score_buckets:
            if b["min"] <= score < b["max"]:
                b["total"] += 1
                if r.get("is_correct_match") is True:
                    b["correct"] += 1
                break

    match_score_breakdown = [
        {
            "label": b["label"],
            "correct": b["correct"],
            "total": b["total"],
            "precision_pct": round((b["correct"] / b["total"]) * 100.0, 1) if b["total"] else None,
        }
        for b in score_buckets
    ]

    # Student satisfaction (resolution_feedback)
    ratings = [int(r["rating"]) for r in res_rows if isinstance(r.get("rating"), (int, float)) and 1 <= int(r["rating"]) <= 5]
    resolved_yes = sum(1 for r in res_rows if r.get("issue_resolved") is True)
    star_dist = {str(star): sum(1 for val in ratings if val == star) for star in range(1, 6)}
    satisfaction = {
        "avg_rating": round(sum(ratings) / len(ratings), 2) if ratings else None,
        "response_count": len(res_rows),
        "issue_resolved_count": resolved_yes,
        "issue_resolved_pct": round((resolved_yes / len(res_rows)) * 100.0, 1) if res_rows else None,
        "star_distribution": star_dist,
        "status": "insufficient_data" if not res_rows else ("low_sample" if len(res_rows) < MIN_CONFIDENT_SAMPLE_SIZE else "sufficient"),
    }

    department_accuracy = sorted(
        [
            {
                "department": name,
                "correct": stats["correct"],
                "total": stats["total"],
                "accuracy_pct": round((stats["correct"] / stats["total"]) * 100.0, 1) if stats["total"] else None,
            }
            for name, stats in dept_breakdown_raw.items()
        ],
        key=lambda x: (-x["total"], x["department"]),
    )

    return {
        "generated_at": _utc_now_iso(),
        "accuracy_basis": "verified_only",
        "min_confident_sample_size": MIN_CONFIDENT_SAMPLE_SIZE,
        "ai_feedback_counts": ai_counts,
        "lost_found_feedback_counts": lf_counts,
        "classification_accuracy": _metric_payload(cls_ok, cls_tot),
        "department_routing_accuracy": _metric_payload(dept_ok, dept_tot),
        "severity_accuracy": _metric_payload(sev_ok, sev_tot),
        "match_precision": _metric_payload(lf_correct, lf_total),
        "inference_time": inference_stats,
        "student_satisfaction": satisfaction,
        "rating_distribution_verified": rating_dist_verified,
        "rating_distribution_all": rating_dist_all,
        "department_accuracy": department_accuracy,
        "match_score_breakdown": match_score_breakdown,
    }
