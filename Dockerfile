# Decision service + web app (also used by Render, see render.yaml).
#   docker build -t upi-stepup .
#   docker run --rm -p 8000:8000 upi-stepup        then open http://localhost:8000/
# The risk model is trained DURING the build, so the model file always matches the installed
# scikit-learn version (no "model saved with another version" errors). Takes about a minute.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    UPI_CONFIG=/app/configs/default.yaml \
    UPI_DECISION_LOG=/app/data/decisions.jsonl \
    UPI_RISK_MODEL=/app/models/upi-risk-v3.joblib \
    PORT=8000

WORKDIR /app

# Dependencies first so code edits do not invalidate this layer.
# scikit-learn is pinned to the version the paper's model was trained with, so the model trained
# below is the same one (same seeds, same library = same tier cut-offs).
COPY pyproject.toml README.md ./
RUN mkdir -p common sim policy baselines eval service tools \
    && pip install ".[ml]" "scikit-learn==1.9.1" \
    && pip uninstall -y upi-stepup

COPY common ./common
COPY sim ./sim
COPY policy ./policy
COPY baselines ./baselines
COPY eval ./eval
COPY service ./service
COPY tools ./tools
COPY configs ./configs
COPY results/policy_comparison ./results/policy_comparison

# Train the risk model with the exact libraries installed above (synthetic data, ~1 minute).
# If training fails, the build still succeeds and the app runs on the rules (see /v3/info).
RUN python -m baselines.train_risk_model --out /app/models/upi-risk-v3.joblib \
    || echo "WARNING: model training failed; the rules will decide alone"

RUN useradd --create-home --uid 10001 app \
    && mkdir -p /app/data \
    && chown -R app:app /app/data
USER app

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
    CMD python -c "import os,urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('PORT','8000')).status == 200 else 1)"

# Render (and similar hosts) tell the app which port to use through $PORT.
CMD ["sh", "-c", "uvicorn service.api:app --host 0.0.0.0 --port ${PORT:-8000}"]
