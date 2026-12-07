"""
Comprehensive End-to-End Integration Tests for SnapIT:
1. Campus Complaint -> AI Analysis -> Submission -> Admin Update -> Student View
2. Lost & Found -> AI Chatbot (Qwen3-VL + Llama 3.1 + nil handling + contact number) ->
   Found Item -> Lost Item -> nomic-embed-text >=75% Matching -> Both Users Notified ->
   Ownership Claim (Mutual Contact Sharing) -> Admin Verification & Resolution ->
   All Lost & Found + Admin APIs verified.
"""

import io
import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

BACKEND_DIR = Path(__file__).resolve().parents[1]
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from app.api.dependencies import get_current_user  # noqa: E402
from app.database.database import supabase  # noqa: E402
from app.main import app  # noqa: E402
from app.services.lost_found_service import LOST_FOUND_BUCKET, extract_storage_path  # noqa: E402


def _make_sample_bottle_image() -> bytes:
    img = Image.new("RGB", (320, 320), color=(240, 245, 250))
    draw = ImageDraw.Draw(img)
    draw.rectangle([120, 70, 200, 270], fill=(25, 95, 210), outline=(10, 40, 120), width=4)
    draw.rectangle([135, 40, 185, 72], fill=(180, 190, 200), outline=(90, 95, 105), width=3)
    draw.ellipse([142, 140, 178, 176], fill=(255, 220, 50))
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=85)
    return buf.getvalue()


