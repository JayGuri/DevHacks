"""Tables and sessions. Schema changes go through Alembic (see migrations/)."""

import secrets
import uuid
from datetime import UTC, datetime

from sqlalchemy import (
    JSON,
    DateTime,
    ForeignKey,
    Index,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    create_engine,
    event,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, deferred, mapped_column, relationship, sessionmaker

from .settings import settings

SQLITE = settings.database_url.startswith("sqlite")
engine = create_engine(
    settings.database_url,
    pool_pre_ping=True,  # free Postgres hosts drop idle connections
    connect_args={"check_same_thread": False} if SQLITE else {},
)
Session = sessionmaker(engine, expire_on_commit=False)

if SQLITE:

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA journal_mode=WAL")


def get_db():
    with Session() as db:
        yield db


def new_id() -> str:
    return uuid.uuid4().hex


def new_code() -> str:
    """An invite code with no look-alike characters: 31^8 is about 850 billion."""
    return "".join(secrets.choice("ABCDEFGHJKMNPQRSTUVWXYZ23456789") for _ in range(8))


def now() -> datetime:
    return datetime.now(UTC)


class Base(DeclarativeBase):
    type_annotation_map = {  # noqa: RUF012
        datetime: DateTime(timezone=True),
        dict: JSON,
    }


def _cascade(target: str, **kw):
    return mapped_column(ForeignKey(target, ondelete="CASCADE"), **kw)


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(60))
    email: Mapped[str | None] = mapped_column(String(254), unique=True)  # null for guests
    password_hash: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(default=now)


class Project(Base):
    __tablename__ = "projects"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(Text, default="")
    public: Mapped[bool] = mapped_column(default=False)
    invite_code: Mapped[str] = mapped_column(String(8), unique=True, default=new_code)
    created_at: Mapped[datetime] = mapped_column(default=now)
    members: Mapped[list["Member"]] = relationship(cascade="all, delete-orphan", order_by="Member.joined_at")
    runs: Mapped[list["Run"]] = relationship(cascade="all, delete-orphan", order_by="Run.created_at.desc()")


class Member(Base):
    __tablename__ = "members"
    project_id: Mapped[str] = _cascade("projects.id", primary_key=True)
    user_id: Mapped[str] = _cascade("users.id", primary_key=True, index=True)
    role: Mapped[str] = mapped_column(String(12), default="contributor")  # or "lead"
    joined_at: Mapped[datetime] = mapped_column(default=now)
    user: Mapped[User] = relationship(lazy="joined")


class JoinRequest(Base):
    """A pending request. Approving or declining deletes it and notifies the requester."""

    __tablename__ = "join_requests"
    __table_args__ = (UniqueConstraint("project_id", "user_id"),)
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = _cascade("projects.id")
    user_id: Mapped[str] = _cascade("users.id", index=True)
    message: Mapped[str] = mapped_column(String(280), default="")
    created_at: Mapped[datetime] = mapped_column(default=now)
    user: Mapped[User] = relationship(lazy="joined")


class Run(Base):
    __tablename__ = "runs"
    __table_args__ = (Index("ix_runs_project_created", "project_id", "created_at"),)
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str] = _cascade("projects.id")
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    name: Mapped[str] = mapped_column(String(80))
    config: Mapped[dict]
    # queued -> running <-> paused -> finished | stopped | failed | interrupted
    status: Mapped[str] = mapped_column(String(12), default="queued", index=True)
    note: Mapped[str] = mapped_column(String(300), default="")
    summary: Mapped[dict] = mapped_column(default=dict)
    # Large columns load only when asked for.
    rounds: Mapped[list[dict]] = deferred(mapped_column(JSON, default=list))
    nodes: Mapped[list[dict]] = deferred(mapped_column(JSON, default=list))
    updates: Mapped[list[dict]] = deferred(mapped_column(JSON, default=list))
    model: Mapped[bytes | None] = deferred(mapped_column(LargeBinary))
    twin: Mapped[bytes | None] = deferred(mapped_column(LargeBinary))
    created_at: Mapped[datetime] = mapped_column(default=now)
    finished_at: Mapped[datetime | None]


class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = _cascade("users.id", index=True)
    project_id: Mapped[str | None] = _cascade("projects.id")
    message: Mapped[str] = mapped_column(String(300))
    read: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=now)
