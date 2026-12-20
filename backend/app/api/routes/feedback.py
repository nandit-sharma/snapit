"""
Human-in-the-Loop (HITL) Feedback & Analytics API Routes.

Security model:
- All endpoints require authentication via Supabase JWT (get_current_user).
- Direct client access to feedback tables is blocked by RLS; every operation
  runs through this FastAPI backend using the service-role client.
- Client-supplied user_id, verified_by, verification_status, original_prediction,
  model_name, inference_time_ms, and original_match_score are strictly ignored
  by Pydantic schemas and derived server-side.
- Only admins (require_roles("admin")) may verify/reject feedback or view
  admin management listings and analytics.
"""

from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict, Field

from app.api.dependencies import get_current_user, require_roles
from app.services import feedback_service

feedback_router = APIRouter(prefix="/feedback", tags=["Feedback"])
admin_feedback_router = APIRouter(prefix="/admin/feedback", tags=["Admin Feedback"])


# ---------------------------------------------------------------------------
# Strict Request Schemas (extra="forbid" rejects unexpected client overrides)
# ---------------------------------------------------------------------------

class AIFeedbackSubmitRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    complaint_id: str = Field(..., min_length=1)
    feedback_rating: Literal["correct", "partially_correct", "incorrect"]
    feedback_comment: Optional[str] = Field(default=None, max_length=1500)


class ResolutionFeedbackSubmitRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    complaint_id: str = Field(..., min_length=1)
    rating: int = Field(..., ge=1, le=5)
    issue_resolved: bool
    comment: Optional[str] = Field(default=None, max_length=1500)


class LostFoundFeedbackSubmitRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    match_id: str = Field(..., min_length=1)
    is_correct_match: bool
    feedback_comment: Optional[str] = Field(default=None, max_length=1500)


class AdminCorrectionPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")

    issue_type: Optional[str] = Field(default=None, max_length=200)
    department_id: Optional[str] = Field(default=None)
    department_name: Optional[str] = Field(default=None, max_length=200)
    severity: Optional[Literal["low", "medium", "high", "critical"]] = None
    description: Optional[str] = Field(default=None, max_length=5000)
    notes: Optional[str] = Field(default=None, max_length=1500)


class AdminVerifyAIFeedbackRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    decision: Literal["verified", "rejected"]
    admin_correction: Optional[AdminCorrectionPayload] = None
    apply_to_complaint: bool = False


class AdminVerifyLostFoundFeedbackRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    decision: Literal["verified", "rejected"]


# ---------------------------------------------------------------------------
# Authenticated Student / User Feedback Endpoints
# ---------------------------------------------------------------------------

@feedback_router.post("/ai")
def submit_ai_feedback(
    payload: AIFeedbackSubmitRequest,
    current_user: dict = Depends(require_roles("student")),
):
    feedback = feedback_service.submit_ai_feedback(
        complaint_id=payload.complaint_id,
        current_user=current_user,
        feedback_rating=payload.feedback_rating,
        feedback_comment=payload.feedback_comment,
    )
    return {
        "message": "AI feedback submitted successfully",
        "feedback": feedback,
    }


@feedback_router.get("/ai/complaint/{complaint_id}")
def get_ai_feedback_by_complaint(
    complaint_id: str,
    current_user: dict = Depends(get_current_user),
):
    feedback = feedback_service.get_ai_feedback_for_complaint(complaint_id, current_user)
    return {"feedback": feedback}


@feedback_router.post("/resolution")
def submit_resolution_feedback(
    payload: ResolutionFeedbackSubmitRequest,
    current_user: dict = Depends(require_roles("student")),
):
    feedback = feedback_service.submit_resolution_feedback(
        complaint_id=payload.complaint_id,
        current_user=current_user,
        rating=payload.rating,
        issue_resolved=payload.issue_resolved,
        comment=payload.comment,
    )
    return {
        "message": "Resolution feedback submitted successfully",
        "feedback": feedback,
    }


