import io
import wave
import time
from contextlib import asynccontextmanager
from fastapi import FastAPI, Body
from fastapi.responses import Response
from piper import PiperVoice

MODEL_PATH = "voices/en_GB/alan/medium/en_GB-alan-medium.onnx"
voice: PiperVoice = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global voice
    print(f"Loading Piper model: {MODEL_PATH}")
    t0 = time.time()
    voice = PiperVoice.load(MODEL_PATH)
    # Warm up: run one synthesis to JIT compile everything
    warm_buf = io.BytesIO()
    with wave.open(warm_buf, "wb") as wf:
        voice.synthesize("warm up", wf)
    print(f"Piper model loaded and warmed up in {(time.time()-t0)*1000:.0f}ms")
    yield


app = FastAPI(lifespan=lifespan)


@app.get("/health")
async def health():
    return {"status": "ready"}


@app.post("/synthesize")
async def synthesize(data: dict = Body(...)):
    text = data.get("text", "").strip()
    if not text:
        return Response(content=b"", media_type="audio/wav")

    wav_buf = io.BytesIO()
    with wave.open(wav_buf, "wb") as wav_file:
        voice.synthesize(text, wav_file)

    return Response(content=wav_buf.getvalue(), media_type="audio/wav")
