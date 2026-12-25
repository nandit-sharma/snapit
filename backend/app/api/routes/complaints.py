
import logging
import time
import uuid

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    UploadFile,
)
from starlette.concurrency import run_in_threadpool

from app.api.dependencies import get_current_user, require_roles
from app.database.database import supabase
from app.ai.vision import MODEL as VISION_MODEL, analyze_image
from app.agent.agent import process_complaint
from app.services.complaint_service import (
    get_complaint,
    get_complaint_history,
)
from app.services.feedback_service import (
    VALID_FEEDBACK_RATINGS,
    build_original_prediction,
    create_analysis_token,
    record_ai_feedback_on_submit,
    verify_analysis_token,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/complaints", tags=["Complaints"])

VALID_SEVERITIES = {"low", "medium", "high", "critical"}


def authorize_complaint_access(
    complaint: dict,
    current_user: dict,
) -> None:
    """Check whether the authenticated user may access a complaint."""
    role = current_user["role"]
    user_id = str(current_user["id"])

    if role == "admin":
        return

    if role == "student" and str(complaint["user_id"]) == user_id:
        return

    if role == "staff" and str(complaint.get("assigned_to")) == user_id:
        return

    raise HTTPException(
        status_code=403,
        detail="You do not have permission to access this complaint",
    )


MAX_COMPLAINT_IMAGE_MB = 15.0


def validate_and_upload_complaint_image(
    file_data: bytes,
    content_type: str | None,
    filename: str | None,
) -> str:
    """Validate an uploaded complaint image and upload it to Supabase Storage."""
    if not file_data:
        raise HTTPException(
            status_code=400,
            detail="Uploaded file is empty",
        )

    max_bytes = int(MAX_COMPLAINT_IMAGE_MB * 1024 * 1024)
    if len(file_data) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"Image file exceeds the {MAX_COMPLAINT_IMAGE_MB:g} MB limit.",
        )

    normalized_type = (content_type or "").lower()
    normalized_name = (filename or "image.jpg").lower()

    if "png" in normalized_type or normalized_name.endswith(".png"):
        ext = "png"
        final_content_type = "image/png"
    elif "webp" in normalized_type or normalized_name.endswith(".webp"):
        ext = "webp"
        final_content_type = "image/webp"
    elif (
        "jpeg" in normalized_type
        or "jpg" in normalized_type
        or normalized_name.endswith((".jpg", ".jpeg"))
    ):
        ext = "jpg"
        final_content_type = "image/jpeg"
    else:
        raise HTTPException(
            status_code=400,
            detail="Only JPEG, PNG and WebP images are supported",
        )

    file_path = f"complaints/{uuid.uuid4()}.{ext}"
    supabase.storage.from_("complaint-images").upload(
        file_path,
        file_data,
        {"content-type": final_content_type},
    )

    return supabase.storage.from_("complaint-images").get_public_url(file_path)


def get_department_id(department_name: str) -> str:
    """Find a department ID, falling back to General Maintenance."""

    response = (
        supabase.table("departments")
        .select("id")
        .eq("name", department_name)
        .limit(1)
        .execute()
    )

    if response.data:
        return response.data[0]["id"]

    fallback = (
        supabase.table("departments")
        .select("id")
        .eq("name", "General Maintenance")
        .limit(1)
        .execute()
    )

    if not fallback.data:
        raise HTTPException(
            status_code=500,
            detail="General Maintenance department not found",
        )

    return fallback.data[0]["id"]


