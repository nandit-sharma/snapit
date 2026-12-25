"""
OpenAI Whisper (`openai-whisper`) Speech-to-Text Service for SnapIT Complaint Management.

Replaced Faster-Whisper/CTranslate2 because Windows Smart App Control blocks the
unsigned `ctranslate2.dll`.

Features:
- OpenAI Whisper `small` model configured for English-only campus complaints.
- Thread-safe lazy singleton so the model is loaded only once per process.
- GPU acceleration via PyTorch CUDA (`fp16`) for RTX 3050 (4 GB VRAM) with
  automatic fallback to CPU (`fp32`) and bounded threads for 16 GB RAM machines.
- Automatic FFmpeg resolution supporting:
  1. Explicit `WHISPER_FFMPEG_PATH` env var
  2. System `ffmpeg` on `PATH`
  3. Bundled binary from `imageio-ffmpeg`
  Decodes uploaded audio directly via the resolved FFmpeg binary to 16 kHz mono PCM
  so no system-wide PATH edits or duplicate executables are required.
- Serialized inference lock to prevent concurrent VRAM spikes on 4 GB GPUs.
- Clean domain-specific exceptions and backwards-compatible response schema.
"""

from __future__ import annotations

import logging
import os
import shutil
import subprocess
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import numpy as np

from app import config

logger = logging.getLogger(__name__)

LanguageMode = Literal["en"]

VALID_LANGUAGE_MODES: set[str] = {"en"}

SAMPLE_RATE = 16000

# English-only domain prompt improves campus-complaint vocabulary recognition.
LANGUAGE_HINTS: dict[str, dict[str, str | None]] = {
    "en": {
        "language": "en",
        "initial_prompt": (
            "Campus maintenance complaint: hostel, classroom, lab, bathroom, "
            "AC, fan, light, Wi-Fi, plumbing, water leakage, broken chair, electrical issue."
        ),
    },
}


class VoiceServiceError(Exception):
    """Base exception for voice transcription failures."""


class VoiceModelUnavailableError(VoiceServiceError):
    """Raised when OpenAI Whisper, PyTorch, or FFmpeg cannot be initialized."""


class InvalidAudioError(VoiceServiceError):
    """Raised when uploaded audio is corrupted, unreadable, unsupported, or out of bounds."""


@dataclass(frozen=True)
class TranscriptionSegment:
    start: float
    end: float
    text: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "start": round(self.start, 2),
            "end": round(self.end, 2),
            "text": self.text,
        }


@dataclass(frozen=True)
class TranscriptionResult:
    text: str
    language: str
    language_probability: float
    language_mode: str
    duration_seconds: float
    processing_time_ms: int
    model: str
    device: str
    compute_type: str
    segments: list[TranscriptionSegment]
    empty_speech: bool

    def to_dict(self) -> dict[str, Any]:
        return {
            "text": self.text,
            "language": self.language,
            "language_probability": round(self.language_probability, 4),
            "language_mode": self.language_mode,
            "duration_seconds": round(self.duration_seconds, 2),
            "processing_time_ms": self.processing_time_ms,
            "model": self.model,
            "device": self.device,
            "compute_type": self.compute_type,
            "segments": [s.to_dict() for s in self.segments],
            "empty_speech": self.empty_speech,
        }


def _resolve_cpu_threads(configured: int) -> int:
    if configured > 0:
        return configured
    # Keep headroom for FastAPI, OS, and other local AI services on 16 GB RAM machines.
    return max(1, min(os.cpu_count() or 4, 8))


def _resolve_beam_size(configured: int, active_device: str) -> int:
    if configured > 0:
        return configured
    # RTX 3050 handles beam_size=5 quickly; CPU fallback favors responsive latency.
    return 5 if active_device == "cuda" else 1


