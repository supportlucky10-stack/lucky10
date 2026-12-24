from sqlalchemy import Column, String, Float, ForeignKey, DateTime, Integer, BigInteger, Index, Text
from sqlalchemy.orm import relationship
from datetime import datetime, timezone
from app.core.database import Base

class Ticket(Base):
    __tablename__ = "tickets"

    id = Column(String, primary_key=True, index=True)
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    customer_name = Column(String, default="", nullable=True)
    game_slot = Column(String, nullable=False, index=True)
    total_amount = Column(Float, nullable=False)
    status = Column(String, default="PENDING", nullable=False, index=True)  # PENDING, WON, LOST
    placed_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False, index=True)
    win_amount = Column(Float, default=0.0)
    idempotency_key = Column(String, nullable=True, unique=True, index=True)

    user = relationship("User", back_populates="tickets")
    items = relationship("BetItem", back_populates="ticket", cascade="all, delete-orphan", order_by="BetItem.id")

    __table_args__ = (
        Index("ix_tickets_user_slot_placed", "user_id", "game_slot", "placed_at"),
    )

class BetItem(Base):
    __tablename__ = "bet_items"

    id = Column(String, primary_key=True, index=True)
    ticket_id = Column(String, ForeignKey("tickets.id"), nullable=False, index=True)
    number = Column(String, nullable=False, index=True)
    count = Column(Float, nullable=False)
    type = Column(String, nullable=False)  # Direct, Shuffle, Pair
    unit_price = Column(Float, default=10.0, nullable=False)
    total_amount = Column(Float, nullable=False)

    ticket = relationship("Ticket", back_populates="items")

    __table_args__ = (
        Index("ix_bet_items_ticket_number", "ticket_id", "number"),
    )


class TicketCounter(Base):
    __tablename__ = "ticket_counters"

    id = Column(Integer, primary_key=True, default=1)
    current_val = Column(BigInteger, nullable=False, default=2243296)


class DeletedTicket(Base):
    __tablename__ = "deleted_tickets"

    id = Column(String, primary_key=True, index=True)
    user_id = Column(String, ForeignKey("users.id"), nullable=False, index=True)
    customer_name = Column(String, default="", nullable=True)
    game_slot = Column(String, nullable=False, index=True)
    total_amount = Column(Float, nullable=False)
    placed_at = Column(DateTime, nullable=False, index=True)
    deleted_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False, index=True)
    deleted_by = Column(String, default="CUSTOMER", nullable=False)
    items_json = Column(Text, nullable=False)
    business_date = Column(String, nullable=False, index=True)

    user = relationship("User")

    __table_args__ = (
        Index("ix_deleted_tickets_user_date", "user_id", "business_date"),
        Index("ix_deleted_tickets_date", "business_date"),
    )

