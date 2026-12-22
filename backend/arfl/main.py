import logging
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from sqlalchemy import text
from starlette.datastructures import MutableHeaders

from . import auth, projects, runs
from .db import Session
from .runner import manager
from .settings import settings

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_: FastAPI):
    manager.recover()
    yield
    for run_id in list(manager.live):
        manager.stop(run_id)


app = FastAPI(title="ARFL", version="2.0.0", lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json")
app.add_middleware(GZipMiddleware, minimum_size=2048)
for module in (auth, projects, runs):
    app.include_router(module.router)

CSP = (
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
    "worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
)


class SecurityHeaders:
    """Plain ASGI: Starlette's function middleware logs an error whenever a visitor leaves mid-request."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["X-Content-Type-Options"] = "nosniff"
                headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
                if scope["path"].startswith("/api/"):  # personal answers must not sit in a shared cache
                    headers.setdefault("Cache-Control", "private, no-store")
                if scope["path"] != "/api/docs":  # the docs page loads its viewer from a CDN
                    headers["Content-Security-Policy"] = CSP
                if settings.production:
                    headers["Strict-Transport-Security"] = "max-age=31536000"
            await send(message)

        await self.app(scope, receive, send_with_headers)


app.add_middleware(SecurityHeaders)


@app.exception_handler(RequestValidationError)
async def readable_validation(_: Request, error: RequestValidationError) -> JSONResponse:
    """One sentence per problem, keyed by field, so forms can show it in place."""
    fields, sentences = {}, []
    for e in error.errors():
        name = next((str(p) for p in reversed(e["loc"]) if isinstance(p, str)), "body")
        fields[name] = e["msg"].removeprefix("Value error, ")
        # Our own messages are full sentences; the library's need the field named.
        sentences.append(fields[name] if e["type"] == "value_error" else f"{name}: {fields[name]}")
    return JSONResponse({"detail": "; ".join(sentences), "fields": fields}, 422)


@app.get("/api/health", tags=["system"])
def health() -> dict:
    with Session() as db:
        db.execute(text("SELECT 1"))
    return {"status": "ok", "activeRuns": len(manager.live)}


STATIC = Path(settings.static_dir).resolve()


@app.get("/{path:path}", include_in_schema=False)
def frontend(path: str, request: Request) -> Response:
    """Serve the built frontend. Paths without a page of their own get app.html, and its router decides."""
    if path.startswith("api/"):
        raise HTTPException(404, "Not found.")
    if settings.public_url:
        query = f"?{request.url.query}" if request.url.query else ""
        return RedirectResponse(f"{settings.public_url.rstrip('/')}/{quote(path)}{query}", 308)
    file = (STATIC / path).resolve()
    if path and file.is_relative_to(STATIC) and file.is_file():
        forever = {"Cache-Control": "public, max-age=31536000, immutable"} if path.startswith("assets/") else {}
        return FileResponse(file, headers=forever)
    if path.startswith("assets/"):  # from an older release: better missing than the wrong type
        raise HTTPException(404, "Not found.")
    index = STATIC / {"": "index.html", "learn": "learn.html"}.get(path.strip("/"), "app.html")
    if not index.is_file():
        raise HTTPException(404, "The frontend is not built. Run `npm run build` in frontend/.")
    return FileResponse(index, headers={"Cache-Control": "no-cache"})
