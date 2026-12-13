#!/usr/bin/env sh
# One-command local setup and run (macOS / Linux). Same steps as run.ps1.
#   ./run.sh           set up if needed, then serve the app on http://127.0.0.1:8000
#   ./run.sh --reset   regenerate data, backtest and models (resets demo contracts and reports)
set -e
root=$(cd "$(dirname "$0")" && pwd)
py="$root/.venv/bin/python"

if [ ! -x "$py" ]; then
  echo "Creating Python virtual environment..."
  python3 -m venv "$root/.venv"
  "$py" -m pip install -q -r "$root/backend/requirements.txt"
fi
if [ ! -f "$root/frontend/dist/index.html" ]; then
  echo "Building the web app..."
  (cd "$root/frontend" && npm install --no-audit --no-fund && npx vite build)
fi
cd "$root/backend"
if [ "$1" = "--reset" ] || [ ! -f artifacts/models.joblib ]; then
  echo "Seeding data, running the honesty backtest and training models (about 2 minutes)..."
  "$py" -m lakshya.seed
fi
echo "Lakshya is running at http://127.0.0.1:8000"
exec "$py" -m uvicorn lakshya.api:app --port 8000
