"""Accounts and sessions. The session is a signed token in an HttpOnly, SameSite cookie."""

import hmac
import time
from collections import defaultdict, deque
from datetime import timedelta
from threading import Lock
from typing import Annotated

import bcrypt
import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import AfterValidator, BaseModel, Field, StringConstraints
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DbSession

from .db import User, get_db, now
from .settings import settings

COOKIE = "arfl_session"
Db = Annotated[DbSession, Depends(get_db)]
router = APIRouter(prefix="/api/auth", tags=["auth"])


def client_address(request: Request) -> str:
    sent = request.headers.get("x-proxy-secret", "").encode()
    if settings.proxy_secret and hmac.compare_digest(sent, settings.proxy_secret.encode()):
        return request.headers.get("x-vercel-forwarded-for") or "?"
    forwarded = request.headers.get(settings.client_ip_header) if settings.client_ip_header else None
    return forwarded or (request.client.host if request.client else "?")


class RateLimit:
    """A sliding window per client address.

    ponytail: in-memory, so limits are per process. Move to the database if this ever runs
    on more than one instance.
    """

    def __init__(self, calls: int, seconds: float):
        self.calls, self.seconds = calls, seconds
        self.hits: dict[str, deque[float]] = defaultdict(deque)
        self.lock = Lock()

    def __call__(self, request: Request) -> None:
        who, t = client_address(request), time.monotonic()
        with self.lock:
            if len(self.hits) > 10_000:
                self.hits.clear()
            hits = self.hits[who]
            while hits and hits[0] < t - self.seconds:
                hits.popleft()
            if len(hits) >= self.calls:
                raise HTTPException(429, "Too many attempts. Wait a minute and try again.")
            hits.append(t)


login_limit = RateLimit(10, 60)
signup_limit = RateLimit(10, 600)


def _password(value: str) -> str:
    if len(value.encode()) > 72:  # bcrypt ignores everything after byte 72
        raise ValueError("Password must be 72 bytes or fewer")
    return value


Email = Annotated[
    str, StringConstraints(strip_whitespace=True, to_lower=True, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Password = Annotated[str, Field(min_length=8), AfterValidator(_password)]


class Login(BaseModel):
    email: Email
    password: str


class Signup(BaseModel):
    name: Name
    email: Email
    password: Password


class UserOut(BaseModel):
    id: str
    name: str
    email: str | None
    guest: bool


def user_out(user: User) -> UserOut:
    return UserOut(id=user.id, name=user.name, email=user.email, guest=user.email is None)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


_DECOY = hash_password("no account uses this")


def start_session(response: Response, user: User) -> None:
    lifetime = timedelta(hours=settings.session_hours)
    token = jwt.encode({"sub": user.id, "exp": now() + lifetime}, settings.session_secret, "HS256")
    response.set_cookie(
        COOKIE,
        token,
        max_age=int(lifetime.total_seconds()),
        httponly=True,
        samesite="lax",
        secure=settings.production,
    )


def optional_user(request: Request, db: Db) -> User | None:
    try:
        claims = jwt.decode(request.cookies.get(COOKIE, ""), settings.session_secret, ["HS256"])
    except jwt.InvalidTokenError:
        return None
    return db.get(User, claims["sub"])


def require_user(user: Annotated[User | None, Depends(optional_user)]) -> User:
    if user is None:
        raise HTTPException(401, "Sign in to continue.")
    return user


Viewer = Annotated[User | None, Depends(optional_user)]
CurrentUser = Annotated[User, Depends(require_user)]


@router.post("/signup", status_code=201, dependencies=[Depends(signup_limit)])
def signup(body: Signup, response: Response, db: Db, viewer: Viewer) -> UserOut:
    """Create an account. A signed-in guest is upgraded in place and keeps their projects."""
    user = viewer if viewer and viewer.email is None else User()
    user.name, user.email, user.password_hash = body.name, body.email, hash_password(body.password)
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "That email already has an account. Sign in instead.") from None
    start_session(response, user)
    return user_out(user)


@router.post("/login", dependencies=[Depends(login_limit)])
def login(body: Login, response: Response, db: Db) -> UserOut:
    user = db.scalar(select(User).where(User.email == body.email))
    # Always hash, so response time does not reveal which emails exist.
    stored = user.password_hash if user and user.password_hash else _DECOY
    matches = bcrypt.checkpw(body.password.encode()[:72], stored.encode())
    if user is None or not matches:
        raise HTTPException(401, "Email or password is incorrect.")
    start_session(response, user)
    return user_out(user)


@router.post("/guest", status_code=201, dependencies=[Depends(signup_limit)])
def guest(response: Response, db: Db) -> UserOut:
    user = User(name="Guest")
    db.add(user)
    db.commit()
    start_session(response, user)
    return user_out(user)


@router.post("/logout", status_code=204)
def logout(response: Response) -> None:
    response.delete_cookie(COOKIE)


@router.get("/me")
def me(user: Viewer) -> UserOut | None:
    return user_out(user) if user else None