def run_e2e():
    users_res = supabase.table("users").select("id, auth_user_id, name, email, role").execute()
    users = users_res.data or []
    students = [u for u in users if u["role"] == "student" and u.get("auth_user_id")]
    admins = [u for u in users if u["role"] == "admin" and u.get("auth_user_id")]
    assert len(students) >= 2, f"Need at least 2 student users, found {len(students)}"
    assert len(admins) >= 1, "Need at least 1 admin user"

    student_a = students[0]
    student_b = students[1]
    admin_user = admins[0]
    active_user = {"user": student_a}

    app.dependency_overrides[get_current_user] = lambda: active_user["user"]
    client = TestClient(app)

    created_complaint_id = None
    created_complaint_storage = None
    created_lf_items = []
    created_lf_chats = []
    created_lf_storage = []

    try:
        # =====================================================================
        # WORKFLOW 1: CAMPUS COMPLAINTS
        # =====================================================================
        print("\n--- WORKFLOW 1: CAMPUS COMPLAINT ---")
        assert client.get("/departments").status_code == 200
        leak_path = BACKEND_DIR / "test-image" / "leak.jpg"
        assert leak_path.exists(), f"Missing sample image at {leak_path}"

        active_user["user"] = student_a
        with open(leak_path, "rb") as f:
            analyze_resp = client.post(
                "/complaints/analyze",
                files={"file": ("leak.jpg", f, "image/jpeg")},
                data={"latitude": "32.7266", "longitude": "74.8570"},
            )
        assert analyze_resp.status_code == 200, f"Analyze failed: {analyze_resp.text}"
        analyze_data = analyze_resp.json()
        print("1.1 AI Complaint Analysis OK:", analyze_data["ai_analysis"].get("issue"), "->", analyze_data["ai_analysis"].get("category"))
        if "/complaint-images/" in analyze_data.get("image_url", ""):
            created_complaint_storage = analyze_data["image_url"].split("/complaint-images/", 1)[1].split("?")[0]

        submit_resp = client.post(
            "/complaints/",
            json={
                "department_id": analyze_data["department_id"],
                "image_url": analyze_data["image_url"],
                "issue_type": analyze_data["ai_analysis"]["issue"],
                "description": analyze_data["ai_analysis"]["description"],
                "severity": analyze_data["ai_analysis"]["severity"],
                "ai_analysis": analyze_data["ai_analysis"],
                "latitude": 32.7266,
                "longitude": 74.8570,
            },
        )
        assert submit_resp.status_code == 200, f"Complaint submit failed: {submit_resp.text}"
        created_complaint_id = submit_resp.json()["complaint"]["id"]
        print("1.2 Complaint Submitted OK:", created_complaint_id)

        active_user["user"] = admin_user
        assert client.get("/admin/complaints").status_code == 200
        upd_resp = client.patch(
            f"/admin/complaints/{created_complaint_id}/status",
            json={"status": "resolved", "comment": "E2E verified plumber repair completed."},
        )
        assert upd_resp.status_code == 200, f"Admin status update failed: {upd_resp.text}"
        assert upd_resp.json()["complaint"]["status"] == "resolved"
        print("1.3 Admin Status Update OK -> resolved")

        active_user["user"] = student_a
        view_resp = client.get(f"/complaints/{created_complaint_id}")
        assert view_resp.status_code == 200 and view_resp.json()["status"] == "resolved"
        hist_resp = client.get(f"/complaints/{created_complaint_id}/history")
        assert hist_resp.status_code == 200 and len(hist_resp.json()["history"]) >= 1
        user_list_resp = client.get(f"/users/{student_a['id']}/complaints")
        assert user_list_resp.status_code == 200
        print("1.4 Student Status, History & User Complaints Verified OK")

        # =====================================================================
        # WORKFLOW 2: AI LOST & FOUND
        # =====================================================================
        print("\n--- WORKFLOW 2: AI LOST & FOUND ---")
        assert client.get("/lost-found/categories").status_code == 200
        bottle_bytes = _make_sample_bottle_image()

        # Test direct analyze-image endpoint
        active_user["user"] = student_a
        img_analyze = client.post(
            "/lost-found/analyze-image",
            files={"file": ("bottle_direct.jpg", io.BytesIO(bottle_bytes), "image/jpeg")},
            data={"hint_type": "found"},
        )
        assert img_analyze.status_code == 200, f"analyze-image failed: {img_analyze.text}"
        created_lf_storage.append(img_analyze.json()["image_path"])
        print("2.0 Direct Image Analysis OK:", img_analyze.json()["extraction"].get("item_name"))

        # Student A (Finder) uses AI Chatbot with image
        chat_resp_1 = client.post(
            "/lost-found/chat/message",
            data={"message": "I found this blue water bottle near Block A staircase today."},
            files={"file": ("bottle.jpg", io.BytesIO(bottle_bytes), "image/jpeg")},
        )
        assert chat_resp_1.status_code == 200, f"Found chat failed: {chat_resp_1.text}"
        c1 = chat_resp_1.json()
        created_lf_chats.append(c1["chat_id"])
        if c1["extracted_data"].get("image_path"):
            created_lf_storage.append(c1["extracted_data"]["image_path"])
        assert c1["intent"] == "found", f"Expected intent 'found', got {c1['intent']}"
        assert c1["user_message"]["image_url"] is not None
        print("2.1 Found Chatbot Turn 1 OK:", c1["extracted_data"].get("item_name"), "| asked:", c1["extracted_data"].get("last_asked_fields"))

        # Student A says "nil" to follow-up question and gives contact number on next turn
        chat_resp_nil = client.post(
            "/lost-found/chat/message",
            data={"chat_id": c1["chat_id"], "message": "nil"},
        )
        assert chat_resp_nil.status_code == 200, f"Nil chat turn failed: {chat_resp_nil.text}"
        c1_nil = chat_resp_nil.json()
        prev_asked = c1["extracted_data"].get("last_asked_fields") or []
        for f_asked in prev_asked:
            if f_asked != "image":
                assert c1_nil["extracted_data"].get(f_asked), f"Expected {f_asked} to be filled on 'nil'"
                assert f_asked not in c1_nil["missing_fields"], f"Bot must not re-ask {f_asked} after nil"
        print("2.2 Chatbot 'nil' Handling OK (never re-asked):", prev_asked)

        # Verify chat history APIs
        assert client.get("/lost-found/chats").status_code == 200
        assert client.get(f"/lost-found/chats/{c1['chat_id']}").status_code == 200

        # Submit Found Item with contact number
        found_submit = client.post(
            "/lost-found/items",
            json={
                "item_type": "found",
                "item_name": "Blue Insulated Water Bottle",
                "category": "Bottles & Accessories",
                "color": "Blue",
                "brand": "Milton",
                "location": "Block A Staircase",
                "distinctive_features": "Silver cap with yellow circular sticker",
                "contact_number": "+919876543210",
                "description": "Blue insulated water bottle with silver cap and yellow sticker near Block A staircase",
                "image_path": c1["extracted_data"].get("image_path"),
                "chat_id": c1["chat_id"],
            },
        )
        assert found_submit.status_code == 200, f"Found item submit failed: {found_submit.text}"
        found_item = found_submit.json()["item"]
        created_lf_items.append(found_item["id"])
        assert found_item["image_url"] is not None
        assert found_item["contact_number"] == "+919876543210"
        print("2.3 Found Item Created & Embedded OK:", found_item["id"])

        # Student B browses found items: verify contact number is hidden before claiming
        active_user["user"] = student_b
        browse_resp = client.get("/lost-found/items/found")
        assert browse_resp.status_code == 200
        browsed = next((i for i in browse_resp.json()["items"] if i["id"] == found_item["id"]), None)
        assert browsed is not None and browsed.get("contact_number") is None, "Contact must stay hidden before claim"

        # Student B reports Lost item -> nomic-embed-text >= 75% match
        chat_resp_2 = client.post(
            "/lost-found/chat/message",
            data={"message": "I lost my blue Milton water bottle with a yellow sticker near Block A. My number is 9111222333."},
        )
        assert chat_resp_2.status_code == 200, f"Lost chat failed: {chat_resp_2.text}"
        c2 = chat_resp_2.json()
        created_lf_chats.append(c2["chat_id"])
        assert c2["intent"] == "lost"
        assert c2["extracted_data"].get("contact_number")
        print("2.4 Lost Chatbot Turn + Contact Extraction OK:", c2["extracted_data"].get("contact_number"))

        lost_submit = client.post(
            "/lost-found/items",
            json={
                "item_type": "lost",
                "item_name": "Blue Insulated Water Bottle",
                "category": "Bottles & Accessories",
                "color": "Blue",
                "brand": "Milton",
                "location": "Block A Staircase",
                "distinctive_features": "Silver cap with yellow circular sticker",
                "contact_number": "+919111222333",
                "description": "Blue insulated water bottle with silver cap and yellow sticker lost near Block A staircase",
                "chat_id": c2["chat_id"],
            },
        )
        assert lost_submit.status_code == 200, f"Lost item submit failed: {lost_submit.text}"
        lost_data = lost_submit.json()
        lost_item = lost_data["item"]
        created_lf_items.append(lost_item["id"])
        matches = lost_data["potential_matches"]
        assert len(matches) >= 1, "Expected AI to find at least 1 potential match"
        assert matches[0]["is_confirmed"] is False
        assert matches[0]["found_item"]["id"] == found_item["id"]
        assert matches[0]["match_percentage"] >= 75, f"Expected >=75% match, got {matches[0]['match_percentage']}%"
        assert matches[0]["is_high_match"] is True
        print("2.5 AI >=75% Match Found OK:", f"{matches[0]['match_percentage']}%", "|", matches[0]["match_reason"])

        # Verify BOTH Student A (finder) and Student B (lost owner) receive notification for >=75% match!
        active_user["user"] = student_b
        b_matches = client.get("/lost-found/matches").json()
        assert any(n["found_item_id"] == found_item["id"] and n["is_high_match"] for n in b_matches["notifications"])
        active_user["user"] = student_a
        a_matches = client.get("/lost-found/matches").json()
        assert any(n["found_item_id"] == found_item["id"] and n["notification_role"] == "found_reporter" and n["is_high_match"] for n in a_matches["notifications"])
        print("2.6 Both Lost Owner & Found Reporter Received >=75% Match Notification OK")

        # Student B initiates ownership claim with contact number
        active_user["user"] = student_b
        claim_resp = client.post(
            f"/lost-found/items/{found_item['id']}/claims",
            json={
                "claim_description": "It is my blue Milton water bottle with a silver cap and yellow circular sticker.",
                "contact_number": "+919111222333",
                "match_id": matches[0]["id"],
            },
        )
        assert claim_resp.status_code == 200, f"Claim failed: {claim_resp.text}"
        claim_id = claim_resp.json()["claim"]["id"]
        assert claim_resp.json()["claim"]["owner_contact"] == "+919876543210"

        # Verify mutual contact visibility:
        # Student B sees Finder's contact (+919876543210)
        b_detail = client.get(f"/lost-found/items/{found_item['id']}").json()
        assert b_detail["item"]["contact_number"] == "+919876543210"
        b_matches_after = client.get("/lost-found/matches").json()
        assert b_matches_after["my_claims"][0]["owner_contact"] == "+919876543210"

        # Student A sees Claimant's contact (+919111222333)
        active_user["user"] = student_a
        a_detail = client.get(f"/lost-found/items/{found_item['id']}").json()
        assert a_detail["claims"][0]["claimant_contact"] == "+919111222333"
        a_matches_after = client.get("/lost-found/matches").json()
        assert a_matches_after["incoming_claims"][0]["claimant_contact"] == "+919111222333"
        print("2.7 Mutual Contact Sharing Upon Ownership Claim Verified OK")

        # Test mine & re-match APIs
        assert client.get("/lost-found/items/mine").status_code == 200
        active_user["user"] = student_b
        assert client.post(f"/lost-found/items/{lost_item['id']}/match").status_code == 200

        # Admin summary, items, claims & verification
        active_user["user"] = admin_user
        assert client.get("/admin/lost-found/summary").status_code == 200
        assert client.get("/admin/lost-found/items").status_code == 200
        assert client.get("/admin/lost-found/claims").status_code == 200

        verify_resp = client.patch(
            f"/admin/lost-found/claims/{claim_id}/verify",
            json={"decision": "approve", "note": "Verified sticker detail."},
        )
        assert verify_resp.status_code == 200, f"Admin verify failed: {verify_resp.text}"
        assert verify_resp.json()["claim"]["status"] == "approved"

        found_after = client.get(f"/lost-found/items/{found_item['id']}").json()["item"]
        lost_after = client.get(f"/lost-found/items/{lost_item['id']}").json()["item"]
        assert found_after["status"] == "resolved" and found_after["display_status"] == "returned"
        assert lost_after["status"] == "resolved" and lost_after["display_status"] == "recovered"
        print("2.8 Admin Claim Verification & Resolution OK -> returned & recovered")

        print("\nALL E2E WORKFLOWS & APIs PASSED SUCCESSFULLY!")

    finally:
        app.dependency_overrides.clear()
        print("\nCleaning up test records...")
        if created_complaint_id:
            supabase.table("complaint_updates").delete().eq("complaint_id", created_complaint_id).execute()
            supabase.table("complaints").delete().eq("id", created_complaint_id).execute()
        if created_complaint_storage:
            try:
                supabase.storage.from_("complaint-images").remove([created_complaint_storage])
            except Exception:
                pass
        for iid in created_lf_items:
            supabase.table("lost_found_claims").delete().eq("item_id", iid).execute()
            supabase.table("lost_found_matches").delete().eq("lost_item_id", iid).execute()
            supabase.table("lost_found_matches").delete().eq("found_item_id", iid).execute()
            supabase.table("lost_found_items").delete().eq("id", iid).execute()
        for cid in created_lf_chats:
            supabase.table("lost_found_messages").delete().eq("chat_id", cid).execute()
            supabase.table("lost_found_chats").delete().eq("id", cid).execute()
        for sp in created_lf_storage:
            p = extract_storage_path(sp)
            if p:
                try:
                    supabase.storage.from_(LOST_FOUND_BUCKET).remove([p])
                except Exception:
                    pass
        print("Cleanup complete.")


if __name__ == "__main__":
    run_e2e()
