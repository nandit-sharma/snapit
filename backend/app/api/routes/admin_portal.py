"""
SnapIT Admin Portal — Campus Operations & Analytics API Routes.

Security & constraints:
- Every route requires an authenticated administrator via `require_roles("admin")`.
- Reuses existing Supabase tables and backend services.
- Gracefully handles optional schema extensions from
  `backend/migrations/001_admin_portal_schema.sql` before they are applied.
- Contains ZERO Lost & Found endpoints, data, or metrics.
- All statistics, locations, trends, and alerts are computed from live DB rows.
"""

from __future__ import annotations

import csv
import io
import logging
import re
import uuid
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from statistics import median
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from app.api.dependencies import require_roles
from app.database.database import supabase
from app.services.complaint_service import (
    SELECT_FIELDS,
    VALID_STATUSES,
    format_complaint,
    get_complaint,
    get_complaint_history,
    update_complaint_status,
)
from app.services import feedback_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/portal", tags=["Admin Portal"])

PENDING_STATUSES = {"submitted", "under_review", "assigned"}
ACTIVE_STATUSES = {"submitted", "under_review", "assigned", "in_progress"}
VALID_SEVERITIES = {"low", "medium", "high", "critical"}
EVIDENCE_MARKER_PREFIX = "[Resolution Evidence]"
URL_REGEX = re.compile(r"https?://[^\s\])]+")

DEFAULT_SETTINGS: dict[str, Any] = {
    "id": "default",
    "campus_name": "SnapIT Campus",
    "sla_hours_critical": 6,
    "sla_hours_high": 24,
    "sla_hours_medium": 48,
    "sla_hours_low": 96,
    "notify_critical": True,
    "notify_overdue": True,
    "notify_pending_feedback": True,
    "auto_escalate_overdue": False,
    "campus_center_lat": None,
    "campus_center_lng": None,
    "updated_at": None,
}

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_iso(ts: str | None) -> datetime | None:
    if not ts or not isinstance(ts, str):
        return None
    try:
        cleaned = ts.replace("Z", "+00:00")
        dt = datetime.fromisoformat(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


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


def _is_missing_relation_or_column(exc: Exception) -> bool:
    msg = str(exc)
    markers = (
        "PGRST205",
        "PGRST204",
        "42P01",
        "42703",
        "Could not find the table",
        "Could not find the",
        "does not exist",
        "column",
    )
    return any(m in msg for m in markers)


def _load_settings() -> tuple[dict[str, Any], bool]:
    try:
        res = (
            supabase.table("admin_settings")
            .select("*")
            .eq("id", "default")
            .limit(1)
            .execute()
        )
        if res.data:
            merged = {**DEFAULT_SETTINGS, **res.data[0]}
            return merged, True
        return dict(DEFAULT_SETTINGS), True
    except Exception as exc:
        if _is_missing_relation_or_column(exc):
            return dict(DEFAULT_SETTINGS), False
        logger.warning("Failed loading admin_settings: %s", exc)
        return dict(DEFAULT_SETTINGS), False


def _get_sla_hours(severity: str | None, settings: dict[str, Any], dept_sla_hours: int | None = None) -> int:
    if isinstance(dept_sla_hours, int) and dept_sla_hours > 0:
        return dept_sla_hours
    sev = (severity or "medium").lower()
    if sev == "critical":
        return int(settings.get("sla_hours_critical") or 6)
    if sev == "high":
        return int(settings.get("sla_hours_high") or 24)
    if sev == "low":
        return int(settings.get("sla_hours_low") or 96)
    return int(settings.get("sla_hours_medium") or 48)


def _fetch_departments_raw() -> tuple[list[dict[str, Any]], bool]:
    res = supabase.table("departments").select("*").order("name").execute()
    rows = res.data or []
    has_sla = any("sla_hours" in r for r in rows) if rows else False
    return rows, has_sla


def _fetch_locations_raw() -> tuple[list[dict[str, Any]], bool]:
    res = supabase.table("locations").select("*").order("building").order("floor").order("room").execute()
    rows = res.data or []
    has_extended = any("qr_code_slug" in r or "department_id" in r for r in rows) if rows else False
    return rows, has_extended


def _fetch_blocks_raw() -> tuple[list[dict[str, Any]], bool]:
    try:
        res = supabase.table("campus_blocks").select("*").order("name").execute()
        return res.data or [], True
    except Exception as exc:
        if _is_missing_relation_or_column(exc):
            return [], False
        logger.warning("Failed loading campus_blocks: %s", exc)
        return [], False


def _fetch_users_raw() -> tuple[list[dict[str, Any]], bool]:
    res = supabase.table("users").select("*").order("created_at", desc=True).execute()
    rows = res.data or []
    has_is_active = any("is_active" in r for r in rows) if rows else False
    return rows, has_is_active


def _fetch_all_complaints_raw() -> list[dict[str, Any]]:
    res = (
        supabase.table("complaints")
        .select(SELECT_FIELDS)
        .order("created_at", desc=True)
        .execute()
    )
    return [format_complaint(dict(c)) for c in (res.data or [])]


def _fetch_all_updates_raw() -> list[dict[str, Any]]:
    res = (
        supabase.table("complaint_updates")
        .select("*")
        .order("created_at", desc=True)
        .execute()
    )
    return res.data or []


def _extract_evidence_from_updates(updates_for_complaint: list[dict[str, Any]]) -> tuple[str | None, str | None]:
    for row in updates_for_complaint:
        att = row.get("attachment_url")
        if att:
            return str(att), row.get("comment")
        comment = str(row.get("comment") or "")
        if EVIDENCE_MARKER_PREFIX in comment:
            match = URL_REGEX.search(comment)
            url = match.group(0) if match else None
            note = comment.replace(EVIDENCE_MARKER_PREFIX, "").strip()
            if url:
                note = note.replace(url, "").strip(" :|-—\n")
            return url, (note or None)
    return None, None


def _enrich_complaint(
    c: dict[str, Any],
    settings: dict[str, Any],
    depts_map: dict[str, dict[str, Any]],
    locations_map: dict[str, dict[str, Any]],
    updates_by_cid: dict[str, list[dict[str, Any]]],
    now: datetime,
) -> dict[str, Any]:
    cid = str(c["id"])
    dept = depts_map.get(str(c.get("department_id")))
    dept_sla = dept.get("sla_hours") if isinstance(dept, dict) else None
    sla_hours = _get_sla_hours(c.get("severity"), settings, dept_sla)

    created_dt = _parse_iso(c.get("created_at"))
    due_dt = created_dt + timedelta(hours=sla_hours) if created_dt else None
    status = (c.get("status") or "submitted").lower()
    is_overdue = bool(due_dt and status in ACTIVE_STATUSES and now > due_dt)
    hours_open = round((now - created_dt).total_seconds() / 3600.0, 1) if created_dt else None

    loc = locations_map.get(str(c.get("location_id"))) if c.get("location_id") else None
    loc_label = None
    if loc:
        parts = [p for p in [loc.get("building"), loc.get("floor"), loc.get("room")] if p]
        loc_label = " · ".join(str(p) for p in parts) if parts else loc.get("description")

    evidence_url = c.get("resolution_evidence_url")
    evidence_note = c.get("resolution_evidence_note")
    if not evidence_url:
        fallback_url, fallback_note = _extract_evidence_from_updates(updates_by_cid.get(cid, []))
        evidence_url = fallback_url
        if not evidence_note:
            evidence_note = fallback_note

    ai_raw = c.get("ai_analysis") if isinstance(c.get("ai_analysis"), dict) else {}
    hitl_meta = ai_raw.get("_hitl_meta") if isinstance(ai_raw.get("_hitl_meta"), dict) else {}

    return {
        **c,
        "location": loc,
        "location_label": loc_label,
        "sla_hours": sla_hours,
        "sla_due_at": due_dt.isoformat() if due_dt else None,
        "is_overdue": is_overdue,
        "hours_open": hours_open,
        "resolution_evidence_url": evidence_url,
        "resolution_evidence_note": evidence_note,
        "inference_time_ms": hitl_meta.get("inference_time_ms"),
        "model_name": hitl_meta.get("model_name"),
    }


def _csv_safe(value: Any) -> str:
    if value is None:
        return ""
    text = str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


def _build_department_stats(
    complaints: list[dict[str, Any]],
    departments: list[dict[str, Any]],
    updates_by_cid: dict[str, list[dict[str, Any]]],
    settings: dict[str, Any],
    ai_dept_accuracy: dict[str, dict[str, Any]],
    now: datetime,
) -> list[dict[str, Any]]:
    by_dept: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for c in complaints:
        by_dept[str(c.get("department_id") or "")].append(c)

    result = []
    for d in departments:
        did = str(d["id"])
        dname = d["name"]
        rows = by_dept.get(did, [])
        total = len(rows)
        pending = sum(1 for r in rows if r.get("status") in PENDING_STATUSES)
        in_progress = sum(1 for r in rows if r.get("status") == "in_progress")
        resolved = sum(1 for r in rows if r.get("status") == "resolved")
        rejected = sum(1 for r in rows if r.get("status") == "rejected")
        critical = sum(1 for r in rows if r.get("severity") == "critical" and r.get("status") in ACTIVE_STATUSES)
        high = sum(1 for r in rows if r.get("severity") == "high" and r.get("status") in ACTIVE_STATUSES)

        dept_sla = d.get("sla_hours") if isinstance(d.get("sla_hours"), int) else None
        overdue = 0
        for r in rows:
            if r.get("status") in ACTIVE_STATUSES:
                cdt = _parse_iso(r.get("created_at"))
                sla_h = _get_sla_hours(r.get("severity"), settings, dept_sla)
                if cdt and now > (cdt + timedelta(hours=sla_h)):
                    overdue += 1

        resolution_hours: list[float] = []
        for r in rows:
            if r.get("status") != "resolved":
                continue
            created_dt = _parse_iso(r.get("created_at"))
            if not created_dt:
                continue
            resolved_dt = _parse_iso(r.get("resolved_at"))
            if not resolved_dt:
                for u in sorted(updates_by_cid.get(str(r["id"]), []), key=lambda x: x.get("created_at") or ""):
                    if u.get("new_status") == "resolved":
                        resolved_dt = _parse_iso(u.get("created_at"))
                        break
            if not resolved_dt:
                resolved_dt = _parse_iso(r.get("updated_at"))
            if resolved_dt and resolved_dt >= created_dt:
                resolution_hours.append((resolved_dt - created_dt).total_seconds() / 3600.0)

        avg_res_hours = round(sum(resolution_hours) / len(resolution_hours), 1) if resolution_hours else None
        med_res_hours = round(float(median(resolution_hours)), 1) if resolution_hours else None
        resolution_rate = round((resolved / total) * 100.0, 1) if total > 0 else 0.0
        active_workload = pending + in_progress

        acc_info = ai_dept_accuracy.get(dname.lower())
        result.append({
            "id": did,
            "name": dname,
            "description": d.get("description") or "",
            "sla_hours": dept_sla,
            "created_at": d.get("created_at"),
            "total_complaints": total,
            "pending": pending,
            "in_progress": in_progress,
            "resolved": resolved,
            "rejected": rejected,
            "active_workload": active_workload,
            "critical_open": critical,
            "high_open": high,
            "overdue": overdue,
            "resolution_rate_pct": resolution_rate,
            "avg_resolution_hours": avg_res_hours,
            "median_resolution_hours": med_res_hours,
            "resolved_sample_count": len(resolution_hours),
            "ai_routing_accuracy_pct": acc_info.get("accuracy_pct") if acc_info else None,
            "ai_routing_sample": acc_info.get("total", 0) if acc_info else 0,
        })

    result.sort(key=lambda x: (-x["active_workload"], -x["total_complaints"], x["name"]))
    return result


# ---------------------------------------------------------------------------
# Request Schemas
# ---------------------------------------------------------------------------


class DepartmentCreatePayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=500)
    sla_hours: Optional[int] = Field(default=None, ge=1, le=720)


class DepartmentUpdatePayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    description: Optional[str] = Field(default=None, max_length=500)
    sla_hours: Optional[int] = Field(default=None, ge=1, le=720)


class LocationPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    building: str = Field(min_length=1, max_length=100)
    floor: Optional[str] = Field(default=None, max_length=50)
    room: Optional[str] = Field(default=None, max_length=50)
    latitude: Optional[float] = Field(default=None, ge=-90, le=90)
    longitude: Optional[float] = Field(default=None, ge=-180, le=180)
    description: Optional[str] = Field(default=None, max_length=1000)
    # Optional extended columns (persisted once migration 001 is run)
    block_id: Optional[str] = None
    department_id: Optional[str] = None
    location_type: Optional[Literal["block", "floor", "room", "zone"]] = "room"
    qr_code_slug: Optional[str] = Field(default=None, max_length=120)
    boundary_geojson: Optional[dict[str, Any]] = None
    is_active: Optional[bool] = True


class CampusBlockPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str = Field(min_length=1, max_length=120)
    code: str = Field(min_length=1, max_length=32)
    description: Optional[str] = Field(default=None, max_length=1000)
    default_department_id: Optional[str] = None
    boundary_geojson: Optional[dict[str, Any]] = None
    center_lat: Optional[float] = Field(default=None, ge=-90, le=90)
    center_lng: Optional[float] = Field(default=None, ge=-180, le=180)


class UserStatusPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    is_active: bool


class AdminSettingsPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    campus_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    sla_hours_critical: Optional[int] = Field(default=None, ge=1, le=720)
    sla_hours_high: Optional[int] = Field(default=None, ge=1, le=720)
    sla_hours_medium: Optional[int] = Field(default=None, ge=1, le=720)
    sla_hours_low: Optional[int] = Field(default=None, ge=1, le=720)
    notify_critical: Optional[bool] = None
    notify_overdue: Optional[bool] = None
    notify_pending_feedback: Optional[bool] = None
    auto_escalate_overdue: Optional[bool] = None
    campus_center_lat: Optional[float] = Field(default=None, ge=-90, le=90)
    campus_center_lng: Optional[float] = Field(default=None, ge=-180, le=180)


# ---------------------------------------------------------------------------
# 1. Dashboard Overview
# ---------------------------------------------------------------------------


