import json
import uuid
import threading
from datetime import datetime, timezone, timedelta
from typing import List, Optional, Any
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload, selectinload
from app.core.database import get_db, get_next_ticket_id
from app.core.security import get_current_customer, require_customer_for_betting
from app.models.user import User, UserRole
from app.models.game_result import GameResult
from app.models.ticket import Ticket, BetItem, DeletedTicket
from app.models.issue import IssueTicket
from app.models.limit_rule import AgencyNumberLimit, BlockedNumberRule, GlobalLimitRule, MaintenanceSetting
from app.schemas.user import UserAccountResponse
from app.schemas.ticket import TicketCreateSchema, PlacedTicketResponse, BetItemSchema
from app.schemas.issue import IssueCreateSchema, IssueResponseSchema
from app.core.game_rules import evaluate_ticket_items, get_flat_compliments
from app.core.game_timing import (
    get_ist_now,
    get_business_date,
    get_ist_day_utc_bounds,
    is_game_slot_open,
    normalize_slot_name,
    get_all_game_slot_statuses,
)
from app.core.ws_manager import ws_manager


router = APIRouter(prefix="/api/customer", tags=["Customer Domain"])

def format_ticket(ticket: Ticket) -> dict:
    from app.core.game_timing import IST_TZ
    cust_name = getattr(ticket, "customer_name", "") or ""
    if cust_name.lower() == "customer":
        cust_name = ""
    user_obj = getattr(ticket, "user", None)
    agency_name = (user_obj.name or user_obj.username) if user_obj else ""
    user_name = agency_name

    if ticket.placed_at:
        dt = ticket.placed_at
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        ist_str = dt.astimezone(IST_TZ).strftime("%Y-%m-%d %H:%M:%S")
    else:
        ist_str = ""

    return {
        "id": ticket.id,
        "ticketId": ticket.id,
        "userId": ticket.user_id,
        "userName": user_name,
        "agencyName": agency_name,
        "customerName": cust_name,
        "gameSlot": ticket.game_slot,
        "items": [
            {
                "id": item.id,
                "number": item.number,
                "count": item.count,
                "type": item.type,
                "unitPrice": item.unit_price,
                "totalAmount": item.total_amount,
            }
            for item in ticket.items
        ],
        "totalAmount": ticket.total_amount,
        "placedAt": ist_str,
        "status": ticket.status,
        "winAmount": ticket.win_amount,
        "createdAt": ist_str,
    }

def format_deleted_ticket(d_ticket: DeletedTicket) -> dict:
    from app.core.game_timing import IST_TZ
    cust_name = getattr(d_ticket, "customer_name", "") or ""
    if cust_name.lower() == "customer":
        cust_name = ""
    user_obj = getattr(d_ticket, "user", None)
    agency_name = (user_obj.name or user_obj.username) if user_obj else ""
    user_name = agency_name

    if d_ticket.placed_at:
        dt = d_ticket.placed_at
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        placed_ist = dt.astimezone(IST_TZ).strftime("%Y-%m-%d %H:%M:%S")
    else:
        placed_ist = ""

    if d_ticket.deleted_at:
        dt_del = d_ticket.deleted_at
        if dt_del.tzinfo is None:
            dt_del = dt_del.replace(tzinfo=timezone.utc)
        deleted_ist = dt_del.astimezone(IST_TZ).strftime("%Y-%m-%d %H:%M:%S")
    else:
        deleted_ist = ""

    try:
        items = json.loads(d_ticket.items_json) if d_ticket.items_json else []
    except Exception:
        items = []

    return {
        "id": d_ticket.id,
        "ticketId": d_ticket.id,
        "userId": d_ticket.user_id,
        "userName": user_name,
        "agencyName": agency_name,
        "customerName": cust_name,
        "gameSlot": d_ticket.game_slot,
        "items": items,
        "totalAmount": d_ticket.total_amount,
        "placedAt": placed_ist,
        "deletedAt": deleted_ist,
        "deletedBy": d_ticket.deleted_by,
        "businessDate": d_ticket.business_date,
        "status": "DELETED",
    }

