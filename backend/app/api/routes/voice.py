"""
Speech-to-Text API routes exclusively for the SnapIT Complaint Management system.

Security & safety guarantees:
- Requires authenticated student role (`require_roles("student")`) for transcription,
  matching `POST /complaints/analyze` and `POST /complaints/`.
- Requires authentication (`get_current_user`) for health status checks.
- Strictly validates file type (allowlist), non-empty content, and max upload size
  while streaming directly to a temporary file.
- Always deletes temporary audio files and closes uploads in `finally` blocks.
- Does not touch any database tables, Lost & Found, or admin portal directly.
- `/complaints/voice/prepare` prepares a voice complaint draft (optional photo upload +
  multilingual department/priority routing via the existing agent pipeline) so the client
  can submit the confirmed ticket through `POST /complaints/`.
"""

from __future__ import annotations

import json
import logging
import re
import tempfile
import threading
import time
from collections import defaultdict, deque
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool

from app import config
from app.agent.agent import process_complaint
from app.ai.vision import MODEL as VISION_MODEL, analyze_image
from app.ai.voice_complaint_agent import (
    COMPLAINT_CHAT_MODEL,
    run_complaint_conversation_turn,
)
from app.api.dependencies import get_current_user, require_roles
from app.api.routes.complaints import (
    get_department_id,
    validate_and_upload_complaint_image,
)
from app.database.database import supabase
from app.services.feedback_service import (
    build_original_prediction,
    create_analysis_token,
)
from app.services.voice_service import (
    VALID_LANGUAGE_MODES,
    InvalidAudioError,
    VoiceModelUnavailableError,
    VoiceServiceError,
    voice_service,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/complaints/voice", tags=["Complaint Voice"])

ALLOWED_AUDIO_EXTENSIONS: set[str] = {
    ".m4a",
    ".mp4",
    ".aac",
    ".wav",
    ".mp3",
    ".webm",
    ".ogg",
    ".oga",
    ".flac",
    ".3gp",
    ".caf",
}

CONTENT_TYPE_EXTENSION_MAP: dict[str, str] = {
    "audio/m4a": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/mp4": ".m4a",
    "audio/aac": ".aac",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/webm": ".webm",
    "video/webm": ".webm",
    "audio/ogg": ".ogg",
    "audio/flac": ".flac",
    "audio/x-flac": ".flac",
    "audio/3gpp": ".3gp",
    "audio/3gpp2": ".3gp",
    "audio/x-caf": ".caf",
    "audio/caf": ".caf",
}

MIN_AUDIO_BYTES = 256
CHUNK_SIZE_BYTES = 1024 * 256  # 256 KB streaming chunks
MAX_TRANSCRIPT_CHARS = 4000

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


def _matches_keyword(text: str, keyword: str) -> bool:
    """Use word boundaries for short ASCII tokens so 'ac' does not match 'back'."""
    if keyword.isascii() and " " not in keyword and "-" not in keyword and len(keyword) <= 4:
        return re.search(rf"\b{re.escape(keyword)}\b", text) is not None
    return keyword in text


def _build_voice_issue_title(transcript: str) -> str:
    """Create a concise complaint title from the student's spoken transcript."""
    cleaned = " ".join(transcript.strip().split())
    first_clause = re.split(r"[.!?\n]+", cleaned, maxsplit=1)[0].strip()
    candidate = first_clause or cleaned
    if len(candidate) <= 72:
        return candidate
    truncated = candidate[:69].rsplit(" ", 1)[0].strip()
    return f"{truncated or candidate[:69]}..."


def analyze_voice_transcript(transcript: str, language: str = "en") -> dict:
    """Classify an English voice complaint transcript."""
    cleaned = " ".join(transcript.strip().split())
    lowered = cleaned.lower()

    best_department = "General Maintenance"
    best_hits = 0
    for department, keywords in VOICE_DEPARTMENT_KEYWORDS:
        hits = sum(1 for kw in keywords if _matches_keyword(lowered, kw))
        if hits > best_hits:
            best_hits = hits
            best_department = department

    if any(_matches_keyword(lowered, kw) for kw in VOICE_CRITICAL_KEYWORDS):
        severity = "critical"
    elif any(_matches_keyword(lowered, kw) for kw in VOICE_HIGH_KEYWORDS):
        severity = "high"
    elif any(_matches_keyword(lowered, kw) for kw in VOICE_LOW_KEYWORDS):
        severity = "low"
    else:
        severity = "medium"

    confidence = 0.8 if best_hits >= 2 else (0.65 if best_hits == 1 else 0.45)

    return {
        "issue": _build_voice_issue_title(cleaned),
        "category": best_department,
        "severity": severity,
        "description": cleaned,
        "confidence": confidence,
        "source": "voice",
        "language": language,
    }

# Simple sliding-window per-user rate limiter to protect local GPU/CPU inference.
_rate_limit_lock = threading.Lock()
_user_request_times: dict[str, deque[float]] = defaultdict(deque)


def _check_rate_limit(user_id: str) -> None:
    limit = config.WHISPER_RATE_LIMIT_PER_MIN
    if limit <= 0:
        return

    now = time.monotonic()
    window = 60.0
    with _rate_limit_lock:
        timestamps = _user_request_times[user_id]
        while timestamps and (now - timestamps[0]) > window:
            timestamps.popleft()
        if len(timestamps) >= limit:
            raise HTTPException(
                status_code=429,
                detail="Too many transcription requests. Please wait a moment and try again.",
            )
        timestamps.append(now)


def _resolve_safe_extension(upload: UploadFile) -> str:
    """Return a validated audio extension from an allowlist; reject unsupported uploads."""
    raw_content_type = (upload.content_type or "").split(";", 1)[0].strip().lower()
    raw_name = (upload.filename or "").strip().lower()
    ext = Path(raw_name).suffix if raw_name else ""

    if ext in ALLOWED_AUDIO_EXTENSIONS:
        # Still guard against blatantly non-audio MIME types such as image/jpeg or text/html
        if (
            raw_content_type
            and raw_content_type not in ("application/octet-stream", "video/webm")
            and not raw_content_type.startswith("audio/")
        ):
            raise HTTPException(
                status_code=415,
                detail="Unsupported media type. Please upload a valid audio recording.",
            )
        return ext

    mapped = CONTENT_TYPE_EXTENSION_MAP.get(raw_content_type)
    if mapped:
        return mapped

    raise HTTPException(
        status_code=415,
        detail=(
            "Unsupported audio format. Supported formats: "
            "M4A, MP4, AAC, WAV, MP3, WebM, OGG, FLAC, 3GP, CAF."
        ),
    )


async def _stream_upload_to_tempfile(upload: UploadFile, suffix: str) -> tuple[Path, int]:
    """Stream uploaded audio to disk while enforcing upload size limits."""
    max_bytes = int(config.WHISPER_MAX_AUDIO_MB * 1024 * 1024)
    total_bytes = 0
    temp_path: Path | None = None

    try:
        with tempfile.NamedTemporaryFile(
            mode="wb",
            suffix=suffix,
            prefix="snapit_voice_",
            delete=False,
        ) as tmp:
            temp_path = Path(tmp.name)
            while True:
                chunk = await upload.read(CHUNK_SIZE_BYTES)
                if not chunk:
                    break
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    raise HTTPException(
                        status_code=413,
                        detail=f"Audio file exceeds the {config.WHISPER_MAX_AUDIO_MB:g} MB limit.",
                    )
                tmp.write(chunk)
        return temp_path, total_bytes
    except Exception:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)
        raise


