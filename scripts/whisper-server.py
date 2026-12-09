"""Local speech-to-text for voice notes: an OpenAI-compatible
POST /v1/audio/transcriptions endpoint over openai-whisper, so src/ai/whisper.ts
works with no API key. Run under pm2 (see ecosystem.config.js).

  WHISPER_SERVER_MODEL  default large-v3-turbo (from ~/.cache/whisper)
  WHISPER_SERVER_PORT   default 8090 (binds 127.0.0.1 only)
"""
import json
import os
import tempfile
import threading
from email.parser import BytesParser
from email.policy import HTTP
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import torch
import whisper

MODEL_NAME = os.environ.get("WHISPER_SERVER_MODEL", "large-v3-turbo")
PORT = int(os.environ.get("WHISPER_SERVER_PORT", "8090"))
MAX_BYTES = 25 * 1024 * 1024
DEFAULT_LANGUAGE = "uz"
OTHER_LANGUAGES = ["en", "ru"]  # checked in this order; the later match wins

# Whisper writes Uzbek in Cyrillic or Latin at random; a Latin-Uzbek prompt tips it to Latin,
# which is what the reply pipeline and the owner read.
UZ_PROMPT = "Salom, qalaysiz? Yaxshi, rahmat. Ertaga uchrashamizmi? Ha, albatta, gaplashamiz."

device = "cuda" if torch.cuda.is_available() else "cpu"
try:
    model = whisper.load_model(MODEL_NAME, device=device)
except Exception as err:  # GPU busy or broken driver: CPU is slower but works
    print(f"GPU load failed ({err}); using CPU", flush=True)
    device = "cpu"
    model = whisper.load_model(MODEL_NAME, device=device)
print(f"whisper {MODEL_NAME} on {device}, port {PORT}", flush=True)
lock = threading.Lock()


def parse_form(content_type: str, body: bytes) -> dict:
    msg = BytesParser(policy=HTTP).parsebytes(
        f"Content-Type: {content_type}\r\n\r\n".encode() + body
    )
    fields = {}
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        if name:
            fields[name] = part.get_payload(decode=True) or b""
    return fields


class Handler(BaseHTTPRequestHandler):
    def reply(self, code: int, payload: dict) -> None:
        data = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        self.reply(200, {"ok": True, "model": MODEL_NAME, "device": device})

    def do_POST(self) -> None:
        if not self.path.rstrip("/").endswith("/audio/transcriptions"):
            return self.reply(404, {"error": "not found"})
        size = int(self.headers.get("Content-Length") or 0)
        if size <= 0 or size > MAX_BYTES:
            return self.reply(413, {"error": "bad size"})
        fields = parse_form(self.headers.get("Content-Type", ""), self.rfile.read(size))
        audio = fields.get("file")
        if not audio:
            return self.reply(400, {"error": "no file"})
        language = (fields.get("language") or b"").decode() or None
        with tempfile.NamedTemporaryFile(suffix=".audio") as f:
            f.write(audio)
            f.flush()
            try:
                with lock:
                    if language is None:
                        mel = whisper.log_mel_spectrogram(
                            whisper.pad_or_trim(whisper.load_audio(f.name)), model.dims.n_mels
                        ).to(model.device)
                        _, probs = model.detect_language(mel)
                        # Whisper never detects Uzbek (it scores ~0 and hears Turkish or
                        # Persian), so Uzbek is the default and Russian/English must win
                        # clearly. Measured on real Uzbek clips: ru <0.01, en <0.05.
                        language = DEFAULT_LANGUAGE
                        for lang in OTHER_LANGUAGES:
                            if probs.get(lang, 0) >= 0.3:
                                language = lang
                    result = model.transcribe(
                        f.name,
                        language=language,
                        temperature=0,
                        fp16=device == "cuda",
                        initial_prompt=UZ_PROMPT if language == "uz" else None,
                    )
            except Exception as err:
                return self.reply(500, {"error": str(err)[:300]})
        self.reply(200, {"text": result["text"].strip(), "language": language})

    def log_message(self, fmt, *args) -> None:  # keep pm2 logs free of request lines
        pass


ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