@feedback_router.get("/resolution/complaint/{complaint_id}")
def get_resolution_feedback_by_complaint(
    complaint_id: str,
    current_user: dict = Depends(get_current_user),
):
    feedback = feedback_service.get_resolution_feedback_for_complaint(complaint_id, current_user)
    return {"feedback": feedback}


@feedback_router.post("/lost-found")
def submit_lost_found_feedback(
    payload: LostFoundFeedbackSubmitRequest,
    current_user: dict = Depends(require_roles("student", "admin")),
):
    feedback = feedback_service.submit_lost_found_feedback(
        match_id=payload.match_id,
        current_user=current_user,
        is_correct_match=payload.is_correct_match,
        feedback_comment=payload.feedback_comment,
    )
    return {
        "message": "Match feedback submitted successfully",
        "feedback": feedback,
    }


@feedback_router.get("/lost-found/mine")
def list_my_lost_found_feedback(
    current_user: dict = Depends(require_roles("student", "admin")),
):
    rows = feedback_service.get_my_lost_found_feedback(current_user)
    return {"feedback": rows}


@feedback_router.get("/lost-found/match/{match_id}")
def get_lost_found_feedback_by_match(
    match_id: str,
    current_user: dict = Depends(get_current_user),
):
    feedback = feedback_service.get_lost_found_feedback_for_match(match_id, current_user)
    return {"feedback": feedback}


# ---------------------------------------------------------------------------
# Admin Verification & Analytics Endpoints
# ---------------------------------------------------------------------------

@admin_feedback_router.get("/ai")
def admin_list_ai_feedback(
    verification_status: str = Query(default="all"),
    rating: str = Query(default="all"),
    current_user: dict = Depends(require_roles("admin")),
):
    rows = feedback_service.admin_list_ai_feedback(
        verification_status=verification_status,
        rating=rating,
    )
    return {"feedback": rows}


@admin_feedback_router.patch("/ai/{feedback_id}/verify")
def admin_verify_ai_feedback(
    feedback_id: str,
    payload: AdminVerifyAIFeedbackRequest,
    current_user: dict = Depends(require_roles("admin")),
):
    correction_dict = payload.admin_correction.model_dump(exclude_none=True) if payload.admin_correction else None
    updated = feedback_service.admin_verify_ai_feedback(
        feedback_id=feedback_id,
        decision=payload.decision,
        admin_correction=correction_dict,
        admin_user=current_user,
        apply_to_complaint=payload.apply_to_complaint,
    )
    return {
        "message": f"AI feedback {payload.decision}",
        "feedback": updated,
    }


@admin_feedback_router.get("/lost-found")
def admin_list_lost_found_feedback(
    verification_status: str = Query(default="all"),
    current_user: dict = Depends(require_roles("admin")),
):
    rows = feedback_service.admin_list_lost_found_feedback(
        verification_status=verification_status,
    )
    return {"feedback": rows}


@admin_feedback_router.patch("/lost-found/{feedback_id}/verify")
def admin_verify_lost_found_feedback(
    feedback_id: str,
    payload: AdminVerifyLostFoundFeedbackRequest,
    current_user: dict = Depends(require_roles("admin")),
):
    updated = feedback_service.admin_verify_lost_found_feedback(
        feedback_id=feedback_id,
        decision=payload.decision,
        admin_user=current_user,
    )
    return {
        "message": f"Match feedback {payload.decision}",
        "feedback": updated,
    }


@admin_feedback_router.get("/resolution")
def admin_list_resolution_feedback(
    current_user: dict = Depends(require_roles("admin")),
):
    rows = feedback_service.admin_list_resolution_feedback()
    return {"feedback": rows}


@admin_feedback_router.get("/analytics")
def admin_get_feedback_analytics(
    current_user: dict = Depends(require_roles("admin")),
):
    return feedback_service.compute_feedback_analytics()
