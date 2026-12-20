import logging
from typing import Optional

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
)
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from app.ai.lost_found_ai import LOST_FOUND_CATEGORIES, analyze_lost_found_image
from app.api.dependencies import get_current_user, require_roles
from app.services import lost_found_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/lost-found", tags=["Lost & Found"])


class CreateChatRequest(BaseModel):
    intent: str = Field(default="unknown")


class CreateItemRequest(BaseModel):
    item_type: str = Field(..., pattern="^(lost|found)$")
    item_name: str = Field(..., min_length=2, max_length=200)
    category: str = Field(default="Other", max_length=100)
    color: Optional[str] = Field(default=None, max_length=100)
    brand: Optional[str] = Field(default=None, max_length=100)
    description: Optional[str] = Field(default="", max_length=2000)
    distinctive_features: Optional[str] = Field(default=None, max_length=1000)
    location: str = Field(..., min_length=2, max_length=300)
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    item_date: Optional[str] = None
    contact_number: Optional[str] = Field(default=None, max_length=40)
    image_path: Optional[str] = None
    image_url: Optional[str] = None
    chat_id: Optional[str] = None
    allow_without_image: bool = False
    additional_details: Optional[dict] = None


class ClaimCreateRequest(BaseModel):
    claim_description: str = Field(..., min_length=10, max_length=1500)
    contact_number: Optional[str] = Field(default=None, max_length=40)
    match_id: Optional[str] = None


class ItemResolutionRequest(BaseModel):
    status: str = Field(..., pattern="^(recovered|returned|closed)$")


@router.get("/categories")
def get_categories():
    return {"categories": LOST_FOUND_CATEGORIES}


@router.post("/analyze-image")
async def upload_and_analyze_image(
    file: UploadFile = File(...),
    hint_type: Optional[str] = Form(default=None),
    current_user: dict = Depends(require_roles("student", "admin")),
):
    """Upload image to private lost-found-images bucket and analyze with Qwen3-VL."""
    try:
        file_data = await file.read()
        upload_res = await run_in_threadpool(
            lost_found_service.upload_lost_found_image,
            file_data,
            file.content_type,
            file.filename,
            lost_found_service.get_lf_user_id(current_user),
        )
        extraction = await run_in_threadpool(
            analyze_lost_found_image,
            file_data,
            hint_type,
        )
        return {
            "message": "Image uploaded and analyzed",
            "image_path": upload_res["image_path"],
            "image_url": upload_res["image_url"],
            "extraction": extraction,
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Lost & Found image analysis failed")
        raise HTTPException(
            status_code=500,
            detail="Failed to analyze image with AI. Please try again.",
        ) from exc
    finally:
        await file.close()


@router.get("/chats")
def list_chats(current_user: dict = Depends(get_current_user)):
    return {"chats": lost_found_service.list_user_chats(lost_found_service.get_lf_user_id(current_user))}


@router.post("/chats")
def create_chat(
    payload: CreateChatRequest | None = None,
    current_user: dict = Depends(require_roles("student", "admin")),
):
    intent = payload.intent if payload and payload.intent in {"lost", "found"} else None
    chat = lost_found_service.create_chat(lost_found_service.get_lf_user_id(current_user), intent=intent)
    return {"chat": chat}


@router.get("/chats/{chat_id}")
def get_chat(
    chat_id: str,
    current_user: dict = Depends(get_current_user),
):
    return lost_found_service.get_chat_with_messages(chat_id, current_user)


@router.post("/chat/message")
async def post_chat_message(
    message: str = Form(default=""),
    chat_id: Optional[str] = Form(default=None),
    existing_image_path: Optional[str] = Form(default=None),
    file: Optional[UploadFile] = File(default=None),
    current_user: dict = Depends(require_roles("student", "admin")),
):
    """Send a user message (and optional photo) to the AI Lost & Found chatbot."""
    file_data: bytes | None = None
    content_type: str | None = None
    filename: str | None = None
    try:
        if file is not None:
            file_data = await file.read()
            content_type = file.content_type
            filename = file.filename

        return await run_in_threadpool(
            lost_found_service.process_chat_message,
            lost_found_service.get_lf_user_id(current_user),
            chat_id,
            message,
            file_data,
            content_type,
            filename,
            existing_image_path,
        )
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Lost & Found chat turn failed")
        raise HTTPException(status_code=500, detail="Chatbot turn failed. Please retry.") from exc
    finally:
        if file is not None:
            await file.close()


@router.post("/items")
async def create_item(
    payload: CreateItemRequest,
    current_user: dict = Depends(require_roles("student", "admin")),
):
    """Create a Lost or Found listing, generate pgvector embedding, and run AI matching."""
    return await run_in_threadpool(
        lost_found_service.create_item_report,
        lost_found_service.get_lf_user_id(current_user),
        payload.model_dump(),
    )


@router.get("/items/found")
def browse_found_items(
    search: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
    color: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=100),
    current_user: dict = Depends(require_roles("admin")),
):
    items = lost_found_service.list_found_items(
        search=search,
        category=category,
        color=color,
        limit=limit,
    )
    return {"items": items}


@router.get("/items/mine")
def list_my_items(current_user: dict = Depends(get_current_user)):
    return lost_found_service.list_user_items(lost_found_service.get_lf_user_id(current_user))


@router.get("/matches")
def get_my_matches(current_user: dict = Depends(get_current_user)):
    return lost_found_service.get_user_matches_and_claims(lost_found_service.get_lf_user_id(current_user))


@router.get("/items/{item_id}")
def get_item(
    item_id: str,
    current_user: dict = Depends(get_current_user),
):
    return lost_found_service.get_item_detail(item_id, current_user)


@router.post("/items/{item_id}/match")
async def rerun_matching(
    item_id: str,
    current_user: dict = Depends(require_roles("admin")),
):
    matches = await run_in_threadpool(
        lost_found_service.refresh_matches_for_lost_item,
        item_id,
        current_user,
    )
    return {"matches": matches}


@router.post("/items/{item_id}/claims")
def create_claim(
    item_id: str,
    payload: ClaimCreateRequest,
    current_user: dict = Depends(require_roles("student", "admin")),
):
    return lost_found_service.submit_ownership_claim(
        item_id=item_id,
        claimant_auth_id=lost_found_service.get_lf_user_id(current_user),
        claim_description=payload.claim_description,
        contact_number=payload.contact_number,
        match_id=payload.match_id,
    )


@router.patch("/items/{item_id}/status")
def update_item_resolution(
    item_id: str,
    payload: ItemResolutionRequest,
    current_user: dict = Depends(get_current_user),
):
    item = lost_found_service.resolve_user_item(
        item_id=item_id,
        current_user=current_user,
        resolution_type=payload.status,
    )
    return {"message": f"Item marked as {payload.status}", "item": item}


@router.patch("/matches/{match_id}/dismiss")
def dismiss_match(
    match_id: str,
    current_user: dict = Depends(get_current_user),
):
    match = lost_found_service.dismiss_match(match_id, current_user)
    return {"message": "Match dismissed", "match": match}
