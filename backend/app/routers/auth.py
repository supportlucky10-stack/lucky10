import logging
import os
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status, Request
from sqlalchemy import func
from sqlalchemy.orm import Session
from app.core.database import get_db, SessionLocal
from app.core.security import (
    get_password_hash,
    verify_password,
    verify_and_update_password,
    create_access_token,
    get_current_user_token,
    check_rate_limit,
)
from app.models.user import User, UserRole
from app.models.login_log import LoginLog
from app.schemas.auth import LoginRequest, RegisterRequest, Token
from app.schemas.user import UserAccountResponse

router = APIRouter(prefix="/api/auth", tags=["Authentication"])
logger = logging.getLogger("lucky10.auth")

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

def format_user_response(user: User) -> dict:
    return {
        "id": user.id,
        "name": user.name,
        "agencyName": user.name,
        "email": user.email,
        "username": user.username,
        "role": user.role.value if hasattr(user.role, 'value') else str(user.role),
        "mode": user.mode or "Commission (20%)",
        "isActive": user.is_active if hasattr(user, 'is_active') and user.is_active is not None else True,
        "createdAt": safe_format_dt(user.created_at, "%Y-%m-%d"),
    }

@router.post("/customer/register")
def register_customer(req: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    check_rate_limit(request)
    if not req.name.strip() or not req.email.strip() or not req.password.strip():
        raise HTTPException(status_code=400, detail="Please fill in all fields to sign up")

    email_clean = req.email.strip().lower()
    name_clean = req.name.strip()
    username_clean = email_clean.split("@")[0] if "@" in email_clean else email_clean

    normalized_agency = " ".join(name_clean.split()).lower()
    existing_agency = db.query(User).filter(
        func.lower(func.trim(User.name)) == normalized_agency
    ).first()
    if existing_agency:
        raise HTTPException(status_code=400, detail="Agency name already exists.")

    existing = db.query(User).filter(
        (User.email == email_clean) | (User.username == username_clean)
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail="An account with this email/username already exists")

    new_user = User(
        id=f"user_{int(datetime.now().timestamp() * 1000)}",
        name=name_clean,
        email=email_clean,
        username=username_clean,
        password_hash=get_password_hash(req.password.strip()),
        role=UserRole.CUSTOMER,
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)

    user_dict = format_user_response(new_user)
    access_token = create_access_token(data={"sub": new_user.id, "role": "CUSTOMER"})
    return {"access_token": access_token, "token_type": "bearer", "user": user_dict}

def _extract_client_ip(request: Request) -> str:
    try:
        fwd = request.headers.get("x-forwarded-for") or request.headers.get("X-Forwarded-For")
        if fwd:
            return fwd.split(",")[0].strip()
        real_ip = request.headers.get("x-real-ip") or request.headers.get("X-Real-IP")
        if real_ip:
            return real_ip.strip()
        if request.client and request.client.host:
            return request.client.host
    except Exception:
        pass
    return "unknown"


def _identify_brand_from_model(model: str) -> str:
    m = (model or "").strip()
    if not m or m.upper() == "K":
        return ""
    up = m.upper()
    if up.startswith(("SM-", "SAMSUNG", "GT-", "SCH-")):
        return f"Samsung ({m})"
    if up.startswith(("RMX", "REALME")):
        return f"Realme ({m})"
    if up.startswith(("CPH", "OPPO")):
        return f"Oppo / OnePlus ({m})"
    if up.startswith(("ONEPLUS", "LE2", "NE2", "KB2", "DN2", "GM1")):
        return f"OnePlus ({m})"
    if up.startswith(("V2", "V1", "VIVO", "I2")):
        return f"Vivo / iQOO ({m})"
    if any(k in up for k in ("REDMI", "POCO", "XIAOMI", "MI ")) or (len(m) >= 7 and m[:2] in ("22", "23", "24", "25") and up.endswith(("G", "I", "C"))):
        return f"Xiaomi / Redmi ({m})"
    if "PIXEL" in up:
        return f"Google {m}"
    if "MOTO" in up:
        return f"Motorola ({m})"
    if "NOTHING" in up or up.startswith(("A06", "A14")):
        return f"Nothing ({m})"
    return m


def _parse_device_info(user_agent: str, client_model: str = "") -> str:
    ua = (user_agent or "").lower()
    if not ua and not client_model:
        return "Unknown Device"

    brand_label = _identify_brand_from_model(client_model)
    if not brand_label and "android" in ua:
        # Try extracting Android model token from older/non-reduced User-Agent strings
        import re
        match = re.search(r"android[^;]*;\s*([^;)]+)\)", user_agent or "", re.IGNORECASE)
        if match:
            candidate = match.group(1).strip()
            if candidate and candidate.upper() != "K":
                brand_label = _identify_brand_from_model(candidate)

    if brand_label:
        os_name = brand_label
    elif "iphone" in ua:
        os_name = "Apple iPhone"
    elif "ipad" in ua:
        os_name = "Apple iPad"
    elif "android" in ua:
        os_name = "Android Phone"
    elif "windows" in ua:
        os_name = "Windows PC"
    elif "mac os" in ua or "macintosh" in ua:
        os_name = "Mac"
    elif "linux" in ua:
        os_name = "Linux"
    else:
        os_name = "Other Device"

    if "edg" in ua:
        browser = "Edge"
    elif "chrome" in ua and "chromium" not in ua:
        browser = "Chrome"
    elif "safari" in ua and "chrome" not in ua:
        browser = "Safari"
    elif "firefox" in ua:
        browser = "Firefox"
    else:
        browser = "Browser"

    return f"{os_name} • {browser}"


def _record_login(request: Request, username: str, role: str, status_label: str):
    log_db = None
    try:
        ua = request.headers.get("user-agent") or request.headers.get("User-Agent") or ""
        client_model = request.headers.get("x-device-model") or request.headers.get("X-Device-Model") or ""
        ip = _extract_client_ip(request)
        log_db = SessionLocal()
        entry = LoginLog(
            id=f"log_{uuid.uuid4().hex[:16]}",
            username=username or "unknown",
            role=role or "CUSTOMER",
            status=status_label,
            ip_address=ip,
            device_info=_parse_device_info(ua, client_model),
            user_agent=ua[:500],
            created_at=datetime.now(timezone.utc),
        )
        log_db.add(entry)
        log_db.commit()
    except Exception as log_err:
        logger.warning(f"[LoginLog] Failed to record login event for user={username}: {log_err}", exc_info=True)
        try:
            if log_db:
                log_db.rollback()
        except Exception:
            pass
    finally:
        try:
            if log_db:
                log_db.close()
        except Exception:
            pass


@router.post("/customer/login")
def login_customer(req: LoginRequest, request: Request, db: Session = Depends(get_db)):
    check_rate_limit(request)
    input_str = req.username.strip()
    p_input = req.password.strip()

    user = db.query(User).filter(
        (User.username.ilike(input_str)) |
        (User.name.ilike(input_str)) |
        (User.email.ilike(input_str))
    ).first()

    is_prod = os.getenv("ENVIRONMENT", "").lower() in ("production", "prod") or os.getenv("RAILWAY_ENVIRONMENT") is not None
    valid_password = False

    if user:
        is_valid, new_hash = verify_and_update_password(p_input, user.password_hash)
        if is_valid:
            valid_password = True
            if new_hash:
                user.password_hash = new_hash
                db.commit()

    if not user or not valid_password:
        _record_login(request, input_str, "CUSTOMER", "FAILED")
        raise HTTPException(status_code=401, detail="Invalid username or password")

    if hasattr(user, 'is_active') and user.is_active is False:
        _record_login(request, user.username or input_str, "CUSTOMER", "DEACTIVATED")
        raise HTTPException(status_code=403, detail="Your account is deactivated. Please contact administrator.")

    user_dict = format_user_response(user)
    _record_login(request, user.username or input_str, user_dict.get("role") or "CUSTOMER", "SUCCESS")
    access_token = create_access_token(data={"sub": user.id, "role": user.role.value if hasattr(user.role, 'value') else str(user.role)})
    return {"access_token": access_token, "token_type": "bearer", "user": user_dict}

@router.post("/admin/login")
def login_admin(req: LoginRequest, request: Request, db: Session = Depends(get_db)):
    check_rate_limit(request)
    u_input = req.username.strip().lower()
    p_input = req.password.strip()

    user = db.query(User).filter(User.role == UserRole.ADMIN).filter(
        (User.username == u_input) | (User.email == u_input)
    ).first()

    valid_password = False
    if user:
        is_valid, new_hash = verify_and_update_password(p_input, user.password_hash)
        if is_valid:
            valid_password = True
            if new_hash:
                user.password_hash = new_hash
                db.commit()

    if not user or not valid_password:
        _record_login(request, u_input, "ADMIN", "FAILED")
        raise HTTPException(status_code=401, detail="Invalid admin credentials")

    if hasattr(user, 'is_active') and user.is_active is False:
        _record_login(request, user.username or u_input, "ADMIN", "DEACTIVATED")
        raise HTTPException(status_code=403, detail="Your admin account is deactivated. Please contact administrator.")

    _record_login(request, user.username or u_input, "ADMIN", "SUCCESS")
    user_dict = format_user_response(user)
    access_token = create_access_token(data={"sub": user.id, "role": "ADMIN"})
    return {"access_token": access_token, "token_type": "bearer", "user": user_dict}

@router.get("/me")
def get_me(token_payload: dict = Depends(get_current_user_token), db: Session = Depends(get_db)):
    user_id = token_payload.get("sub")
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return format_user_response(user)