def to_utc_iso(val: Any) -> Optional[str]:
    """
    Converts a datetime (timezone-naive or timezone-aware) to an ISO 8601 string
    with an explicit UTC offset (+00:00).
    - If val is None or empty: returns None.
    - If val is timezone-naive: explicitly treats it as UTC.
    - If val is timezone-aware: converts to UTC.
    """
    if val is None:
        return None
    if isinstance(val, str):
        s = val.strip()
        if not s:
            return None
        try:
            val = datetime.fromisoformat(s)
        except Exception:
            return s

    if hasattr(val, "tzinfo"):
        if val.tzinfo is None:
            val = val.replace(tzinfo=timezone.utc)
        else:
            val = val.astimezone(timezone.utc)
        return val.isoformat()

    return str(val) if val else None

def format_result(res: GameResult) -> dict:
    compliments = []
    if res.compliments_json:
        try:
            compliments = json.loads(res.compliments_json)
        except Exception:
            compliments = []
    return {
        "id": res.id,
        "date": safe_format_dt(res.date, "%Y-%m-%d"),
        "gameSlot": res.game_slot,
        "prize1": res.prize1 or "",
        "prize2": res.prize2 or "",
        "prize3": res.prize3 or "",
        "prize4": res.prize4 or "",
        "prize5": res.prize5 or "",
        "prize6": res.prize6 or "",
        "compliments": compliments,
        "publishedAt": to_utc_iso(res.published_at) or "",
        "publishedAt1st": to_utc_iso(res.published_at_1st),
        "publishedAtOther": to_utc_iso(res.published_at_other),
    }

def safe_format_dt(val, fmt="%Y-%m-%d") -> str:
    if not val:
        return ""
    if isinstance(val, str):
        return val[:10] if fmt == "%Y-%m-%d" else val
    if hasattr(val, "strftime"):
        try:
            return val.strftime(fmt)
        except Exception:
            return str(val)
    return str(val)

def check_user_active(user: Optional[User]) -> User:
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if hasattr(user, "is_active") and user.is_active is False:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is deactivated. Please contact administrator."
        )
    return user

def format_user_account(user: User) -> dict:
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "username": user.username,
        "role": user.role.value if hasattr(user.role, 'value') else str(user.role),
        "isActive": user.is_active if hasattr(user, 'is_active') and user.is_active is not None else True,
        "createdAt": safe_format_dt(user.created_at, "%Y-%m-%d"),
    }

@router.get("/profile")
def get_customer_profile(current_user: User = Depends(get_current_customer)):
    return format_user_account(current_user)

@router.get("/game-status")
def get_game_status():
    """Returns authoritative IST game timing, business date, and slot open/locked statuses."""
    return get_all_game_slot_statuses()

@router.get("/results/today")
def get_today_results(date: Optional[str] = None, db: Session = Depends(get_db)):
    today_str = date.strip() if date and date.strip() else get_business_date()
    results = db.query(GameResult).filter(GameResult.date == today_str).order_by(GameResult.published_at.asc()).all()
    out = {}
    for r in results:
        norm_slot = normalize_slot_name(r.game_slot)
        formatted = format_result(r)
        out[r.game_slot] = formatted
        out[norm_slot] = formatted
        out[f"{r.date}_{r.game_slot}"] = formatted
        out[f"{r.date}_{norm_slot}"] = formatted
    return out

@router.get("/results/by-date")
def get_results_by_date(date: Optional[str] = None, db: Session = Depends(get_db)):
    target_date = date.strip() if date and date.strip() else get_business_date()
    results = db.query(GameResult).filter(GameResult.date == target_date).order_by(GameResult.published_at.asc()).all()
    out = {}
    for r in results:
        norm_slot = normalize_slot_name(r.game_slot)
        formatted = format_result(r)
        out[r.game_slot] = formatted
        out[norm_slot] = formatted
        out[f"{r.date}_{r.game_slot}"] = formatted
        out[f"{r.date}_{norm_slot}"] = formatted
    return out

