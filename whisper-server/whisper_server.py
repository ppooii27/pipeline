import os
import uuid
import shutil
import base64
import subprocess
from io import BytesIO
from fastapi import FastAPI, UploadFile, File, Body
from fastapi.responses import JSONResponse

app = FastAPI()

WHISPER_CLI_PATH = "./bin/whisper.cpp/whisper-cli"
WHISPER_MODEL_PATH = "./bin/whisper.cpp/models/ggml-base.en.bin"


@app.post("/transcribe")
async def transcribe(audio: UploadFile = File(...)):
    tmp_wav = f"/tmp/{uuid.uuid4()}.wav"
    tmp_txt = tmp_wav.replace(".wav", ".txt")

    with open(tmp_wav, "wb") as buffer:
        shutil.copyfileobj(audio.file, buffer)

    try:
        # use whsper.cpp CLI to transcribe the audio
        cmd = [WHISPER_CLI_PATH, "-m", WHISPER_MODEL_PATH, "-f", tmp_wav, "-otxt"]
        subprocess.run(cmd, check=True)

        # calling whisper-cli will generate a file named tmp_wav.txt
        result_file = tmp_wav + ".txt"
        if not os.path.exists(result_file):
            return JSONResponse(
                status_code=500, content={"error": "Transcription failed"}
            )

        with open(result_file, "r") as f:
            transcript = f.read()

        return JSONResponse({"transcript": transcript.strip()})

    except subprocess.CalledProcessError as e:
        return JSONResponse(
            status_code=500, content={"error": f"Whisper CLI failed: {e}"}
        )
    finally:
        # Remove the temporary files created during the process
        for f in [tmp_wav, tmp_txt, tmp_wav + ".txt"]:
            if os.path.exists(f):
                os.remove(f)


@app.post("/transcribe-base64")
async def transcribe_base64(data: dict = Body(...)):
    base64_audio = data.get("audio_base64")
    if not base64_audio:
        return JSONResponse(status_code=400, content={"error": "Missing audio_base64"})

    audio_bytes = base64.b64decode(base64_audio)
    tmp_wav = f"/tmp/{uuid.uuid4()}.wav"
    tmp_txt = tmp_wav.replace(".wav", ".txt")

    with open(tmp_wav, "wb") as f:
        f.write(audio_bytes)

    try:
        cmd = [WHISPER_CLI_PATH, "-m", WHISPER_MODEL_PATH, "-f", tmp_wav, "-otxt"]
        subprocess.run(cmd, check=True)
        result_file = tmp_wav + ".txt"

        if not os.path.exists(result_file):
            return JSONResponse(
                status_code=500, content={"error": "Transcription failed"}
            )

        with open(result_file, "r") as f:
            transcript = f.read()

        return JSONResponse({"transcript": transcript.strip()})

    except subprocess.CalledProcessError as e:
        return JSONResponse(
            status_code=500, content={"error": f"Whisper CLI failed: {e}"}
        )
    finally:
        for f in [tmp_wav, tmp_txt, tmp_wav + ".txt"]:
            if os.path.exists(f):
                os.remove(f)
