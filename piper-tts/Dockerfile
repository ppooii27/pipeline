# ---- Build espeak-ng from source ----
FROM debian:bookworm-slim AS espeak-builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    git automake autoconf libtool make g++ pkg-config ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build
RUN git clone --depth 1 https://github.com/rhasspy/espeak-ng.git && \
    cd espeak-ng && \
    ./autogen.sh && \
    ./configure --prefix=/usr/local && \
    make -j$(nproc) && \
    make DESTDIR=/espeak-install install

# ---- Runtime ----
FROM python:3.11-slim-bookworm

# Install espeak-ng runtime libs from builder
COPY --from=espeak-builder /espeak-install/usr/local /usr/local

RUN apt-get update && apt-get install -y --no-install-recommends \
    libsndfile1 \
    && rm -rf /var/lib/apt/lists/* \
    && ldconfig

WORKDIR /app

# Install Python dependencies
# Install CPU-only PyTorch to keep the image small (~200MB vs ~2GB with CUDA)
COPY requirements.txt .
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu && \
    pip install --no-cache-dir -r requirements.txt && \
    pip install --no-cache-dir fastapi uvicorn

COPY piper_server.py .

# Copy voice models
COPY voices/ voices/

EXPOSE 8002

CMD ["uvicorn", "piper_server:app", "--host", "0.0.0.0", "--port", "8002"]