@router.get("/health")
def voice_health(current_user: dict = Depends(get_current_user)):
    """Return complaint voice transcription service readiness."""
    return voice_service.get_health()


@router.post("/transcribe")
async def transcribe_complaint_audio(
    file: UploadFile = File(...),
    language: str = Form(default="en"),
    current_user: dict = Depends(require_roles("student")),
):
    """
    Transcribe a student's recorded complaint audio using OpenAI Whisper (`small`).

    English-only (`language='en'`). Returns transcribed text for user review
    without creating a complaint.
    """
    temp_path: Path | None = None
    try:
        _check_rate_limit(str(current_user["id"]))

        language_mode = (language or "en").strip().lower()
        if language_mode not in VALID_LANGUAGE_MODES:
            raise HTTPException(
                status_code=400,
                detail="Only English ('en') is supported for voice transcription.",
            )

        suffix = _resolve_safe_extension(file)
        temp_path, total_bytes = await _stream_upload_to_tempfile(file, suffix)

        if total_bytes == 0:
            raise HTTPException(
                status_code=400,
                detail="Uploaded audio file is empty.",
            )
        if total_bytes < MIN_AUDIO_BYTES:
            raise HTTPException(
                status_code=400,
                detail="Recording is too short or invalid. Please speak clearly and try again.",
            )

        result = await run_in_threadpool(
            voice_service.transcribe_file,
            str(temp_path),
            language_mode,
        )
        return result.to_dict()

    except HTTPException:
        raise
    except InvalidAudioError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except VoiceModelUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except VoiceServiceError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except Exception:
        logger.exception("Unexpected error during voice transcription")
        raise HTTPException(
            status_code=500,
            detail="Unexpected error while transcribing audio.",
        )
    finally:
        if temp_path is not None:
            try:
                temp_path.unlink(missing_ok=True)
            except OSError:
                logger.warning("Failed to remove temporary audio file: %s", temp_path)
        await file.close()


