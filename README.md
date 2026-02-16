# Pipeline

Real-time voice conversation AI — speak to a browser, get a voice response in under 1 second.

## How It Works

```
User speaks into microphone
        |
        V
Browser VAD (Voice Activity Detection) captures audio
        |
        V
WebSocket sends WAV to API server
        |
        V
faster-whisper transcribes speech to text (STT)
        |
        V
Google Gemini generates a response (LLM)
        |
        V
Piper synthesizes response to audio (TTS)
        |
        V
Audio streamed back to browser via WebSocket
```

## Architecture

| Service | Tech | Port | Description |
|---------|------|------|-------------|
| **client** | React + Vite | 5173 | Browser UI with VAD microphone |
| **api** | Node.js + Hono | 3000 | WebSocket server, orchestrates STT → LLM → TTS |
| **whisper-server** | Python + faster-whisper | 8001 | Speech-to-Text using CTranslate2 |
| **piper-tts** | Python + FastAPI | 8002 | Text-to-Speech using Piper |

## Quick Start (Docker) — Recommended

The easiest way to run everything. No need to install whisper, piper, espeak-ng, etc.

### Prerequisites

- **Docker Desktop**
- **GCP account** with Vertex AI enabled

### Steps

```bash
# 1. Clone the repo
git clone <your-repo-url>
cd convex-pipeline

# 2. Configure environment variables
cp api/.env.example api/.env
# Edit api/.env with your API keys (see table below)

# 3. Setup GCP auth
brew install --cask google-cloud-sdk
gcloud auth application-default login

# 4. Start everything (first run takes a few minutes to build)
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

Open `http://localhost:5173` and start talking.

**Hot reload is enabled** — edit any source file and the container auto-restarts:
- `client/src/` → Vite HMR (instant)
- `api/*.ts` → tsx --watch (auto-restart)
- `whisper-server/whisper_server.py` → uvicorn --reload
- `piper-tts/piper_server.py` → uvicorn --reload

> **Note:** STT may be slower on Mac Docker Desktop (~1000ms) due to Linux VM overhead. On a real Linux server, expect ~200-400ms.

### Environment Variables

Edit `api/.env`:

| Variable | Description |
|----------|-------------|
| `OPENAI_API_KEY` | Your OpenAI API key (for OpenAI workflow mode) |
| `GCP_PROJECT` | Your GCP Project ID (e.g. `my-project-123`) |
| `GCP_LOCATION` | GCP region (default: `europe-west1`) |
| `PORT` | API server port (default: `3000`) |

---

## Local Development (without Docker)

For native performance on macOS (faster STT).

### Prerequisites

- **macOS** (Apple Silicon or Intel)
- **Node.js** 22+
- **Python** 3.11+ (via pyenv)
- **GCP account** with Vertex AI enabled
- **Homebrew**

### 1. Install System Dependencies

```bash
brew install ffmpeg pyenv python3 automake autoconf libtool

# Setup pyenv
echo 'export PYENV_ROOT="$HOME/.pyenv"' >> ~/.zshrc
echo 'export PATH="$PYENV_ROOT/bin:$PATH"' >> ~/.zshrc
echo 'eval "$(pyenv init --path)"' >> ~/.zshrc
echo 'eval "$(pyenv init -)"' >> ~/.zshrc
source ~/.zshrc

pyenv install 3.11.8
```

### 2. Install Google Cloud CLI

```bash
brew install --cask google-cloud-sdk
source "$(brew --prefix)/Caskroom/google-cloud-sdk/latest/google-cloud-sdk/path.bash.inc"
gcloud auth application-default login
```

### 3. Configure Environment Variables

```bash
cp api/.env.example api/.env
```

Edit `api/.env` with your values (see table above).

### 4. Setup Whisper Server (Speech-to-Text)

```bash
cd whisper-server
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
deactivate
```

### 5. Install ONNX Runtime (for Piper TTS)

