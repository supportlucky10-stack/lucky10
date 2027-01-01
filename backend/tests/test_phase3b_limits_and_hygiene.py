from datetime import datetime, timezone
from unittest.mock import patch
from app.models.limit_rule import AgencyNumberLimit, BlockedNumberRule, GlobalLimitRule
from app.models.user import User, UserRole
from app.core.security import get_password_hash, create_access_token


def _make_customer(db_session, uid: str, name: str, username: str):
    u = User(
        id=uid,
        name=name,
        email=f"{username}@lucky10.com",
        username=username,
        password_hash=get_password_hash("pass12345"),
        role=UserRole.CUSTOMER,
        is_active=True,
        created_at=datetime.now(timezone.utc),
    )
    db_session.add(u)
    db_session.commit()
    token = create_access_token(data={"sub": u.id, "role": "CUSTOMER"})
    return u, {"Authorization": f"Bearer {token}"}


def test_place_ticket_enforces_blocked_number(client, db_session, test_customer_user, customer_token_headers):
    db_session.add(
        BlockedNumberRule(
            id="blk_p3b_1",
            number="742",
            game_slot="1 PM Game",
            reason="Blocked",
            created_at=datetime.now(timezone.utc),
        )
    )
    db_session.commit()

    payload = {
        "gameSlot": "1 PM Game",
        "totalAmount": 10.0,
        "items": [{"number": "742", "count": 1.0, "type": "DIRECT", "unitPrice": 10.0, "totalAmount": 10.0}],
    }
    res = client.post("/api/customer/tickets", json=payload, headers=customer_token_headers)
    assert res.status_code == 400
    assert "Number cant be played" in res.json()["detail"]


def test_combined_direct_plus_box_limit_and_same_bill_sum(client, db_session, test_customer_user, customer_token_headers):
    db_session.add(
        AgencyNumberLimit(
            id="lim_comb_1",
            agency_id=test_customer_user.id,
            agency_name=test_customer_user.name,
            number="555",
            game_slot="1 PM Game",
            max_count=10.0,
            created_at=datetime.now(timezone.utc),
        )
    )
    db_session.commit()

    # 6 DIRECT succeeds (6/10)
    t_dir = {
        "gameSlot": "1 PM Game",
        "totalAmount": 60.0,
        "idempotencyKey": "idem-comb-dir6",
        "items": [{"number": "555", "count": 6.0, "type": "DIRECT", "unitPrice": 10.0, "totalAmount": 60.0}],
    }
    assert client.post("/api/customer/tickets", json=t_dir, headers=customer_token_headers).status_code == 200

    # Retrying same idempotencyKey must still succeed
    assert client.post("/api/customer/tickets", json=t_dir, headers=customer_token_headers).status_code == 200

    # 5 BOX must FAIL because DIRECT(6) + BOX(5) = 11 > 10
    t_box_over = {
        "gameSlot": "1 PM Game",
        "totalAmount": 50.0,
        "idempotencyKey": "idem-comb-box5",
        "items": [{"number": "555", "count": 5.0, "type": "BOX", "unitPrice": 10.0, "totalAmount": 50.0}],
    }
    res_over = client.post("/api/customer/tickets", json=t_box_over, headers=customer_token_headers)
    assert res_over.status_code == 400
    assert "Number Overloaded" in res_over.json()["detail"]

    # 4 BOX succeeds (6 + 4 = 10/10)
    t_box_ok = {
        "gameSlot": "1 PM Game",
        "totalAmount": 40.0,
        "idempotencyKey": "idem-comb-box4",
        "items": [{"number": "555", "count": 4.0, "type": "BOX", "unitPrice": 10.0, "totalAmount": 40.0}],
    }
    assert client.post("/api/customer/tickets", json=t_box_ok, headers=customer_token_headers).status_code == 200

    # Combined DIRECT + BOX in the same bill exceeding limit must fail on another number
    db_session.add(
        AgencyNumberLimit(
            id="lim_comb_2",
            agency_id=test_customer_user.id,
            agency_name=test_customer_user.name,
            number="666",
            game_slot="1 PM Game",
            max_count=10.0,
            created_at=datetime.now(timezone.utc),
        )
    )
    db_session.commit()
    t_same_bill = {
        "gameSlot": "1 PM Game",
        "totalAmount": 110.0,
        "idempotencyKey": "idem-same-bill-over",
        "items": [
            {"number": "666", "count": 6.0, "type": "DIRECT", "unitPrice": 10.0, "totalAmount": 60.0},
            {"number": "666", "count": 5.0, "type": "BOX", "unitPrice": 10.0, "totalAmount": 50.0},
        ],
    }
    assert client.post("/api/customer/tickets", json=t_same_bill, headers=customer_token_headers).status_code == 400


