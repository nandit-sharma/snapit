"""
Tests for SnapIT Complaint Management OpenAI Whisper voice transcription integration.

Covers:
- Authentication (401) and role authorization (403 for non-students)
- Upload validation (unsupported MIME/ext -> 415, empty -> 400, too small -> 400, oversized -> 413)
- Language mode validation (auto, en, hi, hinglish)
- Temp-file cleanup on success, validation failure, and inference failure
- Singleton model loading (never reloads repeatedly)
- RTX 3050 CUDA preference (`fp16`) and automatic CPU `fp32` fallback
- FFmpeg auto-resolution and audio decode error handling
- Per-user rate limiting (429)
- Graceful handling of runtime load errors (e.g., Windows Smart App Control)
- Existing root endpoint remains unaffected
"""

from __future__ import annotations

import os
import sys
import tempfile
import types
from pathlib import Path
from unittest.mock import patch

import numpy as np
import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from app import config  # noqa: E402
from app.api.dependencies import get_current_user  # noqa: E402
from app.api.routes import voice as voice_route  # noqa: E402
from app.main import app  # noqa: E402
from app.services import voice_service as voice_service_mod  # noqa: E402
from app.services.voice_service import (  # noqa: E402
    InvalidAudioError,
    TranscriptionResult,
    TranscriptionSegment,
    VoiceModelUnavailableError,
    VoiceServiceError,
    WhisperTranscriptionService,
)

STUDENT_USER = {
    "id": "student-test-1",
    "auth_user_id": "auth-student-1",
    "name": "Test Student",
    "email": "student@campus.edu",
    "role": "student",
}

ADMIN_USER = {
    "id": "admin-test-1",
    "auth_user_id": "auth-admin-1",
    "name": "Test Admin",
    "email": "admin@campus.edu",
    "role": "admin",
}

FAKE_AUDIO_BYTES = b"RIFF" + b"\x00" * 1024


@pytest.fixture(autouse=True)
def reset_state():
    app.dependency_overrides.clear()
    with voice_route._rate_limit_lock:
        voice_route._user_request_times.clear()
    yield
    app.dependency_overrides.clear()


def _fake_result(language_mode: str = "hinglish", text: str = "Hostel room 204 ka fan kharab hai"):
    return TranscriptionResult(
        text=text,
        language="hi",
        language_probability=0.9234,
        language_mode=language_mode,
        duration_seconds=3.45,
        processing_time_ms=412,
        model="small",
        device="cuda",
        compute_type="fp16",
        segments=[TranscriptionSegment(start=0.0, end=3.4, text=text)],
        empty_speech=False,
    )


def _list_snapit_voice_tempfiles() -> set[str]:
    tmp_dir = Path(tempfile.gettempdir())
    return {p.name for p in tmp_dir.glob("snapit_voice_*")}


def test_root_endpoint_unaffected():
    client = TestClient(app)
    resp = client.get("/")
    assert resp.status_code == 200
    assert "Smart Campus API" in resp.json()["message"]


def test_unauthenticated_requests_rejected():
    client = TestClient(app)

    health = client.get("/complaints/voice/health")
    assert health.status_code == 401

    transcribe = client.post(
        "/complaints/voice/transcribe",
        files={"file": ("note.m4a", FAKE_AUDIO_BYTES, "audio/m4a")},
        data={"language": "auto"},
    )
    assert transcribe.status_code == 401


def test_admin_cannot_transcribe_student_complaint_audio():
    app.dependency_overrides[get_current_user] = lambda: ADMIN_USER
    client = TestClient(app)

    health = client.get("/complaints/voice/health")
    assert health.status_code == 200
    assert health.json()["backend"] == "openai-whisper"

    transcribe = client.post(
        "/complaints/voice/transcribe",
        files={"file": ("note.m4a", FAKE_AUDIO_BYTES, "audio/m4a")},
        data={"language": "en"},
    )
    assert transcribe.status_code == 403