@router.get("/results/all")
def get_all_results(db: Session = Depends(get_db)):
    results = db.query(GameResult).order_by(GameResult.published_at.desc()).all()
    out = {}
    for r in results:
        norm_slot = normalize_slot_name(r.game_slot)
        key = f"{r.date}_{r.game_slot}"
        norm_key = f"{r.date}_{norm_slot}"
        formatted = format_result(r)
        if key not in out:
            out[key] = formatted
        if norm_key not in out:
            out[norm_key] = formatted
        if r.game_slot not in out:
            out[r.game_slot] = formatted
        if norm_slot not in out:
            out[norm_slot] = formatted
    return out

@router.get("/results/previous")
def get_previous_results(db: Session = Depends(get_db)):
    today_str = get_business_date()
    results = db.query(GameResult).filter(GameResult.date != today_str).all()
    return [format_result(r) for r in results]

_ticket_placement_lock = threading.Lock()

@router.post("/tickets")
def place_ticket(req: TicketCreateSchema, current_user: User = Depends(require_customer_for_betting), db: Session = Depends(get_db)):
    if not req.items or len(req.items) == 0:
        raise HTTPException(status_code=400, detail="Your bet slip is empty!")

    for item in req.items:
        t_clean = (item.type or "").strip().lower()
        n_clean = (item.number or "").strip().upper()
        if t_clean == "position" or n_clean.startswith(("A:", "B:", "C:")):
            raise HTTPException(status_code=400, detail="1DIGIT Not Allowed!")

    with _ticket_placement_lock:
        # ── 1. AUTHORITATIVE BILLING CUTOFF VALIDATION ──
        now_ist = get_ist_now()
        business_date = get_business_date(now_ist)
        if not is_game_slot_open(req.gameSlot, now_ist):
            norm_slot = normalize_slot_name(req.gameSlot)
            raise HTTPException(
                status_code=400,
                detail=f"{norm_slot} Time Out. Billing is closed for this game."
            )

        # ── SERVER-SIDE FINANCIAL VALIDATION ──
        for item in req.items:
            item.totalAmount = float(item.unitPrice) * float(item.count)
        server_total = sum(item.totalAmount for item in req.items)
        req.totalAmount = server_total

        user = current_user

        # ── 1b. CLIENT IDEMPOTENCY KEY GUARD ──
        idem_key = (req.idempotencyKey or "").strip() or None
        if idem_key:
            existing_idem = db.query(Ticket).options(joinedload(Ticket.items)).filter(
                Ticket.idempotency_key == idem_key,
                Ticket.user_id == user.id,
            ).first()
            if existing_idem:
                return format_ticket(existing_idem)

        # ── DUPLICATE / RETRY IDEMPOTENCY GUARD (3-Second Window for legacy requests without idempotencyKey) ──
        if not idem_key:
            c_req_clean = (req.customerName or "").strip().lower()
            if c_req_clean == "customer":
                c_req_clean = ""

            recent_same_ticket = db.query(Ticket).options(joinedload(Ticket.items)).filter(
                Ticket.user_id == user.id,
                Ticket.game_slot == req.gameSlot,
                Ticket.total_amount == req.totalAmount,
                Ticket.placed_at >= (now_ist.astimezone(timezone.utc) - timedelta(seconds=3))
            ).first()
            if recent_same_ticket and len(recent_same_ticket.items) == len(req.items):
                rec_cust_clean = (recent_same_ticket.customer_name or "").strip().lower()
                if rec_cust_clean == "customer":
                    rec_cust_clean = ""
                if rec_cust_clean == c_req_clean:
                    req_nums = sorted([f"{i.number}:{i.count}:{i.type}" for i in req.items])
                    rec_nums = sorted([f"{i.number}:{i.count}:{i.type}" for i in recent_same_ticket.items])
                    if req_nums == rec_nums:
                        return format_ticket(recent_same_ticket)


        # ── 1c. AUTHORITATIVE BLOCK & COMBINED LIMIT ENFORCEMENT ──
        # Rules:
        # - DIRECT + BOX counts are combined per number for all limit checks.
        # - agency_id == "ALL" limits cap the COMBINED total across ALL agencies.
        # - Specific-agency limits cap that agency's OWN combined total.
        # - GlobalLimitRule (when enabled) caps the COMBINED total across ALL agencies.
        # - Every matching rule is enforced simultaneously (no .find() short-circuit).
        norm_slot_for_limits = normalize_slot_name(req.gameSlot)

        def _clean_num_val(n: str) -> str:
            raw = (n or "").strip()
            return raw.split(":", 1)[1].strip() if ":" in raw else raw

        def _limit_rule_matches(rule_num: str, raw_n: str, clean_n: str) -> bool:
            rn = (rule_num or "").strip()
            if not rn:
                return False
            if ":" in rn:
                return rn == raw_n
            return rn == clean_n or rn == raw_n

        def _add_item_counts(target_map: dict, raw_n: str, count_val: float) -> None:
            clean_n = _clean_num_val(raw_n)
            target_map[raw_n] = target_map.get(raw_n, 0.0) + count_val
            if clean_n != raw_n:
                target_map[clean_n] = target_map.get(clean_n, 0.0) + count_val

        blocked_rules = (
            db.query(BlockedNumberRule)
            .filter(
                (BlockedNumberRule.game_slot == "ALL")
                | (BlockedNumberRule.game_slot == req.gameSlot)
                | (BlockedNumberRule.game_slot == norm_slot_for_limits)
            )
            .all()
        )
        for item in req.items:
            raw_n = item.number.strip()
            clean_n = _clean_num_val(raw_n)
            for b in blocked_rules:
                if _limit_rule_matches(b.number, raw_n, clean_n):
                    raise HTTPException(
                        status_code=400,
                        detail="Number cant be played — Number Overloaded! Not in Booked.",
                    )

        agency_limits_all = (
            db.query(AgencyNumberLimit)
            .filter(
                (AgencyNumberLimit.game_slot == "ALL")
                | (AgencyNumberLimit.game_slot == req.gameSlot)
                | (AgencyNumberLimit.game_slot == norm_slot_for_limits)
            )
            .all()
        )
        user_id_str = str(user.id)
        user_names_lower = {
            (user.name or "").strip().lower(),
            (user.username or "").strip().lower(),
        } - {""}

        all_agency_limits = [
            lim for lim in agency_limits_all if str(lim.agency_id).strip().upper() == "ALL"
        ]
        own_agency_limits = [
            lim for lim in agency_limits_all
            if str(lim.agency_id).strip().upper() != "ALL"
            and (
                str(lim.agency_id) == user_id_str
                or (lim.agency_name or "").strip().lower() in user_names_lower
            )
        ]

        global_limit_rule = db.query(GlobalLimitRule).first()
        global_limit_applies = bool(
            global_limit_rule
            and global_limit_rule.is_enabled
            and (
                global_limit_rule.game_slot == "ALL"
                or global_limit_rule.game_slot == req.gameSlot
                or global_limit_rule.game_slot == norm_slot_for_limits
            )
        )

        need_global_counts = bool(all_agency_limits or global_limit_applies)
        need_own_counts = bool(own_agency_limits)

        if need_global_counts or need_own_counts:
            start_utc, end_utc = get_ist_day_utc_bounds(business_date)
            slot_tickets_query = (
                db.query(Ticket)
                .options(selectinload(Ticket.items))
                .filter(
                    Ticket.placed_at >= start_utc,
                    Ticket.placed_at < end_utc,
                    (Ticket.game_slot == req.gameSlot) | (Ticket.game_slot == norm_slot_for_limits),
                )
            )
            # Only fetch all agencies when an ALL-agency or global limit is active
            if not need_global_counts:
                slot_tickets_query = slot_tickets_query.filter(Ticket.user_id == user.id)

            existing_day_tickets = slot_tickets_query.all()
            own_counts_map: dict = {}
            global_counts_map: dict = {}
            for dt_tkt in existing_day_tickets:
                is_own = str(dt_tkt.user_id) == user_id_str
                for it in (dt_tkt.items or []):
                    it_raw = (it.number or "").strip()
                    if not it_raw:
                        continue
                    c = float(it.count or 1.0)
                    if need_global_counts:
                        _add_item_counts(global_counts_map, it_raw, c)
                    if is_own and need_own_counts:
                        _add_item_counts(own_counts_map, it_raw, c)

            pending_counts_map: dict = {}
            for item in req.items:
                raw_n = item.number.strip()
                clean_n = _clean_num_val(raw_n)
                req_cnt = float(item.count)
                _add_item_counts(pending_counts_map, raw_n, req_cnt)

                for lim in own_agency_limits:
                    if _limit_rule_matches(lim.number, raw_n, clean_n):
                        lookup_key = (lim.number or "").strip()
                        own_total = own_counts_map.get(lookup_key, 0.0) + pending_counts_map.get(lookup_key, 0.0)
                        if own_total > float(lim.max_count):
                            raise HTTPException(
                                status_code=400,
                                detail="Number Overloaded! Not in Booked.",
                            )

                for lim in all_agency_limits:
                    if _limit_rule_matches(lim.number, raw_n, clean_n):
                        lookup_key = (lim.number or "").strip()
                        all_total = global_counts_map.get(lookup_key, 0.0) + pending_counts_map.get(lookup_key, 0.0)
                        if all_total > float(lim.max_count):
                            raise HTTPException(
                                status_code=400,
                                detail="Number Overloaded! Not in Booked.",
                            )

                if global_limit_applies:
                    global_key = clean_n if clean_n else raw_n
                    global_total = global_counts_map.get(global_key, 0.0) + pending_counts_map.get(global_key, 0.0)
                    if global_total > float(global_limit_rule.default_max_count):
                        raise HTTPException(
                            status_code=400,
                            detail="Number Overloaded! Not in Booked.",
                        )

        # Authoritative calculation of financial values

        calculated_items = []
        calculated_total_amount = 0.0
        for item in req.items:
            num_str = item.number.strip()
            cnt = float(item.count)
            if cnt <= 0:
                raise HTTPException(status_code=400, detail="Count must be greater than 0")
            
            # 1-digit mode (e.g. A:1, B:5): ₹12 per count; 2-digit / 3-digit: ₹10 per count
            if (":" in num_str and len(num_str.split(":")[1].strip()) == 1) or item.type.upper() == "POSITION":
                unit_price = 12.0
            else:
                unit_price = 10.0

            item_total = cnt * unit_price
            calculated_total_amount += item_total
            calculated_items.append({
                "number": num_str,
                "count": cnt,
                "type": item.type,
                "unit_price": unit_price,
                "total_amount": item_total,
            })

        c_name = req.customerName.strip() if req.customerName and req.customerName.strip() else ""
        if c_name.lower() == "customer":
            c_name = ""

        # Check if result is already published for today
        today_str = get_business_date()
        norm_slot = normalize_slot_name(req.gameSlot)
        existing_res = db.query(GameResult).filter(
            GameResult.date == today_str,
            (GameResult.game_slot == req.gameSlot) | (GameResult.game_slot == norm_slot)
        ).first()

        status_val = "PENDING"
        win_val = 0.0

        if existing_res and existing_res.prize1:
            flat_comps = get_flat_compliments(existing_res.compliments_json)
            eval_res = evaluate_ticket_items(
                items=req.items,
                p1=existing_res.prize1 or "",
                p2=existing_res.prize2 or "",
                p3=existing_res.prize3 or "",
                p4=existing_res.prize4 or "",
                p5=existing_res.prize5 or "",
                p6=existing_res.prize6 or "",
                compliments=flat_comps,
            )
            win_val = eval_res["total_win_amount"]
            status_val = "WON" if win_val > 0 else "LOST"

        # Save ticket with concurrency retry protection
        max_retries = 3
        for attempt in range(max_retries):
            try:
                ticket_id = get_next_ticket_id(db)
                placed_at_dt = now_ist.astimezone(timezone.utc)

                new_ticket = Ticket(
                    id=ticket_id,
                    user_id=user.id,
                    customer_name=c_name,
                    game_slot=req.gameSlot,
                    total_amount=calculated_total_amount,
                    status=status_val,
                    win_amount=win_val,
                    placed_at=placed_at_dt,
                    idempotency_key=idem_key,
                )
                db.add(new_ticket)

                bet_objs = [
                    BetItem(
                        id=f"bet_{ticket_id}_{idx:05d}",
                        ticket_id=ticket_id,
                        number=item_data["number"],
                        count=item_data["count"],
                        type=item_data["type"],
                        unit_price=item_data["unit_price"],
                        total_amount=item_data["total_amount"],
                    )
                    for idx, item_data in enumerate(calculated_items)
                ]
                db.add_all(bet_objs)

                db.commit()
                db.refresh(new_ticket)
                formatted = format_ticket(new_ticket)
                ws_manager.send_to_user_and_role_sync(
                    str(current_user.id),
                    "ADMIN",
                    {
                        "type": "TICKET_CREATED",
                        "ticket": formatted,
                        "userId": str(current_user.id),
                    },
                )
                if need_global_counts:
                    ws_manager.broadcast_sync({"type": "LIMITS_UPDATED"})
                return formatted
            except Exception as exc:
                db.rollback()
                if idem_key and ("unique" in str(exc).lower() or "integrity" in str(exc).lower() or "idempotency" in str(exc).lower()):
                    existing_idem = db.query(Ticket).options(joinedload(Ticket.items)).filter(
                        Ticket.idempotency_key == idem_key,
                        Ticket.user_id == user.id,
                    ).first()
                    if existing_idem:
                        return format_ticket(existing_idem)
                if attempt < max_retries - 1 and ("unique" in str(exc).lower() or "integrity" in str(exc).lower() or "primary" in str(exc).lower()):
                    continue
                raise exc


