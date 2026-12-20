from typing import Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.api.dependencies import require_roles
from app.services import lost_found_service

router = APIRouter(prefix="/admin/lost-found", tags=["Admin Lost & Found"])


class ItemReviewRequest(BaseModel):
    action: str = Field(
        ...,
        pattern="^(approve|flag_fraud|mark_duplicate|close|mark_returned)$",
    )
    note: Optional[str] = Field(default=None, max_length=1000)


class ClaimVerificationRequest(BaseModel):
    decision: str = Field(..., pattern="^(approve|reject)$")
    note: Optional[str] = Field(default=None, max_length=1000)


class MatchReviewRequest(BaseModel):
    decision: str = Field(..., pattern="^(approve|reject)$")
    note: Optional[str] = Field(default=None, max_length=1000)


@router.get("/summary")
def get_lost_found_summary(
    current_user: dict = Depends(require_roles("admin")),
):
    return lost_found_service.admin_get_summary()


@router.get("/items")
def list_all_items(
    status: Optional[str] = Query(default="all"),
    item_type: Optional[str] = Query(default="all"),
    flagged_only: bool = Query(default=False),
    current_user: dict = Depends(require_roles("admin")),
):
    items = lost_found_service.admin_list_items(
        status=status,
        item_type=item_type,
        flagged_only=flagged_only,
    )
    return {"items": items}


@router.patch("/items/{item_id}/review")
def review_item(
    item_id: str,
    payload: ItemReviewRequest,
    current_user: dict = Depends(require_roles("admin")),
):
    item = lost_found_service.admin_review_item(
        item_id=item_id,
        action=payload.action,
        note=payload.note,
        admin_auth_id=lost_found_service.get_lf_user_id(current_user),
    )
    return {"message": f"Item updated ({payload.action})", "item": item}


@router.get("/claims")
def list_claims(
    status: Optional[str] = Query(default="all"),
    current_user: dict = Depends(require_roles("admin")),
):
    claims = lost_found_service.admin_list_claims(status=status)
    return {"claims": claims}


@router.patch("/claims/{claim_id}/verify")
def verify_claim(
    claim_id: str,
    payload: ClaimVerificationRequest,
    current_user: dict = Depends(require_roles("admin")),
):
    return lost_found_service.admin_verify_claim(
        claim_id=claim_id,
        decision=payload.decision,
        note=payload.note,
        admin_auth_id=lost_found_service.get_lf_user_id(current_user),
    )


@router.get("/matches")
def list_suggested_matches(
    status: Optional[str] = Query(default="all"),
    current_user: dict = Depends(require_roles("admin")),
):
    matches = lost_found_service.admin_list_matches(status=status)
    return {"matches": matches}


@router.patch("/matches/{match_id}/review")
def review_suggested_match(
    match_id: str,
    payload: MatchReviewRequest,
    current_user: dict = Depends(require_roles("admin")),
):
    return lost_found_service.admin_review_match(
        match_id=match_id,
        decision=payload.decision,
        note=payload.note,
        admin_auth_id=lost_found_service.get_lf_user_id(current_user),
    )