def test_validation_rejects_bad_language_and_files():
    app.dependency_overrides[get_current_user] = lambda: STUDENT_USER
    client = TestClient(app)
    before = _list_snapit_voice_tempfiles()

    for rejected_lang in ("klingon", "hi", "hinglish", "auto"):
        bad_lang = client.post(
            "/complaints/voice/transcribe",
            files={"file": ("note.m4a", FAKE_AUDIO_BYTES, "audio/m4a")},
            data={"language": rejected_lang},
        )
        assert bad_lang.status_code == 400

    bad_type = client.post(
        "/complaints/voice/transcribe",
        files={"file": ("photo.jpg", FAKE_AUDIO_BYTES, "image/jpeg")},
        data={"language": "en"},
    )
    assert bad_type.status_code == 415

    spoofed_ext = client.post(
        "/complaints/voice/transcribe",
        files={"file": ("evil.wav", b"<html></html>" * 40, "text/html")},
        data={"language": "en"},
    )
    assert spoofed_ext.status_code == 415

    empty_file = client.post(
        "/complaints/voice/transcribe",
        files={"file": ("empty.m4a", b"", "audio/m4a")},
        data={"language": "en"},
    )
    assert empty_file.status_code == 400

    tiny_file = client.post(
        "/complaints/voice/transcribe",
        files={"file": ("tiny.m4a", b"abc", "audio/m4a")},
        data={"language": "en"},
    )
    assert tiny_file.status_code == 400

    assert _list_snapit_voice_tempfiles() == before


def test_oversized_upload_rejected_and_cleaned_up(monkeypatch):
    monkeypatch.setattr(config, "WHISPER_MAX_AUDIO_MB", 0.01)  # ~10 KB
    app.dependency_overrides[get_current_user] = lambda: STUDENT_USER
    client = TestClient(app)
    before = _list_snapit_voice_tempfiles()

    resp = client.post(
        "/complaints/voice/transcribe",
        files={"file": ("big.m4a", b"x" * 20480, "audio/m4a")},
        data={"language": "en"},
    )
    assert resp.status_code == 413
    assert _list_snapit_voice_tempfiles() == before