@router.get("/tickets/by-date")
def get_user_tickets_by_date(date: Optional[str] = None, current_user: User = Depends(get_current_customer), db: Session = Depends(get_db)):
    """Return the authenticated user's tickets for the requested IST business date only.
    Uses SQL-level date boundary filtering with get_ist_day_utc_bounds() for optimal performance."""
    target_date = date.strip() if date and date.strip() else get_business_date()
    from app.core.game_timing import get_ist_day_utc_bounds
    start_utc, end_utc = get_ist_day_utc_bounds(target_date)

    tickets = (
        db.query(Ticket)
        .options(joinedload(Ticket.user), selectinload(Ticket.items))
        .filter(
            Ticket.user_id == current_user.id,
            Ticket.placed_at >= start_utc,
            Ticket.placed_at < end_utc,
        )
        .order_by(Ticket.placed_at.desc())
        .all()
    )
    return [format_ticket(t) for t in tickets]

@router.get("/tickets")
def get_user_tickets(date: Optional[str] = None, current_user: User = Depends(get_current_customer), db: Session = Depends(get_db)):
    from app.core.game_timing import get_ist_day_utc_bounds, get_business_date
    query = (
        db.query(Ticket)
        .options(joinedload(Ticket.user), selectinload(Ticket.items))
        .filter(Ticket.user_id == current_user.id)
    )
    if date and date.strip() and date.strip().lower() != "all":
        start_utc, end_utc = get_ist_day_utc_bounds(date.strip())
        query = query.filter(Ticket.placed_at >= start_utc, Ticket.placed_at < end_utc)
    elif not date:
        start_utc, end_utc = get_ist_day_utc_bounds(get_business_date())
        query = query.filter(Ticket.placed_at >= start_utc, Ticket.placed_at < end_utc)

    tickets = query.order_by(Ticket.placed_at.desc()).limit(200).all()
    return [format_ticket(t) for t in tickets]


