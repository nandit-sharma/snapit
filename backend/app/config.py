import os
from dotenv import load_dotenv

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_KEY")

# OpenAI Whisper voice transcription settings (complaints module only)
WHISPER_MODEL_SIZE = os.getenv("WHISPER_MODEL_SIZE", "small")
WHISPER_DEVICE = os.getenv("WHISPER_DEVICE", "auto")  # auto | cuda | cpu
WHISPER_COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "auto")  # auto | fp16 | fp32
WHISPER_BEAM_SIZE = int(os.getenv("WHISPER_BEAM_SIZE", "0"))  # 0 = auto (5 on CUDA, 1 on CPU)
WHISPER_CPU_THREADS = int(os.getenv("WHISPER_CPU_THREADS", "0"))  # 0 = auto (min(cpu_count, 8))
WHISPER_MAX_AUDIO_MB = float(os.getenv("WHISPER_MAX_AUDIO_MB", "15"))
WHISPER_MAX_DURATION_SEC = float(os.getenv("WHISPER_MAX_DURATION_SEC", "180"))
WHISPER_PRELOAD_ON_STARTUP = os.getenv("WHISPER_PRELOAD_ON_STARTUP", "false").lower() in ("1", "true", "yes")
WHISPER_MODEL_CACHE_DIR = os.getenv("WHISPER_MODEL_CACHE_DIR") or None
WHISPER_FFMPEG_PATH = os.getenv("WHISPER_FFMPEG_PATH") or None
WHISPER_RATE_LIMIT_PER_MIN = int(os.getenv("WHISPER_RATE_LIMIT_PER_MIN", "20"))