@router.get("/dashboard")
def get_dashboard_overview(
    days: int = Query(default=14, ge=7, le=90),
    current_user: dict = Depends(require_roles("admin")),
):
    now = _utc_now()
    settings, settings_persisted = _load_settings()
    complaints = _fetch_all_complaints_raw()
    departments, _ = _fetch_departments_raw()
    updates = _fetch_all_updates_raw()
    users, _ = _fetch_users_raw()
    users_map = {str(u["id"]): u for u in users}
    depts_map = {str(d["id"]): d for d in departments}

    updates_by_cid: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for u in updates:
        updates_by_cid[str(u.get("complaint_id"))].append(u)

    # Counts
    total = len(complaints)
    pending = sum(1 for c in complaints if c.get("status") in PENDING_STATUSES)
    in_progress = sum(1 for c in complaints if c.get("status") == "in_progress")
    resolved = sum(1 for c in complaints if c.get("status") == "resolved")
    rejected = sum(1 for c in complaints if c.get("status") == "rejected")
    critical_total = sum(1 for c in complaints if c.get("severity") == "critical")
    critical_open = sum(
        1 for c in complaints
        if c.get("severity") == "critical" and c.get("status") in ACTIVE_STATUSES
    )
    overdue = 0
    for c in complaints:
        if c.get("status") in ACTIVE_STATUSES:
            cdt = _parse_iso(c.get("created_at"))
            dept_sla = depts_map.get(str(c.get("department_id")), {}).get("sla_hours")
            sla_h = _get_sla_hours(c.get("severity"), settings, dept_sla)
            if cdt and now > (cdt + timedelta(hours=sla_h)):
                overdue += 1

    # Pending AI feedback count (no lost_found!)
    pending_ai_feedback = 0
    try:
        fb_res = (
            supabase.table("ai_feedback")
            .select("id", count="exact")
            .eq("verification_status", "pending")
            .execute()
        )
        pending_ai_feedback = fb_res.count or 0
    except Exception:
        pass

    # Trend series for the last `days` days
    start_date = (now - timedelta(days=days - 1)).date()
    trend_buckets: dict[str, dict[str, Any]] = {}
    for offset in range(days):
        d_str = (start_date + timedelta(days=offset)).isoformat()
        trend_buckets[d_str] = {
            "date": d_str,
            "submitted": 0,
            "resolved": 0,
            "critical": 0,
        }

    for c in complaints:
        cdt = _parse_iso(c.get("created_at"))
        if cdt:
            key = cdt.date().isoformat()
            if key in trend_buckets:
                trend_buckets[key]["submitted"] += 1
                if c.get("severity") == "critical":
                    trend_buckets[key]["critical"] += 1
                if c.get("status") == "resolved":
                    trend_buckets[key]["resolved"] += 1

    status_breakdown = [
        {"status": s, "count": sum(1 for c in complaints if c.get("status") == s)}
        for s in ("submitted", "under_review", "assigned", "in_progress", "resolved", "rejected")
    ]
    severity_breakdown = [
        {"severity": sev, "count": sum(1 for c in complaints if c.get("severity") == sev)}
        for sev in ("low", "medium", "high", "critical")
    ]

    # Department stats
    dept_stats = _build_department_stats(
        complaints=complaints,
        departments=departments,
        updates_by_cid=updates_by_cid,
        settings=settings,
        ai_dept_accuracy={},
        now=now,
    )

    # Recent activity feed (complaint_updates + latest complaint submissions)
    complaints_map = {str(c["id"]): c for c in complaints}
    activities: list[dict[str, Any]] = []
    for u in updates[:25]:
        c = complaints_map.get(str(u.get("complaint_id")))
        actor = users_map.get(str(u.get("updated_by")))
        activities.append({
            "id": f"upd-{u['id']}",
            "type": "status_update",
            "complaint_id": u.get("complaint_id"),
            "issue_type": c.get("issue_type") if c else "Complaint",
            "department_name": c.get("department_name") if c else "General Maintenance",
            "old_status": u.get("old_status"),
            "new_status": u.get("new_status"),
            "comment": u.get("comment"),
            "actor_name": actor.get("name") if actor else "System",
            "severity": c.get("severity") if c else None,
            "created_at": u.get("created_at"),
        })
    for c in complaints[:10]:
        activities.append({
            "id": f"new-{c['id']}",
            "type": "complaint_created",
            "complaint_id": c["id"],
            "issue_type": c.get("issue_type"),
            "department_name": c.get("department_name"),
            "old_status": None,
            "new_status": "submitted",
            "comment": f"Reported by {c.get('userName') or 'Student'}",
            "actor_name": c.get("userName") or "Student",
            "severity": c.get("severity"),
            "created_at": c.get("created_at"),
        })
    activities.sort(key=lambda x: x.get("created_at") or "", reverse=True)

    return {
        "generated_at": now.isoformat(),
        "settings_persisted": settings_persisted,
        "summary": {
            "total": total,
            "pending": pending,
            "in_progress": in_progress,
            "resolved": resolved,
            "rejected": rejected,
            "critical": critical_total,
            "critical_open": critical_open,
            "overdue": overdue,
            "pending_feedback": pending_ai_feedback,
            "resolution_rate_pct": round((resolved / total) * 100.0, 1) if total > 0 else 0.0,
            "geolocated_count": sum(
                1 for c in complaints if c.get("latitude") is not None and c.get("longitude") is not None
            ),
        },
        "trends": list(trend_buckets.values()),
        "status_breakdown": status_breakdown,
        "severity_breakdown": severity_breakdown,
        "department_stats": dept_stats,
        "recent_activities": activities[:20],
    }


# ---------------------------------------------------------------------------
# 2. Complaint Management
# ---------------------------------------------------------------------------


@router.get("/complaints")
def list_portal_complaints(
    search: str = Query(default=""),
    status: str = Query(default="all"),
    severity: str = Query(default="all"),
    department_id: str = Query(default="all"),
    overdue_only: bool = Query(default=False),
    current_user: dict = Depends(require_roles("admin")),
):
    now = _utc_now()
    settings, _ = _load_settings()
    departments, _ = _fetch_departments_raw()
    locations, _ = _fetch_locations_raw()
    updates = _fetch_all_updates_raw()
    complaints = _fetch_all_complaints_raw()

    depts_map = {str(d["id"]): d for d in departments}
    locations_map = {str(l["id"]): l for l in locations}
    updates_by_cid: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for u in updates:
        updates_by_cid[str(u.get("complaint_id"))].append(u)

    enriched = [
        _enrich_complaint(c, settings, depts_map, locations_map, updates_by_cid, now)
        for c in complaints
    ]

    if status and status != "all":
        if status == "pending":
            enriched = [c for c in enriched if c.get("status") in PENDING_STATUSES]
        else:
            enriched = [c for c in enriched if c.get("status") == status]

    if severity and severity != "all":
        enriched = [c for c in enriched if c.get("severity") == severity]

    if department_id and department_id != "all":
        enriched = [c for c in enriched if str(c.get("department_id")) == department_id]

    if overdue_only:
        enriched = [c for c in enriched if c.get("is_overdue")]

    if search.strip():
        q = search.strip().lower()
        enriched = [
            c for c in enriched
            if q in str(c.get("id") or "").lower()
            or q in str(c.get("issue_type") or "").lower()
            or q in str(c.get("description") or "").lower()
            or q in str(c.get("department_name") or "").lower()
            or q in str(c.get("userName") or "").lower()
            or q in str(c.get("userEmail") or "").lower()
            or q in str(c.get("location_label") or "").lower()
        ]

    return {
        "complaints": enriched,
        "total": len(enriched),
        "generated_at": now.isoformat(),
    }


@router.get("/complaints/{complaint_id}")
def get_portal_complaint_detail(
    complaint_id: str,
    current_user: dict = Depends(require_roles("admin")),
):
    _ensure_uuid(complaint_id, "complaint_id")
    now = _utc_now()
    settings, _ = _load_settings()
    departments, _ = _fetch_departments_raw()
    locations, _ = _fetch_locations_raw()
    users, _ = _fetch_users_raw()
    users_map = {str(u["id"]): u for u in users}
    depts_map = {str(d["id"]): d for d in departments}
    locations_map = {str(l["id"]): l for l in locations}

    complaint = get_complaint(complaint_id)
    raw_history = get_complaint_history(complaint_id)
    updates_by_cid = {complaint_id: list(reversed(raw_history))}
    enriched = _enrich_complaint(complaint, settings, depts_map, locations_map, updates_by_cid, now)

    history = [
        {
            **h,
            "actor_name": users_map.get(str(h.get("updated_by")), {}).get("name") or "System",
            "actor_role": users_map.get(str(h.get("updated_by")), {}).get("role") or "system",
        }
        for h in raw_history
    ]

    ai_fb_res = (
        supabase.table("ai_feedback")
        .select("*")
        .eq("complaint_id", complaint_id)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )
    res_fb_res = (
        supabase.table("resolution_feedback")
        .select("*")
        .eq("complaint_id", complaint_id)
        .order("created_at", desc=True)
        .limit(1)
        .execute()
    )

    return {
        "complaint": enriched,
        "history": history,
        "ai_feedback": ai_fb_res.data[0] if ai_fb_res.data else None,
        "resolution_feedback": res_fb_res.data[0] if res_fb_res.data else None,
    }