@router.delete("/tickets/{ticket_id}")
def delete_user_ticket(ticket_id: str, current_user: User = Depends(get_current_customer), db: Session = Depends(get_db)):
    ticket = db.query(Ticket).options(joinedload(Ticket.items)).filter(
        Ticket.id == ticket_id,
        Ticket.user_id == current_user.id
    ).first()
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    try:
        # Snapshot items before deletion
        items_data = [
            {
                "id": it.id,
                "number": it.number,
                "count": it.count,
                "type": it.type,
                "unitPrice": it.unit_price,
                "totalAmount": it.total_amount,
            }
            for it in (ticket.items or [])
        ]

        from app.core.game_timing import IST_TZ, get_business_date
        if ticket.placed_at:
            p_dt = ticket.placed_at
            if p_dt.tzinfo is None:
                p_dt = p_dt.replace(tzinfo=timezone.utc)
            b_date = p_dt.astimezone(IST_TZ).strftime("%Y-%m-%d")
        else:
            b_date = get_business_date()

        user_label = current_user.name or current_user.username or "Customer"
        deleted_record = DeletedTicket(
            id=ticket.id,
            user_id=ticket.user_id,
            customer_name=ticket.customer_name or "",
            game_slot=ticket.game_slot,
            total_amount=ticket.total_amount,
            placed_at=ticket.placed_at or datetime.now(timezone.utc),
            deleted_at=datetime.now(timezone.utc),
            deleted_by=f"CUSTOMER ({user_label})",
            items_json=json.dumps(items_data),
            business_date=b_date,
        )
        db.merge(deleted_record)

        db.delete(ticket)
        db.commit()
        ws_manager.send_to_user_and_role_sync(
            str(current_user.id),
            "ADMIN",
            {
                "type": "TICKET_DELETED",
                "ticketId": str(ticket_id),
                "userId": str(current_user.id),
                "businessDate": b_date,
            },
        )
        ws_manager.broadcast_sync({"type": "LIMITS_UPDATED"})
        return {"success": True, "message": f"Bill #{ticket_id} deleted successfully"}
    except Exception as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to delete ticket: {str(exc)}")