def test_successful_transcription_and_temp_cleanup():
    app.dependency_overrides[get_current_user] = lambda: STUDENT_USER
    client = TestClient(app)
    captured_paths: list[Path] = []

    def fake_transcribe(path: str, language_mode: str):
        p = Path(path)
        assert p.exists(), "Temp audio file must exist during inference"
        captured_paths.append(p)
        assert language_mode == "en"
        return _fake_result(language_mode=language_mode, text="The fan in Hostel Room 204 is not working")

    with patch.object(voice_route.voice_service, "transcribe_file", side_effect=fake_transcribe):
        resp = client.post(
            "/complaints/voice/transcribe",
            files={"file": ("complaint.m4a", FAKE_AUDIO_BYTES, "audio/m4a")},
            data={"language": "en"},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["text"] == "The fan in Hostel Room 204 is not working"
    assert body["language_mode"] == "en"
    assert body["model"] == "small"
    assert body["device"] == "cuda"
    assert body["compute_type"] == "fp16"
    assert len(body["segments"]) == 1
    assert len(captured_paths) == 1
    assert not captured_paths[0].exists(), "Temp audio file must be deleted after transcription"


@pytest.mark.parametrize(
    "exc, expected_status",
    [
        (InvalidAudioError("Corrupt audio"), 400),
        (VoiceModelUnavailableError("Runtime blocked"), 503),
        (VoiceServiceError("Internal failure"), 500),
    ],
)
def test_error_mapping_and_temp_cleanup(exc, expected_status):
    app.dependency_overrides[get_current_user] = lambda: STUDENT_USER
    client = TestClient(app)
    captured_paths: list[Path] = []

    def failing_transcribe(path: str, _language_mode: str):
        captured_paths.append(Path(path))
        raise exc

    with patch.object(voice_route.voice_service, "transcribe_file", side_effect=failing_transcribe):
        resp = client.post(
            "/complaints/voice/transcribe",
            files={"file": ("bad.wav", FAKE_AUDIO_BYTES, "audio/wav")},
            data={"language": "en"},
        )

    assert resp.status_code == expected_status
    assert len(captured_paths) == 1
    assert not captured_paths[0].exists()


def test_rate_limit_enforced(monkeypatch):
    monkeypatch.setattr(config, "WHISPER_RATE_LIMIT_PER_MIN", 2)
    app.dependency_overrides[get_current_user] = lambda: STUDENT_USER
    client = TestClient(app)

    with patch.object(
        voice_route.voice_service,
        "transcribe_file",
        return_value=_fake_result(language_mode="en"),
    ):
        for _ in range(2):
            ok = client.post(
                "/complaints/voice/transcribe",
                files={"file": ("ok.m4a", FAKE_AUDIO_BYTES, "audio/m4a")},
            )
            assert ok.status_code == 200

        blocked = client.post(
            "/complaints/voice/transcribe",
            files={"file": ("blocked.m4a", FAKE_AUDIO_BYTES, "audio/m4a")},
        )
        assert blocked.status_code == 429


def test_singleton_prefers_cuda_fp16_and_loads_once(monkeypatch):
    svc = WhisperTranscriptionService()
    monkeypatch.setattr(config, "WHISPER_DEVICE", "auto")
    monkeypatch.setattr(config, "WHISPER_COMPUTE_TYPE", "auto")
    monkeypatch.setattr(config, "WHISPER_MODEL_SIZE", "small")

    calls: list[tuple[str, str]] = []

    class FakeModel:
        dims = types.SimpleNamespace(n_mels=80)

    fake_torch = types.SimpleNamespace(
        __version__="2.12.1+cu128",
        set_num_threads=lambda _n: None,
        cuda=types.SimpleNamespace(
            is_available=lambda: True,
            get_device_name=lambda _idx: "NVIDIA GeForce RTX 3050 A Laptop GPU",
            empty_cache=lambda: None,
        ),
    )

    def fake_load_model(name, device, download_root=None):
        calls.append((name, device))
        return FakeModel()

    fake_whisper = types.SimpleNamespace(load_model=fake_load_model)

    with (
        patch.object(svc, "_import_runtime", return_value=(fake_torch, fake_whisper)),
        patch.object(svc, "_ensure_ffmpeg", return_value="ffmpeg.exe"),
    ):
        m1 = svc.ensure_loaded()
        m2 = svc.ensure_loaded()

    assert m1 is m2
    assert calls == [("small", "cuda")]
    health = svc.get_health()
    assert health["backend"] == "openai-whisper"
    assert health["loaded"] is True
    assert health["active_device"] == "cuda"
    assert health["compute_type"] == "fp16"
    assert health["cuda_available"] is True


def test_cpu_fallback_when_cuda_load_fails(monkeypatch):
    svc = WhisperTranscriptionService()
    monkeypatch.setattr(config, "WHISPER_DEVICE", "auto")
    monkeypatch.setattr(config, "WHISPER_COMPUTE_TYPE", "auto")

    attempts: list[str] = []

    class FakeModel:
        dims = types.SimpleNamespace(n_mels=80)

    fake_torch = types.SimpleNamespace(
        __version__="2.12.1+cu128",
        set_num_threads=lambda _n: None,
        cuda=types.SimpleNamespace(
            is_available=lambda: True,
            get_device_name=lambda _idx: "RTX 3050",
            empty_cache=lambda: None,
        ),
    )

    def fake_load_model(_name, device, download_root=None):
        attempts.append(device)
        if device == "cuda":
            raise RuntimeError("CUDA out of memory")
        return FakeModel()

    fake_whisper = types.SimpleNamespace(load_model=fake_load_model)

    with (
        patch.object(svc, "_import_runtime", return_value=(fake_torch, fake_whisper)),
        patch.object(svc, "_ensure_ffmpeg", return_value="ffmpeg.exe"),
    ):
        svc.ensure_loaded()

    assert attempts == ["cuda", "cpu"]
    assert svc.get_health()["active_device"] == "cpu"
    assert svc.get_health()["compute_type"] == "fp32"


def test_cpu_fallback_on_cuda_runtime_error_during_inference(monkeypatch):
    svc = WhisperTranscriptionService()
    monkeypatch.setattr(config, "WHISPER_DEVICE", "auto")

    class FailingCudaModel:
        dims = types.SimpleNamespace(n_mels=80)

        def transcribe(self, _audio, **_kwargs):
            raise RuntimeError("CUDA out of memory during inference")

    class WorkingCpuModel:
        dims = types.SimpleNamespace(n_mels=80)

        def transcribe(self, _audio, **_kwargs):
            return {
                "text": "Fan is not working",
                "language": "en",
                "segments": [{"start": 0.0, "end": 2.0, "text": "Fan is not working"}],
            }

    fake_torch = types.SimpleNamespace(
        __version__="2.12.1+cu128",
        set_num_threads=lambda _n: None,
        cuda=types.SimpleNamespace(
            is_available=lambda: True,
            get_device_name=lambda _idx: "RTX 3050",
            empty_cache=lambda: None,
        ),
    )
    fake_whisper = types.SimpleNamespace(
        load_model=lambda _name, device, download_root=None: (
            FailingCudaModel() if device == "cuda" else WorkingCpuModel()
        )
    )
    fake_audio = np.zeros(16000 * 2, dtype=np.float32)

    with (
        patch.object(svc, "_import_runtime", return_value=(fake_torch, fake_whisper)),
        patch.object(svc, "_ensure_ffmpeg", return_value="ffmpeg.exe"),
        patch.object(voice_service_mod, "_load_audio_with_ffmpeg", return_value=fake_audio),
    ):
        result = svc.transcribe_file("dummy.wav", language_mode="en")

    assert result.text == "Fan is not working"
    assert result.device == "cpu"
    assert result.compute_type == "fp32"


def test_runtime_application_control_error_message():
    msg = voice_service_mod._format_runtime_load_error(
        OSError("[WinError 4551] An Application Control policy has blocked this file")
    )
    assert "Smart App Control" in msg
    assert "OpenAI Whisper" in msg


def test_analyze_voice_transcript_english_routing():
    electrical = voice_route.analyze_voice_transcript(
        "The ceiling fan in Hostel Block B room 204 is not working.", language="en"
    )
    assert electrical["category"] == "Electrical Maintenance"
    assert electrical["severity"] == "medium"
    assert electrical["source"] == "voice"

    plumbing = voice_route.analyze_voice_transcript(
        "Water is leaking from the bathroom ceiling on the second floor.", language="en"
    )
    assert plumbing["category"] == "Plumbing"

    urgent_electrical = voice_route.analyze_voice_transcript(
        "Sparking from exposed wire near classroom 101 switch board", language="en"
    )
    assert urgent_electrical["category"] == "Electrical Maintenance"
    assert urgent_electrical["severity"] == "high"

    # Short ASCII keyword 'ac' must not false-match inside 'back'
    general = voice_route.analyze_voice_transcript(
        "Something is broken in the back courtyard", language="en"
    )
    assert general["category"] == "General Maintenance"


def test_prepare_voice_complaint_without_and_with_photo():
    app.dependency_overrides[get_current_user] = lambda: STUDENT_USER
    client = TestClient(app)

    fake_dept_id = "00000000-0000-0000-0000-000000000001"
    fake_dept_query = types.SimpleNamespace(
        select=lambda *_a, **_k: fake_dept_query,
        eq=lambda *_a, **_k: fake_dept_query,
        limit=lambda *_a, **_k: fake_dept_query,
        execute=lambda: types.SimpleNamespace(data=[{"id": fake_dept_id, "name": "Plumbing"}]),
    )
    fake_supabase = types.SimpleNamespace(table=lambda _name: fake_dept_query)

    with (
        patch.object(voice_route, "get_department_id", return_value=fake_dept_id),
        patch.object(voice_route, "supabase", fake_supabase),
    ):
        no_photo = client.post(
            "/complaints/voice/prepare",
            data={
                "transcript": "Water is leaking from the ceiling near 2nd floor washroom",
                "language": "en",
                "latitude": "32.7266",
                "longitude": "74.8570",
            },
        )
        assert no_photo.status_code == 200, no_photo.text
        body = no_photo.json()
        assert body["image_url"] == ""
        assert body["department_id"] == fake_dept_id
        assert body["department_name"] == "Plumbing"
        assert body["ai_analysis"]["category"] == "Plumbing"
        assert body["analysis_token"]

        empty_transcript = client.post(
            "/complaints/voice/prepare",
            data={"transcript": "   "},
        )
        assert empty_transcript.status_code == 400

    uploaded_url = "https://example.supabase.co/storage/v1/object/public/complaint-images/complaints/test.jpg"
    with (
        patch.object(voice_route, "get_department_id", return_value=fake_dept_id),
        patch.object(voice_route, "supabase", fake_supabase),
        patch.object(voice_route, "validate_and_upload_complaint_image", return_value=uploaded_url) as mock_upload,
    ):
        with_photo = client.post(
            "/complaints/voice/prepare",
            data={"transcript": "Washroom tap is leaking continuously", "language": "en"},
            files={"file": ("leak.jpg", b"\xff\xd8\xff\xe0" + b"\x00" * 100, "image/jpeg")},
        )
        assert with_photo.status_code == 200, with_photo.text
        assert with_photo.json()["image_url"] == uploaded_url
        assert mock_upload.call_count == 1


def test_create_complaint_accepts_voice_complaint_without_photo():
    from app.api.routes import complaints as complaints_route

    app.dependency_overrides[get_current_user] = lambda: STUDENT_USER
    client = TestClient(app)

    fake_dept_id = "00000000-0000-0000-0000-000000000001"
    fake_complaint_id = "00000000-0000-0000-0000-000000000099"
    inserted_payloads: list[dict] = []

    class FakeTable:
        def __init__(self, name: str):
            self.name = name

        def select(self, *_a, **_k):
            return self

        def eq(self, *_a, **_k):
            return self

        def limit(self, *_a, **_k):
            return self

        def insert(self, payload: dict):
            inserted_payloads.append(payload)
            return self

        def execute(self):
            if self.name == "departments":
                return types.SimpleNamespace(data=[{"id": fake_dept_id, "name": "Plumbing"}])
            return types.SimpleNamespace(data=[{"id": fake_complaint_id}])

    fake_supabase = types.SimpleNamespace(table=lambda name: FakeTable(name))
    saved_complaint = {
        "id": fake_complaint_id,
        "user_id": STUDENT_USER["id"],
        "department_id": fake_dept_id,
        "department_name": "Plumbing",
        "image_url": "",
        "issue_type": "Water leaking in washroom",
        "description": "Water is leaking in the washroom",
        "severity": "medium",
        "status": "submitted",
    }

    with (
        patch.object(complaints_route, "supabase", fake_supabase),
        patch.object(complaints_route, "get_complaint", return_value=saved_complaint),
        patch.object(complaints_route, "record_ai_feedback_on_submit", return_value=None),
    ):
        resp = client.post(
            "/complaints/",
            json={
                "department_id": fake_dept_id,
                "issue_type": "Water leaking in washroom",
                "description": "Water is leaking in the washroom",
                "severity": "medium",
                "ai_analysis": {
                    "issue": "Water leaking in washroom",
                    "category": "Plumbing",
                    "description": "Water is leaking in the washroom",
                    "severity": "medium",
                    "confidence": 0.8,
                },
            },
        )

    assert resp.status_code == 200, resp.text
    assert resp.json()["complaint"]["id"] == fake_complaint_id
    assert inserted_payloads[0]["image_url"] == ""