@router.post("/complaints/{complaint_id}/evidence")
async def upload_resolution_evidence(
    complaint_id: str,
    file: UploadFile = File(...),
    note: str = Form(default=""),
    mark_resolved: bool = Form(default=True),
    current_user: dict = Depends(require_roles("admin")),
):
    _ensure_uuid(complaint_id, "complaint_id")
    existing = get_complaint(complaint_id)

    data = await file.read()
    await file.close()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File must be 10 MB or smaller")

    content_type = (file.content_type or "").lower()
    filename = (file.filename or "evidence.jpg").lower()
    if "png" in content_type or filename.endswith(".png"):
        ext, final_ct = "png", "image/png"
    elif "webp" in content_type or filename.endswith(".webp"):
        ext, final_ct = "webp", "image/webp"
    elif "jpeg" in content_type or "jpg" in content_type or filename.endswith((".jpg", ".jpeg")):
        ext, final_ct = "jpg", "image/jpeg"
    else:
        raise HTTPException(status_code=400, detail="Only JPEG, PNG, and WebP images are supported")

    storage_path = f"resolutions/{complaint_id}/{uuid.uuid4()}.{ext}"
    supabase.storage.from_("complaint-images").upload(
        storage_path,
        data,
        {"content-type": final_ct},
    )
    evidence_url = supabase.storage.from_("complaint-images").get_public_url(storage_path)

    clean_note = note.strip()[:1000]
    now_iso = _utc_now().isoformat()
    old_status = existing["status"]
    new_status = "resolved" if mark_resolved else old_status

    # Attempt updating extended columns if migration 001 is applied
    column_persisted = False
    try:
        patch: dict[str, Any] = {
            "resolution_evidence_url": evidence_url,
            "resolution_evidence_note": clean_note or None,
        }
        if mark_resolved:
            patch["status"] = "resolved"
            patch["resolved_at"] = now_iso
        supabase.table("complaints").update(patch).eq("id", complaint_id).execute()
        column_persisted = True
    except Exception as exc:
        if _is_missing_relation_or_column(exc):
            if mark_resolved and old_status != "resolved":
                supabase.table("complaints").update({"status": "resolved"}).eq("id", complaint_id).execute()
        else:
            raise HTTPException(status_code=500, detail="Failed updating complaint evidence") from exc

    # Always log in complaint_updates so evidence persists even before migration
    history_comment = f"{EVIDENCE_MARKER_PREFIX} {clean_note + ' | ' if clean_note else ''}{evidence_url}"
    update_row: dict[str, Any] = {
        "complaint_id": complaint_id,
        "updated_by": str(current_user["id"]),
        "old_status": old_status,
        "new_status": new_status,
        "comment": history_comment,
    }
    try:
        supabase.table("complaint_updates").insert({**update_row, "attachment_url": evidence_url}).execute()
    except Exception as exc:
        if _is_missing_relation_or_column(exc):
            supabase.table("complaint_updates").insert(update_row).execute()
        else:
            logger.warning("Failed inserting history with attachment_url: %s", exc)

    return {
        "message": "Resolution evidence uploaded",
        "evidence_url": evidence_url,
        "column_persisted": column_persisted,
        "complaint": get_complaint(complaint_id),
    }


# ---------------------------------------------------------------------------
# 3. Campus Map
# ---------------------------------------------------------------------------


@router.get("/map")
def get_campus_map_data(
    current_user: dict = Depends(require_roles("admin")),
):
    now = _utc_now()
    settings, _ = _load_settings()
    complaints = _fetch_all_complaints_raw()
    locations, _ = _fetch_locations_raw()
    blocks, blocks_available = _fetch_blocks_raw()
    departments, _ = _fetch_departments_raw()
    depts_map = {str(d["id"]): d for d in departments}
    locations_map = {str(l["id"]): l for l in locations}

    geolocated: list[dict[str, Any]] = []
    missing_coords = 0
    block_counts: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"label": "", "total": 0, "open": 0, "critical": 0, "resolved": 0}
    )

    for c in complaints:
        lat = c.get("latitude")
        lng = c.get("longitude")
        loc = locations_map.get(str(c.get("location_id"))) if c.get("location_id") else None

        if lat is None or lng is None:
            if loc and loc.get("latitude") is not None and loc.get("longitude") is not None:
                lat, lng = loc["latitude"], loc["longitude"]

        group_label = (loc.get("building") if loc and loc.get("building") else None) or "Unassigned Location"
        bc = block_counts[group_label]
        bc["label"] = group_label
        bc["total"] += 1
        if c.get("status") in ACTIVE_STATUSES:
            bc["open"] += 1
        if c.get("severity") == "critical" and c.get("status") in ACTIVE_STATUSES:
            bc["critical"] += 1
        if c.get("status") == "resolved":
            bc["resolved"] += 1

        if lat is None or lng is None:
            missing_coords += 1
            continue

        dept_sla = depts_map.get(str(c.get("department_id")), {}).get("sla_hours")
        sla_h = _get_sla_hours(c.get("severity"), settings, dept_sla)
        cdt = _parse_iso(c.get("created_at"))
        is_overdue = bool(cdt and c.get("status") in ACTIVE_STATUSES and now > (cdt + timedelta(hours=sla_h)))

        geolocated.append({
            "id": c["id"],
            "issue_type": c.get("issue_type"),
            "description": c.get("description"),
            "severity": c.get("severity"),
            "status": c.get("status"),
            "department_id": c.get("department_id"),
            "department_name": c.get("department_name"),
            "image_url": c.get("image_url"),
            "latitude": float(lat),
            "longitude": float(lng),
            "location_label": (
                " · ".join(str(p) for p in [loc.get("building"), loc.get("floor"), loc.get("room")] if p)
                if loc else None
            ),
            "userName": c.get("userName"),
            "created_at": c.get("created_at"),
            "is_overdue": is_overdue,
        })

    # Compute real centroid from geolocated complaints or saved campus center
    center_lat = settings.get("campus_center_lat")
    center_lng = settings.get("campus_center_lng")
    if (center_lat is None or center_lng is None) and geolocated:
        center_lat = round(sum(m["latitude"] for m in geolocated) / len(geolocated), 6)
        center_lng = round(sum(m["longitude"] for m in geolocated) / len(geolocated), 6)

    block_summary = sorted(block_counts.values(), key=lambda x: (-x["total"], x["label"]))

    return {
        "markers": geolocated,
        "total_complaints": len(complaints),
        "geolocated_count": len(geolocated),
        "missing_coordinates_count": missing_coords,
        "blocks": blocks,
        "blocks_table_available": blocks_available,
        "locations": [l for l in locations if l.get("latitude") is not None and l.get("longitude") is not None],
        "block_issue_summary": block_summary,
        "center": (
            {"lat": center_lat, "lng": center_lng}
            if center_lat is not None and center_lng is not None
            else None
        ),
    }


# ---------------------------------------------------------------------------
# 4. Campus Location & Block Management
# ---------------------------------------------------------------------------


