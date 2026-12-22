import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import text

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


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if request.url.path != "/api/docs":  # the docs page loads its viewer from a CDN
        response.headers["Content-Security-Policy"] = CSP
    if settings.production:
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    return response


@app.exception_handler(RequestValidationError)
async def readable_validation(_: Request, error: RequestValidationError) -> JSONResponse:
    """One sentence per problem, keyed by field, so forms can show it in place."""
    fields = {}
    for e in error.errors():
        name = next((str(p) for p in reversed(e["loc"]) if isinstance(p, str)), "body")
        fields[name] = e["msg"].removeprefix("Value error, ")
    return JSONResponse({"detail": "; ".join(f"{k}: {v}" for k, v in fields.items()), "fields": fields}, 422)


@app.get("/api/health", tags=["system"])
def health() -> dict:
    with Session() as db:
        db.execute(text("SELECT 1"))
    return {"status": "ok", "activeRuns": len(manager.live)}


STATIC = Path(settings.static_dir).resolve()


@app.get("/{path:path}", include_in_schema=False)
def frontend(path: str) -> FileResponse:
    """Serve the built frontend. Unknown paths get index.html so the router can handle them."""
    if path.startswith("api/"):
        raise HTTPException(404, "Not found.")
    file = (STATIC / path).resolve()
    if path and file.is_relative_to(STATIC) and file.is_file():
        forever = {"Cache-Control": "public, max-age=31536000, immutable"} if path.startswith("assets/") else {}
        return FileResponse(file, headers=forever)
    index = STATIC / "index.html"
    if not index.is_file():
        raise HTTPException(404, "The frontend is not built. Run `npm run build` in frontend/.")
    return FileResponse(index, headers={"Cache-Control": "no-cache"})
