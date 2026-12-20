"""
Comprehensive HITL Feedback System Integration, Security & Regression Tests.

Tests against the live Supabase database using the FastAPI TestClient,
and cleans up ALL created test rows in a `finally` block.
"""

from __future__ import annotations

import os
import sys
import uuid
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
os.chdir(BACKEND_DIR)
sys.path.insert(0, str(BACKEND_DIR))

from app.api.dependencies import get_current_user  # noqa: E402
from app.database.database import supabase  # noqa: E402
from app.main import app  # noqa: E402
from app.services.feedback_service import (  # noqa: E402
    build_original_prediction,
    create_analysis_token,
)


def _approx(a: float | None, b: float, tol: float = 0.2) -> bool:
    return a is not None and abs(a - b) <= tol


def run_tests():
    # Look up real test accounts from public.users
    users = (
        supabase.table("users")
        .select("id, auth_user_id, name, email, role")
        .execute()
    ).data or []
    students = [u for u in users if u["role"] == "student" and u.get("auth_user_id")]
    admins = [u for u in users if u["role"] == "admin" and u.get("auth_user_id")]
    assert len(students) >= 2, f"Need at least 2 students, found {len(students)}"
    assert len(admins) >= 1, "Need at least 1 admin"

    student_a, student_b = students[0], students[1]
    admin = admins[0]

    depts = (supabase.table("departments").select("id, name").execute()).data or []
    assert len(depts) >= 2, "Need at least 2 departments"
    dept_1, dept_2 = depts[0], depts[1]

    created_complaints: list[str] = []
    created_ai_fb: list[str] = []
    created_res_fb: list[str] = []
    created_lf_items: list[str] = []
    created_lf_matches: list[str] = []
    created_lf_fb: list[str] = []

    client = TestClient(app)

    # First check unauthenticated access returns 401 on protected endpoints
    app.dependency_overrides.clear()
    print("\n--- 1. UNAUTHENTICATED ACCESS CHECKS ---")
    for method, path in [
        ("POST", "/feedback/ai"),
        ("POST", "/feedback/resolution"),
        ("POST", "/feedback/lost-found"),
        ("GET", "/feedback/lost-found/mine"),
        ("GET", "/admin/feedback/ai"),
        ("GET", "/admin/feedback/lost-found"),
        ("GET", "/admin/feedback/resolution"),
        ("GET", "/admin/feedback/analytics"),
    ]:
        resp = client.request(method, path, json={})
        assert resp.status_code == 401, f"Expected 401 for {method} {path}, got {resp.status_code}"
    print("PASS: All 8 feedback & analytics endpoints require auth (401)")

    # Mount controllable user dependency
    active_user = {"user": student_a}
    app.dependency_overrides[get_current_user] = lambda: active_user["user"]

    try:
        # Check empty/insufficient data analytics state (assuming clean feedback tables)
        active_user["user"] = admin
        initial_analytics = client.get("/admin/feedback/analytics")
        assert initial_analytics.status_code == 200, initial_analytics.text
        ia = initial_analytics.json()
        assert ia["accuracy_basis"] == "verified_only"
        print(
            "PASS: Initial analytics OK | cls_status=",
            ia["classification_accuracy"]["status"],
            "| match_status=",
            ia["match_precision"]["status"],
        )

        # ------------------------------------------------------------------
        # 2. TAMPER-PROOF HMAC ANALYSIS TOKEN & AUTO-DIFF ON COMPLAINT SUBMIT
        # ------------------------------------------------------------------
        print("\n--- 2. HMAC TOKEN, AUTO-DIFF & SPOOFING PROTECTION ---")
        active_user["user"] = student_a
        fake_image_url = f"https://example.com/complaint-images/test-{uuid.uuid4()}.jpg"
        orig_pred = build_original_prediction(
            {
                "issue": "Broken Streetlight",
                "category": dept_1["name"],
                "severity": "low",
                "description": "Lamp near gate is flickering.",
                "confidence": 0.78,
            },
            department_id=dept_1["id"],
            department_name=dept_1["name"],
        )
        valid_token = create_analysis_token(
            user_id=str(student_a["id"]),
            image_url=fake_image_url,
            original_prediction=orig_pred,
            model_name="qwen3-vl:4b-instruct",
            inference_time_ms=4250,
        )

        # 2a. Tampered token rejected (400)
        bad_tok_resp = client.post(
            "/complaints/",
            json={
                "department_id": dept_1["id"],
                "image_url": fake_image_url,
                "issue_type": "Broken Streetlight",
                "description": "Lamp near gate is flickering.",
                "severity": "low",
                "ai_analysis": orig_pred,
                "analysis_token": valid_token[:-3] + "xyz",
            },
        )
        assert bad_tok_resp.status_code == 400, f"Expected 400 for tampered token, got {bad_tok_resp.status_code}"

        # 2b. Cross-user token replay rejected (403)
        active_user["user"] = student_b
        replay_resp = client.post(
            "/complaints/",
            json={
                "department_id": dept_1["id"],
                "image_url": fake_image_url,
                "issue_type": "Broken Streetlight",
                "description": "Lamp near gate is flickering.",
                "severity": "low",
                "ai_analysis": orig_pred,
                "analysis_token": valid_token,
            },
        )
        assert replay_resp.status_code == 403, f"Expected 403 for cross-user replay, got {replay_resp.status_code}"

        # 2c. Student A submits complaint WITH edits + spoofed feedback fields
        active_user["user"] = student_a
        submit_1 = client.post(
            "/complaints/",
            json={
                "department_id": dept_2["id"],  # edited dept!
                "image_url": fake_image_url,
                "issue_type": "Exposed Electrical Wire",  # edited issue!
                "description": "Exposed wire hanging from pole near gate.",  # edited desc!
                "severity": "high",  # edited severity!
                "ai_analysis": {"issue": "FAKE", "severity": "critical"},  # attempt spoof
                "analysis_token": valid_token,
                "ai_feedback": {
                    "feedback_rating": "incorrect",
                    "feedback_comment": "AI misidentified dept and severity.",
                    "verification_status": "verified",  # attempt spoof
                    "user_id": student_b["id"],  # attempt spoof
                    "inference_time_ms": 1,  # attempt spoof
                },
            },
        )
        assert submit_1.status_code == 200, f"Submit 1 failed: {submit_1.text}"
        s1 = submit_1.json()
        c1_id = s1["complaint"]["id"]
        created_complaints.append(c1_id)
        fb1 = s1["ai_feedback"]
        assert fb1 is not None, "Expected ai_feedback to be auto-created"
        created_ai_fb.append(fb1["id"])
        assert fb1["user_id"] == student_a["id"], "Spoofed user_id must be ignored!"
        assert fb1["verification_status"] == "pending", "Spoofed verification_status must be ignored!"
        assert fb1["inference_time_ms"] == 4250, "Spoofed inference_time_ms must be ignored!"
        assert fb1["original_prediction"]["issue"] == "Broken Streetlight", "Original prediction must come from token!"
        assert fb1["original_prediction"]["severity"] == "low"
        edited = set(fb1["student_correction"]["edited_fields"])
        assert edited == {"issue_type", "department_name", "severity", "description"}, f"Unexpected diff: {edited}"
        print("PASS: HMAC token verified, spoofing blocked, auto-diff captured:", sorted(edited))

        # 2d. Second complaint where student accepts AI prediction unchanged ("correct")
        fake_url_2 = f"https://example.com/complaint-images/test-{uuid.uuid4()}.jpg"
        orig_pred_2 = build_original_prediction(
            {
                "issue": "Water Leakage",
                "category": dept_1["name"],
                "severity": "medium",
                "description": "Pipe leaking in corridor.",
                "confidence": 0.91,
            },
            department_id=dept_1["id"],
            department_name=dept_1["name"],
        )
        token_2 = create_analysis_token(
            user_id=str(student_a["id"]),
            image_url=fake_url_2,
            original_prediction=orig_pred_2,
            model_name="qwen3-vl:4b-instruct",
            inference_time_ms=2750,
        )
        submit_2 = client.post(
            "/complaints/",
            json={
                "department_id": dept_1["id"],
                "image_url": fake_url_2,
                "issue_type": "Water Leakage",
                "description": "Pipe leaking in corridor.",
                "severity": "medium",
                "ai_analysis": orig_pred_2,
                "analysis_token": token_2,
                "ai_feedback": {"feedback_rating": "correct"},
            },
        )
        assert submit_2.status_code == 200, submit_2.text
        c2_id = submit_2.json()["complaint"]["id"]
        fb2 = submit_2.json()["ai_feedback"]
        created_complaints.append(c2_id)
        created_ai_fb.append(fb2["id"])
        assert fb2["student_correction"] is None, "Unedited complaint should have null student_correction"
        assert fb2["feedback_rating"] == "correct"
        print("PASS: Unedited AI complaint recorded cleanly with null student_correction")

        # ------------------------------------------------------------------
        # 3. AUTHORIZATION, OWNERSHIP & INPUT VALIDATION
        # ------------------------------------------------------------------
        print("\n--- 3. AUTHORIZATION, OWNERSHIP & VALIDATION ---")
        # Student B cannot submit AI feedback for Student A's complaint
        active_user["user"] = student_b
        r_own_1 = client.post(
            "/feedback/ai",
            json={"complaint_id": c1_id, "feedback_rating": "correct"},
        )
        assert r_own_1.status_code == 403, f"Expected 403, got {r_own_1.status_code}"

        # Student B cannot read Student A's AI feedback
        assert client.get(f"/feedback/ai/complaint/{c1_id}").status_code == 403

        # Student cannot verify/reject or read admin endpoints
        assert client.get("/admin/feedback/ai").status_code == 403
        assert client.get("/admin/feedback/lost-found").status_code == 403
        assert client.get("/admin/feedback/resolution").status_code == 403
        assert client.get("/admin/feedback/analytics").status_code == 403
        assert (
            client.patch(
                f"/admin/feedback/ai/{fb1['id']}/verify",
                json={"decision": "verified"},
            ).status_code
            == 403
        )

        # Invalid feedback rating rejected (422)
        active_user["user"] = student_a
        assert (
            client.post(
                "/feedback/ai",
                json={"complaint_id": c1_id, "feedback_rating": "awesome"},
            ).status_code
            == 422
        )

        # Student A can update PENDING feedback
        upd_pending = client.post(
            "/feedback/ai",
            json={
                "complaint_id": c1_id,
                "feedback_rating": "partially_correct",
                "feedback_comment": "Updated while pending.",
                "verification_status": "verified",  # spoof ignored
            },
        )
        assert upd_pending.status_code == 200, upd_pending.text
        assert upd_pending.json()["feedback"]["verification_status"] == "pending"
        assert upd_pending.json()["feedback"]["feedback_rating"] == "partially_correct"
        print("PASS: RBAC, ownership checks, input validation, and pending update verified")

        # ------------------------------------------------------------------
        # 4. RESOLUTION FEEDBACK (RESOLVED ONLY + 1-5 VALIDATION)
        # ------------------------------------------------------------------
        print("\n--- 4. RESOLUTION FEEDBACK ---")
        # Unresolved complaint blocked (400)
        unres_resp = client.post(
            "/feedback/resolution",
            json={"complaint_id": c1_id, "rating": 5, "issue_resolved": True},
        )
        assert unres_resp.status_code == 400, f"Expected 400 for unresolved, got {unres_resp.status_code}"

        # Out-of-range rating blocked (422)
        assert (
            client.post(
                "/feedback/resolution",
                json={"complaint_id": c1_id, "rating": 6, "issue_resolved": True},
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/feedback/resolution",
                json={"complaint_id": c1_id, "rating": 0, "issue_resolved": False},
            ).status_code
            == 422
        )

        # Admin resolves complaint 1
        active_user["user"] = admin
        res_upd = client.patch(
            f"/admin/complaints/{c1_id}/status",
            json={"status": "resolved", "comment": "Fixed wiring."},
        )
        assert res_upd.status_code == 200, res_upd.text

        # Student B still cannot rate Student A's resolved complaint
        active_user["user"] = student_b
        assert (
            client.post(
                "/feedback/resolution",
                json={"complaint_id": c1_id, "rating": 1, "issue_resolved": False},
            ).status_code
            == 403
        )

        # Student A submits 5-star resolution feedback
        active_user["user"] = student_a
        rf_resp = client.post(
            "/feedback/resolution",
            json={
                "complaint_id": c1_id,
                "rating": 5,
                "issue_resolved": True,
                "comment": "Fixed quickly!",
            },
        )
        assert rf_resp.status_code == 200, rf_resp.text
        created_res_fb.append(rf_resp.json()["feedback"]["id"])
        assert rf_resp.json()["feedback"]["rating"] == 5
        assert client.get(f"/feedback/resolution/complaint/{c1_id}").status_code == 200
        print("PASS: Resolution feedback gating, validation, and submission verified")

        # ------------------------------------------------------------------
        # 5. LOST & FOUND PRIVACY, ADMIN MATCH APPROVAL & MATCH FEEDBACK
        # ------------------------------------------------------------------
        print("\n--- 5. LOST & FOUND PRIVACY, ADMIN MATCH APPROVAL & FEEDBACK ---")
        lost_row = supabase.table("lost_found_items").insert({
            "user_id": student_a["auth_user_id"],
            "item_type": "lost",
            "item_name": "HITL Test Keys",
            "category": "Keys",
            "location": "Library",
            "status": "open",
        }).execute().data[0]
        found_row = supabase.table("lost_found_items").insert({
            "user_id": student_b["auth_user_id"],
            "item_type": "found",
            "item_name": "HITL Found Keys",
            "category": "Keys",
            "location": "Library",
            "status": "open",
        }).execute().data[0]
        created_lf_items.extend([lost_row["id"], found_row["id"]])

        # Student A cannot browse ALL found items or inspect Student B's unapproved found item
        active_user["user"] = student_a
        assert client.get("/lost-found/items/found").status_code == 403, "Students must NOT browse all found items!"
        assert client.get(f"/lost-found/items/{found_row['id']}").status_code == 403, "Students must NOT view others' unapproved items!"

        match_row = supabase.table("lost_found_matches").insert({
            "lost_item_id": lost_row["id"],
            "found_item_id": found_row["id"],
            "match_score": 0.82,
            "match_reason": "HITL test match",
            "status": "pending",
        }).execute().data[0]
        created_lf_matches.append(match_row["id"])

        # While pending, match MUST be hidden from Student A & Student A cannot submit feedback yet
        a_matches_pending = client.get("/lost-found/matches").json()
        assert not any(m["id"] == match_row["id"] for m in a_matches_pending["potential_matches"]), (
            "Pending match must NOT be visible to student before admin approval!"
        )
        assert not any(n["match_id"] == match_row["id"] for n in a_matches_pending["notifications"])
        assert (
            client.post(
                "/feedback/lost-found",
                json={"match_id": match_row["id"], "is_correct_match": True},
            ).status_code
            == 403
        ), "Feedback on unapproved pending match must be blocked!"
        assert (
            client.patch(
                f"/admin/lost-found/matches/{match_row['id']}/review",
                json={"decision": "approve"},
            ).status_code
            == 403
        ), "Students must NOT approve matches!"

        # Admin sees the pending AI match suggestion and approves it to send to Student A
        active_user["user"] = admin
        assert client.get("/lost-found/items/found").status_code == 200
        admin_matches = client.get("/admin/lost-found/matches?status=pending").json()["matches"]
        assert any(m["id"] == match_row["id"] for m in admin_matches)
        approve_resp = client.patch(
            f"/admin/lost-found/matches/{match_row['id']}/review",
            json={"decision": "approve", "note": "Verified keychain & location."},
        )
        assert approve_resp.status_code == 200, approve_resp.text
        assert approve_resp.json()["match"]["status"] == "confirmed"

        # Now Student A sees the approved match, receives notification, and can inspect the matched found item!
        active_user["user"] = student_a
        a_matches_approved = client.get("/lost-found/matches").json()
        assert any(m["id"] == match_row["id"] for m in a_matches_approved["potential_matches"])
        assert any(n["match_id"] == match_row["id"] for n in a_matches_approved["notifications"])
        assert client.get(f"/lost-found/items/{found_row['id']}").status_code == 200

        # Student A submits feedback attempting to spoof original_match_score & verification_status
        lf_fb_resp = client.post(
            "/feedback/lost-found",
            json={
                "match_id": match_row["id"],
                "is_correct_match": True,
                "feedback_comment": "Same keychain!",
                "original_match_score": 0.01,  # attempt spoof
                "verification_status": "verified",  # attempt spoof
            },
        )
        assert lf_fb_resp.status_code == 200, lf_fb_resp.text
        lf_fb_1 = lf_fb_resp.json()["feedback"]
        created_lf_fb.append(lf_fb_1["id"])
        assert float(lf_fb_1["original_match_score"]) == 0.82, f"Score spoof not blocked: {lf_fb_1['original_match_score']}"
        assert lf_fb_1["verification_status"] == "pending"
        assert lf_fb_1["user_id"] == student_a["id"], "Must store public.users.id FK!"

        # Found owner (Student B) can also submit feedback on the approved match
        active_user["user"] = student_b
        lf_fb_resp_2 = client.post(
            "/feedback/lost-found",
            json={
                "match_id": match_row["id"],
                "is_correct_match": False,
                "feedback_comment": "Different brand.",
            },
        )
        assert lf_fb_resp_2.status_code == 200, lf_fb_resp_2.text
        lf_fb_2 = lf_fb_resp_2.json()["feedback"]
        created_lf_fb.append(lf_fb_2["id"])

        # Student cannot verify match feedback
        assert (
            client.patch(
                f"/admin/feedback/lost-found/{lf_fb_1['id']}/verify",
                json={"decision": "verified"},
            ).status_code
            == 403
        )
        assert len(client.get("/feedback/lost-found/mine").json()["feedback"]) >= 1
        print("PASS: L&F privacy, admin match approval, DB match_score integrity, and RBAC verified")

        # ------------------------------------------------------------------
        # 6. ADMIN VERIFICATION & VERIFIED-ONLY ANALYTICS
        # ------------------------------------------------------------------
        print("\n--- 6. ADMIN VERIFICATION & VERIFIED-ONLY ANALYTICS ---")
        active_user["user"] = admin
        # Admin lists
        assert len(client.get("/admin/feedback/ai").json()["feedback"]) >= 2
        assert len(client.get("/admin/feedback/lost-found").json()["feedback"]) >= 2
        assert len(client.get("/admin/feedback/resolution").json()["feedback"]) >= 1

        # Verify fb1 WITH authoritative admin correction (differs from original on all 3 dims)
        v1 = client.patch(
            f"/admin/feedback/ai/{fb1['id']}/verify",
            json={
                "decision": "verified",
                "admin_correction": {
                    "issue_type": "Exposed Electrical Wire",
                    "department_id": dept_2["id"],
                    "severity": "high",
                    "notes": "Confirmed safety hazard.",
                },
            },
        )
        assert v1.status_code == 200, v1.text
        assert v1.json()["feedback"]["verification_status"] == "verified"
        assert v1.json()["feedback"]["verified_by"] == admin["id"]

        # Student can no longer modify verified feedback (409)
        active_user["user"] = student_a
        assert (
            client.post(
                "/feedback/ai",
                json={"complaint_id": c1_id, "feedback_rating": "correct"},
            ).status_code
            == 409
        )

        # Admin verifies fb2 (original AI was correct on all 3 dims)
        active_user["user"] = admin
        v2 = client.patch(
            f"/admin/feedback/ai/{fb2['id']}/verify",
            json={"decision": "verified"},
        )
        assert v2.status_code == 200, v2.text

        # Admin verifies lf_fb_1 (correct=True) and REJECTS lf_fb_2 (should be excluded from precision!)
        vlf1 = client.patch(
            f"/admin/feedback/lost-found/{lf_fb_1['id']}/verify",
            json={"decision": "verified"},
        )
        vlf2 = client.patch(
            f"/admin/feedback/lost-found/{lf_fb_2['id']}/verify",
            json={"decision": "rejected"},
        )
        assert vlf1.status_code == 200 and vlf2.status_code == 200

        # Check verified-only analytics!
        analytics = client.get("/admin/feedback/analytics").json()
        # Only check relative math if DB started clean; assert exact delta if pre-existing rows existed
        if ia["ai_feedback_counts"]["verified"] == 0 and ia["lost_found_feedback_counts"]["verified"] == 0:
            assert analytics["ai_feedback_counts"]["verified"] == 2
            assert _approx(analytics["classification_accuracy"]["percentage"], 50.0)
            assert _approx(analytics["department_routing_accuracy"]["percentage"], 50.0)
            assert _approx(analytics["severity_accuracy"]["percentage"], 50.0)
            assert _approx(analytics["inference_time"]["avg_ms"], 3500.0)
            assert _approx(analytics["match_precision"]["percentage"], 100.0), (
                f"Rejected match feedback must NOT affect precision! Got {analytics['match_precision']}"
            )
            assert analytics["student_satisfaction"]["avg_rating"] == 5.0
            assert analytics["student_satisfaction"]["issue_resolved_pct"] == 100.0
            print("PASS: Verified-only analytics math exact (50% AI accuracies, 3500ms avg, 100% match precision, 5.0/5 satisfaction)")
        else:
            assert analytics["ai_feedback_counts"]["verified"] == ia["ai_feedback_counts"]["verified"] + 2
            assert analytics["lost_found_feedback_counts"]["verified"] == ia["lost_found_feedback_counts"]["verified"] + 1
            print("PASS: Verified-only analytics deltas verified (rejected record excluded)")

        # ------------------------------------------------------------------
        # 7. REGRESSION CHECKS: EXISTING ENDPOINTS
        # ------------------------------------------------------------------
        print("\n--- 7. REGRESSION CHECKS ---")
        assert client.get("/").status_code == 200
        assert client.get("/departments").status_code == 200
        assert client.get("/admin/complaints").status_code == 200
        assert client.get("/admin/lost-found/summary").status_code == 200
        assert client.get("/admin/lost-found/matches").status_code == 200
        assert client.get("/lost-found/categories").status_code == 200
        active_user["user"] = student_a
        assert client.get(f"/complaints/{c1_id}").status_code == 200
        assert client.get(f"/complaints/{c1_id}/history").status_code == 200
        assert client.get(f"/users/{student_a['id']}/complaints").status_code == 200
        assert client.get("/lost-found/items/found").status_code == 403
        assert client.get("/lost-found/items/mine").status_code == 200
        assert client.get("/lost-found/matches").status_code == 200
        print("PASS: Existing Campus Complaint & Lost & Found endpoints OK")

        print("\nALL HITL FEEDBACK, SECURITY & REGRESSION TESTS PASSED!")

    finally:
        app.dependency_overrides.clear()
        print("\nCleaning up HITL test records...")
        for fid in created_lf_fb:
            supabase.table("lost_found_feedback").delete().eq("id", fid).execute()
        for mid in created_lf_matches:
            supabase.table("lost_found_matches").delete().eq("id", mid).execute()
        for iid in created_lf_items:
            supabase.table("lost_found_items").delete().eq("id", iid).execute()
        for rid in created_res_fb:
            supabase.table("resolution_feedback").delete().eq("id", rid).execute()
        for aid in created_ai_fb:
            supabase.table("ai_feedback").delete().eq("id", aid).execute()
        for cid in created_complaints:
            supabase.table("complaint_updates").delete().eq("complaint_id", cid).execute()
            supabase.table("complaints").delete().eq("id", cid).execute()
        print("Cleanup complete.")


if __name__ == "__main__":
    run_tests()
