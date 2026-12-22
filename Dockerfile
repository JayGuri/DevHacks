FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
COPY backend/tests/fixtures /backend/tests/fixtures
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 OPENBLAS_NUM_THREADS=1 ENVIRONMENT=production
WORKDIR /app/backend
COPY backend/pyproject.toml ./
COPY backend/arfl ./arfl
COPY backend/migrations ./migrations
COPY backend/alembic.ini ./
RUN pip install --no-cache-dir -e . && useradd --create-home app && mkdir state && chown app . state
COPY --from=web /web/dist /app/frontend/dist
USER app
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD python -c "import os, urllib.request as u; u.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\", 8000)}/api/health')"
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn arfl.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