@router.post("/")
def create_complaint(
    complaint: dict,
    current_user: dict = Depends(require_roles("student")),
):
    """Create a complaint using the student's confirmed details."""

    try:
        allowed_fields = {
            "department_id",
            "location_id",
            "image_url",
            "issue_type",
            "description",
            "severity",
            "ai_analysis",
            "latitude",
            "longitude",
        }

        complaint_data = {
            key: value
            for key, value in complaint.items()
            if key in allowed_fields
        }

        # Allow complaints submitted without a photo (e.g., voice complaints).
        if complaint_data.get("image_url") is None:
            complaint_data["image_url"] = ""
        else:
            complaint_data["image_url"] = str(complaint_data["image_url"]).strip()

        required_fields = {
            "department_id",
            "issue_type",
            "description",
            "severity",
            "ai_analysis",
        }

        missing_fields = [
            field
            for field in required_fields
            if complaint_data.get(field) is None
        ]

        if missing_fields:
            raise HTTPException(
                status_code=400,
                detail=f"Missing required fields: {', '.join(missing_fields)}",
            )

        severity = str(complaint_data["severity"]).lower().strip()

        if severity not in VALID_SEVERITIES:
            raise HTTPException(
                status_code=400,
                detail="Invalid severity. Use low, medium, high, or critical.",
            )

        if not isinstance(complaint_data["ai_analysis"], dict):
            raise HTTPException(
                status_code=400,
                detail="Invalid AI analysis data",
            )

        # Verify that the selected department exists.
        department = (
            supabase.table("departments")
            .select("id, name")
            .eq("id", complaint_data["department_id"])
            .limit(1)
            .execute()
        )

        if not department.data:
            raise HTTPException(
                status_code=400,
                detail="Selected department does not exist",
            )

        # Validate optional HITL feedback fields BEFORE inserting complaint
        raw_feedback = complaint.get("ai_feedback")
        feedback_rating = None
        feedback_comment = None
        if raw_feedback is not None:
            if not isinstance(raw_feedback, dict):
                raise HTTPException(
                    status_code=400,
                    detail="Invalid ai_feedback payload",
                )
            raw_rating = raw_feedback.get("feedback_rating")
            if raw_rating is not None and str(raw_rating).strip() != "":
                candidate_rating = str(raw_rating).strip().lower()
                if candidate_rating not in VALID_FEEDBACK_RATINGS:
                    raise HTTPException(
                        status_code=400,
                        detail="Invalid feedback_rating. Use correct, partially_correct, or incorrect.",
                    )
                feedback_rating = candidate_rating
            raw_comment = raw_feedback.get("feedback_comment")
            if raw_comment is not None:
                feedback_comment = str(raw_comment).strip() or None
                if feedback_comment and len(feedback_comment) > 1500:
                    raise HTTPException(
                        status_code=400,
                        detail="feedback_comment must be 1500 characters or fewer",
                    )

        # Verify server-signed AI analysis token when supplied (prevents tampering)
        analysis_token = complaint.get("analysis_token")
        model_name = VISION_MODEL
        inference_time_ms = None
        if analysis_token:
            token_payload = verify_analysis_token(
                token=analysis_token,
                expected_user_id=str(current_user["id"]),
                expected_image_url=str(complaint_data["image_url"]),
            )
            original_prediction = token_payload["original_prediction"]
            model_name = token_payload.get("model_name") or VISION_MODEL
            inference_time_ms = token_payload.get("inference_time_ms")
        else:
            # Legacy compatibility path without token: derive from provided ai_analysis
            # without trusting any client-supplied _hitl_meta, model_name, or inference_time_ms.
            sanitized_ai = {
                k: v for k, v in complaint_data["ai_analysis"].items() if k != "_hitl_meta"
            }
            complaint_data["ai_analysis"] = sanitized_ai
            original_prediction = build_original_prediction(
                sanitized_ai,
                department_id=None,
                department_name=sanitized_ai.get("category") or department.data[0]["name"],
            )

        # Store tamper-checked HITL metadata inside complaint.ai_analysis
        complaint_ai_copy = {
            k: v for k, v in complaint_data["ai_analysis"].items() if k != "_hitl_meta"
        }
        complaint_ai_copy["_hitl_meta"] = {
            "original_prediction": original_prediction,
            "model_name": model_name,
            "inference_time_ms": inference_time_ms,
            "token_verified": bool(analysis_token),
        }
        complaint_data["ai_analysis"] = complaint_ai_copy

        complaint_data["severity"] = severity
        complaint_data["user_id"] = current_user["id"]
        complaint_data["status"] = "submitted"

        response = (
            supabase.table("complaints")
            .insert(complaint_data)
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=500,
                detail="Complaint was not saved",
            )

        saved_complaint = get_complaint(response.data[0]["id"])

        # Automatically capture original prediction + student correction diff
        saved_feedback = None
        try:
            saved_feedback = record_ai_feedback_on_submit(
                complaint=saved_complaint,
                user_id=str(current_user["id"]),
                original_prediction=original_prediction,
                model_name=model_name,
                inference_time_ms=inference_time_ms,
                feedback_rating=feedback_rating,
                feedback_comment=feedback_comment,
            )
        except HTTPException:
            raise
        except Exception:
            logger.exception(
                "Complaint %s saved, but failed to record initial ai_feedback",
                saved_complaint["id"],
            )

        return {
            "message": "Complaint submitted successfully",
            "complaint": saved_complaint,
            "ai_feedback": saved_feedback,
        }

    except HTTPException:
        raise
    except Exception:
        logger.exception("Failed to create complaint")

        raise HTTPException(
            status_code=500,
            detail="Failed to create complaint",
        )


