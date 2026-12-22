import { defineConfig, devices } from "@playwright/test";

// Runs the real backend, serving the production build, against a throwaway database.
// Set BASE_URL to test something already running, such as the Docker image.
const external = process.env.BASE_URL;
const python = process.platform === "win32" ? ".venv\\Scripts\\python" : (process.env.PYTHON ?? "python");

export default defineConfig({
  testDir: "e2e",
  workers: 2,
  fullyParallel: true,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  use: { baseURL: external ?? "http://127.0.0.1:8124", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: external ? undefined : {
    command: `${python} -c "import pathlib; pathlib.Path('e2e.db').unlink(missing_ok=True)" && ${python} -m alembic upgrade head && ${python} -m uvicorn arfl.main:app --port 8124`,
    cwd: "../backend",
    url: "http://127.0.0.1:8124/api/health",
    env: { DATABASE_URL: "sqlite:///./e2e.db", OPENBLAS_NUM_THREADS: "1" },
  },
});