@router.post("/prepare")
async def prepare_voice_complaint(
    transcript: str = Form(...),
    language: str = Form(default="en"),
    latitude: float | None = Form(default=None),
    longitude: float | None = Form(default=None),
    file: UploadFile | None = File(default=None),
    current_user: dict = Depends(require_roles("student")),
):
    """
    Prepare a student's voice complaint for final submission via `POST /complaints/`.

    Optionally uploads an attached photo to Supabase Storage (`complaint-images`),
    routes the transcript through the existing complaint agent pipeline, resolves
    the department ID, and returns a signed `analysis_token`.
    Does NOT create a complaint row.
    """
    try:
        cleaned_transcript = (transcript or "").strip()
        if not cleaned_transcript:
            raise HTTPException(
                status_code=400,
                detail="Complaint transcript cannot be empty.",
            )
        if len(cleaned_transcript) > MAX_TRANSCRIPT_CHARS:
            raise HTTPException(
                status_code=400,
                detail=f"Complaint text must be {MAX_TRANSCRIPT_CHARS} characters or fewer.",
            )

        language_mode = "en"

        image_url = ""
        if file is not None and (file.filename or file.content_type):
            file_data = await file.read()
            image_url = await run_in_threadpool(
                validate_and_upload_complaint_image,
                file_data,
                file.content_type,
                file.filename,
            )

        def run_text_pipeline():
            t0 = time.perf_counter()
            raw_analysis = analyze_voice_transcript(cleaned_transcript, language=language_mode)
            processed = process_complaint(raw_analysis)
            elapsed_ms = int(round((time.perf_counter() - t0) * 1000))
            return processed, elapsed_ms

        ai_analysis, inference_time_ms = await run_in_threadpool(run_text_pipeline)

        department_name = ai_analysis.get("category", "General Maintenance")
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

        model_name = f"whisper-{config.WHISPER_MODEL_SIZE}"
        original_prediction = build_original_prediction(
            ai_analysis,
            department_id=department_id,
            department_name=resolved_department_name,
        )
        analysis_token = create_analysis_token(
            user_id=str(current_user["id"]),
            image_url=image_url,
            original_prediction=original_prediction,
            model_name=model_name,
            inference_time_ms=inference_time_ms,
        )

        return {
            "message": "Voice complaint prepared for submission",
            "image_url": image_url,
            "department_id": department_id,
            "department_name": resolved_department_name,
            "issue_type": ai_analysis["issue"],
            "description": ai_analysis["description"],
            "severity": ai_analysis["severity"],
            "latitude": latitude,
            "longitude": longitude,
            "ai_analysis": ai_analysis,
            "original_prediction": original_prediction,
            "model_name": model_name,
            "inference_time_ms": inference_time_ms,
            "analysis_token": analysis_token,
        }
    except HTTPException:
        raise
    except Exception:
        logger.exception("Failed to prepare voice complaint")
        raise HTTPException(
            status_code=500,
            detail="Failed to prepare voice complaint for submission.",
        )
    finally:
        if file is not None:
            await file.close()