@router.get("/tickets/deleted")
def get_user_deleted_tickets(
    date: Optional[str] = None,
    current_user: User = Depends(get_current_customer),
    db: Session = Depends(get_db)
):
    query = (
        db.query(DeletedTicket)
        .options(joinedload(DeletedTicket.user))
        .filter(DeletedTicket.user_id == current_user.id)
    )
    if date and date.strip() and date.strip().lower() != "all":
        query = query.filter(DeletedTicket.business_date == date.strip())

    records = query.order_by(DeletedTicket.deleted_at.desc()).limit(300).all()
    return [format_deleted_ticket(r) for r in records]



@router.post("/issues")
def submit_issue(req: IssueCreateSchema, current_user: User = Depends(get_current_customer), db: Session = Depends(get_db)):
    user = current_user

    new_issue = IssueTicket(
        id=f"ISS_{uuid.uuid4().hex[:10].upper()}",
        user_id=user.id,
        user_name=user.name,
        user_email=user.email,
        category=req.category,
        description=req.description,
        attachment=req.attachment,
        status="PENDING",
    )
    db.add(new_issue)
    db.commit()
    db.refresh(new_issue)
    return {
        "id": new_issue.id,
        "userName": new_issue.user_name,
        "userEmail": new_issue.user_email,
        "category": new_issue.category,
        "description": new_issue.description,
        "attachment": new_issue.attachment,
        "date": new_issue.created_at.strftime("%Y-%m-%d %I:%M %p"),
        "status": new_issue.status,
    }