def test_all_agencies_shared_pool_plus_specific_agency_limit(
    client, db_session, test_customer_user, customer_token_headers, admin_token_headers
):
    agency_b, headers_b = _make_customer(db_session, "agency_b_id", "Agency B", "agency_b")

    # ALL agencies combined cap on 742 = 10, AND Agency A own cap = 5
    db_session.add_all([
        AgencyNumberLimit(
            id="lim_all_742",
            agency_id="ALL",
            agency_name="All Agencies",
            number="742",
            game_slot="1 PM Game",
            max_count=10.0,
            created_at=datetime.now(timezone.utc),
        ),
        AgencyNumberLimit(
            id="lim_a_742",
            agency_id=test_customer_user.id,
            agency_name=test_customer_user.name,
            number="742",
            game_slot="1 PM Game",
            max_count=5.0,
            created_at=datetime.now(timezone.utc),
        ),
    ])
    db_session.commit()

    # Agency A tries 6 -> blocked by its own limit of 5
    a6 = {
        "gameSlot": "1 PM Game",
        "totalAmount": 60.0,
        "idempotencyKey": "idem-a6",
        "items": [{"number": "742", "count": 6.0, "type": "DIRECT", "unitPrice": 10.0, "totalAmount": 60.0}],
    }
    assert client.post("/api/customer/tickets", json=a6, headers=customer_token_headers).status_code == 400

    # Agency A books 3 DIRECT + 2 BOX = 5 (hits own limit 5, shared pool 5/10)
    a5 = {
        "gameSlot": "1 PM Game",
        "totalAmount": 50.0,
        "idempotencyKey": "idem-a5",
        "items": [
            {"number": "742", "count": 3.0, "type": "DIRECT", "unitPrice": 10.0, "totalAmount": 30.0},
            {"number": "742", "count": 2.0, "type": "BOX", "unitPrice": 10.0, "totalAmount": 20.0},
        ],
    }
    assert client.post("/api/customer/tickets", json=a5, headers=customer_token_headers).status_code == 200

    # Agency B has no personal limit, only shared ALL=10 (5 already taken by A -> max 5 left!)
    b6 = {
        "gameSlot": "1 PM Game",
        "totalAmount": 60.0,
        "idempotencyKey": "idem-b6",
        "items": [{"number": "742", "count": 6.0, "type": "DIRECT", "unitPrice": 10.0, "totalAmount": 60.0}],
    }
    assert client.post("/api/customer/tickets", json=b6, headers=headers_b).status_code == 400

    # Agency B books 5 BOX -> fills shared pool 10/10
    b5 = {
        "gameSlot": "1 PM Game",
        "totalAmount": 50.0,
        "idempotencyKey": "idem-b5",
        "items": [{"number": "742", "count": 5.0, "type": "BOX", "unitPrice": 10.0, "totalAmount": 50.0}],
    }
    assert client.post("/api/customer/tickets", json=b5, headers=headers_b).status_code == 200

    # Check anonymous globalNumberCounts exposes 10 without leaking Agency A's private limit to Agency B
    lim_b = client.get("/api/customer/limits", headers=headers_b).json()
    assert lim_b["globalNumberCounts"]["1 PM Game"]["742"] == 10.0
    b_limit_ids = [l["id"] for l in lim_b["agencyLimits"]]
    assert "lim_all_742" in b_limit_ids
    assert "lim_a_742" not in b_limit_ids


