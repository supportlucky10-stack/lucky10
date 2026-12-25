import pytest
from datetime import datetime, timezone
from sqlalchemy.exc import IntegrityError
from app.models.game_result import GameResult
from app.models.ticket import Ticket, BetItem
from app.core.game_timing import IST_TZ
from app.core.database import get_db
from app.main import app


def test_game_results_unique_date_slot_constraint(db_session):
    r1 = GameResult(
        id="res_unique_1",
        date="2026-12-26",
        game_slot="3 PM Game",
        prize1="942",
        compliments_json="[]",
    )
    db_session.add(r1)
    db_session.commit()

    r2 = GameResult(
        id="res_unique_2",
        date="2026-12-26",
        game_slot="3 PM Game",
        prize1="942",
        compliments_json="[]",
    )
    db_session.add(r2)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_publish_results_two_stage_single_row_and_date_bounded_reports(
    client, db_session, test_admin_user, test_customer_user, admin_token_headers
):
    target_date = "2026-12-26"
    other_date = "2026-12-25"

    t_today = Ticket(
        id="TKT_TODAY_1",
        user_id=test_customer_user.id,
        game_slot="3 PM Game",
        total_amount=20.0,
        status="PENDING",
        placed_at=datetime(2026, 12, 26, 8, 0, 0, tzinfo=timezone.utc),
    )
    t_today.items.append(
        BetItem(
            id="BI_TODAY_1",
            number="942",
            count=2.0,
            type="DIRECT",
            unit_price=10.0,
            total_amount=20.0,
        )
    )
    t_yesterday = Ticket(
        id="TKT_YEST_1",
        user_id=test_customer_user.id,
        game_slot="3 PM Game",
        total_amount=50.0,
        status="PENDING",
        placed_at=datetime(2026, 12, 25, 8, 0, 0, tzinfo=timezone.utc),
    )
    t_yesterday.items.append(
        BetItem(
            id="BI_YEST_1",
            number="111",
            count=5.0,
            type="DIRECT",
            unit_price=10.0,
            total_amount=50.0,
        )
    )
    db_session.add_all([t_today, t_yesterday])
    db_session.commit()

    # Stage 1: publish 1st prize
    res1 = client.post(
        "/api/admin/results",
        json={"gameSlot": "3 PM Game", "date": target_date, "prize1": "942", "targetSection": "1ST"},
        headers=admin_token_headers,
    )
    assert res1.status_code == 200
    assert res1.json()["id"].startswith("res_")
    assert len(res1.json()["id"]) == 20  # res_ + 16 hex chars

    # Stage 2: publish other prizes -> updates same single row
    res2 = client.post(
        "/api/admin/results",
        json={
            "gameSlot": "3 PM Game",
            "date": target_date,
            "prize1": "",
            "prize2": "070",
            "prize3": "498",
            "prize4": "977",
            "prize5": "221",
            "compliments": [["001", "002", "003", "004", "005"]],
            "targetSection": "OTHER",
        },
        headers=admin_token_headers,
    )
    assert res2.status_code == 200
    assert res2.json()["id"] == res1.json()["id"]
    assert res2.json()["prize1"] == "942"
    assert res2.json()["prize2"] == "070"

    rows = db_session.query(GameResult).filter(GameResult.date == target_date, GameResult.game_slot == "3 PM Game").all()
    assert len(rows) == 1

    # Confirm today's ticket settled and yesterday's stayed untouched
    db_session.refresh(t_today)
    db_session.refresh(t_yesterday)
    assert t_today.status == "WON"
    assert t_today.win_amount == 10000.0
    assert t_yesterday.status == "PENDING"

    # Reports stay strictly date-bounded
    rep_today = client.get(f"/api/admin/reports?date={target_date}&game_slot=3%20PM%20Game", headers=admin_token_headers)
    assert rep_today.status_code == 200
    assert rep_today.json()["totalBills"] == 1
    assert rep_today.json()["totalSales"] == 20.0
    assert rep_today.json()["totalWinningAmount"] == 10000.0

    rep_yest = client.get(f"/api/admin/reports?date={other_date}&game_slot=3%20PM%20Game", headers=admin_token_headers)
    assert rep_yest.status_code == 200
    assert rep_yest.json()["totalBills"] == 1
    assert rep_yest.json()["totalSales"] == 50.0


def test_health_returns_200_when_connected_and_503_when_disconnected(client):
    ok_res = client.get("/api/health")
    assert ok_res.status_code == 200
    assert ok_res.json()["database"] == "connected"

    class BrokenDB:
        def execute(self, *args, **kwargs):
            raise RuntimeError("DB down")

    prev = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = lambda: (yield BrokenDB())
    try:
        err_res = client.get("/api/health")
        assert err_res.status_code == 503
        assert err_res.json()["database"] == "disconnected"
    finally:
        if prev is not None:
            app.dependency_overrides[get_db] = prev
        else:
            app.dependency_overrides.pop(get_db, None)


def test_register_and_issue_use_uuid_ids(client, customer_token_headers):
    reg = client.post(
        "/api/auth/customer/register",
        json={"name": "UUID Test Agency", "email": "uuidtest@lucky10.com", "password": "strongpassword123"},
    )
    assert reg.status_code == 200
    assert reg.json()["user"]["id"].startswith("user_")
    assert len(reg.json()["user"]["id"]) == 17  # user_ + 12 hex chars

    iss = client.post(
        "/api/customer/issues",
        json={"category": "General", "description": "UUID check"},
        headers=customer_token_headers,
    )
    assert iss.status_code == 200
    assert iss.json()["id"].startswith("ISS_")
    assert len(iss.json()["id"]) == 14  # ISS_ + 10 hex chars
