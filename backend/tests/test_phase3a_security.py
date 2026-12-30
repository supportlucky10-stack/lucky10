import asyncio
import time
from types import SimpleNamespace
import pytest
from fastapi import HTTPException
from app.core.security import (
    create_access_token,
    check_rate_limit,
    _login_attempts,
    _RATE_LIMIT_MAX_KEYS,
)
from app.core.ws_manager import ConnectionManager


def test_deleted_admin_jwt_cannot_impersonate_existing_admin(client, test_admin_user):
    # Mint a valid-looking ADMIN JWT whose sub does not exist in DB
    ghost_token = create_access_token(data={"sub": "deleted_admin_999", "role": "ADMIN"})
    res = client.get(
        "/api/admin/users",
        headers={"Authorization": f"Bearer {ghost_token}"},
    )
    assert res.status_code == 403


def test_rate_limiter_uses_forwarded_ip_and_prunes_stale_keys():
    _login_attempts.clear()
    try:
        req_a = SimpleNamespace(
            headers={"X-Forwarded-For": "203.0.113.10, 10.0.0.1"},
            client=SimpleNamespace(host="100.64.0.1"),
        )
        req_b = SimpleNamespace(
            headers={"X-Forwarded-For": "203.0.113.20, 10.0.0.1"},
            client=SimpleNamespace(host="100.64.0.1"),
        )

        # Exhaust IP A limit (same proxy host)
        for _ in range(15):
            check_rate_limit(req_a, max_requests=15, window_seconds=60)

        with pytest.raises(HTTPException) as exc:
            check_rate_limit(req_a, max_requests=15, window_seconds=60)
        assert exc.value.status_code == 429

        # IP B behind the SAME proxy IP must NOT be locked out
        check_rate_limit(req_b, max_requests=15, window_seconds=60)

        # Stale IP entries must be pruned when dictionary exceeds max keys
        old_ts = time.time() - 120
        for i in range(_RATE_LIMIT_MAX_KEYS + 10):
            _login_attempts[f"198.51.100.{i}"] = [old_ts]

        check_rate_limit(req_b, max_requests=15, window_seconds=60)
        assert len(_login_attempts) < 10
    finally:
        _login_attempts.clear()


def test_ws_private_ticket_event_excludes_guests_and_other_customers():
    class FakeWS:
        def __init__(self, name):
            self.name = name
            self.messages = []

        async def accept(self):
            pass

        async def send_text(self, text):
            self.messages.append(text)

    mgr = ConnectionManager()
    owner_ws = FakeWS("owner")
    other_ws = FakeWS("other_customer")
    guest_ws = FakeWS("guest")
    admin_ws = FakeWS("admin")

    async def run():
        await mgr.connect(owner_ws, user_id="u_owner", role="CUSTOMER")
        await mgr.connect(other_ws, user_id="u_other", role="CUSTOMER")
        await mgr.connect(guest_ws, user_id=None, role="GUEST")
        await mgr.connect(admin_ws, user_id="u_admin", role="ADMIN")
        await mgr.send_to_user_and_role(
            "u_owner",
            "ADMIN",
            {"type": "TICKET_CREATED", "userId": "u_owner"},
        )

    asyncio.run(run())

    assert len(owner_ws.messages) == 1
    assert len(admin_ws.messages) == 1
    assert len(other_ws.messages) == 0
    assert len(guest_ws.messages) == 0


def test_admin_user_routes_require_exact_user_id(client, test_admin_user, test_customer_user, admin_token_headers):
    # Name/username fallback must return 404
    by_username = client.put(
        f"/api/admin/users/{test_customer_user.username}/status",
        json={"isActive": False},
        headers=admin_token_headers,
    )
    assert by_username.status_code == 404

    by_username_pw = client.put(
        f"/api/admin/users/{test_customer_user.username}/password",
        json={"password": "newpassword123"},
        headers=admin_token_headers,
    )
    assert by_username_pw.status_code == 404

    by_username_mode = client.put(
        f"/api/admin/users/{test_customer_user.username}/mode",
        json={"mode": "Without Commission"},
        headers=admin_token_headers,
    )
    assert by_username_mode.status_code == 404

    by_username_del = client.delete(
        f"/api/admin/users/{test_customer_user.username}",
        headers=admin_token_headers,
    )
    assert by_username_del.status_code == 404

    # Exact ID must still work cleanly
    by_id = client.put(
        f"/api/admin/users/{test_customer_user.id}/status",
        json={"isActive": False},
        headers=admin_token_headers,
    )
    assert by_id.status_code == 200
    assert by_id.json()["isActive"] is False


def test_cors_allows_configured_and_team_preview_origins_only(client):
    allowed = client.get(
        "/api/health",
        headers={"Origin": "https://www.leorafashion.store"},
    )
    assert allowed.headers.get("access-control-allow-origin") == "https://www.leorafashion.store"

    allowed_vercel = client.get(
        "/api/health",
        headers={"Origin": "https://lucky10steel.vercel.app"},
    )
    assert allowed_vercel.headers.get("access-control-allow-origin") == "https://lucky10steel.vercel.app"

    allowed_preview = client.get(
        "/api/health",
        headers={"Origin": "https://lucky10-2bxgs9yuu-supportlucky10-8952s-projects.vercel.app"},
    )
    assert (
        allowed_preview.headers.get("access-control-allow-origin")
        == "https://lucky10-2bxgs9yuu-supportlucky10-8952s-projects.vercel.app"
    )

    blocked_evil = client.get(
        "/api/health",
        headers={"Origin": "https://evil.example.com"},
    )
    assert blocked_evil.headers.get("access-control-allow-origin") is None

    blocked_other_vercel = client.get(
        "/api/health",
        headers={"Origin": "https://other-app.vercel.app"},
    )
    assert blocked_other_vercel.headers.get("access-control-allow-origin") is None