def test_place_ticket_enforces_global_limit_across_all_agencies(
    client, db_session, test_customer_user, customer_token_headers
):
    _, headers_b = _make_customer(db_session, "agency_glob_b", "Agency Global B", "agency_glob_b")
    db_session.add(
        GlobalLimitRule(
            id="glob_p3b",
            default_max_count=10.0,
            is_enabled=True,
            game_slot="1 PM Game",
        )
    )
    db_session.commit()

    # Agency A books 6 DIRECT, Agency B tries 5 BOX -> blocked (6+5=11>10), then 4 BOX -> OK
    assert client.post(
        "/api/customer/tickets",
        json={
            "gameSlot": "1 PM Game",
            "totalAmount": 60.0,
            "idempotencyKey": "idem-glob-a6",
            "items": [{"number": "123", "count": 6.0, "type": "DIRECT", "unitPrice": 10.0, "totalAmount": 60.0}],
        },
        headers=customer_token_headers,
    ).status_code == 200

    assert client.post(
        "/api/customer/tickets",
        json={
            "gameSlot": "1 PM Game",
            "totalAmount": 50.0,
            "idempotencyKey": "idem-glob-b5",
            "items": [{"number": "123", "count": 5.0, "type": "BOX", "unitPrice": 10.0, "totalAmount": 50.0}],
        },
        headers=headers_b,
    ).status_code == 400

    assert client.post(
        "/api/customer/tickets",
        json={
            "gameSlot": "1 PM Game",
            "totalAmount": 40.0,
            "idempotencyKey": "idem-glob-b4",
            "items": [{"number": "123", "count": 4.0, "type": "BOX", "unitPrice": 10.0, "totalAmount": 40.0}],
        },
        headers=headers_b,
    ).status_code == 200


def test_update_existing_agency_limit_broadcasts_limits_updated(client, db_session, admin_token_headers):
    db_session.add(
        AgencyNumberLimit(
            id="lim_upd_1",
            agency_id="ALL",
            agency_name="All Agencies",
            number="909",
            game_slot="1 PM Game",
            max_count=50.0,
            created_at=datetime.now(timezone.utc),
        )
    )
    db_session.commit()

    with patch("app.routers.admin.ws_manager.broadcast_sync") as mock_bcast:
        res = client.post(
            "/api/admin/limits/agency",
            json={
                "agencyId": "ALL",
                "agencyName": "All Agencies",
                "number": "909",
                "gameSlot": "1 PM Game",
                "maxCount": 10.0,
            },
            headers=admin_token_headers,
        )
        assert res.status_code == 200
        assert res.json()["maxCount"] == 10.0
        mock_bcast.assert_called_once_with({"type": "LIMITS_UPDATED"})


def test_customer_limits_requires_auth_and_scopes_to_agency(
    client, db_session, test_customer_user, test_admin_user, customer_token_headers, admin_token_headers
):
    other, _ = _make_customer(db_session, "other_agency_p3b", "Other Agency", "other_p3b")
    db_session.add_all([
        AgencyNumberLimit(
            id="lim_own",
            agency_id=test_customer_user.id,
            agency_name=test_customer_user.name,
            number="111",
            game_slot="ALL",
            max_count=20.0,
            created_at=datetime.now(timezone.utc),
        ),
        AgencyNumberLimit(
            id="lim_other",
            agency_id=other.id,
            agency_name=other.name,
            number="222",
            game_slot="ALL",
            max_count=30.0,
            created_at=datetime.now(timezone.utc),
        ),
    ])
    db_session.commit()

    # Unauthenticated rejected
    assert client.get("/api/customer/limits").status_code == 401

    # Customer sees only their own agency limit (not other agency's)
    cust_res = client.get("/api/customer/limits", headers=customer_token_headers)
    assert cust_res.status_code == 200
    cust_ids = [l["id"] for l in cust_res.json()["agencyLimits"]]
    assert "lim_own" in cust_ids
    assert "lim_other" not in cust_ids

    # Admin sees all
    admin_res = client.get("/api/customer/limits", headers=admin_token_headers)
    assert admin_res.status_code == 200
    admin_ids = [l["id"] for l in admin_res.json()["agencyLimits"]]
    assert "lim_own" in admin_ids
    assert "lim_other" in admin_ids