@router.get("/locations")
def list_portal_locations(
    current_user: dict = Depends(require_roles("admin")),
):
    locations, extended_cols = _fetch_locations_raw()
    blocks, blocks_available = _fetch_blocks_raw()
    departments, _ = _fetch_departments_raw()
    complaints = _fetch_all_complaints_raw()

    depts_map = {str(d["id"]): d for d in departments}
    blocks_map = {str(b["id"]): b for b in blocks}
    counts_by_loc: dict[str, int] = defaultdict(int)
    for c in complaints:
        if c.get("location_id"):
            counts_by_loc[str(c["location_id"])] += 1

    hydrated_locations = []
    for l in locations:
        lid = str(l["id"])
        dept = depts_map.get(str(l.get("department_id"))) if l.get("department_id") else None
        blk = blocks_map.get(str(l.get("block_id"))) if l.get("block_id") else None
        hydrated_locations.append({
            **l,
            "department_name": dept["name"] if dept else None,
            "block_name": blk["name"] if blk else None,
            "complaint_count": counts_by_loc.get(lid, 0),
        })

    hydrated_blocks = []
    for b in blocks:
        dept = depts_map.get(str(b.get("default_department_id"))) if b.get("default_department_id") else None
        loc_count = sum(
            1 for l in locations
            if str(l.get("block_id") or "") == str(b["id"])
            or (l.get("building") or "").strip().lower() == (b.get("name") or "").strip().lower()
        )
        hydrated_blocks.append({
            **b,
            "default_department_name": dept["name"] if dept else None,
            "location_count": loc_count,
        })

    return {
        "locations": hydrated_locations,
        "blocks": hydrated_blocks,
        "blocks_table_available": blocks_available,
        "extended_location_columns_available": extended_cols,
        "migration_required_for_blocks": not blocks_available,
    }


@router.post("/locations")
def create_portal_location(
    payload: LocationPayload,
    current_user: dict = Depends(require_roles("admin")),
):
    base_data: dict[str, Any] = {
        "building": payload.building.strip(),
        "floor": payload.floor.strip() if payload.floor else None,
        "room": payload.room.strip() if payload.room else None,
        "latitude": payload.latitude,
        "longitude": payload.longitude,
        "description": payload.description.strip() if payload.description else None,
    }
    ext_data: dict[str, Any] = {}
    if payload.block_id:
        ext_data["block_id"] = payload.block_id
    if payload.department_id:
        ext_data["department_id"] = payload.department_id
    if payload.location_type:
        ext_data["location_type"] = payload.location_type
    slug = (payload.qr_code_slug or "").strip()
    if slug:
        ext_data["qr_code_slug"] = slug
    if payload.boundary_geojson is not None:
        ext_data["boundary_geojson"] = payload.boundary_geojson
    if payload.is_active is not None:
        ext_data["is_active"] = payload.is_active

    try:
        res = supabase.table("locations").insert({**base_data, **ext_data}).execute()
        if not res.data:
            raise HTTPException(status_code=500, detail="Failed to create location")
        return {"location": res.data[0], "extended_saved": True}
    except Exception as exc:
        if ext_data and _is_missing_relation_or_column(exc):
            res = supabase.table("locations").insert(base_data).execute()
            if not res.data:
                raise HTTPException(status_code=500, detail="Failed to create location")
            return {
                "location": res.data[0],
                "extended_saved": False,
                "notice": "Saved core location fields. Run migration 001_admin_portal_schema.sql to persist department mapping, boundaries, and QR slugs.",
            }
        raise HTTPException(status_code=400, detail=f"Failed to create location: {exc}") from exc


@router.patch("/locations/{location_id}")
def update_portal_location(
    location_id: str,
    payload: LocationPayload,
    current_user: dict = Depends(require_roles("admin")),
):
    _ensure_uuid(location_id, "location_id")
    base_data: dict[str, Any] = {
        "building": payload.building.strip(),
        "floor": payload.floor.strip() if payload.floor else None,
        "room": payload.room.strip() if payload.room else None,
        "latitude": payload.latitude,
        "longitude": payload.longitude,
        "description": payload.description.strip() if payload.description else None,
    }
    ext_data: dict[str, Any] = {
        "block_id": payload.block_id or None,
        "department_id": payload.department_id or None,
        "location_type": payload.location_type or "room",
        "qr_code_slug": (payload.qr_code_slug or "").strip() or None,
        "boundary_geojson": payload.boundary_geojson,
        "is_active": True if payload.is_active is None else payload.is_active,
        "updated_at": _utc_now().isoformat(),
    }
    try:
        res = supabase.table("locations").update({**base_data, **ext_data}).eq("id", location_id).execute()
        if not res.data:
            raise HTTPException(status_code=404, detail="Location not found")
        return {"location": res.data[0], "extended_saved": True}
    except HTTPException:
        raise
    except Exception as exc:
        if _is_missing_relation_or_column(exc):
            res = supabase.table("locations").update(base_data).eq("id", location_id).execute()
            if not res.data:
                raise HTTPException(status_code=404, detail="Location not found")
            return {
                "location": res.data[0],
                "extended_saved": False,
                "notice": "Updated core location fields. Run migration 001_admin_portal_schema.sql for extended metadata.",
            }
        raise HTTPException(status_code=400, detail=f"Failed to update location: {exc}") from exc


@router.delete("/locations/{location_id}")
def delete_portal_location(
    location_id: str,
    current_user: dict = Depends(require_roles("admin")),
):
    _ensure_uuid(location_id, "location_id")
    res = supabase.table("locations").delete().eq("id", location_id).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Location not found")
    return {"message": "Location deleted", "id": location_id}


@router.post("/blocks")
def create_campus_block(
    payload: CampusBlockPayload,
    current_user: dict = Depends(require_roles("admin")),
):
    data = {
        "name": payload.name.strip(),
        "code": payload.code.strip().upper(),
        "description": payload.description.strip() if payload.description else None,
        "default_department_id": payload.default_department_id or None,
        "boundary_geojson": payload.boundary_geojson,
        "center_lat": payload.center_lat,
        "center_lng": payload.center_lng,
    }
    try:
        res = supabase.table("campus_blocks").insert(data).execute()
        if not res.data:
            raise HTTPException(status_code=500, detail="Failed to create campus block")
        return {"block": res.data[0]}
    except HTTPException:
        raise
    except Exception as exc:
        if _is_missing_relation_or_column(exc):
            raise HTTPException(
                status_code=503,
                detail="Table 'campus_blocks' does not exist yet. Run backend/migrations/001_admin_portal_schema.sql in Supabase SQL Editor.",
            ) from exc
        raise HTTPException(status_code=400, detail=f"Failed to create campus block: {exc}") from exc


@router.patch("/blocks/{block_id}")
def update_campus_block(
    block_id: str,
    payload: CampusBlockPayload,
    current_user: dict = Depends(require_roles("admin")),
):
    _ensure_uuid(block_id, "block_id")
    data = {
        "name": payload.name.strip(),
        "code": payload.code.strip().upper(),
        "description": payload.description.strip() if payload.description else None,
        "default_department_id": payload.default_department_id or None,
        "boundary_geojson": payload.boundary_geojson,
        "center_lat": payload.center_lat,
        "center_lng": payload.center_lng,
        "updated_at": _utc_now().isoformat(),
    }
    try:
        res = supabase.table("campus_blocks").update(data).eq("id", block_id).execute()
        if not res.data:
            raise HTTPException(status_code=404, detail="Campus block not found")
        return {"block": res.data[0]}
    except HTTPException:
        raise
    except Exception as exc:
        if _is_missing_relation_or_column(exc):
            raise HTTPException(
                status_code=503,
                detail="Table 'campus_blocks' does not exist yet. Run backend/migrations/001_admin_portal_schema.sql in Supabase SQL Editor.",
            ) from exc
        raise HTTPException(status_code=400, detail=f"Failed to update campus block: {exc}") from exc


