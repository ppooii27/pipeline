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
Whisper.cpp transcribes speech to text (STT)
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
| **whisper-server** | Python + FastAPI | 8001 | Speech-to-Text using whisper.cpp |
| **piper-tts** | Python + FastAPI | 8002 | Text-to-Speech using Piper |

## Prerequisites

- **macOS** (Apple Silicon or Intel)
- **Node.js** 22+
- **Python** 3.11 (via pyenv)
- **GCP account** with Vertex AI enabled
- **Homebrew**

## Setup

### 1. Install System Dependencies

```bash
brew install ffmpeg cmake pyenv python3 automake autoconf libtool

# Add pyenv to your shell
echo 'export PYENV_ROOT="$HOME/.pyenv"' >> ~/.zshrc
echo 'export PATH="$PYENV_ROOT/bin:$PATH"' >> ~/.zshrc
echo 'eval "$(pyenv init --path)"' >> ~/.zshrc
echo 'eval "$(pyenv init -)"' >> ~/.zshrc
source ~/.zshrc

# Install Python 3.11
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

Edit `api/.env` and fill in your values:

| Variable | Description |
|----------|-------------|
| `OPENAI_API_KEY` | Your OpenAI API key (for OpenAI workflow mode) |
| `GCP_PROJECT` | Your GCP Project ID (e.g. `my-project-123`) |
| `GCP_LOCATION` | GCP region (default: `europe-west1`) |
| `PORT` | API server port (default: `3000`) |

### 4. Install ONNX Runtime (for Piper TTS)

```bash
# Download onnxruntime for macOS ARM64
# Place it at: api/bin/onnxruntime-osx-arm64-1.22.0/
# Then copy the shared library system-wide:
sudo cp ./api/bin/onnxruntime-osx-arm64-1.22.0/lib/libonnxruntime.1.22.0.dylib /usr/local/lib/
```

### 5. Install espeak-ng (for Piper TTS)

```bash
cd ~/Downloads
git clone https://github.com/rhasspy/espeak-ng.git
cd espeak-ng
./autogen.sh
./configure --prefix=/usr/local
make
sudo make install
```

### 6. Install piper-phonemize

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

### 7. Setup Whisper (Speech-to-Text)

```bash
cd whisper-server/bin
git clone https://github.com/ggerganov/whisper.cpp
cd whisper.cpp

# Build
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build --config Release
ln -s build/bin/whisper-cli ./whisper-cli

# Download the English base model
bash ./models/download-ggml-model.sh base.en

# Test (should take ~350ms)
./whisper-cli -m ./models/ggml-base.en.bin -f ./samples/jfk.wav
```

### 8. Setup Whisper Server

```bash
cd whisper-server
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install fastapi uvicorn python-multipart
deactivate
```

### 9. Setup Piper TTS

```bash
cd piper-tts
pyenv local 3.11.8
python3 -m venv venv
source venv/bin/activate
pip install --upgrade pip
pip install --no-deps -r requirements.txt
deactivate
```

### 10. Download Voice Model

```bash
cd piper-tts
mkdir -p voices/en_GB/alan/medium
cd voices/en_GB/alan/medium

# Voice list: https://github.com/rhasspy/piper/blob/master/VOICES.md
wget https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_GB/alan/medium/en_GB-alan-medium.onnx
wget https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en/en_GB/alan/medium/en_GB-alan-medium.onnx.json
```

### 11. Install Node.js Dependencies

```bash
# Root (concurrently)
npm install

# API
cd api && npm install && cd ..

# Client
cd client && npm install && cd ..
```

## Running (Development)

Start all 4 services with one command:

```bash
npm run dev
```

This runs:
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

## Docker Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) for full Docker deployment guide with server recommendations.

Quick start:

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
│   ├── whisper_server.py # FastAPI wrapper for whisper.cpp CLI
│   └── bin/              # whisper.cpp binary + model (not committed)
├── piper-tts/            # Python TTS server
│   ├── piper_server.py   # FastAPI wrapper for Piper
│   ├── requirements.txt  # Python dependencies
│   └── voices/           # Voice model files
├── docker-compose.yml    # Docker deployment config
├── DEPLOYMENT.md         # Server recommendations & deployment guide
└── .env.example          # Environment variable template
```
