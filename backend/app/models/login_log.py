from sqlalchemy import Column, String, DateTime
from datetime import datetime, timezone
from app.core.database import Base


class LoginLog(Base):
    __tablename__ = "login_logs"

    id = Column(String, primary_key=True, index=True)
    username = Column(String, nullable=False, index=True)
    role = Column(String, default="ADMIN", nullable=False)
    status = Column(String, nullable=False)  # SUCCESS, FAILED, DEACTIVATED
    ip_address = Column(String, nullable=True)
    device_info = Column(String, nullable=True)
    user_agent = Column(String, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False, index=True)