@router.delete("/blocks/{block_id}")
def delete_campus_block(
    block_id: str,
    current_user: dict = Depends(require_roles("admin")),
):
    _ensure_uuid(block_id, "block_id")
    try:
        res = supabase.table("campus_blocks").delete().eq("id", block_id).execute()
        if not res.data:
            raise HTTPException(status_code=404, detail="Campus block not found")
        return {"message": "Campus block deleted", "id": block_id}
    except HTTPException:
        raise
    except Exception as exc:
        if _is_missing_relation_or_column(exc):
            raise HTTPException(
                status_code=503,
                detail="Table 'campus_blocks' does not exist yet. Run backend/migrations/001_admin_portal_schema.sql in Supabase SQL Editor.",
            ) from exc
        raise HTTPException(status_code=400, detail=f"Failed to delete campus block: {exc}") from exc


# ---------------------------------------------------------------------------
# 5. Department Management
# ---------------------------------------------------------------------------


@router.get("/departments")
def list_portal_departments(
    current_user: dict = Depends(require_roles("admin")),
):
    now = _utc_now()
    settings, _ = _load_settings()
    departments, has_sla = _fetch_departments_raw()
    complaints = _fetch_all_complaints_raw()
    updates = _fetch_all_updates_raw()
    updates_by_cid: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for u in updates:
        updates_by_cid[str(u.get("complaint_id"))].append(u)

    fb_analytics = feedback_service.compute_feedback_analytics()
    ai_dept_acc = {
        str(d["department"]).lower(): d
        for d in (fb_analytics.get("department_accuracy") or [])
    }

    dept_stats = _build_department_stats(
        complaints=complaints,
        departments=departments,
        updates_by_cid=updates_by_cid,
        settings=settings,
        ai_dept_accuracy=ai_dept_acc,
        now=now,
    )
    return {
        "departments": dept_stats,
        "sla_column_available": has_sla,
        "generated_at": now.isoformat(),
    }


@router.post("/departments")
def create_portal_department(
    payload: DepartmentCreatePayload,
    current_user: dict = Depends(require_roles("admin")),
):
    base = {
        "name": payload.name.strip(),
        "description": payload.description.strip(),
    }
    ext = {"sla_hours": payload.sla_hours} if payload.sla_hours is not None else {}
    try:
        res = supabase.table("departments").insert({**base, **ext}).execute()
        return {"department": res.data[0] if res.data else base, "sla_saved": bool(ext)}
    except Exception as exc:
        if ext and _is_missing_relation_or_column(exc):
            res = supabase.table("departments").insert(base).execute()
            return {
                "department": res.data[0] if res.data else base,
                "sla_saved": False,
                "notice": "Department saved. Run migration 001_admin_portal_schema.sql to persist custom SLA hours.",
            }
        raise HTTPException(status_code=400, detail=f"Failed to create department: {exc}") from exc


@router.patch("/departments/{department_id}")
def update_portal_department(
    department_id: str,
    payload: DepartmentUpdatePayload,
    current_user: dict = Depends(require_roles("admin")),
):
    _ensure_uuid(department_id, "department_id")
    base: dict[str, Any] = {}
    if payload.name is not None:
        base["name"] = payload.name.strip()
    if payload.description is not None:
        base["description"] = payload.description.strip()
    ext: dict[str, Any] = {}
    if payload.sla_hours is not None:
        ext["sla_hours"] = payload.sla_hours

    if not base and not ext:
        raise HTTPException(status_code=400, detail="No fields provided to update")

    try:
        res = supabase.table("departments").update({**base, **ext}).eq("id", department_id).execute()
        if not res.data:
            raise HTTPException(status_code=404, detail="Department not found")
        return {"department": res.data[0], "sla_saved": True}
    except HTTPException:
        raise
    except Exception as exc:
        if ext and _is_missing_relation_or_column(exc):
            if not base:
                raise HTTPException(
                    status_code=503,
                    detail="Column 'departments.sla_hours' does not exist yet. Run backend/migrations/001_admin_portal_schema.sql.",
                ) from exc
            res = supabase.table("departments").update(base).eq("id", department_id).execute()
            if not res.data:
                raise HTTPException(status_code=404, detail="Department not found")
            return {"department": res.data[0], "sla_saved": False}
        raise HTTPException(status_code=400, detail=f"Failed to update department: {exc}") from exc


# ---------------------------------------------------------------------------
# 6 & 7. AI Analytics (Complaints ONLY — zero Lost & Found data)
# ---------------------------------------------------------------------------


@router.get("/analytics/ai")
def get_portal_ai_analytics(
    current_user: dict = Depends(require_roles("admin")),
):
    raw = feedback_service.compute_feedback_analytics()

    # Pull complaint-only AI feedback rows for inference latency & confidence charts
    ai_rows = (
        supabase.table("ai_feedback")
        .select("id, model_name, inference_time_ms, feedback_rating, verification_status, original_prediction, created_at")
        .order("created_at", desc=False)
        .execute()
    ).data or []

    model_buckets: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"model": "", "count": 0, "times": []}
    )
    inference_series = []
    for r in ai_rows:
        model_name = r.get("model_name") or "unknown"
        mb = model_buckets[model_name]
        mb["model"] = model_name
        mb["count"] += 1
        inf = r.get("inference_time_ms")
        if isinstance(inf, (int, float)) and inf >= 0:
            mb["times"].append(float(inf))
            inference_series.append({
                "date": (r.get("created_at") or "")[:10],
                "inference_time_ms": int(inf),
                "model_name": model_name,
                "verification_status": r.get("verification_status"),
            })

    model_breakdown = [
        {
            "model": m["model"],
            "count": m["count"],
            "avg_inference_ms": round(sum(m["times"]) / len(m["times"]), 1) if m["times"] else None,
        }
        for m in model_buckets.values()
    ]

    # Return strictly complaint-scoped AI analytics (NO lost_found_feedback_counts, match_precision, match_score_breakdown)
    return {
        "generated_at": raw.get("generated_at"),
        "accuracy_basis": raw.get("accuracy_basis"),
        "min_confident_sample_size": raw.get("min_confident_sample_size"),
        "ai_feedback_counts": raw.get("ai_feedback_counts"),
        "classification_accuracy": raw.get("classification_accuracy"),
        "department_routing_accuracy": raw.get("department_routing_accuracy"),
        "severity_accuracy": raw.get("severity_accuracy"),
        "inference_time": raw.get("inference_time"),
        "student_satisfaction": raw.get("student_satisfaction"),
        "rating_distribution_verified": raw.get("rating_distribution_verified"),
        "rating_distribution_all": raw.get("rating_distribution_all"),
        "department_accuracy": raw.get("department_accuracy"),
        "model_breakdown": model_breakdown,
        "inference_series": inference_series[-50:],
    }


# ---------------------------------------------------------------------------
# 8. User Management
# ---------------------------------------------------------------------------


@router.get("/users")
def list_portal_users(
    search: str = Query(default=""),
    role: str = Query(default="all"),
    status: str = Query(default="all"),
    current_user: dict = Depends(require_roles("admin")),
):
    users, has_is_active = _fetch_users_raw()
    complaints = _fetch_all_complaints_raw()

    by_user: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for c in complaints:
        by_user[str(c.get("user_id") or "")].append(c)

    result = []
    for u in users:
        uid = str(u["id"])
        uc = by_user.get(uid, [])
        is_active = bool(u.get("is_active", True))
        item = {
            "id": uid,
            "name": u.get("name") or "Unnamed",
            "email": u.get("email") or "",
            "role": u.get("role") or "student",
            "is_active": is_active,
            "created_at": u.get("created_at"),
            "total_complaints": len(uc),
            "open_complaints": sum(1 for c in uc if c.get("status") in ACTIVE_STATUSES),
            "resolved_complaints": sum(1 for c in uc if c.get("status") == "resolved"),
            "critical_complaints": sum(1 for c in uc if c.get("severity") == "critical"),
            "last_complaint_at": uc[0].get("created_at") if uc else None,
        }
        result.append(item)

    if role and role != "all":
        result = [u for u in result if u["role"] == role]
    if status == "active":
        result = [u for u in result if u["is_active"]]
    elif status == "inactive":
        result = [u for u in result if not u["is_active"]]
    if search.strip():
        q = search.strip().lower()
        result = [
            u for u in result
            if q in u["name"].lower()
            or q in u["email"].lower()
            or q in u["role"].lower()
        ]

    return {
        "users": result,
        "total": len(result),
        "status_column_available": has_is_active,
    }


