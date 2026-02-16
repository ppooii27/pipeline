FROM python:3.11-slim-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python dependencies
# faster-whisper uses CTranslate2 — much faster than original whisper on CPU
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY whisper_server.py .

# Pre-download the model at build time so startup is fast
RUN python -c "from faster_whisper import WhisperModel; WhisperModel('tiny.en', device='cpu', compute_type='int8')"

EXPOSE 8001

CMD ["uvicorn", "whisper_server:app", "--host", "0.0.0.0", "--port", "8001"]