def _resolve_use_fp16(active_device: str, requested_compute: str) -> bool:
    if active_device != "cuda":
        return False
    req = (requested_compute or "auto").strip().lower()
    if req in ("fp32", "float32"):
        return False
    # `auto`, `fp16`, `float16`, or legacy values default to fp16 on CUDA.
    return True


def _is_cuda_runtime_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return any(
        token in msg
        for token in (
            "cuda",
            "cudnn",
            "cublas",
            "out of memory",
            "device-side assert",
            "no kernel image",
            "hip",
            "accelerator",
        )
    )


def _format_runtime_load_error(exc: Exception) -> str:
    msg = str(exc)
    if "4551" in msg or "application control policy" in msg.lower():
        return (
            "Windows Smart App Control / Application Control blocked a required native "
            f"library while loading OpenAI Whisper: {msg}"
        )
    return f"Unable to initialize OpenAI Whisper runtime: {msg}"


def resolve_ffmpeg_executable() -> tuple[str | None, str | None]:
    """
    Locate FFmpeg executable and report its source.
    Priority: WHISPER_FFMPEG_PATH -> system PATH -> imageio-ffmpeg bundled binary.
    """
    configured = config.WHISPER_FFMPEG_PATH
    if configured:
        cfg_path = Path(configured)
        if cfg_path.is_file():
            return str(cfg_path), "env:WHISPER_FFMPEG_PATH"
        found_cfg = shutil.which(configured)
        if found_cfg:
            return found_cfg, "env:WHISPER_FFMPEG_PATH"
        logger.warning("WHISPER_FFMPEG_PATH='%s' was not found; falling back to auto-detection.", configured)

    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return system_ffmpeg, "system:PATH"

    try:
        import imageio_ffmpeg

        bundled = imageio_ffmpeg.get_ffmpeg_exe()
        if bundled and Path(bundled).is_file():
            return bundled, "imageio-ffmpeg"
    except Exception as exc:
        logger.warning("Failed to resolve imageio-ffmpeg binary: %s", exc)

    return None, None


def _load_audio_with_ffmpeg(audio_path: str, ffmpeg_exe: str, sample_rate: int = SAMPLE_RATE) -> np.ndarray:
    """Decode any audio format to 16 kHz mono float32 PCM using the configured FFmpeg binary."""
    cmd = [
        ffmpeg_exe,
        "-nostdin",
        "-threads",
        "0",
        "-i",
        audio_path,
        "-f",
        "s16le",
        "-ac",
        "1",
        "-acodec",
        "pcm_s16le",
        "-ar",
        str(sample_rate),
        "-",
    ]
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            check=True,
            timeout=120,
            creationflags=creationflags,
        )
    except subprocess.CalledProcessError as exc:
        stderr = (exc.stderr or b"").decode("utf-8", errors="ignore").strip()
        logger.debug("FFmpeg failed to decode audio (%s): %s", audio_path, stderr[-400:])
        raise InvalidAudioError(
            "Invalid or unreadable audio file. Please record again and retry."
        ) from exc
    except subprocess.TimeoutExpired as exc:
        raise InvalidAudioError("Audio decoding timed out. Please upload a shorter recording.") from exc
    except OSError as exc:
        msg = _format_runtime_load_error(exc)
        raise VoiceModelUnavailableError(f"FFmpeg could not be executed: {msg}") from exc

    if not proc.stdout:
        raise InvalidAudioError("The uploaded audio file contains no playable audio.")

    return np.frombuffer(proc.stdout, np.int16).flatten().astype(np.float32) / 32768.0


def _detect_language_safely(whisper_mod: Any, model: Any, audio: np.ndarray, device: str) -> tuple[str, float]:
    """Run Whisper's 30-second language ID head to obtain detected language and probability."""
    try:
        padded = whisper_mod.pad_or_trim(audio)
        n_mels = getattr(getattr(model, "dims", None), "n_mels", 80)
        mel = whisper_mod.log_mel_spectrogram(padded, n_mels=n_mels).to(device)
        _, probs = model.detect_language(mel)
        if probs:
            best_lang = max(probs, key=probs.get)
            return str(best_lang), float(probs[best_lang])
    except Exception as exc:
        logger.debug("Whisper language detection skipped due to error: %s", exc)
    return "unknown", 0.0


