import os
import uuid
import base64
import time
from contextlib import asynccontextmanager
from fastapi import FastAPI, UploadFile, File, Body
from fastapi.responses import JSONResponse
from faster_whisper import WhisperModel

# Global reference — loaded once at startup, reused for every request
model = None

WHISPER_MODEL_SIZE = os.getenv("WHISPER_MODEL_SIZE", "tiny.en")


@asynccontextmanager
async def lifespan(app: FastAPI):
    global model
    print(f"Loading faster-whisper model '{WHISPER_MODEL_SIZE}' into memory...", flush=True)
    model = WhisperModel(WHISPER_MODEL_SIZE, device="cpu", compute_type="int8")
    print("Model loaded and ready.", flush=True)
    yield
    model = None


app = FastAPI(lifespan=lifespan)


def transcribe_audio(audio_path: str) -> str:
    t0 = time.perf_counter()
    segments, info = model.transcribe(
        audio_path,
        beam_size=1,
        language="en",
        vad_filter=True,
        vad_parameters=dict(min_silence_duration_ms=300),
    )
    text = " ".join(segment.text for segment in segments)
    elapsed = (time.perf_counter() - t0) * 1000
    print(f"Transcription took {elapsed:.0f}ms: {text.strip()[:80]}", flush=True)
    return text.strip()


@app.get("/health")
async def health():
    return {"status": "ok", "model": WHISPER_MODEL_SIZE}


@app.post("/transcribe")
async def transcribe(audio: UploadFile = File(...)):
    tmp_wav = f"/tmp/{uuid.uuid4()}.wav"
    try:
        with open(tmp_wav, "wb") as buffer:
            buffer.write(await audio.read())

        transcript = transcribe_audio(tmp_wav)
        return JSONResponse({"transcript": transcript})

    except Exception as e:
        return JSONResponse(
            status_code=500, content={"error": f"Transcription failed: {e}"}
        )
    finally:
        if os.path.exists(tmp_wav):
            os.remove(tmp_wav)


@app.post("/transcribe-base64")
async def transcribe_base64(data: dict = Body(...)):
    base64_audio = data.get("audio_base64")
    if not base64_audio:
        return JSONResponse(status_code=400, content={"error": "Missing audio_base64"})

    audio_bytes = base64.b64decode(base64_audio)
    tmp_wav = f"/tmp/{uuid.uuid4()}.wav"

    try:
        with open(tmp_wav, "wb") as f:
            f.write(audio_bytes)

        transcript = transcribe_audio(tmp_wav)
        return JSONResponse({"transcript": transcript})

    except Exception as e:
        return JSONResponse(
            status_code=500, content={"error": f"Transcription failed: {e}"}
        )
    finally:
        if os.path.exists(tmp_wav):
            os.remove(tmp_wav)