@router.post("/converse")
async def converse_voice_complaint(
    message: str = Form(default=""),
    state_json: str = Form(default="{}"),
    language: str = Form(default="en"),
    latitude: float | None = Form(default=None),
    longitude: float | None = Form(default=None),
    image_url: str = Form(default=""),
    vision_analysis_json: str = Form(default=""),
    file: UploadFile | None = File(default=None),
    current_user: dict = Depends(require_roles("student")),
):
    """
    Semantic, multi-turn English conversational complaint registration turn.

    - Uses local Ollama `llama3.1:8b` for intent recognition, English entity extraction,
      context merging, corrections, photo prompt step, and one-at-a-time follow-ups.
    - When a photo is attached (`file`), uploads it to Supabase Storage and runs
      local Qwen3-VL (`analyze_image`) to merge visual observations with spoken info.
    - Validates departments and locations against live database records.
    - Never creates a complaint row; returns a signed `analysis_token` once ready so
      the client can submit through the existing `POST /complaints/` API after explicit
      user confirmation.
    """
    try:
        cleaned_message = (message or "").strip()
        if len(cleaned_message) > MAX_TRANSCRIPT_CHARS:
            raise HTTPException(
                status_code=400,
                detail=f"Complaint text must be {MAX_TRANSCRIPT_CHARS} characters or fewer.",
            )

        language_mode = "en"

        try:
            raw_state = json.loads(state_json) if state_json and state_json.strip() else {}
            if not isinstance(raw_state, dict):
                raise ValueError("state_json must be a JSON object")
        except (json.JSONDecodeError, ValueError) as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid conversation state: {exc}",
            ) from exc

        vision_analysis: dict | None = None
        if vision_analysis_json and vision_analysis_json.strip():
            try:
                parsed_vis = json.loads(vision_analysis_json)
                if isinstance(parsed_vis, dict):
                    vision_analysis = parsed_vis
            except json.JSONDecodeError as exc:
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid vision_analysis_json: {exc}",
                ) from exc

        resolved_image_url = (image_url or "").strip()
        t0 = time.perf_counter()

        if file is not None and (file.filename or file.content_type):
            file_data = await file.read()
            if file_data:
                resolved_image_url = await run_in_threadpool(
                    validate_and_upload_complaint_image,
                    file_data,
                    file.content_type,
                    file.filename,
                )
                try:
                    vision_analysis = await run_in_threadpool(analyze_image, file_data)
                except Exception:
                    logger.exception("Qwen3-VL analysis failed during voice conversation; keeping voice context")

        if not cleaned_message and not (file is not None and resolved_image_url) and not vision_analysis:
            raise HTTPException(
                status_code=400,
                detail="Please speak a message or attach a photo to continue.",
            )

        turn_result = await run_in_threadpool(
            run_complaint_conversation_turn,
            cleaned_message,
            raw_state,
            language_mode,
            vision_analysis,
            resolved_image_url or None,
        )

        elapsed_ms = int(round((time.perf_counter() - t0) * 1000))
        draft = turn_result["draft"]
        ai_analysis = turn_result["ai_analysis"]
        final_image_url = turn_result.get("image_url") or resolved_image_url or ""
        model_label = (
            f"{VISION_MODEL}+{COMPLAINT_CHAT_MODEL}"
            if turn_result.get("vision_analysis")
            else f"whisper-{config.WHISPER_MODEL_SIZE}+{COMPLAINT_CHAT_MODEL}"
        )

        analysis_token = None
        original_prediction = None
        if draft.get("department_id") and (
            turn_result.get("ready_for_confirmation")
            or turn_result.get("action") == "submit"
            or draft.get("issue_type")
        ):
            original_prediction = build_original_prediction(
                ai_analysis,
                department_id=draft.get("department_id"),
                department_name=draft.get("department") or "General Maintenance",
            )
            analysis_token = create_analysis_token(
                user_id=str(current_user["id"]),
                image_url=final_image_url,
                original_prediction=original_prediction,
                model_name=model_label,
                inference_time_ms=elapsed_ms,
            )

        return {
            **turn_result,
            "image_url": final_image_url,
            "latitude": latitude,
            "longitude": longitude,
            "model_name": model_label,
            "inference_time_ms": elapsed_ms,
            "original_prediction": original_prediction,
            "analysis_token": analysis_token,
        }
    except HTTPException:
        raise
    except Exception:
        logger.exception("Failed to process voice complaint conversation turn")
        raise HTTPException(
            status_code=500,
            detail="Failed to process conversational complaint turn.",
        )
    finally:
        if file is not None:
            await file.close()