@router.get("/limits")
def get_customer_limits(
    current_user: User = Depends(get_current_customer),
    db: Session = Depends(get_db),
):
    blocked_rules = db.query(BlockedNumberRule).order_by(BlockedNumberRule.id.asc()).all()
    all_agency_limits_db = db.query(AgencyNumberLimit).order_by(AgencyNumberLimit.id.asc()).all()
    global_limit = db.query(GlobalLimitRule).first()

    # Compute anonymous combined counts per (normalized_slot, number) when any ALL-agency
    # or global limit is active (exposes only integer totals — zero agency/ticket details).
    global_number_counts: dict = {}
    has_all_agency_rules = any(
        str(l.agency_id).strip().upper() == "ALL" for l in all_agency_limits_db
    )
    has_global_rule = bool(global_limit and global_limit.is_enabled)
    if has_all_agency_rules or has_global_rule:
        all_rule_numbers_by_slot: dict = {}
        if has_all_agency_rules:
            for l in all_agency_limits_db:
                if str(l.agency_id).strip().upper() != "ALL":
                    continue
                slot_key = "ALL" if l.game_slot == "ALL" else normalize_slot_name(l.game_slot)
                all_rule_numbers_by_slot.setdefault(slot_key, set()).add((l.number or "").strip())

        today_str = get_business_date()
        start_utc, end_utc = get_ist_day_utc_bounds(today_str)
        day_tickets = (
            db.query(Ticket)
            .options(selectinload(Ticket.items))
            .filter(Ticket.placed_at >= start_utc, Ticket.placed_at < end_utc)
            .all()
        )
        for dt_tkt in day_tickets:
            ns = normalize_slot_name(dt_tkt.game_slot)
            include_all_for_slot = has_global_rule and (
                global_limit.game_slot == "ALL"
                or normalize_slot_name(global_limit.game_slot) == ns
            )
            tracked_nums = all_rule_numbers_by_slot.get("ALL", set()) | all_rule_numbers_by_slot.get(ns, set())
            if not include_all_for_slot and not tracked_nums:
                continue
            slot_map = global_number_counts.setdefault(ns, {})
            for it in (dt_tkt.items or []):
                it_raw = (it.number or "").strip()
                if not it_raw:
                    continue
                it_clean = it_raw.split(":", 1)[1].strip() if ":" in it_raw else it_raw
                c = float(it.count or 1.0)
                if include_all_for_slot or it_raw in tracked_nums:
                    slot_map[it_raw] = slot_map.get(it_raw, 0.0) + c
                if it_clean != it_raw and (include_all_for_slot or it_clean in tracked_nums):
                    slot_map[it_clean] = slot_map.get(it_clean, 0.0) + c

    # Admins see all agency limits; customers only see global ('ALL') and their own limits
    user_role = getattr(current_user.role, "value", str(current_user.role)).upper()
    agency_limits = all_agency_limits_db
    if user_role != UserRole.ADMIN.value:
        uid_str = str(current_user.id)
        u_names = {
            (current_user.name or "").strip().lower(),
            (current_user.username or "").strip().lower(),
        } - {""}
        agency_limits = [
            l for l in all_agency_limits_db
            if str(l.agency_id).strip().upper() == "ALL"
            or str(l.agency_id) == uid_str
            or (l.agency_name or "").strip().lower() in u_names
        ]

    return {
        "blockedNumbers": [
            {
                "id": b.id,
                "number": b.number,
                "gameSlot": b.game_slot,
                "reason": b.reason or "",
            }
            for b in blocked_rules
        ],
        "agencyLimits": [
            {
                "id": l.id,
                "agencyId": l.agency_id,
                "agencyName": l.agency_name,
                "number": l.number,
                "gameSlot": l.game_slot,
                "maxCount": l.max_count,
            }
            for l in agency_limits
        ],
        "globalLimit": {
            "defaultMaxCount": global_limit.default_max_count if global_limit else 100.0,
            "isEnabled": global_limit.is_enabled if global_limit else False,
            "gameSlot": global_limit.game_slot if global_limit else "ALL",
        } if global_limit else None,
        "globalNumberCounts": global_number_counts,
        "maintenance": {
            "isEnabled": False,
            "message": "",
        },
        "taken3DigitNumbers": {},
    }

@router.get("/maintenance")
def get_customer_maintenance_status(db: Session = Depends(get_db)):
    return {"isEnabled": False, "message": "Server is running normally."}

