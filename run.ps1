# One-command local setup and run (Windows PowerShell).
#   .\run.ps1          set up if needed, then serve the app on http://127.0.0.1:8000
#   .\run.ps1 -Reset   regenerate data, backtest and models (resets demo contracts and reports)
param([switch]$Reset)
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$py = Join-Path $root ".venv\Scripts\python.exe"

if (-not (Test-Path $py)) {
    Write-Host "Creating Python virtual environment..."
    python -m venv (Join-Path $root ".venv")
    & $py -m pip install -q -r (Join-Path $root "backend\requirements.txt")
}
if (-not (Test-Path (Join-Path $root "frontend\dist\index.html"))) {
    Write-Host "Building the web app..."
    Push-Location (Join-Path $root "frontend"); npm install --no-audit --no-fund; npx vite build; Pop-Location
}
Push-Location (Join-Path $root "backend")
if ($Reset -or -not (Test-Path "artifacts\models.joblib")) {
    Write-Host "Seeding data, running the honesty backtest and training models (about 2 minutes)..."
    & $py -m lakshya.seed
}
Write-Host "Lakshya is running at http://127.0.0.1:8000"
& $py -m uvicorn lakshya.api:app --port 8000
Pop-Location
