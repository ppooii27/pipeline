# ---- Build whisper.cpp from source ----
FROM debian:bookworm-slim AS builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    git cmake g++ make ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /build
RUN git clone --depth 1 https://github.com/ggerganov/whisper.cpp.git && \
    cd whisper.cpp && \
    cmake -B build -DCMAKE_BUILD_TYPE=Release -DGGML_NATIVE=OFF -DGGML_FP16=OFF && \
    cmake --build build --config Release -j$(nproc) && \
    ln -s build/bin/whisper-cli ./whisper-cli

# Download the base.en model
RUN cd whisper.cpp && bash ./models/download-ggml-model.sh base.en

# ---- Runtime ----
FROM python:3.11-slim-bookworm

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy whisper binary and model from builder
COPY --from=builder /build/whisper.cpp/build/bin/whisper-cli /app/bin/whisper.cpp/whisper-cli
COPY --from=builder /build/whisper.cpp/models/ggml-base.en.bin /app/bin/whisper.cpp/models/ggml-base.en.bin

# Install Python dependencies
RUN pip install --no-cache-dir fastapi uvicorn python-multipart

COPY whisper_server.py .

EXPOSE 8001

CMD ["uvicorn", "whisper_server:app", "--host", "0.0.0.0", "--port", "8001"]