@router.get("/users/{user_id}")
def get_portal_user_detail(
    user_id: str,
    current_user: dict = Depends(require_roles("admin")),
):
    _ensure_uuid(user_id, "user_id")
    u_res = supabase.table("users").select("*").eq("id", user_id).limit(1).execute()
    if not u_res.data:
        raise HTTPException(status_code=404, detail="User not found")
    user = dict(u_res.data[0])
    user.setdefault("is_active", True)

    c_res = (
        supabase.table("complaints")
        .select(SELECT_FIELDS)
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .execute()
    )
    complaints = [format_complaint(dict(c)) for c in (c_res.data or [])]

    return {
        "user": user,
        "complaints": complaints,
    }


@router.patch("/users/{user_id}/status")
def update_portal_user_status(
    user_id: str,
    payload: UserStatusPayload,
    current_user: dict = Depends(require_roles("admin")),
):
    _ensure_uuid(user_id, "user_id")
    if str(current_user["id"]) == user_id and not payload.is_active:
        raise HTTPException(status_code=400, detail="You cannot deactivate your own admin account")

    try:
        res = (
            supabase.table("users")
            .update({"is_active": payload.is_active, "updated_at": _utc_now().isoformat()})
            .eq("id", user_id)
            .execute()
        )
        if not res.data:
            raise HTTPException(status_code=404, detail="User not found")
        return {"user": res.data[0], "message": "Account status updated"}
    except HTTPException:
        raise
    except Exception as exc:
        if _is_missing_relation_or_column(exc):
            raise HTTPException(
                status_code=503,
                detail="Column 'users.is_active' does not exist yet. Run backend/migrations/001_admin_portal_schema.sql in Supabase SQL Editor.",
            ) from exc
        raise HTTPException(status_code=400, detail=f"Failed to update user status: {exc}") from exc


# ---------------------------------------------------------------------------
# 9. Reports & Exports (CSV + structured JSON for PDF)
# ---------------------------------------------------------------------------


@router.get("/reports/data")
def get_report_data(
    report_type: Literal["complaints", "departments", "ai_performance"] = Query(default="complaints"),
    date_from: Optional[str] = Query(default=None),
    date_to: Optional[str] = Query(default=None),
    department_id: str = Query(default="all"),
    current_user: dict = Depends(require_roles("admin")),
):
    now = _utc_now()
    settings, _ = _load_settings()
    departments, _ = _fetch_departments_raw()
    complaints = _fetch_all_complaints_raw()
    updates = _fetch_all_updates_raw()
    depts_map = {str(d["id"]): d for d in departments}
    updates_by_cid: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for u in updates:
        updates_by_cid[str(u.get("complaint_id"))].append(u)

    from_dt = _parse_iso(date_from) if date_from else None
    to_dt = _parse_iso(date_to) if date_to else None
    if to_dt and len(date_to or "") == 10:
        to_dt = to_dt + timedelta(days=1)

    filtered = complaints
    if from_dt:
        filtered = [c for c in filtered if (_parse_iso(c.get("created_at")) or datetime.min.replace(tzinfo=timezone.utc)) >= from_dt]
    if to_dt:
        filtered = [c for c in filtered if (_parse_iso(c.get("created_at")) or datetime.max.replace(tzinfo=timezone.utc)) < to_dt]
    if department_id and department_id != "all":
        filtered = [c for c in filtered if str(c.get("department_id")) == department_id]

    if report_type == "complaints":
        rows = []
        for c in filtered:
            cdt = _parse_iso(c.get("created_at"))
            sla_h = _get_sla_hours(c.get("severity"), settings, depts_map.get(str(c.get("department_id")), {}).get("sla_hours"))
            is_overdue = bool(cdt and c.get("status") in ACTIVE_STATUSES and now > (cdt + timedelta(hours=sla_h)))
            rows.append({
                "id": c["id"],
                "issue_type": c.get("issue_type"),
                "department": c.get("department_name"),
                "severity": c.get("severity"),
                "status": c.get("status"),
                "reporter": c.get("userName") or c.get("userEmail") or "Unknown",
                "overdue": "Yes" if is_overdue else "No",
                "created_at": c.get("created_at"),
                "description": c.get("description"),
            })
        return {
            "report_type": "complaints",
            "title": "Campus Complaints Report",
            "generated_at": now.isoformat(),
            "filters": {"date_from": date_from, "date_to": date_to, "department_id": department_id},
            "summary": {
                "total": len(rows),
                "pending": sum(1 for c in filtered if c.get("status") in PENDING_STATUSES),
                "in_progress": sum(1 for c in filtered if c.get("status") == "in_progress"),
                "resolved": sum(1 for c in filtered if c.get("status") == "resolved"),
                "critical": sum(1 for c in filtered if c.get("severity") == "critical"),
            },
            "columns": ["ID", "Issue Type", "Department", "Severity", "Status", "Reporter", "Overdue", "Created At"],
            "rows": rows,
        }

    if report_type == "departments":
        fb = feedback_service.compute_feedback_analytics()
        ai_dept_acc = {str(d["department"]).lower(): d for d in (fb.get("department_accuracy") or [])}
        dept_rows = _build_department_stats(filtered, departments, updates_by_cid, settings, ai_dept_acc, now)
        if department_id and department_id != "all":
            dept_rows = [d for d in dept_rows if d["id"] == department_id]
        return {
            "report_type": "departments",
            "title": "Department Performance Report",
            "generated_at": now.isoformat(),
            "filters": {"date_from": date_from, "date_to": date_to, "department_id": department_id},
            "summary": {
                "departments": len(dept_rows),
                "total_complaints": sum(d["total_complaints"] for d in dept_rows),
                "total_overdue": sum(d["overdue"] for d in dept_rows),
                "total_resolved": sum(d["resolved"] for d in dept_rows),
            },
            "columns": ["Department", "Total", "Pending", "In Progress", "Resolved", "Overdue", "Resolution Rate (%)", "Avg Resolution (hrs)", "AI Routing Acc (%)"],
            "rows": dept_rows,
        }

    # ai_performance (complaints only)
    ai = get_portal_ai_analytics(current_user=current_user)
    rows = [
        {
            "metric": "Classification Accuracy (Verified Only)",
            "value": f"{ai['classification_accuracy']['percentage']}%" if ai["classification_accuracy"]["percentage"] is not None else "Insufficient data",
            "correct": ai["classification_accuracy"]["correct"],
            "sample": ai["classification_accuracy"]["total"],
            "status": ai["classification_accuracy"]["status"],
        },
        {
            "metric": "Department Routing Accuracy (Verified Only)",
            "value": f"{ai['department_routing_accuracy']['percentage']}%" if ai["department_routing_accuracy"]["percentage"] is not None else "Insufficient data",
            "correct": ai["department_routing_accuracy"]["correct"],
            "sample": ai["department_routing_accuracy"]["total"],
            "status": ai["department_routing_accuracy"]["status"],
        },
        {
            "metric": "Severity Accuracy (Verified Only)",
            "value": f"{ai['severity_accuracy']['percentage']}%" if ai["severity_accuracy"]["percentage"] is not None else "Insufficient data",
            "correct": ai["severity_accuracy"]["correct"],
            "sample": ai["severity_accuracy"]["total"],
            "status": ai["severity_accuracy"]["status"],
        },
        {
            "metric": "Average Inference Time",
            "value": f"{ai['inference_time']['avg_ms']} ms" if ai["inference_time"]["avg_ms"] is not None else "No samples",
            "correct": "-",
            "sample": ai["inference_time"]["sample_count"],
            "status": ai["inference_time"]["status"],
        },
        {
            "metric": "Student Satisfaction Rating",
            "value": f"{ai['student_satisfaction']['avg_rating']} / 5" if ai["student_satisfaction"]["avg_rating"] is not None else "No ratings",
            "correct": ai["student_satisfaction"]["issue_resolved_count"],
            "sample": ai["student_satisfaction"]["response_count"],
            "status": ai["student_satisfaction"]["status"],
        },
    ]
    return {
        "report_type": "ai_performance",
        "title": "AI Performance & HITL Verification Report",
        "generated_at": now.isoformat(),
        "filters": {"date_from": date_from, "date_to": date_to, "department_id": department_id},
        "summary": {
            "total_ai_feedback": ai["ai_feedback_counts"]["total"],
            "verified_feedback": ai["ai_feedback_counts"]["verified"],
            "pending_feedback": ai["ai_feedback_counts"]["pending"],
            "rejected_feedback": ai["ai_feedback_counts"]["rejected"],
        },
        "columns": ["Metric", "Value", "Correct / Resolved", "Sample Size", "Data Status"],
        "rows": rows,
        "department_accuracy": ai["department_accuracy"],
    }


