"""
Tests for the semantic, multi-turn conversational complaint voice agent.

Covers:
- Incomplete complaint -> follow-up for block -> follow-up for room -> confirmation -> "Yes" -> submit
- Never re-asks already answered questions
- Corrections ("Actually Room 205") update only the corrected field and re-confirm
- Cancel and restart intents
- DB validation for departments and locations (exact match, unknown block, unknown room, empty catalog)
- Anti-hallucination guard rejects ungrounded LLM-invented block/floor/room
- Combining voice-derived details with Qwen3-VL image analysis
- POST /complaints/voice/converse endpoint authentication, validation, and HMAC token generation
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from app.ai import voice_complaint_agent as agent_mod  # noqa: E402
from app.api.dependencies import get_current_user  # noqa: E402
from app.api.routes import voice as voice_route  # noqa: E402
from app.main import app  # noqa: E402

STUDENT_USER = {
    "id": "00000000-0000-0000-0000-000000000111",
    "auth_user_id": "auth-student-111",
    "name": "Test Student",
    "email": "student@campus.edu",
    "role": "student",
}

DEPARTMENTS = [
    {"id": "dept-elec", "name": "Electrical Maintenance"},
    {"id": "dept-civil", "name": "Civil Maintenance"},
    {"id": "dept-plumb", "name": "Plumbing"},
    {"id": "dept-clean", "name": "Cleaning & Sanitation"},
    {"id": "dept-furn", "name": "Furniture Maintenance"},
    {"id": "dept-it", "name": "IT & Networking"},
    {"id": "dept-gen", "name": "General Maintenance"},
]

CATALOG_EMPTY_LOCS = {
    "departments": DEPARTMENTS,
    "locations": [],
    "blocks": [],
}

CATALOG_WITH_LOCS = {
    "departments": DEPARTMENTS,
    "locations": [
        {"id": "loc-a-203", "building": "Lab Block A", "floor": "2nd floor", "room": "203"},
        {"id": "loc-a-205", "building": "Lab Block A", "floor": "2nd floor", "room": "205"},
        {"id": "loc-b-101", "building": "Hostel Block B", "floor": "1st floor", "room": "101"},
    ],
    "blocks": [
        {"id": "blk-a", "name": "Lab Block A", "code": "LBA"},
        {"id": "blk-b", "name": "Hostel Block B", "code": "HBB"},
    ],
}


@pytest.fixture(autouse=True)
def reset_overrides():
    app.dependency_overrides.clear()
    yield
    app.dependency_overrides.clear()


def test_full_expected_multiturn_conversation_flow():
    # Turn 1: Incomplete complaint
    t1_llm = {
        "intent": "report_complaint",
        "assistant_reply": "Okay, which block is this happening in?",
        "asked_field": "block",
        "extracted": {
            "issue_type": "Water leakage from ceiling",
            "description": "Water is leaking from the ceiling.",
            "department": "Plumbing",
            "severity": "medium",
            "block": "",
            "floor": "",
            "room_number": "",
        },
    }
    with patch.object(agent_mod, "_call_llama_complaint_agent", return_value=(t1_llm, True)):
        r1 = agent_mod.run_complaint_conversation_turn(
            user_message="Water is leaking from the ceiling.",
            raw_state={},
            language="en",
            catalog=CATALOG_WITH_LOCS,
        )
    assert r1["draft"]["issue_type"] == "Water leakage from ceiling"
    assert r1["draft"]["department"] == "Plumbing"
    assert r1["draft"]["department_id"] == "dept-plumb"
    assert r1["asked_field"] == "block"
    assert r1["action"] == "continue"
    assert "block" in r1["assistant_reply"].lower()
    assert r1["ready_for_confirmation"] is False

    # Turn 2: Provide block -> must ask room number, NEVER re-ask block
    t2_llm = {
        "intent": "provide_info",
        "assistant_reply": "Could you tell me the room number?",
        "asked_field": "room_number",
        "extracted": {
            "issue_type": "Water leakage from ceiling",
            "description": "Water is leaking from the ceiling in Lab Block A.",
            "department": "Plumbing",
            "severity": "medium",
            "block": "Lab Block A",
            "floor": "",
            "room_number": "",
        },
    }
    with patch.object(agent_mod, "_call_llama_complaint_agent", return_value=(t2_llm, True)):
        r2 = agent_mod.run_complaint_conversation_turn(
            user_message="Lab Block A.",
            raw_state=r1["state"],
            language="en",
            catalog=CATALOG_WITH_LOCS,
        )
    assert r2["draft"]["block"] == "Lab Block A"
    assert r2["asked_field"] == "room_number"
    assert r2["action"] == "continue"
    assert "room" in r2["assistant_reply"].lower()

    # Turn 3: Provide room -> DB matched, asks whether to attach a photo or continue without one
    t3_llm = {
        "intent": "provide_info",
        "assistant_reply": "",
        "asked_field": None,
        "extracted": {
            "issue_type": "Water leakage from ceiling",
            "description": "Water is leaking from the ceiling in Lab Block A, Room 203.",
            "department": "Plumbing",
            "severity": "medium",
            "block": "Lab Block A",
            "floor": "",
            "room_number": "203",
        },
    }
    with patch.object(agent_mod, "_call_llama_complaint_agent", return_value=(t3_llm, True)):
        r3 = agent_mod.run_complaint_conversation_turn(
            user_message="Room 203.",
            raw_state=r2["state"],
            language="en",
            catalog=CATALOG_WITH_LOCS,
        )
    assert r3["draft"]["location_verified"] is True
    assert r3["draft"]["location_id"] == "loc-a-203"
    assert r3["draft"]["floor"] == "2nd floor"  # populated strictly from DB record
    assert r3["action"] == "ask_photo"
    assert r3["asked_field"] == "photo"
    assert "photo" in r3["assistant_reply"].lower()
    assert r3["ready_for_confirmation"] is False

    # Turn 3b: Continue without photo -> reads summary & asks explicit confirmation
    r3b = agent_mod.run_complaint_conversation_turn(
        user_message="No, continue without a photo.",
        raw_state=r3["state"],
        language="en",
        catalog=CATALOG_WITH_LOCS,
    )
    assert r3b["intent"] == "skip_photo"
    assert r3b["ready_for_confirmation"] is True
    assert r3b["action"] == "confirm"
    assert "Lab Block A" in r3b["assistant_reply"]
    assert "203" in r3b["assistant_reply"]
    assert "without a photo" in r3b["assistant_reply"].lower()
    assert "submit" in r3b["assistant_reply"].lower()

    # Turn 4: Correction before confirming -> updates room only & re-confirms (does NOT re-ask photo)
    t4_llm = {
        "intent": "correct_info",
        "assistant_reply": "",
        "asked_field": None,
        "extracted": {
            "issue_type": "Water leakage from ceiling",
            "description": "Water is leaking from the ceiling in Lab Block A, Room 205.",
            "department": "Plumbing",
            "severity": "medium",
            "block": "Lab Block A",
            "floor": "",
            "room_number": "205",
        },
    }
    with patch.object(agent_mod, "_call_llama_complaint_agent", return_value=(t4_llm, True)):
        r4 = agent_mod.run_complaint_conversation_turn(
            user_message="Actually it is Room 205.",
            raw_state=r3b["state"],
            language="en",
            catalog=CATALOG_WITH_LOCS,
        )
    assert r4["draft"]["room_number"] == "205"
    assert r4["draft"]["location_id"] == "loc-a-205"
    assert r4["action"] == "confirm"
    assert "205" in r4["assistant_reply"]

    # Turn 5: Explicit "Yes." -> action == "submit"
    r5 = agent_mod.run_complaint_conversation_turn(
        user_message="Yes.",
        raw_state=r4["state"],
        language="en",
        catalog=CATALOG_WITH_LOCS,
    )
    assert r5["intent"] == "confirm_submit"
    assert r5["action"] == "submit"
    assert r5["draft"]["location_id"] == "loc-a-205"


def test_verbal_attach_photo_triggers_open_camera():
    state = {
        "draft": {
            "issue_type": "Water leakage",
            "department": "Plumbing",
            "department_id": "dept-plumb",
            "severity": "medium",
            "block": "Lab Block A",
            "room_number": "203",
        },
        "awaiting_photo_choice": True,
        "photo_status": "asked",
        "last_asked_field": "photo",
    }
    res = agent_mod.run_complaint_conversation_turn(
        user_message="Yes, let me attach a photo.",
        raw_state=state,
        language="en",
        catalog=CATALOG_WITH_LOCS,
    )
    assert res["intent"] == "attach_photo"
    assert res["action"] == "open_camera"
    assert res["ready_for_confirmation"] is False


def test_anti_hallucination_rejects_invented_locations_and_departments():
    hallucinated_llm = {
        "intent": "report_complaint",
        "assistant_reply": "I have prepared it for Block Z Room 999.",
        "asked_field": None,
        "extracted": {
            "issue_type": "Broken ceiling fan",
            "description": "Fan not working",
            "department": "Alien Robotics Dept",  # invalid!
            "severity": "medium",
            "block": "Block Z",  # NOT spoken by student!
            "floor": "9th floor",  # NOT spoken by student!
            "room_number": "999",  # NOT spoken by student!
        },
    }
    with patch.object(agent_mod, "_call_llama_complaint_agent", return_value=(hallucinated_llm, True)):
        res = agent_mod.run_complaint_conversation_turn(
            user_message="Ceiling fan is broken.",
            raw_state={},
            language="en",
            catalog=CATALOG_EMPTY_LOCS,
        )
    assert res["draft"]["block"] == ""
    assert res["draft"]["floor"] == ""
    assert res["draft"]["room_number"] == ""
    assert res["draft"]["department"] == "Electrical Maintenance"
    assert res["draft"]["department_id"] == "dept-elec"
    assert res["action"] == "continue"
    assert res["asked_field"] == "block"


def test_db_location_validation_flags_unknown_block_and_room():
    unknown_blk = agent_mod.validate_location_against_db(
        "Ghost Block", "", "", CATALOG_WITH_LOCS["locations"], CATALOG_WITH_LOCS["blocks"]
    )
    assert unknown_blk["status"] == "block_not_found"
    assert unknown_blk["verified"] is False
    assert unknown_blk["location_id"] is None

    unknown_room = agent_mod.validate_location_against_db(
        "Lab Block A", "", "999", CATALOG_WITH_LOCS["locations"], CATALOG_WITH_LOCS["blocks"]
    )
    assert unknown_room["status"] == "room_not_found"
    assert unknown_room["verified"] is False
    assert "203" in unknown_room["valid_options"]


def test_combines_voice_and_qwen3vl_vision_analysis():
    vision = {
        "issue": "Exposed electrical wiring sparking",
        "category": "Electrical Maintenance",
        "severity": "high",
        "description": "Exposed wires near a wall switchboard.",
        "confidence": 0.91,
    }
    llm_resp = {
        "intent": "report_complaint",
        "assistant_reply": "",
        "asked_field": None,
        "extracted": {
            "issue_type": "Broken switchboard",
            "description": "Switchboard broken in Lab Block A Room 203.",
            "department": "General Maintenance",
            "severity": "medium",
            "block": "Lab Block A",
            "floor": "",
            "room_number": "203",
        },
    }
    with patch.object(agent_mod, "_call_llama_complaint_agent", return_value=(llm_resp, True)):
        res = agent_mod.run_complaint_conversation_turn(
            user_message="Switchboard broken in Lab Block A Room 203.",
            raw_state={},
            language="en",
            vision_analysis=vision,
            image_url="https://example.com/complaint.jpg",
            catalog=CATALOG_WITH_LOCS,
        )
    assert res["draft"]["department"] == "Electrical Maintenance"
    assert res["draft"]["severity"] == "high"  # kept higher hazard severity from Qwen3-VL
    assert "Exposed wires" in res["draft"]["description"]
    assert res["draft"]["source"] == "voice+vision"
    assert res["ai_analysis"]["vision_analysis"]["issue"] == "Exposed electrical wiring sparking"


def test_cancel_and_restart_intents():
    cancel = agent_mod.run_complaint_conversation_turn(
        user_message="Please cancel this complaint",
        raw_state={},
        catalog=CATALOG_EMPTY_LOCS,
    )
    assert cancel["action"] == "cancel"
    assert cancel["intent"] == "cancel"

    restart = agent_mod.run_complaint_conversation_turn(
        user_message="Start over please",
        raw_state={"draft": {"issue_type": "Old issue", "block": "Old Block"}},
        catalog=CATALOG_EMPTY_LOCS,
    )
    assert restart["action"] == "restart"
    assert restart["draft"]["issue_type"] == ""
    assert restart["draft"]["block"] == ""


def test_decline_submit_allows_correction():
    state = {
        "draft": {
            "issue_type": "Water leakage",
            "department": "Plumbing",
            "department_id": "dept-plumb",
            "severity": "medium",
            "block": "Lab Block A",
            "room_number": "203",
        },
        "awaiting_confirmation": True,
    }
    res = agent_mod.run_complaint_conversation_turn(
        user_message="No",
        raw_state=state,
        catalog=CATALOG_WITH_LOCS,
    )
    assert res["intent"] == "decline_submit"
    assert res["action"] == "continue"
    assert res["state"]["awaiting_confirmation"] is False


def test_converse_endpoint_requires_student_and_returns_signed_token():
    client = TestClient(app)
    unauth = client.post("/complaints/voice/converse", data={"message": "Fan broken"})
    assert unauth.status_code == 401

    app.dependency_overrides[get_current_user] = lambda: STUDENT_USER

    bad_state = client.post(
        "/complaints/voice/converse",
        data={"message": "Fan broken", "state_json": "{not valid json"},
    )
    assert bad_state.status_code == 400

    fake_turn = {
        "assistant_reply": "I have prepared a fan complaint for Lab Block A, Room 203. Would you like me to submit it?",
        "intent": "provide_info",
        "asked_field": None,
        "action": "confirm",
        "draft": {
            "issue_type": "Broken ceiling fan",
            "description": "Broken ceiling fan in Lab Block A, Room 203.",
            "department": "Electrical Maintenance",
            "department_id": "dept-elec",
            "severity": "medium",
            "block": "Lab Block A",
            "floor": "",
            "room_number": "203",
            "location_id": None,
            "location_verified": False,
            "location_validation_status": "unverified_catalog_empty",
            "location_note": "",
            "source": "voice",
            "language": "en",
            "confidence": 0.85,
        },
        "missing_fields": [],
        "ready_for_confirmation": True,
        "state": {"draft": {}, "history": [], "awaiting_confirmation": True},
        "location_validation": {"status": "unverified_catalog_empty", "verified": False, "valid_options": []},
        "valid_departments": [d["name"] for d in DEPARTMENTS],
        "ai_analysis": {
            "issue": "Broken ceiling fan",
            "category": "Electrical Maintenance",
            "severity": "medium",
            "description": "Broken ceiling fan in Lab Block A, Room 203.",
            "confidence": 0.85,
        },
        "vision_analysis": None,
        "image_url": "",
        "llm_model": "llama3.1:8b",
        "llm_used": True,
    }
    with patch.object(voice_route, "run_complaint_conversation_turn", return_value=fake_turn):
        ok = client.post(
            "/complaints/voice/converse",
            data={
                "message": "Room 203",
                "state_json": json.dumps({}),
                "language": "en",
            },
        )
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["action"] == "confirm"
    assert body["analysis_token"]
    assert "." in body["analysis_token"]
