# Decision service + web app.
#   docker build -t upi-stepup .
#   docker run --rm -p 8000:10000 upi-stepup      then open http://localhost:8000/
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    UPI_CONFIG=/app/configs/default.yaml \
    UPI_DECISION_LOG=/app/data/decisions.jsonl \
    UPI_ML_MODEL=/app/models/upi-ml-v2.joblib \
    PORT=10000

WORKDIR /app

# Dependencies first so code edits do not invalidate this layer.
COPY pyproject.toml README.md ./
ARG SKLEARN_VERSION=1.6.1
RUN mkdir -p common sim policy baselines eval service tools \
    && pip install ".[ml]" "scikit-learn==${SKLEARN_VERSION}" \
    && pip uninstall -y upi-stepup

COPY common ./common
COPY sim ./sim
COPY policy ./policy
COPY baselines ./baselines
COPY eval ./eval
COPY service ./service
COPY tools ./tools
COPY configs ./configs
COPY models/upi-ml-v2.joblib /app/models/upi-ml-v2.joblib

RUN useradd --create-home --uid 10001 app \
    && mkdir -p /app/data \
    && chown -R app:app /app/data
USER app

EXPOSE 10000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD ["python", "-c", "import os,urllib.request,sys; port=os.getenv('PORT','10000'); sys.exit(0 if urllib.request.urlopen(f'http://127.0.0.1:{port}/health').status == 200 else 1)"]

CMD ["sh", "-c", "uvicorn service.api:app --host 0.0.0.0 --port ${PORT:-10000}"]
