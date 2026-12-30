import sys
import os
import logging

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi import FastAPI, Request, Depends
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.routers import auth, customer, admin

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("lucky10")

# ── App ───────────────────────────────────────────────────────────────────────
app = FastAPI(
    title=settings.PROJECT_NAME,
    description="Full-stack FastAPI backend for Lucky10",
    version="1.0.0",
)

# Global Exception Handler so any unhandled Python exception logs details silently and returns sanitized JSON
@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(f"[Lucky10 Global Error] {request.method} {request.url}: {exc}", exc_info=True)
    return JSONResponse(
        status_code=500,
        content={"detail": "An internal server error occurred."}
    )

# Configure CORS (temporarily allowing https/http origins while logging unlisted origins so live traffic stays 100% up)
_DEFAULT_PROD_ORIGINS = [
    "https://lucky10.vercel.app",
    "https://lucky10steel.vercel.app",
    "https://www.leorafashion.store",
    "https://leorafashion.store",
]
_DEFAULT_DEV_ORIGINS = [
    "http://localhost:5173",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
]
raw_origins = [
    o.strip().rstrip("/")
    for o in settings.ALLOWED_ORIGINS.split(",")
    if o.strip() and o.strip() != "*"
]
if not raw_origins:
    raw_origins = list(_DEFAULT_PROD_ORIGINS)
if settings.ENVIRONMENT.lower() not in ("production", "prod"):
    for dev_origin in _DEFAULT_DEV_ORIGINS:
        if dev_origin not in raw_origins:
            raw_origins.append(dev_origin)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://.*",
    allow_origins=raw_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

import time
import json
import asyncio
from typing import Optional
from sqlalchemy import text
from sqlalchemy.orm import Session
from app.core.database import get_db
from fastapi import WebSocket, WebSocketDisconnect, Query
from app.core.ws_manager import ws_manager
from app.core.security import decode_token

@app.on_event("startup")
async def on_startup():
    try:
        loop = asyncio.get_running_loop()
        ws_manager.set_loop(loop)
        logger.info("[WebSocket] Manager event loop registered successfully.")
    except Exception as e:
        logger.warning(f"[WebSocket] Startup event loop registration failed: {e}")

@app.websocket("/api/ws")
@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: Optional[str] = Query(None)):
    user_id = None
    role = "GUEST"
    if token:
        try:
            payload = decode_token(token)
            if payload:
                user_id = str(payload.get("sub", ""))
                role = str(payload.get("role", "CUSTOMER")).upper()
        except Exception:
            pass
    await ws_manager.connect(websocket, user_id=user_id, role=role)
    try:
        while True:
            data = await websocket.receive_text()
            try:
                msg = json.loads(data)
                if msg.get("type") == "PING":
                    await websocket.send_text(json.dumps({"type": "PONG", "timestamp": time.time()}))
            except Exception:
                pass
    except WebSocketDisconnect:
        ws_manager.disconnect(websocket, user_id=user_id, role=role)
    except Exception as exc:
        logger.debug(f"[WebSocket] Connection closed with exception: {exc}")
        ws_manager.disconnect(websocket, user_id=user_id, role=role)

# Structured Request Logging Middleware (Never logs sensitive tokens/passwords)
@app.middleware("http")
async def log_requests(request: Request, call_next):
    origin = request.headers.get("origin")
    if origin and origin.rstrip("/") not in raw_origins:
        logger.warning(f"[CORS] Unlisted origin={origin} method={request.method} path={request.url.path}")
    start_time = time.perf_counter()
    response = await call_next(request)
    duration_ms = (time.perf_counter() - start_time) * 1000
    logger.info(f"[HTTP] {request.method} {request.url.path} -> {response.status_code} ({duration_ms:.2f}ms)")
    return response

# Register Routers (with /api prefix)
app.include_router(auth.router)
app.include_router(customer.router)
app.include_router(admin.router)

@app.get("/api/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
        return {
            "message": "Lucky10 Backend OK",
            "status": "active",
            "database": "connected",
        }
    except Exception as e:
        logger.error(f"[Lucky10 Health Check DB Error]: {e}")
        return JSONResponse(
            status_code=503,
            content={
                "message": "Lucky10 Backend Degraded",
                "status": "degraded",
                "database": "disconnected",
            },
        )

@app.get("/")
def root(db: Session = Depends(get_db)):
    db_status = "connected"
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        db_status = "disconnected"
    return {
        "message": "Lucky10 Backend OK",
        "status": "active",
        "database": db_status,
    }


@app.get('/api/health/db-timing')
def health_db_timing(db: Session = Depends(get_db)):
    start = time.perf_counter()
    db.execute(text('SELECT 1')).scalar()
    db_ms = (time.perf_counter() - start) * 1000
    return {'database': 'connected', 'db_query_ms': round(db_ms, 2)}