@router.get("/reports/export.csv")
def export_report_csv(
    report_type: Literal["complaints", "departments", "ai_performance"] = Query(default="complaints"),
    date_from: Optional[str] = Query(default=None),
    date_to: Optional[str] = Query(default=None),
    department_id: str = Query(default="all"),
    current_user: dict = Depends(require_roles("admin")),
):
    report = get_report_data(
        report_type=report_type,
        date_from=date_from,
        date_to=date_to,
        department_id=department_id,
        current_user=current_user,
    )
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([_csv_safe(col) for col in report["columns"]])

    for r in report["rows"]:
        if report_type == "complaints":
            writer.writerow([
                _csv_safe(r["id"]),
                _csv_safe(r["issue_type"]),
                _csv_safe(r["department"]),
                _csv_safe(r["severity"]),
                _csv_safe(r["status"]),
                _csv_safe(r["reporter"]),
                _csv_safe(r["overdue"]),
                _csv_safe(r["created_at"]),
            ])
        elif report_type == "departments":
            writer.writerow([
                _csv_safe(r["name"]),
                _csv_safe(r["total_complaints"]),
                _csv_safe(r["pending"]),
                _csv_safe(r["in_progress"]),
                _csv_safe(r["resolved"]),
                _csv_safe(r["overdue"]),
                _csv_safe(r["resolution_rate_pct"]),
                _csv_safe(r["avg_resolution_hours"] if r["avg_resolution_hours"] is not None else "N/A"),
                _csv_safe(r["ai_routing_accuracy_pct"] if r["ai_routing_accuracy_pct"] is not None else "Insufficient data"),
            ])
        else:
            writer.writerow([
                _csv_safe(r["metric"]),
                _csv_safe(r["value"]),
                _csv_safe(r["correct"]),
                _csv_safe(r["sample"]),
                _csv_safe(r["status"]),
            ])

    buf.seek(0)
    filename = f"snapit_{report_type}_report_{_utc_now().date().isoformat()}.csv"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# 10. Notifications & Settings
# ---------------------------------------------------------------------------


@router.get("/notifications")
def get_portal_notifications(
    current_user: dict = Depends(require_roles("admin")),
):
    now = _utc_now()
    settings, settings_persisted = _load_settings()
    complaints = _fetch_all_complaints_raw()
    departments, _ = _fetch_departments_raw()
    depts_map = {str(d["id"]): d for d in departments}

    critical_alerts = []
    overdue_alerts = []

    for c in complaints:
        if c.get("status") not in ACTIVE_STATUSES:
            continue
        cdt = _parse_iso(c.get("created_at"))
        dept_sla = depts_map.get(str(c.get("department_id")), {}).get("sla_hours")
        sla_h = _get_sla_hours(c.get("severity"), settings, dept_sla)
        due_dt = cdt + timedelta(hours=sla_h) if cdt else None
        is_overdue = bool(due_dt and now > due_dt)

        if c.get("severity") == "critical" and settings.get("notify_critical", True):
            critical_alerts.append({
                "id": f"crit-{c['id']}",
                "type": "critical",
                "title": f"Critical: {c.get('issue_type')}",
                "subtitle": f"{c.get('department_name')} · Status: {c.get('status')}",
                "complaint_id": c["id"],
                "severity": "critical",
                "created_at": c.get("created_at"),
            })
        if is_overdue and settings.get("notify_overdue", True):
            overdue_hrs = round((now - due_dt).total_seconds() / 3600.0, 1) if due_dt else 0
            overdue_alerts.append({
                "id": f"over-{c['id']}",
                "type": "overdue",
                "title": f"Overdue ({overdue_hrs}h past SLA): {c.get('issue_type')}",
                "subtitle": f"{c.get('department_name')} · Severity: {c.get('severity')}",
                "complaint_id": c["id"],
                "severity": c.get("severity"),
                "overdue_hours": overdue_hrs,
                "created_at": c.get("created_at"),
            })

    pending_feedback_alerts = []
    if settings.get("notify_pending_feedback", True):
        pending_rows = feedback_service.admin_list_ai_feedback(verification_status="pending")
        for r in pending_rows:
            pending_feedback_alerts.append({
                "id": f"fb-{r['id']}",
                "type": "pending_feedback",
                "title": f"AI feedback pending review: {(r.get('complaint') or {}).get('issue_type') or 'Complaint'}",
                "subtitle": f"Rating: {r.get('feedback_rating') or 'unrated'} · Submitted by {r.get('student_name') or 'Student'}",
                "feedback_id": r["id"],
                "complaint_id": r.get("complaint_id"),
                "severity": "medium",
                "created_at": r.get("created_at"),
            })

    all_alerts = critical_alerts + overdue_alerts + pending_feedback_alerts
    return {
        "generated_at": now.isoformat(),
        "settings_persisted": settings_persisted,
        "counts": {
            "total": len(all_alerts),
            "critical": len(critical_alerts),
            "overdue": len(overdue_alerts),
            "pending_feedback": len(pending_feedback_alerts),
        },
        "critical": critical_alerts,
        "overdue": overdue_alerts,
        "pending_feedback": pending_feedback_alerts,
    }


@router.get("/settings")
def get_portal_settings(
    current_user: dict = Depends(require_roles("admin")),
):
    settings, persisted = _load_settings()
    return {
        "settings": settings,
        "persisted": persisted,
        "migration_required": not persisted,
    }


@router.patch("/settings")
def update_portal_settings(
    payload: AdminSettingsPayload,
    current_user: dict = Depends(require_roles("admin")),
):
    updates = payload.model_dump(exclude_none=True)
    if not updates:
        raise HTTPException(status_code=400, detail="No settings provided")

    updates["updated_by"] = str(current_user["id"])
    updates["updated_at"] = _utc_now().isoformat()

    try:
        res = (
            supabase.table("admin_settings")
            .upsert({"id": "default", **DEFAULT_SETTINGS, **updates})
            .execute()
        )
        saved = res.data[0] if res.data else {**DEFAULT_SETTINGS, **updates}
        return {"settings": saved, "persisted": True, "message": "Settings saved"}
    except Exception as exc:
        if _is_missing_relation_or_column(exc):
            raise HTTPException(
                status_code=503,
                detail="Table 'admin_settings' does not exist yet. Run backend/migrations/001_admin_portal_schema.sql in Supabase SQL Editor to persist settings.",
            ) from exc
        raise HTTPException(status_code=400, detail=f"Failed to save settings: {exc}") from exc