```bash
# Download onnxruntime for macOS ARM64
# Place it at: api/bin/onnxruntime-osx-arm64-1.22.0/
# Then copy the shared library system-wide:
sudo cp ./api/bin/onnxruntime-osx-arm64-1.22.0/lib/libonnxruntime.1.22.0.dylib /usr/local/lib/
```

### 6. Install espeak-ng (for Piper TTS)

```bash
cd ~/Downloads
git clone https://github.com/rhasspy/espeak-ng.git
cd espeak-ng
./autogen.sh
./configure --prefix=/usr/local
make
sudo make install
```

### 7. Install piper-phonemize

```bash
cd ~/Downloads
git clone https://github.com/rhasspy/piper-phonemize.git
cd piper-phonemize
git checkout v1.1.0

export DYLD_LIBRARY_PATH="$HOME/Downloads/onnxruntime-osx-arm64-1.22.0/lib:$DYLD_LIBRARY_PATH"
export ONNX_INCLUDE="$HOME/Downloads/onnxruntime-osx-arm64-1.22.0/include"
export ONNX_LIB="$HOME/Downloads/onnxruntime-osx-arm64-1.22.0/lib"
export ESPEAK_INCLUDE="/usr/local/include"
export ESPEAK_LIB="/usr/local/lib"
export CPLUS_INCLUDE_PATH="$ONNX_INCLUDE:$ESPEAK_INCLUDE"
export LDFLAGS="-L$ONNX_LIB -L$ESPEAK_LIB"
pip install .
```

### 8. Setup Piper TTS

```bash
cd piper-tts
pyenv local 3.11.8
python3 -m venv venv
source venv/bin/activate
pip install --upgrade pip
pip install --no-deps -r requirements.txt
deactivate
```

### 9. Download Voice Model

```bash
cd piper-tts
mkdir -p voices/en_GB/alan/medium
cd voices/en_GB/alan/medium

# Voice list: https://github.com/rhasspy/piper/blob/master/VOICES.md
wget https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_GB/alan/medium/en_GB-alan-medium.onnx
wget https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_GB/alan/medium/en_GB-alan-medium.onnx.json
```

### 10. Install Node.js Dependencies

```bash
# Root (concurrently)
npm install

# API
cd api && npm install && cd ..

# Client
cd client && npm install && cd ..
```

### 11. Run

```bash
npm run dev
```

This starts all 4 services:
- Whisper server on `http://localhost:8001`
- Piper TTS server on `http://localhost:8002`
- API server on `http://localhost:3000`
- Client on `http://localhost:5173`

Open `http://localhost:5173` in your browser and start talking.

## Testing

```bash
# Test Whisper STT
curl -X POST http://localhost:8001/transcribe \
  -H "Content-Type: multipart/form-data" \
  -F "audio=@./whisper-server/samples/hello.wav"

# Test Piper TTS health
curl http://localhost:8002/health
```

## Docker Production Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) for full Docker deployment guide with server recommendations.

```bash
cp .env.example .env   # edit with your keys
docker compose build
docker compose up -d
```

## Project Structure

```
convex-pipeline/
├── api/                  # Node.js API server (Hono + WebSocket)
│   ├── index.ts          # Main server with STT → LLM → TTS pipeline
│   ├── config.ts         # Environment variable config
│   ├── prompts/          # LLM system & persona prompts
│   └── .env              # Environment variables (not committed)
├── client/               # React frontend (Vite)
│   └── src/App.tsx       # VAD microphone + WebSocket audio player
├── whisper-server/       # Python STT server
│   ├── whisper_server.py # FastAPI server using faster-whisper
│   └── requirements.txt  # Python dependencies
├── piper-tts/            # Python TTS server
│   ├── piper_server.py   # FastAPI wrapper for Piper
│   ├── requirements.txt  # Python dependencies
│   └── voices/           # Voice model files
├── docker-compose.yml        # Docker production config
├── docker-compose.dev.yml    # Docker dev config (hot reload)
├── DEPLOYMENT.md             # Server recommendations & deployment guide
└── .env.example              # Environment variable template
```
