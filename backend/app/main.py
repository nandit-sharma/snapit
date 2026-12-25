import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool
from app import config
from app.database.database import supabase
from app.api.routes.complaints import router as complaints_router
from app.api.routes.voice import router as voice_router
from app.api.routes.admin import router as admin_router
from app.api.routes.admin_portal import router as admin_portal_router
from app.api.routes.users import router as users_router
from app.api.routes.auth import router as auth_router
from app.api.routes.lost_found import router as lost_found_router
from app.api.routes.lost_found_admin import router as lost_found_admin_router
from app.api.routes.feedback import (
    feedback_router,
    admin_feedback_router,
)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if config.WHISPER_PRELOAD_ON_STARTUP:
        try:
            from app.services.voice_service import voice_service

            await run_in_threadpool(voice_service.ensure_loaded)
        except Exception as exc:
            logger.warning("OpenAI Whisper startup preload skipped: %s", exc)
    yield


app = FastAPI(title="Smart Campus API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(voice_router)
app.include_router(complaints_router)
app.include_router(admin_router)
app.include_router(admin_portal_router)
app.include_router(users_router)
app.include_router(auth_router)
app.include_router(lost_found_router)
app.include_router(lost_found_admin_router)
app.include_router(feedback_router)
app.include_router(admin_feedback_router)

@app.get("/")
def root():
    return {"message": "Smart Campus API is running"}


@app.get("/departments")
def get_departments():
    response = supabase.table("departments").select("*").execute()
    return {"departments": response.data or []}


@app.get("/test-db")
def test_database():
    response = supabase.table("departments").select("*").execute()

    return {
        "connected": True,
        "departments": response.data
    }