class WhisperTranscriptionService:
    """Thread-safe singleton wrapper around OpenAI Whisper (`openai-whisper`)."""

    def __init__(self) -> None:
        self._load_lock = threading.Lock()
        self._transcribe_lock = threading.Lock()
        self._model: Any = None
        self._whisper_mod: Any = None
        self._torch_mod: Any = None
        self._active_device: str | None = None
        self._active_compute_type: str | None = None
        self._ffmpeg_exe: str | None = None
        self._ffmpeg_source: str | None = None
        self._last_load_error: str | None = None
        self._load_time_ms: int | None = None

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    @property
    def model_size(self) -> str:
        return config.WHISPER_MODEL_SIZE

    def _ensure_ffmpeg(self) -> str:
        if self._ffmpeg_exe and Path(self._ffmpeg_exe).is_file():
            return self._ffmpeg_exe
        ffmpeg_exe, source = resolve_ffmpeg_executable()
        if not ffmpeg_exe:
            message = (
                "FFmpeg executable not found. Install FFmpeg on PATH, install "
                "`imageio-ffmpeg`, or set WHISPER_FFMPEG_PATH in backend/.env."
            )
            self._last_load_error = message
            raise VoiceModelUnavailableError(message)
        self._ffmpeg_exe = ffmpeg_exe
        self._ffmpeg_source = source
        # Add FFmpeg's folder to PATH for any helper calls expecting it.
        ffmpeg_dir = str(Path(ffmpeg_exe).parent)
        current_path = os.environ.get("PATH", "")
        if ffmpeg_dir not in current_path.split(os.pathsep):
            os.environ["PATH"] = f"{ffmpeg_dir}{os.pathsep}{current_path}"
        return ffmpeg_exe

    def get_health(self) -> dict[str, Any]:
        """Return safe runtime status without exposing internal paths or tracebacks."""
        ffmpeg_exe, ffmpeg_source = (
            (self._ffmpeg_exe, self._ffmpeg_source)
            if self._ffmpeg_exe
            else resolve_ffmpeg_executable()
        )
        cuda_available = False
        gpu_name: str | None = None
        torch_version: str | None = None
        if self._torch_mod is not None:
            torch_version = getattr(self._torch_mod, "__version__", None)
            try:
                cuda_available = bool(self._torch_mod.cuda.is_available())
                if cuda_available:
                    gpu_name = str(self._torch_mod.cuda.get_device_name(0))
            except Exception:
                cuda_available = False

        return {
            "backend": "openai-whisper",
            "available": self._last_load_error is None and ffmpeg_exe is not None,
            "loaded": self.is_loaded,
            "model": self.model_size,
            "requested_device": config.WHISPER_DEVICE,
            "active_device": self._active_device,
            "compute_type": self._active_compute_type,
            "cuda_available": cuda_available,
            "gpu_name": gpu_name,
            "torch_version": torch_version,
            "ffmpeg_available": ffmpeg_exe is not None,
            "ffmpeg_source": ffmpeg_source,
            "load_time_ms": self._load_time_ms,
            "max_audio_mb": config.WHISPER_MAX_AUDIO_MB,
            "max_duration_seconds": config.WHISPER_MAX_DURATION_SEC,
            "supported_language_modes": sorted(VALID_LANGUAGE_MODES),
            "error": self._last_load_error,
        }

    def _import_runtime(self) -> tuple[Any, Any]:
        """Lazy-import torch and openai-whisper so FastAPI can still boot if unavailable."""
        try:
            import torch
            import whisper
        except (ImportError, OSError) as exc:
            message = _format_runtime_load_error(exc)
            self._last_load_error = message
            logger.error("OpenAI Whisper import failed: %s", message)
            raise VoiceModelUnavailableError(message) from exc
        return torch, whisper

    def _build_device_plan(self, torch_mod: Any, force_cpu: bool = False) -> list[tuple[str, bool]]:
        requested = "cpu" if force_cpu else (config.WHISPER_DEVICE or "auto").strip().lower()
        plan: list[tuple[str, bool]] = []

        cuda_available = False
        if requested in ("auto", "cuda"):
            try:
                cuda_available = bool(torch_mod.cuda.is_available())
            except Exception as exc:
                logger.warning("Failed to probe CUDA via PyTorch: %s", exc)
                cuda_available = False

        if requested in ("auto", "cuda") and cuda_available:
            use_fp16 = _resolve_use_fp16("cuda", config.WHISPER_COMPUTE_TYPE)
            plan.append(("cuda", use_fp16))
        elif requested == "cuda":
            logger.warning("WHISPER_DEVICE=cuda requested, but PyTorch CUDA is unavailable. Falling back to CPU.")

        plan.append(("cpu", False))
        return plan

    def _release_cuda_cache(self, torch_mod: Any) -> None:
        try:
            if torch_mod is not None and torch_mod.cuda.is_available():
                torch_mod.cuda.empty_cache()
        except Exception:
            pass

    def _load_model_locked(self, force_cpu: bool = False) -> Any:
        torch_mod, whisper_mod = self._import_runtime()
        self._ensure_ffmpeg()

        cpu_threads = _resolve_cpu_threads(config.WHISPER_CPU_THREADS)
        try:
            torch_mod.set_num_threads(cpu_threads)
        except Exception as exc:
            logger.debug("Could not set torch CPU threads: %s", exc)

        plan = self._build_device_plan(torch_mod, force_cpu=force_cpu)
        last_exc: Exception | None = None

        for device, use_fp16 in plan:
            compute_label = "fp16" if use_fp16 else "fp32"
            t0 = time.perf_counter()
            logger.info(
                "Loading OpenAI Whisper model='%s' device='%s' precision='%s' cpu_threads=%d",
                self.model_size,
                device,
                compute_label,
                cpu_threads,
            )
            try:
                model = whisper_mod.load_model(
                    self.model_size,
                    device=device,
                    download_root=config.WHISPER_MODEL_CACHE_DIR,
                )
                self._model = model
                self._whisper_mod = whisper_mod
                self._torch_mod = torch_mod
                self._active_device = device
                self._active_compute_type = compute_label
                self._load_time_ms = int(round((time.perf_counter() - t0) * 1000))
                self._last_load_error = None
                logger.info(
                    "OpenAI Whisper model ready in %d ms (device=%s, precision=%s)",
                    self._load_time_ms,
                    device,
                    compute_label,
                )
                return model
            except Exception as exc:
                last_exc = exc
                logger.warning(
                    "Failed loading OpenAI Whisper on device=%s precision=%s: %s",
                    device,
                    compute_label,
                    exc,
                )
                if device == "cuda":
                    self._release_cuda_cache(torch_mod)

        message = _format_runtime_load_error(last_exc) if last_exc else "Failed to load OpenAI Whisper model."
        self._last_load_error = message
        raise VoiceModelUnavailableError(message) from last_exc

    def ensure_loaded(self, force_cpu: bool = False) -> Any:
        if not force_cpu and self._model is not None:
            return self._model
        with self._load_lock:
            if not force_cpu and self._model is not None:
                return self._model
            return self._load_model_locked(force_cpu=force_cpu)

    def _run_inference(
        self,
        model: Any,
        audio: np.ndarray,
        duration: float,
        language_mode: str,
        active_device: str,
    ) -> TranscriptionResult:
        hint = LANGUAGE_HINTS[language_mode]
        beam_size = _resolve_beam_size(config.WHISPER_BEAM_SIZE, active_device)
        use_fp16 = self._active_compute_type == "fp16" and active_device == "cuda"
        t0 = time.perf_counter()

        # Always lock transcription to English.
        detected_language = "en"
        language_probability = 1.0

        transcribe_kwargs: dict[str, Any] = {
            "task": "transcribe",
            "language": hint["language"],
            "initial_prompt": hint["initial_prompt"],
            "temperature": 0.0,
            "condition_on_previous_text": False,
            "no_speech_threshold": 0.6,
            "fp16": use_fp16,
            "verbose": None,
        }
        if beam_size > 1:
            transcribe_kwargs["beam_size"] = beam_size
            transcribe_kwargs["best_of"] = 1

        raw_result = model.transcribe(audio, **transcribe_kwargs)

        raw_segments = raw_result.get("segments") or []
        parsed_segments: list[TranscriptionSegment] = []
        text_parts: list[str] = []
        for seg in raw_segments:
            seg_text = str(seg.get("text") or "").strip()
            if seg_text:
                text_parts.append(seg_text)
                parsed_segments.append(
                    TranscriptionSegment(
                        start=float(seg.get("start", 0.0)),
                        end=float(seg.get("end", 0.0)),
                        text=seg_text,
                    )
                )

        full_text = " ".join(text_parts).strip() or str(raw_result.get("text") or "").strip()
        result_lang = str(raw_result.get("language") or detected_language or "unknown")
        elapsed_ms = int(round((time.perf_counter() - t0) * 1000))

        return TranscriptionResult(
            text=full_text,
            language=result_lang,
            language_probability=language_probability,
            language_mode=language_mode,
            duration_seconds=duration,
            processing_time_ms=elapsed_ms,
            model=self.model_size,
            device=active_device,
            compute_type=self._active_compute_type or ("fp16" if use_fp16 else "fp32"),
            segments=parsed_segments,
            empty_speech=(len(full_text) == 0),
        )

    def transcribe_file(self, audio_path: str, language_mode: str = "en") -> TranscriptionResult:
        normalized_mode = (language_mode or "en").strip().lower()
        if normalized_mode not in VALID_LANGUAGE_MODES:
            raise InvalidAudioError(
                f"Unsupported language mode '{language_mode}'. Only English ('en') is supported."
            )

        ffmpeg_exe = self._ensure_ffmpeg()
        audio = _load_audio_with_ffmpeg(audio_path, ffmpeg_exe, SAMPLE_RATE)
        duration = float(len(audio)) / float(SAMPLE_RATE)
        if duration <= 0.0:
            raise InvalidAudioError("The uploaded audio file contains no playable audio.")
        if duration > config.WHISPER_MAX_DURATION_SEC:
            raise InvalidAudioError(
                f"Audio duration ({duration:.1f}s) exceeds the maximum allowed "
                f"{int(config.WHISPER_MAX_DURATION_SEC)}s."
            )

        model = self.ensure_loaded()

        # Serialize GPU/CPU transcription calls to avoid VRAM contention on 4 GB GPUs.
        with self._transcribe_lock:
            active_device = self._active_device or "cpu"
            try:
                return self._run_inference(model, audio, duration, normalized_mode, active_device)
            except (InvalidAudioError, VoiceModelUnavailableError):
                raise
            except Exception as exc:
                # If CUDA fails mid-request (e.g., VRAM pressure from Ollama), fall back to CPU once.
                if active_device == "cuda" and _is_cuda_runtime_error(exc):
                    logger.warning(
                        "CUDA transcription failed (%s). Falling back to CPU fp32.",
                        exc,
                    )
                    self._release_cuda_cache(self._torch_mod)
                    cpu_model = self.ensure_loaded(force_cpu=True)
                    return self._run_inference(
                        cpu_model,
                        audio,
                        duration,
                        normalized_mode,
                        self._active_device or "cpu",
                    )

                logger.exception("OpenAI Whisper transcription failed")
                raise VoiceServiceError("Speech-to-text transcription failed.") from exc


voice_service = WhisperTranscriptionService()
