# Single-container build: React app + FastAPI + seeded models.
# Works on Render / Railway / Fly.io / any Docker host. Exposes $PORT (default 8000).
FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY frontend/ ./
RUN npx vite build

FROM python:3.12-slim
WORKDIR /app/backend
ENV PYTHONUNBUFFERED=1 PORT=8000
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/*
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY --from=web /web/dist /app/frontend/dist
# Generate data, run the honesty backtest and train models at build time (~2 minutes).
RUN python -m lakshya.seed
EXPOSE 8000
CMD ["sh", "-c", "uvicorn lakshya.api:app --host 0.0.0.0 --port ${PORT}"]