@router.post("/analyze")
async def analyze_complaint_image(
    file: UploadFile = File(...),
    latitude: float | None = Form(default=None),
    longitude: float | None = Form(default=None),
    current_user: dict = Depends(require_roles("student")),
):
    """
    Upload an image and generate AI predictions.
    Does NOT create a complaint.
    """

    try:
        file_data = await file.read()

        image_url = validate_and_upload_complaint_image(
            file_data=file_data,
            content_type=file.content_type,
            filename=file.filename,
        )

        # Run vision analysis and agent processing outside the async event loop.
        def run_ai_pipeline():
            logger.info("STEP 1: Starting Ollama vision analysis")
            t0 = time.perf_counter()

            vision_result = analyze_image(file_data)

            logger.info(
                "STEP 2: Vision analysis completed: %s",
                vision_result,
            )

            logger.info("STEP 3: Starting agent processing")

            processed_result = process_complaint(vision_result)

            elapsed_ms = int(round((time.perf_counter() - t0) * 1000))
            logger.info("STEP 4: Agent processing completed in %d ms", elapsed_ms)

            return processed_result, elapsed_ms

        ai_analysis, inference_time_ms = await run_in_threadpool(run_ai_pipeline)

        # Resolve the AI-recommended department.
        department_name = ai_analysis.get(
            "category",
            "General Maintenance",
        )

        department_id = get_department_id(department_name)
        dept_row = (
            supabase.table("departments")
            .select("name")
            .eq("id", department_id)
            .limit(1)
            .execute()
        )
        resolved_department_name = (
            dept_row.data[0]["name"] if dept_row.data else department_name
        )

        original_prediction = build_original_prediction(
            ai_analysis,
            department_id=department_id,
            department_name=resolved_department_name,
        )
        analysis_token = create_analysis_token(
            user_id=str(current_user["id"]),
            image_url=image_url,
            original_prediction=original_prediction,
            model_name=VISION_MODEL,
            inference_time_ms=inference_time_ms,
        )

        return {
            "message": "Image analyzed successfully",
            "image_url": image_url,
            "department_id": department_id,
            "department_name": resolved_department_name,
            "ai_analysis": ai_analysis,
            "original_prediction": original_prediction,
            "model_name": VISION_MODEL,
            "inference_time_ms": inference_time_ms,
            "analysis_token": analysis_token,
        }

    except HTTPException:
        raise

    except Exception:
        logger.exception("Failed to upload or analyze complaint image")

        raise HTTPException(
            status_code=500,
            detail="Failed to upload or analyze complaint image",
        )

    finally:
        await file.close()


@router.get("/{complaint_id}/history")
def complaint_history(
    complaint_id: str,
    current_user: dict = Depends(get_current_user),
):
    complaint = get_complaint(complaint_id)

    authorize_complaint_access(complaint, current_user)

    return {
        "complaint_id": complaint_id,
        "history": get_complaint_history(complaint_id),
    }


@router.get("/{complaint_id}")
def complaint_details(
    complaint_id: str,
    current_user: dict = Depends(get_current_user),
):
    complaint = get_complaint(complaint_id)

    authorize_complaint_access(complaint, current_user)

    return complaint
